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
    "de": {"80": (3_500_000, 3_800_000), "40": (7_000_000, 7_200_000),
           "20": (14_000_000, 14_350_000), "15": (21_000_000, 21_450_000),
           "10": (28_000_000, 29_700_000), "6": (50_030_000, 51_000_000)},
    "r1": {"80": (3_500_000, 3_800_000), "40": (7_000_000, 7_200_000),
           "20": (14_000_000, 14_350_000), "15": (21_000_000, 21_450_000),
           "10": (28_000_000, 29_700_000), "6": (50_000_000, 52_000_000)},
    "r2": {"80": (3_500_000, 4_000_000), "40": (7_000_000, 7_300_000),
           "20": (14_000_000, 14_350_000), "15": (21_000_000, 21_450_000),
           "10": (28_000_000, 29_700_000), "6": (50_000_000, 54_000_000)},
    "r3": {"80": (3_500_000, 3_900_000), "40": (7_000_000, 7_300_000),
           "20": (14_000_000, 14_350_000), "15": (21_000_000, 21_450_000),
           "10": (28_000_000, 29_700_000), "6": (50_000_000, 54_000_000)},
}

# Wanted frequency per band and use, kHz. FT8/FT4: the dial frequency plus the
# 1.5 kHz the signals sit above it. CW and SSB: the middle of what is used most
# (Region 1 band plan); on 6 m the calling frequencies.
TARGETS: dict[str, dict[str, float]] = {
    "ft8": {"80": 3574.5, "40": 7075.5, "20": 14075.5, "15": 21075.5, "10": 28075.5, "6": 50314.5},
    "ft4": {"80": 3576.5, "40": 7049.0, "20": 14081.5, "15": 21141.5, "10": 28181.5, "6": 50319.5},
    "cw": {"80": 3535.0, "40": 7020.0, "20": 14035.0, "15": 21035.0, "10": 28035.0, "6": 50090.0},
    "ssb": {"80": 3700.0, "40": 7130.0, "20": 14240.0, "15": 21300.0, "10": 28500.0, "6": 50150.0},
}
TARGET_NAMES = {"ft8": "FT8", "ft4": "FT4", "cw": "CW", "ssb": "SSB"}

# Antenna data. Per band: mm of radial per kHz, the manual's typical adjustment
# length for each radial arrangement (mm), half the width at SWR 1.5 (kHz), and
# the sweep's coarse and fine step (kHz) — the coarse step no wider than the
# dip, or a narrow one (75 m: ±9 kHz) is stepped over.
MODELS: dict[str, dict] = {
    "cp6ar": {
        "name": "Diamond CP-6AR",
        "note": "Table A of the CP-6AR manual. A longer radial lowers the resonant "
                "frequency. Maximum carrier power 70 W.",
        "styles": {"spread": "Spread around", "onedir": "One direction"},
        "bands": {
            "80": {"label": "75/80 m", "mm_per_khz": 5.0, "typical": {"spread": 540, "onedir": 450},
                   "half_bw_khz": 9, "coarse_khz": 10, "fine_khz": 2},
            "40": {"label": "40 m", "mm_per_khz": 1.0, "typical": {"spread": 470, "onedir": 440},
                   "half_bw_khz": 14, "coarse_khz": 10, "fine_khz": 2.5},
            "20": {"label": "20 m", "mm_per_khz": 0.75, "typical": {"spread": 490, "onedir": 400},
                   "half_bw_khz": 50, "coarse_khz": 25, "fine_khz": 5},
            "15": {"label": "15 m", "mm_per_khz": 0.64, "typical": {"spread": 540, "onedir": 460},
                   "half_bw_khz": 100, "coarse_khz": 30, "fine_khz": 10},
            "10": {"label": "10 m", "mm_per_khz": 0.7, "typical": {"spread": 420, "onedir": 380},
                   "half_bw_khz": 125, "coarse_khz": 100, "fine_khz": 20},
            "6": {"label": "6 m", "mm_per_khz": 0.05, "typical": {"spread": 420, "onedir": 300},
                  "half_bw_khz": 1000, "coarse_khz": 100, "fine_khz": 25},
        },
    },
}
BAND_ORDER = ["80", "40", "20", "15", "10", "6"]


def catalog() -> dict:
    return {"models": MODELS, "plans": {k: v for k, v in PLANS.items()},
            "targets": TARGETS, "target_names": TARGET_NAMES,
            "power_w": POWER_W, "band_order": BAND_ORDER}


# -- sweep plan ---------------------------------------------------------------
def _lowest(lo: int) -> int:
    """Lowest carrier in a band: the dial sits TONE_HZ below the carrier and
    has to be inside the band as well, or the radio refuses to transmit."""
    return lo + int(TONE_HZ) + GRID_HZ


def coarse_points(lo: int, hi: int, step_khz: float) -> list[int]:
    """Carrier frequencies across the band, both ends included (inside EDGE_HZ)."""
    a, b, step = _lowest(lo), hi - EDGE_HZ, int(step_khz * 1000)
    n = max(1, round((b - a) / step))
    return sorted({int(round((a + (b - a) * i / n) / GRID_HZ)) * GRID_HZ for i in range(n + 1)})


def fine_points(lo: int, hi: int, centre: int, coarse_khz: float, fine_khz: float,
                done: set[int]) -> list[int]:
    """Steps of ``fine_khz`` one coarse step to either side of the dip."""
    a, b, step = _lowest(lo), hi - EDGE_HZ, int(fine_khz * 1000)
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
        return {"res_hz": None, "swr_min": None, "edge": None, "bw15": None,
                "error": "no usable reading" if not pts else "too few readings"}
    lowest = min(p["swr"] for p in pts)
    flat = [i for i, p in enumerate(pts) if p["swr"] <= lowest + 0.005]
    i = flat[len(flat) // 2]
    # a flat bottom (the meter is coarse below 1.3): its middle
    res = (pts[flat[0]]["hz"] + pts[flat[-1]]["hz"]) / 2
    at_lo, at_hi = flat[0] == 0, flat[-1] == len(pts) - 1
    if at_lo and at_hi:
        return {"res_hz": None, "swr_min": round(lowest, 2), "edge": None, "bw15": None,
                "error": "no dip in the band"}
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
    return {"res_hz": round(res), "swr_min": round(lowest, 2), "edge": edge, "bw15": bw,
            "error": None}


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
                 sleep: Callable[[float], Awaitable] = asyncio.sleep) -> None:
        self._status, self._run, self._driver = status, run, driver
        self._key, self._unkey, self._sleep = key, unkey, sleep
        self._blocked = blocked or (lambda: None)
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
               "edge": None, "bw15": None, "error": None}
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
