"""FT8/FT4 decoding: UTC-aligned slices from AudioCapture, decoded by jt9.

jt9 (WSJT-X 2.7) is the decoder — its multi-pass subtraction and a-priori
decoding are what "very good decoding" means. Notes from jt9 --help and
first runs on the radio:

* default depth is 1 — always pass ``-d 3``;
* ``-c``/``-G`` (own call/grid) enable AP decoding of replies to us;
* jt9 reads 12 kHz mono 16-bit WAV named ``YYMMDD_HHMMSS.wav`` (the time
  column of its output comes from the name);
* first call per data dir pays ~1.5 s FFTW planning, later ~0.75 s (FT4).

Each cycle: wait until the period is fully captured, cut it with a little
context, resample to 12 kHz, write the WAV, decode in a subprocess while the
next period is already being captured, broadcast the results.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import logging
import math
import os
import re
import subprocess
import time
import wave
from collections import deque
from pathlib import Path
from typing import Callable, Optional

import numpy as np

from .audio import RATE, AudioCapture, apply_gain, to_12k
from . import dec_history
from .dxcc import Dxcc
from .tzguess import district_lon, utc_offset
from .state import ConnectionManager

log = logging.getLogger("ft950.digi")

# Free-frequency search (Hunt's own CQ): signal widths and the search range
SIG_BW = {"FT8": 50, "FT4": 83}
FREE_LO, FREE_HI, FREE_BIN = 600, 2400, 10
FREE_KEEP = 4                    # periods measured (both parities while listening)


def band_power(x48: np.ndarray) -> np.ndarray:
    """Mean power per FREE_BIN Hz from 0 to 3000 Hz over the slice (Welch,
    0.1 s frames): the energy view of the band - signals nobody decoded too."""
    n = RATE // FREE_BIN                                 # 0.1 s -> 10 Hz bins
    k = len(x48) // n
    if k < 2:
        return np.zeros(3000 // FREE_BIN)
    f = x48[:k * n].astype(np.float32).reshape(k, n) * np.hanning(n).astype(np.float32)
    p = (np.abs(np.fft.rfft(f, axis=1)) ** 2).mean(axis=0)
    return p[:3000 // FREE_BIN]


def free_frequency(periods: list[tuple[np.ndarray, list[int]]], mode: str,
                   lo: int = FREE_LO, hi: int = FREE_HI) -> Optional[int]:
    """Lowest-tone offset for a CQ in the widest free gap between lo and hi.
    periods: (band_power, decoded offsets) of the last periods. Occupied: every
    decoded signal (+-guard) and every bin more than 6 dB over the noise floor
    in any period. None without a measurement."""
    if not periods:
        return None
    bw, guard = SIG_BW.get(mode, 50), 20
    nb = 3000 // FREE_BIN
    busy = np.zeros(nb, dtype=bool)
    for p, dfs in periods:
        floor = float(np.median(p[200 // FREE_BIN:2800 // FREE_BIN])) or 1e-12
        busy |= p > 4 * floor
        for df in dfs:
            busy[max(0, (df - guard) // FREE_BIN):min(nb, (df + bw + guard) // FREE_BIN + 1)] = True
    a, b = lo // FREE_BIN, hi // FREE_BIN
    best, run0 = (0, None), None
    for i in range(a, b + 1):
        if i < b and not busy[i]:
            run0 = i if run0 is None else run0
        elif run0 is not None:
            if i - run0 > best[0]:
                best = (i - run0, run0)
            run0 = None
    width, start = best
    need = (bw + 2 * guard) // FREE_BIN
    if start is None or width < need:
        # nothing really free: the window with the least energy
        tot = sum(p for p, _ in periods)
        w = bw // FREE_BIN + 1
        sums = [float(tot[i:i + w].sum()) for i in range(a, b - w + 1)]
        return int((a + int(np.argmin(sums))) * FREE_BIN)
    mid = (start + width / 2) * FREE_BIN                 # centre of the gap
    return int(round((mid - bw / 2) / 10) * 10)


def grid_ll(grid: str) -> Optional[tuple[float, float]]:
    """Centre (lat, lon) of a Maidenhead locator, 4 or 6 characters."""
    g = (grid or "").strip().upper()
    if len(g) < 4 or not ("A" <= g[0] <= "R" and "A" <= g[1] <= "R" and g[2:4].isdigit()):
        return None
    lon = (ord(g[0]) - 65) * 20 - 180 + int(g[2]) * 2
    lat = (ord(g[1]) - 65) * 10 - 90 + int(g[3])
    if len(g) >= 6 and "A" <= g[4] <= "X" and "A" <= g[5] <= "X":
        return lat + (ord(g[5]) - 65) / 24 + 1 / 48, lon + (ord(g[4]) - 65) / 12 + 1 / 24
    return lat + 0.5, lon + 1.0


def distance_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    """Great-circle distance (haversine, mean earth radius)."""
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371.0 * math.asin(min(1.0, math.sqrt(h)))


MODES = {
    "FT8": {"period": 15.0, "flag": "-8", "tr": "15"},
    "FT4": {"period": 7.5, "flag": "-5", "tr": "7"},
}
# Dial frequencies (Hz) that select FT4 in AUTO mode; everything else is FT8.
# standard FT8 dials (WSJT-X defaults), so AUTO can tell the nearest one
FT8_DIALS = [1_840_000, 3_573_000, 5_357_000, 7_074_000, 10_136_000, 14_074_000,
             18_100_000, 21_074_000, 24_915_000, 28_074_000, 50_313_000, 50_323_000]
FT4_DIALS = [3_575_000, 7_047_500, 10_140_000, 14_080_000, 18_104_000,
             21_140_000, 24_919_000, 28_180_000, 50_318_000]
# Measured on the Pi 4 (FT8, ~34 signals): d1 3.8 s, d2 8.1 s, d3 14.9 s →
# going one level deeper costs about this factor.
DEPTH_COST = {1: 3.5, 2: 1.8}
# Decodes should be on screen a few seconds after the period, not 12 s later:
# the adaptive depth keeps a run under this (the hard limit stays one period).
LATENCY_BUDGET = {"FT8": 4.0, "FT4": 2.5}
# jt9 is single-threaded: the passband is split into overlapping parts that
# decode in parallel (one core stays free for audio and the web server).
PARTS = max(1, min(3, (os.cpu_count() or 1) - 1))
PART_OVERLAP_HZ = 60           # a 50 Hz FT8 signal on a seam is seen by both parts


def split_band(lo: int, hi: int, parts: int = PARTS,
               last_df: Optional[list[int]] = None) -> list[tuple[int, int]]:
    """``parts`` sub-ranges of lo..hi that overlap by PART_OVERLAP_HZ.

    jt9's run time follows the number of signals, not the bandwidth (measured:
    a 100 Hz strip 0.4 s, the busy middle third 3.5 s of a 6.6 s full pass),
    so the seams are put at the quantiles of the previous period's decodes:
    each part gets about the same number of stations. Without enough
    history the band is cut into equal widths."""
    if parts <= 1 or hi - lo < 600:
        return [(lo, hi)]
    dfs = sorted(f for f in (last_df or []) if lo <= f <= hi)
    if len(dfs) >= 3 * parts:
        cuts = [dfs[len(dfs) * i // parts] for i in range(1, parts)]
    else:
        cuts = [round(lo + i * (hi - lo) / parts) for i in range(1, parts)]
    edges = [lo, *cuts, hi]
    return [(max(lo, edges[i] - PART_OVERLAP_HZ // 2), min(hi, edges[i + 1] + PART_OVERLAP_HZ // 2))
            for i in range(parts) if edges[i + 1] > edges[i]]


def dedupe(decodes: list[dict]) -> list[dict]:
    """One row per message: a signal decoded by two overlapping parts (same
    text, within 20 Hz) is kept once, with the better SNR."""
    out: list[dict] = []
    for d in sorted(decodes, key=lambda d: -d.get("snr", -99)):
        if not any(o["msg"] == d["msg"] and abs(o["df"] - d["df"]) <= 20 for o in out):
            out.append(d)
    return sorted(out, key=lambda d: d["df"])
CONTEXT = 0.25          # seconds of audio on each side, cropped after resampling
SLICE_WAIT = 1.5        # wait this long for a slice the capture has not finished yet
# Early pass while a QSO runs: depth 1 on the audio up to just after the
# nominal end of a signal (start 0.5 s + 12.64 s / 5.04 s). Measured on the
# Pi 4, busy 20 m band: full band 2.0-3.1 s (≈80 % of the decodes), ±150 Hz
# around the partner 0.4-0.5 s — in time to answer in the next period.
EARLY_AT = {"FT8": 13.4, "FT4": 5.74}
DIGI_MODES = ("DATA-U", "USB")

# "140030   5  0.1  722 +  9A2VX EW2MS KO34"  (FT8 uses "~", FT4 "+")
_LINE = re.compile(r"^(\d{6})\s+(-?\d+)\s+(-?\d+\.\d)\s+(\d+)\s+([~+])\s+(.*?)\s*$")
_AP = re.compile(r"\s+(a\d|\?)$")


def parse_jt9(text: str) -> list[dict]:
    out = []
    for line in text.splitlines():
        m = _LINE.match(line)
        if not m:
            continue
        msg, marks = m.group(6), []
        # jt9 can append two markers to an a-priori decode: "? a2"
        while (a := _AP.search(msg)):
            marks.insert(0, a.group(1))
            msg = msg[:a.start()].rstrip()
        ap = " ".join(marks) or None
        out.append({"utc": m.group(1), "snr": int(m.group(2)),
                    "dt": float(m.group(3)), "df": int(m.group(4)),
                    "msg": msg, "ap": ap})
    return out


_CALL = re.compile(r"^<?(?=[A-Z0-9/]*\d)(?=[A-Z0-9/]*[A-Z])[A-Z0-9/]{3,}>?$")
_GRID = re.compile(r"^[A-R]{2}\d{2}$")
_REPORT = re.compile(r"^R?[+-]\d{2}$")


def analyse(msg: str) -> dict:
    """Who calls whom, and which QSO step this is.

    ``CQ [DX|POTA|…] CALL GRID`` → CQ; ``TO FROM X`` with X a grid, report,
    R-report, RRR, RR73 or 73; anything else is free text.
    """
    tok = msg.upper().split()
    if not tok:
        return {"kind": "text", "from": None, "to": None}
    if tok[0] == "CQ":
        rest = tok[1:]
        if len(rest) >= 2 and not _CALL.match(rest[0]):
            rest = rest[1:]                      # directed CQ: DX, POTA, EU …
        frm = rest[0].strip("<>") if rest and _CALL.match(rest[0]) else None
        return {"kind": "CQ", "from": frm, "to": None,
                "grid": rest[1] if len(rest) > 1 and _GRID.match(rest[1]) else None}
    if len(tok) >= 2 and _CALL.match(tok[0]) and _CALL.match(tok[1]):
        last = tok[2] if len(tok) > 2 else ""
        # RR73 is also a valid grid square (Arctic Ocean) — WSJT-X gives the
        # QSO meaning precedence, so test the sign-offs first.
        kind = (last if last in ("RRR", "RR73", "73") else
                "grid" if _GRID.match(last) else
                "report" if _REPORT.match(last) and not last.startswith("R") else
                "rreport" if _REPORT.match(last) else
                "call" if not last else "text")
        return {"kind": kind, "to": tok[0].strip("<>"), "from": tok[1].strip("<>"),
                "grid": last if kind == "grid" else None}
    return {"kind": "text", "from": None, "to": None}


def std_call(call: str) -> bool:
    """A call FT8/FT4 can carry in full in a standard message (WSJT-X's stdcall
    in packjt77): up to 6 characters, the call area digit at position 2 or 3
    with at least one letter before it and at most 3 letters after; /P and /R
    are allowed on top."""
    c = re.sub(r"/[PR]$", "", call.upper())
    if "/" in c or not 3 <= len(c) <= 6 or not c.isalnum():
        return False
    area = next((i for i in range(len(c) - 1, 0, -1) if c[i].isdigit()), -1)
    pre, suf = c[:area], c[area + 1:]
    return (area in (1, 2) and any(ch.isalpha() for ch in pre)
            and sum(ch.isdigit() for ch in pre) < area and suf.isalpha() and len(suf) <= 3)



class HashCalls:
    """Calls for jt9's hash tables, carried from one period to the next.

    A call that does not fit a standard message (EB5EEV/1, DJ0SH/T) is sent as
    a hash, and so is its partner's in the messages that carry it in full.
    WSJT-X resolves them from what it heard earlier in the session; a jt9
    started per period forgets, and prints ``<...>``. The own builds read the
    file named in JT9_HASHCALLS at start (load_hash_calls in packjt77.f90),
    Debian's jt9 ignores it.

    Kept are the calls that can turn up hashed at all: non-standard ones, and
    the calls in a message that has a hashed call in it. Not everything heard:
    the short hash has 4096 values, so a full band's calls would put a wrong
    name on an unknown one more often than a right one.
    """
    TTL = 3600.0
    MAX = 300

    def __init__(self, path: Path) -> None:
        self.path = path
        self._calls: dict[str, float] = {}       # call -> last heard, oldest first
        self._written: Optional[str] = None

    @staticmethod
    def calls_of(msg: str) -> tuple[list[str], bool]:
        """The calls in a message and whether one of them came as a hash."""
        tok = msg.upper().split()
        if not tok:
            return [], False
        if tok[0] == "CQ":
            frm = analyse(msg)["from"]
            return ([frm] if frm else []), False
        if len(tok) >= 4 and tok[1] == "RR73;":   # DXpedition: A RR73; B <FOX> -12
            cand = [tok[0], tok[2], tok[3]]
        else:
            cand = tok[:2]
        if len(cand) < 2 or not all(t == "<...>" or _CALL.match(t) for t in cand):
            return [], False
        return ([t.strip("<>") for t in cand if t != "<...>"],
                any(t.startswith("<") for t in cand))

    def note(self, decodes: list[dict], now: Optional[float] = None) -> None:
        now = time.time() if now is None else now
        for d in decodes:
            calls, hashed = self.calls_of(d["msg"])
            for c in calls:
                if hashed or not std_call(c):
                    self._calls.pop(c, None)     # back to the end: newest last
                    self._calls[c] = now
        for c in [c for c, t in self._calls.items() if now - t > self.TTL]:
            del self._calls[c]
        while len(self._calls) > self.MAX:
            del self._calls[next(iter(self._calls))]

    def write(self, my_call: str = "") -> None:
        """Oldest first, the own call last: where two share a hash the later
        line wins, as in WSJT-X. Rewritten only when the list changed."""
        me = (my_call or "").upper()
        text = "".join(f"{c}\n" for c in [*(c for c in self._calls if c != me), me] if c)
        if text == self._written:
            return
        tmp = self.path.with_suffix(".tmp")
        try:
            tmp.write_text(text)
            os.replace(tmp, self.path)           # a running jt9 never sees half a file
            self._written = text
        except OSError as e:
            log.warning("Hash call list not written: %s", e)


_sync_cache = (0.0, False)


def clock_synced() -> bool:
    """Kernel NTP sync state (timedatectl reads it for timesyncd and chrony).

    The Pi has no RTC: after boot the clock runs from a saved timestamp until
    NTP steps it (measured: 30 s off for the first ~45 s). Slices cut before
    that are misaligned, so decoding waits. Cached for 5 s.
    """
    global _sync_cache
    now = time.monotonic()
    if now - _sync_cache[0] < 5:
        return _sync_cache[1]
    try:
        out = subprocess.run(["timedatectl", "show", "-p", "NTPSynchronized",
                              "--value"], capture_output=True, text=True,
                             timeout=2).stdout.strip()
        ok = out == "yes"
    except (OSError, subprocess.SubprocessError):
        ok = True                       # cannot tell — do not block decoding
    _sync_cache = (now, ok)
    return ok


def auto_mode(dial_hz: Optional[int]) -> str:
    """FT4 on an FT4 dial (±3 kHz), else FT8 - judged by the nearest standard
    dial: on 80 m FT8 (3.573) and FT4 (3.575) are only 2 kHz apart, on 17 m and
    12 m 4 kHz, so "within 3 kHz of an FT4 dial" alone took 3.573 for FT4."""
    if not dial_hz:
        return "FT8"
    d4 = min(abs(dial_hz - f) for f in FT4_DIALS)
    d8 = min(abs(dial_hz - f) for f in FT8_DIALS)
    return "FT4" if d4 <= 3_000 and d4 < d8 else "FT8"


# Decoders to choose from in Settings ▸ FT8. A fixed list - the browser picks an
# id, never a path. "jt9" is WSJT-X's own (Debian package, from PATH); the others
# are local builds and are offered only where they are installed.
DECODERS = [
    {"id": "jt9", "path": "jt9", "tag": "2.7",
     "label": "jt9 · WSJT-X 2.7 (Debian package)"},
    {"id": "jt9-fast", "path": "/usr/local/bin/jt9-fast", "tag": "2.7 fast",
     "label": "jt9-fast · WSJT-X 2.7 built for the Pi 5, Rust OSD — same decodes, about twice as fast"},
    # MTft8 ("mt"): FT8's full pass is one process with threads over the whole
    # band instead of the band split over PARTS processes; it ignores the depth.
    {"id": "jt9-33mt", "path": "/usr/local/bin/jt9-33", "mt": True, "tag": "3.3 MT",
     "label": "jt9-33 · WSJT-X 3.3 beta, multithreaded MTft8 + Rust OSD — about 6 % more decodes, ~2.4 s"},
]


def decoder_available(d: dict) -> bool:
    p = d["path"]
    return "/" not in p or (os.path.isfile(p) and os.access(p, os.X_OK))


def decoder_config(decoder_id: str) -> dict:
    """jt9 path and threading for a decoder id, as DigiService.config keys;
    plain "jt9" if the id is unknown or its build is missing (a missing local
    build must not stop decoding)."""
    d = next((x for x in DECODERS if x["id"] == decoder_id), None)
    if d and decoder_available(d):
        return {"jt9": d["path"], "jt9_mt": bool(d.get("mt"))}
    if decoder_id and decoder_id != "jt9":
        log.warning("Decoder %s not available, using jt9", decoder_id)
    return {"jt9": "jt9", "jt9_mt": False}


def decoder_tag(config: dict) -> str:
    """Short name of the decoder that actually runs (after any fallback),
    for the DIGI panel's WSJT-X plate."""
    d = next((x for x in DECODERS if x["path"] == config.get("jt9")
              and bool(x.get("mt")) == bool(config.get("jt9_mt"))), DECODERS[0])
    return d["tag"]


