"""Pydantic request bodies for the REST API."""
from __future__ import annotations

import json

from typing import Annotated, Literal, Optional

from pydantic import BaseModel, BeforeValidator, Field, field_validator


def zero_call(v):
    """Callsigns are often written with a slashed zero (DJØSH); the radio
    protocols and logbooks need a plain digit 0."""
    return v.replace("Ø", "0").replace("ø", "0").strip() if isinstance(v, str) else v


Callsign = Annotated[str, BeforeValidator(zero_call)]


class FrequencyReq(BaseModel):
    hz: int = Field(ge=30_000, le=56_000_000)
    vfo: Literal["A", "B"] = "A"


class TuneReq(BaseModel):
    steps: int = Field(ge=-990, le=990, description="±detents, radio applies its step")
    knob: Literal[0, 1, 2] = 0       # 0 main dial, 1 CLAR/VFO-B, 2 SELECT


class ModeReq(BaseModel):
    mode: str


class WidthReq(BaseModel):
    hz: int = Field(ge=100, le=3000)


class OnOffReq(BaseModel):
    on: bool


class IfShiftReq(BaseModel):
    hz: int = Field(ge=-1000, le=1000)


class NotchReq(BaseModel):
    on: Optional[bool] = None
    hz: Optional[int] = Field(default=None, ge=10, le=3000)    # 10 Hz steps


class ContourReq(BaseModel):
    on: Optional[bool] = None
    pos: Optional[int] = Field(default=None, ge=1, le=30)


class ClarReq(BaseModel):
    hz: int = Field(ge=-9999, le=9999)          # the radio's own range (RU/RD 0000-9999)
    rx_on: bool | None = None                   # also switch RX CLAR (RT); None = leave it


class NameReq(BaseModel):
    name: str


class LevelReq(BaseModel):
    level: int = Field(ge=0, le=3)


class PowerReq(BaseModel):
    watts: int = Field(ge=5, le=100)


class BandReq(BaseModel):
    band: str


class DigiColors(BaseModel):
    """Row colours of the DIGI lists, "#rrggbb"; "" = theme default."""
    cq: str | None = Field(default=None, pattern=r"^$|^#[0-9a-fA-F]{6}$")
    cq_worked: str | None = Field(default=None, pattern=r"^$|^#[0-9a-fA-F]{6}$")
    cq_stale: str | None = Field(default=None, pattern=r"^$|^#[0-9a-fA-F]{6}$")
    me: str | None = Field(default=None, pattern=r"^$|^#[0-9a-fA-F]{6}$")
    tx: str | None = Field(default=None, pattern=r"^$|^#[0-9a-fA-F]{6}$")
    newdx: str | None = Field(default=None, pattern=r"^$|^#[0-9a-fA-F]{6}$")


class SettingsReq(BaseModel):
    my_call: Callsign | None = Field(default=None, pattern=r"^$|^[A-Za-z0-9/]{3,12}$")
    my_grid: str | None = Field(default=None, pattern=r"^$|^[A-Ra-r]{2}\d{2}([A-Xa-x]{2})?$")
    serial_port: str | None = None
    serial_baud: Literal[4800, 9600, 19200, 38400] | None = None   # radio menu 026
    digi_depth: Literal["AUTO", 1, 2, 3] | None = None
    digi_decoder: Literal["jt9", "jt9-fast", "jt9-33mt"] | None = None     # an id of digi.DECODERS
    digi_low_hz: int | None = Field(default=None, ge=0, le=3000)
    digi_high_hz: int | None = Field(default=None, ge=500, le=5000)
    ft_closing: Literal["RR73", "RRR"] | None = None     # sequencer's 4th message (WSJT-X "RR73" box)
    hunt_target: Literal["band", "call", "dxcc", "dxcc_band"] | None = None   # whom Hunt calls
    hunt_min_snr: int | None = Field(default=None, ge=-30, le=20)
    hunt_minutes: int | None = Field(default=None, ge=0, le=1440)      # Hunt switches itself off; 0 = never
    hunt_both: bool | None = None                  # Hunt picks after hearing both periods
    hunt_pause: bool | None = None                 # Hunt rests 3 min after each QSO (night operation)
    hunt_tries: int | None = Field(default=None, ge=1, le=5)        # Hunt: calls to a station until it answers
    hunt_renew_days: int | None = Field(default=None, ge=0, le=3650)   # a QSO older than this is due again; 0 = never
    hunt_cq_after: int | None = Field(default=None, ge=0, le=40)    # Hunt calls CQ after N quiet periods; 0 = never
    psk_report: bool | None = None                                     # spots to PSK Reporter
    stats_psk: bool | None = None          # beside Globe: who hears me (PSK Reporter queries)
    stats_qrz: bool | None = None          # beside Globe: QRZ.com page views
    psk_antenna: str | None = Field(default=None, max_length=60)
    digi_colors: DigiColors | None = None
    hackrf_url: str | None = Field(default=None, pattern=r"^$|^https?://[A-Za-z0-9.\-]+(:\d+)?/?$")
    # radio power via Shelly (title-bar switch); password "" = keep the stored one
    shelly_host: str | None = Field(default=None, pattern=r"^$|^(https?://)?[A-Za-z0-9.\-]+(:\d+)?/?$")
    shelly_channel: int | None = Field(default=None, ge=0, le=3)
    shelly_user: str | None = Field(default=None, max_length=64)
    shelly_password: str | None = Field(default=None, max_length=128)
    shelly_password_clear: bool | None = None
    auto_power_off: bool | None = None          # switch the radio off when no browser is connected …
    auto_power_off_s: int | None = Field(default=None, ge=60, le=7200)   # … for this long


