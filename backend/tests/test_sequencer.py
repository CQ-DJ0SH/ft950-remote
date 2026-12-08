"""Sequencer state machine with fake decoder/transmitter — no radio, no time."""
import asyncio
import time

import pytest

from app.sequencer import Sequencer, report


class _Mgr:
    async def broadcast(self, m): pass


class _Svc:
    status = {"vfo": {"freq_hz": 14_074_000}, "power": 15}


class _Tx:
    service = _Svc()


class _Log:
    auto_log = False


class _Digi:
    config = {"low_hz": 200, "high_hz": 3000}
    tx_periods: set = set()
    def current_mode(self): return "FT8"


class _Set:
    my_call, my_grid = "DJ0SH", "JO62qk"


def _seq():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    s.kind, s.mode = "answer", "FT8"
    return s


def _d(msg, snr=-10, t0=15.0, **kw):
    from app.digi import analyse
    d = {"msg": msg, "snr": snr, "dt": 0.1, "df": 1200, "t0": t0, "mode": "FT8", "period_utc": "12:00:15.0"}
    d.update(analyse(msg), **kw)
    return d


def test_report_format():
    assert report(-5) == "-05" and report(12) == "+12" and report(-45) == "-30"


def test_answer_flow():
    s = _seq()
    s.session = s._new_session(_d("CQ OH6IH KP13"))
    s.step = "call"
    assert s._next_message() == "OH6IH DJ0SH JO62"
    asyncio.run(s.on_decodes([_d("DJ0SH OH6IH -07", t0=30.0)], 30.0, "FT8", True))
    assert s.step == "rreport" and s._next_message() == "OH6IH DJ0SH R-10"
    asyncio.run(s.on_decodes([_d("DJ0SH OH6IH RR73", t0=60.0)], 60.0, "FT8", True))
    assert s.step == "73" and s._next_message() == "OH6IH DJ0SH 73"


def test_cq_flow_picks_strongest_and_repeats_rr73_only_on_request():
    s = _seq(); s.kind, s.step = "cq", "cq"
    assert s._next_message() == "CQ DJ0SH JO62"
    asyncio.run(s.on_decodes([_d("DJ0SH K1ABC FN42", snr=-15), _d("DJ0SH DL2XYZ JO40", snr=-3)], 30.0, "FT8", True))
    assert s.session["call"] == "DL2XYZ" and s._next_message() == "DL2XYZ DJ0SH -03"
    s._log_tx(s._next_message(), 45.0, {})               # the report goes out: now fixed
    asyncio.run(s.on_decodes([_d("DJ0SH DL2XYZ R-08", t0=60.0)], 60.0, "FT8", True))
    assert s.step == "rr73" and s._next_message() == "DL2XYZ DJ0SH RR73"
    assert s.session["report_sent"] == "-03"             # unchanged by their later SNR
    s._complete(); s.step = "done"                       # what the loop does after sending
    assert s._next_message() is None and s.session["state"] == "done"
    assert s.session["qso"]["rst_sent"] == "-03" and s.session["qso"]["rst_rcvd"] == "-08"
    asyncio.run(s.on_decodes([_d("DJ0SH DL2XYZ R-08", t0=90.0)], 90.0, "FT8", True))
    assert s.step == "rr73"                              # they missed RR73: send it again


def test_closing_message_rrr_setting():
    s = _seq(); s.kind, s.step = "cq", "cq"; s.closing = "RRR"
    asyncio.run(s.on_decodes([_d("DJ0SH DL2XYZ JO40", snr=-3)], 30.0, "FT8", True))
    s._log_tx(s._next_message(), 45.0, {})
    asyncio.run(s.on_decodes([_d("DJ0SH DL2XYZ R-08", t0=60.0)], 60.0, "FT8", True))
    assert s.step == "rr73" and s._next_message() == "DL2XYZ DJ0SH RRR"
    s._complete(); s.step = "done"
    asyncio.run(s.on_decodes([_d("DJ0SH DL2XYZ 73", t0=90.0)], 90.0, "FT8", True))
    assert s.step == "done" and s._next_message() is None


def test_other_stations_and_duplicates_are_ignored():
    s = _seq()
    s.session = s._new_session(_d("CQ OH6IH KP13")); s.step = "call"
    asyncio.run(s.on_decodes([_d("DL1ABC OH6IH -07"), _d("DJ0SH K1ABC -01")], 30.0, "FT8", True))
    assert s.step == "call"
    rep_ = _d("DJ0SH OH6IH -07", t0=30.0)
    asyncio.run(s.on_decodes([rep_], 30.0, "FT8", True))
    asyncio.run(s.on_decodes([dict(rep_)], 30.0, "FT8", False))   # full pass repeats it
    assert sum(m["dir"] == "rx" and m["msg"] == "DJ0SH OH6IH -07" for m in s.session["msgs"]) == 1


def test_clear_sessions_keeps_running_qso():
    import asyncio
    from app.sequencer import Sequencer
    s = Sequencer.__new__(Sequencer)
    from collections import deque
    running = {"state": "running"}
    s.sessions = deque([running, {"state": "done"}, {"state": "no reply"}], maxlen=50)
    s.session = running
    async def publish():
        return {"n": len(s.sessions)}
    s.publish = publish
    assert asyncio.run(s.clear_sessions()) == {"n": 1} and s.sessions[0] is running
    s.session = None
    assert asyncio.run(s.clear_sessions()) == {"n": 0}


def test_auto_answer_takes_the_strongest_caller_when_idle():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    started = []
    async def fake_answer(d, hz):
        started.append((d["from"], hz))
    s.answer = fake_answer
    decs = [_d("DJ0SH IK4RVY JN54", snr=-15), _d("DJ0SH SP3ABC JO82", snr=-4), _d("CQ DL1XYZ JO40", snr=5)]
    asyncio.run(s.on_decodes(decs, 15.0, "FT8", False))
    assert started == []                                  # switch off: nothing happens
    asyncio.run(s.set_auto(True, 1750, adopt=False))       # AF off: on the TX box
    asyncio.run(s.on_decodes(decs, 15.0, "FT8", True, partner=True))   # a partner pass: not for this
    assert started == []
    asyncio.run(s.on_decodes(decs, 15.0, "FT8", True))    # the early pass decides already
    assert started == [("SP3ABC", 1750.0)]                # strongest station calling me
    started.clear()
    asyncio.run(s.on_decodes(decs, 15.0, "FT8", False))   # (the full pass would as well)
    assert started == [("SP3ABC", 1750.0)]


def test_tx_frequency_is_kept_inside_the_radio_tx_filter():
    from app.tx import clamp_tx_hz
    assert clamp_tx_hz(2900) == 2700 and clamp_tx_hz(50) == 200 and clamp_tx_hz(1425) == 1425
    s = _seq()
    s.kind = None
    s._loop = lambda: asyncio.sleep(0)               # no transmitting in the test
    asyncio.run(s.answer(_d("CQ OH5KNL KP30", df=2900), 2900))
    assert s.tx_hz == 2700