def digi_jt9_path(decoder_id: str) -> str:
    return decoder_config(decoder_id)["jt9"]


def _vm_hwm_kb(pid: int) -> int:
    """Peak resident memory of a running process (VmHWM; exec starts it afresh)."""
    try:
        with open(f"/proc/{pid}/status", encoding="ascii", errors="ignore") as f:
            for line in f:
                if line.startswith("VmHWM:"):
                    return int(line.split()[1])
    except (OSError, ValueError):
        pass
    return 0


def _run_measured(cmd: list[str], cwd: str, timeout: float, tag: str,
                  env: Optional[dict] = None) -> tuple[int, bytes, bytes, bool]:
    """Run jt9 in a worker thread and measure it.

    CPU: os.wait4 hands back the child's own user + system time (asyncio's
    subprocess reaps without it). Memory: wait4's maxrss would include this
    process's size from before the exec, so jt9's own peak (VmHWM) is read from
    /proc while it runs, every 0.1 s. Returns (exit code, stdout, stderr, timed out)."""
    import selectors
    import tempfile
    import threading
    with tempfile.TemporaryFile() as errf:          # stderr to a file: no pipe deadlock
        start = time.time()
        p = subprocess.Popen(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=errf, env=env)
        killed = threading.Event()

        def _kill() -> None:
            killed.set()
            p.kill()
        timer = threading.Timer(timeout, _kill)
        timer.start()
        chunks, hwm = [], 0
        fd = p.stdout.fileno()
        try:
            with selectors.DefaultSelector() as sel:
                sel.register(fd, selectors.EVENT_READ)
                while True:
                    hwm = max(hwm, _vm_hwm_kb(p.pid))
                    if sel.select(0.1):
                        chunk = os.read(fd, 65536)
                        if not chunk:
                            break
                        chunks.append(chunk)
            _, status, ru = os.wait4(p.pid, 0)
        finally:
            timer.cancel()
            p.stdout.close()
        p.returncode = os.waitstatus_to_exitcode(status)   # reaped: Popen must not wait again
        end = time.time()
        errf.seek(0)
        err = errf.read()
    if not killed.is_set():
        dec_history.add_run(start, end, ru.ru_utime + ru.ru_stime, hwm, tag)
    return p.returncode, b"".join(chunks), err, killed.is_set()


