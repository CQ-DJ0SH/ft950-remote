

# -- calls remembered for jt9's hash tables -----------------------------------
def _hc(tmp_path):
    from app.digi import HashCalls
    return HashCalls(tmp_path / "hashcalls.txt")


def test_hash_calls_of_reads_calls_and_hash_flag():
    from app.digi import HashCalls
    c = HashCalls.calls_of
    assert c("CQ EB5EEV/1") == (["EB5EEV/1"], False)
    assert c("CQ DX DL1ABC JO62") == (["DL1ABC"], False)
    assert c("<...> EA5WZ IM98") == (["EA5WZ"], True)
    assert c("PD0OTH <...> +01") == (["PD0OTH"], True)
    assert c("<EB5EEV/1> EA5WZ R+13") == (["EB5EEV/1", "EA5WZ"], True)
    assert c("DL1ABC EA5WZ JO62") == (["DL1ABC", "EA5WZ"], False)
    assert c("YL3KZ RR73; IS0LAY <...> -12") == (["YL3KZ", "IS0LAY"], True)
    assert c("TNX FOR QSO 73") == ([], False)      # free text: no calls taken
    assert c("") == ([], False)


def test_hash_calls_keep_only_what_can_come_hashed(tmp_path):
    h = _hc(tmp_path)
    h.note([{"msg": "DL1ABC EA5FLS IM99"},          # two standard calls: not kept
            {"msg": "CQ SP2IHI JO93"},
            {"msg": "<...> EB5EEV/1 RR73"},         # non-standard in full
            {"msg": "<...> EA5WZ IM98"}], now=1000.0)   # partner of a hashed call
    h.write("DJ0SH/T")
    assert h.path.read_text().split() == ["EB5EEV/1", "EA5WZ", "DJ0SH/T"]


def test_hash_calls_newest_last_expire_and_cap(tmp_path):
    h = _hc(tmp_path)
    h.note([{"msg": "CQ AA1AAA/7"}], now=0.0)
    h.note([{"msg": "CQ BB1BBB/7"}], now=10.0)
    h.note([{"msg": "CQ AA1AAA/7"}], now=20.0)      # heard again: moves to the end
    h.write()
    assert h.path.read_text().split() == ["BB1BBB/7", "AA1AAA/7"]
    h.note([], now=10.0 + h.TTL + 1)                # BB1BBB/7 is older than an hour
    h.write()
    assert h.path.read_text().split() == ["AA1AAA/7"]
    h.note([{"msg": f"CQ DL{i % 10}A{chr(65 + i // 26 % 26)}{chr(65 + i % 26)}/QRP"}
            for i in range(h.MAX + 50)], now=30.0)
    h.write("DJ0SH")
    lines = h.path.read_text().split()
    assert len(lines) == h.MAX + 1 and lines[-1] == "DJ0SH"


def test_hash_calls_file_rewritten_only_on_change(tmp_path):
    h = _hc(tmp_path)
    h.note([{"msg": "CQ EB5EEV/1"}], now=0.0)
    h.write("DJ0SH")
    h.path.write_text("marker\n")
    h.write("DJ0SH")                                # same list: file left alone
    assert h.path.read_text() == "marker\n"
    h.write("DJ0SH/T")                              # own call changed
    assert h.path.read_text().split() == ["EB5EEV/1", "DJ0SH/T"]