def test_repeated_rrr_after_our_73_is_answered_again():
    s = _seq()
    s.session = s._new_session(_d("CQ OH6IH KP13"))
    s.step = "rreport"
    asyncio.run(s.on_decodes([_d("DJ0SH OH6IH RRR", t0=60.0)], 60.0, "FT8", True))
    assert s.step == "73"
    s._log_tx(s._next_message(), 75.0, {}); s.tries += 1
    s._complete(); s.step = "done"                       # what the loop does after sending 73
    asyncio.run(s.on_decodes([_d("DJ0SH OH6IH RRR", t0=90.0)], 90.0, "FT8", True))
    assert s.step == "73" and s._next_message() == "OH6IH DJ0SH 73"   # they missed it: again
    s._log_tx(s._next_message(), 105.0, {}); s.step = "done"
    s.tries = 99                                          # partner never hears us: no endless loop
    asyncio.run(s.on_decodes([_d("DJ0SH OH6IH RR73", t0=120.0)], 120.0, "FT8", True))
    assert s.step == "done"


def _w(call_band=False, call=False, dxcc=True, dxcc_band=True, stale=False, stale_call=False):
    return {"call_band": call_band, "call": call, "dxcc": dxcc, "dxcc_band": dxcc_band,
            "stale": stale, "stale_call": stale_call}


def test_hunt_picks_new_plain_cq_and_skips_blocked_directed_worked():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    decs = [_d("CQ DL1AAA JO40", snr=5, worked=_w(call_band=True)),        # worked on this band
            _d("CQ DX ON4BBB JO20", snr=4, worked=_w()),                   # directed CQ
            _d("CQ OK1CCC JO70", snr=-5, worked=_w()),
            _d("CQ SP2DDD JO93", snr=0, worked=_w()),                      # strongest new one
            _d("CQ G4EEE IO91", snr=9, worked=None),                       # no worked-before info
            _d("CQ K1FFF FN42", snr=-28, worked=_w(dxcc=False))]           # new DXCC, but too weak
    assert s.hunt_pick(decs)["from"] == "SP2DDD"
    s.hunt_min_snr = -30
    assert s.hunt_pick(decs)["from"] == "K1FFF"                            # a new DXCC goes first
    s.hunt_blocked["K1FFF"] = {"t": 1.0}
    assert s.hunt_pick(decs)["from"] == "SP2DDD"
    s.hunt_target = "dxcc"
    assert s.hunt_pick(decs) is None                                       # only new DXCC wanted


def test_hunt_calls_a_station_whose_qso_is_due_for_renewal():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    due = _d("CQ DL1AAA JO40", snr=9, worked=_w(call_band=True, call=True, stale=True, stale_call=True))
    recent = _d("CQ ON4BBB JO20", snr=12, worked=_w(call_band=True, call=True))
    new = _d("CQ OK1CCC JO70", snr=-10, worked=_w())
    assert s.hunt_pick([due, recent])["from"] == "DL1AAA"       # the recent QSO stays worked
    assert s.hunt_pick([due, recent, new])["from"] == "OK1CCC"  # a really new station first, even weaker
    s.hunt_target = "call"
    assert s.hunt_pick([due, recent])["from"] == "DL1AAA"
    # worked long ago on this band, but recently on another: "never worked" passes it over
    other = _d("CQ SP2DDD JO93", worked=_w(call_band=True, call=True, stale=True))
    assert s.hunt_pick([other]) is None
    s.hunt_target = "dxcc"
    assert s.hunt_pick([due]) is None                           # DXCC targets take no renewals


def test_hunt_calls_when_idle_and_blocks_a_station_that_never_answers():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    blocked = []
    s.on_hunt_block = lambda b: blocked.append(dict(b))
    started = []
    async def fake_answer(d, hz):
        started.append(d["from"])
        s.session = s._new_session(d)
    s.answer = fake_answer
    decs = [_d("CQ SP2DDD JO93", snr=0, worked=_w())]
    asyncio.run(s.on_decodes(decs, 15.0, "FT8", False))
    assert started == []                                                   # Hunt off
    asyncio.run(s.set_hunt(True, 1600))
    assert s.auto_tx_hz == 1600.0 and s.status()["hunt"]
    asyncio.run(s.on_decodes(decs, 15.0, "FT8", True, partner=True))       # partner pass: no
    assert started == []
    asyncio.run(s.on_decodes(decs, 15.0, "FT8", True))                     # early pass: yes
    assert started == ["SP2DDD"] and s.session["hunt"]
    # the QSO ran out of tries without one answer: blocked, never called again
    s.session["state"] = "no reply"
    s._hunt_block(s.session["call"])
    assert "SP2DDD" in s.hunt_blocked and blocked and "SP2DDD" in s.status()["hunt_blocked"]
    s.session, s.kind = None, None
    assert s.hunt_pick(decs) is None
    asyncio.run(s.clear_hunt_blocked())
    assert s.hunt_blocked == {} and blocked[-1] == {}


def test_hunt_switches_itself_off():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    asyncio.run(s.set_hunt(True))
    s.hunt_until = 0.0                                                     # time is up
    asyncio.run(s.on_decodes([_d("CQ SP2DDD JO93", worked=_w())], 15.0, "FT8", False))
    assert s.hunt is False and s.session is None


def test_hunt_without_switch_off():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    assert s.hunt_minutes == 180
    s.hunt_minutes = 0
    asyncio.run(s.set_hunt(True))
    assert s.status()["hunt_left_s"] is None
    asyncio.run(s.on_decodes([], 15.0, "FT8", False))
    assert s.hunt is True


def test_hunt_list_edited_by_hand():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    saved = []
    s.on_hunt_block = lambda b: saved.append(dict(b))
    asyncio.run(s.set_hunt_blocked(" sp2ddd ", True))
    assert "SP2DDD" in s.hunt_blocked and "SP2DDD" in saved[-1]
    assert s.hunt_blocked["SP2DDD"]["manual"] and s.hunt_blocked["SP2DDD"]["t"] > 0
    assert s.hunt_pick([_d("CQ SP2DDD JO93", worked=_w())]) is None
    asyncio.run(s.set_hunt_blocked("SP2DDD", False))
    assert s.hunt_blocked == {} and saved[-1] == {}


def test_answer_marks_the_partners_period_as_evaluated():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    s._run = lambda: None                                   # no loop in the test
    asyncio.run(s.answer(_d("CQ SP2DDD JO93", t0=30.0), 1500))
    assert s._seen.get(30.0) is True                        # TX in the next period starts at once


def test_rr73_during_our_repeated_r_report_still_gets_our_73():
    """The EU7FBB case: RR73 decoded while our repeated R+07 was on the air -
    the R+07 must not count as the closing message; 73 goes out next."""
    s = _seq()
    s.session = s._new_session(_d("CQ EU7FBB KO43", t0=0.0))
    s.step, s.tries = "rreport", 2
    sent_step = s.step                                     # R+07 goes on the air ...
    s._advance(_d("DJ0SH EU7FBB RR73", t0=30.0))           # ... RR73 decoded meanwhile
    assert s.step == "73"
    s._after_send(sent_step, {"sent": True})
    assert s.step == "73" and s.session["state"] == "running"   # not closed: 73 still to send
    assert s._next_message() == "EU7FBB DJ0SH 73"
    s._after_send("73", {"sent": True})                    # next period: our 73
    assert s.step == "done"


def test_early_range_narrows_to_the_partner_when_far_from_our_tx():
    s = _seq()
    s.session = s._new_session(_d("CQ M0DPK IO80", df=607))
    s.tx_hz = 1950.0
    assert s.early_range() == (407, 807)                  # partner only (±200 Hz): the fast pass can run
    s.tx_hz = 900.0
    assert s.early_range() == (407, 1100)                 # close: both, as before
    s.mode, s.tx_hz = "FT4", 607.0
    assert s.early_range() == (307, 907)                  # FT4 needs ±300 Hz


