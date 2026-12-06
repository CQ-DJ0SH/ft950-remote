"""Radial measurement: sweep plan, analysis and a whole run against a
simulated radio and antenna (no transmitter involved)."""
import asyncio
import json

import pytest

from app import antenna as A


# -- a radio with an antenna on it --------------------------------------------
def raw_of(swr: float) -> int:
    """Inverse of the meter calibration."""
    tab = [(y, x) for x, y in A.SWR_CAL]
    return int(round(A._interp(tab[1:], max(1.0, min(5.0, swr)))))


class FakeRadio:
    def __init__(self, resonances: dict, power_raw: int = 40) -> None:
        self.res = resonances              # band -> (resonant Hz, half width at 1.5 in Hz)
        self.hz, self.mode, self.power, self.tuner = 7_074_000, "USB", 50, "1"
        self.keyed, self.power_raw = False, power_raw
        self.strict = True                 # a meter read needs a carrier
        self.drop_writes = 0               # FA writes the radio will ignore
        self.log: list = []                # everything done, in order
        self.keyed_at: list[int] = []      # carrier frequencies transmitted on

    # driver calls
    def transmitting(self):
        return self.keyed

    def set_freq(self, hz):
        assert not self.keyed, "frequency moved while transmitting"
        assert hz % 500 == 0, "odd dial frequency"
        if self.drop_writes:               # as the real radio right after a carrier
            self.drop_writes -= 1
            raise RuntimeError(f"radio ignored 'FA{hz:08d}'")
        self.hz = hz
        self.log.append(("freq", hz))

    def set_mode(self, mode):
        self.mode = mode
        self.log.append(("mode", mode))

    def set_power(self, w):
        self.power = w
        self.log.append(("power", w))

    def set_tuner(self, on):
        self.tuner = "1" if on else "0"
        self.log.append(("tuner", on))

    def swr(self) -> float:
        f = self.hz + A.TONE_HZ
        for f0, half in self.res.values():
            if abs(f - f0) < 40 * half:
                return 1.05 + 0.45 * ((f - f0) / half) ** 2
        return 5.0

    def meter(self, which):
        assert self.keyed or not self.strict, "meter read without a carrier"
        assert self.tuner == "0", "measured through the tuner"
        assert self.power == A.POWER_W
        return self.power_raw if which == 5 else raw_of(self.swr())

    def status(self) -> dict:
        return {"connected": True, "tx": self.keyed, "power": self.power, "tuner": self.tuner,
                "vfo": {"freq_hz": self.hz, "mode": self.mode}}


def make(radio: FakeRadio, tmp_path, blocked=None) -> A.RadialMeter:
    async def run(fn, *args):
        return fn(*args)

    async def key(hz, seconds):
        assert radio.mode == "DATA-U"
        radio.keyed = True
        radio.keyed_at.append(int(radio.hz + hz))

    async def unkey():
        radio.keyed = False

    async def no_sleep(_s):
        await asyncio.sleep(0)

    return A.RadialMeter(radio.status, run, lambda: radio, key, unkey,
                         store=tmp_path / "antenna.json", blocked=blocked, sleep=no_sleep)


async def finish(m: A.RadialMeter) -> None:
    await asyncio.wait_for(m._task, 20)


# -- sweep plan ---------------------------------------------------------------
def _specs():
    """(model, band, spec) of every band of every antenna."""
    return [(k, b, sp) for k, m in A.MODELS.items() for b, sp in m["bands"].items()]