class PowerSwitchReq(BaseModel):
    on: bool


class HackRFConfig(BaseModel):
    """HackRF waterfall settings (as TM-V71 Remote; only sent fields apply).
    ``follow`` = follow the FT-950's VFO A (done by this server)."""
    mode: Literal["pan", "sweep"] | None = None
    follow: bool | None = None
    center: int | None = Field(default=None, gt=0)
    sweep_start: int | None = Field(default=None, gt=0)
    sweep_stop: int | None = Field(default=None, gt=0)
    lna: int | None = Field(default=None, ge=0, le=40)
    vga: int | None = Field(default=None, ge=0, le=62)
    amp: bool | None = None


class DeviceReq(BaseModel):
    device: str


class PercentReq(BaseModel):
    percent: int = Field(ge=0, le=100)


class RxLevelReq(BaseModel):
    db: float = Field(ge=-20, le=20)


class RadioAudioReq(BaseModel):
    menu: Literal[50, 51]            # 050 DATA TX GAIN · 051 DATA OUTPUT LEVEL
    value: int = Field(ge=0, le=100)


class LogConfigReq(BaseModel):
    wavelog_url: str | None = None
    wavelog_key: str | None = None          # "" = keep the stored key
    wavelog_station_id: str | None = None
    qrz_username: str | None = None
    qrz_password: str | None = None         # "" = keep the stored password
    qrz_api_key: str | None = None          # QRZ.com logbook upload; "" = keep
    auto_log: bool | None = None
    auto_log_qrz: bool | None = None
    qrz_before_log: bool | None = None


_POS = Field(default=None, min_length=2, max_length=2)


class QslConfigReq(BaseModel):
    """Settings ▸ QSL; None = unchanged, smtp_password "" = keep the stored one."""
    smtp_host: str | None = Field(default=None, max_length=120)
    smtp_port: int | None = Field(default=None, ge=1, le=65535)
    smtp_security: Literal["starttls", "ssl", "none"] | None = None
    smtp_user: str | None = Field(default=None, max_length=120)
    smtp_password: str | None = Field(default=None, max_length=200)
    from_addr: str | None = Field(default=None, max_length=120, pattern=r"^$|^[^@\s]+@[^@\s]+\.[^@\s]+$")
    from_name: str | None = Field(default=None, max_length=60)
    bcc_self: bool | None = None
    test_to: str | None = Field(default=None, max_length=120, pattern=r"^$|^[^@\s]+@[^@\s]+\.[^@\s]+$")
    image: str | None = Field(default=None, max_length=90)
    op: str | None = Field(default=None, max_length=40)
    qth: str | None = Field(default=None, max_length=40)
    rig: str | None = Field(default=None, max_length=40)
    pwr: str | None = Field(default=None, max_length=20)
    ant: str | None = Field(default=None, max_length=40)
    qsl_text: str | None = Field(default=None, max_length=12)
    call_color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    data_color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    note_color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    header_color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    note: str | None = Field(default=None, max_length=60)
    pos_call: list[float] | None = _POS
    pos_data: list[float] | None = _POS
    pos_note: list[float] | None = _POS
    subject: str | None = Field(default=None, max_length=200)
    body: str | None = Field(default=None, max_length=4000)
    auto: bool | None = None