def test_auto_answer_and_hunt_adopt_the_partners_frequency():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    started = []
    async def fake_answer(d, hz):
        started.append((d["from"], hz))
        s.session = s._new_session(d)
    s.answer = fake_answer
    asyncio.run(s.set_hunt(True, 1950, adopt=True))
    asyncio.run(s.on_decodes([_d("CQ M0DPK IO80", df=607, worked=_w())], 15.0, "FT8", False))
    assert started[-1] == ("M0DPK", 607.0)                # AF on: on M0DPK's frequency
    s.session, s.kind = None, None
    until = s.hunt_until
    asyncio.run(s.set_hunt(True, adopt=False))            # AF switched off while hunting
    assert s.hunt_until == until                          # the switch-off clock is kept
    asyncio.run(s.on_decodes([_d("CQ OK1CCC JO70", df=700, worked=_w())], 30.0, "FT8", False))
    assert started[-1] == ("OK1CCC", 1950.0)              # AF off: the TX box


def test_an_empty_partner_pass_settles_the_period():
    s = _seq()
    s.session = s._new_session(_d("CQ EA5GY IM98", df=2209))
    s.step = "call"
    asyncio.run(s.on_decodes([], 30.0, "FT8", True))                  # 13.4 s early pass: no
    assert not s._seen.get(30.0)
    asyncio.run(s.on_decodes([], 30.0, "FT8", True, partner=True))    # partner pass, nothing from them
    assert s._seen.get(30.0) is True                                  # repeat at once


def test_halt_endpoint_switches_hunt_off(monkeypatch):
    # what /api/tx/halt does with the sequencer: Hunt off, then halt
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    async def no_stop(): return {}
    s.tx.stop = no_stop
    asyncio.run(s.set_hunt(True))
    async def halt_like_endpoint():
        if s.hunt:
            await s.set_hunt(False)
        await s.halt()
    asyncio.run(halt_like_endpoint())
    assert s.hunt is False and s.hunt_until == 0.0


def test_dx_call_typed_in(monkeypatch):
    import app.sequencer as sq
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    s._run = lambda: None
    s.digi.decodes = []
    monkeypatch.setattr(sq.time, "time", lambda: 1000 * 15 + 3.0)       # 3 s into period 1000
    asyncio.run(s.call_station("k1abc", "fn42", 1500, "auto"))
    assert s.session["call"] == "K1ABC" and s.step == "call"
    assert s._next_message() == "K1ABC DJ0SH JO62"
    assert s.parity == 1001 % 2                                          # the next period
    assert s.session["msgs"] == []                                       # nothing logged as received
    asyncio.run(s.call_station("K1ABC", "", 1500, "odd"))
    assert s.parity == 1                                                 # odd periods asked for
    heard = _d("CQ K1ABC FN42", t0=999 * 15.0, snr=-7, df=812)
    s.digi.decodes = [heard]
    asyncio.run(s.call_station("K1ABC", "", 1500, "auto"))               # heard: its decode is answered
    assert s.session["df"] == 812 and s.session["snr"] == -7 and s.parity == 1000 % 2


def test_dx_call_refuses_own_call_and_tolerates_grids():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    s._run = lambda: None
    s.digi.decodes = []
    with pytest.raises(RuntimeError):
        asyncio.run(s.call_station("dj0sh", "JO62", 1500))
    asyncio.run(s.call_station("K1ABC", "fn42xy", 1500))
    assert s.session["grid"] == "FN42"                              # 6 characters cut to 4
    asyncio.run(s.call_station("K1ABC", "12AB", 1500))
    assert s.session["grid"] == ""                                  # not a grid: left out


def test_directed_cq():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    s._run = lambda: None
    asyncio.run(s.start_cq(1500, "dx"))
    assert s._next_message() == "CQ DX DJ0SH JO62" and s.status()["cq_to"] == "DX"
    asyncio.run(s.start_cq(1500))
    assert s._next_message() == "CQ DJ0SH JO62"


def test_cq_moves_with_the_tx_box_and_keeps_its_count():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    s._run = lambda: None
    asyncio.run(s.start_cq(1500))
    s.cq_count, par = 4, s.parity
    st = asyncio.run(s.move_cq(807))
    assert st["tx_hz"] == 807 and s.cq_count == 4 and s.parity == par and s.kind == "cq"
    s.kind = "answer"                                    # a QSO: its frequency is not moved
    asyncio.run(s.move_cq(1200))
    assert s.tx_hz == 807


def test_partner_messages_to_others_are_shown_but_change_nothing():
    s = _seq()
    s.session = s._new_session(_d("CQ OH6IH KP13", snr=-10)); s.step = "call"
    asyncio.run(s.on_decodes([_d("DL1ABC OH6IH -07", snr=-3), _d("CQ OH6IH KP13", t0=30.0),
                              _d("DJ0SH K1ABC -01")], 30.0, "FT8", True))
    assert s.step == "call" and not s.session.get("answered")
    other = [m for m in s.session["msgs"] if m.get("other")]
    assert [m["msg"] for m in other] == ["DL1ABC OH6IH -07", "CQ OH6IH KP13"]   # only the partner's
    assert s.session["snr"] == -10                       # their messages to others leave my report alone
    asyncio.run(s.on_decodes([_d("DL1ABC OH6IH -07", snr=-3)], 30.0, "FT8", False))   # full pass again
    assert len([m for m in s.session["msgs"] if m.get("other")]) == 2


class _LogBoth:
    def __init__(self, wl, qrz):
        self.auto_log, self.auto_log_qrz, self.calls = wl, qrz, []
        class _W:
            def add(self, *a): pass
        self.worked = _W()
    def log_qso(self, q, **kw):
        self.calls.append(kw["to"])
        return {"ok": True if "wavelog" in kw["to"] else None, "message": "ok",
                "qrz": {"ok": True, "message": "QRZ-Log #7"} if "qrz" in kw["to"] else None}


def _done_session(lb):
    s = Sequencer(_Digi(), _Tx(), lb, _Mgr(), _Set())
    s.kind, s.mode = "answer", "FT8"
    s.session = s._new_session(_d("CQ OH6IH KP13"))
    s.session["freq_hz"] = 14_075_200
    return s


def test_autolog_targets_are_separate():
    async def run(lb):
        s = _done_session(lb)
        s._complete()
        for _ in range(20):
            await asyncio.sleep(0.01)
            if s.session["logged"] != "running":
                break
        return s.session
    for wl, qrz, want in ((True, False, [("wavelog",)]), (False, True, [("qrz",)]),
                          (True, True, [("wavelog", "qrz")]), (False, False, [])):
        lb = _LogBoth(wl, qrz)
        sess = asyncio.run(run(lb))
        assert lb.calls == want
        assert sess["logged"] is (True if want else False)


def test_start_line_to_someone_else_is_grey():
    s = _seq()
    d = _d("SP9DPI GU4WRP RR73", snr=-1)
    s.session = s._new_session(d); s._log_rx(d)
    s._log_rx(_d("DJ0SH GU4WRP -16", t0=30.0))
    assert [m.get("other", False) for m in s.session["msgs"]] == [True, False]