def test_sweep_points_stay_inside_the_band():
    for plan, bands in A.PLANS.items():
        for _model, band, spec in _specs():
            lo, hi = bands[band]
            coarse = A.coarse_points(lo, hi, spec["coarse_khz"])
            assert coarse[0] == A._lowest(lo) and coarse[-1] == A._highest(hi)
            assert hi - A.EDGE_HZ - A.GRID_HZ < coarse[-1] <= hi - A.EDGE_HZ
            assert coarse[0] - A.TONE_HZ > lo            # the dial is inside the band too
            assert all(f % A.GRID_HZ == 0 for f in coarse)
            for centre in (coarse[0], coarse[len(coarse) // 2], coarse[-1]):
                fine = A.fine_points(lo, hi, centre, spec["coarse_khz"], spec["fine_khz"], set(coarse))
                assert all(A._lowest(lo) <= f <= hi - A.EDGE_HZ for f in fine), (plan, band)
                assert not set(fine) & set(coarse)


def test_coarse_step_is_no_wider_than_the_dip():
    # a dip of ±half_bw at SWR 1.5 is about ±1.5 × that at SWR 2: the coarse
    # step must put a point into it
    for model, band, spec in _specs():
        if spec["half_bw_khz"]:                      # where the manual states a width
            assert spec["coarse_khz"] <= 1.5 * spec["half_bw_khz"] + 1, (model, band)
        lo, hi = A.PLANS["de"][band]
        assert len(A.coarse_points(lo, hi, spec["coarse_khz"])) >= 8, (model, band)


def test_targets_lie_inside_every_plan():
    for use, t in A.TARGETS.items():
        for band, khz in t.items():
            lo, hi = A.PLANS["de"][band]
            assert lo < khz * 1000 < hi, (use, band)


# -- analysis -----------------------------------------------------------------
def curve(f0, half, freqs):
    return [{"hz": f, "swr": round(1.05 + 0.45 * ((f - f0) / half) ** 2, 2), "ok": True} for f in freqs]


def test_analyse_finds_resonance_between_points():
    pts = curve(7_083_000, 14_000, range(7_050_000, 7_121_000, 5_000))
    r = A.analyse(pts, 7_000_000, 7_200_000)
    assert abs(r["res_hz"] - 7_083_000) < 1_500 and r["edge"] is None
    assert r["swr_min"] <= 1.1
    lo, hi = r["bw15"]
    assert abs(lo - 7_069_000) < 2_500 and abs(hi - 7_097_000) < 2_500


def test_analyse_flags_a_dip_beyond_the_band_edge():
    below = curve(6_980_000, 14_000, range(7_001_000, 7_200_000, 10_000))
    assert A.analyse(below, 7_000_000, 7_200_000)["edge"] == "low"
    above = curve(7_230_000, 14_000, range(7_001_000, 7_200_000, 10_000))
    assert A.analyse(above, 7_000_000, 7_200_000)["edge"] == "high"


def test_analyse_ignores_points_without_power_and_needs_three():
    pts = curve(7_083_000, 14_000, range(7_050_000, 7_121_000, 5_000))
    pts.append({"hz": 7_083_000 + 1, "swr": 1.0, "ok": False})     # no power: a false "1.0"
    assert abs(A.analyse(pts, 7_000_000, 7_200_000)["res_hz"] - 7_083_000) < 1_500
    assert A.analyse(pts[:2], 7_000_000, 7_200_000)["error"]
    flat = [{"hz": f, "swr": 3.0, "ok": True} for f in range(7_001_000, 7_200_000, 10_000)]
    assert A.analyse(flat, 7_000_000, 7_200_000)["error"] == "no dip in the band"


def test_correction_follows_the_manuals_example():
    # CP-6AR manual: wanted 7.050, found 7.010 → 40 mm shorter
    assert A.correction_mm(7_010_000, 7_050_000, 1.0) == -40.0
    assert A.correction_mm(3_700_000, 3_690_000, 5.0) == 50.0     # too high: 50 mm longer


# -- a whole run --------------------------------------------------------------
def test_run_measures_bands_and_restores_the_radio(tmp_path):
    asyncio.run(_run_measures_bands_and_restores_the_radio(tmp_path))


async def _run_measures_bands_and_restores_the_radio(tmp_path):
    radio = FakeRadio({"40": (7_083_000, 14_000), "20": (14_210_000, 50_000)})
    m = make(radio, tmp_path)
    m.start("cp6ar", "spread", "de", ["20", "40"])
    assert m.state["running"]
    await finish(m)
    assert not m.state["running"] and m.state["error"] is None and not radio.keyed
    r = m.result["bands"]
    assert abs(r["40"]["res_hz"] - 7_083_000) < 2_000
    assert abs(r["20"]["res_hz"] - 14_210_000) < 5_000
    # back as it was: USB on 7.074, 50 W, tuner in line
    assert (radio.hz, radio.mode, radio.power, radio.tuner) == (7_074_000, "USB", 50, "1")
    # tuner out and lowest power before the first carrier
    first_key = next(i for i, e in enumerate(radio.log) if e[0] == "freq")
    assert ("tuner", False) in radio.log[:first_key] and ("power", A.POWER_W) in radio.log[:first_key]
    # every carrier inside the amateur bands, lower band first
    for f in radio.keyed_at:
        assert any(lo < f < hi for lo, hi in A.PLANS["de"].values()), f
    assert radio.keyed_at[0] < 8_000_000
    # stored for the next start
    assert json.loads((tmp_path / "antenna.json").read_text())["bands"]["40"]["res_hz"] == r["40"]["res_hz"]
    assert make(radio, tmp_path).result["bands"]["40"]["res_hz"] == r["40"]["res_hz"]


def test_second_run_keeps_the_first_for_comparison(tmp_path):
    asyncio.run(_second_run_keeps_the_first_for_comparison(tmp_path))


async def _second_run_keeps_the_first_for_comparison(tmp_path):
    radio = FakeRadio({"40": (7_050_000, 14_000)})
    m = make(radio, tmp_path)
    m.start("cp6ar", "spread", "de", ["40"])
    await finish(m)
    first = m.result["bands"]["40"]["res_hz"]
    radio.res["40"] = (7_090_000, 14_000)                  # radial shortened
    m.start("cp6ar", "spread", "de", ["40"])
    await finish(m)
    assert m.result["previous"]["40"]["res_hz"] == first
    assert m.result["bands"]["40"]["res_hz"] - first > 30_000
    m.start("cp6ar", "onedir", "de", ["40"])               # other arrangement: no comparison
    await finish(m)
    assert m.result["previous"] == {}


def test_stop_unkeys_and_restores(tmp_path):
    asyncio.run(_stop_unkeys_and_restores(tmp_path))


async def _stop_unkeys_and_restores(tmp_path):
    radio = FakeRadio({"80": (3_650_000, 9_000)})
    m = make(radio, tmp_path)
    radio.strict = False       # stop() unkeys under a reading; that reading is dropped
    m.start("cp6ar", "spread", "de", ["80", "40", "20"])
    for _ in range(200):                                   # let it get going
        await asyncio.sleep(0)
        if len(radio.keyed_at) >= 5:
            break
    await m.stop()
    assert not m.state["running"] and not radio.keyed and m.state["note"] == "stopped"
    assert (radio.hz, radio.mode, radio.power, radio.tuner) == (7_074_000, "USB", 50, "1")
    assert len(radio.keyed_at) < 40                        # did not run on
    assert len(m.result["bands"]["80"]["points"]) <= len(radio.keyed_at)


def test_no_power_is_reported_per_band_and_run_goes_on(tmp_path):
    asyncio.run(_no_power_is_reported_per_band_and_run_goes_on(tmp_path))


async def _no_power_is_reported_per_band_and_run_goes_on(tmp_path):
    radio = FakeRadio({"40": (7_083_000, 14_000)}, power_raw=2)
    m = make(radio, tmp_path)
    m.start("cp6ar", "spread", "de", ["40"])
    await finish(m)
    assert m.result["bands"]["40"]["error"] == "no output power"
    assert m.result["bands"]["40"]["res_hz"] is None
    assert radio.mode == "USB" and radio.tuner == "1"


def test_start_is_refused_when_busy_or_wrong(tmp_path):
    asyncio.run(_start_is_refused_when_busy_or_wrong(tmp_path))


async def _start_is_refused_when_busy_or_wrong(tmp_path):
    radio = FakeRadio({})
    m = make(radio, tmp_path, blocked=lambda: "Auto Hunt is on")
    with pytest.raises(A.AntennaBusy, match="Auto Hunt"):
        m.start("cp6ar", "spread", "de", ["40"])
    m = make(radio, tmp_path)
    for args in (("nope", "spread", "de", ["40"]), ("cp6ar", "x", "de", ["40"]),
                 ("cp6ar", "spread", "zz", ["40"]), ("cp6ar", "spread", "de", ["160"])):
        with pytest.raises(ValueError):
            m.start(*args)
    radio.keyed = True
    with pytest.raises(A.AntennaBusy, match="transmitting"):
        m.start("cp6ar", "spread", "de", ["40"])
    assert radio.log == []                                 # nothing touched


def test_radio_error_mid_run_still_restores(tmp_path):
    asyncio.run(_radio_error_mid_run_still_restores(tmp_path))


async def _radio_error_mid_run_still_restores(tmp_path):
    radio = FakeRadio({"40": (7_083_000, 14_000)})
    m = make(radio, tmp_path)
    real, n = radio.meter, {"n": 0}

    def flaky(which):
        n["n"] += 1
        if n["n"] > 20:
            raise RuntimeError("serial timeout")
        return real(which)
    radio.meter = flaky
    m.start("cp6ar", "spread", "de", ["40"])
    await finish(m)
    assert "serial timeout" in m.state["error"] and not radio.keyed
    assert (radio.hz, radio.mode, radio.power, radio.tuner) == (7_074_000, "USB", 50, "1")


def test_dropped_frequency_write_is_retried(tmp_path):
    asyncio.run(_dropped_write(tmp_path))


async def _dropped_write(tmp_path):
    # the FT-950 ignored the FA write straight after the first carrier
    radio = FakeRadio({"40": (7_083_000, 14_000)})
    m = make(radio, tmp_path)
    radio.drop_writes = 2
    m.start("cp6ar", "spread", "de", ["40"])
    await finish(m)
    assert m.state["error"] is None
    assert abs(m.result["bands"]["40"]["res_hz"] - 7_083_000) < 2_000
    radio.drop_writes = 50                                 # a radio that never takes it
    m.start("cp6ar", "spread", "de", ["40"])
    await finish(m)
    assert "ignored" in m.state["error"] and not radio.keyed and radio.mode == "USB"


def test_flat_bottom_at_the_band_edge_reports_its_range():
    # measured on 10 m: SWR 1.0 from the lower edge up to 28.082 — the meter
    # cannot resolve the dip, and FT8 at 28.0755 lies inside it
    pts = [{"hz": f, "swr": s, "ok": True} for f, s in
           [(28_002_000, 1.0), (28_022_000, 1.0), (28_042_000, 1.0), (28_062_000, 1.0),
            (28_082_000, 1.0), (28_102_000, 1.08), (28_201_000, 1.08), (28_501_000, 1.5),
            (28_900_000, 2.33)]]
    r = A.analyse(pts, 28_000_000, 29_700_000)
    assert r["edge"] == "low" and r["flat"] == [28_002_000, 28_082_000]


def test_status_reads_are_held_while_a_step_is_keyed(tmp_path):
    asyncio.run(_holds(tmp_path))


async def _holds(tmp_path):
    radio = FakeRadio({"40": (7_083_000, 14_000)})
    held = {"poll": False, "slow": False}
    seen = []
    m = make(radio, tmp_path)
    m._hold = lambda kind, on: held.__setitem__(kind, on)
    real = radio.meter

    def meter(which):
        seen.append(dict(held))
        return real(which)
    radio.meter = meter
    m.start("cp6ar", "spread", "de", ["40"])
    await finish(m)
    assert seen and all(h["poll"] and h["slow"] for h in seen)
    assert held == {"poll": False, "slow": False}          # released at the end


def test_every_antenna_is_complete():
    assert set(A.MODELS) == {"cp6ar", "av640", "r8", "generic"}
    assert set(A.MODELS["generic"]["bands"]) == set(A.BAND_ORDER)      # every band of the radio
    for key, m in A.MODELS.items():
        assert m["name"] and m["note"] and m["styles"]
        for band, spec in m["bands"].items():
            assert band in A.BAND_ORDER and all(band in p for p in A.PLANS.values()), (key, band)
            assert band in A.TARGETS["ft8"] and band in A.TARGETS["cw"], (key, band)
            assert (spec["mm_per_khz"] is None) == (spec["part"] is None), (key, band)
            if spec["mm_per_khz"] is not None:
                assert 0 < spec["mm_per_khz"] < 10
            if spec["typical"]:
                assert set(spec["typical"]) == set(m["styles"]), (key, band)


def test_rates_match_the_manuals():
    av, r8 = A.MODELS["av640"]["bands"], A.MODELS["r8"]["bands"]
    assert abs(av["40"]["mm_per_khz"] * 17 - 25.4) < 0.01       # 17 kHz per inch
    assert abs(av["17"]["mm_per_khz"] * 60 - 12.7) < 0.01       # 60 kHz per ½ inch
    assert abs(av["6"]["mm_per_khz"] * 300 - 12.7) < 0.02       # 300 kHz per ½ inch
    # R8, 40 m chart: 7.025 MHz at 20 in, 7.300 MHz at 5 in
    assert abs(A.correction_mm(7_025_000, 7_300_000, r8["40"]["mm_per_khz"]) + 15 * 25.4) < 0.5
    assert r8["20"]["mm_per_khz"] is None                       # fixed by the traps


def test_run_on_a_band_without_adjustment(tmp_path):
    asyncio.run(_fixed_band(tmp_path))


async def _fixed_band(tmp_path):
    radio = FakeRadio({"30": (10_128_000, 25_000)})
    m = make(radio, tmp_path)
    m.start("r8", "std", "de", ["30"])
    await finish(m)
    r = m.result["bands"]["30"]
    assert m.state["error"] is None and r["swr_min"] <= 1.1 and len(r["points"]) >= 10
    assert all(10_100_000 < f < 10_150_000 for f in radio.keyed_at)