class QslPreviewReq(QslConfigReq):
    """Unsaved settings drawn on a test QSO (or a recent one: ts)."""
    ts: str | None = None
    width: int = Field(default=900, ge=200, le=1400)


class QslSendReq(BaseModel):
    ts: str | None = None                   # a recent log entry; None = test card
    skip_dupe: bool = False                 # several marked: skip a station already carded today
    to: str | None = Field(default=None, max_length=120, pattern=r"^$|^[^@\s]+@[^@\s]+\.[^@\s]+$")


class QsoReq(BaseModel):
    call: Callsign = Field(min_length=3, max_length=16)
    gridsquare: str = ""
    rst_sent: str = ""
    rst_rcvd: str = ""
    name: str = ""
    qth: str = ""
    country: str = ""
    comment: str = ""
    srx: str = Field(default="", max_length=8)          # contest serial received
    stx: str = Field(default="", max_length=8)          # contest serial sent
    mode: str | None = None                 # default: current digi mode
    freq_hz: int | None = None              # default: dial + TX offset
    tx_offset_hz: int | None = None
    # a QSO logged afterwards: its own UTC date and times (default: now)
    qso_date: str | None = Field(default=None, pattern=r"^\d{8}$")      # YYYYMMDD
    time_on: str | None = Field(default=None, pattern=r"^\d{6}$")       # HHMMSS
    time_off: str | None = Field(default=None, pattern=r"^\d{6}$")
    to: list[Literal["wavelog", "qrz"]] = Field(default_factory=lambda: ["wavelog", "qrz"], min_length=1)


class RadialMeasureReq(BaseModel):
    model: str = Field(default="cp6ar", max_length=20)
    style: str = Field(default="spread", max_length=20)
    plan: str = Field(default="de", max_length=4)
    bands: list[str] = Field(min_length=1, max_length=6)


class TuneReq2(BaseModel):
    on: bool
    hz: float = Field(default=1500, ge=200, le=2900)


class PttReq(BaseModel):
    on: bool
    peer: str | None = None                 # from the WebRTC answer


class VoiceCfgReq(BaseModel):
    rx_gain: float | None = Field(default=None, ge=0, le=12)
    tx_gain: float | None = Field(default=None, ge=0, le=12)
    rx_buffer_ms: int | None = Field(default=None, ge=20, le=400)
    tx_buffer_ms: int | None = Field(default=None, ge=40, le=600)
    ptt_tail_ms: int | None = Field(default=None, ge=0, le=1000)
    roger: bool | None = None
    tx_auto_gain: bool | None = None
    tx_comp: bool | None = None            # voice TX compressor
    tx_preemph: bool | None = None         # voice TX pre-emphasis


class MemoryReq(BaseModel):
    channel: int = Field(ge=1, le=99)


class MemoryWriteReq(BaseModel):
    channel: int = Field(ge=1, le=99)
    freq_hz: int | None = Field(default=None, ge=30_000, le=56_000_000)
    mode: str | None = None
    label: str | None = Field(default=None, max_length=12)   # None = keep
    ctcss: int | None = Field(default=None, ge=0, le=2)       # 0 off, 1 TSQ (ENC/DEC), 2 ENC
    tone: int | None = Field(default=None, ge=0, le=49)       # CTCSS table index
    split: bool | None = None                                 # kept on the Pi (radio memory has none)
    vfo_b_hz: int | None = Field(default=None, ge=0, le=56_000_000)   # 0 = no VFO-B


class WebRTCOffer(BaseModel):
    sdp: str
    type: str


class MenuSetReq(BaseModel):
    no: int = Field(ge=1, le=118)
    value: int


class MenuResetReq(BaseModel):
    nos: list[int] | None = None            # None = every menu that differs


CQ_TO = ("", "DX", "EU", "NA", "SA", "AF", "AS", "OC", "POTA", "SOTA")


class SeqCqReq(BaseModel):
    tx_hz: float = Field(ge=200, le=2900)
    cq_to: Literal["", "DX", "EU", "NA", "SA", "AF", "AS", "OC", "POTA", "SOTA"] = ""   # directed CQ


class SeqAutoReq(BaseModel):
    on: bool
    tx_hz: float | None = Field(default=None, ge=200, le=2900)
    adopt: bool | None = None               # AF: answer on the partner's frequency


class QueueFrontReq(BaseModel):
    call: Callsign = Field(pattern=r"^[A-Za-z0-9/]{3,12}$")


class HuntBlockReq(BaseModel):
    call: Callsign = Field(pattern=r"^[A-Za-z0-9/]{3,12}$")
    blocked: bool