def test_nonstandard_call_goes_out_hashed():
    from app.sequencer import ft_call, std_call
    for c in ("DJ0SH", "K1ABC", "9H4JX", "GU4WRP", "DL1ABC/P", "DL1ABC/R"):
        assert std_call(c) and ft_call(c) == c
    for c in ("DL1ABC/QRP", "PA/DJ0SH", "W1AW/4", "EA8/DL1ABC"):
        assert not std_call(c) and ft_call(c) == f"<{c}>"
    s = _seq()
    s.session = s._new_session(_d("CQ DL1ABC/QRP", snr=-10)); s.step = "call"
    assert s._next_message() == "<DL1ABC/QRP> DJ0SH JO62"
    s.step = "report"
    assert s._next_message() == "<DL1ABC/QRP> DJ0SH -10"


def _cq():
    s = _seq(); s.kind, s.step = "cq", "cq"
    return s


def test_cq_second_caller_waits_and_is_answered_after_the_qso():
    s = _cq()
    asyncio.run(s.on_decodes([_d("DJ0SH IK2ZJR JN45", snr=6), _d("DJ0SH EC3A JN11", snr=-2)], 30.0, "FT8", False))
    assert s.session["call"] == "IK2ZJR" and list(s.queue) == ["EC3A"]
    assert [q["call"] for q in s.status()["queue"]] == ["EC3A"]
    asyncio.run(s.on_decodes([_d("DJ0SH EC3A -17", t0=60.0)], 60.0, "FT8", False))   # still calling: refreshed
    assert s.queue["EC3A"]["d"]["kind"] == "report"
    s.session["state"], s.session["ended"] = "done", time.time()
    asyncio.run(s._finish_round())
    assert s.session["call"] == "EC3A" and s.step == "rreport" and s.session["their_report"] == "-17"
    assert s._next_message() == "EC3A DJ0SH R-10" and not s.queue          # SNR of their latest call
    # the QSO just worked does not queue again when it repeats its call
    s.session = None; s.step = "cq"
    asyncio.run(s.on_decodes([_d("DJ0SH IK2ZJR JN45", t0=90.0)], 90.0, "FT8", False))
    assert s.session is None and not s.queue


def test_queue_drops_callers_heard_elsewhere_or_too_old():
    s = _cq()
    asyncio.run(s.on_decodes([_d("DJ0SH IK2ZJR JN45", snr=6), _d("DJ0SH EC3A JN11"),
                              _d("DJ0SH F5ABC JN03")], 30.0, "FT8", False))
    asyncio.run(s.on_decodes([_d("SP9XYZ EC3A -05", t0=60.0)], 60.0, "FT8", False))   # with someone else
    assert list(s.queue) == ["F5ABC"]
    s.queue["F5ABC"]["t"] -= 200                                                      # not heard for long
    assert s._queue_order() == [] and not s._take_queued()


def test_queue_order_new_dxcc_first_then_by_hand():
    s = _cq()
    s.session = s._new_session(_d("DJ0SH IK2ZJR JN45")); s.step = "report"
    asyncio.run(s.on_decodes([_d("DJ0SH IK2ZJR -05", t0=60.0),
                              _d("DJ0SH DL1AAA JO40", snr=10, worked=_w(call_band=True)),
                              _d("DJ0SH ZS6BBB KG33", snr=-15, worked=_w(dxcc=False, dxcc_band=False)),
                              _d("DJ0SH OK1CCC JO70", snr=0, worked=_w())], 60.0, "FT8", False))
    assert s._queue_order() == ["ZS6BBB", "OK1CCC", "DL1AAA"]
    asyncio.run(s.queue_to_front("dl1aaa"))
    assert s._queue_order()[0] == "DL1AAA" and s.status()["queue"][0]["front"]
    with pytest.raises(RuntimeError):
        asyncio.run(s.queue_to_front("G4XYZ"))


class _StopTx(_Tx):
    def __init__(self): self.stopped = 0
    async def stop(self): self.stopped += 1


def test_caller_during_cq_cuts_the_cq_only_while_there_is_time():
    s = Sequencer(_Digi(), _StopTx(), _Log(), _Mgr(), _Set())
    s.kind, s.step, s.mode = "cq", "cq", "FT8"
    s._airing = {"t0": time.time() - 1.2, "step": "cq"}            # our CQ 1.2 s on the air
    asyncio.run(s.on_decodes([_d("DJ0SH EC3A JN11")], 15.0, "FT8", False))
    assert s.tx.stopped == 1 and s._preempt == s._airing["t0"] and s.session["call"] == "EC3A"
    s = Sequencer(_Digi(), _StopTx(), _Log(), _Mgr(), _Set())
    s.kind, s.step, s.mode = "cq", "cq", "FT8"
    s._airing = {"t0": time.time() - 1.9, "step": "cq"}            # too late: answer next period
    asyncio.run(s.on_decodes([_d("DJ0SH EC3A JN11")], 15.0, "FT8", False))
    assert s.tx.stopped == 0 and s._preempt is None and s.session["call"] == "EC3A"
    s = Sequencer(_Digi(), _StopTx(), _Log(), _Mgr(), _Set())
    s.kind, s.step, s.mode = "cq", "cq", "FT8"
    s._airing = {"t0": time.time() - 1.62, "step": "cq"}           # the answer would be keyed past 2.0 s
    asyncio.run(s.on_decodes([_d("DJ0SH EC3A JN11")], 15.0, "FT8", False))
    assert s.tx.stopped == 0 and s._preempt is None and s.session["call"] == "EC3A"


def test_loop_sends_the_answer_in_the_same_period_after_cutting_the_cq(monkeypatch):
    import app.sequencer as sq
    monkeypatch.setattr(sq, "MODES", {"FT8": {"period": 1.0}})
    monkeypatch.setattr(sq, "FT_LATEST_START", {"FT8": 0.6})
    monkeypatch.setattr(sq, "WAIT_MARGIN", 0.0)
    monkeypatch.setattr(sq, "PREEMPT_MARGIN", 0.1)

    class _LoopTx(_Tx):
        def __init__(self): self.sent, self.cut = [], asyncio.Event()
        async def stop(self): self.cut.set()
        async def send_ft(self, msg, mode, hz, t0, on_air=None):
            self.sent.append((msg, t0))
            if msg.startswith("CQ"):
                try:
                    await asyncio.wait_for(self.cut.wait(), 0.7)
                except asyncio.TimeoutError:
                    pass
                self.cut.clear()
            elif on_air:
                await on_air(0.5)
            return {"sent": True}

    async def run():
        s = Sequencer(_Digi(), _LoopTx(), _Log(), _Mgr(), _Set())
        s.kind, s.step, s.mode, s.cq_to = "cq", "cq", "FT8", ""
        s.parity = 0
        s._seen = type("All", (dict,), {"get": lambda self, k, d=None: True})()
        s._run()
        while not s._airing:
            await asyncio.sleep(0.01)
        t0 = s._airing["t0"]
        await s.on_decodes([_d("DJ0SH EC3A JN11", snr=-4)], t0 - 1.0, "FT8", False)
        for _ in range(100):
            if len(s.tx.sent) >= 2:
                break
            await asyncio.sleep(0.01)
        await s.halt(stop_tx=False)
        return s, t0

    s, t0 = asyncio.run(run())
    assert s.tx.sent[:2] == [("CQ DJ0SH JO62", t0), ("EC3A DJ0SH -04", t0)]
    assert s.cq_count == 0                                    # the cut CQ is not counted
    tx = [m for m in s.sessions[0]["msgs"] if m["dir"] == "tx"]
    assert tx[0]["msg"] == "EC3A DJ0SH -04" and not tx[0].get("pending") and not tx[0].get("skipped")
    assert not any(m["msg"].startswith("CQ") for m in s.sessions[0]["msgs"])   # the CQ is no session's