class DigiService:
    def __init__(self, capture: AudioCapture, manager: ConnectionManager,
                 radio_status: Callable[[], dict], work_dir: str,
                 keep_slices: int = 20, data_dir: Optional[str] = None) -> None:
        self.capture = capture
        self.manager = manager
        self.radio_status = radio_status
        self.work = Path(work_dir)
        self.data = Path(data_dir) if data_dir else self.work
        self.hash_calls = HashCalls(self.data / "hashcalls.txt")
        self.keep_slices = keep_slices
        self._last_df: dict[str, list[int]] = {}   # previous period's offsets: where to split
        self._grids: dict[str, str] = {}            # call -> last grid heard (distance)
        # mode -> the last periods' (band power, decoded offsets): free_hz()
        self._occupancy: dict[str, deque] = {}
        self.dxcc = Dxcc()
        # (call, dial_hz, entity) -> worked-before flags; set by main.py once
        # the logbook exists
        self.worked_lookup: Optional[Callable[[str, Optional[int], Optional[str]], dict]] = None
        # Sequencer hooks (set by main.py): who gets decodes, whether an early
        # pass is wanted (None = no, else (low_hz, high_hz)), own TX periods.
        self.on_decodes = None          # async (decodes, t0, mode, early, partner=False) -> None
        self.early_range: Callable[[], Optional[tuple[int, int]]] = lambda: None
        self.tx_periods: set[float] = set()
        # Depth adapts per mode (see _adapt). Start values are measured on the
        # Pi 4 with a crowded 20 m band: FT8 depth 3 takes 13-15 s (34
        # decodes) and misses the period, depth 2 6-8 s (33-34); FT4 depth 3
        # takes ~1 s. Starting FT8 at 3 cost the first 30 s of decodes.
        self.depth = {"FT8": 2, "FT4": 3}
        self._fits = {m: 0 for m in MODES}     # consecutive "deeper would fit"
        # Fixed depth 2 by default (switchable in the FT8 panel: 1/2/3/AUTO).
        self.config = {"enabled": True, "mode": "AUTO", "depth": 2,
                       "low_hz": 200, "high_hz": 3000,
                       "my_call": "", "my_grid": "", "jt9": "jt9", "jt9_mt": False}
        self.decodes: deque[dict] = deque(maxlen=500)
        self.cycles: deque[dict] = deque(maxlen=40)    # per-cycle stats
        self._busy = False
        self._task: Optional[asyncio.Task] = None
        self._stop = asyncio.Event()

    # -- lifecycle ---------------------------------------------------------
    async def start(self) -> None:
        for m in MODES:
            (self.work / m).mkdir(parents=True, exist_ok=True)
            (self.data / m).mkdir(parents=True, exist_ok=True)
        self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        self._stop.set()
        if self._task:
            await asyncio.gather(self._task, return_exceptions=True)

    def free_hz(self, mode: str, lo: int = FREE_LO, hi: int = FREE_HI) -> Optional[int]:
        """A free CQ frequency from the last periods (same dial) - None
        before two periods were measured."""
        q = list(self._occupancy.get(mode) or [])
        if q:
            dial = q[-1][1]
            q = [e for e in q if e[1] == dial]
        if len(q) < 2:
            return None
        hz = free_frequency([(e[2], e[3]) for e in q], mode, lo, hi)
        log.info("free frequency %s: %s Hz (measured over %d periods)", mode, hz, len(q))
        return hz

    def current_mode(self) -> str:
        if self.config["mode"] in MODES:
            return self.config["mode"]
        vfo = (self.radio_status() or {}).get("vfo") or {}
        return auto_mode(vfo.get("freq_hz"))

    def status(self) -> dict:
        last = self.cycles[-1] if self.cycles else None
        return {"config": self.config, "mode": self.current_mode(),
                "decoder": decoder_tag(self.config),       # the WSJT-X plate: "2.7 fast" …
                "depth": self.depth, "dxcc_entities": len(self.dxcc),
                "clock_synced": clock_synced(),
                "capture": {"running": self.capture.running,
                            "error": self.capture.error,
                            **self.capture.digi_level(), "gain_db": self.capture.gain_db},
                "last_cycle": last, "cycles": list(self.cycles)}

    # -- main loop ---------------------------------------------------------
    async def _loop(self) -> None:
        while not self._stop.is_set():
            mode = self.current_mode()
            period = MODES[mode]["period"]
            now = time.time()
            t0 = math.floor(now / period) * period      # current period start
            due = t0 + period + CONTEXT + 0.1           # fully captured
            early_at = t0 + EARLY_AT[mode]
            if now < early_at and self.early_range() is not None:
                try:
                    await asyncio.wait_for(self._stop.wait(), early_at - now)
                    return
                except asyncio.TimeoutError:
                    pass
                rng = self.early_range()
                if rng is not None and self.config["enabled"] and t0 not in self.tx_periods:
                    # always the whole band: the early pass runs while the
                    # partner transmits, before our next start, so its range
                    # costs no time - and it finds a partner that moved
                    # (the narrow partner pass after the period does not)
                    full = (int(self.config["low_hz"]), int(self.config["high_hz"]))
                    asyncio.create_task(self._early(mode, t0, full))
                now = time.time()
            try:
                await asyncio.wait_for(self._stop.wait(), max(0.0, due - now))
                return
            except asyncio.TimeoutError:
                pass
            if not self.config["enabled"]:
                continue
            # The mode may have changed meanwhile (band change): the slice
            # belongs to the mode its period was defined by.
            asyncio.create_task(self._cycle(mode, t0))

    async def _cycle(self, mode: str, t0: float) -> None:
        period = MODES[mode]["period"]
        radio = self.radio_status() or {}
        vfo = radio.get("vfo") or {}
        stat = {"mode": mode,
                "utc": dt.datetime.fromtimestamp(t0, dt.timezone.utc)
                         .strftime("%H:%M:%S.%f")[:10],
                "dial_hz": vfo.get("freq_hz"), "radio_mode": vfo.get("mode")}
        if t0 in self.tx_periods:
            stat["skipped"] = "own transmission"
        elif not await asyncio.to_thread(clock_synced):
            stat["skipped"] = "clock not synchronized (NTP)"
        elif not radio.get("connected"):
            # Also covers the first seconds after start, before the first
            # poll: AUTO cannot know the band yet.
            stat["skipped"] = "radio not connected"
        elif radio.get("tx"):
            stat["skipped"] = "transmitting"
        elif vfo.get("mode") not in DIGI_MODES:
            stat["skipped"] = f"radio in {vfo.get('mode')}"
        elif self._busy:
            stat["skipped"] = "previous decode still running"
        if "skipped" in stat:
            self._record(stat, [])
            return
        # The capture thread can run a little behind the clock (measured while
        # a browser had audio open: the Opus path adds work, and the slice was
        # not complete 0.1 s after the period - whole periods were dropped as
        # "no audio"). Wait up to SLICE_WAIT for the last samples instead.
        x = await self._slice(mode, t0, period)
        if x is not None and self.capture.gain_db:
            x = apply_gain(x, self.capture.gain_db)
        if x is None:
            stat["skipped"] = "no audio for this period"
            self._record(stat, [])
            return
        self._busy = True
        try:
            wav, rms, peak = await asyncio.to_thread(self._write_slice, mode, t0, x)
            stat.update(rms_dbfs=rms, peak_dbfs=peak)
            # Partner pass: while a QSO runs, decode the partner's narrow
            # range on the complete slice first (depth 2, ~0.4 s) so the
            # sequencer has the reply long before our next start — the
            # 13.4 s early pass misses a partner that transmits late.
            rng = self.early_range()
            if rng is not None and rng[1] - rng[0] <= 1200 and self.on_decodes:
                try:
                    t = time.monotonic()
                    ptext = await self._jt9(mode, wav, 2, rng, sub="partner")
                    pdec = self._enrich(dedupe(parse_jt9(ptext)), mode, t0, vfo.get("freq_hz"))
                    stat["partner_ms"] = round((time.monotonic() - t) * 1000)
                    # partner=True: the complete slice, the partner's range searched
                    await self.on_decodes(pdec, t0, mode, True, partner=True)
                except Exception as exc:  # noqa: BLE001
                    log.warning("partner pass %s failed: %s", mode, exc)
            depth = self._depth(mode)
            stat["depth"] = depth
            t = time.monotonic()
            try:
                text = await self._jt9_parallel(mode, wav, depth)
            finally:
                stat["decode_ms"] = round((time.monotonic() - t) * 1000)
                self._adapt(mode, stat["decode_ms"] / 1000)
            decodes = self._enrich(dedupe(parse_jt9(text)), mode, t0, vfo.get("freq_hz"))
            self._last_df[mode] = [d["df"] for d in decodes]
            try:
                pw = await asyncio.to_thread(band_power, x)
                q = self._occupancy.setdefault(mode, deque(maxlen=FREE_KEEP))
                if q and q[-1][0] < t0 - FREE_KEEP * period - 1:
                    q.clear()                             # old measurement: band / mode changed since
                q.append((t0, vfo.get("freq_hz"), pw, [int(d["df"]) for d in decodes]))
            except Exception as exc:  # noqa: BLE001
                log.debug("band power: %s", exc)
            self._record(stat, decodes)
            self._prune(mode)
            if self.on_decodes:
                await self.on_decodes(decodes, t0, mode, False)
        except Exception as exc:  # noqa: BLE001
            stat["error"] = str(exc)
            log.warning("decode %s %s failed: %s", mode, stat["utc"], exc)
            self._record(stat, [])
        finally:
            self._busy = False

    def _enrich(self, decodes: list[dict], mode: str, t0: float, dial: Optional[int]) -> list[dict]:
        utc = dt.datetime.fromtimestamp(t0, dt.timezone.utc).strftime("%H:%M:%S.%f")[:10]
        self.hash_calls.note(decodes)
        for d in decodes:
            info = analyse(d["msg"])
            d.update(info, mode=mode, period_utc=utc, t0=t0,
                     even=int(t0 // MODES[mode]["period"]) % 2 == 0,
                     rf_hz=dial + d["df"] if dial else None,
                     dxcc=self.dxcc.lookup(info["from"]) if info.get("from") else None)
            if d["dxcc"]:
                d["dxcc_pfx"] = self.dxcc.pfx.get(d["dxcc"], "")
            if self.worked_lookup and d.get("from"):
                d["worked"] = self.worked_lookup(d["from"], dial, d["dxcc"])
            self._distance(d)
        return decodes

    def _distance(self, d: dict) -> None:
        """km from the own locator: the station's grid (from this message or
        an earlier one), else its DXCC entity's centre (km_src "dxcc": rough)."""
        call = (d.get("from") or "").upper()
        me = grid_ll(self.config.get("my_grid") or "")
        if not call or call.startswith("<"):
            return
        if d.get("grid") and d["grid"] != "RR73":
            self._grids[call] = d["grid"]
            if len(self._grids) > 5000:                    # oldest out
                del self._grids[next(iter(self._grids))]
        ll, src = grid_ll(self._grids.get(call, "")), "grid"
        if ll is None:
            pos = self.dxcc.position(call) if self.dxcc else None
            ll, src = (pos[1], pos[2]) if pos else None, "dxcc"
        if ll is not None and me:
            d["km"], d["km_src"] = round(distance_km(me, ll)), src
        # the station's local time (offset from UTC): its locator's longitude for wide entities
        if self.dxcc:
            ent = d.get("dxcc") or self.dxcc.lookup(call)
            lon = ll[1] if ll is not None and src == "grid" else district_lon(ent, call)
            centre = self.dxcc.pos.get(ent) if ent else None
            off = utc_offset(ent, self.dxcc.zone.get(ent) if ent else None, lon, d.get("t0") or time.time(),
                             centre[1] if centre else None)
            if off is not None:
                d["utc_off"], d["utc_off_rough"] = off

    async def _early(self, mode: str, t0: float, rng: tuple[int, int]) -> None:
        """Depth-1 decode of the period so far (rest zero-padded), only for
        the sequencer — the full pass after the period end feeds the UI."""
        period = MODES[mode]["period"]
        x = self.capture.extract(t0 - CONTEXT, EARLY_AT[mode] + CONTEXT)
        if x is None:
            return
        if self.capture.gain_db:
            x = apply_gain(x, self.capture.gain_db)
        x = np.concatenate([x, np.zeros(int((period + 2 * CONTEXT) * RATE) - len(x))])
        vfo = (self.radio_status() or {}).get("vfo") or {}
        try:
            wav, _, _ = await asyncio.to_thread(self._write_slice, mode, t0, x, "early")
            t = time.monotonic()
            # the whole band over three cores: ~0.6 s instead of 1.6 s, so it
            # is done before the period ends - on one core it ended ~1.6 s
            # into our next period, past the sequencer's deadline (1.55 s)
            full = (int(self.config["low_hz"]), int(self.config["high_hz"]))
            if tuple(rng) == full:
                text = await self._jt9_parallel(mode, wav, 1, sub="e")
            else:
                text = await self._jt9(mode, wav, 1, rng, sub="early")
            wav.unlink(missing_ok=True)            # one-shot: never piles up in /run
            decodes = self._enrich(parse_jt9(text), mode, t0, vfo.get("freq_hz"))
            log.debug("early %s: %d decodes in %.1f s", mode, len(decodes), time.monotonic() - t)
            if self.on_decodes:
                await self.on_decodes(decodes, t0, mode, True)
        except Exception as exc:  # noqa: BLE001
            log.warning("early decode %s failed: %s", mode, exc)

    async def _slice(self, mode: str, t0: float, period: float) -> Optional[np.ndarray]:
        """The period's audio with CONTEXT on each side; waits up to SLICE_WAIT
        while the capture has not got the last samples yet."""
        x = self.capture.extract(t0 - CONTEXT, period + 2 * CONTEXT)
        waited = 0.0
        while x is None and waited < SLICE_WAIT and self.capture.running:
            await asyncio.sleep(0.05)
            waited += 0.05
            x = self.capture.extract(t0 - CONTEXT, period + 2 * CONTEXT)
        if x is not None and waited:
            log.info("%s slice complete %.2f s late (capture behind the clock)", mode, waited)
        return x

    def _write_slice(self, mode: str, t0: float, x48: np.ndarray, sub: str = ""):
        period = MODES[mode]["period"]
        y = to_12k(x48)
        c = int(CONTEXT * 12_000)
        y = y[c:c + int(period * 12_000)]
        core = x48[int(CONTEXT * RATE):int((CONTEXT + period) * RATE)] / 32768
        rms = round(20 * np.log10(np.sqrt(np.mean(core * core)) or 1e-9), 1)
        peak = round(20 * np.log10(np.max(np.abs(core)) or 1e-9), 1)
        name = dt.datetime.fromtimestamp(t0, dt.timezone.utc).strftime("%y%m%d_%H%M%S")
        folder = self.work / mode / sub if sub else self.work / mode
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{name}.wav"
        with wave.open(str(path), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(12_000)
            w.writeframes(np.clip(y, -32768, 32767).astype("<i2").tobytes())
        return path, rms, peak

    def _depth(self, mode: str) -> int:
        d = self.config["depth"]
        return int(d) if d != "AUTO" else self.depth[mode]

    def _adapt(self, mode: str, seconds: float) -> None:
        """Keep decoding inside the period, without oscillating.

        Down only when the period is really at risk (> 80 %, a timeout lands
        here too). Up only when the next depth is *predicted* to fit, using
        the measured cost ratios — fixed thresholds made a 9 s depth-2 run
        flip to depth 1 and straight back, losing ~30 % of the decodes on
        every other cycle.
        """
        budget = LATENCY_BUDGET[mode]
        d = self.depth[mode]
        if seconds > budget and d > 1:
            self.depth[mode] = d - 1
            self._fits[mode] = 0
        elif d < 3 and seconds * DEPTH_COST[d] < budget:
            # Two fitting cycles in a row: a single quiet or broken slice
            # (2 decodes right after boot, 5.6 s) must not push FT8 to depth
            # 3, which then needs 14.6 s on a busy band.
            self._fits[mode] += 1
            if self._fits[mode] >= 2:
                self.depth[mode] = d + 1
                self._fits[mode] = 0
        else:
            self._fits[mode] = 0
        if self.depth[mode] != d:
            log.info("%s decode took %.1f s → depth %d", mode, seconds, self.depth[mode])

    async def _jt9_parallel(self, mode: str, wav: Path, depth: int, sub: str = "p") -> str:
        """The whole band, split over PARTS cores (the full pass, and the
        early pass with sub="e"). Each part gets its own working dir (jt9
        writes scratch files next to the WAV and in -a)."""
        if self.config.get("jt9_mt") and mode == "FT8":
            # MTft8: one process, PARTS threads, the whole band
            return await self._jt9(mode, wav, depth, sub="" if sub == "p" else sub, threads=PARTS)
        rngs = split_band(self.config["low_hz"], self.config["high_hz"],
                          last_df=self._last_df.get(mode))
        if len(rngs) == 1:
            return await self._jt9(mode, wav, depth, sub="" if sub == "p" else sub)
        jobs = []
        for i, rng in enumerate(rngs):
            part = wav.parent / f"{sub}{i}"
            part.mkdir(exist_ok=True)
            link = part / wav.name
            link.unlink(missing_ok=True)
            os.link(wav, link)
            jobs.append(self._jt9(mode, link, depth, rng, sub=f"{sub}{i}"))
        try:
            outs = await asyncio.gather(*jobs)
        finally:
            for i in range(len(rngs)):
                (wav.parent / f"{sub}{i}" / wav.name).unlink(missing_ok=True)
        return "".join(outs)

    async def _jt9(self, mode: str, wav: Path, depth: int,
                   rng: Optional[tuple[int, int]] = None, sub: str = "",
                   threads: int = 0) -> str:
        c = self.config
        lo, hi = rng or (c["low_hz"], c["high_hz"])
        data = self.data / mode / sub if sub else self.data / mode
        data.mkdir(parents=True, exist_ok=True)   # own dir: passes may overlap
        # Lower priority than the web server: the full pass of the partner's
        # period runs on three cores exactly while our own transmission has
        # to be keyed on time (at nice -5 it starved the TX timing).
        cmd = ["nice", "-n", "5", c.get("jt9") or "jt9", MODES[mode]["flag"],
               "-p", MODES[mode]["tr"], "-d", str(depth),
               "-L", str(lo), "-H", str(hi),
               "-a", str(data), "-t", str(wav.parent)]
        if c["my_call"]:
            cmd += ["-c", c["my_call"]]
        if c["my_grid"]:
            cmd += ["-G", c["my_grid"][:4]]     # messages carry 4-char grids
        if threads:
            cmd += ["-M", "-N", str(threads)]    # WSJT-X 3.3 MTft8
        self.hash_calls.write(c["my_call"])
        code, out, err, timed_out = await asyncio.to_thread(
            _run_measured, [*cmd, str(wav)], str(wav.parent), MODES[mode]["period"],
            decoder_tag(c), {**os.environ, "JT9_HASHCALLS": str(self.hash_calls.path)})
        if timed_out:
            raise RuntimeError("jt9 took longer than one period")
        if code != 0:
            raise RuntimeError(f"jt9 exit {code}: {err.decode(errors='replace')[-200:]}")
        return out.decode(errors="replace")

    def _record(self, stat: dict, decodes: list[dict]) -> None:
        stat["count"] = len(decodes)
        if decodes:
            stat["mean_abs_dt"] = round(sum(abs(d["dt"]) for d in decodes)
                                        / len(decodes), 2)
        self.cycles.append(stat)
        self.decodes.extend(decodes)
        asyncio.get_running_loop().create_task(
            self.manager.broadcast({"type": "cycle", "cycle": stat,
                                    "decodes": decodes}))

    def _prune(self, mode: str) -> None:
        # Keep the latest slices for A/B comparison against WSJT-X.
        wavs = sorted((self.work / mode).glob("*.wav"))
        for p in wavs[:-self.keep_slices]:
            p.unlink(missing_ok=True)