class SeqCallReq(BaseModel):
    call: Callsign = Field(pattern=r"^[A-Za-z0-9/]{3,12}$")
    grid: str = Field(default="", max_length=8)        # optional, only shown; checked in call_station
    tx_hz: float = Field(ge=200, le=2900)
    parity: Literal["auto", "even", "odd"] = "auto"


class SeqAnswerReq(BaseModel):
    decode: dict                            # a decode as /ws/digi delivered it
    tx_hz: float = Field(ge=200, le=2900)


class DigiConfigReq(BaseModel):
    enabled: bool | None = None
    mode: str | None = None          # AUTO / FT8 / FT4
    depth: Literal["AUTO", 1, 2, 3] | None = None
    low_hz: int | None = Field(default=None, ge=0, le=3000)
    high_hz: int | None = Field(default=None, ge=500, le=5000)
    my_call: Callsign | None = None
    my_grid: str | None = None


class CwSpeedReq(BaseModel):
    wpm: int = Field(ge=4, le=60)


# The browser's view settings the Pi keeps (localStorage alone was lost with
# every cache clear): only these keys, small values
UI_PREF_KEYS = {"theme", "panelsOff", "accents", "cmapDefault", "wfCallsAll", "rxBox", "wf-contrast",
                "wf-bright", "peakHold", "spec.peak", "afuPlan", "afuOn", "af", "cqTo", "cwStyle",
                "cwName", "cwQth", "cwSerial", "cwMon", "cwNr", "hrf.level", "hrf.peak",
                "rttyTxHz", "jttyTxHz"}


class UiPrefsReq(BaseModel):
    """Changed view settings, merged into the kept ones (unknown keys dropped)."""
    prefs: dict[str, object] = Field(default_factory=dict, max_length=40)

    @field_validator("prefs")
    @classmethod
    def _small(cls, v: dict) -> dict:
        out = {}
        for k, x in v.items():
            if k not in UI_PREF_KEYS:
                continue
            if len(json.dumps(x)) > 2000:
                raise ValueError(f"{k}: value too large")
            out[k] = x
        return out


class AccentDefaultsReq(BaseModel):
    """Panel key -> #rrggbb; an empty dict clears the station defaults."""
    accents: dict[str, str] = Field(default_factory=dict, max_length=20)

    @field_validator("accents")
    @classmethod
    def _colours(cls, v: dict[str, str]) -> dict[str, str]:
        import re as _re
        for k, c in v.items():
            if not _re.fullmatch(r"[a-z]{2,12}", k) or not _re.fullmatch(r"#[0-9a-fA-F]{6}", c):
                raise ValueError(f"bad accent {k}: {c}")
        return {k: c.lower() for k, c in v.items()}


class JttySendReq(BaseModel):
    # JTTY folds text to upper case; letters, digits, space and its punctuation
    text: str = Field(min_length=1, max_length=400, pattern=r"^[A-Za-z0-9 .,?/:;'()!+=#\-]+$")
    hz: float = Field(ge=300, le=2600)                 # audio frequency of the signal


class RttySendReq(BaseModel):
    # letters, figures and the punctuation Baudot has; newlines become CR LF
    text: str = Field(min_length=1, max_length=600, pattern=r"^[A-Za-z0-9 .,?/:;'()!$&#\"\-\n]+$")
    hz: float = Field(ge=300, le=2600)                 # centre between mark and space


class MfskSendReq(BaseModel):
    # MFSK varicode carries all 8-bit characters; printable text and new lines here
    text: str = Field(min_length=1, max_length=1000, pattern=r"^[\x20-\x7e\xa0-\xff\n]+$")
    hz: float = Field(ge=400, le=2400)                 # centre of the 16 tones (469 Hz wide)


class CwSendReq(BaseModel):
    text: str = Field(min_length=1, max_length=500, pattern=r"^[A-Za-z0-9 .,?/=+\-@]+$")


class CtcssReq(BaseModel):
    mode: int | None = Field(default=None, ge=0, le=2)     # 0 off, 1 ENC/DEC, 2 ENC
    tone: int | None = Field(default=None, ge=0, le=49)    # CN tone number


class AntennaReq(BaseModel):
    ant: Literal[1, 2]


class TunerReq(BaseModel):
    on: bool | None = None
    start: bool = False                       # True: start a tuning cycle (transmits)


class ToggleReq(BaseModel):
    cmd: str
    on: bool


class ValueReq(BaseModel):
    cmd: str
    value: int = Field(ge=0, le=255)