def test_tx_line_is_entered_before_sending_and_marked_when_not_sent(monkeypatch):
    import app.sequencer as sq
    monkeypatch.setattr(sq, "MODES", {"FT8": {"period": 1.0}})
    monkeypatch.setattr(sq, "FT_LATEST_START", {"FT8": 0.6})
    monkeypatch.setattr(sq, "WAIT_MARGIN", 0.0)
    seen_pending = []

    class _LateTx(_Tx):
        async def stop(self): pass
        async def send_ft(self, msg, mode, hz, t0, on_air=None):
            seen_pending.append([m.get("pending") for m in s.session["msgs"] if m["dir"] == "tx"][-1])
            return {"sent": False, "why": "too late for this cycle"}

    async def run():
        s.session = s._new_session(_d("CQ OH6IH KP13", snr=-7)); s.step = "call"
        s._seen = type("All", (dict,), {"get": lambda self, k, d=None: True})()
        s._run()
        while len(seen_pending) < 1:
            await asyncio.sleep(0.01)
        await asyncio.sleep(0.05)
        await s.halt(stop_tx=False)

    s = Sequencer(_Digi(), _LateTx(), _Log(), _Mgr(), _Set())
    s.kind, s.mode, s.parity = "answer", "FT8", 0
    asyncio.run(run())
    assert seen_pending[0] is True                                  # in the list before PTT
    tx = [m for m in s.sessions[0]["msgs"] if m["dir"] == "tx"]
    assert tx[0]["msg"] == "OH6IH DJ0SH JO62" and tx[0]["skipped"] and "pending" not in tx[0]


def test_last_tx_carries_the_attempt_counter():
    s = _cq()
    s.cq_count = 2
    s._log_tx("CQ DJ0SH JO62", 30.0, {}, entry=None)
    assert (s.last_tx["n"], s.last_tx["of"], s.last_tx["cq"]) == (3, 40, True)
    s.session = s._new_session(_d("DJ0SH EC3A JN11")); s.step, s.tries = "report", 1
    s._log_tx("EC3A DJ0SH -10", 60.0, {})
    assert (s.last_tx["n"], s.last_tx["of"], s.last_tx["cq"]) == (2, 5, False)


def test_hunt_and_auto_answer_get_the_early_pass_and_decide_on_it():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    assert s.early_range() is None                               # idle: no early pass
    s.hunt = True
    assert s.early_range() == (200, 3000)                        # whole band for Hunt
    s.hunt, s.auto_answer = False, True
    assert s.early_range() == (200, 3000)
    s.auto_answer, s.hunt, s.hunt_until = False, True, time.time() + 600
    s._run = lambda: None
    asyncio.run(s.on_decodes([_d("CQ SP2DDD JO93", snr=0, worked=_w())], 15.0, "FT8", True))
    assert s.kind == "answer" and s.session["call"] == "SP2DDD" and s.session.get("hunt")
    assert s.parity == 0                                         # their period 15 s = odd -> we even


def _fast_loop(monkeypatch):
    import app.sequencer as sq
    monkeypatch.setattr(sq, "MODES", {"FT8": {"period": 1.0}})
    monkeypatch.setattr(sq, "FT_LATEST_START", {"FT8": 0.6})
    monkeypatch.setattr(sq, "WAIT_MARGIN", 0.0)

    class _SendTx(_Tx):
        def __init__(self): self.sent = []
        async def stop(self): pass
        async def send_ft(self, msg, mode, hz, t0, on_air=None):
            self.sent.append(msg)
            if on_air:
                await on_air(0.5)
            return {"sent": True}
    return _SendTx()


def _rreport_session(tx):
    s = Sequencer(_Digi(), tx, _Log(), _Mgr(), _Set())
    s.kind, s.mode, s.parity = "answer", "FT8", 0
    s.session = s._new_session(_d("CQ RA3Y KO73", snr=-16))
    s.session["their_report"], s.session["report_sent"] = "-09", "-16"
    s.step, s.tries = "rreport", sq_max()                       # the 5th R-report went out
    s._seen = type("All", (dict,), {"get": lambda self, k, d=None: True})()
    return s


def sq_max():
    from app.sequencer import MAX_TRIES
    return MAX_TRIES


def test_reply_to_the_last_attempt_still_counts(monkeypatch):
    tx = _fast_loop(monkeypatch)
    s = _rreport_session(tx)

    async def run():
        # their RR73 to our 5th R-report, decoded before the next decision
        await s.on_decodes([_d("DJ0SH RA3Y RR73", t0=0.0)], 0.0, "FT8", False)
        s._run()
        for _ in range(100):
            if tx.sent:
                break
            await asyncio.sleep(0.01)
        await s.halt(stop_tx=False)
    asyncio.run(run())
    assert tx.sent[0] == "RA3Y DJ0SH 73" and s.sessions[0]["state"] == "done"


def test_no_reply_is_decided_without_a_sixth_transmission(monkeypatch):
    tx = _fast_loop(monkeypatch)
    s = _rreport_session(tx)

    async def run():
        s._run()
        for _ in range(100):
            if s.sessions[0]["state"] != "running":
                break
            await asyncio.sleep(0.01)
        await s.halt(stop_tx=False)
    asyncio.run(run())
    assert tx.sent == [] and s.sessions[0]["state"] == "no reply"


def test_late_rr73_after_no_reply_completes_and_logs():
    s = _seq()
    s.session = s._new_session(_d("CQ RA3Y KO73", snr=-16))
    s.session["their_report"], s.session["report_sent"] = "-09", "-16"
    s.session["msgs"].append({"dir": "tx", "t0": 0.0, "utc": "", "df": 1570.0, "msg": "RA3Y DJ0SH R-16"})
    s.session["state"], s.session["ended"] = "no reply", time.time()
    s.session, s.kind = None, None                                # Hunt went on
    asyncio.run(s.on_decodes([_d("DJ0SH RA3Y RR73", t0=60.0)], 60.0, "FT8", False))
    x = s.sessions[0]
    assert x["state"] == "done" and x["logged"] is False and x["qso"]["rst_rcvd"] == "-09"
    assert x["msgs"][-1]["msg"] == "DJ0SH RA3Y RR73"


class _StopTx(_Tx):
    def __init__(self): self.stopped = 0
    async def stop(self): self.stopped += 1


def test_skip_in_cq_ends_the_qso_and_cq_goes_on(monkeypatch):
    import app.sequencer as sq
    monkeypatch.setattr(sq, "MODES", {"FT8": {"period": 1.0}})
    s = Sequencer(_Digi(), _StopTx(), _Log(), _Mgr(), _Set())
    s.kind, s.mode, s.step = "cq", "FT8", "cq"
    asyncio.run(s.on_decodes([_d("DJ0SH DL2XYZ JO40", snr=-3)], 30.0, "FT8", True))
    sess = s.session
    assert sess["call"] == "DL2XYZ" and s.step == "report"

    async def run():
        r = await s.skip()
        s._task.cancel()
        await asyncio.gather(s._task, return_exceptions=True)
        return r
    asyncio.run(run())
    assert sess["state"] == "skipped" and s.session is None
    assert (s.kind, s.step, s.tries) == ("cq", "cq", 0) and s.tx.stopped == 1
    assert s._next_message() == "CQ DJ0SH JO62"


