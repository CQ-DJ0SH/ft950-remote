"""Radial measurement: where the antenna resonates on each band, and by how
much each radial has to be made shorter or longer.

A trap vertical like Diamond's CP-6AR is tuned band by band with the length of
that band's radial: longer lowers the resonant frequency, shorter raises it,
by a rate the manufacturer gives in mm per kHz (Table A of the manual). The
manual's procedure is "transmit, read the VSWR, trim, repeat". This does the
transmitting and reading: a carrier of the lowest power the radio has, stepped
across the band — coarse first, then fine around the dip — with the SWR meter
read at each step. The frequency of the lowest SWR is the resonance; its
distance to the wanted frequency times the rate is the length to change.

The radio's own antenna tuner is taken out of line for the run (it would match
the antenna and hide what the radials do) and put back afterwards, as are
frequency, mode and power.

The carrier is the transmitter's TUNE tone in DATA-U, keyed anew for every
step: the frequency never moves while the transmitter is on.
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
from pathlib import Path
from typing import Awaitable, Callable, Optional

log = logging.getLogger("ft950.antenna")

TONE_HZ = 1500.0          # the carrier is the dial frequency plus this (DATA-U)
POWER_W = 5               # the FT-950's lowest setting
SETTLE_S = 0.20           # key down → first meter reading
AGREE_RAW = 3             # two SWR readings this close (of 255) are taken as steady
MAX_READS = 4             # … otherwise up to this many, the median counts
MIN_PO_RAW = 13           # below about 1 W the SWR reading is noise
EDGE_HZ = 1_000           # the carrier stays this far inside the band limits
GRID_HZ = 500             # carrier frequencies are multiples of this
KEY_MAX_S = 3.0           # watchdog per step, far above what a step needs

# Raw RM5/RM6 → watts / SWR: hamlib's FT-950 calibration points (as the UI's).
PO_CAL = [(0, 0.0), (10, 0.8), (50, 8.0), (100, 26.0), (150, 54.0), (200, 92.0), (250, 140.0)]
SWR_CAL = [(0, 1.0), (12, 1.0), (39, 1.35), (65, 1.5), (89, 2.0), (242, 5.0)]


def _interp(tab: list[tuple[float, float]], x: float) -> float:
    if x <= tab[0][0]:
        return tab[0][1]
    for (x0, y0), (x1, y1) in zip(tab, tab[1:]):
        if x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    (x0, y0), (x1, y1) = tab[-2], tab[-1]
    return y0 + (y1 - y0) * (x - x0) / (x1 - x0)


def swr_of(raw: float) -> float:
    return round(_interp(SWR_CAL, raw), 2)


def watts_of(raw: float) -> float:
    return round(_interp(PO_CAL, raw), 1)


# Band limits per frequency plan (Hz) — the sweep never leaves them.
PLANS: dict[str, dict[str, tuple[int, int]]] = {
    "de": {"160": (1_810_000, 2_000_000), "60": (5_351_500, 5_366_500),
           "80": (3_500_000, 3_800_000), "40": (7_000_000, 7_200_000),
           "30": (10_100_000, 10_150_000), "20": (14_000_000, 14_350_000), "17": (18_068_000, 18_168_000),
           "15": (21_000_000, 21_450_000),
           "12": (24_890_000, 24_990_000), "10": (28_000_000, 29_700_000), "6": (50_030_000, 51_000_000)},
    "r1": {"160": (1_810_000, 2_000_000), "60": (5_351_500, 5_366_500),
           "80": (3_500_000, 3_800_000), "40": (7_000_000, 7_200_000),
           "30": (10_100_000, 10_150_000), "20": (14_000_000, 14_350_000), "17": (18_068_000, 18_168_000),
           "15": (21_000_000, 21_450_000),
           "12": (24_890_000, 24_990_000), "10": (28_000_000, 29_700_000), "6": (50_000_000, 52_000_000)},
    "r2": {"160": (1_800_000, 2_000_000), "60": (5_330_500, 5_406_400),
           "80": (3_500_000, 4_000_000), "40": (7_000_000, 7_300_000),
           "30": (10_100_000, 10_150_000), "20": (14_000_000, 14_350_000), "17": (18_068_000, 18_168_000),
           "15": (21_000_000, 21_450_000),
           "12": (24_890_000, 24_990_000), "10": (28_000_000, 29_700_000), "6": (50_000_000, 54_000_000)},
    "r3": {"160": (1_800_000, 2_000_000), "60": (5_351_500, 5_366_500),
           "80": (3_500_000, 3_900_000), "40": (7_000_000, 7_300_000),
           "30": (10_100_000, 10_150_000), "20": (14_000_000, 14_350_000), "17": (18_068_000, 18_168_000),
           "15": (21_000_000, 21_450_000),
           "12": (24_890_000, 24_990_000), "10": (28_000_000, 29_700_000), "6": (50_000_000, 54_000_000)},
}

# Wanted frequency per band and use, kHz. FT8/FT4: the dial frequency plus the
# 1.5 kHz the signals sit above it. CW and SSB: the middle of what is used most
# (Region 1 band plan); on 6 m the calling frequencies. 60 m is 15 kHz wide in
# most countries: FT8 and FT4 share 5357 kHz there.
TARGETS: dict[str, dict[str, float]] = {
    "ft8": {"160": 1841.5, "60": 5358.5, "80": 3574.5, "40": 7075.5, "30": 10137.5, "20": 14075.5, "17": 18101.5,
            "15": 21075.5, "12": 24916.5, "10": 28075.5, "6": 50314.5},
    "ft4": {"160": 1841.5, "60": 5358.5, "80": 3576.5, "40": 7049.0, "30": 10141.5, "20": 14081.5, "17": 18105.5,
            "15": 21141.5, "12": 24920.5, "10": 28181.5, "6": 50319.5},
    "cw": {"160": 1825.0, "60": 5352.5, "80": 3535.0, "40": 7020.0, "30": 10115.0, "20": 14035.0, "17": 18080.0,
           "15": 21035.0, "12": 24900.0, "10": 28035.0, "6": 50090.0},
    # no SSB on 30 m: that band then takes the FT8 frequency
    "ssb": {"160": 1850.0, "60": 5362.0, "80": 3700.0, "40": 7130.0, "20": 14240.0, "17": 18140.0, "15": 21300.0,
            "12": 24950.0, "10": 28500.0, "6": 50150.0},
}
TARGET_NAMES = {"ft8": "FT8", "ft4": "FT4", "cw": "CW", "ssb": "SSB"}

# Antenna data, from each maker's manual. Per band: "part" — what is adjusted;
# "mm_per_khz" — its length per kHz (None: nothing to adjust on that band);
# "typical" — the manual's starting length per arrangement in mm, where it gives
# one; the sweep's coarse and fine step in kHz — the coarse step no wider than
# the dip, or a narrow one (CP-6AR on 75 m: ±9 kHz at SWR 1.5) is stepped over;
# "half_bw_khz" — half the width the manual states, where it does. On all three
# a longer part lowers the resonant frequency.
_IN = 25.4


def _b(label, part, mm_per_khz, coarse, fine, typical=None, half_bw=None) -> dict:
    return {"label": label, "part": part,
            "mm_per_khz": None if mm_per_khz is None else round(mm_per_khz, 4),
            "typical": typical, "half_bw_khz": half_bw, "coarse_khz": coarse, "fine_khz": fine}


MODELS: dict[str, dict] = {
    "cp6ar": {
        "name": "Diamond CP-6AR",
        "note": "Table A of the CP-6AR manual: each band has its own radial, and a "
                "longer radial lowers the resonant frequency. Maximum carrier power 70 W.",
        "styles": {"spread": "Spread around", "onedir": "One direction"},
        "bands": {
            "80": _b("75/80 m", "radial", 5.0, 10, 2, {"spread": 540, "onedir": 450}, 9),
            "40": _b("40 m", "radial", 1.0, 10, 2.5, {"spread": 470, "onedir": 440}, 14),
            "20": _b("20 m", "radial", 0.75, 25, 5, {"spread": 490, "onedir": 400}, 50),
            "15": _b("15 m", "radial", 0.64, 30, 10, {"spread": 540, "onedir": 460}, 100),
            "10": _b("10 m", "radial", 0.7, 100, 20, {"spread": 420, "onedir": 380}, 125),
            "6": _b("6 m", "radial", 0.05, 100, 25, {"spread": 420, "onedir": 300}, 1000),
        },
    },
    # Hy-Gain AV-640, Chart A (centre-of-band dimensions) and Chart B ("17 KHz
    # per inch" … "300 KHz per ½ inch") of the manual. 40 m: tube L40; 30, 20 and
    # 15 m: one spoke of that band's capacity hat; 17, 12, 10 and 6 m: the stub.
    "av640": {
        "name": "Hy-Gain AV-640",
        "note": "Charts A and B of the AV-640 manual: 40 m is set with tube L40, 30, 20 "
                "and 15 m by cutting one spoke of that band's capacity hat (a spoke can "
                "only be shortened; a longer one is made from a spare), 17, 12, 10 and "
                "6 m with the stub. The manual asks for less than 5 W when measuring.",
        "styles": {"std": "Standard"},
        "bands": {
            "40": _b("40 m", "tube L40", _IN / 17, 10, 2.5, {"std": 533}),
            "30": _b("30 m", "hat spoke", _IN / 50, 5, 1, {"std": 597}),
            "20": _b("20 m", "hat spoke", _IN / 100, 25, 5, {"std": 254}),
            "17": _b("17 m", "stub L17", _IN / 2 / 60, 10, 2.5, {"std": 4089}),
            "15": _b("15 m", "hat spoke", _IN / 100, 30, 10, {"std": 127}),
            "12": _b("12 m", "stub L12", _IN / 2 / 150, 10, 2.5, {"std": 2946}),
            "10": _b("10 m", "stub L10", _IN / 2 / 100, 100, 20, {"std": 2565}),
            "6": _b("6 m", "stub L6", _IN / 2 / 300, 100, 25, {"std": 1410}),
        },
    },
    # Cushcraft R8: the manual has tune charts for 40 m (tube BH: 7.025 MHz at
    # 20 in … 7.300 MHz at 5 in, so 15 in over 275 kHz) and 6 m (stub SB:
    # 50.25 MHz at 4.5 in, 50.8 MHz at 3.5 in — 1 in over 550 kHz in the part
    # of the band used here). The other six bands are fixed by the traps.
    # Widths: the manual's 2:1 figures, halved.
    "r8": {
        "name": "Cushcraft R8",
        "note": "Tune charts of the R8 manual: 40 m is set with tube BH above the top "
                "trap, 6 m with stub SB; the rates are worked out from those charts. "
                "The other six bands are fixed by the traps and are only measured. "
                "Power rating 1500 W.",
        "styles": {"std": "Standard"},
        "bands": {
            "40": _b("40 m", "tube BH", 15 * _IN / 275, 15, 2.5, {"std": 406}, 75),
            "30": _b("30 m", None, None, 5, 1, None, 25),
            "20": _b("20 m", None, None, 25, 5, None, 175),
            "17": _b("17 m", None, None, 10, 2.5, None, 50),
            "15": _b("15 m", None, None, 30, 10, None, 225),
            "12": _b("12 m", None, None, 10, 2.5, None, 50),
            "10": _b("10 m", None, None, 100, 20, None, 750),
            "6": _b("6 m", "stub SB", _IN / 550, 100, 25, {"std": 114}, 750),
        },
    },
    # Any other antenna, on every band the FT-950 transmits on. No maker's rate:
    # the adjustment is given as a share of the element's length instead — a
    # resonant element's length goes with 1 / frequency, so a resonance 1 % too
    # high wants the element 1 % longer.
    "generic": {
        "name": "Generic antenna",
        "relative": True,
        "note": "Any antenna, on every band of the FT-950. The adjustment is given in "
                "percent of the length of the element that sets the band; loaded or "
                "trapped elements react more strongly, so approach in steps. 60 m is "
                "measured only if the radio transmits there.",
        "styles": {"std": "Standard"},
        "bands": {
            "160": _b("160 m", None, None, 10, 2.5),
            "80": _b("80 m", None, None, 15, 2.5),
            "60": _b("60 m", None, None, 1.5, 0.5),
            "40": _b("40 m", None, None, 10, 2.5),
            "30": _b("30 m", None, None, 5, 1),
            "20": _b("20 m", None, None, 25, 5),
            "17": _b("17 m", None, None, 10, 2.5),
            "15": _b("15 m", None, None, 30, 10),
            "12": _b("12 m", None, None, 10, 2.5),
            "10": _b("10 m", None, None, 100, 20),
            "6": _b("6 m", None, None, 100, 25),
        },
    },
}
BAND_ORDER = ["160", "80", "60", "40", "30", "20", "17", "15", "12", "10", "6"]


def catalog() -> dict:
    return {"models": MODELS, "plans": {k: v for k, v in PLANS.items()},
            "targets": TARGETS, "target_names": TARGET_NAMES,
            "power_w": POWER_W, "band_order": BAND_ORDER}


# -- sweep plan ---------------------------------------------------------------
def _lowest(lo: int) -> int:
    """Lowest carrier in a band: the dial sits TONE_HZ below the carrier and
    has to be inside the band as well, or the radio refuses to transmit."""
    return -(-(lo + int(TONE_HZ) + GRID_HZ) // GRID_HZ) * GRID_HZ


def _highest(hi: int) -> int:
    """Highest carrier: EDGE_HZ inside the band, on the grid (60 m ends on odd
    frequencies)."""
    return (hi - EDGE_HZ) // GRID_HZ * GRID_HZ


def coarse_points(lo: int, hi: int, step_khz: float) -> list[int]:
    """Carrier frequencies across the band, both ends included (inside EDGE_HZ)."""
    a, b, step = _lowest(lo), _highest(hi), int(step_khz * 1000)
    n = max(1, round((b - a) / step))
    return sorted({int(round((a + (b - a) * i / n) / GRID_HZ)) * GRID_HZ for i in range(n + 1)})


def fine_points(lo: int, hi: int, centre: int, coarse_khz: float, fine_khz: float,
                done: set[int]) -> list[int]:
    """Steps of ``fine_khz`` one coarse step to either side of the dip."""
    a, b, step = _lowest(lo), _highest(hi), int(fine_khz * 1000)
    span = int(coarse_khz * 1000)
    out, f = [], centre - span
    while f <= centre + span:
        if a <= f <= b and f not in done:
            out.append(f)
        f += step
    return out


# -- analysis -----------------------------------------------------------------
def analyse(points: list[dict], lo: int, hi: int) -> dict:
    """Resonance, lowest SWR and the width at 1.5 from measured points.

    ``points``: {"hz", "swr", "ok"}. The lowest SWR is refined with a parabola
    through it and its neighbours. A lowest value at the first or last point
    means the dip lies beyond that band edge: ``edge`` says which.
    """
    pts = sorted((p for p in points if p.get("ok")), key=lambda p: p["hz"])
    if len(pts) < 3:
        return {"res_hz": None, "swr_min": None, "edge": None, "bw15": None, "flat": None,
                "error": "no usable reading" if not pts else "too few readings"}
    lowest = min(p["swr"] for p in pts)
    flat = [i for i, p in enumerate(pts) if p["swr"] <= lowest + 0.005]
    i = flat[len(flat) // 2]
    # a flat bottom (the meter is coarse below 1.3): its middle
    res = (pts[flat[0]]["hz"] + pts[flat[-1]]["hz"]) / 2
    at_lo, at_hi = flat[0] == 0, flat[-1] == len(pts) - 1
    if at_lo and at_hi:
        return {"res_hz": None, "swr_min": round(lowest, 2), "edge": None, "bw15": None,
                "flat": None, "error": "no dip in the band"}
    edge = "low" if at_lo else "high" if at_hi else None
    if edge is None and len(flat) == 1:
        (x0, y0), (x1, y1), (x2, y2) = [(pts[j]["hz"], pts[j]["swr"]) for j in (i - 1, i, i + 1)]
        d = (x0 - x1) * (x0 - x2) * (x1 - x2)
        a = (x2 * (y1 - y0) + x1 * (y0 - y2) + x0 * (y2 - y1)) / d
        b = (x2 * x2 * (y0 - y1) + x1 * x1 * (y2 - y0) + x0 * x0 * (y1 - y2)) / d
        if a > 0:
            res = max(x0, min(x2, -b / (2 * a)))

    def cross(rng) -> Optional[float]:
        prev = None
        for j in rng:
            p = pts[j]
            if p["swr"] > 1.5:
                if prev is None:
                    return float(p["hz"])
                q = pts[prev]
                return q["hz"] + (p["hz"] - q["hz"]) * (1.5 - q["swr"]) / (p["swr"] - q["swr"])
            prev = j
        return None

    bw = None
    if lowest <= 1.5:
        left, right = cross(range(i, -1, -1)), cross(range(i, len(pts)))
        bw = [round(left) if left else None, round(right) if right else None]
    # "flat": the range of the lowest readings. The meter cannot tell values
    # below about 1.1 apart, so a good antenna shows a flat bottom — anywhere
    # in it is as good as the resonance itself.
    return {"res_hz": round(res), "swr_min": round(lowest, 2), "edge": edge, "bw15": bw,
            "flat": [pts[flat[0]]["hz"], pts[flat[-1]]["hz"]], "error": None}


def correction_mm(res_hz: float, target_hz: float, mm_per_khz: float) -> float:
    """Length to change: negative = shorten. Resonance below the wanted
    frequency means the radial is too long."""
    return round((res_hz - target_hz) / 1000 * mm_per_khz, 1)


# -- the run ------------------------------------------------------------------
class AntennaBusy(RuntimeError):
    pass


class RadialMeter:
    """One measurement run at a time; state for the UI in ``status()``.

    The radio is reached through four callables so the run can be tested
    without one: ``status()`` → the service's status dict, ``run(fn, *args)``
    → a driver call, ``key(hz, seconds)`` / ``unkey()`` → the transmitter's
    tune tone, ``driver()`` → the FT950 object.
    """

    def __init__(self, status: Callable[[], dict], run: Callable[..., Awaitable],
                 driver: Callable[[], object], key: Callable[[float, float], Awaitable],
                 unkey: Callable[[], Awaitable], store: Optional[Path] = None,
                 blocked: Optional[Callable[[], Optional[str]]] = None,
                 sleep: Callable[[float], Awaitable] = asyncio.sleep,
                 hold: Optional[Callable[[str, bool], None]] = None) -> None:
        self._status, self._run, self._driver = status, run, driver
        self._key, self._unkey, self._sleep = key, unkey, sleep
        self._blocked = blocked or (lambda: None)
        # hold("poll" | "slow", on): keep the service's status reads off the
        # serial line. Measured without: each step was keyed for 1.7 s, the
        # three meter readings waiting behind status reads.
        self._hold = hold or (lambda kind, on: None)
        self.store = store
        self._task: Optional[asyncio.Task] = None
        self._stop = False
        self.state: dict = {"running": False, "band": None, "done": 0, "total": 0,
                            "error": None, "note": None}
        self.result: dict = {"model": None, "style": None, "plan": None, "at": None,
                             "bands": {}, "previous": {}}
        self._load()

    # -- persistence: the last run survives a restart, so the next one can be
    # compared with it after the radials were changed
    def _load(self) -> None:
        if self.store and self.store.exists():
            try:
                self.result.update(json.loads(self.store.read_text()))
            except (OSError, ValueError) as exc:
                log.warning("Radial measurement not loaded: %s", exc)

    def _save(self) -> None:
        if not self.store:
            return
        try:
            tmp = self.store.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.result))
            tmp.replace(self.store)
        except OSError as exc:
            log.warning("Radial measurement not saved: %s", exc)

    def status(self) -> dict:
        return {**self.state, "result": self.result}

    # -- control -------------------------------------------------------------
    def start(self, model: str, style: str, plan: str, bands: list[str]) -> dict:
        if self.state["running"]:
            raise AntennaBusy("A measurement is already running")
        m = MODELS.get(model)
        if not m:
            raise ValueError(f"unknown antenna {model!r}")
        if style not in m["styles"]:
            raise ValueError(f"unknown radial arrangement {style!r}")
        if plan not in PLANS:
            raise ValueError(f"unknown frequency plan {plan!r}")
        bands = [b for b in BAND_ORDER if b in bands and b in m["bands"]]
        if not bands:
            raise ValueError("No band selected")
        st = self._status()
        if not st.get("connected"):
            raise RuntimeError("Radio not connected")
        if st.get("tx"):
            raise AntennaBusy("The radio is transmitting")
        why = self._blocked()
        if why:
            raise AntennaBusy(why)
        self._stop = False
        self.state = {"running": True, "band": bands[0], "done": 0, "total": 0,
                      "error": None, "note": "preparing"}
        self._task = asyncio.create_task(self._measure(model, style, plan, bands))
        return self.status()

    async def stop(self) -> dict:
        """Abort: unkey at once, the run then restores the radio."""
        if self.state["running"]:
            self._stop = True
            await self._unkey()
            if self._task:
                try:
                    await asyncio.wait_for(asyncio.shield(self._task), 8)
                except (asyncio.TimeoutError, Exception):  # noqa: BLE001
                    pass
        return self.status()

    # -- the measurement -----------------------------------------------------
    async def _measure(self, model: str, style: str, plan: str, bands: list[str]) -> None:
        m, radio = MODELS[model], self._driver()
        st = self._status()
        before = {"hz": (st.get("vfo") or {}).get("freq_hz"),
                  "mode": (st.get("vfo") or {}).get("mode"),
                  "power": st.get("power"), "tuner": st.get("tuner")}
        if self.result.get("model") != model or self.result.get("style") != style:
            self.result.update(bands={}, previous={})      # another antenna: nothing to compare
        self.result.update(model=model, style=style, plan=plan)
        log.info("Radial measurement: %s (%s), bands %s, %d W, tuner bypassed",
                 m["name"], style, ",".join(bands), POWER_W)
        try:
            if before["tuner"] not in (None, "0"):
                await self._run(radio.set_tuner, False)
            await self._run(radio.set_power, POWER_W)
            if before["mode"] != "DATA-U":
                await self._run(radio.set_mode, "DATA-U")
            await self._wait_mode("DATA-U")
            self._hold("slow", True)
            for band in bands:
                if self._stop:
                    break
                await self._band(m, plan, band)
            self.state["note"] = "stopped" if self._stop else "finished"
        except Exception as exc:  # noqa: BLE001
            log.warning("Radial measurement aborted: %s", exc)
            self.state["error"] = str(exc)
        finally:
            try:
                await self._unkey()
            except Exception as exc:  # noqa: BLE001
                log.error("unkey after measurement failed: %s", exc)
            self._hold("poll", False)
            self._hold("slow", False)
            await self._sleep(0.3)               # transmit → receive
            for what, fn, arg in (("mode", "set_mode", before["mode"]),
                                  ("frequency", "set_freq", before["hz"]),
                                  ("power", "set_power", before["power"]),
                                  ("tuner", "set_tuner", before["tuner"] == "1"
                                   if before["tuner"] not in (None, "0") else None)):
                if arg is None:
                    continue
                for attempt in range(3):         # the radio drops writes right after a carrier
                    try:
                        await self._run(getattr(radio, fn), arg)
                        break
                    except Exception as exc:  # noqa: BLE001
                        if attempt < 2:
                            await self._sleep(0.3)
                            continue
                        log.error("Radial measurement: %s not restored: %s", what, exc)
                        self.state["error"] = (self.state["error"] or "") + f" — {what} not restored"
            self.result["at"] = time.time()
            self._save()
            self.state.update(running=False, band=None)

    async def _wait_mode(self, mode: str) -> None:
        """The transmitter checks the mode in the polled status: wait for it."""
        for _ in range(40):
            if ((self._status().get("vfo") or {}).get("mode")) == mode:
                return
            await self._sleep(0.1)
        raise RuntimeError(f"Radio did not switch to {mode}")

    async def _band(self, m: dict, plan: str, band: str) -> None:
        spec, (lo, hi) = m["bands"][band], PLANS[plan][band]
        coarse = coarse_points(lo, hi, spec["coarse_khz"])
        old = self.result["bands"].get(band)
        if old and old.get("points"):
            self.result["previous"][band] = {"points": old["points"], "res_hz": old.get("res_hz"),
                                             "swr_min": old.get("swr_min")}
        rec = {"lo": lo, "hi": hi, "points": [], "res_hz": None, "swr_min": None,
               "edge": None, "bw15": None, "flat": None, "error": None}
        self.result["bands"][band] = rec
        self.state.update(band=band, done=0, total=len(coarse), note="coarse")
        first = True
        for hz in coarse:
            if self._stop:
                return
            await self._point(rec, hz, first)
            first = False
            self.state["done"] += 1
        ok = [p for p in rec["points"] if p["ok"]]
        if not ok:
            # nothing to refine; the other bands are still measured
            rec["error"] = "no output power"
            log.warning("Radial measurement %s: no output power", spec["label"])
            return
        centre = min(ok, key=lambda p: p["raw"])["hz"]
        fine = fine_points(lo, hi, centre, spec["coarse_khz"], spec["fine_khz"],
                           {p["hz"] for p in rec["points"]})
        self.state.update(total=self.state["total"] + len(fine), note="fine")
        for hz in fine:
            if self._stop:
                return
            await self._point(rec, hz, False)
            self.state["done"] += 1
        rec.update(analyse(rec["points"], lo, hi))
        log.info("Radial measurement %s: resonance %s Hz, SWR %s, %d points", spec["label"],
                 rec["res_hz"], rec["swr_min"], len(rec["points"]))

    async def _tune_to(self, radio, dial: int) -> None:
        """Set the dial, receiving. Measured: straight after a carrier the
        FT-950 drops an FA write (it read back the old frequency) — so wait
        until it reports receive, and try again if the write did not take."""
        for _ in range(20):
            if not await asyncio.to_thread(radio.transmitting):
                break
            await self._sleep(0.05)
        else:
            raise RuntimeError("Radio stays on transmit")
        await self._sleep(0.1)
        for attempt in range(4):
            try:
                # not through service.run: that asks for a full status read
                # (~25 queries) which then holds the serial line while the
                # carrier is on — measured: 1.8 s keyed per step instead of 0.4
                await asyncio.to_thread(radio.set_freq, dial)
                return
            except Exception as exc:  # noqa: BLE001
                if attempt == 3:
                    raise
                log.info("frequency write not taken (%d/4): %s", attempt + 1, exc)
                await self._sleep(0.25)

    async def _point(self, rec: dict, hz: int, band_change: bool) -> None:
        """One step: tune (receiving), key, read the meters, unkey."""
        radio = self._driver()
        self._hold("poll", True)          # from here the serial line is this step's
        try:
            await self._step(rec, radio, hz, band_change)
        finally:
            self._hold("poll", False)     # the status catches up between steps

    async def _step(self, rec: dict, radio, hz: int, band_change: bool) -> None:
        await self._tune_to(radio, int(hz - TONE_HZ))
        await self._sleep(0.6 if band_change else 0.12)     # band relays / PLL
        # The carrier is on only as long as the reading takes: power once,
        # then SWR until two readings in a row agree (usually the first two).
        p, swr = 0, []
        await self._key(TONE_HZ, KEY_MAX_S)
        try:
            await self._sleep(SETTLE_S)
            if not self._stop:
                p = await asyncio.to_thread(radio.meter, 5)
            while not self._stop and len(swr) < MAX_READS:
                swr.append(await asyncio.to_thread(radio.meter, 6))
                if len(swr) >= 2 and abs(swr[-1] - swr[-2]) <= AGREE_RAW:
                    swr = swr[-2:]
                    break
        finally:
            await self._unkey()
        if self._stop or not swr:
            return
        s = sorted(swr)[len(swr) // 2]
        rec["points"].append({"hz": int(hz), "raw": s, "swr": swr_of(s), "po": watts_of(p),
                              "ok": p >= MIN_PO_RAW})
        rec["points"].sort(key=lambda q: q["hz"])