def test_skip_in_hunt_blocks_the_station_and_frees_hunt():
    s = Sequencer(_Digi(), _StopTx(), _Log(), _Mgr(), _Set())
    s.kind, s.mode, s.hunt = "answer", "FT8", True
    s.session = s._new_session(_d("CQ RA3Y KO85")); s.session["hunt"] = True; s.step = "call"
    s._hunt_block = lambda call, info=None: setattr(s, "_blocked", call)
    asyncio.run(s.skip())
    assert s.sessions[-1]["state"] == "skipped" and s._blocked == "RA3Y"
    assert s.kind is None and s.session is None and s.hunt


def test_skip_without_a_running_qso_does_nothing():
    s = Sequencer(_Digi(), _StopTx(), _Log(), _Mgr(), _Set())
    s.kind, s.mode, s.step = "cq", "FT8", "cq"
    asyncio.run(s.skip())
    assert s.kind == "cq" and s.tx.stopped == 0


def test_cq_without_callers_is_settled_by_the_early_pass():
    s = _seq(); s.kind, s.step = "cq", "cq"
    asyncio.run(s.on_decodes([_d("CQ K1ABC FN42")], 45.0, "FT8", True))      # early: nobody for us
    assert s._seen.get(45.0)                                                   # next CQ goes out on time


def test_in_a_qso_an_early_nothing_still_waits_for_more():
    s = _seq()
    s.session = s._new_session(_d("CQ OH6IH KP13")); s.step = "call"
    asyncio.run(s.on_decodes([_d("CQ K1ABC FN42")], 45.0, "FT8", True))
    assert not s._seen.get(45.0)


def test_session_follows_a_partner_that_moves():
    s = _seq(); s.kind, s.step = "cq", "cq"
    asyncio.run(s.on_decodes([_d("DJ0SH F6FDY JN33", df=2381)], 15.0, "FT8", False))
    assert s.session["df"] == 2381
    s._log_tx(s._next_message(), 30.0, {})
    asyncio.run(s.on_decodes([_d("DJ0SH F6FDY R-12", t0=45.0, df=395)], 45.0, "FT8", True))
    assert s.session["df"] == 395 and s.step == "rr73"
    lo, hi = s.early_range()
    assert lo <= 395 <= hi                                       # the partner pass searches there now


def _f4ers():
    s = _seq(); s.kind, s.step = "cq", "cq"
    s._complete = lambda sess=None: setattr(s, "_completed", True)
    asyncio.run(s.on_decodes([_d("DJ0SH F4ERS JN07", df=1404)], 15.0, "FT8", False))
    s._log_tx(s._next_message(), 30.0, {})                    # our report
    return s


def test_bare_73_before_the_reports_does_not_complete():
    s = _f4ers()
    asyncio.run(s.on_decodes([_d("DJ0SH F4ERS 73", t0=45.0, df=1404)], 45.0, "FT8", False))
    assert not getattr(s, "_completed", False) and s.step == "report"


def test_r_grid_acknowledges_like_an_r_report():
    s = _f4ers()
    asyncio.run(s.on_decodes([_d("DJ0SH F4ERS R JN07", t0=45.0, df=1404)], 45.0, "FT8", False))
    assert s.step == "rr73" and s._next_message() == "F4ERS DJ0SH RR73"
    asyncio.run(s.on_decodes([_d("DJ0SH F4ERS 73", t0=75.0, df=1404)], 75.0, "FT8", False))
    assert s._completed


def test_rr73_at_the_report_step_answers_73():
    s = _f4ers()
    asyncio.run(s.on_decodes([_d("DJ0SH F4ERS RR73", t0=45.0, df=1404)], 45.0, "FT8", False))
    assert s.step == "73" and s._next_message() == "F4ERS DJ0SH 73"


def _hunter(both):
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    s.mode, s.kind, s.hunt, s.hunt_both = "FT8", None, True, both
    s.hunt_until = time.time() + 600
    called = []

    async def answer(d, hz):
        called.append(d["from"]); s.session = s._new_session(d)
    s.answer, s._auto_hz = answer, (lambda d: 1500.0)
    return s, called


def _hunt_cq(call, t0, snr, new_dxcc=False):
    return _d(f"CQ {call} JO22", snr=snr, t0=t0,
              worked={"call": False, "call_band": False, "dxcc": not new_dxcc, "dxcc_band": not new_dxcc})


def test_hunt_picks_from_the_first_period_by_default():
    s, called = _hunter(False)
    asyncio.run(s.on_decodes([_hunt_cq("PD0MNO", 30.0, -5)], 30.0, "FT8", False))
    assert called == ["PD0MNO"]


def test_hunt_both_waits_for_both_periods_and_takes_the_best():
    s, called = _hunter(True)
    asyncio.run(s.on_decodes([_hunt_cq("PD0MNO", 30.0, -5)], 30.0, "FT8", False))      # even period only
    assert called == []
    asyncio.run(s.on_decodes([_hunt_cq("JA1ABC", 45.0, -18, new_dxcc=True)], 45.0, "FT8", False))   # odd
    assert called == ["JA1ABC"] and s._hunt_pool == []          # the new DXCC from the other period

# ---- Hunt calls CQ itself when no new station turns up, on a measured free spot
import numpy as np  # noqa: E402

from app import digi  # noqa: E402


class _FreeDigi(_Digi):
    def free_hz(self, mode):
        return 1730


def _cq_hunter(after=4):
    s = Sequencer(_FreeDigi(), _Tx(), _Log(), _Mgr(), _Set())
    s.mode, s.kind, s.hunt, s.hunt_cq_after = "FT8", None, True, after
    s.hunt_until = time.time() + 600
    s._run = lambda: None                       # no TX loop in the test

    async def stop():
        pass
    s.tx.stop = stop
    called = []

    async def answer(d, hz):
        await s.halt(stop_tx=False)
        called.append(d["from"]); s.kind = "answer"; s.session = s._new_session(d)
    s.answer, s._auto_hz = answer, (lambda d: 1500.0)
    return s, called


def _old_cq(call, t0):                           # a CQ from a station already worked
    return _d(f"CQ {call} JO22", t0=t0, worked={"call": True, "call_band": True, "dxcc": True, "dxcc_band": True})


def _new_cq(call, t0):
    return _d(f"CQ {call} JO22", t0=t0, worked={"call": False, "call_band": False, "dxcc": True, "dxcc_band": True})


def _hpass(s, decodes, t0, early=False):
    asyncio.run(s.on_decodes(decodes, t0, "FT8", early))


def test_quiet_periods_start_a_cq_on_the_free_spot():
    s, called = _cq_hunter(4)
    for i in range(3):
        _hpass(s, [_old_cq("PA1AAA", 15.0 * i)], 15.0 * i)
        _hpass(s, [], 15.0 * i + 13.4, early=True)            # early passes do not count
    assert s.kind is None
    _hpass(s, [_old_cq("PA1AAA", 45.0)], 45.0)
    assert s.kind == "cq" and s._hunt_cq and s.tx_hz == 1730 and called == []


def test_a_new_station_ends_the_hunt_cq_and_is_called():
    s, called = _cq_hunter(1)
    _hpass(s, [], 0.0)
    assert s._hunt_cq_idle()
    _hpass(s, [_new_cq("JA1ABC", 15.0)], 15.0)
    assert called == ["JA1ABC"] and s.kind == "answer" and not s._hunt_cq


def test_a_caller_to_our_cq_comes_first():
    s, called = _cq_hunter(1)
    _hpass(s, [], 0.0)
    _hpass(s, [_new_cq("JA1ABC", 15.0), _d("DJ0SH OK1XYZ JO70", t0=15.0)], 15.0)
    assert called == [] and s.kind == "cq"


def test_hunt_off_stops_its_cq_and_zero_never_calls():
    s, _ = _cq_hunter(1)
    _hpass(s, [], 0.0)
    asyncio.run(s.set_hunt(False))
    assert s.kind is None and not s._hunt_cq
    s, _ = _cq_hunter(0)
    for i in range(10):
        _hpass(s, [], 15.0 * i)
    assert s.kind is None


def test_free_frequency_avoids_signals_and_energy():
    nb = 3000 // digi.FREE_BIN
    p = np.ones(nb)
    p[1500 // 10:1560 // 10] = 50                     # an undecoded signal at 1500
    dfs = list(range(600, 1400, 60)) + list(range(1700, 2400, 60))   # crowded, free 1400-1700 minus 1500
    hz = digi.free_frequency([(p, dfs), (p, dfs)], "FT8")
    assert hz is not None
    sig = (hz, hz + 50)
    assert all(not (a < sig[1] + 10 and sig[0] < a + 60) for a in dfs + [1500])
    # nothing at all heard: the middle of the range
    hz = digi.free_frequency([(np.ones(nb), [])], "FT8")
    assert 1400 <= hz <= 1550


# ---- distance from the own locator (Received Messages km column)
def test_grid_distance():
    me = digi.grid_ll("JO62qk")
    assert abs(me[0] - 52.44) < 0.05 and abs(me[1] - 13.375) < 0.05      # Berlin
    assert digi.grid_ll("RR73") is not None and digi.grid_ll("599") is None and digi.grid_ll("") is None
    km = digi.distance_km(me, digi.grid_ll("IO83"))                        # northern England
    assert 1000 < km < 1200
    km = digi.distance_km(me, digi.grid_ll("PM95"))                        # Tokyo
    assert 8800 < km < 9200


# ---- the station's local time (Received Messages Local column)
def test_station_utc_offset():
    import datetime as dt
    from app import tzguess
    from app.dxcc import Dxcc
    x = Dxcc()
    if not x.zone:
        return                                             # no cty.dat on this machine
    nov = dt.datetime(2026, 11, 15, 12, tzinfo=dt.timezone.utc).timestamp()
    jul = dt.datetime(2026, 7, 1, 12, tzinfo=dt.timezone.utc).timestamp()
    off = lambda ent, lon, t: tzguess.utc_offset(ent, x.zone.get(ent), lon, t)
    assert off("Canada", -79.4, nov) == (-5, False) and off("Canada", -79.4, jul) == (-4, False)
    assert off("Canada", -123.1, nov) == (-8, False)                     # Vancouver
    assert off("Canada", -52.7, nov) == (-3.5, False)                    # St. John's
    assert off("Canada", None, nov)[1] is True                           # no longitude: rough
    assert off("Fed. Rep. of Germany", None, nov) == (1, False)
    assert off("Fed. Rep. of Germany", None, jul) == (2, False)
    assert off("Japan", None, jul) == (9, False)
    assert off("Australia", 151.2, nov) == (11, False)                   # Sydney, summer there
    assert tzguess.district_lon("Canada", "VE7ABC") == -123 and tzguess.district_lon("United States", "W6A") is None


def test_hunt_rests_3_min_after_a_qso_when_switched_on_auto_answer_not():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    started = []
    async def fake_answer(d, hz):
        started.append(d["from"])
        s.kind, s.session = "answer", s._new_session(d)
    s.answer = fake_answer
    asyncio.run(s.set_hunt(True, 1600))
    s.hunt_pause = True
    asyncio.run(s.on_decodes([_d("CQ SP2DDD JO93", snr=0, worked=_w())], 15.0, "FT8", False))
    assert started == ["SP2DDD"]
    s.session["hunt"] = True
    asyncio.run(s._finish_round())                                         # the QSO is over
    assert s.kind is None and 170 < s.status()["hunt_rest_s"] <= 180
    asyncio.run(s.on_decodes([_d("CQ OK1CCC JO70", snr=0, worked=_w())], 45.0, "FT8", False))
    assert started == ["SP2DDD"]                                           # resting: nobody called
    s.auto_answer = True                                                   # a station calling me: answered
    asyncio.run(s.on_decodes([_d("DJ0SH G4EEE IO91", snr=0)], 75.0, "FT8", False))
    assert started == ["SP2DDD", "G4EEE"]
    s.session["hunt"] = False
    s._hunt_rest_until = 0.0
    asyncio.run(s._finish_round())                                         # an Auto Answer QSO: no rest
    assert s.status()["hunt_rest_s"] == 0
    asyncio.run(s.on_decodes([_d("CQ OK1CCC JO70", snr=0, worked=_w())], 105.0, "FT8", False))
    assert started[-1] == "OK1CCC"


def test_hunt_rest_off_by_default_and_ends_a_hunt_cq():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    asyncio.run(s.set_hunt(True, 1600))
    s.kind, s._hunt_cq = "cq", True
    s.session = s._new_session(_d("DJ0SH G4EEE IO91"))
    asyncio.run(s._finish_round())
    assert s.kind == "cq" and s.status()["hunt_rest_s"] == 0              # off: Hunt's CQ goes on
    s.hunt_pause = True
    s.session = s._new_session(_d("DJ0SH G4EEE IO91"))
    asyncio.run(s._finish_round())
    assert s.kind is None and not s._hunt_cq and s.status()["hunt_rest_s"] > 170


def _hunt_lost_seq():
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _Set())
    stopped = []
    async def stop(): stopped.append(1)
    s.tx.stop = stop
    asyncio.run(s.set_hunt(True, 1600))
    async def fake_answer(d, hz):
        s.kind, s.step, s.session = "answer", "call", s._new_session(d)
    s.answer = fake_answer
    return s, stopped


def test_hunt_lost_when_the_station_answers_someone_else_and_retries_on_a_later_cq():
    s, stopped = _hunt_lost_seq()
    cq = _d("CQ PI4X JO32", snr=-5, t0=15.0, worked=_w())
    asyncio.run(s.on_decodes([cq], 15.0, "FT8", False))
    assert s.session["call"] == "PI4X"
    s.session["hunt"] = True
    sess = s.session
    asyncio.run(s.on_decodes([_d("IK5DET PI4X -15", t0=45.0)], 45.0, "FT8", False))
    assert sess["state"] == "lost" and sess["lost_to"] == "IK5DET" and stopped
    assert s.session is None and s.kind is None
    assert "PI4X" not in s.hunt_blocked                                    # not "never again"
    assert s.hunt_pick([cq]) is None                                       # the old CQ: not again
    later = _d("CQ PI4X JO32", snr=-5, t0=135.0, worked=_w())
    assert s.hunt_pick([later])["from"] == "PI4X"                          # its next CQ: yes


def test_hunt_not_lost_once_it_answered_us_and_skip_of_a_busy_station_does_not_block():
    s, _ = _hunt_lost_seq()
    asyncio.run(s.on_decodes([_d("CQ PI4X JO32", snr=-5, t0=15.0, worked=_w())], 15.0, "FT8", False))
    s.session["hunt"] = True
    s.session["answered"] = True                                           # it answered us: a QSO, not lost
    assert not s._lost_to(_d("IK5DET PI4X -15", t0=45.0))
    s.session["answered"] = False
    s.session["msgs"].append({"dir": "rx", "t0": s.session["started"] - 25, "msg": "OK1AB PI4X RR73", "other": True})
    assert not s._was_busy(s.session)                                      # before its CQ: not counted
    s.session["msgs"].append({"dir": "rx", "t0": s.session["started"] + 15, "msg": "IK5DET PI4X RR73", "other": True})
    s.session["state"] = "running"
    asyncio.run(s.skip())
    assert "PI4X" not in s.hunt_blocked and "PI4X" in s.hunt_lost          # busy: lost, not blocked


def _hunt_call(s, t0):
    asyncio.run(s.on_decodes([_d("CQ PI4X JO32", snr=-5, t0=t0, worked=_w())], t0, "FT8", False))
    assert s.session and s.session["call"] == "PI4X"
    s.session["hunt"] = True
    return s.session


def test_hunt_closing_message_to_another_call_is_not_lost():
    s, stopped = _hunt_lost_seq()
    sess = _hunt_call(s, 15.0)
    for i, msg in enumerate(("OK1AB PI4X RR73", "OK1AB PI4X RRR", "OK1AB PI4X 73")):
        asyncio.run(s.on_decodes([_d(msg, t0=45.0 + 30 * i)], 45.0 + 30 * i, "FT8", False))
    assert s.session is sess and sess["state"] == "running" and not stopped   # it becomes free: go on


def test_hunt_lost_station_that_turns_to_us_is_answered():
    s, _ = _hunt_lost_seq()
    _hunt_call(s, 15.0)
    asyncio.run(s.on_decodes([_d("IK5DET PI4X -15", t0=45.0)], 45.0, "FT8", False))
    assert s.session is None and s._hunt_losses == {"PI4X": 1}
    asyncio.run(s.on_decodes([_d("DJ0SH G4EEE -03", t0=75.0)], 75.0, "FT8", False))
    assert s.session is None                                               # not lost before: Auto Answer's job
    asyncio.run(s.on_decodes([_d("DJ0SH PI4X -12", t0=105.0)], 105.0, "FT8", False))
    assert s.session["call"] == "PI4X" and s.session["hunt"] and s.session["answered"]
    assert "PI4X" not in s._hunt_losses


def test_hunt_lost_three_times_goes_on_the_no_reply_list():
    s, _ = _hunt_lost_seq()
    for i in range(3):
        t = 15.0 + 120 * i
        assert "PI4X" not in s.hunt_blocked
        sess = _hunt_call(s, t)
        asyncio.run(s.on_decodes([_d("IK5DET PI4X -15", t0=t + 30)], t + 30, "FT8", False))
        assert sess["state"] == "lost"
    assert "PI4X" in s.hunt_blocked and "PI4X" not in s._hunt_losses
    assert s.hunt_pick([_d("CQ PI4X JO32", snr=-5, t0=600.0, worked=_w())]) is None


def test_hunt_lost_starts_no_rest():
    s, _ = _hunt_lost_seq()
    s.hunt_pause = True
    _hunt_call(s, 15.0)
    asyncio.run(s.on_decodes([_d("IK5DET PI4X -15", t0=45.0)], 45.0, "FT8", False))
    assert s.status()["hunt_rest_s"] == 0
    sess = _hunt_call(s, 135.0)                                            # its next CQ is called
    sess["msgs"].append({"dir": "rx", "t0": sess["started"] + 15, "msg": "IK5DET PI4X -15", "other": True})
    asyncio.run(s.skip())                                                  # busy and skipped: lost, no rest either
    assert sess["state"] == "lost" and s.status()["hunt_rest_s"] == 0


def test_lost_and_skip_leave_a_qso_started_meanwhile_alone():
    for how in ("lose", "skip"):
        s, _ = _hunt_lost_seq()
        old = _hunt_call(s, 15.0)
        new = {}
        async def stop():                                                  # the operator answers during tx.stop()
            if not new:
                new["s"] = s.session = s._new_session(_d("CQ G4EEE IO91"))
                s.kind, s.step, s._task = "answer", "call", "the new loop"
        s.tx.stop = stop
        if how == "lose":
            asyncio.run(s.on_decodes([_d("IK5DET PI4X -15", t0=45.0)], 45.0, "FT8", False))
            assert old["state"] == "lost"
        else:
            asyncio.run(s.skip())
            assert old["state"] == "skipped"
        assert s.session is new["s"] and s.kind == "answer" and s.step == "call" and s._task == "the new loop"


def test_hunt_calls_a_station_three_times_until_it_answers():
    from app.sequencer import MAX_TRIES
    s, _ = _hunt_lost_seq()
    sess = _hunt_call(s, 15.0)
    assert s._max_tries() == 3                                             # the default
    s.hunt_tries = 2
    assert s._max_tries() == 2
    sess["answered"] = True
    assert s._max_tries() == MAX_TRIES                                     # it answered: the usual repeats
    sess["answered"], s.step = False, "report"
    assert s._max_tries() == MAX_TRIES
    s.step, sess["hunt"] = "call", False
    assert s._max_tries() == MAX_TRIES                                     # answered by hand: as before


def test_non_standard_own_call_sends_wsjtx_forms():
    """DJ0SH/T does not fit a standard message: the CQ stopped with "cannot be
    encoded". As WSJT-X: no locator, the reports with our call as a hash."""
    class _SetT:
        my_call, my_grid = "DJ0SH/T", "JO62qk"
    s = Sequencer(_Digi(), _Tx(), _Log(), _Mgr(), _SetT())
    s.step = "cq"
    assert s._next_message() == "CQ DJ0SH/T"
    s.cq_to = "DX"
    assert s._next_message() == "CQ DX DJ0SH/T"                 # 13 characters: fits as free text
    s.cq_to = "POTA"
    assert s._next_message() == "CQ DJ0SH/T"                    # would not fit: plain
    s.session = s._new_session(_d("CQ PD5BT JO22"))
    want = {"call": "<PD5BT> DJ0SH/T", "report": "PD5BT <DJ0SH/T> -10", "rreport": "PD5BT <DJ0SH/T> R-10",
            "rr73": "<PD5BT> DJ0SH/T RR73", "73": "<PD5BT> DJ0SH/T 73"}
    for step, msg in want.items():
        s.step = step
        assert s._next_message() == msg
    # a caller answers "CQ DJ0SH/T" without a locator: taken as a call, the report follows
    d = _d("<DJ0SH/T> PD5BT")
    assert d["kind"] == "call" and d["to"] == "DJ0SH/T"
    s.session, s.kind = None, None
    async def run():
        s._require = lambda: None
        async def nop(*a, **k): return {}
        s.halt = s.publish = nop
        s._run = lambda: None
        await s.answer(d, 1500)
    asyncio.run(run())
    assert s.step == "report" and s._next_message() == "PD5BT <DJ0SH/T> -10"
