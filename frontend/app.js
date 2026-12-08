/* FT-950 Remote — single-page client (vanilla JS, no build step).
   Look and behaviour of panels, title bar, frequency spinner and settings follow
   TM-V71 Remote. */
"use strict";

const $ = (id) => document.getElementById(id);
// installed PWA (own window) or a browser tab — some elements only show in the PWA
const pwaMq = window.matchMedia("(display-mode: standalone)");
const markPwa = () => document.documentElement.classList.toggle("pwa", pwaMq.matches || navigator.standalone === true);
markPwa(); pwaMq.addEventListener?.("change", markPwa);

// View settings also kept on the Pi (palette, theme, panels …): localStorage
// alone lost them with every cache clear. Changes go to the Pi (batched);
// a browser without its own value takes the Pi's before the page is built.
const PI_PREFS = new Set(["antenna", "theme", "panelsOff", "accents", "cmapDefault", "wfCallsAll", "rxBox",
  "wf-contrast", "wf-bright", "peakHold", "spec.peak", "afuPlan", "afuOn", "af", "cqTo", "cwStyle",
  "cwName", "cwQth", "cwSerial", "cwMon", "cwWpmAuto", "cwNr", "hrf.level", "hrf.peak", "rttyTxHz", "jttyTxHz",
  "mfskTxHz", "dmMode", "wf3d", "wf3dDepth", "wf3dHeight", "wf3dColors"]);
let prefsOut = {}, prefsTimer = null;
const store = {
  get(k, d) { try { const v = localStorage.getItem("ft950." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) {
    try { localStorage.setItem("ft950." + k, JSON.stringify(v)); } catch { /* private mode */ }
    if (!PI_PREFS.has(k)) return;
    prefsOut[k] = v;
    clearTimeout(prefsTimer);
    prefsTimer = setTimeout(() => {
      const prefs = prefsOut; prefsOut = {};
      fetch("/api/ui/prefs", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prefs }) }).catch(() => {});
    }, 800);
  },
};
(() => {
  // synchronous on purpose: the values must be there before the code below reads them
  try {
    const x = new XMLHttpRequest();
    x.open("GET", "/api/ui/prefs", false);
    x.send();
    if (x.status !== 200) return;
    const prefs = JSON.parse(x.responseText).prefs || {};
    if (!Object.keys(prefs).length) {
      // nothing kept on the Pi yet: this browser's own settings become the station's
      const mine = {};
      for (const k of PI_PREFS) { const v = localStorage.getItem("ft950." + k); if (v !== null) mine[k] = JSON.parse(v); }
      if (Object.keys(mine).length) fetch("/api/ui/prefs", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prefs: mine }) }).catch(() => {});
    }
    for (const [k, v] of Object.entries(prefs)) {
      if (PI_PREFS.has(k) && localStorage.getItem("ft950." + k) === null) localStorage.setItem("ft950." + k, JSON.stringify(v));
    }
  } catch { /* Pi not reachable or private mode: browser defaults */ }
})();

// ---------------------------------------------------------------- helpers
let toastTimer = null;
// every message is kept (the last 20, this page only): the speech bubble in the
// title bar lists them again, newest first - a toast gone too soon is not lost
const toastLog = [];
function toast(text, err = false) {
  toastLog.unshift({ text, err, t: new Date() });
  if (toastLog.length > 20) toastLog.length = 20;
  const hb = $("toast-hist");
  if (hb) { hb.disabled = false; hb.title = `Last message: ${text}\nClick: the last ${Math.min(toastLog.length, 20)} again`; }
  if (!$("toast-hist-list")?.hidden) toastHistRender();
  const t = $("toast");
  t.textContent = text;
  t.classList.toggle("err", err);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, err ? 6000 : 4000);
}

function toastHistRender() {
  const box = $("toast-hist-list");
  box.replaceChildren(...toastLog.map((m, i) => {
    const row = document.createElement("div");
    row.className = "th-row" + (m.err ? " err" : "") + (i === 0 ? " last" : "");
    const tm = document.createElement("span");
    tm.className = "th-time";
    tm.textContent = m.t.toTimeString().slice(0, 8);
    const tx = document.createElement("span");
    tx.className = "th-text";
    tx.textContent = m.text;
    row.append(tm, tx);
    return row;
  }));
}
function toastHistShow(on) {
  const box = $("toast-hist-list"), btn = $("toast-hist");
  if (on) {
    toastHistRender();
    // below the title bar, whatever its height (safe area on a notched phone)
    const bar = btn.closest(".topbar")?.getBoundingClientRect();
    if (bar && bar.bottom > 0) box.style.top = `${Math.round(bar.bottom + 4)}px`;
  }
  box.hidden = !on;
  btn.setAttribute("aria-expanded", String(on));
  btn.classList.toggle("on", on);
}
$("toast-hist").onclick = (e) => { e.stopPropagation(); toastHistShow($("toast-hist-list").hidden); };
document.addEventListener("click", (e) => {             // a click elsewhere closes it
  if (!$("toast-hist-list").hidden && !e.target.closest("#toast-hist-list")) toastHistShow(false);
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("toast-hist-list").hidden) toastHistShow(false); });

async function request(method, path, body, raw = false) {
  const opt = { method };
  if (body !== undefined) {
    opt.body = raw ? body : JSON.stringify(body);
    if (!raw) opt.headers = { "content-type": "application/json" };
  }
  const r = await fetch(path, opt);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = typeof data.detail === "string" ? data.detail
      : Array.isArray(data.detail) ? data.detail.map((d) => d.msg).join("; ") : `HTTP ${r.status}`;
    toast(msg, true);
    throw new Error(msg);
  }
  return data;
}
const api = (path, body) => request(body === undefined ? "GET" : "POST", path, body);

// Reconnecting socket. Returns a handle whose close() ends it for good (the
// HackRF stream is only wanted while its panel is visible and switched on).
function ws(path, onMsg, onState) {
  let delay = 500, closed = false, sock = null;
  const open = () => {
    if (closed) return;
    sock = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + path);
    sock.onopen = () => { delay = 500; if (onState) onState(true); };
    sock.onmessage = (e) => onMsg(JSON.parse(e.data));
    sock.onclose = () => {
      if (onState) onState(false);
      if (closed) return;
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 5000);
    };
  };
  open();
  return { close() { closed = true; try { sock?.close(); } catch { /* already gone */ } } };
}

function seg(el, items, onPick) {
  el.innerHTML = "";
  for (const [value, label] of items) {
    const b = document.createElement("button");
    b.className = "sg";
    b.dataset.v = value;
    b.textContent = label;
    b.onclick = () => {
      // light the choice at once; the radio's status confirms it (or, after
      // 2.5 s without confirmation, the real state shows again)
      el.dataset.pending = value;
      el.dataset.pendingUntil = Date.now() + 2500;
      for (const x of el.children) { x.classList.toggle("on", x === b); x.classList.toggle("pending", x === b); }
      Promise.resolve(onPick(value)).catch(() => { el.dataset.pendingUntil = 0; });
    };
    el.appendChild(b);
  }
}
function segSet(el, value) {
  if (el.dataset.pending) {
    if (String(value) === el.dataset.pending || Date.now() > +el.dataset.pendingUntil) {
      delete el.dataset.pending;
      for (const b of el.children) b.classList.remove("pending");
    } else return;                                  // radio not there yet: keep the click's highlight
  }
  for (const b of el.children) b.classList.toggle("on", b.dataset.v === String(value));
}

// Sliders the user is moving must not be overwritten by the live status.
const touched = new Map();
function slider(id, fmt, send) {
  const el = $(id), out = $(id + "-val");
  let timer;
  el.addEventListener("input", () => {
    touched.set(id, Date.now());
    out.textContent = fmt(+el.value);
    clearTimeout(timer);
    timer = setTimeout(() => send(+el.value).catch(() => {}), 180);
  });
  return (v) => {
    if (Date.now() - (touched.get(id) || 0) < 1500 || v === undefined || v === null) return;
    el.value = v;
    out.textContent = fmt(v);
  };
}

// ---------------------------------------------------------------- chrome: theme, screws, collapsing
(function theme() {
  const root = document.documentElement;
  const apply = (t) => { root.dataset.theme = t; $("theme").textContent = t === "dark" ? "☾" : "☀"; };
  apply(store.get("theme", "dark"));
  $("theme").onclick = () => {
    const t = root.dataset.theme === "dark" ? "light" : "dark";
    store.set("theme", t);
    apply(t);
    drawSysGraph();
  };
})();

// decorative instrument-panel corner screws, one set of four per panel (V71)
for (const p of document.querySelectorAll(".panel")) {
  for (const pos of ["tl", "tr", "bl", "br"]) {
    const s = document.createElement("span");
    s.className = "screw screw-" + pos;
    s.setAttribute("aria-hidden", "true");
    p.appendChild(s);
  }
}

// every panel collapses to its head; the state is remembered per panel
for (const p of document.querySelectorAll(".panel")) {
  const btn = p.querySelector(".panel-toggle");
  if (!btn) continue;
  const set = (collapsed) => {
    p.classList.toggle("collapsed", collapsed);
    btn.setAttribute("aria-expanded", String(!collapsed));
    store.set("collapsed." + p.id, collapsed);
    if (!collapsed && p.id === "digi") requestAnimationFrame(buildAxis);
    if (p.id === "hackrf") requestAnimationFrame(hrfPanelToggled);   // size canvases, start/stop
  };
  set(store.get("collapsed." + p.id, false));
  btn.onclick = () => set(!p.classList.contains("collapsed"));
}

(function chainToggle() {
  const btn = $("chain-toggle"), chain = $("chain");
  const set = (open) => {
    chain.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    store.set("chainOpen", open);
  };
  set(store.get("chainOpen", true));
  btn.onclick = () => set(chain.hidden);
})();

// ---------------------------------------------------------------- state
let meta = null;
let radio = { connected: false };
let rxBoxOn = store.get("rxBox", false);       // green RX window in the waterfall (Settings ▸ FT8), default off
let wfCallsAll = store.get("wfCallsAll", false);  // callsigns in the waterfall (Settings ▸ FT8), in every palette
let digiMode = "FT8";
let digiDepthCfg = "2";                 // decode depth setting: "1".."3" or "AUTO"
let myCall = "";
let myGrid = "";                       // own locator (map popup)
const PERIOD = { FT8: 15, FT4: 7.5 };
const SIGNAL_BW = { FT8: 50, FT4: 83 };
const BAND_EDGES = {
  "1.8": [1.8e6, 2.0e6], "3.5": [3.5e6, 4.0e6], "5": [5.25e6, 5.45e6], "7": [7.0e6, 7.3e6],
  "10": [10.1e6, 10.15e6], "14": [14.0e6, 14.35e6], "18": [18.068e6, 18.168e6],
  "21": [21.0e6, 21.45e6], "24.5": [24.89e6, 24.99e6], "28": [28.0e6, 29.7e6], "50": [50e6, 54e6],
};
// S-meter scale: SM0 raw value for each S-point, after hamlib's FT-950
// calibration table (approximate — S9 ≈ 130, +60 dB = 255), not yet checked
// against a signal generator.
const S_POINTS = [[12, "S1"], [40, "3"], [65, "5"], [95, "7"], [130, "9"], [172, "+20"], [220, "+40"], [255, "+60"]];

// always with the S: "S5", "S9", "S9+20"
const sLbl = (l) => (/^\d$/.test(l) ? "S" + l : l.startsWith("+") ? "S9" + l : l);
function sUnits(raw) {
  if (raw <= S_POINTS[0][0]) return "S0";
  for (let i = 1; i < S_POINTS.length; i++) {
    const [r1, l1] = S_POINTS[i];
    if (raw <= r1) {
      const [r0] = S_POINTS[i - 1];
      return sLbl(raw - r0 < r1 - raw ? S_POINTS[i - 1][1] : l1);
    }
  }
  return "S9+60";
}
// ---------------------------------------------------------------- analog meter (as the FT-950's)
// The needle shows exactly the meter position the radio reports over CAT
// (SM0 in receive, RM5 PO in transmit, 0-255 = full deflection). The S scale
// follows the approximate FT-950 calibration above; PO is labelled in percent
// of full scale until it is checked against the radio's own meter.
// Analog meter after the FT-2000 / FT-950 LCD: blue-white concentric scales.
// Raw 0-255 CAT readings map linearly onto the arc; the W/A/dB/SWR labels are
// placed at the radio's nominal scale positions (not calibrated against this rig).
// Raw RM5/RM6 readings → watts / SWR: hamlib's FT-950 calibration points.
// Approximate — not yet checked against this rig's own meter.
const PO_CAL = [[0, 0], [10, 0.8], [50, 8], [100, 26], [150, 54], [200, 92], [250, 140]];
const SWR_CAL = [[0, 1], [12, 1], [39, 1.35], [65, 1.5], [89, 2], [242, 5]];
function calInterp(tab, x, inv = false) {
  const t = inv ? tab.map(([a, b]) => [b, a]) : tab;
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (x <= t[i][0]) {
      const [x0, y0] = t[i - 1], [x1, y1] = t[i];
      return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  const [x0, y0] = t[t.length - 2], [x1, y1] = t[t.length - 1];
  return y0 + (y1 - y0) * (x - x0) / (x1 - x0);           // extrapolate
}
const poWatts = (raw) => calInterp(PO_CAL, raw);
const swrOf = (raw) => calInterp(SWR_CAL, raw);
const rawFrac = (tab, v) => Math.min(1, calInterp(tab, v, true) / 255);
const AM = { cx: 170, cy: 330, a0: -27, a1: 27 };
const amAng = (f) => AM.a0 + (AM.a1 - AM.a0) * f;
const amAngle = (f) => amAng(Math.max(0, Math.min(1, f)));
const amPt = (f, r) => {
  const a = amAng(f) * Math.PI / 180;
  return [AM.cx + r * Math.sin(a), AM.cy - r * Math.cos(a)];
};
(function buildMeter() {
  const ns = "http://www.w3.org/2000/svg", g = $("am-scales");
  const el = (tag, attrs, text) => {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    g.appendChild(e);
    return e;
  };
  const arc = (f0, f1, r, cls) => {
    const [x0, y0] = amPt(f0, r), [x1, y1] = amPt(f1, r);
    el("path", { d: `M${x0} ${y0} A${r} ${r} 0 0 1 ${x1} ${y1}`, class: cls });
  };
  const tick = (f, r0, r1, cls = "am-tick") => {
    const [x0, y0] = amPt(f, r0), [x1, y1] = amPt(f, r1);
    el("line", { x1: x0, y1: y0, x2: x1, y2: y1, class: cls });
  };
  const lbl = (f, r, text, cls = "am-lbl") => {
    const [x, y] = amPt(f, r);
    el("text", { x, y, class: cls }, text);      // upright, not turned with the arc
  };
  const side = (f, r, text, cls = "am-side") => {   // scale name left of the arc start
    const [x, y] = amPt(f - 0.02, r);
    el("text", { x: x - 4, y, class: cls }, text);
  };
  // Scales after the FT-950's own meter: white lines and figures on black, a steel-blue
  // band above S9 (and a short one at the start of the S scale) and for ALC.
  // S scale
  const s9 = 130 / 255, s1 = 12 / 255;
  arc(0, s1, 290, "am-arc blue");
  arc(s1, s9, 290, "am-arc");
  arc(s9, 1, 290, "am-arc blue");
  for (let k = 1; k < 24; k++) tick(k / 24, 290, 295, "am-tick minor");
  for (const [raw, label] of S_POINTS) {
    const f = raw / 255;
    tick(f, 290, 300);
    lbl(f, 312, label.replace("S1", "1"), raw > 130 ? "am-lbl" : "am-lbl big");
  }
  lbl(-0.06, 316, "S", "am-lbl big");
  lbl(1.08, 304, "dB");
  // PO (W): 0 … 150
  arc(0, 1, 278, "am-arc");
  for (let k = 1; k < 30; k++) tick(k / 30, 278, 273, "am-tick minor");
  for (const w of [10, 50, 100, 150]) { const f = rawFrac(PO_CAL, w); tick(f, 278, 270); lbl(f, 261, w); }
  lbl(0.005, 263, "0");
  lbl(1.1, 263, "W", "am-lbl big");
  side(0, 278, "PO");
  // COMP (dB): 0 · 10 · 20
  arc(0.06, 0.94, 236, "am-arc");
  for (let k = 1; k < 20; k++) tick(0.06 + k * 0.041, 236, 240, "am-tick minor");
  for (const [f, d] of [[0.06, "0"], [0.47, "10"], [0.88, "20"]]) { tick(f, 236, 244); lbl(f, 251, d); }
  lbl(1.02, 234, "dB");
  side(0.06, 236, "COMP");
  // ID (A): 0 · 5 · 10 · 15
  arc(0.02, 0.96, 214, "am-arc");
  for (const [f, a] of [[0.02, "0"], [0.33, "5"], [0.62, "10"], [0.9, "15"]]) { tick(f, 214, 207); lbl(f, 200, a); }
  lbl(1.04, 212, "A", "am-lbl big");
  side(0.02, 214, "ID");
  // SWR: 1 · 1.5 · 2 · 3 · 5 · ∞
  arc(0.14, 1, 176, "am-arc");
  for (const [f, v] of [[0.14, "1"], ...[1.5, 2, 3, 5].map((x) => [Math.max(0.2, rawFrac(SWR_CAL, x)), String(x)]), [1.03, "∞"]]) {
    if (f <= 1) tick(f, 176, 182);
    lbl(f, 189, v);
  }
  side(0.14, 176, "SWR");
  // ALC (blue zone) and VDD with its 13.8 V mark
  arc(0.16, 0.52, 158, "am-arc blue");
  arc(0.52, 0.92, 158, "am-arc");
  tick(0.76, 158, 163); lbl(0.76, 168, "13.8", "am-lbl small");
  lbl(0.96, 156, "V", "am-lbl big");
  {                                  // "VDD" right after the V, upright (as on the FT-950)
    const [vx, vy] = amPt(0.96, 156);
    el("text", { x: vx + 19, y: vy + 3, class: "am-lbl small" }, "VDD");
  }
  side(0.16, 158, "ALC");
})();
const amNeedle = $("am-needle");
// Needle ballistics like a moving-coil meter: critically damped (no overshoot),
// rising in ~0.3 s, falling back a little slower.
const NEEDLE_W_UP = 11, NEEDLE_W_DOWN = 6;          // rad/s
const needle = { pos: 0, vel: 0, target: 0, raf: 0, t: 0 };
function needleStep(t) {
  const dt = Math.min(0.05, (t - (needle.t || t)) / 1000);
  needle.t = t;
  const w = needle.target >= needle.pos ? NEEDLE_W_UP : NEEDLE_W_DOWN;
  needle.vel += (w * w * (needle.target - needle.pos) - 2 * w * needle.vel) * dt;
  needle.pos += needle.vel * dt;
  amNeedle.setAttribute("transform", `rotate(${amAngle(Math.max(0, Math.min(1, needle.pos)))} ${AM.cx} ${AM.cy})`);
  if (Math.abs(needle.target - needle.pos) < 0.001 && Math.abs(needle.vel) < 0.005) {
    needle.pos = needle.target; needle.vel = 0; needle.raf = 0; needle.t = 0; return;   // at rest
  }
  needle.raf = requestAnimationFrame(needleStep);
}
// digital S meter under VFO-B: 40 segments over the meter's raw 0 … 255, blue to S9
// (raw 130), red above; the scale marks sit where the needle's S points are
const DSM_N = 40, DSM_S9 = 130;
$("dsm-bar").innerHTML = Array.from({ length: DSM_N }, (_, i) =>
  `<i${(i + 0.5) / DSM_N * 255 > DSM_S9 ? ' class="hot"' : ""}></i>`).join("");
$("dsm-scale").innerHTML = `<span class="dsm-s">S</span>` + S_POINTS.map(([raw, l]) =>
  `<span class="${raw > DSM_S9 ? "hot" : ""}" style="left:${raw / 255 * 100}%">${l.replace("S1", "1")}</span>`).join("");
function dsmSet(raw) {
  const lit = Math.round(raw / 255 * DSM_N);
  [...$("dsm-bar").children].forEach((seg, i) => seg.classList.toggle("on", i < lit));
}
function meterSet(raw, label) {
  needle.target = raw / 255;
  if (uiCovered) return;                                // behind Settings: no animation, set on close
  if (!needle.raf) needle.raf = requestAnimationFrame(needleStep);
}

// number in the 7-segment font, unit in the UI font (DSEG7 has no real W, A or %)
// clarifier scale in the LCD over ±1 kHz (5 … 95 % of the box), as on the FT-950:
// tall ticks at the ends, small ones every 200 Hz hanging below the line
$("tune-mark").insertAdjacentHTML("beforebegin", Array.from({ length: 11 }, (_, k) =>
  `<b class="ts-t${k === 0 || k === 10 ? " end" : ""}" style="left:${5 + k * 9}%"></b>`).join(""));
// every digit place of a 7-segment readout gets a dimmed "8" behind it (unlit segments,
// as on the FT-950's LCD); "!" is DSEG's blank digit, "-" takes a digit place too
function seg8(str) { return String(str).replace(/[0-9!\-]/g, (d) => `<span class="s8">${d}</span>`); }
function lcdVal(id, num, unit, prefix = "") {
  $(id).innerHTML = (prefix ? `<small class="u">${prefix}</small>` : "") + seg8(esc(String(num))) +
    (unit ? `<small class="u uu">${unit}</small>` : "");
}

// PO / SWR / ALC as segmented bars; segments past the warn mark light red
// (SWR from 2:1 by the calibration table, ALC beyond the meter's ALC zone)
const TXSEG = 24;
const TX_WARN = { "m-po": (TXSEG - 3) / TXSEG, "m-swr": rawFrac(SWR_CAL, 2), "m-alc": 0.52, "m-id": (TXSEG - 3) / TXSEG,   // PO, ID: the last three segments
  "m-vdd": (TXSEG - 3) / TXSEG };   // VDD: the last three = from 14.5 V (its own scale, see vddShow)
// ID (final-stage current, RM7): linear along the meter's 5/10/15 A marks — approximate
const idAmps = (raw) => raw / 255 * 16.5;
// …and from below: the first three VDD segments = under 10 V
const TX_WARN_LOW = { "m-vdd": 3 / TXSEG };
for (const id of Object.keys(TX_WARN)) {
  $(id).innerHTML = Array.from({ length: TXSEG }, (_, i) => {
    const f = (i + 0.5) / TXSEG;
    return `<i${f >= TX_WARN[id] || f < (TX_WARN_LOW[id] ?? 0) ? ' class="hot"' : ""}></i>`;
  }).join("");
}
// peakRaw: the held peak segment (shown while transmitting, when above the live bar)
function txBar(id, raw, peakRaw = null) {
  const lit = Math.round(raw / 255 * TXSEG);
  const p = peakRaw == null ? -1 : Math.round(peakRaw / 255 * TXSEG) - 1;
  [...$(id).children].forEach((seg, i) => {
    seg.classList.toggle("on", i < lit);
    seg.classList.toggle("pk", i === p && p >= lit - 1);
  });
}
// Peak hold: the highest reading of each meter during one transmission. After TX the
// bars and values show these peaks (PEAK LED lit) until the next TX resets them.
// SWR only counts with some power out (keying edges read nonsense at zero PO).
const PK_SWR_MIN_PO = 13;                     // raw ≈ 5 % of the PO scale
const pk = { tx: false, held: false, po: 0, swr: 0, alc: 0, id: 0, vdd: null };
// CLEAR: drop the held peaks now (back to zero bars and values, VDD back to the supply)
$("pk-clr").onclick = () => {
  if (radio.tx) return;
  Object.assign(pk, { held: false, po: 0, swr: 0, alc: 0, id: 0, vdd: null });
  txVals(0, 0, 0, 0);
  renderRadio(radio);
};
// Settings ▸ Appearance can switch peak hold off: then no held segment, no PEAK HOLD,
// and the bars drop to zero after a transmission (the last values stay readable)
let peakOn = store.get("peakHold", true);
const pkv = (v) => (peakOn ? v : null);
function txVals(po, swr, alc, id) {
  const w = poWatts(po), r = swrOf(swr);
  // fixed digit counts with leading zeros, so the unit behind never jumps
  // no leading zeros: the empty places are DSEG's blank digit "!" (only the dimmed 8
  // shows), so the number keeps its place and the unit does not jump
  lcdVal("v-id", idAmps(id).toFixed(1).padStart(4, "!"), "A");
  lcdVal("v-po", String(Math.round(w)).padStart(3, "!"), "W");
  lcdVal("v-alc", String(Math.round(alc / 255 * 100)).padStart(3, "!"), "%");
  // "≥" always takes its place (hidden below 5:1) for the same reason
  $("v-swr").innerHTML = `<small class="u"${r >= 4.95 ? "" : ' style="visibility:hidden"'}>≥</small>${seg8(Math.min(r, 5).toFixed(1))}<small class="u uu">:1</small>`;   // ratio as the unit, like W / % / A / dB
}
// VDD (RM8, supply voltage): proportional, 13.8 V at the meter's 13.8 mark (76 % of
// the scale, raw ≈ 194) — approximate away from 13.8 V. The bar is the raw reading.
const VDD_138_RAW = 0.76 * 255;
const vddVolts = (raw) => raw / VDD_138_RAW * 13.8;
const VDD_BAR_LO = 9.25, VDD_BAR_HI = 15.25;
let vddRx = null;                              // last reading on receive (slow poll)
function vddShow(raw, held = false) {
  if (raw == null) { txBar("m-vdd", 0); lcdVal("v-vdd", "!!.!", "V"); return; }
  const v = vddVolts(raw);
  // the bar spans 9.25 … 15.25 V, 0.25 V per segment: the first three are under 10 V,
  // the last three from 14.5 V, 13.8 V lights 18 of 24
  const bar = Math.max(0, Math.min(1, (v - VDD_BAR_LO) / (VDD_BAR_HI - VDD_BAR_LO))) * 255;
  txBar("m-vdd", bar, held ? bar : null);        // held: its last segment lit as the peak, like PO … ID
  lcdVal("v-vdd", v.toFixed(1).padStart(4, "!"), "V");
}

// DSP bar graphs (CONTOUR · NOTCH · WIDTH · SHIFT) as on the LCD: 21 segments
const DSEG = 21, DMID = 10;
for (const id of ["bar-contour", "bar-notch", "bar-width", "bar-shift"]) {
  $(id).innerHTML = "<i></i>".repeat(DSEG);
}
// CONTOUR and NOTCH show two rows of dashes, as on the FT-950's LCD
for (const id of ["bar-contour", "bar-notch"]) $(id).classList.add("dual");
// lit(i): the (upper) row; lit2(i): the lower row of a two-row bar
function setBar(id, lit, lit2 = lit) {
  [...$(id).children].forEach((seg, i) => { seg.classList.toggle("on", lit(i)); seg.classList.toggle("on2", lit2(i)); });
}

// ---------------------------------------------------------------- title bar
async function loadBranding() {
  try {
    const b = await api("/api/branding");
    const logo = $("brand-logo"), prev = $("logo-preview");
    prev.innerHTML = "";
    if (b.has_logo) {
      const src = "/api/branding/logo?v=" + b.version;
      logo.src = src;
      logo.hidden = false;
      const pi = document.createElement("img");
      pi.src = src;
      pi.alt = "Logo";
      prev.appendChild(pi);
    } else {
      logo.hidden = true;
      logo.removeAttribute("src");
    }
  } catch { /* backend down */ }
}

function setStat(id, ok) {
  const el = $(id);
  el.classList.toggle("online", ok === true);
  el.classList.toggle("fault", ok === false);
}

// ---------------------------------------------------------------- VFO: big display (live tuning)
const freqEl = $("freq");
let liveHz = null, liveUntil = 0, sendTimer = null;

function fmtHzGroups(hz) {
  const s = String(Math.max(0, hz)).padStart(8, "0");
  return [s.slice(0, 2), s.slice(2, 5), s.slice(5, 8)];
}
// 10 MHz … 1 Hz ("14.195.000", as VFO-B); a leading zero stays
// an unlit digit ("!" is DSEG's all-segments-off glyph).
// Amateur bands per frequency plan - the LCD's AFU lamp (Settings ▸ Appearance ▸ LCD).
// Up to 6 m: the FT-950 tunes to 56 MHz. 60 m in Region 2 / USA: the five
// channels' span (5330.5 - 5406.4 kHz).
const BANDS_COMMON = [["2200 m", 135700, 137800], ["630 m", 472000, 479000],
  ["30 m", 10100000, 10150000], ["20 m", 14000000, 14350000], ["17 m", 18068000, 18168000],
  ["15 m", 21000000, 21450000], ["12 m", 24890000, 24990000], ["10 m", 28000000, 29700000]];
const FREQ_PLANS = {
  de: { name: "Germany", bands: [["160 m", 1810000, 2000000], ["80 m", 3500000, 3800000],
    ["60 m", 5351500, 5366500], ["40 m", 7000000, 7200000], ["6 m", 50030000, 51000000]] },
  r1: { name: "IARU Region 1", bands: [["160 m", 1810000, 2000000], ["80 m", 3500000, 3800000],
    ["60 m", 5351500, 5366500], ["40 m", 7000000, 7200000], ["6 m", 50000000, 52000000]] },
  r2: { name: "IARU Region 2 / USA", bands: [["160 m", 1800000, 2000000], ["80 m", 3500000, 4000000],
    ["60 m", 5330500, 5406400], ["40 m", 7000000, 7300000], ["6 m", 50000000, 54000000]] },
  r3: { name: "IARU Region 3", bands: [["160 m", 1800000, 2000000], ["80 m", 3500000, 3900000],
    ["60 m", 5351500, 5366500], ["40 m", 7000000, 7300000], ["6 m", 50000000, 54000000]] },
};
let afuOn = store.get("afuOn", true), afuPlan = store.get("afuPlan", "de"), afuHz = 0;
function renderAfu(hz) {
  if (hz != null) afuHz = hz;
  const plan = FREQ_PLANS[afuPlan] || FREQ_PLANS.de;
  const b = [...BANDS_COMMON, ...plan.bands].find(([, lo, hi]) => afuHz >= lo && afuHz <= hi);
  const el = $("afu");
  el.hidden = !afuOn;
  el.classList.toggle("on", !!b);
  el.title = b ? `Amateur band ${b[0]} (${plan.name}): ${(b[1] / 1e6).toFixed(4)} – ${(b[2] / 1e6).toFixed(4)} MHz`
               : `Outside the amateur bands (${plan.name})`;
}
function renderFreq(hz) {
  const s = String(Math.max(0, hz)).padStart(8, "0");
  let html = "";
  for (let i = 0; i < 8; i++) {
    if (i === 2) html += '<span class="sep">.</span>';
    if (i === 5) html += '<span class="sep cm">,</span>';   // 14.074,000: MHz.kHz,Hz
    const lead = i === 0 && hz < 10e6;
    html += `<span class="dg s8${lead ? " lead" : ""}" data-w="${10 ** (7 - i)}">${lead ? "!" : s[i]}</span>`;
  }
  freqEl.innerHTML = html;
  renderAfu(hz);
  if (!alignVfoBLine.done) { alignVfoBLine.done = true; requestAnimationFrame(alignVfoBLine); }   // first real digits
}

// The divider over VFO-B starts under the first digit of VFO A: the big frequency is
// wider than its column and overhangs on the left, so VFO-B (which carries the line)
// reaches out by the same amount. Measured again whenever the column resizes.
function alignVfoBLine() {
  const col = freqEl.closest(".lcd-freq"), d = freqEl.querySelector(".dg"), vb = col?.querySelector(".vfo-b");
  if (!d || !vb) return;
  const c = col.getBoundingClientRect(), scale = c.width / col.offsetWidth || 1;   // .console zoom
  vb.style.marginLeft = Math.min(0, (d.getBoundingClientRect().left - c.left) / scale) + "px";
}
new ResizeObserver(alignVfoBLine).observe(freqEl.closest(".lcd-freq"));
document.fonts?.ready.then(alignVfoBLine);

function tuneLive(hz) {
  hz = Math.max(30000, Math.min(56000000, Math.round(hz)));
  liveHz = hz;
  liveUntil = Date.now() + 900;
  renderFreq(hz);
  clearTimeout(sendTimer);
  sendTimer = setTimeout(() => { api("/api/frequency", { hz, vfo: "A" }).catch(() => { liveUntil = 0; }); }, 120);
}
// Frequency shuttle next to BAND: offset from the centre = direction and step size
{
  const sh = $("shuttle"), knob = $("sh-knob"), lbl = $("sh-lbl");
  const STEPS = [[0.12, 0], [0.38, 10], [0.62, 100], [0.86, 1000], [1.01, 10000]];
  let held = false, frac = 0, timer = null;
  const fmtStep = (s) => (s >= 1000 ? s / 1000 + " kHz" : s + " Hz");
  const stepOf = (f) => (STEPS.find(([lim]) => Math.abs(f) < lim) || STEPS[STEPS.length - 1])[1];
  const place = (f) => {
    knob.style.left = `${50 + f * 50}%`;
    const s = stepOf(f);
    lbl.textContent = held && s ? (f < 0 ? `◀ DOWN ${fmtStep(s)}` : `UP ${fmtStep(s)} ▶`) : "TUNE";
    sh.classList.toggle("down", held && f < 0 && !!s);
    sh.classList.toggle("up", held && f > 0 && !!s);
  };
  const at = (e) => {
    const r = sh.getBoundingClientRect();
    frac = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width / 2)));
    place(frac);
  };
  const tick = () => {
    const s = stepOf(frac);
    if (!s) return;
    const base = Date.now() < liveUntil && liveHz ? liveHz : radio.vfo?.freq_hz;
    if (!base) return;
    const dir = frac < 0 ? -1 : 1;
    // next point of the step grid in the tuning direction (7.074 −10 kHz → 7.070)
    tuneLive(dir < 0 ? Math.ceil(base / s - 1) * s : Math.floor(base / s + 1) * s);
  };
  sh.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    held = true;
    sh.setPointerCapture(e.pointerId);
    at(e); tick();
    clearInterval(timer);
    timer = setInterval(tick, 150);                    // > tuneLive's 120 ms send debounce
  });
  sh.addEventListener("pointermove", (e) => { if (held) at(e); });
  const release = () => { held = false; clearInterval(timer); frac = 0; place(0); };
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) sh.addEventListener(ev, release);
}
freqEl.addEventListener("wheel", (e) => {
  const d = e.target.closest(".dg");
  if (!d) return;
  e.preventDefault();
  tuneLive((liveHz ?? radio.vfo?.freq_hz ?? 0) + (e.deltaY < 0 ? 1 : -1) * +d.dataset.w);
}, { passive: false });
let drag = null;
freqEl.addEventListener("pointerdown", (e) => {
  const d = e.target.closest(".dg");
  if (!d) return;
  drag = { y: e.clientY, w: +d.dataset.w, base: liveHz ?? radio.vfo?.freq_hz ?? 0 };
  freqEl.setPointerCapture(e.pointerId);
});
freqEl.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const steps = Math.trunc((drag.y - e.clientY) / 12);
  if (steps) tuneLive(drag.base + steps * drag.w);
});
freqEl.addEventListener("pointerup", () => { drag = null; });

// ---------------------------------------------------------------- VFO: frequency spinner (V71)
// 8 digits, 10 MHz … 1 Hz: ▲ bar / digit / ▼ bar per column. Edits stay
// pending (highlighted frame) until ✓ or Enter, as in TM-V71 Remote.
const PLACES = [1e7, 1e6, 1e5, 1e4, 1e3, 100, 10, 1];
const spin = $("spin");
let editHz = null;

function spinDigits() { return [...spin.querySelectorAll(".dig")]; }
function setSpinner(hz) {
  const s = String(Math.max(0, hz)).padStart(8, "0");
  spinDigits().forEach((inp, i) => { if (document.activeElement !== inp) inp.value = s[i]; });
}
function readSpinner() {
  return parseInt(spinDigits().map((i) => (i.value.replace(/\D/g, "") || "0").slice(-1)).join(""), 10);
}
function markDirty(on) {
  spin.classList.toggle("pending", on);
  if (!on) editHz = null;
}
function bump(idx, dir) {
  if (editHz === null) editHz = radio.vfo?.freq_hz || 0;
  editHz = Math.max(0, Math.min(56000000, editHz + dir * PLACES[idx]));
  markDirty(true);
  setSpinner(editHz);
}
async function applySpinner() {
  const hz = editHz ?? readSpinner();
  if (hz < 30000 || hz > 56000000) { toast("Frequency outside 0.03 … 56 MHz", true); return; }
  try {
    await api("/api/frequency", { hz, vfo: "A" });
    markDirty(false);
    liveHz = hz; liveUntil = Date.now() + 900; renderFreq(hz);
    for (const i of spinDigits()) i.blur();
  } catch { /* toast shown */ }
}
(function buildSpinner() {
  PLACES.forEach((_, idx) => {
    if (idx === 2 || idx === 5) {
      const dot = document.createElement("span");
      dot.className = "fdot";
      dot.textContent = idx === 5 ? "," : ".";              // 14.074,000: MHz.kHz,Hz
      spin.appendChild(dot);
    }
    const cell = document.createElement("div");
    cell.className = "dcell";
    const up = document.createElement("span");
    up.className = "dbar";
    up.setAttribute("aria-label", "Digit up");
    up.onclick = () => bump(idx, +1);
    const dig = document.createElement("input");
    dig.className = "dig";
    dig.type = "text";
    dig.inputMode = "numeric";
    dig.maxLength = 1;
    dig.addEventListener("beforeinput", (e) => { if (e.data && /\D/.test(e.data)) e.preventDefault(); });
    dig.addEventListener("focus", () => dig.select());
    dig.addEventListener("input", () => {
      dig.value = dig.value.replace(/\D/g, "").slice(-1);
      editHz = readSpinner();
      markDirty(true);
      const next = spinDigits()[idx + 1];
      if (dig.value && next) { next.focus(); next.select(); }
    });
    dig.addEventListener("keydown", (e) => {
      if (e.key === "Enter") applySpinner();
      else if (e.key === "Escape") { markDirty(false); setSpinner(radio.vfo?.freq_hz || 0); dig.blur(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); bump(idx, +1); }
      else if (e.key === "ArrowDown") { e.preventDefault(); bump(idx, -1); }
      else if (e.key === "Backspace" && !dig.value) {
        const prev = spinDigits()[idx - 1];
        if (prev) { prev.focus(); prev.select(); }
      }
    });
    const dn = document.createElement("span");
    dn.className = "dbar";
    dn.setAttribute("aria-label", "Digit down");
    dn.onclick = () => bump(idx, -1);
    cell.append(up, dig, dn);
    spin.appendChild(cell);
  });
  const unit = document.createElement("span");
  unit.className = "spin-unit";
  unit.textContent = "kHz";
  const apply = document.createElement("button");
  apply.type = "button";
  apply.className = "spin-apply";
  apply.textContent = "✓";
  apply.title = "Apply frequency (Enter)";
  apply.onclick = applySpinner;
  spin.append(unit, apply);
})();

$("up").onclick = () => api("/api/updown", { on: true });
$("dn").onclick = () => api("/api/updown", { on: false });
$("swap").onclick = () => api("/api/vfo/swap", {});
$("split").onclick = () => api("/api/split", { on: !$("split").classList.contains("on") });
$("btn-mon").onclick = () => api("/api/monitor", { on: !$("btn-mon").classList.contains("on") })
  .then(() => $("btn-mon").classList.toggle("on")).catch(() => {});
function showAntTuner(ant, tuner) {
  $("ant-1").classList.toggle("on", ant === "1");
  $("ant-2").classList.toggle("on", ant === "2");
  $("tuner").classList.toggle("on", !!tuner && tuner !== "0");
  $("tuner-start").classList.toggle("on", tuner === "2");
}
for (const n of ["1", "2"]) {
  $("ant-" + n).onclick = () => api("/api/antenna", { ant: +n })
    .then(() => showAntTuner(n, radio.tuner)).catch((e) => toast(e.message, true));
}
$("tuner").onclick = () => {
  const on = !$("tuner").classList.contains("on");
  api("/api/tuner", { on }).then(() => showAntTuner(radio.ant, on ? "1" : "0")).catch((e) => toast(e.message, true));
};
$("tuner-start").onclick = async () => {
  if (!(await ask("The radio transmits a carrier until the tuner has matched.",
                  { title: "Start an ATU tuning cycle?", yes: "START" }))) return;
  api("/api/tuner", { start: true }).then(() => toast("ATU tuning started")).catch((e) => toast(e.message, true));
};
$("a2b").onclick = () => api("/api/vfo/a-to-b", {});

// ---------------------------------------------------------------- VFO: chain controls
const setWidthUI = (() => {
  const el = $("width"), out = $("width-val");
  let options = [], timer;
  el.addEventListener("input", () => {
    touched.set("width", Date.now());
    const hz = options[+el.value];
    out.textContent = hz ? hz + " Hz" : "—";
    clearTimeout(timer);
    timer = setTimeout(() => { if (hz) api("/api/width", { hz }).catch(() => {}); }, 180);
  });
  return (column, hz) => {
    if (Date.now() - (touched.get("width") || 0) < 1500) return;
    const tbl = column && meta?.widths[column];
    if (!tbl) { el.disabled = true; out.textContent = "—"; return; }
    options = [...new Set(Object.entries(tbl).filter(([i]) => i !== "0").map(([, w]) => w))].sort((a, b) => a - b);
    el.disabled = false;
    el.max = options.length - 1;
    el.value = Math.max(0, options.indexOf(hz));
    out.textContent = hz ? hz + " Hz" : "—";
  };
})();
const setShift = slider("ifshift", (v) => (v > 0 ? "+" : "") + v + " Hz", (v) => api("/api/ifshift", { hz: v }));
// CLAR slider: the offset is set absolutely (the backend clears, moves once and
// reads it back) and RX CLAR goes on with it - turning the knob means wanting
// to hear the offset. The label shows what the radio holds, also beyond the
// slider's +-2.5 kHz.
const fmtClar = (v) => (v > 0 ? "+" : "") + v + " Hz";
const clarLit = (on) => {                 // the CLAR switch at once, ahead of the next poll
  touched.set("clar-rx", Date.now());
  $("clar-rx").classList.toggle("on", on);
};
const setClarOff = slider("clar-off", fmtClar, (v) => { clarLit(true); return api("/api/clar/offset", { hz: v, rx_on: true }); });
const setRf = slider("rfgain", (v) => Math.round(v / 255 * 100) + " %", (v) => api("/api/level", { cmd: "RG0", value: v }));   // the radio counts 0-255; shown in %
const setSqlRaw = slider("squelch", String, (v) => api("/api/level", { cmd: "SQ0", value: v }));
const sqlFill = () => { const el = $("squelch"); el.style.setProperty("--sqlpct", (el.value / 255 * 100) + "%"); };
$("squelch").addEventListener("input", sqlFill);
const setSql = (v) => { setSqlRaw(v); sqlFill(); };
const setPwrBig = slider("pwr-big", (v) => String(v), (v) => api("/api/power", { watts: v }));   // dominant control by RX · FILTER · LEVEL
const setPwr = (v) => { setPwrBig(v); fillPct($("pwr-big")); };   // TX POWER is the one power control now
$("pwr-big").addEventListener("input", (e) => fillPct(e.target));

// DSP switches (checkboxes): the poll must not flip a switch back in the
// moment before the radio has taken it, hence the touched stamp
for (const b of document.querySelectorAll("[data-toggle]")) {
  b.onchange = () => {
    touched.set(b.id, Date.now());
    api("/api/toggle", { cmd: b.dataset.toggle, on: b.checked }).catch(() => touched.delete(b.id));
  };
}
const setDsp = (id, on) => { if (Date.now() - (touched.get(id) || 0) > 1500) $(id).checked = on; };
// Manual notch (BP) and contour (CO): a switch and a slider each. The slider only
// sets the frequency / position; on and off is the switch alone.
const setNotchHz = slider("notch-hz", (v) => v + " Hz", (v) => api("/api/notch", { hz: v }));
const setContourPos = slider("contour-pos", (v) => String(v), (v) => api("/api/contour", { pos: v }));
for (const [id, url] of [["t-notch", "/api/notch"], ["t-contour", "/api/contour"]]) {
  $(id).onchange = (e) => {
    touched.set(id, Date.now());
    api(url, { on: e.target.checked }).catch(() => { touched.delete(id); });
  };
}
$("narrow").onclick = () => api("/api/narrow", { on: !$("narrow").classList.contains("on") });
// LOCK in the title bar: shows the radio's dial lock and switches it (LK0/LK1,
// verified by reading LK back). Lit at once; the poll takes over after 1.5 s.
(function dialLock() {
  const el = $("lamp-lock");
  const flip = () => {
    const on = !el.classList.contains("on");
    touched.set("lamp-lock", Date.now());
    el.classList.toggle("on", on);
    el.setAttribute("aria-pressed", String(on));
    api("/api/toggle", { cmd: "LK", on })
      .then(() => toast(on ? "Dial locked" : "Dial unlocked"))
      .catch(() => touched.delete("lamp-lock"));
  };
  el.onclick = flip;
  el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); } };
})();

async function runProfile(name, path) {
  const { report } = await api(path, {});
  const changed = report.filter((r) => r.result === "changed");
  const failed = report.filter((r) => r.result === "failed");
  toast(failed.length
    ? `${name} profile: ` + failed.map((r) => `${r.set}: ${r.error}`).join("\n")
    : changed.length
      ? `${name} profile set:\n` + changed.map((r) => `${r.before} → ${r.set}`).join("\n")
      : `${name} profile: everything was already set correctly.`, failed.length > 0);
}
$("voice-profile").onclick = () => runProfile("Voice", "/api/profile/voice").catch(() => {});
$("ft8-profile").onclick = async () => {
  const { report } = await api("/api/profile/ft8", {});
  const changed = report.filter((r) => r.result === "changed");
  const failed = report.filter((r) => r.result === "failed");
  toast(failed.length
    ? "FT8 profile: " + failed.map((r) => `${r.set}: ${r.error}`).join("\n")
    : changed.length
      ? "FT8 profile set:\n" + changed.map((r) => `${r.before} → ${r.set}`).join("\n")
      : "FT8 profile: everything was already set correctly.", failed.length > 0);
};

async function loadMeta() {
  meta = await api("/api/meta");
  seg($("bands"), meta.bands.map((b) => [b, b]), (b) => api("/api/band", { band: b }));
  // the wavelength under each band key (the keys are the radio's MHz names)
  for (const b of $("bands").children) {
    const m = BAND_METRES[b.dataset.v];
    if (m) b.insertAdjacentHTML("beforeend", `<small>${m} m</small>`);
  }
  seg($("modes"), meta.modes.map((m) => [m, m]), (m) => api("/api/mode", { mode: m }));
  seg($("preamp"), Object.entries(meta.preamp), (v) => api("/api/preamp", { level: +v }));
  seg($("att"), Object.entries(meta.att).map(([k, v]) => [k, v === "OFF" ? "0dB" : v]), (v) => api("/api/att", { level: +v }));
  seg($("agc"), meta.agc.map((a) => [a, a]), (a) => api("/api/agc", { name: a }));
}

// Switching the radio on is not the moment it can answer: the Shelly gives the
// FT-950 its mains and the rig then needs seconds to boot, while this page has
// been loaded for a long time. Anything read once over CAT therefore has to be
// read again the moment the link comes up — the memory keys used to keep the
// "—" they were built with, because their one read had happened while the rig
// was still dark, and nothing ever asked a second time.
let catUp = false;          // was the radio answering on the last update?
let powerOnPending = false; // set by the power switch, cleared when CAT answers
function onRadioUp() {
  loadMemories();
  paintRadioPlate();                   // the booting plate has served its turn
  if (powerOnPending) { powerOnPending = false; toast("FT-950 ready"); }
}

// ---------------------------------------------------------------- VFO: live status
const BAND_METRES = { "1.8": 160, "3.5": 80, "5": 60, "7": 40, "10": 30, "14": 20, "18": 17,
  "21": 15, "24.5": 12, "28": 10, "50": 6 };

function bandOf(hz) {
  for (const [b, [lo, hi]] of Object.entries(BAND_EDGES)) if (hz >= lo && hz <= hi) return b;
  return "GEN";
}

function renderRadio(s) {
  radio = s;
  setStat("stat-cat", s.connected ? true : (s.error ? false : null));
  $("stat-cat").title = s.connected ? "CAT: FT-950 connected" : "CAT: " + (s.error || "disconnected");
  if (!s.connected) { if (catUp) { catUp = false; paintRadioPlate(); } return; }
  if (!catUp) { catUp = true; onRadioUp(); }

  const v = s.vfo;
  if (Date.now() > liveUntil) { liveHz = null; renderFreq(v.freq_hz); }
  if (editHz === null) setSpinner(v.freq_hz);
  showModeLamps(v.mode);
  $("memmode").textContent = v.mem_mode + (v.mem_mode !== "VFO" ? " " + String(v.channel).padStart(3, "0") : "");
  const clarOn = v.rx_clar || v.tx_clar;
  $("ind-clar").classList.toggle("on", clarOn);
  $("clar-lbl").textContent = v.tx_clar && !v.rx_clar ? "TX" : v.tx_clar ? "R/T" : "RX";
  const [ci, cf] = (Math.abs(v.clar_hz) / 1000).toFixed(3).split(".");   // clear decimal point (DSEG's is tiny)
  $("clar-val").innerHTML = `<span class="csign">${v.clar_hz > 0 ? "+" : v.clar_hz < 0 ? "−" : ""}</span>${seg8(ci)}<i class="cdot"></i>${seg8(cf)}`;
  $("tune-mark").style.left = (50 + Math.max(-1000, Math.min(1000, v.clar_hz)) * 0.045) + "%";   // ±1 kHz on 5 … 95 %
  setClarOff(v.clar_hz);
  if (Date.now() - (touched.get("clar-rx") || 0) > 2000) $("clar-rx").classList.toggle("on", !!v.rx_clar);
  segSet($("modes"), v.mode);
  segSet($("bands"), bandOf(v.freq_hz));

  $("lamp-busy").classList.toggle("on", !!s.busy);
  $("lamp-tx").classList.toggle("on", !!s.tx);
  document.body.classList.toggle("transmitting", !!s.tx);     // red frame glow (as TM-V71 Remote)
  $("l-ptt").classList.toggle("on", !!s.tx);
  $("l-ptt").classList.toggle("bad", !!s.tx);
  const m = s.tx ? s.meters : null;
  if (m) meterSet(m.po, `PO ${Math.round(poWatts(m.po))} W`);
  else meterSet(s.smeter, sUnits(s.smeter));
  dsmSet(m ? 0 : s.smeter);                        // receive only: dark while transmitting
  $("ameter").setAttribute("title", m ? `PO raw ${m.po} · SWR raw ${m.swr} · ALC raw ${m.alc} · ID raw ${m.id ?? "—"}` : `S meter ${sUnits(s.smeter)} (raw ${s.smeter})`);
  $("tx-meters").classList.toggle("on", !!m);
  $("tx-read").classList.toggle("on", !!m);
  if (s.tx && !pk.tx) Object.assign(pk, { held: false, po: 0, swr: 0, alc: 0, id: 0, vdd: null });   // new TX: reset
  if (!s.tx && pk.tx) pk.held = peakOn;
  pk.tx = !!s.tx;
  if (m) {
    const id = m.id ?? 0;
    pk.po = Math.max(pk.po, m.po); pk.alc = Math.max(pk.alc, m.alc); pk.id = Math.max(pk.id, id);
    if (m.po >= PK_SWR_MIN_PO) pk.swr = Math.max(pk.swr, m.swr);
    txBar("m-po", m.po, pkv(pk.po));
    txBar("m-alc", m.alc, pkv(pk.alc));
    txBar("m-swr", m.swr, pkv(pk.swr));
    txBar("m-id", id, pkv(pk.id));
    txVals(m.po, m.swr, m.alc, id);
    if (m.vdd != null) pk.vdd = Math.min(pk.vdd ?? 255, m.vdd);   // VDD: the lowest is what counts
    vddShow(m.vdd ?? vddRx);
  } else if (!s.tx && pk.held) {               // receive: the peaks of the last TX
    txBar("m-po", pk.po, pk.po); txBar("m-alc", pk.alc, pk.alc); txBar("m-swr", pk.swr, pk.swr); txBar("m-id", pk.id, pk.id);   // up to the peak (dimmed by CSS)
    txVals(pk.po, pk.swr, pk.alc, pk.id);
  } else if (!s.tx) {
    for (const id of ["m-po", "m-alc", "m-swr", "m-id"]) txBar(id, 0);
  }
  $("tx-meters").classList.toggle("peak", !s.tx && pk.held);   // value box + PEAK HOLD
  $("pk-clr").disabled = !(!s.tx && pk.held);
  $("pk-clr").hidden = !peakOn;               // no peak hold, nothing to clear
  $("tx-meters").classList.toggle("no-peak", !peakOn);
  if (s.vdd_raw != null) vddRx = s.vdd_raw;
  if (!s.tx) { const h = pk.held && pk.vdd != null; vddShow(h ? pk.vdd : vddRx, h); }   // receive: the supply, or the lowest of the last TX

  if (s.other) {                                   // slow tier present
    const [m, k, h] = fmtHzGroups(s.other.freq_hz);
    $("freq-b").innerHTML = `${seg8(m.replace(/^0/, "!"))}<span class="sep">.</span>${seg8(k)}<span class="sep cm">,</span>${seg8(h)}`;
    $("mode-b").textContent = s.other.mode;
    $("rxtx").textContent = `RX ${s.rx_vfo} · TX ${s.tx_vfo}`;
    $("split").classList.toggle("on", s.rx_vfo !== s.tx_vfo);
    $("ptt-band").textContent = `PTT → VFO ${s.tx_vfo}`;
    $("width-tag").textContent = s.width?.hz ? s.width.hz + " Hz" : "—";
    setWidthUI(s.width?.column, s.width?.hz);
    $("narrow").classList.toggle("on", !!s.narrow);
    $("btn-mon").classList.toggle("on", !!s.monitor);
    showCtcss(s.ctcss, s.ctcss_tone);
    setShift(s.ifshift);
    setRf(s.rf_gain);
    setSql(s.squelch);
    setPwr(s.power);
    segSet($("preamp"), Object.keys(meta?.preamp || {}).find((k2) => meta.preamp[k2] === s.preamp));
    segSet($("att"), Object.keys(meta?.att || {}).find((k2) => meta.att[k2] === s.att));
    segSet($("agc"), (s.agc || "").replace(/^AUTO-.*/, "AUTO"));
    setDsp("t-dnf", !!s.dnf);
    setDsp("t-nr", !!s.nr);
    setDsp("t-nb", !!s.nb && s.nb !== "0");
    setDsp("t-notch", !!s.notch);
    setDsp("t-contour", !!s.contour);
    if (s.notch_hz) setNotchHz(s.notch_hz);
    setContourPos(s.contour_pos);
    if (Date.now() - (touched.get("lamp-lock") || 0) > 1500) {
      $("lamp-lock").classList.toggle("on", !!s.lock);
      $("lamp-lock").setAttribute("aria-pressed", String(!!s.lock));
    }
    // LCD: signal path, indicators, DSP bars
    litCells("pv-ant", [s.ant]);
    showAntTuner(s.ant, s.tuner);
    litCells("pv-att", [(s.att || "").replace("dB", "")]);
    litCells("pv-flt", s.vrf ? ["VRF"] : []);
    showHeadQuick(s);
    litCells("pv-ipo", [{ IPO: "IPO", AMP1: "A1", AMP2: "A2" }[s.preamp]]);
    litCells("pv-rflt", [(s.roofing || "").replace("AUTO-", ""), ...((s.roofing || "").startsWith("AUTO") ? ["A"] : [])]);
    litCells("pv-agc", [{ FAST: "F", MID: "M", SLOW: "S" }[(s.agc || "").replace("AUTO-", "")], ...((s.agc || "").startsWith("AUTO") ? ["A"] : [])]);
    $("ind-moni").classList.toggle("on", !!s.monitor);
    $("ind-nb").classList.toggle("on", !!s.nb && s.nb !== "0");
    $("ind-tuner").classList.toggle("on", !!s.tuner && s.tuner !== "0");
    $("ind-miceq").classList.toggle("on", s.proc === "2");
    $("ind-dnr").classList.toggle("on", !!s.nr);
    $("ind-dnf").classList.toggle("on", !!s.dnf);
    const wN = Math.round(Math.min(3000, s.width?.hz || 0) / 3000 * DSEG);
    const sh = DMID + Math.round((s.ifshift || 0) / 1000 * DMID);
    setBar("bar-width", (i) => Math.abs(i - sh) < wN / 2);
    setBar("bar-shift", (i) => i === sh);
    const np = Math.round(Math.min(3000, s.notch_hz || 0) / 3000 * (DSEG - 1));
    $("dl-notch").classList.toggle("off", !s.notch);       // label dark while the function is off
    $("dl-contour").classList.toggle("off", !s.contour);
    setBar("bar-notch", (i) => !!s.notch && Math.abs(i - np) === 1);   // a dash each side of the notch, both rows
    const cp = Math.round(((s.contour_pos || 1) - 1) / 29 * (DSEG - 1));
    setBar("bar-contour", (i) => !!s.contour && Math.abs(i - cp) > 2, (i) => !!s.contour && Math.abs(i - cp) > 1);   // a V-shaped gap at the position
    highlightMem(v);
    $("lamp-pll").classList.toggle("on", !!s.pll_unlock);
    if (s.power) $("f-pwr").textContent = s.power + " W";
    if (s.power != null) $("tx-pwr").innerHTML = seg8(String(s.power).padStart(3, "!"));
  }
  $("f-dial").textContent = (v.freq_hz / 1000).toFixed(2) + " kHz";
}

// ---------------------------------------------------------------- DIGI: decodes
const decodes = [];
let rxFilter = "all";
const MAX_ROWS = 1500;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmtT = (u) => (u || "").slice(0, 8);
// distance from the own locator; "~" = only the DXCC entity's centre known
const fmtKm = (d) => (d.km == null ? "" : (d.km_src === "dxcc" ? "~" : "") + d.km.toLocaleString("de-DE"));
// UTC date of a period in front of its UTC time: "14/11 "
const fmtUtcDate = (t0) => {
  if (t0 == null) return "";
  const t = new Date(t0 * 1000), p = (n) => String(n).padStart(2, "0");
  return `${p(t.getUTCDate())}/${p(t.getUTCMonth() + 1)} `;
};
// the STATION's local time as its offset from UTC (backend: tzguess.py - country,
// locator longitude, summer time); "≈": a wide country and no locator heard yet
const stationTime = (d) => {
  const t = new Date((d.t0 + d.utc_off * 3600) * 1000), p = (n) => String(n).padStart(2, "0");
  return `${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`;
};
const fmtOff = (d) => {
  if (d.utc_off == null) return "";
  const h = d.utc_off, a = Math.abs(h);
  return `${d.utc_off_rough ? "≈" : ""}${h > 0 ? "+" : h < 0 ? "−" : "±"}${Number.isInteger(a) ? a : a.toFixed(1)} h`;
};
const isMine = (d) => !!myCall && (d.to === myCall || d.from === myCall);
const newDx = (d) => (d.worked && d.dxcc && !d.worked.dxcc ? '<span class="newdx" title="DXCC entity never worked">NEW</span>' : "");

const doneCalls = new Set();                  // stations of finished sessions: red from then on
let huntBlocked = new Set();                   // Hunt's no-reply list: struck through
const partnerOf = (d) => ((d.from || "").toUpperCase() === myCall ? d.to : d.from || "").toUpperCase();
function rowClass(d) {
  const c = [];
  if (doneCalls.has(partnerOf(d))) c.push("qso-done");
  else if (isMine(d)) c.push("me");
  else if (d.kind === "CQ") c.push("cq", ...(d.worked?.call_band ? [d.worked.stale ? "stale" : "worked"] : []));   // stale: QSO due for renewal
  if (huntBlocked.has((d.from || "").toUpperCase()) && !isMine(d)) c.push("hunt-blocked");
  if (d.worked?.call && !isMine(d)) c.push("worked-call");
  if (d.kind === "RR73" || d.kind === "73") c.push("end");
  if (d.ap) c.push("ap");
  return c;
}
function passes(d) {
  switch (rxFilter) {
    case "cq": return d.kind === "CQ";
    case "rr73": return d.kind === "RR73" || d.kind === "RRR";
    case "73": return d.kind === "73";
    default: return true;
  }
}
let lastCycleShown = null;
// five small bars next to the SNR: lit from -20 / -15 / -10 / -3 / +5 dB up
const SNR_STEPS = [-20, -15, -10, -3, 5];
function snrBars(snr) {
  const n = SNR_STEPS.filter((t) => snr >= t).length;
  return `<span class="snr-bars" aria-hidden="true">${SNR_STEPS.map((_, i) => `<i${i < n ? ' class="on"' : ""}></i>`).join("")}</span>`;
}
function appendRx(d) {
  if (!passes(d)) return;
  const tr = document.createElement("tr");
  const first = d.period_utc !== lastCycleShown;
  lastCycleShown = d.period_utc;
  tr.className = [...rowClass(d), first ? "cycle-start" : ""].join(" ").trim();
  if (d.from && !isMine(d)) tr.dataset.from = d.from.toUpperCase();    // Hunt marks it later
  // time on every row (only on the first, a busy pass scrolled it out of view); repeats dimmed
  const rep = first ? "" : " t-rep";
  tr.innerHTML = `<td class="${rep.trim()}">${fmtUtcDate(d.t0)}${fmtT(d.period_utc)}</td><td class="loc" title="${d.utc_off == null ? "" : `local time of the station: ${stationTime(d)}`}">${fmtOff(d)}</td><td class="sig">${snrBars(d.snr)}</td><td class="n">${d.snr}</td>` +
    `<td class="n">${d.dt >= 0 ? "+" : ""}${d.dt.toFixed(1)}</td><td class="n">${d.df}</td>` +
    `<td class="msg">${esc(d.msg)}</td><td class="dx" title="${esc(d.dxcc || "")}">${d.dxcc_pfx ? `<span class="pfx">${esc(d.dxcc_pfx)}</span>` : ""}${esc(d.dxcc || "")}${newDx(d)}</td>` +
    `<td class="n km${d.km_src === "dxcc" ? " rough" : ""}" title="${d.km == null ? "" : d.km_src === "dxcc" ? "to the centre of the DXCC entity (no locator heard)" : "locator to locator"}">${fmtKm(d)}</td>`;
  tr.onclick = () => {
    for (const r of $("rx-body").querySelectorAll(".sel")) r.classList.remove("sel");
    tr.classList.add("sel");
    selectedDecode = d;
    setBox("rx", d.df);
    if ($("af").classList.contains("on")) setBox("tx", d.df);   // adopt frequency of caller
    if (d.from) fillQso(d);
    if (d.from && !isMine(d)) {                                  // DX Call fields, as WSJT-X
      $("dx-call").value = d.from.toUpperCase();
      $("dx-grid").value = (d.grid || "").toUpperCase();
    }
  };
  tr.ondblclick = () => { tr.onclick(); answer(d); };          // iDigi: double-click answers
  $("rx-body").appendChild(tr);
}
function renderRx() {
  $("rx-body").innerHTML = "";
  lastCycleShown = null;
  for (const d of decodes) appendRx(d);
  followRx();
}
function followRx() {
  if (!$("rx-follow").checked) return;
  const w = $("rx-wrap");
  w.scrollTop = w.scrollHeight;
}
function appendMine(d) {
  if (!isMine(d)) return;
  const tr = document.createElement("tr");
  tr.className = doneCalls.has(partnerOf(d)) ? "qso-done" : "me";
  tr.dataset.call = partnerOf(d);
  tr.innerHTML = `<td>${fmtT(d.period_utc)}</td><td class="arrow-rx">◀ RX</td><td class="n">${d.snr}</td>` +
    `<td class="n">${d.dt.toFixed(1)}</td><td class="n">${d.df}</td><td class="msg">${esc(d.msg)}</td>` +
    `<td class="dx">${esc(d.dxcc || "")}</td>`;
  tr.title = d.from ? `Double-click: answer ${d.from}` : "";
  tr.ondblclick = () => {                                      // as in Received Messages
    if (!d.from) return;
    setBox("rx", d.df);
    if ($("af").classList.contains("on")) setBox("tx", d.df);
    fillQso(d);
    answer(d);
  };
  $("my-body").appendChild(tr);
  followMine();
}
// My Messages / Sessions follow (as Received): newest row stays in view
function followMine() {
  if ($("my-follow").checked) { const w = $("my-body").closest(".tbl"); w.scrollTop = w.scrollHeight; }
}
function followSess() {
  if ($("sess-follow").checked) { const w = $("sess-body").closest(".tbl"); w.scrollTop = w.scrollHeight; }   // newest at the bottom
}
function followSessMsg() {                                    // oldest first: newest at the bottom
  if ($("sessmsg-follow").checked) { const w = $("sessmsg-body").closest(".tbl"); w.scrollTop = w.scrollHeight; }
}
$("sessmsg-follow").onchange = followSessMsg;
for (const b of $("rx-filter").children) {
  b.onclick = () => {
    rxFilter = b.dataset.f;
    for (const x of $("rx-filter").children) x.classList.toggle("on", x === b);
    renderRx();
  };
}
$("rx-clear").onclick = () => { decodes.length = 0; renderRx(); };
$("my-clear").onclick = () => { $("my-body").innerHTML = ""; };
$("sess-clear").onclick = async () => {
  try { selSession = null; renderSeq(await api("/api/seq/sessions/clear", {})); } catch { /* toast */ }
};

function onDigi(m) {
  if (m.type === "hello") { applyDigiStatus(m); if (m.seq) renderSeq(m.seq); return; }
  if (m.type === "seq") { renderSeq(m); return; }
  if (m.type !== "cycle") return;
  const c = m.cycle;
  $("dec-n").textContent = c.count;
  $("dec-ms").textContent = c.decode_ms != null ? c.decode_ms + " ms" : "— ms";
  $("dec-ms").title = c.skipped ? "skipped: " + c.skipped : "jt9 run time of the last cycle";
  if (c.depth && digiDepthCfg === "AUTO") showAutoDepth(c.depth);
  $("digi-head-stat").textContent = c.skipped
    ? `${c.utc} · skipped: ${c.skipped}` : `${c.utc} · ${c.mode} · ${c.count} Decodes`;
  for (const d of m.decodes) {
    decodes.push(d);
    appendRx(d);
    appendMine(d);
  }
  wfCalls(m.decodes);
  if (decodes.length > MAX_ROWS) { decodes.splice(0, decodes.length - MAX_ROWS); renderRx(); }
  else followRx();
}

// the decoder that runs, on the WSJT-X plate in the DIGI title bar ("2.7 fast", "3.3 MT")
function showDecoderTag(tag) {
  const el = $("db-ver");
  if (el && tag && el.textContent !== tag) el.textContent = tag;
}
// Settings ▸ FT8 ▸ PSK Reporter: map links for my call and the counts since the service start
function pskStats(p) {
  const call = encodeURIComponent(myCall || "");
  const map = (dir) => `https://pskreporter.info/pskmap.html?preset&callsign=${call}&txrx=${dir}&timerange=3600`;
  $("psk-map-rx").href = map("rx");
  $("psk-map-tx").href = map("tx");
  if (!p) return;
  const hm = (t) => new Date(t * 1000).toISOString().slice(11, 16) + " UTC";
  const day = (t) => new Date(t * 1000).toISOString().slice(0, 10) + " " + hm(t);
  const set = (id, v) => { if ($(id).textContent !== v) $(id).textContent = v; };
  set("pss-since", p.since ? day(p.since) + (p.enabled ? "" : " · off") : "—");
  set("pss-up", `${p.uploads ?? 0} (${p.datagrams ?? 0} datagrams${p.errors ? `, ${p.errors} failed` : ""})`);
  set("pss-spots", String(p.total ?? 0));
  set("pss-calls", String(p.stations ?? 0));
  set("pss-wait", String(p.pending ?? 0));
  set("pss-last", p.last_t ? `${hm(p.last_t)} · ${p.error ? "failed: " + p.error : (p.last_spots ?? 0) + " spots"}` : "—");
  const b = Object.entries(p.bands || {});
  set("pss-bands", b.length ? b.map(([k, v]) => `${k} ${v}`).join(" · ") : "—");
}

// PSK Reporter lamp in the DIGI strip (after NTP): hidden when off; green after
// a good upload, red when the last one failed, dark until the first
function showPsk(p) {
  pskStats(p);
  const el = $("l-psk");
  el.hidden = !p?.enabled;
  if (!p?.enabled) return;
  const hm = (t) => new Date(t * 1000).toISOString().slice(11, 16);
  el.classList.toggle("online", !!p.last_t && !p.error);
  el.classList.toggle("fault", !!p.error);
  el.title = "PSK Reporter\n" + (p.error ? `Last upload failed: ${p.error}\n` : "") +
    (p.last_t ? `Last upload ${hm(p.last_t)} UTC: ${p.last_spots} stations\n` : "No upload yet (every 5 minutes)\n") +
    `Waiting for the next upload: ${p.pending} · reported since start: ${p.total}`;
}

function applyDigiStatus(s) {
  showDecoderTag(s.decoder);
  digiMode = s.mode || digiMode;
  myCall = (s.config?.my_call || "").toUpperCase();
  showPsk(s.psk);                      // after myCall: the map links use it
  $("my-empty").textContent = myCall ? `No messages to ${myCall} yet.`
    : "No callsign set (Settings ▸ General).";
  segSet($("digi-mode"), s.config?.mode);
  // AUTO shows the mode it found ("AUTO · FT8") - the footer no longer does
  const autoBtn = $("digi-mode").querySelector('[data-v="AUTO"]');
  const autoTxt = s.config?.mode === "AUTO" && s.mode ? `AUTO · ${s.mode}` : "AUTO";
  if (autoBtn && autoBtn.textContent !== autoTxt) autoBtn.textContent = autoTxt;
  $("digi-on").classList.toggle("on", !!s.config?.enabled);
  // DECODE off: the Pi sends no waterfall frames - stop and clear it (also on page load)
  if (!s.config?.enabled && decodeWasOn !== false) clearWf();
  decodeWasOn = !!s.config?.enabled;
  $("f-grid").textContent = s.config?.my_grid || "—";
  myGrid = s.config?.my_grid || "";
  $("f-mode").textContent = digiMode;
  const cap = s.capture || {};
  setStat("stat-audio", cap.running ? true : (cap.error ? false : null));
  $("stat-audio").title = cap.running ? `USB Audio: ${cap.rms_dbfs} dBFS` : "USB Audio: " + (cap.error || "no capture");
  const rms = cap.rms_dbfs;
  $("lvl-val").textContent = rms != null ? rms.toFixed(1) + " dBFS" : (cap.error || "no audio");
  $("lvl-bar").style.setProperty("--p", rms != null ? Math.max(0, Math.min(100, (rms + 60) / 60 * 100)) + "%" : "0%");
  const hot = cap.peak_dbfs != null && cap.peak_dbfs > -1;
  $("l-ovl").classList.toggle("on", hot);
  $("l-ovl").classList.toggle("bad", hot);
  if (s.config?.depth != null) { digiDepthCfg = String(s.config.depth); segSet($("digi-depth"), digiDepthCfg); }
  if (s.depth && s.depth[digiMode]) showAutoDepth(s.depth[digiMode]);
  if (s.clock_synced !== undefined) {
    // LED as CAT / USB AUDIO: green synced, red not
    $("l-ntp").classList.toggle("online", !!s.clock_synced);
    $("l-ntp").classList.toggle("fault", !s.clock_synced);
  }
  placeBoxes();
}
// ---------------------------------------------------------------- auto-sequencer
let selectedDecode = null, seqState = null, selSession = null, lastTxShown = null;
let lastSessStarted;                          // the running session last seen (new one: select it)
let jumpToCall = null;                        // after a double-click: select that station's session once it shows
const prompted = new Set();
const sessErrSeen = new Set();                // "started|error" already toasted
let sessErrInit = false;
const markedWorked = new Set();               // sessions whose rows were turned "worked"
async function answer(d) {
  if (!d?.from) return;
  jumpToCall = d.from.toUpperCase();
  try { renderSeq(await api("/api/seq/answer", { decode: d, tx_hz: boxes.tx })); toast(`Calling ${d.from} …`); } catch { jumpToCall = null; /* toast */ }
}
// The globe popup (globe.html): a double-click on a station there answers it
// exactly as a double-click in Received Messages - RX window, Adopt Frequency,
// log form and DX Call fields, then the call. Only this page calls; the popup
// never transmits by itself.
window.globeAnswer = (d) => {
  if (!d?.from || !d.msg || d.t0 == null) return false;
  setBox("rx", d.df);
  if ($("af").classList.contains("on")) setBox("tx", d.df);
  fillQso(d);
  if (!isMine(d)) { $("dx-call").value = d.from.toUpperCase(); $("dx-grid").value = (d.grid || "").toUpperCase(); }
  answer(d);
  return true;
};
// Marked session: QRZ.com lookup and world map, each in its own popup window
const baseCall = (c) => (c || "").toUpperCase().split("/").filter((p) => /\d/.test(p) && /[A-Z]/.test(p))
  .sort((a, b) => b.length - a.length)[0] || (c || "").toUpperCase();
function popup(url, name, w, h) {
  const win = window.open(url, name, `popup,width=${w},height=${h}`);
  if (!win) toast("Popup blocked — allow popups for this page", true);
  else win.focus();
}
function openQrz(call) { popup("https://www.qrz.com/db/" + encodeURIComponent(baseCall(call)), "qrz", 1100, 850); }
// DIGI ▸ Received Messages ▸ Globe: the stations heard on a turning globe (popup)
$("rx-globe").onclick = () => popup("globe.html", "ft950globe", 1320, 800);
function openMap(x) {
  const q = new URLSearchParams({ call: x.call, grid: x.grid || "", my: myGrid });
  popup("map.html?" + q, "dxmap", 960, 640);
}
// Sessions ▸ SKIP: end the running QSO, keep CQ / Hunt / Auto Answer going
$("sess-skip").onclick = async () => {
  const call = seqState?.session?.call;
  try { renderSeq(await api("/api/seq/skip", {})); if (call) toast(`${call} skipped.`); } catch { /* toast */ }
};
// Sessions ▸ Auto-log: same setting as Settings ▸ Log ▸ Auto-log
$("sess-autolog").onclick = async () => {
  const on = !$("sess-autolog").classList.contains("on");
  try {
    const c = await api("/api/log/config", { auto_log: on });
    $("sess-autolog").classList.toggle("on", !!c.auto_log);
    if (seqState) seqState.auto_log = !!c.auto_log;
    loadLogStatus();
    toast(c.auto_log ? "Auto-log on — completed QSOs are logged automatically" : "Auto-log off — completed QSOs are offered in the log form");
  } catch { /* toast */ }
};
// Answer = auto-answer switch (manual answer: double-click a decode)
$("seq-answer").onclick = async () => {
  const on = !$("seq-answer").classList.contains("on");
  try {
    renderSeq(await api("/api/seq/auto", { on, tx_hz: boxes.tx, adopt: afOn() }));
    toast(on ? "Auto answer on — stations calling you are answered automatically" : "Auto answer off");
  } catch { /* toast */ }
};
let huntEnd = null;                             // when Hunt switches itself off (ms), null: never / off
let huntRestEnd = null;                         // the rest after a QSO ends (ms), null: none
function huntLabel(on = seqState?.hunt) {
  let t = "∞";
  if (huntEnd != null) {
    const left = Math.max(0, Math.round((huntEnd - Date.now()) / 1000));
    t = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  }
  const ico = '<svg class="hunt-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">'
    + '<circle cx="12" cy="12" r="7"></circle><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"></circle><path d="M12 2v4M12 18v4M2 12h4M18 12h4"></path></svg>';
  // · CQ: nothing new heard, Hunt calls CQ itself; ⏸ m:ss: resting after a QSO (Settings ▸ FT8 ▸ Hunt)
  const rest = huntRestEnd != null ? Math.max(0, Math.round((huntRestEnd - Date.now()) / 1000)) : 0;
  // resting: the rest's time in the place of the run time (one time only, not both)
  if (rest) t = `⏸ ${Math.floor(rest / 60)}:${String(rest % 60).padStart(2, "0")}`;
  const tag = !rest && seqState?.hunt_cq ? " · CQ" : "";
  const html = on ? `Hunt${tag}<small class="hunt-left${rest ? " rest" : ""}">${t}</small>${ico}` : "Auto Hunt" + ico;
  if ($("seq-hunt").innerHTML !== html) $("seq-hunt").innerHTML = html;
}
setInterval(() => { if (seqState?.hunt) huntLabel(true); }, 1000);
// DX Call: call a station typed in by hand (My Messages head). No Enter-to-call:
// a key press in the field must not key the transmitter.
$("dx-go").onclick = async () => {
  const call = $("dx-call").value.trim().toUpperCase();
  if (!/^[A-Z0-9/]{3,12}$/.test(call)) { toast("Enter a DX call", true); $("dx-call").focus(); return; }
  if (call === myCall) { toast(`${call} is your own callsign`, true); $("dx-call").focus(); return; }
  // the grid is optional and only shown: a 6-character one is cut to 4, anything
  // else is left out - it never stops the call
  let grid = $("dx-grid").value.replace(/\s/g, "").toUpperCase().slice(0, 4);
  if (grid && !/^[A-R]{2}[0-9]{2}$/.test(grid)) { toast(`Grid "${grid}" left out (4 characters, e.g. JO62)`); grid = ""; }
  try {
    renderSeq(await api("/api/seq/call", { call, grid, tx_hz: boxes.tx, parity: $("dx-par").value }));
    toast(`Calling ${call} …`);
  } catch { /* toast */ }
};
for (const id of ["dx-call", "dx-grid"]) $(id).addEventListener("input", (e) => { e.target.value = e.target.value.toUpperCase(); });
$("dx-grid").maxLength = 6;                         // a full locator may be pasted; it is cut to 4
// directed CQ: the choice is kept per browser; changed while calling CQ, it takes
// effect with the next CQ (restarts the CQ sequence)
$("cq-to").value = store.get("cqTo", "");
$("cq-to").onchange = async () => {
  store.set("cqTo", $("cq-to").value);
  if (seqState?.kind === "cq" && !seqState?.session) {
    try { renderSeq(await api("/api/seq/cq", { tx_hz: boxes.tx, cq_to: $("cq-to").value })); } catch { /* toast */ }
  }
};
// Hunt = auto-clicker for new stations' CQs (settings: Settings ▸ FT8 ▸ Hunt)
$("seq-hunt").onclick = async () => {
  const on = !$("seq-hunt").classList.contains("on");
  try {
    const s = await api("/api/seq/hunt", { on, tx_hz: boxes.tx, adopt: afOn() });
    renderSeq(s);
    toast(!on ? "Auto Hunt off" : s.hunt_left_s == null ? "Auto Hunt on (no switch-off) — new stations' CQs are called automatically"
      : `Auto Hunt on for ${Math.ceil(s.hunt_left_s / 60)} min — new stations' CQs are called automatically`);
  } catch { /* toast */ }
};
$("seq-cq").onclick = async () => {
  try {
    renderSeq(seqState?.kind === "cq" ? await api("/api/seq/halt", {})
      : await api("/api/seq/cq", { tx_hz: boxes.tx, cq_to: $("cq-to").value }));
  } catch { /* toast */ }
};
const STATE_CLS = { "done": "sess-ok", "running": "sess-run", "skipped": "sess-skipped", "lost": "sess-lost" };
function renderSeq(s) {
  seqState = s;
  // SKIP: only while a QSO runs
  $("sess-skip").disabled = !(s.session && s.session.state === "running");
  // a QSO or a CQ on the sequencer's frequency: the box and the 3D TX window
  // there, even when it was started from another browser or the box was moved since
  const follow = s.kind && s.tx_hz ? s.tx_hz : null;
  if (follow !== seqTxHz) { seqTxHz = follow; placeBoxes(); }
  $("seq-cq").classList.toggle("on", s.kind === "cq");
  $("cq-to").classList.toggle("on", s.kind === "cq");          // lit with CQ: what is being called
  $("seq-answer").classList.toggle("on", !!s.auto_answer);
  $("seq-hunt").classList.toggle("on", !!s.hunt);
  // off: "Auto Hunt"; on: "Hunt" and the time left as m:ss, counted down here
  // every second (∞: no switch-off)
  huntEnd = s.hunt && s.hunt_left_s != null ? Date.now() + s.hunt_left_s * 1000 : null;
  huntRestEnd = s.hunt && s.hunt_rest_s ? Date.now() + s.hunt_rest_s * 1000 : null;
  huntLabel(s.hunt);
  const hb = new Set(s.hunt_blocked || []);
  if (hb.size !== huntBlocked.size || [...hb].some((c) => !huntBlocked.has(c))) {
    huntBlocked = hb;
    for (const tr of document.querySelectorAll("#rx-body tr[data-from]"))
      tr.classList.toggle("hunt-blocked", huntBlocked.has(tr.dataset.from));
  }
  showHalt();
  $("sess-autolog").classList.toggle("on", !!s.auto_log);
  const chip = $("seq-tx");
  chip.textContent = s.kind ? `TX ▸ ${s.next || "—"}` : "TX —";
  chip.title = s.kind ? `${s.kind === "cq" ? "CQ" : "Reply"} · ${s.parity} · ${s.tx_hz} Hz · try ${s.tries}` : "Sequencer off";
  chip.classList.toggle("live", !!s.kind);
  // My Messages: own transmissions
  if (s.last_tx && JSON.stringify(s.last_tx) !== lastTxShown) {
    lastTxShown = JSON.stringify(s.last_tx);
    const tr = document.createElement("tr");
    tr.className = "tx-row";
    tr.innerHTML = `<td>${esc(s.last_tx.utc)}</td><td class="arrow-tx">TX ▶</td><td class="n"></td><td class="n">${s.last_tx.start_offset ?? ""}</td>` +
      `<td class="n">${Math.round(s.last_tx.df)}</td><td class="msg">${esc(s.last_tx.msg)}</td>` +
      // attempt n of the limit: the sequence gives up after it without a reply
      (s.last_tx.of ? `<td class="tx-try${s.last_tx.n >= s.last_tx.of ? " last" : ""}" title="${s.last_tx.cq
        ? `CQ ${s.last_tx.n} of ${s.last_tx.of}: CQ stops after ${s.last_tx.of} calls`
        : `Try ${s.last_tx.n} of ${s.last_tx.of}: without a reply after ${s.last_tx.of} the sequence stops`}">${s.last_tx.n}/${s.last_tx.of}</td>` : "<td></td>");
    $("my-body").appendChild(tr);
    followMine();
  }
  // Sessions
  const fmtDur = (x) => `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
  // oldest first, newest at the bottom (as the other lists); data-i stays the index in s.sessions
  // "error: <reason>" shows as just "error"; the reason comes as a toast (once when it
  // appears, and again on a click on the row) and as the cell's tooltip
  const errOf = (x) => (x.logged !== true && x.logged !== "running" && x.state.startsWith("error") ? x.state : null);
  for (const x of s.sessions) {
    const e = errOf(x), key = `${x.started}|${e}`;
    if (e && !sessErrSeen.has(key)) {
      if (sessErrInit) toast(`${x.call}: ${e}`, true);   // not for old errors on page load
      sessErrSeen.add(key);
    }
  }
  sessErrInit = true;
  $("sess-body").innerHTML = s.sessions.map((x, i) => [x, i]).reverse().map(([x, i]) => {
    const err = errOf(x);
    const st = x.logged === true ? "logged" : x.logged === "running" ? "logging …" : err ? "error" : x.state;
    const cls = x.logged === true ? "sess-ok" : (STATE_CLS[x.state] || (x.state.startsWith("error") || x.state === "no reply" ? "sess-bad" : ""));
    return `<tr data-i="${i}"${selSession === x.started ? ' class="sel"' : ""}><td class="msg">${esc(x.call)}</td>` +
      `<td>${new Date(x.started * 1000).toISOString().slice(11, 19)}</td><td>${fmtDur(x.duration_s)}</td>` +
      `<td class="n">${x.df ?? ""}</td><td>${esc(x.band || "")}</td><td class="n">${x.tries}</td>` +
      `<td class="${cls}"${err ? ` title="${esc(err)}"` : x.state === "lost" ? ` title="${esc(`Another station was quicker${x.lost_to ? ` (${x.lost_to})` : ""} - Hunt calls it again on a later CQ`)}"` : ""}>${esc(st)}</td><td class="dx">${esc(x.dxcc || "")}</td></tr>`;
  }).join("") +
  // CQ callers waiting for their turn (answered after the running QSO, front first);
  // a click puts one at the front
  (s.queue || []).map((q, k) => {
    const wait = Math.max(0, Math.round(Date.now() / 1000 - q.first));
    return `<tr class="sess-wait" data-q="${esc(q.call)}" title="${esc(q.msg || "")} · ${q.snr ?? ""} dB · heard ${q.age_s} s ago — click: answer next">` +
      `<td class="msg">${esc(q.call)}</td><td>${new Date(q.first * 1000).toISOString().slice(11, 19)}</td><td>${fmtDur(wait)}</td>` +
      `<td class="n">${q.df ?? ""}</td><td></td><td class="n"></td>` +
      `<td class="sess-run">${k === 0 ? "next" : `waiting ${k + 1}`}</td><td class="dx">${esc(q.dxcc || "")}</td></tr>`;
  }).join("");
  followSess();
  for (const tr of $("sess-body").querySelectorAll("tr.sess-wait")) tr.onclick = async () => {
    try { renderSeq(await api("/api/seq/queue/front", { call: tr.dataset.q })); toast(`${tr.dataset.q} is next`); } catch { /* toast */ }
  };
  for (const tr of $("sess-body").querySelectorAll("tr[data-i]")) tr.onclick = () => {
    const x = s.sessions[+tr.dataset.i], e = errOf(x);
    selSession = x.started; renderSeq(seqState);
    if (e) toast(`${x.call}: ${e}`, true);
  };
  // a new session started by the sequencer itself (Auto Hunt, Auto Answer, a caller
  // to our CQ): select it, so Sessions and Session Messages follow the running QSO
  if (s.session && s.session.started !== lastSessStarted) {
    const first = lastSessStarted === undefined;          // page load: keep what is there
    lastSessStarted = s.session.started;
    const i = s.sessions.findIndex((x) => x.started === s.session.started);
    if (!first && i >= 0 && s.session.state === "running") {
      selSession = s.session.started;
      for (const tr of $("sess-body").children) tr.classList.toggle("sel", +tr.dataset.i === i);
      $("sess-body").querySelector(`tr[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" });
    }
  }
  // a double-clicked station: select the session the sequencer now runs for it,
  // scroll it into view. Wait for that one: the first update after the click
  // only shows the old sequence halted (older, aborted sessions of the same
  // call must not be taken).
  if (jumpToCall && s.session && (s.session.call || "").toUpperCase() === jumpToCall) {
    const i = s.sessions.findIndex((x) => x.started === s.session.started);
    if (i >= 0) {
      jumpToCall = null;
      selSession = s.sessions[i].started;
      for (const tr of $("sess-body").children) tr.classList.toggle("sel", +tr.dataset.i === i);
      $("sess-body").querySelector(`tr[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" });
    }
  }
  const marked = s.sessions.find((x) => x.started === selSession) || null;
  $("sess-qrz").disabled = $("sess-map").disabled = !marked;
  $("sess-qrz").onclick = () => marked && openQrz(marked.call);
  $("sess-map").onclick = () => marked && openMap(marked);
  const cur = s.sessions.find((x) => x.started === selSession) || s.session || s.sessions[0];
  $("sessmsg-call").textContent = cur ? cur.call : "";
  // TX lines appear when the message is decided: "pending" until PTT, "skipped"
  // if it never went out (too late for the period, halted)
  const txCls = (m) => `tx-row${m.pending ? " tx-pending" : m.skipped ? " tx-skipped" : ""}`;
  const txTip = (m) => m.pending ? ' title="Next message: goes out at the start of the period"'
    : m.skipped ? ' title="Not sent (too late for this period, or halted)"' : "";
  $("sessmsg-body").innerHTML = (cur?.msgs || []).map((m) => `<tr class="${m.dir === "tx" ? txCls(m) : m.other ? "sess-other" : ""}"${m.other ? ' title="From the station, not to you"' : m.dir === "tx" ? txTip(m) : ""}><td>${esc((m.utc || "").slice(0, 8))}</td>` +
    `<td class="${m.dir === "tx" ? "arrow-tx" : "arrow-rx"}">${m.dir === "tx" ? (m.pending ? "TX ▷" : m.skipped ? "TX ✕" : "TX ▶") : "◀ RX"}</td><td class="n">${m.snr ?? ""}</td>` +
    `<td class="n">${m.dt != null ? m.dt.toFixed(1) : ""}</td><td class="n">${Math.round(m.df ?? 0)}</td><td class="msg">${esc(m.msg)}</td></tr>`).join("");
  followSessMsg();
  // finished QSOs: every row of that station turns red now — Received and
  // My Messages, also the green ones to/from me (new rows follow doneCalls)
  let recolour = false;
  for (const x of s.sessions) {
    if (x.state !== "done" || markedWorked.has(x.started)) continue;
    markedWorked.add(x.started);
    doneCalls.add(x.call);
    recolour = true;
    for (const d of decodes) {
      if ((d.from || "").toUpperCase() === x.call)
        d.worked = { ...(d.worked || {}), call: true, call_band: true, stale: false, stale_call: false };
    }
    for (const tr of $("my-body").querySelectorAll(`tr[data-call="${CSS.escape(x.call)}"]`)) {
      tr.classList.remove("me"); tr.classList.add("qso-done");
    }
  }
  if (recolour) renderRx();
  // finished but not auto-logged: offer it in the log form (once)
  for (const x of s.sessions) {
    if (x.logged === false && x.state === "done" && !prompted.has(x.started)) {
      prompted.add(x.started);
      $("q-call").value = x.call; $("q-grid").value = x.grid || ""; logReady();
      $("q-sent").value = x.report_sent || x.my_report || ""; $("q-rcvd").value = x.their_report || "";
      toast(`QSO with ${x.call} complete — details are in the log form, press LOG QSO.`);
    }
    if (x.logged === true && !prompted.has("log" + x.started)) {
      prompted.add("log" + x.started);
      toast(`QSO with ${x.call} logged automatically.`);
      loadRecent(); loadLogStatus();
    }
  }
}

// TUNE / Halt / AF / TX level
let txState = { active: null };
// Halt TRX (DIGI title bar): fixed place, dimmed — active only for FT8/FT4
// (an FT transmission or a running sequence)
function showHalt() {
  $("halt").disabled = !(txState?.active === "ft" || seqState?.kind || seqState?.hunt);   // Hunt too: Halt stops it
}
function renderTx(s) {
  txState = s;
  showHalt();
  const on = s.active === "tune";
  $("tune").classList.toggle("on", on);
  $("tune").textContent = on ? `TUNE ${Math.ceil(s.remaining_s ?? 0)}s` : "TUNE";
  if (s.level != null && Date.now() - (touched.get("tx-level") || 0) > 1500) {
    for (const id of ["tx-level", "dg-tx-level"]) {      // Settings ▸ Audio and the DIGI strip
      $(id).value = s.level;
      $(id + "-val").textContent = s.level + "%";
    }
  }
}
async function pollTx() { try { renderTx(await api("/api/tx")); } catch { /* shown by toast */ } }
let txTimer = null;
function watchTx() {
  clearInterval(txTimer);
  txTimer = setInterval(async () => { await pollTx(); if (!txState.active) clearInterval(txTimer); }, 500);
}
$("tune").onclick = async () => {
  const on = txState.active !== "tune";
  try { renderTx(await api("/api/tx/tune", { on, hz: boxes.tx })); if (on) watchTx(); } catch { /* toast */ }
};
$("halt").onclick = async () => {
  const hunting = !!seqState?.hunt;
  try {
    renderTx(await api("/api/tx/halt", {}));
    renderSeq(await api("/api/seq"));                 // Hunt off shows at once
    if (hunting) toast("Halted — Auto Hunt switched off");
  } catch { /* toast */ }
};
$("af").classList.toggle("on", store.get("af", true));
// AF (adopt frequency): clicking a station moves the TX window to it, and Auto
// Answer / Auto Hunt (in the backend) answer on the partner's frequency
const afOn = () => $("af").classList.contains("on");
$("af").onclick = () => {
  const on = !afOn();
  $("af").classList.toggle("on", on);
  store.set("af", on);
  if (seqState?.auto_answer) api("/api/seq/auto", { on: true, adopt: on }).then(renderSeq).catch(() => {});
  if (seqState?.hunt) api("/api/seq/hunt", { on: true, adopt: on }).then(renderSeq).catch(() => {});
};
(function txLevel() {
  // two sliders, one value: FT8 TX DRIVE in Settings ▸ Audio and the DIGI strip
  const ids = ["tx-level", "dg-tx-level"]; let timer;
  for (const id of ids) {
    const el = $(id);
    el.addEventListener("input", () => {
      touched.set("tx-level", Date.now());
      for (const o of ids) { $(o).value = el.value; $(o + "-val").textContent = el.value + "%"; }
      clearTimeout(timer);
      timer = setTimeout(() => api("/api/tx/level", { percent: +el.value }).catch(() => {}), 200);
    });
  }
})();

seg($("digi-mode"), [["AUTO", "AUTO"], ["FT8", "FT8"], ["FT4", "FT4"]],
  (mode) => api("/api/digi/config", { mode }).then(pollDigi));
// Decode depth: fixed 1/2/3 or AUTO; the AUTO button shows the depth it chose.
seg($("digi-depth"), [["1", "D1"], ["2", "D2"], ["3", "D3"], ["AUTO", "AUTO"]],
  (v) => api("/api/digi/config", { depth: v === "AUTO" ? "AUTO" : +v }).then(pollDigi));
function showAutoDepth(d) {
  const b = $("digi-depth").querySelector('[data-v="AUTO"]');
  if (b) b.textContent = "AUTO d" + d;
}
$("digi-on").onclick = () =>
  api("/api/digi/config", { enabled: !$("digi-on").classList.contains("on") }).then(pollDigi);
async function pollDigi() {
  try { applyDigiStatus(await api("/api/digi")); } catch { /* link lamps show it */ }
}

// ---------------------------------------------------------------- clock, cycle bar
function tick() {
  if (uiCovered) { setTimeout(() => requestAnimationFrame(tick), 250); return; }   // behind Settings: 4/s, no drawing
  const now = Date.now() / 1000;
  $("clock").textContent = new Date().toISOString().slice(11, 19) + " UTC";
  const p = PERIOD[digiMode] || 15;
  const n = Math.floor(now / p);
  $("cycle-bar").style.width = ((now - n * p) / p * 100).toFixed(1) + "%";
  const even = n % 2 === 0;
  $("parity").textContent = even ? "EVEN" : "ODD";
  $("parity").classList.toggle("odd", !even);
  // RX / TX and the time into the period, e.g. "RX 7.3 / 15 s"
  const into = now - n * p, txt = `${radio.tx ? "TX" : "RX"} ${into.toFixed(1)} / ${p} s`;
  if ($("cycle-txt").textContent !== txt)            // RX green, TX red
    $("cycle-txt").innerHTML = `<b class="${radio.tx ? "lbl-tx" : "lbl-rx"}">${radio.tx ? "TX" : "RX"}</b>${txt.slice(2)}`;
  requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- waterfall
const F0 = 100, F1 = 3000;
const wfCanvas = $("wf"), wfCtx = wfCanvas.getContext("2d");
let wfFloor = null, lastFramePeriod = null, hzPerBin = 48000 / 16384;
let decodeWasOn = null;                                  // last DECODE state seen (null: none yet)
function clearWf() {
  wfCtx.fillStyle = lut ? `rgb(${lut[0]},${lut[1]},${lut[2]})` : "#06043a";   // the palette's empty colour
  wfCtx.fillRect(0, 0, wfCanvas.width, wfCanvas.height);
  wfFloor = null; lastFramePeriod = null;
  if ($("wf-calls")) $("wf-calls").innerHTML = "";        // DECODE off: no callsigns either
  if (typeof wfBacklog !== "undefined") wfBacklog.length = 0;
}
const CMAPS = {
  Purple: [[0, 6, 4, 58], [0.35, 40, 10, 120], [0.6, 150, 40, 190], [0.8, 235, 90, 230], [1, 255, 235, 255]],
  Rainbow: [[0, 0, 0, 80], [0.25, 0, 90, 255], [0.45, 0, 220, 200], [0.62, 90, 240, 40], [0.8, 255, 210, 0], [1, 255, 40, 20]],
  Blue: [[0, 2, 8, 24], [0.4, 10, 60, 140], [0.7, 60, 170, 230], [1, 230, 250, 255]],
  // the globe's waterfall colours
  Hologram: [[0, 6, 18, 34], [0.35, 8, 60, 110], [0.6, 30, 170, 230], [0.82, 140, 235, 255], [1, 255, 255, 255]],
};
let lut = null, cmapNow = "";
function buildLut(name) {
  const stops = CMAPS[name] || CMAPS.Purple;
  cmapNow = CMAPS[name] ? name : "Purple";
  if (!wfCallsAll && $("wf-calls")) $("wf-calls").innerHTML = "";   // only with the switch on
  if ($("wf-wrap")) wfCallsLayout();
  lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let k = 0;
    while (k < stops.length - 2 && x > stops[k + 1][0]) k++;
    const [x0, ...a] = stops[k], [x1, ...b] = stops[k + 1];
    const t = (x - x0) / (x1 - x0 || 1);
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = a[c] + (b[c] - a[c]) * t;
  }
}
// The waterfall starts with the default palette (Settings ▸ FT8); the Palette choice
// under the waterfall changes it only for this page view.
// In the settings: the default palette as three colour samples; a click on a sample
// picks it, the chosen one is framed.
let cmapDefault = store.get("cmapDefault", store.get("cmap", "Rainbow"));
if (!CMAPS[cmapDefault]) cmapDefault = "Rainbow";
$("set-cmap-sw").innerHTML = Object.entries(CMAPS).map(([name, stops]) =>
  `<button type="button" class="cmap-opt" data-cmap="${name}" role="radio" title="${name}"><i class="cmap-chip" style="background:linear-gradient(90deg,${
    stops.map(([x, r, g, b]) => `rgb(${r},${g},${b}) ${x * 100}%`).join(",")})"></i>${name}</button>`).join("");
const showCmapDefault = () => $("set-cmap-sw").querySelectorAll(".cmap-opt").forEach((b) => {
  b.classList.toggle("on", b.dataset.cmap === cmapDefault);
  b.setAttribute("aria-checked", b.dataset.cmap === cmapDefault);
});
showCmapDefault();
$("set-cmap-sw").onclick = (e) => {
  const b = e.target.closest(".cmap-opt");
  if (!b || b.dataset.cmap === cmapDefault) return;
  cmapDefault = b.dataset.cmap;
  store.set("cmapDefault", cmapDefault);
  showCmapDefault();
  $("wf-cmap").value = cmapDefault;
  buildLut(cmapDefault);
};
$("wf-cmap").value = cmapDefault;
buildLut(cmapDefault);
$("wf-cmap").onchange = (e) => buildLut(e.target.value);
for (const id of ["wf-contrast", "wf-bright"]) {
  $(id).value = store.get(id, $(id).value);
  $(id + "-val").textContent = $(id).value;
  $(id).oninput = (e) => { store.set(id, +e.target.value); $(id + "-val").textContent = e.target.value; };
}
function sizeWf() {
  const b0 = Math.floor(F0 / hzPerBin), b1 = Math.ceil(F1 / hzPerBin);
  if (wfCanvas.width !== b1 - b0) {
    wfCanvas.width = b1 - b0;
    wfCanvas.height = 240;
    wfCtx.fillStyle = "#06043a";
    wfCtx.fillRect(0, 0, wfCanvas.width, 240);
  }
  return [b0, b1];
}
function onFrame(f) {
  if ($("digi").classList.contains("collapsed")) return;
  if (uiCovered) {                                      // behind Settings: keep the rows, draw on close
    wfBacklog.push(f);
    if (wfBacklog.length > 240) wfBacklog.shift();      // more than the canvas holds is never seen
    return;
  }
  hzPerBin = f.hz_per_bin;
  const [b0, b1] = sizeWf();
  const db = f.db.slice(b0, b1);
  const sorted = [...db].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length * 0.4)];
  wfFloor = wfFloor === null ? med : wfFloor * 0.95 + med * 0.05;
  const range = 70 - (+$("wf-contrast").value / 100) * 55;   // 70 … 15 dB span
  const off = (+$("wf-bright").value - 50) / 50 * 15;         // ±15 dB
  const w = wfCanvas.width;
  wfCtx.drawImage(wfCanvas, 0, 0, w, 239, 0, 1, w, 239);      // scroll down 1 px
  const row = wfCtx.createImageData(w, 1);
  const per = Math.floor(f.t / (PERIOD[digiMode] || 15));
  const boundary = lastFramePeriod !== null && per !== lastFramePeriod;
  lastFramePeriod = per;
  const vals = new Uint8Array(w);
  for (let i = 0; i < w; i++) {
    const v = boundary ? 0 : Math.max(0, Math.min(255, Math.round(((db[i] - wfFloor + 4 + off) / range) * 255)));
    vals[i] = v;
    row.data[i * 4] = lut[v * 3];
    row.data[i * 4 + 1] = lut[v * 3 + 1];
    row.data[i * 4 + 2] = lut[v * 3 + 2];
    row.data[i * 4 + 3] = 255;
  }
  wfCtx.putImageData(row, 0, 0);
  if (boundary) w3boundary = { odd: !!(per % 2), t: per * (PERIOD[digiMode] || 15) };   // the next 3D line: the divider of the period that begins
  else {
    const g = w3Glitch(vals);                    // "" receive, "tx" transmitting, "switch" / "spike"
    if (!g) w3noise = vals;                      // the noise reference: from receiving only
    // the switching moments and broadband spikes: the noise of the last normal
    // frame instead (no full-scale line); while transmitting: what the
    // receiver really measures (the TX noise level)
    push3d(g === "switch" || g === "spike" ? w3NoiseLine(vals.length)
      : g === "tx" ? w3TxOnly(vals, b0) : vals);             // TX / transient: an empty line, time goes on
  }
}

// ---- 3D waterfall (Settings ▸ FT8 ▸ Waterfall), after Yaesu's 3D display:
// the newest spectrum at the front edge over the full width, older lines
// further back - higher up and narrower towards a vanishing point - every
// value rising as a peak; drawn back to front, so nearer peaks cover the
// ones behind. Frequencies (markers, scale, clicks) are those of the front
// edge. The flat waterfall keeps running underneath: switching is instant.
const W3D_LINES = 128;                                        // lines in the depth (GPU); the CPU fallback draws 64
const w3 = { on: store.get("wf3d", false), depth: +store.get("wf3dDepth", 30), height: +store.get("wf3dHeight", 60),
             colors: store.get("wf3dColors", "yaesu") };
const wf3c = $("wf3d");
let w3rows = [], w3acc = null, w3n = 0, w3img = null, w3buf = null, w3pending = false, wf3ctx = null;
let w3lastLine = 0, w3raf = 0;
let w3boundary = false, w3marks = [];                        // period boundaries: their age in 3D lines
const YAESU_STOPS = [[0, 10, 14, 60], [0.25, 30, 50, 200], [0.5, 90, 70, 235], [0.72, 200, 50, 150], [0.88, 245, 40, 60], [1, 255, 150, 140]];
function lutFrom(stops) {
  const t = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let k = 0;
    while (k < stops.length - 2 && x > stops[k + 1][0]) k++;
    const [x0, ...a] = stops[k], [x1, ...b] = stops[k + 1], f = (x - x0) / (x1 - x0 || 1);
    for (let c = 0; c < 3; c++) t[i * 3 + c] = a[c] + (b[c] - a[c]) * f;
  }
  return t;
}
const lutYaesu = lutFrom(YAESU_STOPS);
// The T/R switching (0.8 s at each switch) and any frame strong over more
// than half the band are not drawn as they are - a transient, not a signal:
// one such frame made a whole 3D line red (each line is the maximum of
// several frames). While transmitting, the receiver's real level is shown.
let w3TxUntil = 0, w3TxPrev = false, w3noise = null;
// While transmitting: only the TX window (+-25 Hz) as measured, left and
// right of it the receive noise - the own signal one ridge, not spread
// over the band.
function w3TxOnly(vals, b0) {
  const out = w3NoiseLine(vals.length);
  const tx = seqTxHz ?? boxes.tx, bw = SIGNAL_BW[digiMode] || 50;
  const i0 = Math.max(0, Math.floor((tx - 25) / hzPerBin) - b0);
  const i1 = Math.min(vals.length, Math.ceil((tx + bw + 25) / hzPerBin) - b0);
  for (let i = i0; i < i1; i++) out[i] = vals[i];
  return out;
}
function w3NoiseLine(n) {
  const out = new Uint8Array(n);
  if (!w3noise || w3noise.length !== n) return out;
  const med = [...w3noise].sort((a, b) => a - b)[n >> 1];
  for (let i = 0; i < n; i++) out[i] = Math.min(w3noise[i], med);
  return out;
}
function w3Glitch(vals) {
  const now = performance.now();
  // the radio's TX state (CAT, it comes with every status update). Not
  // txState: for FT8 that is read only once at page load (then only for TUNE /
  // Halt) - loaded during a transmission it stayed "transmitting" for good.
  const txNow = !!radio.tx;
  if (txNow !== w3TxPrev) { w3TxPrev = txNow; w3TxUntil = now + 800; }   // a switch, either way
  if (now < w3TxUntil) return "switch";
  let n = 0;
  for (let i = 0; i < vals.length; i++) if (vals[i] > 170) n++;
  if (n > vals.length / 2) return "spike";
  return txNow ? "tx" : "";
}
function w3per() { return Math.max(1, Math.round(w3.depth * 10 / W3D_LINES)); }   // frames (10/s) per line
function push3d(vals) {
  // one 3D line = the maximum over several frames: the depth setting
  if (!w3acc || w3acc.length !== vals.length) { w3acc = new Uint8Array(vals.length); w3n = 0; w3rows = []; }
  for (let i = 0; i < vals.length; i++) if (vals[i] > w3acc[i]) w3acc[i] = vals[i];
  if (++w3n < w3per()) return;
  w3rows.unshift(w3acc);
  if (w3rows.length > W3D_LINES) w3rows.length = W3D_LINES;
  w3marks = w3marks.map((m) => ({ ...m, a: m.a + 1 })).filter((m) => m.a < W3D_LINES - 1);
  if (w3boundary) { w3marks.push({ a: 0, odd: w3boundary.odd, t: w3boundary.t }); w3boundary = false; }
  if (gl3) gl3Line(w3acc);
  w3acc = new Uint8Array(vals.length); w3n = 0;
  w3lastLine = performance.now();
  if (w3.on && !gl3 && !w3pending) { w3pending = true; requestAnimationFrame(() => { w3pending = false; draw3dCpu(); }); }
}

// -- WebGL: the history as a surface (columns x lines), heights uploaded per
// new line; the depth glides by the fraction of the next line (smooth), drawn
// at the screen's own resolution (sharp). Nearer parts cover farther ones by
// the depth test - the same perspective as the CPU drawing below.
const GL_COLS = 1024;                                         // at least one per bin (~990): narrow peaks stay sharp
let gl3 = null;
function gl3Init() {
  let gl = wf3c.getContext("webgl2", { antialias: true, alpha: false });
  let idx32 = true;
  if (!gl) {
    gl = wf3c.getContext("webgl", { antialias: true, alpha: false });
    idx32 = !!(gl && gl.getExtension("OES_element_index_uint"));
  }
  if (!gl || !idx32) return null;
  const vs = `attribute vec2 a_uv; attribute float a_h;
    uniform float u_frac, u_n, u_height;
    varying float v_val, v_depth;
    void main() {
      float z = (a_uv.y + u_frac) / (u_n - 1.0);              // 0 front .. 1 back
      float sc = 1.0 - 0.4 * z;
      float base = -0.985 + 1.305 * z;                         // front edge at the foot, back edge 34 % from the top
      float hs = min(u_height * 1.24 * (1.0 - 0.45 * z), 0.995 - base);
      gl_Position = vec4((a_uv.x * 2.0 - 1.0) * sc, base + a_h * hs, z * 2.0 - 1.0, 1.0);
      v_val = a_h; v_depth = z;
    }`;
  const fs = `precision mediump float;
    uniform sampler2D u_lut; varying float v_val, v_depth;
    void main() {
      if (v_depth > 1.0) discard;
      vec3 c = texture2D(u_lut, vec2(v_val, 0.5)).rgb * (1.0 - 0.55 * v_depth);
      gl_FragColor = vec4(c, 1.0);
    }`;
  const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o);
    if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const prog = gl.createProgram();
  try {
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (e) { console.warn("3D waterfall: WebGL shader", e); return null; }
  gl.useProgram(prog);
  const C = GL_COLS, N = W3D_LINES;
  const uv = new Float32Array(C * N * 2);
  for (let j = 0; j < N; j++) for (let c = 0; c < C; c++) { uv[(j * C + c) * 2] = c / (C - 1); uv[(j * C + c) * 2 + 1] = j; }
  const idx = new Uint32Array((N - 1) * (C - 1) * 6);
  let k = 0;
  for (let j = 0; j < N - 1; j++) for (let c = 0; c < C - 1; c++) {
    const a = j * C + c, b = a + 1, d = a + C, e = d + 1;
    idx[k++] = a; idx[k++] = d; idx[k++] = b; idx[k++] = b; idx[k++] = d; idx[k++] = e;
  }
  const buf = (data, target = gl.ARRAY_BUFFER, usage = gl.STATIC_DRAW) => {
    const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, usage); return b; };
  const uvBuf = buf(uv), hData = new Float32Array(C * N), hBuf = buf(hData, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
  buf(idx, gl.ELEMENT_ARRAY_BUFFER);
  const aUv = gl.getAttribLocation(prog, "a_uv"), aH = gl.getAttribLocation(prog, "a_h");
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf); gl.enableVertexAttribArray(aUv); gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, hBuf); gl.enableVertexAttribArray(aH); gl.vertexAttribPointer(aH, 1, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
  const grid = gl3Grid(gl, sh);
  gl.useProgram(prog);
  return { gl, prog, hData, hBuf, uvBuf, aUv, aH, grid, nIdx: idx.length, tex, lutFor: null,
           u: { frac: gl.getUniformLocation(prog, "u_frac"), n: gl.getUniformLocation(prog, "u_n"),
                height: gl.getUniformLocation(prog, "u_height"), lut: gl.getUniformLocation(prog, "u_lut") } };
}
// The room: thin lines behind and under the waterfall - the floor (every
// 250 Hz into the depth, cross lines dividing the time), the back wall
// (verticals at the same frequencies, three heights) and the side edges.
// Same perspective as the surface; drawn first and a hair farther back, so
// the waterfall covers them.
function gl3Grid(gl, sh) {
  const vs = `attribute vec3 a_p;                 // u (frequency 0..1), z (0 front .. 1 back), w (0 floor .. 1 top)
    uniform float u_dz;                                         // depth offset: + behind the surface, - in front
    void main() {
      float z = a_p.y, sc = 1.0 - 0.4 * z, base = -0.985 + 1.305 * z;
      gl_Position = vec4((a_p.x * 2.0 - 1.0) * sc, base + a_p.z * (0.995 - base), z * 2.0 - 1.0 + u_dz, 1.0);
    }`;
  const fs = `precision mediump float; uniform vec4 u_col; void main() { gl_FragColor = u_col; }`;
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  const p = [];
  const seg = (u0, z0, w0, u1, z1, w1) => p.push(u0, z0, w0, u1, z1, w1);
  for (let f = Math.ceil(F0 / 250) * 250; f <= F1; f += 250) {
    const u = (f - F0) / (F1 - F0);
    seg(u, 0, 0, u, 1, 0);                                  // floor: into the depth
    seg(u, 1, 0, u, 1, 1);                                  // back wall: up
  }
  for (let k = 0; k <= 6; k++) seg(0, k / 6, 0, 1, k / 6, 0);          // floor: time steps
  for (let k = 1; k <= 3; k++) seg(0, 1, k / 3, 1, 1, k / 3);          // back wall: heights
  for (const u of [0, 1]) {
    seg(u, 0, 0, u, 1, 0);                                  // the side edges of the floor
    seg(u, 1, 0, u, 1, 1);                                  // the back corners up
    seg(u, 0, 0, u, 1, 1);                                  // the side walls' diagonal edge
  }
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(p), gl.STATIC_DRAW);
  // the same lines shifted a little (u and floor height): the soft second pass
  const p2 = p.map((v, i) => (i % 3 === 0 ? v + 0.0004 : i % 3 === 2 ? v + 0.002 : v));
  const buf2 = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf2);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(p2), gl.STATIC_DRAW);
  // the even/odd divider: a line along the terrain of the 3D line where a
  // period began, moving into the depth with it
  // a narrow band (about 3 px) with soft edges, not a 1-px line: moving by
  // fractions of a pixel, a thin line jumps between pixel rows and flickers
  // (most where it runs flat, at the sides)
  const mvs = `attribute vec3 a_uhs; uniform float u_z, u_height, u_px; varying float v_s;
    void main() {
      float z = u_z, sc = 1.0 - 0.4 * z, base = -0.985 + 1.305 * z;
      float hs = min(u_height * 1.24 * (1.0 - 0.45 * z), 0.995 - base);
      gl_Position = vec4((a_uhs.x * 2.0 - 1.0) * sc, base + a_uhs.y * hs + 0.004 + a_uhs.z * 1.5 * u_px,
                         z * 2.0 - 1.0 - 0.004, 1.0);
      v_s = a_uhs.z;
    }`;
  // dashed: along the screen's x (the line only moves up and down, so the dashes
  // stand still), u_dash = the period in device pixels, two thirds drawn, soft ends
  const mfs = `precision mediump float; uniform vec4 u_col; uniform float u_dash; varying float v_s;
    void main() {
      float p = mod(gl_FragCoord.x, u_dash) / u_dash;
      float d = smoothstep(0.0, 0.08, p) * (1.0 - smoothstep(0.6, 0.68, p));
      gl_FragColor = vec4(u_col.rgb, u_col.a * clamp(1.0 - abs(v_s), 0.0, 1.0) * 1.6 * d);
    }`;
  const mprog = gl.createProgram();
  gl.attachShader(mprog, sh(gl.VERTEX_SHADER, mvs)); gl.attachShader(mprog, sh(gl.FRAGMENT_SHADER, mfs));
  gl.linkProgram(mprog);
  const mbuf = gl.createBuffer();
  const bbuf = gl.createBuffer();                               // the TX / RX windows (per frame)
  return { prog, buf, buf2, bbuf, n: p.length / 3, aP: gl.getAttribLocation(prog, "a_p"), uCol: gl.getUniformLocation(prog, "u_col"),
           uDz: gl.getUniformLocation(prog, "u_dz"),
           mprog, mbuf, aUh: gl.getAttribLocation(mprog, "a_uhs"), mCol: gl.getUniformLocation(mprog, "u_col"),
           mZ: gl.getUniformLocation(mprog, "u_z"), mH: gl.getUniformLocation(mprog, "u_height"),
           mPx: gl.getUniformLocation(mprog, "u_px"), mDash: gl.getUniformLocation(mprog, "u_dash"), mData: new Float32Array(GL_COLS * 6) };
}
function gl3Line(row) {
  // shift the lines one back, the new one in front (max over the bins of each column)
  const C = GL_COLS, h = gl3.hData, nb = row.length;
  h.copyWithin(C, 0, C * (W3D_LINES - 1));
  for (let c = 0; c < C; c++) {
    let b0 = (c * nb / C) | 0, b1 = ((c + 1) * nb / C) | 0, v = 0;
    if (b1 <= b0) b1 = b0 + 1;
    for (let b = b0; b < b1 && b < nb; b++) if (row[b] > v) v = row[b];
    h[c] = v / 255;
  }
  const gl = gl3.gl;
  gl.bindBuffer(gl.ARRAY_BUFFER, gl3.hBuf);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, h);
}
function gl3Draw() {
  // the canvas itself (with the callsign strip on it is 56 px shorter than the wrap)
  const gl = gl3.gl, r = wf3c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
  if (wf3c.width !== W || wf3c.height !== H) { wf3c.width = W; wf3c.height = H; }
  const L = w3.colors === "palette" ? lut : lutYaesu;
  if (gl3.lutFor !== L || gl3.lutSum !== L[300] + L[600]) {         // the palette (or its colours) changed
    const px = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) { px[i * 4] = L[i * 3]; px[i * 4 + 1] = L[i * 3 + 1]; px[i * 4 + 2] = L[i * 3 + 2]; px[i * 4 + 3] = 255; }
    gl.bindTexture(gl.TEXTURE_2D, gl3.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl3.lutFor = L; gl3.lutSum = L[300] + L[600];
  }
  gl.viewport(0, 0, W, H);
  gl.clearColor(L[0] * 0.6 / 255, L[1] * 0.6 / 255, L[2] * 0.6 / 255, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  // the room first (thin, faint), then the waterfall over it
  const g = gl3.grid;
  gl.useProgram(g.prog);
  gl.disableVertexAttribArray(gl3.aUv); gl.disableVertexAttribArray(gl3.aH);
  gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
  gl.enableVertexAttribArray(g.aP); gl.vertexAttribPointer(g.aP, 3, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.uniform1f(g.uDz, 0.002);                               // the room: a hair behind the surface
  gl.uniform4f(g.uCol, 0.7, 0.82, 1.0, 0.75);             // the room: clearly visible, still behind the signals
  gl.drawArrays(gl.LINES, 0, g.n);
  // a second, softer pass half a pixel aside: the lines look about 2 px wide
  if (g.buf2) {
    gl.bindBuffer(gl.ARRAY_BUFFER, g.buf2);
    gl.vertexAttribPointer(g.aP, 3, gl.FLOAT, false, 0, 0);
    gl.uniform4f(g.uCol, 0.7, 0.82, 1.0, 0.35);
    gl.drawArrays(gl.LINES, 0, g.n);
    gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
  }
  gl.disable(gl.BLEND);
  gl.disableVertexAttribArray(g.aP);
  gl.useProgram(gl3.prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl3.uvBuf); gl.enableVertexAttribArray(gl3.aUv); gl.vertexAttribPointer(gl3.aUv, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl3.hBuf); gl.enableVertexAttribArray(gl3.aH); gl.vertexAttribPointer(gl3.aH, 1, gl.FLOAT, false, 0, 0);
  const frac = Math.min(1, (performance.now() - w3lastLine) / (w3per() * 100));
  gl.uniform1f(gl3.u.frac, frac);
  gl.uniform1f(gl3.u.n, W3D_LINES);
  gl.uniform1f(gl3.u.height, w3.height / 100);
  gl.uniform1i(gl3.u.lut, 0);
  gl.drawElements(gl.TRIANGLES, gl3.nIdx, gl.UNSIGNED_INT, 0);
  w3SecLabels();
  if (w3marks.length) {
    // the even/odd dividers: flat lines on the floor, drawn over the terrain
    // (no depth test) so the signals do not hide them; in the period's colour
    gl.disableVertexAttribArray(gl3.aUv); gl.disableVertexAttribArray(gl3.aH);
    gl.useProgram(g.mprog);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    gl.uniform1f(g.mH, w3.height / 100);
    gl.uniform1f(g.mPx, 2 / H);                                 // one pixel in clip space
    gl.uniform1f(g.mDash, 9 * (window.devicePixelRatio || 1));  // dashes of 6 px, gaps of 3 px (CSS px)
    gl.bindBuffer(gl.ARRAY_BUFFER, g.mbuf);
    gl.enableVertexAttribArray(g.aUh);
    const C = GL_COLS, h = gl3.hData, m = g.mData;
    for (const { a: age, odd } of w3marks) {
      // the period that begins here: even cyan, odd violet - as the EVEN / ODD chip
      if (odd) gl.uniform4f(g.mCol, 0.55, 0.47, 0.9, 0.95); else gl.uniform4f(g.mCol, 0.16, 0.65, 0.77, 0.95);
      for (let c = 0; c < C; c++) {                             // two vertices per column: the band's edges
        const u = c / (C - 1);                                  // flat: on the floor, not along the terrain
        m.set([u, 0, -1, u, 0, 1], c * 6);
      }
      gl.bufferData(gl.ARRAY_BUFFER, m, gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(g.aUh, 3, gl.FLOAT, false, 0, 0);
      gl.uniform1f(g.mZ, (age + frac) / (W3D_LINES - 1));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, C * 2);
    }
    gl.disableVertexAttribArray(g.aUh);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(gl3.prog);
  }
  gl3Boxes(g);
}
// The TX (red) and RX (green) windows in the room's perspective, instead of
// the flat page's upright rectangles: a translucent band on the floor from
// the front edge into the depth and up the back wall, with brighter edges -
// over the signals, as the rectangles were.
// A fixed time scale on the slanted outer edge of the floor (right): at each
// cross line of the grid how many seconds back it is - the even/odd lines
// move through it. Small HTML labels, placed by the same perspective.
function w3SecLabels() {
  // the canvas' own size and place in the wrap (the callsign strip takes 56 px below it)
  const box = $("w3-secs"), W = wf3c.clientWidth, H = wf3c.clientHeight, top0 = wf3c.offsetTop;
  const key = `${W}x${H}x${top0}x${w3.depth}`;
  if (box.dataset.key === key) return;                  // fixed: only when size or depth change
  box.dataset.key = key;
  let html = "";
  for (let k = 1; k <= 6; k++) {                       // no "0": the front edge is now
    const z = k / 6, sc = 1 - 0.4 * z, base = -0.985 + 1.305 * z;
    // outside, just right of the slanted edge; at the very front there is no room: inside the corner
    const x = Math.min((sc + 1) / 2 * W + 4, W - 34), y = top0 + (1 - base) / 2 * H;
    const sec = Math.round(w3.depth * k / 6);
    html += `<span style="left:${x}px;top:${y}px">${sec} s</span>`;
  }
  box.innerHTML = html;
}
function gl3Boxes(g) {
  const gl = gl3.gl, bw = SIGNAL_BW[digiMode] || 50;
  const at = { tx: seqTxHz ?? boxes.tx, rx: boxes.rx };
  gl.disableVertexAttribArray(gl3.aUv); gl.disableVertexAttribArray(gl3.aH);
  gl.useProgram(g.prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, g.bbuf);
  gl.enableVertexAttribArray(g.aP);
  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  for (const [which, col] of [["rx", [0.25, 0.95, 0.45]], ["tx", [1.0, 0.3, 0.25]]]) {
    if (which === "rx" && !rxBoxOn) continue;
    if (at[which] == null) continue;
    const u0 = (at[which] - F0) / (F1 - F0), u1 = u0 + bw / (F1 - F0);
    // an upright slab through the room: its side walls rise vertically at the
    // window's edges and run into the depth, so a signal in the window (the own
    // transmission's ridge) stands between them at every height - lying flat on
    // the floor, the box seemed beside a tall ridge (the projection)
    const fill = new Float32Array([
      u0, 0, 0, u1, 0, 0, u0, 1, 0, u1, 0, 0, u1, 1, 0, u0, 1, 0,       // floor
      u0, 0, 0, u0, 1, 0, u0, 0, 1, u0, 1, 0, u0, 1, 1, u0, 0, 1,       // left wall
      u1, 0, 0, u1, 1, 0, u1, 0, 1, u1, 1, 0, u1, 1, 1, u1, 0, 1,       // right wall
      u0, 0, 0, u1, 0, 0, u0, 0, 1, u1, 0, 0, u1, 0, 1, u0, 0, 1]);     // front face
    gl.bufferData(gl.ARRAY_BUFFER, fill, gl.DYNAMIC_DRAW);
    gl.vertexAttribPointer(g.aP, 3, gl.FLOAT, false, 0, 0);
    gl.uniform4f(g.uCol, col[0], col[1], col[2], 0.12);
    gl.drawArrays(gl.TRIANGLES, 0, 24);
    const edge = new Float32Array([
      u0, 0, 0, u0, 1, 0, u1, 0, 0, u1, 1, 0,                         // floor, into the depth
      u0, 0, 1, u0, 1, 1, u1, 0, 1, u1, 1, 1,                         // top, into the depth
      u0, 0, 0, u0, 0, 1, u1, 0, 0, u1, 0, 1,                         // the front verticals
      u0, 1, 0, u0, 1, 1, u1, 1, 0, u1, 1, 1]);                       // the back verticals
    gl.bufferData(gl.ARRAY_BUFFER, edge, gl.DYNAMIC_DRAW);
    gl.vertexAttribPointer(g.aP, 3, gl.FLOAT, false, 0, 0);
    gl.uniform4f(g.uCol, col[0], col[1], col[2], 1.0);
    gl.drawArrays(gl.LINES, 0, 16);
    // the edges a little wider: the same lines once more, a pixel to each side
    const du = 1 / (wf3c.width || 1000);
    for (const d of [-du, du]) {
      const e2 = edge.map((v, i) => (i % 3 === 0 ? v + d : v));
      gl.bufferData(gl.ARRAY_BUFFER, e2, gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(g.aP, 3, gl.FLOAT, false, 0, 0);
      gl.uniform4f(g.uCol, col[0], col[1], col[2], 0.55);
      gl.drawArrays(gl.LINES, 0, 16);
    }
  }
  gl.disableVertexAttribArray(g.aP);
  gl.disable(gl.BLEND);
  gl.enable(gl.DEPTH_TEST);
  gl.useProgram(gl3.prog);
}
function w3loop() {
  w3raf = 0;
  if (!w3.on || !gl3) return;
  if (!$("digi").classList.contains("collapsed") && !document.hidden) gl3Draw();
  w3raf = requestAnimationFrame(w3loop);
}
function draw3dCpu() {
  const wrap = $("wf-wrap"), W = wrap.clientWidth | 0, H = wrap.clientHeight | 0;
  if (!W || !H) return;
  if (wf3c.width !== W || wf3c.height !== H) { wf3c.width = W; wf3c.height = H; w3img = null; }
  if (!w3img) { w3img = wf3ctx.createImageData(W, H); w3buf = new Uint32Array(w3img.data.buffer); }
  const L = w3.colors === "palette" ? lut : lutYaesu;
  const bg = (255 << 24) | (L[2] * 0.6 << 16) | (L[1] * 0.6 << 8) | (L[0] * 0.6);   // ABGR (little endian)
  w3buf.fill(bg);
  const yFront = H - 2, yBack = H * 0.34, shrink = 0.6;       // room above the back edge for its peaks
  const hMax = H * 0.62 * w3.height / 100;
  for (let j = w3rows.length - 1; j >= 0; j--) {                 // back to front
    const row = w3rows[j], nb = row.length, t = j / (W3D_LINES - 1);
    const sc = 1 - (1 - shrink) * t, base = yFront - (yFront - yBack) * t;
    const hs = Math.min(hMax * (1 - 0.45 * t), base - 1), fade = 1 - 0.55 * t;   // never out at the top
    const x0 = Math.round(W / 2 * (1 - sc)), x1 = Math.round(W / 2 * (1 + sc)), span = x1 - x0;
    const yb = Math.round(base);
    for (let x = x0; x < x1; x++) {
      // the strongest bin under this pixel (the back lines are narrower than the bins)
      let b0 = ((x - x0) * nb / span) | 0, b1 = (((x + 1 - x0) * nb / span) | 0) || b0 + 1, v = 0;
      if (b1 <= b0) b1 = b0 + 1;
      for (let b = b0; b < b1 && b < nb; b++) if (row[b] > v) v = row[b];
      const top = Math.max(0, Math.round(base - v / 255 * hs)), hgt = yb - top || 1;
      for (let y = top; y <= yb; y++) {
        // the peak in its own colour, darker towards its foot and with depth
        const k = (y - top) / hgt, i = (v * (1 - 0.65 * k)) | 0, f = fade * (1 - 0.35 * k);
        w3buf[y * W + x] = (255 << 24) | ((L[i * 3 + 2] * f) << 16) | ((L[i * 3 + 1] * f) << 8) | (L[i * 3] * f);
      }
    }
  }
  wf3ctx.putImageData(w3img, 0, 0);
}
// The corners above the 3D view: on the left the legend (colours with their
// dB range, what the lines mean), on the right the band's figures of the
// last period. Only in 3D; clicks pass through to the waterfall.
function w3Info() {
  if (!w3.on) return;
  const L = w3.colors === "palette" ? lut : lutYaesu;
  const stops = [];
  for (let i = 0; i <= 255; i += 51) stops.push(`rgb(${L[i * 3]},${L[i * 3 + 1]},${L[i * 3 + 2]})`);
  const range = Math.round(70 - (+$("wf-contrast").value / 100) * 55);
  const period = PERIOD[digiMode] || 15;
  // narrow: five short lines
  $("w3-legend").innerHTML =
    `<div class="w3-bar"><i style="background:linear-gradient(90deg,${stops.join(",")})"></i><span>+${range} dB</span></div>` +
    `<div><b class="w3-even">━</b> even <b class="w3-odd">━</b> odd</div>` +
    `<div class="w3-sub">period start, ${period} s</div>` +
    `<div><b class="w3-grd">━</b> 250 Hz · ${Math.round(w3.depth / 6)} s</div>` +
    `<div class="w3-sub">depth ${w3.depth} s</div>`;
  // the last period's decodes
  const last = decodes.length ? decodes[decodes.length - 1].period_utc : null;
  const cur = last ? decodes.filter((d) => d.period_utc === last) : [];
  const best = cur.reduce((m, d) => Math.max(m, d.snr), -99);
  const cqs = cur.filter((d) => d.kind === "CQ").length;
  // how busy the band is: the share of the latest line above the noise (+6 dB)
  const row = w3rows[0];
  let busy = null;
  if (row) {
    const off = (+$("wf-bright").value - 50) / 50 * 15, thr = (10 + off) / range * 255;
    let n = 0;
    for (let i = 0; i < row.length; i++) if (row[i] > thr) n++;
    busy = Math.round(n / row.length * 100);
  }
  // narrow: five lines, label · value in two fixed columns (the place stays)
  $("w3-stats").innerHTML =
    `<span>decodes</span><b>${cur.length}</b>` +
    `<span>best</span><b>${cur.length ? `${best > 0 ? "+" : ""}${best} dB` : "—"}</b>` +
    `<span>CQ</span><b>${cur.length ? cqs : "—"}</b>` +
    `<span>busy</span><b>${busy == null ? "—" : busy + " %"}</b>` +
    `<span>noise</span><b>${wfFloor == null ? "—" : Math.round(wfFloor) + " dB"}</b>`;
}
setInterval(w3Info, 1000);
function apply3d() {
  $("wf-wrap").classList.toggle("v3d", w3.on);
  if (!w3.on) $("wf-wrap").classList.remove("v3d-gl");
  if (!w3.on) { if (w3raf) cancelAnimationFrame(w3raf); w3raf = 0; return; }
  w3Info();
  if (gl3 === null && !wf3ctx) {
    try { gl3 = gl3Init(); } catch (e) { console.warn("3D waterfall: WebGL", e); gl3 = null; }
    if (!gl3) { gl3 = false; wf3ctx = wf3c.getContext("2d"); }     // no WebGL: the CPU drawing
    else for (const row of [...w3rows].reverse()) gl3Line(row);   // what was gathered so far
  }
  $("wf-wrap").classList.toggle("v3d-gl", !!gl3);              // the windows drawn in perspective (else the rectangles stay)
  if (gl3) { if (!w3raf) w3raf = requestAnimationFrame(w3loop); }
  else draw3dCpu();
}
$("set-wf3d").checked = w3.on;
$("set-wf3d-depth").value = String(w3.depth);
$("set-wf3d-height").value = w3.height;
$("set-wf3d-colors").value = w3.colors;
$("set-wf3d").onchange = (e) => { w3.on = e.target.checked; store.set("wf3d", w3.on); apply3d(); };
$("set-wf3d-depth").onchange = (e) => {
  w3.depth = +e.target.value; store.set("wf3dDepth", w3.depth); w3rows = []; w3acc = null;
  if (gl3) { gl3.hData.fill(0); gl3Line(new Uint8Array(1)); }      // the old lines had another time scale
  apply3d();
};
$("set-wf3d-height").oninput = (e) => { w3.height = +e.target.value; store.set("wf3dHeight", w3.height); apply3d(); };
$("set-wf3d-colors").onchange = (e) => { w3.colors = e.target.value; store.set("wf3dColors", w3.colors); apply3d(); };
window.addEventListener("resize", () => { if (w3.on && !gl3) draw3dCpu(); });
apply3d();
function buildAxis() {
  const ax = $("wf-axis");
  const w = ax.clientWidth || 1000;
  const step = w > 900 ? 100 : w > 500 ? 250 : 500;
  const margin = (F1 - F0) * 0.02;
  ax.innerHTML = "";
  for (let f = Math.ceil(F0 / step) * step; f <= F1; f += step) {
    if (f - F0 < margin || F1 - f < margin) continue;
    const s = document.createElement("span");
    s.style.left = ((f - F0) / (F1 - F0) * 100) + "%";
    s.textContent = f;
    ax.appendChild(s);
  }
}
// TX audio range the FT-950 really transmits (menu 064 TX BPF 100–2900 Hz;
// same limits as the backend's clamp_tx_hz)
const TX_MIN_HZ = 200, TX_MAX_HZ = 2700;
const boxes = { tx: Math.max(TX_MIN_HZ, Math.min(TX_MAX_HZ, store.get("txHz", 1500))), rx: store.get("rxHz", 1500) };
function setBox(which, hz) {
  const want = Math.round(Math.max(F0, Math.min(F1 - 100, hz)));
  boxes[which] = which === "tx" ? Math.max(TX_MIN_HZ, Math.min(TX_MAX_HZ, want)) : want;
  if (which === "tx" && boxes.tx !== want)
    toast(`TX kept at ${boxes.tx} Hz — the radio's TX filter ends at 2900 Hz (menu 064)`);
  store.set(which + "Hz", boxes[which]);
  placeBoxes();
  if (which === "tx" && seqState?.kind === "cq") {         // a CQ running: it moves with the box
    seqTxHz = boxes.tx; placeBoxes();                       // shown there at once, not only after the answer
    clearTimeout(setBox.c);
    setBox.c = setTimeout(() => api("/api/seq/cq/move", { tx_hz: boxes.tx }).then(renderSeq).catch(() => {}), 300);
  }
  if (which === "tx" && seqState?.auto_answer) {            // auto answer replies on the TX box
    clearTimeout(setBox.t);
    setBox.t = setTimeout(() => api("/api/seq/auto", { on: true, tx_hz: boxes.tx, adopt: afOn() }).catch(() => {}), 400);
  }
}
// While a QSO or a CQ runs, the TX box shows the frequency the sequencer really uses (AF:
// the partner's, set by Auto Hunt / Auto Answer in the backend); afterwards it goes
// back to the frequency you set. Your setting itself is not changed.
let seqTxHz = null;
// the callsigns of the last period at the foot of the waterfall, at their
// audio frequency (the middle of the signal) with a short line, on up to four
// rows without overlaps;
// coloured as in the globe: new DXCC, new on this band, worked - mine amber.
// Shown in every palette with Settings ▸ FT8 ▸ "Callsigns in the waterfall"; off: never
// a callsign in the strip: double-click calls it, as a double-click in Received
// Messages (globeAnswer: RX window, Adopt Frequency, log form, then the call);
// its clicks do not reach the waterfall, which would move the TX frequency
const wfCallDecodes = new Map();
// hover text: call, country and SNR, the message, how to call
const wfCallTip = (it) => {
  const d = it.d, snr = d.snr != null ? `${d.snr > 0 ? "+" : ""}${d.snr} dB` : "";
  return [[it.call, d.dxcc, snr].filter(Boolean).join(" · "), d.msg, "double-click: call"].filter(Boolean).join("\n");
};
$("wf-calls").addEventListener("click", (e) => { if (e.target.closest(".wc")) e.stopPropagation(); });
$("wf-calls").addEventListener("dblclick", (e) => {
  const el = e.target.closest(".wc");
  if (!el) return;
  e.stopPropagation();
  const d = wfCallDecodes.get(el.dataset.call);
  if (d) window.globeAnswer(d);
});
// callsigns active: the waterfall gets shorter and the callsigns their own strip below it
function wfCallsOn() { return wfCallsAll; }   // a declaration: used while loading
function wfCallsLayout() { $("wf-wrap").classList.toggle("calls-on", wfCallsOn()); }
function wfCalls(list) {
  const box = $("wf-calls");
  if (!box) return;
  if (!wfCallsAll) { box.innerHTML = ""; return; }   // switched off: none, in any palette
  const w = $("wf-wrap").clientWidth || 1;
  const bw = SIGNAL_BW[digiMode] || 50;
  const partner = (seqState?.session?.call || "").toUpperCase();
  const rows = [[], [], [], []];
  const items = (list || []).filter((d) => d.from && !d.from.startsWith("<") && d.df != null)
    .map((d) => {
      const call = d.from.toUpperCase(), wk = d.worked;
      const mine = isMine(d) || call === partner;
      const cls = mine ? "me" : !wk ? "" : !wk.dxcc ? "newdx" : !wk.call_band ? "newb" : "worked";
      return { call, d, x: (d.df + bw / 2 - F0) / (F1 - F0) * w, cls, prio: mine ? 0 : cls === "newdx" ? 1 : cls === "newb" ? 2 : 3, snr: d.snr };
    })
    .sort((a, b) => a.prio - b.prio || b.snr - a.snr);
  const out = [];
  wfCallDecodes.clear();
  for (const it of items) {
    const half = it.call.length * 3.1 + 3;                          // 10 px mono: ~6.2 px a character
    const row = rows.findIndex((r) => !r.some(([a, b]) => it.x - half < b && it.x + half > a));
    if (row < 0) continue;                                          // no room: left out
    rows[row].push([it.x - half, it.x + half]);
    const left = (it.x / w * 100).toFixed(2);
    // in their own strip under the waterfall: a short line up to the signal, the call below it
    out.push(`<span class="wt ${it.cls}" style="left:${left}%"></span>` +
             `<span class="wc ${it.cls}" data-call="${esc(it.call)}" title="${esc(wfCallTip(it))}" style="left:${left}%;top:${7 + row * 12}px">${esc(it.call)}</span>`);
    wfCallDecodes.set(it.call, it.d);
  }
  box.innerHTML = out.join("");
}
function placeBoxes() {
  const bw = SIGNAL_BW[digiMode] || 50;
  const at = { tx: seqTxHz ?? boxes.tx, rx: boxes.rx };
  for (const which of ["tx", "rx"]) {
    const el = $("box-" + which);
    el.style.display = which === "rx" && !rxBoxOn ? "none" : "block";
    el.style.left = ((at[which] - F0) / (F1 - F0) * 100) + "%";
    el.style.width = (bw / (F1 - F0) * 100) + "%";
  }
  $("f-tx").textContent = Math.round(at.tx);
}
const hzAt = (e) => {
  const r = $("wf-wrap").getBoundingClientRect();
  return F0 + (e.clientX - r.left) / r.width * (F1 - F0);
};
// a TX frequency picked by hand switches AF off, so the next click on a station
// (or Auto Answer / Auto Hunt) does not move it away again
// the click is the middle of the box (the signal's centre); the TX frequency
// itself stays its lowest tone, as in WSJT-X, so half the bandwidth lower
$("wf-wrap").addEventListener("click", (e) => {
  const at = hzAt(e) - (SIGNAL_BW[digiMode] || 50) / 2;
  if (e.shiftKey) { setBox("rx", at); return; }        // Shift+click: RX window only
  if (afOn()) { $("af").onclick(); toast("Adopt Frequency off: TX frequency set by hand"); }
  setBox("tx", at);
});
$("set-rx-box").checked = rxBoxOn;
$("set-rx-box").onchange = (e) => { rxBoxOn = e.target.checked; store.set("rxBox", rxBoxOn); placeBoxes(); };
$("set-wf-calls").checked = wfCallsAll;
$("set-wf-calls").onchange = (e) => {
  wfCallsAll = e.target.checked; store.set("wfCallsAll", wfCallsAll);
  if (!wfCallsAll) $("wf-calls").innerHTML = "";   // off: gone at once; on: from the next period
  wfCallsLayout();
};
wfCallsLayout();
$("wf-wrap").addEventListener("mousemove", (e) => {
  const tip = $("wf-tip"), r = $("wf-wrap").getBoundingClientRect();
  tip.hidden = false;
  tip.style.left = ((e.clientX - r.left) / r.width * 100) + "%";   // % — the console is zoomed (90 %)
  tip.textContent = Math.round(hzAt(e)) + " Hz";
});
$("wf-wrap").addEventListener("mouseleave", () => { $("wf-tip").hidden = true; });
window.addEventListener("resize", () => { buildAxis(); drawSysGraph(); });

// ---------------------------------------------------------------- settings dialog
const modal = $("settings");
let activeTab = "general";
let paneTimer = null;

function openSettings() {
  modal.classList.add("open");
  showTab(activeTab);
}
function closeSettings() {
  modal.classList.remove("open");
  applyColors(digiColors);              // unsaved colour preview is dropped
  revertAppearance();                   // and so are unsaved panel / accent changes
  clearInterval(paneTimer);
  paneTimer = null;
}
$("open-settings").onclick = openSettings;
$("set-close").onclick = closeSettings;
$("set-cancel").onclick = closeSettings;
for (const b of document.querySelectorAll("[data-close]")) b.onclick = closeSettings;
modal.addEventListener("click", (e) => { if (e.target === modal) closeSettings(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && modal.classList.contains("open")) closeSettings(); });
for (const t of document.querySelectorAll(".tab")) t.onclick = () => showTab(t.dataset.tab);

// -- Settings ▸ Antenna: radial measurement ----------------------------------
// The Pi steps a low-power carrier across each band (tuner bypassed) and reads
// the SWR; the dip is the resonance. Its distance to the wanted frequency times
// the antenna's mm per kHz is the length to change on that band's radial.
let ant = null;                                    // last /api/antenna answer
let antAdopted = false;                            // antenna/arrangement taken from the stored run once
const antPref = Object.assign({ model: "cp6ar", style: "spread", use: "ft8", targets: {}, bands: null },
  store.get("antenna", {}));
// Which bands a run transmits on is chosen anew every time: nothing is ticked
// when the page loads, and the choice is not stored.
antPref.bands = [];
const antSave = () => store.set("antenna", { ...antPref, bands: undefined });
const antModel = () => ant.catalog.models[antPref.model] || Object.values(ant.catalog.models)[0];
const antPlan = () => (ant.catalog.plans[afuPlan] ? afuPlan : "de");
// wanted frequency of a band in kHz: the chosen use, or the typed value
function antTarget(b) {
  const t = antPref.use === "custom" ? antPref.targets[b] : (ant.catalog.targets[antPref.use] || {})[b];
  return Number.isFinite(t) ? t : ant.catalog.targets.ft8[b];
}
const antKhz = (hz, d = 1) => (hz / 1000).toFixed(d);

async function loadAntenna() {
  try { ant = await api("/api/antenna"); } catch (e) { $("ant-note").textContent = e.message; return; }
  const cat = ant.catalog;
  // a stored measurement says which antenna and radial arrangement it was made
  // with: show that one (this browser may never have chosen anything)
  const had = ant.result || {};
  if (!antAdopted && cat.models[had.model] && Object.keys(had.bands || {}).length) {
    antPref.model = had.model;
    antPref.style = had.style;
  }
  antAdopted = true;
  if (!cat.models[antPref.model]) antPref.model = Object.keys(cat.models)[0];
  const m = antModel();
  if (!m.styles[antPref.style]) antPref.style = Object.keys(m.styles)[0];
  const fill = (el, items, val) => { el.innerHTML = items.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join(""); el.value = val; };
  fill($("ant-model"), Object.entries(cat.models).map(([k, v]) => [k, v.name]), antPref.model);
  fill($("ant-style"), Object.entries(m.styles), antPref.style);
  if (!$("ant-use").children.length) {
    seg($("ant-use"), [...Object.entries(cat.target_names), ["custom", "Custom"]], (v) => {
      if (v === "custom") for (const b of cat.band_order) if (!Number.isFinite(antPref.targets[b])) antPref.targets[b] = antTarget(b);
      antPref.use = v; antSave(); renderAntenna();
    });
  }
  renderAntenna();
  if (ant.running && !paneTimer) paneTimer = setInterval(pollAntenna, 500);
}

async function pollAntenna() {
  if (activeTab !== "antenna") return;
  try { ant = { ...(await api("/api/antenna")) }; } catch { return; }
  renderAntenna();
  if (!ant.running) { clearInterval(paneTimer); paneTimer = null; }
}

// what to do with the radial: text and class for one band
function antAdvice(b, r, spec) {
  if (!r) return ["—", ""];
  if (r.res_hz == null) return r.error ? [r.error, "bad"] : [ant.running ? "measuring …" : "—", ""];   // not analysed yet
  const t = antTarget(b) * 1000, fixed = spec.mm_per_khz == null;
  const mm = fixed ? 0 : (r.res_hz - t) / 1000 * spec.mm_per_khz;
  // The meter cannot tell SWR values below about 1.1 apart: a good antenna
  // shows a flat bottom, and a target inside it is as good as on the dip.
  if (!r.flat) {                                   // runs stored before "flat" existed
    const ok = r.points.filter((p) => p.ok && p.swr <= r.swr_min + 0.005);
    r.flat = ok.length ? [ok[0].hz, ok[ok.length - 1].hz] : null;
  }
  const flat = r.flat;
  const step = spec.fine_khz * 1000;
  if (flat && r.swr_min <= 1.5 && t >= flat[0] - step && t <= flat[1] + step) return ["fits — leave as it is", "ok"];
  if (ant.catalog.models[antPref.model].relative) {
    // no maker's rate: a share of the element's length (length goes with 1 / frequency)
    const pc = Math.abs(r.res_hz - t) / t * 100, how = r.res_hz < t ? "shorten" : "lengthen";
    return [`${how} ${r.edge ? "> " : ""}${pc.toFixed(pc < 1 ? 2 : 1)} %`, r.edge ? "bad" : "do"];
  }
  if (fixed) return ["fixed — nothing to adjust", ""];   // this band is set by the antenna's traps
  if (r.edge) {
    // the dip was not reached, so the amount is only a lower bound — and one
    // beyond half the radial's typical length is no trimming job any more
    const typ = (spec.typical || {})[antPref.style], much = typ && Math.abs(mm) > typ / 2;
    // the Resonance column already says "< 3500": only the amount here
    return [`${spec.part}: ${mm < 0 ? "shorten" : "lengthen"} > ${Math.abs(Math.round(mm))} mm` + (much ? " · check it" : ""), "bad"];
  }
  return [`${spec.part}: ${mm < 0 ? "shorten" : "lengthen"} ${Math.abs(mm) < 10 ? Math.abs(mm).toFixed(1) : Math.abs(Math.round(mm))} mm`, "do"];
}

function antChart(b, spec, r, prev, lo, hi) {
  const W = 300, H = 150, L = 26, R = 8, T = 8, B = 20;
  // the scale reaches up to the highest reading (3 at least, 5 at most: the meter's end)
  const all = [...(r ? r.points : []), ...(prev && prev.points ? prev.points : [])].filter((p) => p.ok);
  const top = Math.min(5, Math.max(3, Math.ceil(Math.max(0, ...all.map((p) => p.swr)))));
  const x = (hz) => L + (W - L - R) * (hz - lo) / (hi - lo);
  const y = (s) => T + (H - T - B) * (1 - (Math.min(top, Math.max(1, s)) - 1) / (top - 1));
  const path = (pts) => pts.filter((p) => p.ok).map((p, i) => `${i ? "L" : "M"}${x(p.hz).toFixed(1)} ${y(p.swr).toFixed(1)}`).join("");
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="SWR over frequency, ${esc(spec.label)}">`;
  for (const g of [1, 1.5, 2, 3, 4, 5].filter((v) => v <= top)) {
    s += `<line class="${g === 1.5 ? "lim" : "grid"}" x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}"/>`
      + `<text class="ax" x="${L - 4}" y="${y(g) + 3}" text-anchor="end">${g === 5 ? "≥5" : g}</text>`;
  }
  s += `<text class="ax" x="${L}" y="${H - 5}">${antKhz(lo, 0)}</text><text class="ax" x="${W - R}" y="${H - 5}" text-anchor="end">${antKhz(hi, 0)} kHz</text>`;
  const t = antTarget(b) * 1000;
  if (t >= lo && t <= hi) s += `<line class="tgt" x1="${x(t)}" x2="${x(t)}" y1="${T}" y2="${H - B}"><title>Target ${antKhz(t)} kHz</title></line>`;
  if (prev && prev.points) s += `<path class="prev" d="${path(prev.points)}"/>`;
  if (r && r.points.length) {
    if (r.res_hz != null && !r.edge) s += `<line class="res" x1="${x(r.res_hz)}" x2="${x(r.res_hz)}" y1="${T}" y2="${H - B}"><title>Resonance ${antKhz(r.res_hz)} kHz</title></line>`;
    s += `<path class="cur" d="${path(r.points)}"/>`;
    for (const p of r.points) {
      if (p.ok) s += `<circle class="pt" cx="${x(p.hz).toFixed(1)}" cy="${y(p.swr).toFixed(1)}" r="2.2"><title>${antKhz(p.hz)} kHz · SWR ${p.swr >= 4.95 ? "≥ 5" : p.swr.toFixed(2)} · ${p.po} W</title></circle>`;
    }
  } else s += `<text class="none" x="${(L + W - R) / 2}" y="${(T + H - B) / 2 + 4}" text-anchor="middle">not measured</text>`;
  return s + "</svg>";
}

function renderAntenna() {
  if (!ant) return;
  const cat = ant.catalog, m = antModel(), plan = cat.plans[antPlan()], res = ant.result || {};
  // a stored run of another antenna or arrangement is not this one's
  const mine = res.model === antPref.model && res.style === antPref.style;
  const bands = cat.band_order.filter((b) => m.bands[b]);
  segSet($("ant-use"), antPref.use);
  const run = ant.running;
  // nothing ticked: the button asks for a band instead of offering a run
  const none = !run && !bands.some((b) => antPref.bands.includes(b));
  $("ant-go").textContent = run ? "STOP" : none ? "SELECT BAND" : "MEASURE";
  $("ant-go").className = run ? "btn-danger" : none ? "btn-primary idle" : "btn-primary";
  for (const id of ["ant-model", "ant-style"]) $(id).disabled = run;
  $("ant-style").parentElement.hidden = Object.keys(m.styles).length < 2;   // one arrangement: nothing to choose
  const lbl = run && ant.band ? m.bands[ant.band].label : "";
  $("ant-state").textContent = run ? `${lbl} · ${ant.note || ""} ${ant.done}/${ant.total}`
    : ant.error ? ant.error : mine && res.at ? new Date(res.at * 1000).toLocaleString([], { dateStyle: "short", timeStyle: "short" }) : "";
  $("ant-state").title = run ? "" : ant.error ? ant.error : "Time of the last measurement";   // an error may be cut short: in full here
  $("ant-state").classList.toggle("bad", !run && !!ant.error);
  $("ant-note").textContent = `${m.note} The run transmits a ${cat.power_w} W carrier in short steps across each ticked band, with the radio's antenna tuner bypassed, and stays inside the band limits of the frequency plan (${(FREQ_PLANS[antPlan()] || FREQ_PLANS.de).name}).`;
  $("ant-charts").innerHTML = bands.map((b) => {
    const [lo, hi] = plan[b], r = mine ? res.bands[b] : null;
    const head = r && r.res_hz != null && !r.edge ? `${antKhz(r.res_hz)} kHz · SWR ${r.swr_min.toFixed(2)}` : "";
    return `<figure class="ant-chart${run && ant.band === b ? " live" : ""}"><figcaption><b>${esc(m.bands[b].label)}</b><span>${head}</span></figcaption>${antChart(b, m.bands[b], r, mine ? (res.previous || {})[b] : null, lo, hi)}</figure>`;
  }).join("");
  const custom = antPref.use === "custom";
  $("ant-body").innerHTML = bands.map((b) => {
    const spec = m.bands[b], r = mine ? res.bands[b] : null, [text, cls] = antAdvice(b, r, spec);
    const has = r && r.res_hz != null, off = has ? (r.res_hz - antTarget(b) * 1000) / 1000 : null;
    const bw = r && r.bw15 && r.bw15[0] && r.bw15[1] ? `${antKhz(r.bw15[1] - r.bw15[0], 0)} kHz` : r && r.bw15 ? "open" : "—";
    return `<tr data-b="${b}"><td><input type="checkbox" class="ant-on" ${antPref.bands.includes(b) ? "checked" : ""} ${run ? "disabled" : ""} title="Measure this band"></td>`
      + `<td>${esc(spec.label)}</td>`
      + `<td class="n"><input type="number" class="ant-tgt" step="0.5" value="${antTarget(b)}" ${custom && !run ? "" : "disabled"} title="${custom ? "Wanted resonant frequency in kHz" : "Choose Custom to type a frequency"}"></td>`
      + `<td class="n"${has && r.edge && cls === "ok" ? ' title="Lowest SWR over this whole range, up to the band edge: the meter cannot place the dip more exactly"' : ""}>${has ? (r.edge
        ? (cls === "ok" && r.flat ? `${antKhz(r.flat[0], 0)} – ${antKhz(r.flat[1], 0)}` : (r.edge === "low" ? "&lt; " : "&gt; ") + antKhz(r.edge === "low" ? r.lo : r.hi, 0))
        : antKhz(r.res_hz)) : "—"}</td>`
      + `<td class="n">${r && r.swr_min != null ? r.swr_min.toFixed(2) : "—"}</td><td class="n">${bw}</td>`
      + `<td class="n">${has && !r.edge ? (off > 0 ? "+" : "") + off.toFixed(1) : "—"}</td>`
      + `<td class="ant-adv ${cls}">${esc(text)}</td><td class="n">${spec.typical && spec.typical[antPref.style] ? spec.typical[antPref.style] + " mm" : "—"}</td></tr>`;
  }).join("");
}

$("ant-model").onchange = (e) => { antPref.model = e.target.value; antPref.bands = []; antSave(); loadAntenna(); };   // antAdopted stays set: the choice is the user's now
$("ant-style").onchange = (e) => { antPref.style = e.target.value; antSave(); renderAntenna(); };
$("ant-body").addEventListener("change", (e) => {
  const b = e.target.closest("tr").dataset.b;
  if (e.target.classList.contains("ant-on")) {
    antPref.bands = antPref.bands.filter((x) => x !== b);
    if (e.target.checked) antPref.bands.push(b);
  } else if (e.target.classList.contains("ant-tgt")) {
    const [lo, hi] = ant.catalog.plans[antPlan()][b], v = parseFloat(e.target.value);
    if (Number.isFinite(v) && v * 1000 > lo && v * 1000 < hi) antPref.targets[b] = v;
    else toast(`Target outside the band: ${antKhz(lo, 0)} – ${antKhz(hi, 0)} kHz`, "error");
  }
  antSave();
  renderAntenna();
});
$("ant-go").onclick = async () => {
  if (!ant) return;
  try {
    if (ant.running) { ant = { ...ant, ...(await api("/api/antenna/stop", {})) }; renderAntenna(); return; }
    const m = antModel(), bands = ant.catalog.band_order.filter((b) => antPref.bands.includes(b) && m.bands[b]);
    if (!bands.length) { toast("Select a band first: tick it in the table", true); return; }
    const ok = await ask(`The radio will transmit a ${ant.catalog.power_w} W carrier in short steps on ${bands.map((b) => m.bands[b].label).join(", ")}, with its antenna tuner bypassed. This takes about ${Math.max(1, Math.round(bands.length * 0.4))} to ${Math.max(1, Math.round(bands.length * 0.8))} minutes, each step keyed for about 0.4 s. Is the ${m.name} connected to the selected antenna socket, and nothing else that must not see a carrier?`,
      { title: "Start the radial measurement", yes: "Transmit and measure" });
    if (!ok) return;
    ant = { ...ant, ...(await api("/api/antenna/measure", { model: antPref.model, style: antPref.style, plan: antPlan(), bands })) };
    renderAntenna();
    clearInterval(paneTimer);
    paneTimer = setInterval(pollAntenna, 500);
  } catch (e) { toast(e.message, "error"); }
};

function showTab(name) {
  activeTab = name;
  for (const t of document.querySelectorAll(".tab")) t.classList.toggle("active", t.dataset.tab === name);
  for (const p of document.querySelectorAll(".tab-pane")) p.classList.toggle("active", p.dataset.pane === name);
  clearInterval(paneTimer);
  paneTimer = null;
  if (name === "general") loadGeneral();
  if (name === "ft8") loadFt8();
  if (name === "log") loadLogSettings();
  if (name === "qsl") loadQslSettings();
  if (name === "memories") loadMemEditor();
  if (name === "appearance") renderAppearance();
  if (name === "audio") { loadAudio(true); loadVoice(); loadMenus(); paneTimer = setInterval(() => loadAudio(false), 1000); }
  if (name === "antenna") loadAntenna();
  if (name === "hardware") {
    loadSystem();
    loadSysHistory();
    let n = 0;
    paneTimer = setInterval(() => { loadSystem(); if (++n % 12 === 0) loadSysHistory(); }, 5000);
  }
}

// -- general
async function loadGeneral() {
  const s = await api("/api/settings").catch(() => null);
  if (!s) return;
  $("app-ver").textContent = "v" + s.version;
  $("set-call").value = s.my_call || "";
  $("set-grid").value = s.my_grid || "";
  await loadPorts(s.serial_port, s.serial_baud, s.serial_bauds);
  $("set-hackrf").value = s.hackrf_url || "";
  $("set-shelly-host").value = s.shelly_host || "";
  $("set-shelly-ch").value = String(s.shelly_channel ?? 0);
  $("set-shelly-user").value = s.shelly_user || "";
  $("set-shelly-pass").value = "";
  $("set-autooff").value = s.auto_power_off ? "1" : "0";
  $("set-autooff-min").value = Math.round((s.auto_power_off_s || 300) / 60);
  $("set-shelly-pass").placeholder = s.shelly_password_set ? "stored — leave empty to keep" : "";
  $("cert-field").hidden = !s.ca_available;
  if (s.cert) {
    $("cert-meta").textContent = `${s.cert.subject} · issued by ${s.cert.issuer} · valid until ${s.cert.not_after}` +
      (s.cert.names?.length ? ` · ${s.cert.names.join(", ")}` : "");
  }
  applyCallsign(s.my_call);
}
async function loadPorts(port, baud, bauds) {
  let d = { ports: [] };
  try { d = await api("/api/serial/ports"); } catch { /* keep current */ }
  const sel = $("set-port");
  sel.innerHTML = "";
  const list = d.ports.some((p) => p.device === port) ? d.ports : [{ device: port, description: "(current, not found)" }, ...d.ports];
  for (const p of list) {
    const o = document.createElement("option");
    o.value = p.device;
    o.textContent = `${p.description || ""} — ${p.device.replace("/dev/serial/by-id/", "by-id/")}`;
    sel.appendChild(o);
  }
  sel.value = port;
  $("set-baud").innerHTML = (bauds || d.bauds || [4800, 9600, 19200, 38400])
    .map((b) => `<option value="${b}">${b} Bd${b === 38400 ? " (menu 026 = 3)" : ""}</option>`).join("");
  $("set-baud").value = String(baud);
}
function applyCallsign(call) { $("callsign").textContent = (call || "").toUpperCase().replace(/0/g, "Ø"); }   // display only: slashed zero (the title's font draws 0 like O)
$("set-save").onclick = async () => {
  const body = {
    my_call: $("set-call").value.trim(),
    my_grid: $("set-grid").value.trim(),
    serial_port: $("set-port").value || undefined,
    serial_baud: +$("set-baud").value || undefined,
    hackrf_url: $("set-hackrf").value.trim(),
    shelly_host: $("set-shelly-host").value.trim(),
    shelly_channel: +$("set-shelly-ch").value,
    shelly_user: $("set-shelly-user").value.trim(),
    shelly_password: $("set-shelly-pass").value,
    auto_power_off: $("set-autooff").value === "1",
    auto_power_off_s: Math.max(60, Math.min(7200, Math.round(+$("set-autooff-min").value || 5) * 60)),
  };
  try {
    const s = await api("/api/settings", body);
    applyCallsign(s.my_call);
    pollDigi();
    hrfPollStatus();
    refreshPower();
    toast("Saved.");
  } catch { /* toast shown */ }
};

// -- FT8: decoder, closing message, list colours
// Colours are CSS variables; a saved colour overrides both themes, "" = theme default.
const COLOR_DEFS = [
  { key: "cq", name: "CQ", v: "--row-cq", ink: "--row-cq-ink", sample: "CQ EA5KEP IM99" },
  { key: "cq_worked", name: "CQ — worked on this band", v: "--row-cq-worked", ink: "--row-cq-worked-ink", sample: "CQ R1CCX KP40" },
  { key: "cq_stale", name: "CQ — worked, due for renewal", v: "--row-cq-stale", ink: "--row-cq-stale-ink", sample: "CQ OH8STN KP25" },
  { key: "me", name: "To / from me", v: "--row-me", ink: "--row-me-ink", sample: "DJ0SH GM3RTG -04" },
  { key: "tx", name: "My transmissions (text)", v: "--row-tx", def: "--tx", text: true, sample: "GM3RTG DJ0SH RR73" },
  { key: "newdx", name: "NEW (DXCC never worked)", v: "--newdx", ink: "--newdx-ink", def: "--amber", sample: "NEW" },
];
let digiColors = {}, colorDraft = {};
const inkFor = (hex) => {                       // readable text on that background
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.25 ? "#08110c" : "#ffffff";
};
function applyColors(cols) {
  const st = document.documentElement.style;
  for (const d of COLOR_DEFS) {
    const c = cols?.[d.key];
    if (c) { st.setProperty(d.v, c); if (d.ink) st.setProperty(d.ink, inkFor(c)); }
    else { st.removeProperty(d.v); if (d.ink) st.removeProperty(d.ink); }
  }
}
function colorNow(d) {                          // the colour in effect, as #rrggbb
  const cs = getComputedStyle(document.documentElement);
  const raw = (cs.getPropertyValue(d.v).trim() || cs.getPropertyValue(d.def || d.v).trim());
  const cv = document.createElement("canvas").getContext("2d");
  cv.fillStyle = "#000"; cv.fillStyle = raw || "#000";
  return cv.fillStyle.startsWith("#") ? cv.fillStyle : "#000000";
}
function renderColorGrid() {
  const grid = $("color-grid");
  grid.innerHTML = "";
  for (const d of COLOR_DEFS) {
    const row = document.createElement("div");
    row.className = "color-row";
    const custom = colorDraft[d.key] ?? digiColors[d.key] ?? "";
    row.innerHTML = `<input type="color" value="${colorNow(d)}" aria-label="${esc(d.name)}">` +
      `<span class="cname">${esc(d.name)}${custom ? "" : ' <small class="dim">(theme)</small>'}</span>` +
      `<span class="cprev" style="${d.text ? `color:var(${d.v}, var(${d.def}))` : `background:var(${d.v}${d.def ? `, var(${d.def})` : ""}); color:var(${d.ink}, ${d.key === "newdx" ? "#1a1000" : "inherit"})`}">${esc(d.sample)}</span>` +
      `<button type="button" class="mini-btn" title="Back to the theme colour">Reset</button>`;
    row.querySelector("input").oninput = (e) => {
      colorDraft[d.key] = e.target.value;
      applyColors({ ...digiColors, ...colorDraft });
      row.querySelector(".cname small")?.remove();
    };
    row.querySelector("button").onclick = () => {
      colorDraft[d.key] = "";
      applyColors({ ...digiColors, ...colorDraft });
      renderColorGrid();
    };
    grid.appendChild(row);
  }
}
// MTft8 (WSJT-X 3.3) ignores the decode depth: the select is greyed out while it is chosen
let ft8Decoders = [];
function depthForDecoder() {
  const mt = ft8Decoders.find((d) => d.id === $("set-decoder").value)?.mt;
  $("set-depth").disabled = !!mt;
  $("set-depth").title = mt ? "MTft8 sets its own depth — this applies to FT4 and to the other decoders" : "";
}
$("set-decoder").onchange = depthForDecoder;
function renderHuntBlocked(list) {             // [{call, t, dxcc, snr, band, grid, tries, manual}], newest first
  $("hunt-blocked-n").textContent = list.length;
  const utc = (t) => new Date(t * 1000).toISOString().slice(5, 16).replace("T", " ");   // MM-DD HH:MM
  const v = (x) => (x == null || x === "" ? "—" : esc(String(x)));
  $("hunt-blocked-list").innerHTML =
    `<table class="hb-table"><thead><tr><th>Blocked (UTC)</th><th>Call</th><th>Country</th><th>Grid</th>` +
    `<th>Band</th><th class="n">SNR</th><th class="n">Tries</th><th></th></tr></thead><tbody>` +
    (list.length ? list.map((r) =>
      `<tr><td>${r.t ? utc(r.t) : "—"}</td><td class="hb-c">${esc(r.call)}</td>` +
      `<td>${r.manual ? '<span class="dim">added by hand</span>' : v(r.dxcc)}</td><td>${v(r.grid)}</td><td>${v(r.band)}</td>` +
      `<td class="n">${r.snr == null ? "—" : r.snr}</td><td class="n">${v(r.tries)}</td>` +
      `<td class="x"><button type="button" data-call="${esc(r.call)}" title="Take ${esc(r.call)} off the list: Hunt may call it again" aria-label="remove ${esc(r.call)}">×</button></td></tr>`).join("")
      : '<tr class="empty"><td colspan="8">No station on the list</td></tr>') +
    "</tbody></table>";
  $("hunt-unblock").disabled = !list.length;
  for (const b of $("hunt-blocked-list").querySelectorAll("button[data-call]"))
    b.onclick = () => huntBlockEdit(b.dataset.call, false);
}
// edit the list by hand: applied at once (as Clear list), the settings list reloads
async function huntBlockEdit(call, blocked) {
  try {
    renderSeq(await api("/api/seq/hunt/block", { call, blocked }));
    const s = await api("/api/settings");
    renderHuntBlocked(s.hunt_blocked || []);
    toast(blocked ? `${call} added — Hunt will not call it` : `${call} taken off — Hunt may call it again`);
  } catch { /* toast */ }
}
function huntAdd() {
  const c = $("hunt-add-call").value.trim().toUpperCase();
  if (!/^[A-Z0-9/]{3,12}$/.test(c)) { toast("Not a callsign", true); return; }
  $("hunt-add-call").value = "";
  huntBlockEdit(c, true);
}
$("hunt-add").onclick = huntAdd;
$("hunt-add-call").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); huntAdd(); } };
$("hunt-unblock").onclick = async () => {
  try {
    renderSeq(await api("/api/seq/hunt/clear", {}));
    renderHuntBlocked([]);
    toast("Hunt list cleared — these stations may be called again");
  } catch { /* toast */ }
};
async function loadFt8() {
  const s = await api("/api/settings").catch(() => null);
  if (!s) return;
  $("set-depth").value = String(s.digi_depth);
  $("set-decoder").innerHTML = (s.digi_decoders || []).map((d) =>
    `<option value="${esc(d.id)}"${d.available ? "" : " disabled"}>${esc(d.label)}${d.available ? "" : " — not installed"}</option>`).join("");
  $("set-decoder").value = s.digi_decoder || "jt9";
  ft8Decoders = s.digi_decoders || [];
  depthForDecoder();
  $("set-low").value = s.digi_low_hz;
  $("set-high").value = s.digi_high_hz;
  $("set-closing").value = s.ft_closing || "RR73";
  $("set-hunt-target").value = s.hunt_target || "band";
  $("set-hunt-snr").value = s.hunt_min_snr ?? -24;
  $("set-hunt-min").value = s.hunt_minutes ?? 180;
  $("set-hunt-cq").value = s.hunt_cq_after ?? 4;
  {                                               // the option nearest to the stored days
    const days = s.hunt_renew_days ?? 0, opts = [...$("set-hunt-renew").options].map((o) => +o.value);
    $("set-hunt-renew").value = opts.reduce((a, b) => (Math.abs(b - days) < Math.abs(a - days) ? b : a));
  }
  $("set-hunt-tries").value = s.hunt_tries ?? 3;
  $("set-hunt-both").checked = !!s.hunt_both;
  $("set-hunt-pause").checked = !!s.hunt_pause;
  $("set-psk").checked = !!s.psk_report;
  $("set-stats-psk").checked = s.stats_psk !== false;
  $("set-stats-qrz").checked = s.stats_qrz !== false;
  $("set-psk-ant").value = s.psk_antenna || "";
  $("psk-dest").textContent = s.psk_dest || "—";
  renderHuntBlocked(s.hunt_blocked || []);
  digiColors = s.digi_colors || {};
  colorDraft = {};
  applyColors(digiColors);
  renderColorGrid();
}
$("col-reset-all").onclick = () => {
  for (const d of COLOR_DEFS) colorDraft[d.key] = "";
  applyColors({});
  renderColorGrid();
};
$("ft8-save").onclick = async () => {
  const depth = $("set-depth").value;
  const cols = Object.fromEntries(COLOR_DEFS.map((d) => [d.key, colorDraft[d.key] ?? digiColors[d.key] ?? ""]));
  try {
    const s = await api("/api/settings", {
      digi_depth: depth === "AUTO" ? "AUTO" : +depth,
      digi_decoder: $("set-decoder").value || undefined,
      digi_low_hz: +$("set-low").value,
      digi_high_hz: +$("set-high").value,
      ft_closing: $("set-closing").value,
      hunt_target: $("set-hunt-target").value,
      hunt_min_snr: Math.round(+$("set-hunt-snr").value),
      hunt_minutes: Math.max(0, Math.min(1440, Math.round(+$("set-hunt-min").value) || 0)),   // 0 = never
      hunt_cq_after: Math.max(0, Math.min(40, Math.round(+$("set-hunt-cq").value) || 0)),     // 0 = never
      hunt_renew_days: +$("set-hunt-renew").value || 0,   // days; 0 = never
      hunt_tries: Math.max(1, Math.min(5, Math.round(+$("set-hunt-tries").value) || 3)),
      hunt_both: $("set-hunt-both").checked,
      hunt_pause: $("set-hunt-pause").checked,
      psk_report: $("set-psk").checked,
      stats_psk: $("set-stats-psk").checked,
      stats_qrz: $("set-stats-qrz").checked,
      psk_antenna: $("set-psk-ant").value.trim(),
      digi_colors: cols,
    });
    digiColors = s.digi_colors || {};
    colorDraft = {};
    applyColors(digiColors);
    renderColorGrid();
    pollDigi();
    toast("Saved.");
  } catch { /* toast shown */ }
};

// Styled stand-in for window.confirm (#ask). The browser's own dialog is the
// one piece of foreign chrome left in this console, and it turned up where it
// hurts most: in front of the switch that cuts the radio's mains. Resolves
// true only on the confirming button - Escape, CANCEL and a click on the dim
// behind the card all mean no, and CANCEL holds the focus so a stray Enter
// never switches anything off.
function ask(text, { title = "Please confirm", yes = "OK", danger = false } = {}) {
  const m = $("ask"), y = $("ask-yes"), n = $("ask-no");
  $("ask-title").textContent = title;
  $("ask-text").textContent = text;
  y.textContent = yes;
  y.className = danger ? "btn-danger" : "btn-primary";
  m.classList.add("open");
  n.focus();
  return new Promise((resolve) => {
    const onKey = (e) => { if (e.key === "Escape") done(false); };
    const done = (v) => {
      m.classList.remove("open");
      y.onclick = n.onclick = m.onclick = null;
      document.removeEventListener("keydown", onKey);
      resolve(v);
    };
    y.onclick = () => done(true);
    n.onclick = () => done(false);
    m.onclick = (e) => { if (e.target === m) done(false); };
    document.addEventListener("keydown", onKey);
  });
}

// HF band conditions under the waterfall (VOACAP for the own locator). The
// backend computes the whole day once and answers from a cache, so a short
// poll is cheap - and it catches the change of the UTC hour.
// The sun/moon switches the chips between "now" and the other half of the
// day: at night one click shows how the bands do in daylight (the mean over
// today's daylight hours here), a second click goes back to now. "Now" always
// follows the real time of day; only the preview is chosen by hand.
const PROP_LEVEL = { good: "good", fair: "fair", poor: "poor" };
let propData = null, propView = "now";            // "now" | "day" | "night"
const hh = (h) => String(h).padStart(2, "0");
async function loadProp() {
  try { propData = await api("/api/propagation"); } catch { return; }
  renderProp();
}
function renderProp() {
  const p = propData, box = $("prop");
  if (!p?.available) { box.hidden = true; return; }
  if (propView !== "now" && !p.halves?.[propView]) propView = "now";   // polar day/night
  const half = propView === "now" ? null : p.halves[propView];
  const showDay = half ? propView === "day" : p.day;
  const other = p.day ? "night" : "day";
  const dn = $("prop-dn");
  dn.className = "prop-dn " + (showDay ? "day" : "night");
  dn.setAttribute("aria-pressed", String(!!half));
  dn.disabled = !half && !p.halves?.[other];
  dn.title = half ? `Showing ${propView} (mean ${hh(half.from)}\u2013${hh(half.to)} UTC) \u2014 click: back to now`
    : `Now: ${p.day ? "day" : "night"} here \u2014 click: show the ${other}`;
  dn.setAttribute("aria-label", dn.title);
  box.classList.toggle("preview", !!half);
  const m = p.model;
  box.title = `VOACAP for ${p.grid} \u00b7 SSN ${Math.round(p.ssn)}${p.ssn_month ? ` (${p.ssn_month})` : ""}` +
    ` \u00b7 ${m.power_w} W ${m.mode}, ${m.antenna} antenna` +
    ` \u00b7 mean over ${m.paths} paths, ${m.ring_km[0]}\u2013${m.ring_km[m.ring_km.length - 1]} km`;
  (half ? half.groups : p.groups).forEach((g, i) => {
    const el = box.querySelector(`.prop-g[data-i="${i}"]`);
    if (!el) return;
    const single = !g.name.includes("-");           // 6 m stands alone
    el.textContent = single ? `${g.name}m` : g.name;
    el.className = "prop-g " + (PROP_LEVEL[g.level] || "");
    const bands = Object.entries(g.bands).map(([b, r]) => `${b} m ${Math.round(r * 100)} %`).join(" \u00b7 ");
    // VOACAP knows the F2 layer only - on 6 m that is the rare solar-maximum
    // opening, not the sporadic-E that brings the summer openings
    const es = single ? "\nF2 only: sporadic-E is not in the model" : "";
    el.title = (half
      ? `${g.name} m by ${propView} (${hh(half.from)}\u2013${hh(half.to)} UTC): ${g.level} \u2014 ${bands}`
      : `${g.name} m now (${hh(p.utc_hour)} UTC): ${g.level} \u2014 ${bands}\nnext: ` +
        p.next.map((n) => `${hh(n.utc_hour)}h ${n.levels[i]}`).join(", ")) + es;
  });
  box.hidden = false;
}
$("prop-dn").onclick = () => {
  if (!propData?.available) return;
  propView = propView === "now" ? (propData.day ? "night" : "day") : "now";
  renderProp();
};

// -- radio power (Shelly), title-bar switch and power-off plate as in TM-V71 Remote
let powerState = null;
function refreshPowerUi() {
  const btn = $("power-switch");
  const avail = !!powerState?.available, on = powerState?.on;
  btn.classList.toggle("unavailable", !avail);
  btn.classList.toggle("on", avail && on === true);
  btn.classList.toggle("off", avail && on === false);
  document.body.classList.toggle("radio-off", avail && on === false);
  btn.title = !powerState?.configured ? "Radio power: set up a Shelly in Settings ▸ General"
    : !avail ? `Shelly not reachable: ${powerState.error || "?"}`
    : on ? "Radio is ON — click to turn off" : "Radio is OFF — click to turn on";
  paintRadioPlate();
}

// The plate in front of the console says why nothing works, and there are
// three reasons, not one: the mains are off, the rig is still booting (the
// Shelly switched on seconds ago and an FT-950 answers nothing until its CAT
// port is up), or the mains are on and nothing ever answered. Only the middle
// one goes away by itself, so only that one carries a moving bar.
const BOOT_GRACE_MS = 30000;            // measured: mains to CAT is ~8-12 s
let mainsNoCatSince = 0, plateState = "", plateTimer = 0;
const PLATE_TXT = {
  off:  ["Radio is off", "switch on with the power button in the title bar"],
  boot: ["FT-950 booting \u2026",
         "waiting for the rig's CAT port \u2014 the memory keys fill in by themselves"],
  wait: ["No CAT answer",
         "mains is on, but nothing answers: check the SCU-17 cable and the rig's own power switch"],
};
function paintRadioPlate() {
  const hint = $("radio-hint");
  if (!hint) return;
  const mainsOn = powerState?.on === true;
  if (!mainsOn || radio.connected) mainsNoCatSince = 0;
  else if (!mainsNoCatSince) mainsNoCatSince = Date.now();
  const st = !powerState?.available ? ""                     // no Shelly: nothing to say
    : powerState.on === false ? "off"
    : radio.connected ? ""
    : Date.now() - mainsNoCatSince < BOOT_GRACE_MS ? "boot" : "wait";
  if (st !== plateState) { plateState = st; hint.dataset.dismissed = ""; }  // a new reason earns a new look
  clearTimeout(plateTimer);
  plateTimer = 0;
  // the bar is stopped on the way out too: a running animation in a
  // display:none plate is invisible, but the invariant "it only moves while
  // the rig boots" is worth keeping true
  if (!st) { hint.hidden = true; $("rh-prog").hidden = true; return; }
  const [txt, sub] = PLATE_TXT[st];
  hint.dataset.state = st;
  $("rh-txt").textContent = txt;
  $("rh-sub").textContent = sub;
  $("rh-prog").hidden = st !== "boot";
  hint.hidden = hint.dataset.dismissed === "1";
  if (st === "boot")                   // the grace window ends the boot state
    plateTimer = setTimeout(paintRadioPlate,
                            BOOT_GRACE_MS - (Date.now() - mainsNoCatSince) + 200);
}
async function refreshPower() {
  try { powerState = await api("/api/power-switch"); } catch { powerState = null; }
  refreshPowerUi();
}
$("power-switch").onclick = async () => {
  if (!powerState?.configured) { toast("Set up the Shelly in Settings ▸ General", true); openSettings(); return; }
  const turnOff = powerState.on === true;
  if (turnOff && !(await ask(
      "A running transmission and the sequencer are stopped first, then the Shelly cuts the 13.8 V line.",
      { title: "Turn the radio off?", yes: "TURN OFF", danger: true }))) return;
  try {
    powerState = await api("/api/power-switch", { on: !turnOff });
    refreshPowerUi();
    powerOnPending = !!powerState.on;
    paintRadioPlate();
    toast(powerState.on ? "Radio on — waiting for the FT-950 to boot" : "Radio off");
  } catch { refreshPower(); }
};
$("radio-hint-x").onclick = () => { $("radio-hint").dataset.dismissed = "1"; paintRadioPlate(); };
api("/api/settings").then((s) => { $("rh-cert").hidden = !s.ca_available; }).catch(() => {});
refreshPower();
setInterval(refreshPower, 15000);

// -- logo (trademark: stays on the Pi, see /api/branding)
$("logo-yaesu").onclick = async () => {
  try { await api("/api/branding/logo/yaesu", {}); await loadBranding(); toast("Yaesu logo loaded."); } catch { /* toast */ }
};
$("logo-remove").onclick = async () => {
  try { await request("DELETE", "/api/branding/logo"); await loadBranding(); } catch { /* toast */ }
};
$("logo-file").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  const ext = (f.name.split(".").pop() || "").toLowerCase();
  try { await request("POST", "/api/branding/logo?ext=" + encodeURIComponent(ext), f, true); await loadBranding(); } catch { /* toast */ }
};

// -- audio
const audSliders = {};
function audSlider(id, send) {
  const el = $(id), out = $(id + "-val");
  let timer;
  el.addEventListener("input", () => {
    touched.set(id, Date.now());
    out.textContent = el.value;
    clearTimeout(timer);
    timer = setTimeout(() => send(+el.value).catch(() => {}), 250);
  });
  audSliders[id] = (v) => {
    if (Date.now() - (touched.get(id) || 0) < 2000) return;
    el.disabled = v === null || v === undefined;
    el.value = v ?? 0;
    out.textContent = v ?? "—";
  };
}
audSlider("aud-play", (v) => api("/api/audio/playback", { percent: v }));
$("aud-device").onchange = (e) => api("/api/audio/device", { device: e.target.value }).then(() => toast("Capture device changed."));

async function loadAudio(full) {
  let a;
  try { a = await api("/api/audio"); } catch { return; }
  const rms = a.rms_dbfs, peak = a.peak_dbfs;
  const meter = $("aud-fill");
  meter.style.width = rms != null ? Math.max(0, Math.min(100, (rms + 60) / 60 * 100)) + "%" : "0";
  meter.parentElement.classList.toggle("hot", peak != null && peak > -1);
  $("aud-read").textContent = a.running
    ? `RMS ${rms} dBFS · peak ${peak} dBFS` + (rms < -40 ? " — too low: raise 051" : rms > -20 ? " — too high: lower 051" : " — in target range")
    : "no capture: " + (a.error || "—");
  if (full) {
    const sel = $("aud-device");
    sel.innerHTML = "";
    const devs = a.devices.some((d) => d.device === a.device) ? a.devices : [{ device: a.device, name: a.device }, ...a.devices];
    for (const d of devs) {
      const o = document.createElement("option");
      o.value = d.device;
      o.textContent = `${d.name} — ${d.device}`;
      sel.appendChild(o);
    }
    sel.value = a.device;
  }
  audSliders["aud-play"](a.playback_percent);
}

// -- FT-950 audio menus (EX) with saved default
const menuShow = (it, v) => it.kind === "enum" ? (it.options[v] ?? v)
  : it.kind === "micgain" ? (v === 1000 ? "MIC knob" : `${v} (fixed)`)
  : `${v > 0 && it.kind === "sint" ? "+" : ""}${v}${it.unit ? " " + it.unit : ""}`;
function menuRow(it) {
  const row = document.createElement("div");
  row.className = "menu-row" + (it.changed ? " changed" : "");
  row.dataset.no = it.no;
  let ctl;
  if (it.kind === "enum") {
    ctl = `<select>${Object.entries(it.options).map(([k, l]) => `<option value="${k}"${+k === it.value ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  } else if (it.kind === "micgain") {
    const knob = it.value === 1000;
    ctl = `<select class="mg"><option value="knob"${knob ? " selected" : ""}>MIC knob</option><option value="fix"${knob ? "" : " selected"}>fixed</option></select>
           <input type="range" min="0" max="100" step="1" value="${knob ? 50 : it.value}"${knob ? " disabled" : ""}>`;
  } else {
    ctl = `<input type="range" min="${it.min}" max="${it.max}" step="${it.step}" value="${it.value ?? it.min}">`;
  }
  row.innerHTML = `<span class="ml">${esc(it.label)}<small>EX${String(it.no).padStart(3, "0")}</small></span>
    <span class="mc">${ctl}</span><span class="mv">${it.value == null ? "—" : esc(menuShow(it, it.value))}</span>
    <span class="md" title="Default">${it.default == null ? "" : "Def " + esc(menuShow(it, it.default))}</span>
    <button class="mr" type="button" title="Reset to default">↺</button>`;
  let timer;
  const send = (v) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      row.classList.add("busy");
      try { row.replaceWith(menuRow(await api("/api/radio/menu", { no: it.no, value: v }))); }
      catch { loadMenus(); }
    }, 300);
  };
  const range = row.querySelector("input[type=range]"), sel = row.querySelector("select");
  if (it.kind === "micgain") {
    sel.onchange = () => { range.disabled = sel.value === "knob"; send(sel.value === "knob" ? 1000 : +range.value); };
    range.oninput = () => { row.querySelector(".mv").textContent = range.value + " (fixed)"; send(+range.value); };
  } else if (sel) {
    sel.onchange = () => send(+sel.value);
  } else {
    range.oninput = () => { row.querySelector(".mv").textContent = menuShow(it, +range.value); send(+range.value); };
  }
  row.querySelector(".mr").onclick = async () => {
    row.classList.add("busy");
    try { renderMenus(await api("/api/radio/menus/reset", { nos: [it.no] })); } catch { loadMenus(); }
  };
  return row;
}
function renderMenus(d) {
  const box = $("menu-list");
  box.innerHTML = "";
  let grp = null;
  for (const it of d.items) {
    if (it.group !== grp) {
      grp = it.group;
      const h = document.createElement("div");
      h.className = "menu-grp";
      h.textContent = grp;
      box.appendChild(h);
    }
    box.appendChild(menuRow(it));
  }
  const n = d.items.filter((i) => i.changed).length;
  $("menu-status").textContent = `${d.items.length} menus · ${n ? n + " differ from default" : "all at default"}` +
    (d.defaults_created ? " · default just created" : "") + (d.reset?.length ? ` · reset: ${d.reset.join(", ")}` : "");
}
async function loadMenus() {
  $("menu-status").textContent = "reading …";
  try { renderMenus(await api("/api/radio/menus")); } catch (e) { $("menu-status").textContent = e.message; }
}
$("menu-reset").onclick = async () => { try { renderMenus(await api("/api/radio/menus/reset", {})); } catch { /* toast */ } };
$("menu-snap").onclick = async () => { try { renderMenus(await api("/api/radio/menus/defaults", {})); toast("Current values saved as default."); } catch { /* toast */ } };

// -- Pi hardware (as TM-V71 Remote): live figures + 24 h graph
const fmtBytes = (n) => {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
};
const fmtUptime = (s) => {
  s = Math.floor(s);
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return (d ? `${d}d ` : "") + (d || h ? `${h}h ` : "") + `${m}m`;
};
async function loadSystem() {
  let s;
  try { s = await api("/api/system"); } catch { return; }
  const pct = (u, t) => (t ? ` (${Math.round(u / t * 100)}%)` : "");
  $("sys-model").textContent = s.model;
  $("sys-cpu").textContent = `${s.cpu_percent}% · ${s.cores} cores${s.freq_mhz ? " @ " + s.freq_mhz + " MHz" : ""}`;
  $("sys-load").textContent = (s.load || []).join("  ·  ");
  $("sys-temp").textContent = s.temp_c != null ? `${s.temp_c} °C` : "—";
  $("sys-mem").textContent = `${fmtBytes(s.mem_used)} / ${fmtBytes(s.mem_total)}${pct(s.mem_used, s.mem_total)}`;
  $("sys-swap").textContent = s.swap_total ? `${fmtBytes(s.swap_used)} / ${fmtBytes(s.swap_total)}${pct(s.swap_used, s.swap_total)}` : "none";
  $("sys-disk").textContent = `${fmtBytes(s.disk_used)} / ${fmtBytes(s.disk_total)}${pct(s.disk_used, s.disk_total)}`;
  $("sys-app").textContent = s.app_rss ? `${fmtBytes(s.app_rss)} · ${s.app_threads} Threads` : "—";
  $("sys-uptime").textContent = fmtUptime(s.uptime_sec);
  // RX dropout counters of the audio path (since the service started)
  const au = s.audio;
  $("sys-audio-card").textContent = au ? `${au.overruns} overruns · ${au.slow} slow (max ${au.max_ms} ms)${au.restarts ? ` · ${au.restarts} restarts` : ""}` : "—";
  $("sys-audio-web").textContent = au ? `${au.rx_gaps} gaps · ${au.rx_drops} drops · ${au.peers} listening` : "—";
  // the WSJT-X decoder (jt9): its last pass and the last minute
  const d = s.decoder || {};
  const ago = d.last_age_s != null ? ` · ${Math.round(d.last_age_s)} s ago` : "";
  $("sys-dec").textContent = d.decoder
    ? `${d.decoder} · last pass ${d.last_cpu_s} s CPU in ${d.last_wall_s} s${d.last_parts > 1 ? ` · ${d.last_parts} parts` : ""}${ago}`
    : "no decode yet";
  $("sys-decmem").textContent = d.decoder
    ? `${d.last_mem_mb} MB${d.last_parts > 1 ? ` (${d.last_parts} × up to ${d.last_part_mem_mb} MB)` : ""} · peak ${d.peak_mem_mb} MB`
    : "—";
  $("sys-deccpu").textContent = d.decoder
    ? `${d.min_cpu_s} s CPU · ${(d.min_cpu_s / 60 / (s.cores || 1) * 100).toFixed(1)} % of the Pi · ${d.min_passes} passes`
    : "—";
}
// History graphs (24 h, one value a minute): stacked panels on one canvas, one
// scale per panel, a shared time axis. Each graph keeps its own data, range and
// hover; the hardware graph and the WSJT-X decoder graph are two of them.
const SYS_HUES = { dark: ["#3987e5", "#d95926", "#199e70"], light: ["#2a78d6", "#eb6834", "#1baf7a"] };
const hhmm = (t) => { const d = new Date(t * 1000); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const GRAPHS = {
  sys: {
    canvas: "sys-canvas", tip: "sys-tip", range: ".sys-only", url: "/api/system/history?hours=24",
    hist: null, rangeH: 24, hover: -1,
    panels: [
      { key: "temp_c", title: "TEMPERATURE", slot: 1, fmt: (v) => `${v.toFixed(1)} °C`, min0: false },
      { key: "load1", title: "LOAD (1 MIN)", slot: 2, fmt: (v) => v.toFixed(2), min0: true, lab: (v) => v.toFixed(1) },
      { key: "app_rss_mb", title: "MEMORY", slot: 0, fmt: (v) => `${v} MB`, min0: true, with: "mem_used_mb",
        head: (now, other) => `Service ${now} MB   Host ${other} MB` },
    ],
    tipHtml: (h, i) => `${h.temp_c[i] == null ? "—" : h.temp_c[i].toFixed(1) + " °C"} &middot; Load ${h.load1[i] == null ? "—" : h.load1[i].toFixed(2)}<br>` +
      `Service ${h.app_rss_mb[i]} MB &middot; Host ${h.mem_used_mb[i]} MB`,
  },
  dec: {
    canvas: "dec-canvas", tip: "dec-tip", range: ".dec-range-btn", url: "/api/system/decoder-history?hours=24",
    hist: null, rangeH: 24, hover: -1,
    panels: [
      { key: "cpu_pct", title: "CPU (SHARE OF THE PI)", slot: 0, fmt: (v) => `${v.toFixed(1)} %`, min0: true, lab: (v) => v.toFixed(1) },
      { key: "mem_mb", title: "MEMORY (PEAK OF A PASS)", slot: 2, fmt: (v) => `${v} MB`, min0: true },
    ],
    tipHtml: (h, i) => `CPU ${h.cpu_pct[i].toFixed(1)} % (${h.cpu_s[i]} s) &middot; ${h.passes[i]} passes<br>` +
      `Memory ${h.mem_mb[i]} MB &middot; longest pass ${(h.wall_ms[i] / 1000).toFixed(1)} s`,
  },
};
const cssVar = (name, fb) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
function niceMax(v) {
  if (!(v > 0)) return 1;
  const mag = 10 ** Math.floor(Math.log10(v));
  for (const st of [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10]) if (v <= st * mag) return st * mag;
  return 10 * mag;
}
function graphWindow(G) {
  const h = G.hist;
  if (!h || !h.n) return null;
  const cut = (h.ts[h.n - 1] || 0) - G.rangeH * 3600;
  let from = 0;
  while (from < h.n && h.ts[from] < cut) from++;
  return { from, n: h.n - from };
}
function panelRange(G, p, win) {
  const h = G.hist;
  let hi = -Infinity, lo = Infinity;
  for (const col of [h[p.key]].concat(p.with ? [h[p.with]] : [])) {
    for (let i = win.from; i < h.n; i++) {
      const v = col[i];
      if (v == null) continue;
      if (v > hi) hi = v;
      if (v < lo) lo = v;
    }
  }
  if (!isFinite(hi)) { hi = 1; lo = 0; }
  if (p.min0) return { lo, hi, yMin: 0, yMax: niceMax(hi) || 1 };
  const pad = Math.max(2, (hi - lo) * 0.25);
  return { lo, hi, yMin: Math.floor((lo - pad) / 5) * 5, yMax: Math.ceil((hi + pad) / 5) * 5 };
}
function drawGraph(G) {
  const cv = $(G.canvas);
  if (!cv || !modal.classList.contains("open") || activeTab !== "hardware") return;
  const dpr = window.devicePixelRatio || 1;
  const r = cv.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width * dpr)), hgt = Math.max(1, Math.round(r.height * dpr));
  if (cv.width !== w || cv.height !== hgt) { cv.width = w; cv.height = hgt; }
  const ctx = cv.getContext("2d"), W = cv.width, H = cv.height, h = G.hist;
  const light = document.documentElement.dataset.theme === "light";
  const hues = light ? SYS_HUES.light : SYS_HUES.dark;
  const ink = cssVar("--text", "#c9d6df"), dim = cssVar("--text-dim", "#93a6b4");
  const fUi = cssVar("--font-ui", "sans-serif"), fMono = cssVar("--font-mono", "monospace");
  ctx.clearRect(0, 0, W, H);
  const win = graphWindow(G);
  if (!win || win.n < 2) {
    ctx.fillStyle = dim;
    ctx.font = `${11 * dpr}px ${fUi}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(h ? "collecting values — one per minute" : "no history yet", W / 2, H / 2);
    return;
  }
  const padL = 44 * dpr, padR = 10 * dpr, padT = 8 * dpr, padB = 18 * dpr, gap = 10 * dpr;
  const plotW = W - padL - padR;
  const panelH = (H - padT - padB - gap * (G.panels.length - 1)) / G.panels.length;
  const t0 = h.ts[win.from], t1 = h.ts[h.n - 1], span = Math.max(1, t1 - t0);
  const xOf = (t) => padL + (t - t0) / span * plotW;
  const last = (col) => { for (let i = h.n - 1; i >= win.from; i--) if (col[i] != null) return col[i]; return null; };

  G.panels.forEach((p, pi) => {
    const top = padT + pi * (panelH + gap), bot = top + panelH;
    const { lo, hi, yMin, yMax } = panelRange(G, p, win);
    const yOf = (v) => bot - (v - yMin) / Math.max(1e-9, yMax - yMin) * panelH;
    ctx.strokeStyle = "rgba(127,140,150,0.12)";
    ctx.lineWidth = dpr;
    for (let g = 0; g <= 2; g++) {
      const y = Math.round(top + panelH * g / 2) + 0.5;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    }
    ctx.fillStyle = dim; ctx.textAlign = "right"; ctx.textBaseline = "middle";
    ctx.font = `${9 * dpr}px ${fMono}`;
    const lab = p.lab || ((v) => String(Math.round(v)));
    ctx.fillText(lab(yMax), padL - 6 * dpr, top + 5 * dpr);
    ctx.fillText(lab(yMin), padL - 6 * dpr, bot - 5 * dpr);
    if (p.with) {                       // the larger quantity as a recessive area
      ctx.beginPath(); ctx.moveTo(xOf(h.ts[win.from]), bot);
      for (let i = win.from; i < h.n; i++) {
        const v = h[p.with][i];
        if (v != null) ctx.lineTo(xOf(h.ts[i]), yOf(v));
      }
      ctx.lineTo(xOf(t1), bot); ctx.closePath();
      ctx.fillStyle = light ? "rgba(90,105,118,0.16)" : "rgba(147,166,180,0.18)";
      ctx.fill();
    }
    ctx.strokeStyle = hues[p.slot]; ctx.lineWidth = 2 * dpr; ctx.lineJoin = "round";
    ctx.beginPath();
    let pen = false;
    for (let i = win.from; i < h.n; i++) {
      const v = h[p.key][i];
      if (v == null) { pen = false; continue; }
      const x = xOf(h.ts[i]), y = yOf(v);
      if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      pen = true;
    }
    ctx.stroke();
    const sw = 7 * dpr, hx = padL + 2 * dpr, hy = top + 9 * dpr;
    ctx.fillStyle = hues[p.slot];
    ctx.fillRect(hx, hy - sw / 2, sw, sw);
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.font = `${9 * dpr}px ${fUi}`;
    ctx.fillStyle = dim;
    ctx.fillText(p.title, hx + sw + 5 * dpr, hy);
    const now = last(h[p.key]);
    let txt = now == null ? "—" : `${p.fmt(now)}   min ${p.fmt(lo)}   max ${p.fmt(hi)}`;
    if (p.head) { const ov = last(h[p.with]); txt = p.head(now == null ? "—" : now, ov == null ? "—" : ov); }
    ctx.textAlign = "right"; ctx.fillStyle = ink;
    ctx.font = `${10 * dpr}px ${fMono}`;
    ctx.fillText(txt, W - padR - 2 * dpr, hy);
    if (G.hover >= win.from && G.hover < h.n && h[p.key][G.hover] != null) {
      const x = Math.round(xOf(h.ts[G.hover])) + 0.5, y = yOf(h[p.key][G.hover]);
      ctx.beginPath(); ctx.arc(x, y, 3.2 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = hues[p.slot]; ctx.fill();
      ctx.strokeStyle = cssVar("--panel-2", "#161e25"); ctx.lineWidth = 2 * dpr; ctx.stroke();
    }
  });
  ctx.fillStyle = dim; ctx.textBaseline = "top";
  ctx.font = `${9 * dpr}px ${fMono}`;
  const ticks = Math.min(6, Math.max(2, Math.round(plotW / (70 * dpr))));
  for (let i = 0; i <= ticks; i++) {
    const t = t0 + span * i / ticks;
    ctx.textAlign = i === 0 ? "left" : (i === ticks ? "right" : "center");
    ctx.fillText(hhmm(t), xOf(t), H - padB + 4 * dpr);
  }
  if (G.hover >= win.from && G.hover < h.n) {
    const x = Math.round(xOf(h.ts[G.hover])) + 0.5;
    ctx.strokeStyle = light ? "rgba(27,39,49,0.35)" : "rgba(201,214,223,0.35)";
    ctx.lineWidth = dpr;
    ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, H - padB); ctx.stroke();
  }
}
function drawSysGraph() { for (const G of Object.values(GRAPHS)) drawGraph(G); }
async function loadSysHistory() {
  await Promise.all(Object.values(GRAPHS).map(async (G) => {
    try { G.hist = await api(G.url); } catch { G.hist = null; }
  }));
  drawSysGraph();
}
for (const G of Object.values(GRAPHS)) {
  for (const b of document.querySelectorAll(G.range)) {
    b.onclick = () => {
      G.rangeH = +b.dataset.hours;
      for (const x of document.querySelectorAll(G.range)) x.classList.toggle("is-on", x === b);
      drawGraph(G);
    };
  }
  $(G.canvas).addEventListener("mousemove", (ev) => {
    const win = graphWindow(G), h = G.hist;
    if (!win || win.n < 2) return;
    const r = $(G.canvas).getBoundingClientRect(), padL = 44, padR = 10;
    const plotW = Math.max(1, r.width - padL - padR);
    const f = Math.min(1, Math.max(0, (ev.clientX - r.left - padL) / plotW));
    const t = h.ts[win.from] + (h.ts[h.n - 1] - h.ts[win.from]) * f;
    let best = win.from, bd = Infinity;
    for (let i = win.from; i < h.n; i++) {
      const d = Math.abs(h.ts[i] - t);
      if (d < bd) { bd = d; best = i; }
    }
    G.hover = best;
    const tip = $(G.tip);
    tip.innerHTML = `<b>${hhmm(h.ts[best])}</b><br>` + G.tipHtml(h, best);
    tip.hidden = false;
    tip.style.left = `${Math.min(r.width - 10, Math.max(60, padL + f * plotW))}px`;
    tip.style.top = `${Math.max(0, ev.clientY - r.top - 54)}px`;
    drawGraph(G);
  });
  $(G.canvas).addEventListener("mouseleave", () => { $(G.tip).hidden = true; G.hover = -1; drawGraph(G); });
}

// ---------------------------------------------------------------- log panel (Wavelog + QRZ)
let logCfg = null;
function fillQso(d) {
  $("q-call").value = d.from;
  logReady();
  $("q-grid").value = d.grid || "";
  $("q-rcvd").value = (d.snr < 0 ? "-" : "+") + String(Math.abs(d.snr)).padStart(2, "0");   // −5 → "-05"
  for (const id of ["q-name", "q-qth", "q-country", "q-sent", "q-comment"]) $(id).value = "";
  $("q-country").value = d.dxcc || "";
  showWorked(d.worked);
}
function showWorked(w) {
  const el = $("q-worked");
  if (!w) { el.textContent = ""; el.className = "q-worked"; return; }
  el.className = "q-worked " + (w.call_band ? "dupe" : "new");
  el.textContent = w.call_band ? "WORKED (this band)" : w.call ? "NEW ON THIS BAND" : !w.dxcc ? "NEW DXCC" : "NEW STATION";
}
function qsoAutoLine() {
  const dial = radio.vfo?.freq_hz;
  $("q-auto").textContent = dial
    ? `${((dial + boxes.tx) / 1e6).toFixed(6)} MHz · ${digiMode} · ${radio.power ?? "—"} W`
    : "— · — · —";
}
setInterval(qsoAutoLine, 1000);
async function qrzLookup() {
  const inp = $("q-call");
  const call = inp.value.trim().toUpperCase();
  if (!call) { toast("Enter a callsign", true); inp.focus(); return; }
  inp.value = call;
  const btn = $("q-lookup");
  btn.disabled = true;
  try {
    const r = await api("/api/log/lookup?call=" + encodeURIComponent(call));
    for (const [id, k] of [["q-name", "name"], ["q-grid", "gridsquare"], ["q-qth", "qth"], ["q-country", "country"]]) {
      if (r[k] && !$(id).value.trim()) $(id).value = r[k];
    }
    showWorked(r.worked);
    const w = r.worked.call_band ? "already worked on this band" : r.worked.call ? "worked, but not on this band" : "not worked yet";
    const bits = [r.name, r.gridsquare, r.qth, r.country].filter(Boolean).join(" · ");
    toast(r.sources.length ? `${call}: ${bits || "no details"} · ${w}`
      : `${call}: QRZ.com not configured (Settings ▸ Log) — ${r.dxcc || "DXCC unknown"} · ${w}`);
  } catch { /* toast shown */ } finally { btn.disabled = false; }
}
$("q-lookup").onclick = qrzLookup;
// Enter in the callsign field looks up — it never logs: a stray key press must
// not put a QSO into the log. Logging only via LOG QSO.
$("q-call").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); qrzLookup(); } });
$("qso-form").onsubmit = (e) => e.preventDefault();
$("q-clear").onclick = () => { $("qso-form").reset(); showWorked(null); };
// LOG QSO is lit (filled) only when there is something to log: a callsign in the form
// LOG WL / LOG QRZ: lit (filled) when there is a callsign to log; ✓ once logged to
// that target (the form stays, so the same QSO can go to the other one as well)
const LOG_BTNS = ["q-log-wl", "q-log-qrz"];
function logReady() {
  const has = !!$("q-call").value.trim();
  for (const id of LOG_BTNS) {
    $(id).classList.toggle("ready", has);
    if (!has || $(id).dataset.doneFor !== $("q-call").value.trim().toUpperCase()) {
      $(id).classList.remove("done"); delete $(id).dataset.doneFor;
    }
  }
}
$("q-call").addEventListener("input", logReady);
$("qso-form").addEventListener("reset", () => setTimeout(logReady));
logReady();
async function logTo(btn) {
  if (!$("q-call").value.trim()) { toast("Enter a callsign", true); $("q-call").focus(); return; }
  const to = btn.dataset.to, where = to === "qrz" ? "the QRZ.com logbook" : "Wavelog";
  const body = {
    call: $("q-call").value.trim(), gridsquare: $("q-grid").value.trim(),
    rst_sent: $("q-sent").value.trim(), rst_rcvd: $("q-rcvd").value.trim(),
    name: $("q-name").value.trim(), qth: $("q-qth").value.trim(),
    country: $("q-country").value.trim(), comment: $("q-comment").value.trim(),
    tx_offset_hz: boxes.tx, to: [to],
  };
  btn.disabled = true;
  try {
    const r = await api("/api/log/qso", body);
    const ok = to === "qrz" ? r.qrz?.ok : r.ok;
    const msg = to === "qrz" ? (r.qrz?.message || "no QRZ logbook key (Settings ▸ Log)") : r.message;
    toast(ok ? `${r.entry.call} logged to ${where}.` : `${r.entry.call} saved locally — ${where}: ${msg}`, !ok);
    if (ok) { btn.classList.add("done"); btn.dataset.doneFor = r.entry.call.toUpperCase(); }
    loadRecent(); loadLogStatus();
  } catch { /* toast */ } finally { btn.disabled = false; }
}
for (const id of LOG_BTNS) $(id).onclick = () => logTo($(id));
const workedStat = { today: "", index: "" };     // Recent QSOs head: today's count · the worked index
function workedStatShow() { $("worked-stat").textContent = [workedStat.today, workedStat.index].filter(Boolean).join(" · "); }
let selRecent = null;                       // ts of the marked recent QSO (the last clicked)
let selRecentSet = new Set();               // all marked (Ctrl/Cmd-click, Shift-click): Send QSL
let recentQsl = null;                       // ts → QSL result time, to spot results from the Pi
const qslByPage = new Set();                // QSOs this page sent itself (they toast on their own)
async function loadRecent() {
  let list;
  try { list = await api("/api/log/recent"); } catch { return; }
  // QSL cards sent (or skipped) in the background - AUTO QSL - get a notice
  const now = new Map(list.filter((e) => e.qsl).map((e) => [e.ts, e.qsl.t]));
  if (recentQsl) {
    for (const e of list) {
      if (!e.qsl || recentQsl.get(e.ts) === e.qsl.t || qslByPage.has(e.ts)) continue;
      toast(`Auto QSL ${e.call}: ${e.qsl.message}`, !e.qsl.ok && !e.qsl.skipped);
    }
  }
  recentQsl = now;
  selRecentSet = new Set([...selRecentSet].filter((ts) => list.some((e) => e.ts === ts)));   // gone rows drop out
  // today's QSOs (UTC day, as the times in the list) for the stat line; the
  // list holds the last 100, so a full list of today's reads "100+"
  const today = new Date().toISOString().slice(0, 10);
  const nToday = list.filter((e) => e.ts.slice(0, 10) === today).length;
  workedStat.today = `Today: ${nToday}${nToday && nToday === list.length && nToday >= 100 ? "+" : ""}`;
  workedStatShow();
  $("recent-body").innerHTML = list.map((e) => `<tr data-ts="${esc(e.ts)}"${selRecentSet.has(e.ts) ? ' class="sel"' : ""}>
    <td class="dt">${esc(`${e.ts.slice(8, 10)}.${e.ts.slice(5, 7)}.`)}</td><td>${esc(e.ts.slice(11, 16))}</td><td class="msg">${esc(e.call)}</td><td>${esc(e.band)}</td>
    <td>${esc(e.mode)}</td><td>${esc(e.rst_sent)}</td><td>${esc(e.rst_rcvd)}</td><td class="cut nm" title="${esc(e.name)}"><span>${esc(e.name)}</span></td>
    <td class="dx cut ct" title="${esc(e.country)}"><span>${esc(e.country)}</span></td>
    <td class="${e.wavelog == null ? "" : e.wavelog ? "ok" : "bad"}" title="${esc(e.message)}${e.auto ? " (Auto-Log)" : ""}">${e.wavelog == null ? "—" : e.wavelog ? "✓" : "✗"}${e.auto ? " A" : ""}</td>
    <td class="${e.qrz == null ? "" : e.qrz ? "ok" : "bad"}" title="${esc(e.qrz_message || "no QRZ logbook key")}">${e.qrz == null ? "—" : e.qrz ? "✓" : "✗"}</td>
    <td class="${e.qsl == null || e.qsl.skipped ? "" : e.qsl.ok ? "ok" : "bad"}" title="${esc(e.qsl ? `${e.qsl.message} (${new Date(e.qsl.t * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC)` : "no QSL card sent")}">${e.qsl == null ? "—" : e.qsl.skipped ? "⊘" : e.qsl.ok ? "✓" : "✗"}</td>
    <td><button class="del" data-ts="${esc(e.ts)}" title="Remove from the local list (not from Wavelog)">✕</button></td></tr>`).join("");
  for (const b of $("recent-body").querySelectorAll(".del")) {
    b.onclick = async (ev) => {
      ev.stopPropagation();                   // not a row click
      await request("DELETE", "/api/log/recent/" + encodeURIComponent(b.dataset.ts)); loadRecent();
    };
  }
  // mark a row → QRZ.com / map popups (as for a marked session); Ctrl/Cmd-click
  // adds or removes one, Shift-click marks a range - Send QSL takes them all
  const marked = () => (selRecentSet.has(selRecent) && list.find((e) => e.ts === selRecent)) || null;
  const sync = () => {
    for (const tr of $("recent-body").children) tr.classList.toggle("sel", selRecentSet.has(tr.dataset.ts));
    $("recent-qrz").disabled = $("recent-map").disabled = $("recent-card").disabled = !marked();
    const n = selRecentSet.size;
    $("recent-qsl").disabled = !n;
    $("recent-qsl").textContent = n > 1 ? `Send QSL (${n})` : "Send QSL";
  };
  const rows = [...$("recent-body").children];
  for (const tr of rows) {
    tr.onmousedown = (ev) => { if (ev.shiftKey) ev.preventDefault(); };   // no text selection on Shift-click
    tr.onclick = (ev) => {
      const ts = tr.dataset.ts;
      if (ev.shiftKey && selRecent) {
        const a = rows.findIndex((r) => r.dataset.ts === selRecent), b = rows.indexOf(tr);
        for (const r of rows.slice(Math.min(a, b), Math.max(a, b) + 1)) selRecentSet.add(r.dataset.ts);
      } else if (ev.ctrlKey || ev.metaKey) {
        if (selRecentSet.has(ts)) selRecentSet.delete(ts); else selRecentSet.add(ts);
      } else {
        selRecentSet = new Set([ts]);
      }
      selRecent = ts;
      sync();
    };
  }
  $("recent-qrz").onclick = () => { const e = marked(); if (e) openQrz(e.call); };
  $("recent-map").onclick = () => { const e = marked(); if (e) openMap({ call: e.call, grid: e.gridsquare || "" }); };
  $("recent-card").onclick = () => { const e = marked(); if (e) window.open("/api/qsl/card?ts=" + encodeURIComponent(e.ts), "_blank", "noopener"); };
  $("recent-qsl").onclick = () => {
    const sel = list.filter((e) => selRecentSet.has(e.ts));
    if (sel.length === 1) sendQsl(sel[0]); else if (sel.length) sendQslMany(sel);
  };
  sync();
}
async function loadLogStatus() {
  let s;
  try { s = await api("/api/log/status"); } catch { return; }
  logCfg = s;
  // LED + text, as CAT / USB AUDIO in the title bar
  $("l-wl").classList.toggle("online", !!s.wavelog_ready);
  $("l-qrz").classList.toggle("online", !!s.qrz_ready);
  $("log-auto-wl").classList.toggle("on", !!s.auto_log);
  $("log-auto-qrz").classList.toggle("on", !!s.auto_log_qrz);
  $("sess-autolog").classList.toggle("on", !!s.auto_log);
  const w = s.worked;
  workedStat.index = w.synced_at
    ? `${w.calls} calls · ${w.entities} DXCC · ${new Date(w.synced_at * 1000).toLocaleTimeString("en-GB").slice(0, 5)}`
    : "Index empty — set up Wavelog in Settings ▸ Log";
  workedStatShow();
  $("log-stat").textContent = s.sync_error ? "Sync error: " + s.sync_error
    : s.wavelog_ready ? "" : "Wavelog not configured";
}
// AUTO WAVELOG / AUTO QRZ in the LOG title: the same switches as Settings ▸ Log
// ▸ Automation (and Auto-log in Sessions for Wavelog)
for (const [id, key, label] of [["log-auto-wl", "auto_log", "Auto-log to Wavelog"], ["log-auto-qrz", "auto_log_qrz", "Auto-log to the QRZ.com logbook"]]) {
  $(id).onclick = async () => {
    const on = !$(id).classList.contains("on");
    try {
      const c = await api("/api/log/config", { [key]: on });
      if (key === "auto_log" && seqState) seqState.auto_log = !!c.auto_log;
      await loadLogStatus();
      toast(`${label} ${c[key] ? "on" : "off"}.`);
    } catch { /* toast */ }
  };
}
// AUTO QSL in the LOG title: the same switch as Settings ▸ QSL ▸ Automation
function showQslAuto(on) {
  $("log-auto-qsl").classList.toggle("on", !!on);
  $("qsl-auto").checked = !!on;
}
api("/api/qsl/config").then((c) => showQslAuto(c.auto)).catch(() => {});
$("log-auto-qsl").onclick = async () => {
  const on = !$("log-auto-qsl").classList.contains("on");
  try {
    const c = await api("/api/qsl/config", { auto: on });
    showQslAuto(c.auto);
    toast(c.auto ? "Auto QSL on: a QSL card goes out after every successful log." : "Auto QSL off.");
  } catch { /* toast */ }
};
$("log-sync").onclick = async () => {
  try { const r = await api("/api/log/sync", {}); toast(`Wavelog: +${r.new} QSOs, ${r.calls} calls in the index.`); } catch { /* toast */ }
  loadLogStatus();
};

async function loadLogSettings() {
  await loadLogStatus();
  const s = logCfg;
  if (!s) return;
  $("wl-url").value = s.wavelog_url || "";
  $("wl-key").value = "";
  $("wl-key").placeholder = s.wavelog_key_set ? "saved — leave empty to keep" : "read/write API-Key";
  $("qrz-user").value = s.qrz_username || "";
  $("qrz-pass").value = "";
  $("qrz-pass").placeholder = s.qrz_password_set ? "saved — leave empty to keep" : "";
  $("qrz-key").value = "";
  $("qrz-key").placeholder = s.qrz_api_key_set ? "saved — leave empty to keep" : "";
  $("qrz-before").checked = s.qrz_before_log;
  $("auto-log").checked = s.auto_log;
  $("auto-log-qrz").checked = !!s.auto_log_qrz;
  $("auto-log-qrz").disabled = !s.qrz_upload_ready && !s.auto_log_qrz;   // no API key: nothing to log to
  await loadStations(s.wavelog_station_id);
}
async function loadStations(selected) {
  const sel = $("wl-station");
  let st = [];
  try { st = await api("/api/log/stations"); } catch { /* none */ }
  sel.innerHTML = st.length ? "" : `<option value="${esc(selected || "")}">${selected ? "Profile " + esc(selected) : "—"}</option>`;
  for (const s of st) {
    const o = document.createElement("option");
    o.value = s.id;
    o.textContent = `${s.name} — ${s.callsign} ${s.grid}`;
    sel.appendChild(o);
  }
  if (selected) sel.value = selected;
  return st.length;
}
function logSettingsBody() {
  return {
    wavelog_url: $("wl-url").value.trim(), wavelog_key: $("wl-key").value,
    wavelog_station_id: $("wl-station").value, qrz_username: $("qrz-user").value.trim(),
    qrz_password: $("qrz-pass").value, qrz_api_key: $("qrz-key").value,
    qrz_before_log: $("qrz-before").checked, auto_log: $("auto-log").checked,
    auto_log_qrz: $("auto-log-qrz").checked,
  };
}
function setStatusLine(id, ok, text) {
  const el = $(id);
  el.textContent = text;
  el.classList.toggle("ok", ok === true);
  el.classList.toggle("bad", ok === false);
}
// Save first (the test runs against what is stored), then test; every
// failure — also a rejected save — lands visibly in the section's status line.
async function saveThenTest(statusId, pick) {
  setStatusLine(statusId, null, "testing …");
  try {
    await api("/api/log/config", logSettingsBody());
    const r = await api("/api/log/test", {});
    const lines = pick(r).map(([label, x]) => `${label}: ${x.ok ? "✓" : "✗"} ${x.message}`);
    setStatusLine(statusId, pick(r).every(([, x]) => x.ok), lines.join("  ·  "));
    loadLogStatus();
    return r;
  } catch (e) {
    setStatusLine(statusId, false, "✗ " + e.message);
    return null;
  }
}
$("wl-test").onclick = async () => {
  const r = await saveThenTest("wl-status", (x) => [["Wavelog", x.wavelog]]);
  if (r?.wavelog.ok) await loadStations($("wl-station").value);
};
$("qrz-test").onclick = () => saveThenTest("qrz-status", (x) => [
  ...(/missing/i.test(x.qrz.message) && x.qrz_logbook.ok ? [] : [["Lookup", x.qrz]]),
  ...(/^no /i.test(x.qrz_logbook.message) && x.qrz.ok ? [] : [["Logbook", x.qrz_logbook]])]);
$("wl-reload").onclick = async () => {
  try {
    await api("/api/log/config", logSettingsBody());
    const n = await loadStations($("wl-station").value);
    setStatusLine("wl-status", n > 0, n ? `${n} profile(s) loaded — pick one and SAVE` : "no profiles — check URL/token (Test connection)");
  } catch (e) { setStatusLine("wl-status", false, "✗ " + e.message); }
};
$("log-save").onclick = async () => {
  try { await api("/api/log/config", logSettingsBody()); toast("Log settings saved."); loadLogSettings(); } catch { /* toast */ }
};
$("log-resync").onclick = async () => {
  $("log-sync-out").textContent = "loading …";
  try {
    const r = await api("/api/log/sync?full=true", {});
    $("log-sync-out").textContent = `${r.qsos} QSOs · ${r.calls} calls · ${r.entities} DXCC`;
  } catch (e) { $("log-sync-out").textContent = e.message; }
  loadLogStatus();
};

// ---------------------------------------------------------------- QSL card by e-mail
// Recent QSOs ▸ Send QSL: the address from QRZ.com, confirmed (and editable)
// by the operator, then sent by the Pi through the SMTP account of Settings ▸ QSL
async function sendQsl(e) {
  const btn = $("recent-qsl");
  btn.disabled = true;
  try {
    let info = {};
    try { info = await api(`/api/qsl/recipient?call=${encodeURIComponent(e.call)}&ts=${encodeURIComponent(e.ts)}`); } catch { /* no lookup */ }
    const again = e.qsl?.ok ? ` (already sent to ${e.qsl.to})`
      : info.dupe ? ` — this station already got a card today (${info.dupe})` : "";
    const qrz = info.declined ? `\n\n⚠ QRZ.com: this station wants no QSL card — ${info.declined}`
      : info.hint ? `\n\nQRZ.com: ${info.hint}` : "";
    const to = prompt(`Send the QSL card for ${e.call} (${e.band} ${e.mode})${again} to:${qrz}`, info.email || e.qsl?.to || "");
    if (to == null) return;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to.trim())) { toast("No valid e-mail address", true); return; }
    toast(`Sending QSL card to ${to.trim()} …`);
    qslByPage.add(e.ts);
    const r = await api("/api/qsl/send", { ts: e.ts, to: to.trim() });
    toast(r.message);
  } catch { /* toast */ } finally { btn.disabled = false; loadRecent(); }
}

// several marked QSOs: one confirmation, then each in turn - only those with
// an e-mail address on QRZ.com, the rest are skipped and named
async function sendQslMany(all) {
  const done = all.filter((e) => e.qsl?.ok), list = all.filter((e) => !e.qsl?.ok);   // sent once is enough
  if (!list.length) { toast(`All ${all.length} marked QSOs already got their QSL card.`); return; }
  if (!confirm(`Send QSL cards for ${list.length} QSOs?\n\nOnly stations with an e-mail address on QRZ.com get one; ` +
    "those without, and those whose QRZ.com entry says they want no QSL, are skipped." +
    `${done.length ? `\n${done.length} marked QSO${done.length === 1 ? "" : "s"} already got a card and ${done.length === 1 ? "is" : "are"} skipped.` : ""}`)) return;
  const btn = $("recent-qsl");
  btn.disabled = true;
  const sent = [], none = [], declined = [], failed = [], dupes = [];
  try {
    for (const [i, e] of list.entries()) {
      btn.textContent = `Sending ${i + 1}/${list.length} …`;
      let info = {};
      try { info = await api(`/api/qsl/recipient?call=${encodeURIComponent(e.call)}&ts=${encodeURIComponent(e.ts)}`); } catch { /* no lookup */ }
      if (info.dupe) { dupes.push(e.call); continue; }
      if (info.declined) { declined.push(e.call); continue; }
      if (!info.email) { none.push(e.call); continue; }
      qslByPage.add(e.ts);
      try {
        const r = await api("/api/qsl/send", { ts: e.ts, to: info.email, skip_dupe: true });
        if (r.skipped) dupes.push(e.call); else sent.push(e.call);           // a dupe within this batch
      } catch { failed.push(e.call); }
    }
  } finally {
    const parts = [`QSL cards sent: ${sent.length}`];
    if (done.length) parts.push(`already sent before: ${done.map((e) => e.call).join(", ")}`);
    if (dupes.length) parts.push(`card already sent today (same band and mode): ${dupes.join(", ")}`);
    if (declined.length) parts.push(`skipped, no QSL wanted: ${declined.join(", ")}`);
    if (none.length) parts.push(`no e-mail on QRZ.com: ${none.join(", ")}`);
    if (failed.length) parts.push(`failed: ${failed.join(", ")}`);
    toast(parts.join(" · "), failed.length > 0);
    loadRecent();
  }
}

// Settings ▸ QSL
const QSL_FIELDS = { op: "qsl-op", qth: "qsl-qth", rig: "qsl-rig", pwr: "qsl-pwr", ant: "qsl-ant", qsl_text: "qsl-text",
  note: "qsl-note", call_color: "qsl-call-color", data_color: "qsl-data-color", note_color: "qsl-note-color",
  header_color: "qsl-header-color",
  smtp_host: "qsl-host", smtp_user: "qsl-user", from_addr: "qsl-from", from_name: "qsl-from-name",
  subject: "qsl-subject", body: "qsl-body", test_to: "qsl-test-to" };
const qslState = { image: "", pos_call: [0.025, 0.04], pos_data: [0.025, 0.6], pos_note: [0.62, 0.86], images: [], boxes: null, timer: null };
function qslBody() {
  const b = { image: qslState.image, pos_call: qslState.pos_call, pos_data: qslState.pos_data, pos_note: qslState.pos_note,
    smtp_port: +$("qsl-port").value || 587, smtp_security: $("qsl-sec").value,
    bcc_self: $("qsl-bcc").checked, auto: $("qsl-auto").checked };
  for (const [k, id] of Object.entries(QSL_FIELDS)) b[k] = $(id).value.trim();
  b.body = $("qsl-body").value;                      // keep the line breaks as typed
  const pw = $("qsl-pass").value;
  if (pw) b.smtp_password = pw;
  return b;
}
async function loadQslSettings() {
  let c;
  try { c = await api("/api/qsl/config"); } catch { return; }
  for (const [k, id] of Object.entries(QSL_FIELDS)) $(id).value = c[k] ?? ($(id).dataset.def || "");
  $("qsl-port").value = c.smtp_port; $("qsl-sec").value = c.smtp_security;
  $("qsl-bcc").checked = !!c.bcc_self; $("qsl-auto").checked = !!c.auto;
  $("qsl-pass").value = "";
  $("qsl-pass").placeholder = c.password_set ? "saved — empty keeps it" : "";
  Object.assign(qslState, { image: c.image || "", pos_call: c.pos_call, pos_data: c.pos_data, pos_note: c.pos_note, images: c.images || [] });
  qslPics();
  qslPreview();
}
function qslPics() {
  $("qsl-pics").innerHTML = qslState.images.map((n) => `<div class="qsl-pic${n === qslState.image ? " on" : ""}" data-n="${esc(n)}" title="${esc(n)}">
      <img src="/api/qsl/images/${encodeURIComponent(n)}?w=200" alt=""><button class="del" title="Delete this picture">✕</button></div>`).join("")
    + `<button class="qsl-pic qsl-add" id="qsl-add" title="Add pictures">+</button>`;
  for (const d of $("qsl-pics").querySelectorAll(".qsl-pic[data-n]")) {
    d.onclick = () => { qslState.image = d.dataset.n; qslPics(); qslPreview(); };
    d.querySelector(".del").onclick = async (ev) => {
      ev.stopPropagation();
      if (!confirm(`Delete picture ${d.dataset.n}?`)) return;
      try { const c = await request("DELETE", "/api/qsl/images/" + encodeURIComponent(d.dataset.n));
        qslState.images = c.images; if (qslState.image === d.dataset.n) qslState.image = c.image || ""; qslPics(); qslPreview(); } catch { /* toast */ }
    };
  }
  $("qsl-add").onclick = () => $("qsl-file").click();
}
$("qsl-file").onchange = async (e) => {
  for (const f of e.target.files) {
    toast(`Uploading ${f.name} …`);
    try {
      const r = await fetch("/api/qsl/images?name=" + encodeURIComponent(f.name), { method: "POST", body: f,
        headers: { "Content-Type": f.type || "application/octet-stream" } });
      const c = await r.json();
      if (!r.ok) throw new Error(c.detail || r.statusText);
      qslState.images = c.images;
      qslState.image = c.added;
    } catch (err) { toast(`${f.name}: ${err.message}`, true); }
  }
  e.target.value = "";
  qslPics(); qslPreview();
};
// the preview is drawn by the Pi exactly as the card will be; the two boxes
// over it are the drag handles
function qslPreview() {
  clearTimeout(qslState.timer);
  qslState.timer = setTimeout(async () => {
    try {
      const r = await api("/api/qsl/preview", { ...qslBody(), width: 900 });
      $("qsl-prev-img").src = "data:image/jpeg;base64," + r.jpeg;
      qslState.boxes = r.boxes;
      qslBoxes();
    } catch { /* toast */ }
  }, 250);
}
function qslBoxes() {
  const b = qslState.boxes;
  if (!b) return;
  for (const el of document.querySelectorAll(".qsl-box")) {
    el.hidden = !b[el.dataset.k];                      // no note: no box
    if (!b[el.dataset.k]) continue;
    const [x, y, w, h] = b[el.dataset.k];
    Object.assign(el.style, { left: x * 100 + "%", top: y * 100 + "%", width: w * 100 + "%", height: h * 100 + "%" });
  }
}
for (const el of document.querySelectorAll(".qsl-box")) {
  el.addEventListener("pointerdown", (ev) => {
    if (!qslState.boxes?.[el.dataset.k]) return;
    ev.preventDefault();
    el.setPointerCapture(ev.pointerId);
    const R = $("qsl-preview").getBoundingClientRect(), k = el.dataset.k, box = qslState.boxes[k];
    const sx = ev.clientX, sy = ev.clientY, [x0, y0, w, h] = box;
    el.classList.add("drag");
    const move = (e) => {
      box[0] = Math.max(0, Math.min(1 - w, x0 + (e.clientX - sx) / R.width));
      box[1] = Math.max(0, Math.min(1 - h, y0 + (e.clientY - sy) / R.height));
      qslBoxes();
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.classList.remove("drag");
      qslState["pos_" + k] = [+box[0].toFixed(4), +box[1].toFixed(4)];
      qslPreview();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up, { once: true });
    el.addEventListener("pointercancel", up, { once: true });
  });
}
for (const id of ["qsl-op", "qsl-qth", "qsl-rig", "qsl-pwr", "qsl-ant", "qsl-text", "qsl-note"]) $(id).addEventListener("input", qslPreview);
for (const el of document.querySelectorAll(".qsl-color")) el.addEventListener("input", qslPreview);
for (const b of document.querySelectorAll(".qsl-color-def"))
  b.onclick = () => { const el = $(b.dataset.for); el.value = el.dataset.def; qslPreview(); };
async function qslSave(quiet) {
  const c = await api("/api/qsl/config", qslBody());
  showQslAuto(c.auto);
  $("qsl-pass").value = "";
  $("qsl-pass").placeholder = c.password_set ? "saved — empty keeps it" : "";
  if (!quiet) toast("QSL settings saved.");
  return c;
}
$("qsl-save").onclick = () => qslSave(false).catch(() => {});
// the whole mail as the recipient sees it, from the form as it stands
$("qsl-mail-preview").onclick = async () => {
  const win = window.open("", "_blank");            // opened on the click: no popup block
  try {
    const r = await fetch("/api/qsl/mail-preview", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(qslBody()) });
    const html = await r.text();
    if (!r.ok) throw new Error((() => { try { return JSON.parse(html).detail; } catch { return r.statusText; } })());
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    if (win) win.location = url; else window.open(url, "_blank");
  } catch (e) { if (win) win.close(); toast("Mail preview: " + e.message, true); }
};
$("qsl-smtp-test").onclick = async () => {
  setStatusLine("qsl-smtp-status", null, "connecting …");
  try {
    await qslSave(true);
    const r = await api("/api/qsl/smtp-test", {});
    setStatusLine("qsl-smtp-status", r.ok, (r.ok ? "✓ " : "✗ ") + r.message);
  } catch (e) { setStatusLine("qsl-smtp-status", false, "✗ " + e.message); }
};
$("qsl-test-send").onclick = async () => {
  const to = $("qsl-test-to").value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) { setStatusLine("qsl-test-status", false, "✗ enter a test recipient"); return; }
  if (!confirm(`Send a test QSL card (sample QSO with DL1ABC) to ${to}?`)) return;
  setStatusLine("qsl-test-status", null, "sending …");
  try {
    await qslSave(true);
    const r = await api("/api/qsl/send", { to });
    setStatusLine("qsl-test-status", true, "✓ " + r.message);
  } catch (e) { setStatusLine("qsl-test-status", false, "✗ " + e.message); }
};

// ---------------------------------------------------------------- peak hold
// A white tick at the highest recent value: held 1.5 s, then falls ~25 %/s —
// how a hardware meter's peak memory behaves.
function peakHold(bar) {
  const pk = document.createElement("b");
  pk.className = "pk";
  bar.appendChild(pk);
  let peak = 0, at = 0, last = performance.now();
  return {
    set(pct) {
      const now = performance.now();
      if (pct >= peak) { peak = pct; at = now; }
      else if (now - at > 1500) peak = Math.max(pct, peak - (now - last) / 1000 * 25);
      last = now;
      pk.style.left = `calc(${peak.toFixed(1)}% - 1px)`;
    },
  };
}
const lvlPeak = peakHold($("lvl-bar").parentElement);

// ---------------------------------------------------------------- memories 1-20 (PTT panel)
const MEM_KEYS = 32;                     // 16 per side, 2 × 8
let mems = [];
(function buildMemKeys() {
  for (let ch = 1; ch <= MEM_KEYS; ch++) {
    const b = document.createElement("button");
    b.className = "qbtn empty";
    b.dataset.ch = ch;
    b.innerHTML = `M${ch}<small>—</small>`;
    b.title = `M${ch}: click = recall, hold 3 s = store VFO A here`;
    let holdTimer = null, held = false;
    b.addEventListener("pointerdown", () => {
      held = false;
      b.classList.add("holding");
      holdTimer = setTimeout(async () => {
        held = true;
        b.classList.remove("holding");
        await memoryStore(ch);
      }, 3000);
    });
    const cancel = () => { clearTimeout(holdTimer); b.classList.remove("holding"); };
    for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, cancel);
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    b.onclick = async () => {
      if (held) { held = false; return; }        // the long press already stored
      if (b.classList.contains("empty")) return;
      try {
        const m = await api("/api/memory/recall", { channel: ch });
        toast(`M${ch} → VFO A: ${(m.freq_hz / 1e6).toFixed(3)} MHz ${m.mode}` +
          (m.split ? ` · split, TX ${(m.vfo_b_hz / 1e6).toFixed(3)} MHz` : m.vfo_b_hz ? ` · VFO B ${(m.vfo_b_hz / 1e6).toFixed(3)}` : ""));
      } catch { /* toast */ }
    };
    (ch <= MEM_KEYS / 2 ? $("quick-mem") : $("quick-mem2")).appendChild(b);
  }
})();
// Memory set: long press stores VFO A (frequency + mode) into the channel (MW, read back)
async function memoryStore(ch) {
  const v = radio.vfo;
  if (!v?.freq_hz) { toast("Radio not connected", true); return; }
  const m = mems.find((x) => x.channel === ch);
  const desc = `${(v.freq_hz / 1e6).toFixed(3)} MHz ${v.mode}`;
  if (m && !m.empty && !(m.freq_hz === v.freq_hz && m.mode === v.mode) &&
      !(await ask(`M${ch} holds ${(m.freq_hz / 1e6).toFixed(3)} MHz ${m.mode}. Overwrite it with ${desc}?`,
                  { title: `Overwrite M${ch}?`, yes: "OVERWRITE", danger: true }))) return;
  try {
    await api("/api/memory/write", { channel: ch, freq_hz: v.freq_hz, mode: v.mode });
    toast(`M${ch} set: ${desc}`);
    loadMemories();
  } catch { /* toast */ }
}
async function loadMemories(tries = 3) {
  try { mems = await api(`/api/memories?start=1&end=${MEM_KEYS}`); }
  catch {
    // measured on a cold rig: it identifies itself before it answers every MR,
    // so one failed read is not an empty memory bank
    if (tries > 1) setTimeout(() => loadMemories(tries - 1), 1500);
    return;
  }
  for (const m of mems) {
    const b = document.querySelector(`.qbtn[data-ch="${m.channel}"]`);
    if (!b) continue;
    b.classList.toggle("empty", !!m.empty);
    const sub = m.label ? esc(m.label) : m.empty ? "empty" : esc(m.mode);
    b.innerHTML = m.empty ? `M${m.channel}<small>${sub}</small>`
      : `M${m.channel} ${(m.freq_hz / 1e6).toFixed(3)}<small>${sub}</small>`;
    b.title = m.empty ? `Memory ${m.channel} is empty` : `Memory ${m.channel} → VFO A: ${(m.freq_hz / 1e6).toFixed(6)} MHz ${m.mode}` +
      (m.vfo_b_hz ? ` · VFO B ${(m.vfo_b_hz / 1e6).toFixed(6)} MHz` : "") + (m.split ? " · SPLIT (TX on B)" : "") +
      (m.ctcss ? ` · CTCSS ${m.ctcss === 2 ? "ENC" : "TSQ"} ${ctcssHz(m.tone)}` : "") + "\nclick = recall, hold 3 s = store VFO A here";
  }
  if (radio.vfo) highlightMem(radio.vfo);
}
function highlightMem(v) {
  for (const m of mems) {
    const b = document.querySelector(`.qbtn[data-ch="${m.channel}"]`);
    if (b) b.classList.toggle("active", !m.empty && m.freq_hz === v.freq_hz && m.mode === v.mode);
  }
}

// DIGI strip: RX level on the Pi — software gain after the codec (the radio is not touched)
(function rxLevel() {
  const el = $("rx-level"); let timer;
  const fmt = (v) => `${v > 0 ? "+" : ""}${(+v).toFixed(0)} dB`;
  const show = (v) => { el.value = v; $("rx-level-val").textContent = fmt(v); };
  api("/api/audio/rxlevel").then((r) => show(r.db)).catch(() => {});
  el.addEventListener("input", () => {
    $("rx-level-val").textContent = fmt(el.value);
    clearTimeout(timer);
    timer = setTimeout(() => api("/api/audio/rxlevel", { db: +el.value }).catch(() => {}), 200);
  });
  el.addEventListener("dblclick", () => { show(0); api("/api/audio/rxlevel", { db: 0 }).catch(() => {}); });
})();

// Default memory plan, 32 keys (Diamond CP6 bands 80/40/20/15/10/6 m), one band per key row:
// left keys SSB | CW (IARU R1 QRP centres = usual calling frequencies; 6 m: SSB/CW calling),
// right keys FT8 | FT4. Rows 7-8: 10 m / 6 m FM, 10 m repeater (split, input −100 kHz), SSTV;
// IARU R1 emergency centres. [channel, Hz, mode, label, extra]
const DEFAULT_MEMS = [
  [1, 3690000, "LSB", "SSB 80m"], [2, 3560000, "CW", "CW 80m"],
  [3, 7090000, "LSB", "SSB 40m"], [4, 7030000, "CW", "CW 40m"],
  [5, 14285000, "USB", "SSB 20m"], [6, 14060000, "CW", "CW 20m"],
  [7, 21285000, "USB", "SSB 15m"], [8, 21060000, "CW", "CW 15m"],
  [9, 28360000, "USB", "SSB 10m"], [10, 28060000, "CW", "CW 10m"],
  [11, 50150000, "USB", "SSB 6m"], [12, 50090000, "CW", "CW 6m"],
  [13, 29600000, "FM", "FM 10m"], [14, 29640000, "FM-N", "RPT 10m", { split: true, vfo_b_hz: 29540000 }],
  [15, 51510000, "FM", "FM 6m"], [16, 14230000, "USB", "SSTV 20m"],
  [17, 3573000, "DATA-U", "FT8 80m"], [18, 3575000, "DATA-U", "FT4 80m"],
  [19, 7074000, "DATA-U", "FT8 40m"], [20, 7047500, "DATA-U", "FT4 40m"],
  [21, 14074000, "DATA-U", "FT8 20m"], [22, 14080000, "DATA-U", "FT4 20m"],
  [23, 21074000, "DATA-U", "FT8 15m"], [24, 21140000, "DATA-U", "FT4 15m"],
  [25, 28074000, "DATA-U", "FT8 10m"], [26, 28180000, "DATA-U", "FT4 10m"],
  [27, 50313000, "DATA-U", "FT8 6m"], [28, 50318000, "DATA-U", "FT4 6m"],
  [29, 3760000, "LSB", "EMCOM 80m"], [30, 7110000, "LSB", "EMCOM 40m"],
  [31, 14300000, "USB", "EMCOM 20m"], [32, 21360000, "USB", "EMCOM 15m"]];
$("mem-defaults").onclick = async () => {
  if (!(await ask("M1-M32 are replaced by the default plan: SSB/CW calling frequencies, FT8/FT4, FM, "
                  + "repeater, SSTV and the IARU R1 emergency centres for 80/40/20/15/10/6 m.",
                  { title: "Overwrite all 32 memories?", yes: "OVERWRITE ALL", danger: true }))) return;
  const b = $("mem-defaults");
  b.disabled = true;
  let ok = 0;
  for (const [channel, freq_hz, mode, label, x] of DEFAULT_MEMS) {
    $("mem-status").textContent = `writing M${channel} …`;
    const body = { channel, freq_hz, mode, label, split: !!x?.split, vfo_b_hz: x?.vfo_b_hz || 0 };
    if (mode.startsWith("FM")) Object.assign(body, { ctcss: 0, tone: 8 });
    try { await api("/api/memory/write", body); ok++; } catch { break; }
  }
  b.disabled = false;
  toast(ok === DEFAULT_MEMS.length ? "M1-M32 set to the default plan" : `Stopped after ${ok} of ${DEFAULT_MEMS.length} memories`, ok !== DEFAULT_MEMS.length);
  loadMemEditor();
  loadMemories();
};

// FLT / IPO / R.FLT / AGC in the VFO title bar: click = next value (the LCD shows the state)
function showHeadQuick() {}
function headQuick(id, values, current, send) {
  const next = values[(values.indexOf(current) + 1) % values.length];
  send(next).then(() => toast(`${$(id).textContent.trim()} → ${next}`)).catch(() => {});
}
// the CLAR group: ON switches the RX clarifier, CLR and a double-click on the
// slider return the offset to 0
$("clar-rx").onclick = () => {
  const on = !$("clar-rx").classList.contains("on");
  clarLit(on);
  api("/api/clar", { on }).catch(() => { touched.delete("clar-rx"); });
};
const clarZero = () => {
  touched.set("clar-off", Date.now());
  $("clar-off").value = 0;
  $("clar-off-val").textContent = fmtClar(0);
  api("/api/clar/clear", {}).catch(() => {});
};
$("clar-zero").onclick = clarZero;
$("clar-off").addEventListener("dblclick", clarZero);
$("hq-flt").onclick = () => headQuick("hq-flt", ["THRU", "VRF"], radio.vrf ? "VRF" : "THRU",
  (v) => api("/api/vrf", { on: v === "VRF" }));
$("hq-ipo").onclick = () => {
  const names = Object.values(meta?.preamp || {}), byName = Object.fromEntries(Object.entries(meta?.preamp || {}).map(([k, v]) => [v, +k]));
  headQuick("hq-ipo", names, radio.preamp, (v) => api("/api/preamp", { level: byName[v] }));
};
$("hq-rflt").onclick = () => headQuick("hq-rflt", meta?.roofing || [], (radio.roofing || "").replace(/^AUTO-.*/, "AUTO"),
  (v) => api("/api/roofing", { name: v }));
$("hq-agc").onclick = () => headQuick("hq-agc", meta?.agc || [], (radio.agc || "").replace(/^AUTO-.*/, "AUTO"),
  (v) => api("/api/agc", { name: v }));

// LCD signal path: every value is a fixed cell, only the active ones light up
function litCells(id, values) {
  for (const c of $(id).children) c.classList.toggle("on", values.includes(c.dataset.v));
}

// LCD mode lamps (fixed, lit — never rewritten), as on the FT-950 display
const MODE_LAMPS = {
  LSB: ["LSB"], USB: ["USB"], CW: ["CW"], "CW-R": ["CW", "REV"], AM: ["AM"], "AM-N": ["AM"],
  FM: ["FM"], "FM-N": ["FM"], "RTTY-L": ["RTTY", "LSB"], "RTTY-U": ["RTTY", "USB"],
  "DATA-L": ["PKT", "LSB"], "DATA-U": ["PKT", "USB"], "PKT-FM": ["PKT", "FM"],
};
function showModeLamps(mode) {
  const lit = MODE_LAMPS[mode] || [];
  for (const l of $("mode-lamps").children) l.classList.toggle("on", lit.includes(l.dataset.m));
  $("mode-lamps").title = `Mode: ${mode || "—"}`;
}

// CTCSS next to the mode row (CT mode, CN tone number; the radio makes the tone)
function showCtcss(mode, tone) {
  if (Date.now() - (touched.get("ctcss") || 0) < 2000) return;
  if (mode != null) $("ctcss-mode").value = String(mode);
  if (tone != null && $("ctcss-tone").options.length) $("ctcss-tone").value = String(tone);
  $("ctcss-mode").closest(".ctcss").classList.toggle("on", !!mode);
}
api("/api/ctcss/tones").then((tones) => {
  $("ctcss-tone").innerHTML = tones.map((hz, i) => `<option value="${i}">${hz.toFixed(1)} Hz</option>`).join("");
  if (radio.ctcss_tone != null) $("ctcss-tone").value = String(radio.ctcss_tone);
}).catch(() => {});
for (const [id, key] of [["ctcss-mode", "mode"], ["ctcss-tone", "tone"]]) {
  $(id).onchange = async (e) => {
    touched.set("ctcss", Date.now());
    $("ctcss-mode").closest(".ctcss").classList.toggle("on", $("ctcss-mode").value !== "0");
    try { await api("/api/ctcss", { [key]: +e.target.value }); } catch { touched.delete("ctcss"); }
  };
}

// Settings ▸ Memories: edit what the quick keys hold (radio channel + local name)
let memModes = null, ctcssTones = null;
const ctcssHz = (i) => (ctcssTones?.[i] != null ? `${ctcssTones[i].toFixed(1)} Hz` : `tone ${i}`);
async function loadMemEditor() {
  $("mem-status").textContent = "reading …";
  try {
    memModes ??= await api("/api/memory/modes");
    ctcssTones ??= await api("/api/ctcss/tones");
    await loadMemories();
  } catch (e) { $("mem-status").textContent = e.message; return; }
  const list = $("mem-list");
  list.innerHTML = `<div class="mem-row mem-head"><span>CH</span><span>MHz</span><span>MODE</span><span>CTCSS</span><span>TONE</span>
    <span>SPLIT</span><span>VFO B</span><span>NAME</span><span></span><span></span></div>`;
  for (const m of mems) {
    const row = document.createElement("div");
    row.className = "mem-row" + (m.empty ? " empty" : "");
    const opts = ["", ...memModes].map((x) => `<option${x === (m.empty ? "" : m.mode) ? " selected" : ""}>${x}</option>`).join("");
    const ct = m.empty ? 0 : m.ctcss, tn = m.empty ? 8 : m.tone;
    const ctOpts = [[0, "OFF"], [2, "ENC"], [1, "TSQ"]].map(([v, t]) => `<option value="${v}"${v === ct ? " selected" : ""}>${t}</option>`).join("");
    const toneOpts = (ctcssTones || []).map((hz, i) => `<option value="${i}"${i === tn ? " selected" : ""}>${hz.toFixed(1)}</option>`).join("");
    row.innerHTML = `<span class="mn">M${m.channel}</span>
      <input class="mf" inputmode="decimal" placeholder="MHz" title="Frequency in MHz" value="${m.empty ? "" : (m.freq_hz / 1e6).toFixed(6)}">
      <select class="mm" title="Mode">${opts}</select>
      <select class="mc" title="CTCSS, stored in the radio's memory and set on recall in FM: ENC = send the tone, TSQ = send and open the squelch only on it">${ctOpts}</select>
      <select class="mt" title="CTCSS tone (Hz)">${toneOpts}</select>
      <label class="ms" title="Split: transmit on VFO B (stored here on the Pi — the radio's memories have no split)"><input type="checkbox"${m.split ? " checked" : ""}></label>
      <input class="mb" inputmode="decimal" placeholder="—" title="VFO B in MHz, set on recall (A's mode; stored here on the Pi). Empty = VFO B is left alone" value="${m.vfo_b_hz ? (m.vfo_b_hz / 1e6).toFixed(6) : ""}">
      <input class="ml" maxlength="12" placeholder="name" title="Shown on the key; stored here, not in the radio" value="${esc(m.label)}">
      <button class="mv" title="Fill in VFO A's frequency and mode, VFO B and split">◀ VFO</button>
      <button class="mw" title="Write to the radio">WRITE</button>`;
    const q = (c) => row.querySelector(c);
    const [f, md, lb, mc, mt, ms, mb] = [q(".mf"), q(".mm"), q(".ml"), q(".mc"), q(".mt"), q(".ms input"), q(".mb")];
    const mhz = (el) => Math.round(parseFloat(el.value.replace(",", ".")) * 1e6);
    const hz = () => mhz(f);
    const bHz = () => (mb.value.trim() ? mhz(mb) : 0);
    const ctcssChanged = () => !m.empty && (+mc.value !== m.ctcss || +mt.value !== m.tone);
    const radioChanged = () => ctcssChanged() || !(m.empty ? !f.value && !md.value : hz() === m.freq_hz && md.value === m.mode);
    const extraChanged = () => ms.checked !== !!m.split || bHz() !== (m.vfo_b_hz || 0);
    const mark = () => {
      mt.disabled = mc.value === "0";
      row.classList.toggle("changed", radioChanged() || extraChanged() || lb.value.trim() !== (m.label || ""));
    };
    mt.disabled = mc.value === "0";
    for (const el of [f, md, lb, mc, mt, ms, mb]) { el.oninput = mark; el.onchange = mark; }
    lb.onkeydown = f.onkeydown = mb.onkeydown = (e) => { if (e.key === "Enter") q(".mw").click(); };
    q(".mv").onclick = () => {
      const v = radio.vfo;
      if (!v) return;
      f.value = (v.freq_hz / 1e6).toFixed(6);
      md.value = memModes.includes(v.mode) ? v.mode : "";
      if (radio.other) {
        ms.checked = radio.rx_vfo !== radio.tx_vfo;
        mb.value = ms.checked ? (radio.other.freq_hz / 1e6).toFixed(6) : "";
      }
      mark();
    };
    q(".mw").onclick = async () => {
      const body = { channel: m.channel };
      if (radioChanged()) {
        if (!(hz() >= 30000 && hz() <= 56e6) || !md.value) { toast(`M${m.channel}: frequency (0.03-56 MHz) and mode needed`, true); return; }
        Object.assign(body, { freq_hz: hz(), mode: md.value, ctcss: +mc.value, tone: +mt.value });
      }
      if (extraChanged()) {
        const b = bHz();
        if (b && !(b >= 30000 && b <= 56e6)) { toast(`M${m.channel}: VFO B 0.03-56 MHz or empty`, true); return; }
        if (ms.checked && !b) { toast(`M${m.channel}: split needs a VFO B frequency`, true); return; }
        Object.assign(body, { split: ms.checked, vfo_b_hz: b });
      }
      if (lb.value.trim() !== (m.label || "")) body.label = lb.value.trim();
      row.classList.add("busy");
      try {
        await api("/api/memory/write", body);
        toast(`M${m.channel} saved`);
        await loadMemEditor();
        loadMemories();
      } catch { row.classList.remove("busy"); }
    };
    list.appendChild(row);
  }
  $("mem-status").textContent = `${mems.filter((m) => !m.empty).length} of ${mems.length} channels in use`;
}

// ---------------------------------------------------------------- PTT (as TM-V71 Remote)
const pttBtn = $("ptt"), lockBtn = $("ptt-lock");
let keyed = false, pttLock = false, leaseTimer = null, pttSince = 0;
const VOICE_MAX_S = 180;
function pttTimerTick() {
  if (!keyed) return;
  const s = (Date.now() - pttSince) / 1000;
  $("ptt-timer").textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  pttBtn.style.setProperty("--sweep", Math.min(360, s / VOICE_MAX_S * 360).toFixed(1));
  requestAnimationFrame(pttTimerTick);
}
function showKeyed(on) {
  pttBtn.classList.toggle("tx", on);
  if (on && !keyed) { pttSince = Date.now(); keyed = true; requestAnimationFrame(pttTimerTick); }
  if (!on) { keyed = false; $("ptt-timer").textContent = "00:00"; pttBtn.style.setProperty("--sweep", 0); }
  micGate();
}
async function key(on) {
  if (on && !audioUp()) { toast("Connect audio first (CONNECT) — no PTT without a microphone", true); return; }
  if (on === keyed) return;
  clearInterval(leaseTimer);
  if (on) {
    showKeyed(true);
    try { await api("/api/ptt", { on: true, peer: myPeer }); }
    catch { showKeyed(false); setLock(false); return; }
    // the backend releases PTT if this keep-alive stops for 2.5 s
    leaseTimer = setInterval(() => api("/api/ptt", { on: true, peer: myPeer }).catch(() => { clearInterval(leaseTimer); showKeyed(false); setLock(false); }), 1000);
  } else {
    showKeyed(false);
    try { await api("/api/ptt", { on: false }); } catch { /* toast */ }
  }
}
function setLock(on) {
  pttLock = on;
  lockBtn.classList.toggle("locked", on);
  lockBtn.setAttribute("aria-pressed", String(on));
  lockBtn.textContent = on ? "PTT-LOCK · ON" : "PTT-LOCK";
}
lockBtn.onclick = () => { const on = !pttLock; if (on && !audioUp()) { key(true); return; } setLock(on); key(on); };
pttBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); pttBtn.setPointerCapture(e.pointerId); key(true); });
for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) pttBtn.addEventListener(ev, () => { if (!pttLock) key(false); });
pttBtn.addEventListener("contextmenu", (e) => e.preventDefault());
const typing = () => /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName) || modal.classList.contains("open");
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !e.repeat && !typing()) { e.preventDefault(); key(true); }
});
window.addEventListener("keyup", (e) => {
  if (e.code !== "Space" || typing()) return;
  e.preventDefault();
  if (!pttLock) key(false);
});
// leaving the page must never leave the radio keyed
for (const ev of ["blur", "pagehide"]) window.addEventListener(ev, () => { if (keyed && !pttLock) key(false); });
document.addEventListener("visibilitychange", () => { if (document.hidden && keyed) { setLock(false); key(false); } });
function showRoger(on) {
  $("btn-roger").classList.toggle("on", !!on);
  $("btn-roger").setAttribute("aria-pressed", String(!!on));
}
$("btn-roger").onclick = async () => {
  try { showRoger((await api("/api/audio/voice", { roger: !$("btn-roger").classList.contains("on") })).roger); } catch { /* toast */ }
};
// 1750 Hz tone call (FM repeaters), as TM-V71 Remote: the button arms the tone,
// PTT sends it instead of the microphone, releasing PTT disarms it (the level
// stream reports the state, so the button follows on its own)
let t1750At = 0;
function show1750(on) {
  $("btn-1750").classList.toggle("on", !!on);
  $("btn-1750").setAttribute("aria-pressed", String(!!on));
}
$("btn-1750").onclick = async () => {
  const want = !$("btn-1750").classList.contains("on");
  t1750At = Date.now(); show1750(want);
  try { show1750((await api("/api/tx/tone1750", { on: want })).tone_1750); }
  catch { show1750(false); }
};

// ---------------------------------------------------------------- audio: WebRTC / Opus (as TM-V71 Remote)
let pc = null, micStream = null, statsTimer = null, lastStats = null, myPeer = null;
const audioUp = () => !!pc && pc.connectionState === "connected" && !!micStream;
// the microphone stays muted (silence over WebRTC) unless this browser is
// transmitting or running the mic test
let micOpenForTest = false;
function micGate() {
  const open = keyed || micOpenForTest;
  if (micStream) for (const tr of micStream.getAudioTracks()) tr.enabled = open;
}
function setAudioUi(state) {
  const b = $("audio-toggle");
  b.classList.toggle("connected", state === "up");
  b.classList.toggle("busy", state === "busy");
  b.textContent = state === "up" ? "DISCONNECT" : state === "busy" ? "CONNECTING …" : "CONNECT";
  $("audio-stat").textContent = state === "up" ? (micStream ? "" : "RX only (no microphone)") : "";
  pttBtn.disabled = state !== "up" || !micStream;
  lockBtn.disabled = pttBtn.disabled;
}
// The browser's Opus encoder follows the answer's maxaveragebitrate: without it
// Chrome sends the mic at ~14-32 kbit/s, which cuts the treble (muffled voice,
// also in MIC TEST). 64 kbit/s mono keeps the full voice band.
function opusHiFi(sdp) {
  const pt = (sdp.match(/a=rtpmap:(\d+) opus\/48000/i) || [])[1];
  if (!pt) return sdp;
  const want = "maxaveragebitrate=64000;stereo=0;useinbandfec=1";
  const re = new RegExp(`a=fmtp:${pt} ([^\r\n]*)`);
  if (re.test(sdp)) {
    return sdp.replace(re, (m, p) => `a=fmtp:${pt} ` +
      p.split(";").filter((kv) => !/^(maxaveragebitrate|stereo|useinbandfec)=/.test(kv.trim())).concat(want).join(";"));
  }
  return sdp.replace(new RegExp(`(a=rtpmap:${pt} opus\/48000[^\r\n]*\r?\n)`, "i"), `$1a=fmtp:${pt} ${want}\r\n`);
}
// Microphone, as TM-V71 Remote takes it (measured there):
//  • Desktop: leave echo cancellation / noise suppression / auto gain at the
//    browser default. Forcing them off makes the browser (macOS, all browsers)
//    reconfigure the input and drop the level by ~40 dB — measured here as
//    speech at −72 dBFS on the Pi, a near-silent, muffled MIC TEST.
//  • Android / installed PWA on a phone: force them off, or a Bluetooth
//    headset switches to mono HFP and playback leaves the headset.
//  • Prefer a built-in (non-Bluetooth) input: a headset microphone runs on
//    narrow-band HFP (8/16 kHz) and sounds dull.
// localStorage "ft950.micMode" = "auto" | "off" overrides the default.
const isTouchMac = () => /Mac/i.test(navigator.platform || navigator.userAgent || "") && (navigator.maxTouchPoints || 0) > 1;
const isIos = () => /iPhone|iPad|iPod/i.test(navigator.userAgent || "") || isTouchMac();
const isMobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "") || isTouchMac()
  || window.matchMedia("(display-mode: standalone)").matches;
function micMode() {
  try { const v = localStorage.getItem("ft950.micMode"); if (v === "auto" || v === "off") return v; } catch { /* default */ }
  return isMobile() && !isIos() ? "off" : "auto";
}
async function pickNonBtMicId() {
  try {
    const ins = (await navigator.mediaDevices.enumerateDevices())
      .filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default");
    const isBt = (l) => /bluetooth|headset|hands?-?free|hfp|sco|airpod|buds|wh-|wf-/i.test(l || "");
    const builtin = ins.find((d) => /built|internal|phone|handset|mic|mikrofon/i.test(d.label) && !isBt(d.label));
    const nonBt = builtin || ins.find((d) => d.label && !isBt(d.label));
    return nonBt ? nonBt.deviceId : null;
  } catch { return null; }
}
async function captureMic() {
  const base = micMode() === "off"
    ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 }
    : { channelCount: 1 };
  let id = await pickNonBtMicId();                 // known once permission was given
  let stream = await navigator.mediaDevices.getUserMedia({ audio: id ? { ...base, deviceId: { exact: id } } : base });
  if (!id) {                                       // first run: labels exist now — switch off a headset mic
    const id2 = await pickNonBtMicId(), cur = stream.getAudioTracks()[0]?.getSettings?.().deviceId;
    if (id2 && id2 !== cur) {
      stream.getTracks().forEach((t) => t.stop());
      stream = await navigator.mediaDevices.getUserMedia({ audio: { ...base, deviceId: { exact: id2 } } });
    }
  }
  return stream;
}
async function audioConnect() {
  specStart();                                 // AudioContext needs the click's user gesture
  setAudioUi("busy");
  try {
    try {
      micStream = await captureMic();
    } catch (e) {
      micStream = null;
      toast("No microphone (" + e.name + ") — receive only. The microphone needs HTTPS and permission in the browser.", true);
    }
    pc = new RTCPeerConnection();
    if (micStream) specAttach("mic", micStream);
    micGate();
    if (micStream) for (const tr of micStream.getAudioTracks()) pc.addTrack(tr, micStream);
    else pc.addTransceiver("audio", { direction: "recvonly" });
    pc.ontrack = (e) => {
      const st = e.streams[0] || new MediaStream([e.track]);
      $("rx-audio").srcObject = st; $("rx-audio").play().catch(() => {});
      specAttach("rx", st);
    };
    pc.onconnectionstatechange = () => {
      if (pc?.connectionState === "connected") setAudioUi("up");
      if (["failed", "closed"].includes(pc?.connectionState)) { audioDisconnect(); toast("Audio connection lost", true); }
    };
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((res) => {               // non-trickle: wait for ICE gathering
      if (pc.iceGatheringState === "complete") return res();
      const t = setTimeout(res, 3000);
      pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); res(); } });
    });
    const ans = await api("/api/webrtc/offer", { sdp: pc.localDescription.sdp, type: pc.localDescription.type });
    myPeer = ans.peer;                         // names this browser's mic for PTT
    await pc.setRemoteDescription({ sdp: opusHiFi(ans.sdp), type: ans.type });
    statsTimer = setInterval(updateRate, 1000);
  } catch (e) {
    audioDisconnect();
    toast("Audio: " + e.message, true);
  }
}
function audioDisconnect() {
  if (keyed) { setLock(false); key(false); }
  if ($("mic-test").checked) setMicTest(false);
  clearInterval(statsTimer);
  lastStats = null;
  $("graph-bytes").textContent = "";
  if (pc) { try { pc.close(); } catch { /* closed */ } pc = null; }
  myPeer = null;
  if (micStream) { for (const tr of micStream.getTracks()) tr.stop(); micStream = null; }
  $("rx-audio").srcObject = null;
  specStop();
  setAudioUi("down");
}
$("audio-toggle").onclick = () => (pc ? audioDisconnect() : audioConnect());
// MUTE (until pressed again) and DROP (only the current over) — as TM-V71 Remote
let rxMuted = false, dropOn = false, dropQuietSince = 0, dropRef = -120, dropAt = 0, rxLevelNow = -120;
function applyRxMute() { $("rx-audio").muted = rxMuted || dropOn; }
$("rx-mute").onclick = () => {
  rxMuted = !rxMuted;
  $("rx-mute").classList.toggle("armed", rxMuted);
  $("rx-mute").setAttribute("aria-pressed", String(rxMuted));
  $("rx-mute").querySelector(".pm-lbl").textContent = rxMuted ? "MUTED" : "MUTE";   // the icon stays
  applyRxMute();
  threeToneChime(rxMuted);                 // muting = descending, release = ascending
};
function setDrop(on, chime = false) {
  dropOn = on;
  dropQuietSince = 0;
  dropRef = rxLevelNow;                   // the over's level when DROP was pressed
  dropAt = performance.now();
  $("sq-drop").classList.toggle("armed", on);
  $("sq-drop").setAttribute("aria-pressed", String(on));
  applyRxMute();
  if (chime) threeToneChime(false);
}
$("sq-drop").onclick = () => setDrop(!dropOn);
// called with every RX level (10 Hz): lift DROP when the station stops
function dropWatch(rxDb) {
  rxLevelNow = rxDb;
  if (!dropOn) return;
  const now = performance.now();
  if (radio.busy === false || now - dropAt > 60000) { setDrop(false, true); return; }   // squelch closed / 60 s cap
  // relative: on SSB the squelch is usually open and the noise floor varies,
  // so "over ended" = 8 dB below the level at the press, for 3 s
  if (rxDb > dropRef - 8) { dropQuietSince = 0; return; }           // still signal
  if (!dropQuietSince) dropQuietSince = now;
  else if (now - dropQuietSince > 3000) setDrop(false, true);        // 3 s without signal
}
// three-tone chime (as TM-V71 Remote), made in the browser so it can never be
// transmitted: down = muting, up = released
let chimeCtx = null;
function threeToneChime(down = false) {
  try {
    chimeCtx = chimeCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (chimeCtx.state === "suspended") chimeCtx.resume();
    const t0 = chimeCtx.currentTime + 0.02, notes = [659.3, 880.0, 1174.7];   // e5 · a5 · d6
    (down ? [...notes].reverse() : notes).forEach((f, i) => {
      const o = chimeCtx.createOscillator(), g = chimeCtx.createGain(), t = t0 + i * 0.11;
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.10);
      o.connect(g).connect(chimeCtx.destination);
      o.start(t); o.stop(t + 0.12);
    });
  } catch { /* no audio context */ }
}
async function updateRate() {
  if (!pc) return;
  const st = await pc.getStats();
  let rx = 0, tx = 0;
  st.forEach((r) => {
    if (r.type === "inbound-rtp" && r.kind === "audio") rx = r.bytesReceived;
    if (r.type === "outbound-rtp" && r.kind === "audio") tx = r.bytesSent;
  });
  const now = performance.now();
  if (lastStats) {
    const dt = (now - lastStats.t) / 1000;
    const k = (b, a) => ((b - a) * 8 / 1000 / dt).toFixed(0);
    $("graph-bytes").innerHTML = `<span class="gb-rx">↓ ${k(rx, lastStats.rx)} kbit/s</span><span class="gb-tx">↑ ${k(tx, lastStats.tx)} kbit/s</span>`;
  }
  lastStats = { t: now, rx, tx };
}
const fillPct = (el) => el.style.setProperty("--gpct", ((el.value - (el.min || 0)) / ((el.max || 100) - (el.min || 0)) * 100) + "%");
// Every slider keeps its fill (--gpct, TM-V71 look) in step with its value: on
// input, and also when the page sets .value itself (radio status, settings
// loaded) - that fires no event, so .value is wrapped on each slider.
(() => {
  const VAL = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  const hook = (el) => {
    if (el.dataset.fill) return;
    el.dataset.fill = "1";
    Object.defineProperty(el, "value", { configurable: true,
      get() { return VAL.get.call(this); },
      set(v) { VAL.set.call(this, v); fillPct(this); } });
    fillPct(el);
  };
  const scan = (root) => root.querySelectorAll?.('input[type="range"]').forEach(hook);
  document.addEventListener("input", (e) => { if (e.target.type === "range") fillPct(e.target); }, true);
  scan(document);
  // sliders built later (Settings ▸ Audio menus …)
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) {
    if (n.nodeType !== 1) continue;
    if (n.matches?.('input[type="range"]')) hook(n); else scan(n);
  } }).observe(document.body, { childList: true, subtree: true });
})();
function gainSlider(id, fmt, key2) {
  const el = $(id); let t2;
  el.addEventListener("input", () => {
    fillPct(el);
    touched.set(id, Date.now());
    $(id + "-val").textContent = fmt(+el.value);
    clearTimeout(t2);
    t2 = setTimeout(() => api("/api/audio/voice", { [key2]: +el.value }).catch(() => {}), 200);
  });
  return (v) => { if (Date.now() - (touched.get(id) || 0) > 1500) { el.value = v; $(id + "-val").textContent = fmt(v); fillPct(el); } };
}
const setRxGain = gainSlider("rx-gain", (v) => v + "×", "rx_gain");
const setTxGain = gainSlider("tx-gain", (v) => v.toFixed(1) + "×", "tx_gain");
const setTxBuf = gainSlider("tx-buffer", (v) => v + " ms", "tx_buffer_ms");
const setTail = gainSlider("ptt-tail", (v) => v + " ms", "ptt_tail_ms");
const setRxBuf = gainSlider("rx-buffer", (v) => v + " ms", "rx_buffer_ms");
// TX auto gain: the manual slider is locked and shows the live AGC factor
function showTxAuto(on, agc) {
  const b = $("tx-auto"), sl = $("tx-gain");
  b.checked = !!on;
  sl.disabled = !!on;
  sl.closest(".acg").classList.toggle("is-auto", !!on);
  if (on && agc != null) {
    sl.value = Math.min(+sl.max, Math.max(+sl.min, agc));
    $("tx-gain-val").textContent = agc.toFixed(1) + "×";
    fillPct(sl);
  }
}
$("tx-auto").onchange = async () => {
  const want = $("tx-auto").checked;
  try {
    const v = await api("/api/audio/voice", { tx_auto_gain: want });
    showTxAuto(v.tx_auto_gain, v.agc_gain);
    if (!v.tx_auto_gain) setTxGain(v.tx_gain);
  } catch { $("tx-auto").checked = !want; /* toast */ }
};

// ---- RX recorder (as TM-V71 Remote): REC · play · WAV download ------------
let recBlobUrl = null, recPoll = null;
function reflectRec(a) {
  const on = !!a.recording, secs = +a.rec_seconds || 0, has = secs > 0;
  $("rec-toggle").classList.toggle("on", on);
  $("rec-toggle").textContent = on ? "■ STOP" : "● REC";
  const m = Math.floor(secs / 60), s = Math.floor(secs % 60);
  $("rec-time").textContent = has ? `${m}:${String(s).padStart(2, "0")} · ${(a.rec_bytes / 1048576).toFixed(1)} MB` : "";
  $("rec-play").disabled = $("rec-dl").disabled = !has || on;
  clearInterval(recPoll);
  recPoll = on ? setInterval(() => api("/api/audio/record").then(reflectRec).catch(() => {}), 1000) : null;
}
api("/api/audio/record").then(reflectRec).catch(() => {});
$("rec-toggle").onclick = async () => {
  try { reflectRec(await api("/api/audio/record", { on: !$("rec-toggle").classList.contains("on") })); } catch { /* toast */ }
};
async function recBlob() {
  const r = await fetch("/api/audio/record.wav?t=" + Date.now());
  if (!r.ok) throw new Error("HTTP " + r.status);
  const b = await r.blob();
  if (b.size < 64) throw new Error("nothing recorded yet");
  return b;
}
{
  const au = $("rec-audio"), play = $("rec-play"), pt = $("rec-playtime");
  const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  const upd = () => {
    const playing = !au.paused && !au.ended;
    play.textContent = playing ? "■" : "▶";
    pt.hidden = !playing;
    if (playing) pt.textContent = `${fmt(au.currentTime)} / ${fmt(isFinite(au.duration) ? au.duration : 0)}`;
  };
  for (const ev of ["play", "pause", "ended", "timeupdate"]) au.addEventListener(ev, upd);
  play.onclick = async () => {
    if (!au.paused) { au.pause(); au.currentTime = 0; return; }
    try {
      if (recBlobUrl) URL.revokeObjectURL(recBlobUrl);
      recBlobUrl = URL.createObjectURL(await recBlob());
      au.src = recBlobUrl;
      au.play();
    } catch (e) { toast("Play: " + e.message, true); }
  };
  $("rec-dl").onclick = async () => {
    try {
      const url = URL.createObjectURL(await recBlob());
      const a = document.createElement("a"), d = new Date(), p = (n) => String(n).padStart(2, "0");
      a.href = url;
      a.download = `ft950-rx-${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}_${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}.wav`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (e) { toast("Download: " + e.message, true); }
  };
}

async function loadVoice() {
  try {
    const v = await api("/api/audio/voice");
    setRxGain(v.rx_gain); setTxGain(v.tx_gain); setTxBuf(v.tx_buffer_ms); setTail(v.ptt_tail_ms); setRxBuf(v.rx_buffer_ms);
    showRoger(v.roger);
    showTxAuto(v.tx_auto_gain, v.agc_gain);
    $("tx-comp").checked = !!v.tx_comp;
    $("tx-preemph").checked = !!v.tx_preemph;
  } catch { /* backend down */ }
}
for (const [id, key] of [["tx-comp", "tx_comp"], ["tx-preemph", "tx_preemph"]]) {
  $(id).onchange = async (e) => {
    try { await api("/api/audio/voice", { [key]: e.target.checked }); toast(`${e.target.parentElement.textContent.trim()} ${e.target.checked ? "on" : "off"}`); }
    catch { e.target.checked = !e.target.checked; }
  };
}

// mic echo test (TM-V71 Remote): record on the Pi, replay on switch-off
let micTestTimer = null;
let micTestAt = 0;
const micTestPending = () => Date.now() - micTestAt < 1500;
async function setMicTest(on) {
  micTestAt = Date.now();
  $("mic-test").checked = on;
  if (on && !audioUp()) { $("mic-test").checked = false; toast("Connect audio first (CONNECT) — the test runs through the Pi", true); return; }
  clearTimeout(micTestTimer);
  micOpenForTest = on;
  micGate();
  try {
    await api("/api/audio/mictest", { on, peer: myPeer });
    if (on) micTestTimer = setTimeout(() => setMicTest(false), 30000);   // backend caps at 30 s too
  } catch { if (on) { micOpenForTest = false; micGate(); $("mic-test").checked = false; } }
}
$("mic-test").onchange = () => setMicTest($("mic-test").checked);   // the level stream confirms the state

// level graph (30 s) + VU bars + codec level, fed by /ws/audio at 10 Hz
const HIST = 300, lvHist = { rx: [], tx: [] };
const vuPct = (db) => Math.max(0, Math.min(100, (db + 60) / 60 * 100));
const vuPk = { rx: 0, tx: 0, rxAt: 0, txAt: 0 };
function onLevels(m) {
  if (m.agc_gain != null && $("tx-auto").checked) showTxAuto(true, m.agc_gain);
  m.tx = (myPeer && m.mics?.[myPeer]) ?? -120;   // my own mic, not another browser's
  dropWatch(m.rx);
  for (const k of ["rx", "tx"]) {
    lvHist[k].push(m[k]);
    if (lvHist[k].length > HIST) lvHist[k].shift();
    const p = vuPct(m[k]), now = performance.now();
    $("ptt-vu-" + k).style.height = p + "%";
    if (p >= vuPk[k] || now - vuPk[k + "At"] > 1500) { vuPk[k] = Math.max(p, vuPk[k] - 4); if (p >= vuPk[k]) vuPk[k + "At"] = now; }
    $("ptt-vu-" + k + "-pk").style.bottom = `calc(${vuPk[k]}% - 1px)`;
  }
  if (m.codec != null) {
    $("lvl-bar").style.setProperty("--p", vuPct(m.codec) + "%");
    lvlPeak.set(vuPct(m.codec_peak ?? m.codec));
    $("lvl-val").textContent = m.codec.toFixed(1) + " dBFS";
  }
  if (!micTestPending()) $("mic-test").checked = !!m.mic_test;
  if (m.tone_1750 != null && Date.now() - t1750At > 1500) show1750(m.tone_1750);
  $("mt-rec").hidden = !m.mic_test;
  $("mt-pb").hidden = !m.echo;
  if (m.ptt === "voice" && !keyed && !pttLock) showKeyed(true);
  if (m.ptt !== "voice" && keyed) { showKeyed(false); setLock(false); }
  drawLevels();
}
function drawLevels() {
  const cv = $("level-graph");
  if ($("audiop").classList.contains("collapsed")) return;
  const dpr = window.devicePixelRatio || 1, r = cv.getBoundingClientRect();
  const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
  if (!w || !h) return;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(127,140,150,0.15)";
  ctx.lineWidth = dpr;
  for (const db of [-50, -40, -30, -20, -10]) {
    const y = Math.round(h - vuPct(db) / 100 * h) + 0.5;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
  for (const [k, col] of [["rx", "#8b7ad6"], ["tx", "#cf6159"]]) {
    const a = lvHist[k];
    ctx.strokeStyle = col; ctx.lineWidth = 1.6 * dpr; ctx.beginPath();
    a.forEach((db, i) => {
      const x = w - (a.length - 1 - i) / (HIST - 1) * w, y = h - vuPct(db) / 100 * h;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    ctx.stroke();
  }
}

// audio spectrum under the level graph: Web Audio analysers on the received
// WebRTC stream and on the own microphone (drawn while transmitting or testing)
const SPEC_HZ = 3000, SPEC_DB = [-100, -25];   // the FT-950's SSB/DATA passband ends near 3 kHz
const spec = { ctx: null, rx: null, mic: null, nodes: [], raf: 0, last: 0, buf: null,
  peak: null, peakOn: store.get("spec.peak", true) };     // RX peak hold per pixel column (0-255)
const SPEC_PEAK_DECAY = 0.8;                                // per frame (~30 fps): about 10 s to fall away
function showSpecPeak() {
  $("lg-peak").classList.toggle("off", !spec.peakOn);
  $("lg-peak").setAttribute("aria-pressed", String(spec.peakOn));
}
$("lg-peak").onclick = () => { spec.peakOn = !spec.peakOn; spec.peak = null; store.set("spec.peak", spec.peakOn); showSpecPeak(); };
showSpecPeak();
function specStart() {
  try {
    spec.ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    spec.ctx.resume().catch(() => {});
  } catch { spec.ctx = null; }
}
function specAttach(which, stream) {
  if (!spec.ctx) return;
  try {
    const src = spec.ctx.createMediaStreamSource(stream), an = spec.ctx.createAnalyser();
    an.fftSize = 4096; an.smoothingTimeConstant = 0.6;
    an.minDecibels = SPEC_DB[0]; an.maxDecibels = SPEC_DB[1];
    src.connect(an);                              // analysis only, not to the speakers
    spec.nodes.push(src);
    spec[which] = an;
    $("spec-hint").hidden = true;
    if (!spec.raf) spec.raf = requestAnimationFrame(specDraw);
  } catch { /* no Web Audio: the graph stays empty */ }
}
function specStop() {
  for (const n of spec.nodes) { try { n.disconnect(); } catch { /* gone */ } }
  spec.nodes = []; spec.rx = spec.mic = null; spec.peak = null;
  cancelAnimationFrame(spec.raf); spec.raf = 0;
  const cv = $("spec-graph"); cv.getContext("2d").clearRect(0, 0, cv.width, cv.height);
  $("spec-hint").hidden = false;
}
function specDraw(t) {
  spec.raf = requestAnimationFrame(specDraw);
  if (t - spec.last < 33 || uiCovered || $("audiop").classList.contains("collapsed")) return;   // ~30 fps
  spec.last = t;
  const cv = $("spec-graph"), dpr = window.devicePixelRatio || 1, r = cv.getBoundingClientRect();
  const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
  if (!w || !h) return;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(127,140,150,0.15)"; ctx.lineWidth = dpr;
  for (let k = 1; k < SPEC_HZ / 500; k++) {       // every 500 Hz, whole kHz stronger
    const x = Math.round(k * 500 / SPEC_HZ * w) + 0.5;
    ctx.strokeStyle = k % 2 ? "rgba(127,140,150,0.08)" : "rgba(127,140,150,0.18)";
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  const micOn = keyed || $("mic-test").checked;
  for (const [an, col, fill] of [[spec.rx, "#8b7ad6", "rgba(139,122,214,0.22)"], [micOn ? spec.mic : null, "#cf6159", null]]) {
    if (!an) continue;
    const n = an.frequencyBinCount, top = Math.min(n, Math.ceil(SPEC_HZ / (spec.ctx.sampleRate / 2) * n));
    if (!spec.buf || spec.buf.length !== n) spec.buf = new Uint8Array(n);
    an.getByteFrequencyData(spec.buf);
    const isRx = an === spec.rx, cols = Math.ceil(w / dpr);
    if (isRx && spec.peakOn && (!spec.peak || spec.peak.length !== cols)) spec.peak = new Float32Array(cols);
    const pk = isRx && spec.peakOn ? spec.peak : null;
    ctx.beginPath();
    for (let x = 0, c = 0; x < w; x += dpr, c++) {   // per pixel column: peak of its bins
      const b0 = Math.floor(x / w * top), b1 = Math.max(b0 + 1, Math.floor((x + dpr) / w * top));
      let v = 0;
      for (let b = b0; b < b1; b++) if (spec.buf[b] > v) v = spec.buf[b];
      if (pk) pk[c] = Math.max(v, pk[c] - SPEC_PEAK_DECAY);
      const y = h - v / 255 * h;
      if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.strokeStyle = col; ctx.lineWidth = 1.4 * dpr; ctx.stroke();
    if (fill) {                                   // area under the line, without stroking its edges
      ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
    }
    if (pk) {                                     // peak hold, as in the HackRF panel
      ctx.beginPath();
      for (let c = 0; c < pk.length; c++) {
        const x = c * dpr, y = h - pk[c] / 255 * h;
        if (c) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.strokeStyle = hrfDark() ? HRF_PEAKC.dark : HRF_PEAKC.light; ctx.lineWidth = dpr; ctx.stroke();
    }
  }
}

// ---------------------------------------------------------------- HackRF waterfall (ported from TM-V71 Remote)
// The HackRF hangs off the TM-V71 station (.155); the backend proxies its
// control API and stream. "follow" = the backend keeps the panadapter on VFO A
// (+ offset_hz, so the dial frequency sits left of centre). The stream only
// runs while the panel is visible and switched ON.
const hrf = {
  on: false, mode: "pan", follow: true, lna: 24, vga: 20, amp: false,
  center: null, sweepStart: 1.8e6, sweepStop: 30e6,
  sock: null, meta: null, floorEMA: null,          // auto-tracked noise floor (dB)
  level: store.get("hrf.level", 50),               // display peak height
  peakHold: store.get("hrf.peak", true),           // decaying max-hold line
  smooth: null, peak: null,                        // per-bin EMA trace and peak buffers
  statusTimer: null,
};
const hrfDark = () => document.documentElement.dataset.theme !== "light";
const HRF_TRACE = { dark: "#6fd89a", light: "#1f9d57" };   // live spectrum line
const HRF_FILL = { dark: "rgba(111,216,154,0.18)", light: "rgba(31,157,87,0.16)" };
const HRF_PEAKC = { dark: "#ffcf6a", light: "#b86a00" };   // peak hold
// waterfall ramp low→high: deep navy → blue → cyan → yellow → red
const HRF_PAL_DARK = [[10, 14, 30], [26, 60, 150], [40, 130, 225], [70, 205, 225], [245, 225, 70], [220, 55, 40]];
const HRF_PAL_LIGHT = [[223, 230, 239], [120, 165, 222], [40, 120, 212], [40, 178, 205], [232, 195, 55], [208, 48, 38]];
// baked once into 256 steps: a colour per bin per frame without garbage
const HRF_LUT = { light: null, dark: null };
function hrfLut() {
  const key = hrfDark() ? "dark" : "light";
  if (HRF_LUT[key]) return HRF_LUT[key];
  const s = key === "light" ? HRF_PAL_LIGHT : HRF_PAL_DARK, lut = new Uint8Array(256 * 3);
  for (let k = 0; k < 256; k++) {
    const x = (k / 255) * (s.length - 1), i = Math.floor(x), f = x - i;
    const a = s[i], b = s[Math.min(i + 1, s.length - 1)];
    for (let c = 0; c < 3; c++) lut[k * 3 + c] = a[c] + (b[c] - a[c]) * f;
  }
  return (HRF_LUT[key] = lut);
}

// "visible" = the body is actually laid out (collapsed → display:none)
function hrfVisible() { const b = $("hrf-body"); return !!(b && b.offsetParent !== null && b.offsetHeight > 0); }
function hrfShouldRun() { return hrf.on && hrfVisible(); }
function hrfStat(msg) { $("hrf-stat").textContent = msg; }
const hrfMhz = (h) => (h / 1e6).toFixed(3);
const hrfVfoA = () => (radio.connected && radio.vfo?.freq_hz) || null;

function hrfCfg() {
  const c = { mode: hrf.mode, follow: hrf.follow, lna: hrf.lna, vga: hrf.vga, amp: hrf.amp };
  if (hrf.mode === "pan" && !hrf.follow && hrf.center) c.center = hrf.center;
  if (hrf.mode === "sweep") { c.sweep_start = hrf.sweepStart; c.sweep_stop = hrf.sweepStop; }
  return c;
}

async function hrfSync() {
  if (hrfShouldRun() && !hrf.sock) {
    try { applyHrfStatus(await api("/api/hackrf/start", hrfCfg())); }
    catch (e) { hrfStat("start failed: " + e.message); hrf.on = false; updateHrfPower(); return; }
    if (!hrfShouldRun()) return;                   // switched off / hidden meanwhile
    hrf.sock = ws("/ws/hackrf", hrfFrame);
    hrfStat("starting…");
  } else if (!hrfShouldRun() && hrf.sock) {
    hrf.sock.close(); hrf.sock = null;
    try { await api("/api/hackrf/stop", {}); } catch { /* toasted */ }
    hrfStat("");
    $("hrf-vfoline").hidden = true;
  }
}
async function hrfReconfig() {
  if (!hrfShouldRun() || !hrf.sock) return;
  try { applyHrfStatus(await api("/api/hackrf/config", hrfCfg())); } catch { /* toasted */ }
}
function hrfPanelToggled() {
  if (hrfVisible()) { sizeHrfCanvases(); if (hrf.meta) updateHrfVfoLine(hrf.meta); }
  hrfSync();
}

// Frames arrive ~15/s: keep the newest and paint it on the next animation frame.
let hrfPending = null, hrfRaf = 0;
function hrfPaint() {
  hrfRaf = 0;
  const m = hrfPending; hrfPending = null;
  if (!m || !hrfVisible()) return;
  if (uiCovered) {                                      // behind Settings: keep the rows, draw on close
    hrfBacklog.push(m);
    if (hrfBacklog.length > 120) hrfBacklog.shift();
    return;
  }
  hrfUpdateFloor(m.db);
  drawHrfWaterfall(m.db);
  drawHrfSpectrum(m.db);
}
function hrfFrame(m) {
  if (!m || !hrf.sock) return;
  if (m.t === "status") { applyHrfStatus(m); return; }
  if ((m.t !== "pan" && m.t !== "sweep") || !Array.isArray(m.db) || !m.db.length) return;   // idle
  if (m.band && Array.isArray(m.zdb) && m.zdb.length > 8) {
    m = { ...m, db: m.zdb, f0: m.zf0, f1: m.zf1 };   // fine row of the band from TM-V71 Remote
  }
  if (m.band) {                    // follow: show just the amateur band of VFO A
    const [lo, hi] = m.band, n = m.db.length, span = m.f1 - m.f0;
    const i0 = Math.max(0, Math.floor((lo - m.f0) / span * (n - 1)));
    const i1 = Math.min(n - 1, Math.ceil((hi - m.f0) / span * (n - 1)));
    if (i1 - i0 >= 8) {
      m = { ...m, db: m.db.slice(i0, i1 + 1), f0: m.f0 + i0 / (n - 1) * span, f1: m.f0 + i1 / (n - 1) * span };
    }
  }
  hrf.meta = m;
  hrfPending = m;
  if (!hrfRaf) hrfRaf = requestAnimationFrame(hrfPaint);
  $("hrf-f0").textContent = hrfMhz(m.f0);
  $("hrf-fc").textContent = hrfMhz(m.band ? (m.f0 + m.f1) / 2 : m.center);   // band view: its own middle
  $("hrf-f1").textContent = hrfMhz(m.f1);
  updateHrfVfoLine(m);
  hrfStat(`${m.t === "pan" ? "PAN" : "SWEEP"} · ${hrfMhz(m.center)} MHz`);
  if (m.t === "pan") hrf.center = m.center;
  if (m.t === "pan" && hrf.follow) {
    const inp = $("hrf-center-in");
    if (document.activeElement !== inp) inp.value = hrfMhz(m.center);
  }
}

// the source in full, in the panel's footer: "HackRF via https://192.168.201.155:8443"
function hrfSrcLabel(src) {
  try { const u = new URL(src); return `HackRF via ${u.protocol}//${u.host}`; }
  catch { return `HackRF via ${src}`; }
}
function applyHrfStatus(s) {
  if (!s) return;
  if (s.source) { $("hrf-src").textContent = hrfSrcLabel(s.source); $("hrf-src").title = "HackRF source: " + s.source; }
  const reachable = s.reachable !== false;
  const present = reachable && s.available !== false && s.detected !== false;
  $("hrf-ready").hidden = !present;
  if (s.center) hrf.center = s.center;
  if (!reachable) hrfStat("source unreachable" + (s.error ? ": " + s.error : ""));
  else if (s.available === false) hrfStat("hackrf tools missing on the source");
  else if (s.detected === false) hrfStat("no HackRF detected on the source");
  else if (s.error) hrfStat("! " + s.error);
  else if (!hrf.sock) hrfStat("");
  // switching ON stays possible while the source is down: it may come back
  $("hrf-power").disabled = reachable && !present && !hrf.on;
}
// quiet status poll while not streaming (no toast: a missing/unreachable
// HackRF is a normal state of this panel, not an error)
async function hrfPollStatus() {
  if (hrf.sock) return;
  try {
    const r = await fetch("/api/hackrf");
    if (!r.ok) { hrfStat(r.status === 404 ? "HackRF service not available" : `HackRF status: HTTP ${r.status}`);
      $("hrf-ready").hidden = true; return; }
    applyHrfStatus(await r.json());
  } catch { hrfStat("HackRF status unavailable"); $("hrf-ready").hidden = true; }
}

// noise floor: slow EMA of the 10th percentile (1 dB histogram, no sort)
let hrfHist = null;
function hrfUpdateFloor(db) {
  const n = db.length;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { const v = db[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!isFinite(lo) || !isFinite(hi)) return;
  const bins = Math.max(1, Math.min(512, Math.ceil(hi - lo) + 1));
  if (!hrfHist || hrfHist.length !== bins) hrfHist = new Uint16Array(bins);
  else hrfHist.fill(0);
  const scale = bins / Math.max(1e-6, hi - lo + 1e-6);
  for (let i = 0; i < n; i++) {
    let k = Math.floor((db[i] - lo) * scale);
    if (k < 0) k = 0; else if (k >= bins) k = bins - 1;
    hrfHist[k]++;
  }
  const target = Math.floor(n * 0.10);
  let acc = 0, k = 0;
  for (; k < bins; k++) { acc += hrfHist[k]; if (acc > target) break; }
  const p = lo + (k + 0.5) / scale;
  hrf.floorEMA = hrf.floorEMA == null ? p : hrf.floorEMA * 0.93 + p * 0.07;
}
// dB → 0..1 with the floor at the bottom; LEVEL sets the dB span above it
function hrfNorm() {
  const floor = hrf.floorEMA == null ? -60 : hrf.floorEMA;
  const dr = Math.max(8, 80 - (hrf.level / 100) * 70);   // level 0→80 dB … 100→10 dB
  return (v) => Math.max(0, Math.min(1, (v - floor) / dr));
}

function sizeHrfCanvases() {
  const dpr = window.devicePixelRatio || 1;
  for (const id of ["hrf-spectrum", "hrf-wf"]) {
    const cv = $(id), r = cv.getBoundingClientRect();
    if (!r.width) continue;
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    // assigning clears the canvas: only on a real size change
    if (cv.width !== w) cv.width = w;
    if (cv.height !== h) cv.height = h;
  }
}

let hrfRowCv = null, hrfRowImg = null;   // offscreen 1-row strip at bin resolution
function drawHrfWaterfall(db) {
  const cv = $("hrf-wf"), ctx = cv.getContext("2d"), W = cv.width;
  const dpr = window.devicePixelRatio || 1;
  // sweeps land seldom → fat rows; the panadapter streams → thin rows
  const sweep = hrf.meta && hrf.meta.t === "sweep";
  const rowH = Math.max(1, Math.round((sweep ? 8 : 2) * dpr));
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(cv, 0, rowH);                         // crisp integer scroll down
  const n = db.length, norm = hrfNorm();
  if (!hrfRowCv || hrfRowCv.width !== n) {
    hrfRowCv = document.createElement("canvas"); hrfRowCv.width = n; hrfRowCv.height = 1;
  }
  const rctx = hrfRowCv.getContext("2d");
  if (!hrfRowImg || hrfRowImg.width !== n) hrfRowImg = rctx.createImageData(n, 1);
  const d = hrfRowImg.data, lut = hrfLut();
  for (let i = 0; i < n; i++) {
    const k = Math.max(0, Math.min(255, Math.round(norm(db[i]) * 255))) * 3, o = i * 4;
    d[o] = lut[k]; d[o + 1] = lut[k + 1]; d[o + 2] = lut[k + 2]; d[o + 3] = 255;
  }
  rctx.putImageData(hrfRowImg, 0, 0);
  ctx.imageSmoothingEnabled = true;                   // stretch smoothly, not blocky
  ctx.drawImage(hrfRowCv, 0, 0, n, 1, 0, 0, W, rowH);
}

function drawHrfSpectrum(db) {
  const cv = $("hrf-spectrum"), ctx = cv.getContext("2d"), W = cv.width, H = cv.height;
  const dpr = window.devicePixelRatio || 1, th = hrfDark() ? "dark" : "light";
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(127,140,150,0.12)"; ctx.lineWidth = 1;
  for (let g = 1; g < 3; g++) { const y = Math.round(H * g / 3) + 0.5; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  const norm = hrfNorm(), n = db.length;
  if (n < 2) return;
  const yOf = (v) => H - norm(v) * (H - 2);
  // EMA per bin calms the fast panadapter; sweep frames stay raw
  let trace = db;
  if (hrf.meta && hrf.meta.t === "pan") {
    if (!hrf.smooth || hrf.smooth.length !== n) hrf.smooth = Float32Array.from(db);
    else { const S = 0.62; for (let i = 0; i < n; i++) hrf.smooth[i] = hrf.smooth[i] * S + db[i] * (1 - S); }
    trace = hrf.smooth;
  } else hrf.smooth = null;
  ctx.beginPath(); ctx.moveTo(0, H);
  for (let i = 0; i < n; i++) ctx.lineTo(i / (n - 1) * W, yOf(trace[i]));
  ctx.lineTo(W, H); ctx.closePath();
  ctx.fillStyle = HRF_FILL[th]; ctx.fill();
  ctx.beginPath(); ctx.moveTo(0, yOf(trace[0]));
  for (let i = 1; i < n; i++) ctx.lineTo(i / (n - 1) * W, yOf(trace[i]));
  ctx.strokeStyle = HRF_TRACE[th]; ctx.lineWidth = 1.2 * dpr; ctx.stroke();
  // peak hold: max of the raw level per bin, decaying 0.5 dB a frame
  if (hrf.peakHold) {
    if (!hrf.peak || hrf.peak.length !== n) hrf.peak = Float32Array.from(db);
    else for (let i = 0; i < n; i++) hrf.peak[i] = db[i] > hrf.peak[i] ? db[i] : hrf.peak[i] - 0.5;
    ctx.beginPath(); ctx.moveTo(0, yOf(hrf.peak[0]));
    for (let i = 1; i < n; i++) ctx.lineTo(i / (n - 1) * W, yOf(hrf.peak[i]));
    ctx.strokeStyle = HRF_PEAKC[th]; ctx.lineWidth = 1 * dpr; ctx.stroke();
  } else hrf.peak = null;
}

// marker at the FT-950 VFO A (left of centre in follow mode: offset_hz)
function updateHrfVfoLine(m) {
  const el = $("hrf-vfoline"), f = hrfVfoA();
  if (!f || !m || !(m.f1 > m.f0)) { el.hidden = true; return; }
  const frac = (f - m.f0) / (m.f1 - m.f0);
  if (frac < 0 || frac > 1) { el.hidden = true; return; }
  el.hidden = false; el.style.left = (frac * 100).toFixed(2) + "%";
  el.title = "FT-950 VFO A · " + hrfMhz(f) + " MHz";
}

function hrfFreqAtX(clientX) {
  const m = hrf.meta; if (!m) return null;
  const r = $("hrf-graph").getBoundingClientRect();
  const frac = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
  const n = m.db.length, idx = Math.max(0, Math.min(n - 1, Math.round(frac * (n - 1))));
  return { freq: Math.round(m.f0 + frac * (m.f1 - m.f0)), db: m.db[idx], frac, gw: r.width };
}

function updateHrfPower() {
  const b = $("hrf-power");
  b.textContent = hrf.on ? "ON" : "OFF";
  b.setAttribute("aria-pressed", String(hrf.on));
  $("hackrf").classList.toggle("hrf-off", !hrf.on);   // dim the body when off
}
function updateHrfModeUi() {
  for (const x of document.querySelectorAll(".hrf-m")) x.classList.toggle("active", x.dataset.mode === hrf.mode);
  for (const x of document.querySelectorAll(".hrf-pan-only")) x.hidden = hrf.mode !== "pan";
  for (const x of document.querySelectorAll(".hrf-sweep-only")) x.hidden = hrf.mode !== "sweep";
  $("hrf-center-in").disabled = hrf.mode === "pan" && hrf.follow;
}

function bindHackRF() {
  hrfPollStatus();
  hrf.statusTimer = setInterval(hrfPollStatus, 30000);

  $("hrf-power").onclick = () => { hrf.on = !hrf.on; updateHrfPower(); hrfSync(); };
  for (const b of document.querySelectorAll(".hrf-m")) b.onclick = () => {
    if (hrf.mode === b.dataset.mode) return;
    hrf.mode = b.dataset.mode; hrf.smooth = hrf.peak = null; updateHrfModeUi(); hrfReconfig();
  };
  $("hrf-follow").onchange = (e) => {
    hrf.follow = e.target.checked;
    const inp = $("hrf-center-in");
    if (!hrf.follow && !inp.value) inp.value = hrfMhz(hrf.center || hrfVfoA() || 14.2e6);
    if (!hrf.follow) hrf.center = Math.round(parseFloat(inp.value) * 1e6) || hrf.center;
    updateHrfModeUi(); hrfReconfig();
  };
  $("hrf-amp").onchange = (e) => { hrf.amp = e.target.checked; hrfReconfig(); };
  const peakCb = $("hrf-peak");
  peakCb.checked = hrf.peakHold;
  peakCb.onchange = (e) => {
    hrf.peakHold = e.target.checked; hrf.peak = null;   // restart the hold from the next frame
    store.set("hrf.peak", hrf.peakHold);
    if (hrf.meta && hrfVisible()) drawHrfSpectrum(hrf.meta.db);
  };
  const lna = $("hrf-lna"), vga = $("hrf-vga"), lvl = $("hrf-level");
  lna.oninput = () => { $("hrf-lna-v").textContent = lna.value; fillPct(lna); };
  vga.oninput = () => { $("hrf-vga-v").textContent = vga.value; fillPct(vga); };
  lna.onchange = () => { hrf.lna = +lna.value; hrfReconfig(); };
  vga.onchange = () => { hrf.vga = +vga.value; hrfReconfig(); };
  lvl.value = hrf.level; $("hrf-level-v").textContent = hrf.level;
  lvl.oninput = () => {                               // display only
    hrf.level = +lvl.value; $("hrf-level-v").textContent = lvl.value; fillPct(lvl);
    store.set("hrf.level", hrf.level);
    if (hrf.meta && hrfVisible()) drawHrfSpectrum(hrf.meta.db);
  };
  fillPct(lna); fillPct(vga); fillPct(lvl);
  $("hrf-center-in").onchange = (e) => {
    const mhz = parseFloat(String(e.target.value).replace(",", "."));
    if (isFinite(mhz) && mhz > 0) { hrf.center = Math.round(mhz * 1e6); hrfReconfig(); }
  };
  $("hrf-range-in").onchange = (e) => {
    const m = String(e.target.value).replace(/,/g, ".").match(/(\d+(?:\.\d+)?)\s*[-–:]\s*(\d+(?:\.\d+)?)/);
    if (!m) { toast("Range: e.g. 1.8–30 (MHz)", true); return; }
    const a = parseFloat(m[1]) * 1e6, b = parseFloat(m[2]) * 1e6;
    hrf.sweepStart = Math.round(Math.min(a, b)); hrf.sweepStop = Math.round(Math.max(a, b));
    hrfReconfig();
  };
  // hover readout (frequency + dB) over the whole graph; double-click → VFO A
  const g = $("hrf-graph"), cur = $("hrf-cur"), tip = $("hrf-tip");
  g.addEventListener("mousemove", (e) => {
    const info = hrfFreqAtX(e.clientX);
    if (!info) { cur.hidden = tip.hidden = true; return; }
    // positions in % of the graph: clientX/rects are zoomed (console at 90 %), CSS px are not
    cur.hidden = false; cur.style.left = (info.frac * 100) + "%";
    tip.hidden = false;
    tip.textContent = `${hrfMhz(info.freq)} MHz · ${Math.round(info.db)} dB`;
    const edge = 60 / info.gw;                       // keep the tip inside the graph
    tip.style.left = (Math.max(edge, Math.min(1 - edge, info.frac)) * 100) + "%";
  });
  g.addEventListener("mouseleave", () => { cur.hidden = tip.hidden = true; });
  g.addEventListener("click", (e) => {             // one click tunes VFO A there
    const info = hrfFreqAtX(e.clientX);
    if (!info) return;
    const hz = Math.round(info.freq / 10) * 10;
    tuneLive(hz);
    toast(`VFO A → ${hrfMhz(hz)} MHz`);
  });
  window.addEventListener("resize", () => { if (hrfVisible()) sizeHrfCanvases(); });
  updateHrfPower(); updateHrfModeUi();
  if (hrfVisible()) sizeHrfCanvases();
}

// ---------------------------------------------------------------- Settings covers the page
// While the Settings dialog is open the page behind it is hidden: its animations
// pause (they cost the browser a lot of CPU, the dialog redrawn over every frame).
// Data keeps coming in; the waterfalls keep their rows and draw them on close.
let uiCovered = false;
const wfBacklog = [], hrfBacklog = [];
new MutationObserver(() => {
  const open = $("settings").classList.contains("open");
  if (open === uiCovered) return;
  uiCovered = open;
  if (open) return;
  for (const f of wfBacklog.splice(0)) onFrame(f);
  const rows = hrfBacklog.splice(0);
  if (rows.length && hrfVisible()) {
    for (const m of rows.slice(0, -1)) { hrfUpdateFloor(m.db); drawHrfWaterfall(m.db); }
    hrfPending = rows[rows.length - 1]; hrfPaint();     // the last one with its spectrum
  }
  if (!needle.raf) needle.raf = requestAnimationFrame(needleStep);
}).observe($("settings"), { attributes: true, attributeFilter: ["class"] });

// ---------------------------------------------------------------- start
(async function main() {
  renderFreq(0);
  buildAxis();
  placeBoxes();
  requestAnimationFrame(tick);
  loadBranding();
  api("/api/settings").then((s) => {
    applyCallsign(s.my_call); $("app-ver").textContent = "v" + s.version;
    digiColors = s.digi_colors || {}; applyColors(digiColors);
  }).catch(() => {});
  try { await loadMeta(); } catch { /* backend down: ws reconnect shows it */ }
  ws("/ws", renderRadio, (up) => { if (!up) renderRadio({ connected: false, error: "Backend unreachable" }); });
  ws("/ws/digi", onDigi);
  ws("/ws/waterfall", onFrame);
  pollDigi();
  setInterval(pollDigi, 2000);
  pollTx();
  ws("/ws/audio", onLevels);
  loadVoice();
  loadProp();
  setInterval(loadProp, 5 * 60 * 1000);
  setAudioUi("down");
  loadRecent();
  loadLogStatus();
  setInterval(loadLogStatus, 30000);
  // the recent list changes on the Pi too (auto-log, AUTO QSL in the background):
  // a tiny change counter every 5 s, the list only reloads when it moved
  let recentRev = null;
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const r = await fetch("/api/log/rev");
      if (!r.ok) return;
      const { rev } = await r.json();
      if (recentRev !== null && rev !== recentRev) loadRecent();
      recentRev = rev;
    } catch { /* backend down */ }
  }, 5000);
  bindHackRF();
})();

// ---------------------------------------------------------------- CW skimmer + keyer
// RTTY / CW text with our transmissions in it: each is remembered with the
// count of characters received when it went out (c.tx[].at); the text
// scrolls, so its first character is number c.n - text.length
function streamHtml(c) {
  const text = c.text || "", start = (c.n ?? text.length) - text.length;
  const marks = (c.tx || []).map((x) => ({ ...x, pos: x.at - start })).filter((x) => x.pos >= 0)
    .sort((a, b) => a.pos - b.pos || a.t - b.t);
  let out = "", last = 0;
  for (const m of marks) {
    out += esc(text.slice(last, m.pos));
    out += `<span class="stx"><b>TX</b>${esc(m.text)}</span>`;
    last = m.pos;
  }
  return out + esc(text.slice(last));
}
let cwState = { channels: [] }, cwSel = null, cwRadio = null;
function cwRf(pitch) {
  // FT-950 CW: the display shows the carrier; a signal heard at `pitch` Hz is
  // (pitch − KP) above it in CW, below it in CW-R
  const v = radio.vfo, kp = cwRadio?.pitch || 700;
  if (!v?.freq_hz) return null;
  switch (v.mode) {
    case "CW": return v.freq_hz + (pitch - kp);
    case "CW-R": return v.freq_hz - (pitch - kp);
    case "LSB": case "DATA-L": case "RTTY-L": return v.freq_hz - pitch;   // lower sideband: dial − tone
    default: return v.freq_hz + pitch;                                       // USB / DATA-U / AM / FM: dial + tone
  }
}
// click selects a signal; a second click on it within 400 ms answers it (the
// table is redrawn several times a second, so no dblclick event)
let cwLastClick = { id: null, t: 0 };
function cwRowClick(id) {
  const dbl = cwLastClick.id === id && Date.now() - cwLastClick.t < 400;
  cwLastClick = { id, t: dbl ? 0 : Date.now() };
  if (id !== cwSel) cwCallTouched = 0;             // another signal: its call into CALL
  cwSel = id;
  renderCw(cwState);
  if (dbl) cwAnswer(id);
}
// search & pounce: zero beat on the station, its call into CALL, ANSWER
function cwAnswer(id) {
  const c = cwState.channels.find((x) => x.id === id);
  const call = c && cwCallFrom(c.text);
  if (!call) { toast("No callsign in this signal's text yet", true); return; }
  cwAcqSet(false);
  cwA.phase = "idle";
  cwNewQso();
  $("cw-call").value = call;
  cwCallTouched = Date.now();
  const rf = cwRf(c.hz);
  if (rf) tuneLive(Math.round(rf / 10) * 10);
  setTimeout(() => cwNext(), 400);                  // after the tuning
}
function renderCw(s) {
  cwState = s;
  $("cw-on").classList.toggle("on", !!s.enabled);
  $("cw-stat").textContent = "";
  $("cw-count").textContent = s.enabled ? `${s.channels.length} signal${s.channels.length === 1 ? "" : "s"}` : "";
  const body = $("cw-body");
  if (!s.enabled || !s.channels.length) {
    body.innerHTML = `<tr class="empty"><td colspan="5">${s.enabled ? "Listening … no CW carrier in the passband yet." : "Switch DECODE on — every CW signal in the passband gets a row. Click one to follow it."}</td></tr>`;
  } else {
    body.innerHTML = s.channels.map((c) => {
      const rf = cwRf(c.hz);
      return `<tr data-id="${c.id}" class="${c.id === cwSel ? "sel" : ""}${c.on ? " cw-on" : ""}"><td class="n">${Math.round(c.hz)}</td>` +
        `<td class="n">${rf ? (rf / 1000).toFixed(2) : "—"}</td><td class="n">${c.wpm}</td><td class="n">${c.snr}</td>` +
        `<td class="msg cw-tail"><span>${esc(c.text.slice(-120))}</span></td></tr>`;
    }).join("");
    for (const tr of body.querySelectorAll("tr[data-id]")) tr.onclick = () => cwRowClick(+tr.dataset.id);
  }
  const sel = s.channels.find((c) => c.id === cwSel);
  $("cw-zb").disabled = !sel;
  $("cw-sel-lbl").textContent = sel ? `${Math.round(sel.hz)} Hz · ${(cwRf(sel.hz) / 1000).toFixed(2)} kHz · ${sel.wpm} WPM` : "no signal selected";
  if (sel) {
    const t = $("cw-text"); t.innerHTML = streamHtml(sel); t.scrollTop = t.scrollHeight;
    const c = cwCallFrom(sel.text);
    // don't overwrite a hand-typed call, nor the one of a running QSO
    // (only before a QSO: while calling CQ the caller comes from cwHear)
    if (c && !cwCallTouched && cwA.phase === "idle") { $("cw-call").value = c; cwShow(); }
    cwWpmFollow(sel);
  }
  cwHear(s.channels || []);
}
// keyer speed slider: value shown while dragging, sent to the radio 180 ms after the last move
const setCwWpm = slider("cw-wpm", (v) => `${v}`, async (wpm) => {
  if (cwWpmAuto) { cwWpmAuto = false; store.set("cwWpmAuto", false); cwWpmAutoShow(); }   // by hand: the automatic is off
  try { await api("/api/cw/speed", { wpm }); } finally { loadCw(); }
});
// WPM automatic (AUTO beside the slider): the keyer follows the speed the
// skimmer measured on the selected signal, so the answer goes out at the
// other station's speed. Only a speed backed by decoded characters counts (a
// fresh row still shows the 20 WPM it starts from), a difference of one WPM
// is left alone (the measurement wanders by that much), at most one change
// every 4 s, and never while our own text is being keyed.
let cwWpmAuto = store.get("cwWpmAuto", false), cwWpmAutoAt = 0;
const cwWpmAutoShow = () => $("cw-wpm-auto").classList.toggle("on", cwWpmAuto);
cwWpmAutoShow();
$("cw-wpm-auto").onclick = () => {
  cwWpmAuto = !cwWpmAuto; store.set("cwWpmAuto", cwWpmAuto); cwWpmAutoShow();
  if (cwWpmAuto) { cwWpmAutoAt = 0; cwWpmFollow(cwState.channels?.find((c) => c.id === cwSel)); }
};
function cwWpmFollow(sel) {
  if (!cwWpmAuto || !sel || !cwRadio) return;
  const want = Math.max(4, Math.min(60, Math.round(sel.wpm)));
  const letters = (sel.text || "").replace(/[^A-Z0-9]/gi, "").length;
  const now = Date.now();
  if (letters < 5 || Math.abs(want - cwRadio.wpm) < 2 || now - cwWpmAutoAt < 4000
      || now < (cwA.busyUntil || 0)) return;
  cwWpmAutoAt = now;
  cwRadio.wpm = want;                                     // no second request before the read-back
  setCwWpm(want);
  api("/api/cw/speed", { wpm: want }).then(loadCw).catch(() => {});
}
async function loadCw() {
  try {
    const s = await api("/api/cw");
    cwRadio = s.radio;
    if (s.radio) {
      setCwWpm(s.radio.wpm);
      $("cw-pitch").textContent = `${s.radio.pitch} Hz`;
      $("cw-bk").classList.toggle("on", !!s.radio.breakin);
    }
    renderCw(s);
  } catch { /* backend down */ }
}
ws("/ws/cw", (m) => { if (m.t === "cw") renderCw(m); });
loadCw();
setInterval(loadCw, 10000);
$("cw-on").onclick = async () => { try { renderCw(await api("/api/cw/enable", { on: !cwState.enabled })); } catch { /* toast */ } };
$("cw-clear").onclick = async () => { try { renderCw(await api("/api/cw/clear", {})); $("cw-text").textContent = ""; } catch { /* toast */ } };
$("cw-bk").onclick = async () => { try { await api("/api/cw/breakin", { on: !$("cw-bk").classList.contains("on") }); loadCw(); } catch { /* toast */ } };
$("cw-zb").onclick = () => {
  const sel = cwState.channels.find((c) => c.id === cwSel);
  const rf = sel && cwRf(sel.hz);
  if (rf) { tuneLive(Math.round(rf / 10) * 10); toast(`Zero beat: ${(rf / 1000).toFixed(2)} kHz`); }
};
// one send path for SEND, macros and the assistant: the radio's keyer, the
// MON sidetone, the Sent list; returns when the radio will be done
async function cwSendText(text) {
  const r = await api("/api/cw/send", { text });
  if (cwMon) cwSidetone(text, cwRadio?.wpm || 20, cwRadio?.pitch || 700);
  const row = document.createElement("div");
  row.innerHTML = `<span class="t">${new Date().toISOString().slice(11, 19)}</span>${esc(text.toUpperCase())}`;
  $("cw-sent").appendChild(row);
  $("cw-sent").scrollTop = $("cw-sent").scrollHeight;
  // backend: per 50-character chunk its length + 0.2 s and the CAT writes
  cwA.busyUntil = Date.now() + (r.seconds + 0.35 * cwChunks(text).length + 0.5) * 1000;
  return r;
}
$("cw-send").onclick = async () => {
  const text = $("cw-msg").value.trim();
  if (!text) { cwNext(); return; }                 // empty line: the next step
  try {
    const r = await cwSendText(text);
    toast(`Sending CW (${r.seconds} s)`);
    $("cw-msg").value = "";
  } catch { /* toast */ }
};
$("cw-msg").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("cw-send").click(); } });
// MON: hear your own CW in the browser. The radio's sidetone and monitor only
// reach its speaker, not the Pi, so the page plays the same text as Morse at
// the radio's speed and pitch, chunked and paced like the backend (≤ 50
// characters, then the chunk's length + 0.2 s). Made here, never transmitted.
const MORSE = { A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.", G: "--.", H: "....", I: "..",
  J: ".---", K: "-.-", L: ".-..", M: "--", N: "-.", O: "---", P: ".--.", Q: "--.-", R: ".-.", S: "...",
  T: "-", U: "..-", V: "...-", W: ".--", X: "-..-", Y: "-.--", Z: "--..", 0: "-----", 1: ".----",
  2: "..---", 3: "...--", 4: "....-", 5: ".....", 6: "-....", 7: "--...", 8: "---..", 9: "----.",
  ".": ".-.-.-", ",": "--..--", "?": "..--..", "/": "-..-.", "=": "-...-", "+": ".-.-.", "-": "-....-", "@": ".--.-." };
let cwMon = store.get("cwMon", true), cwTone = null;
const cwMonShow = () => $("cw-mon").classList.toggle("on", cwMon);
cwMonShow();
$("cw-mon").onclick = () => { cwMon = !cwMon; store.set("cwMon", cwMon); cwMonShow(); if (!cwMon) cwSidetoneStop(true); };
function cwChunks(text) {
  const out = []; let chunk = "";
  for (const w of text.toUpperCase().split(/\s+/).filter(Boolean)) {
    if (chunk.length + w.length + 1 > 50) { out.push(chunk); chunk = ""; }
    chunk = (chunk + " " + w).trim();
  }
  if (chunk) out.push(chunk);
  return out;
}
function cwSidetone(text, wpm, pitch) {
  try {
    cwSidetoneStop(true);
    chimeCtx = chimeCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (chimeCtx.state === "suspended") chimeCtx.resume();
    const ctx = chimeCtx, sr = ctx.sampleRate, u = 1.2 / Math.max(4, wpm);
    let t = ctx.currentTime + 0.35;                      // the radio starts after KM + KY
    cwTone = [];
    for (const c of cwChunks(text)) {
      // key-down spans in seconds from the chunk start
      const on = []; let x = 0;
      for (const ch of c + " ") {
        if (ch === " ") { x += 4 * u; continue; }        // 7 between words, 3 already counted
        const code = MORSE[ch];
        if (!code) continue;
        for (const el of code) { const len = (el === "." ? 1 : 3) * u; on.push([x, x + len]); x += len + u; }
        x += 2 * u;                                      // 3 between letters
      }
      // one buffer per chunk: a continuous sine keyed with 6 ms raised-cosine
      // edges - sample exact, so no clicks between elements or letters
      const n = Math.ceil(x * sr), data = new Float32Array(n), edge = Math.round(0.006 * sr), w = 2 * Math.PI * pitch / sr;
      for (const [a, b] of on) {
        const i0 = Math.round(a * sr), i1 = Math.min(n, Math.round(b * sr)), len = i1 - i0;
        for (let i = i0; i < i1; i++) {
          const k = i - i0, e = Math.min(1, k / edge, (len - k) / edge);
          data[i] = 0.15 * (e < 1 ? 0.5 - 0.5 * Math.cos(Math.PI * e) : 1) * Math.sin(w * i);
        }
      }
      const buf = ctx.createBuffer(1, Math.max(1, n), sr);
      buf.copyToChannel(data, 0);
      const o = ctx.createBufferSource();
      o.buffer = buf; o.connect(ctx.destination); o.start(t);
      cwTone.push({ o, start: t });
      t += x + 0.25;                                     // backend pause between chunks
    }
  } catch { /* no audio */ }
}
// all = also the chunk now playing (MON off); else only the chunks not yet
// started - the radio finishes the one it is playing
function cwSidetoneStop(all) {
  if (!cwTone || !chimeCtx) return;
  const now = chimeCtx.currentTime;
  for (const x of cwTone) if (all || x.start > now) { try { x.o.stop(); } catch { /* not started */ } }
}
// CW macros: click puts the text into the send line (Enter / SEND transmits);
// every word once - repeat a macro (or type it twice) when the band needs it
const CW_MACROS = [
  ["CQ", "CQ DE {MY} K"], ["CALL", "{CALL} DE {MY} K"],
  ["5NN", "{CALL} DE {MY} TU UR 5NN LOC {LOC} K"], ["RR", "R TU 5NN BK"],
  ["73", "{CALL} DE {MY} TU 73 SK"], ["AGN", "{CALL} AGN?"], ["QRZ", "QRZ? DE {MY} K"],
];
let cwMy = { call: "", loc: "" };
api("/api/settings").then((s) => { cwMy = { call: (s.my_call || "").toUpperCase(), loc: (s.my_grid || "").slice(0, 4).toUpperCase() }; }).catch(() => {});
$("cw-macro-btns").innerHTML = CW_MACROS.map(([n]) => `<button class="btn sm cw-mac" data-n="${n}">${n}</button>`).join("");
for (const b of document.querySelectorAll(".cw-mac")) {
  const tpl = CW_MACROS.find(([n]) => n === b.dataset.n)[1];
  b.title = tpl;
  b.onclick = () => {
    const call = $("cw-call").value.trim().toUpperCase();
    if (tpl.includes("{CALL}") && !call) { toast("No callsign — select a signal or type one into CALL", true); $("cw-call").focus(); return; }
    $("cw-msg").value = tpl.replaceAll("{MY}", cwMy.call).replaceAll("{LOC}", cwMy.loc).replaceAll("{CALL}", call);
    $("cw-msg").focus();
  };
}
// callsign of the selected signal: the last call-like word that is not mine
function cwCallFrom(text) {
  const calls = (text.match(/\b[A-Z0-9]{1,3}[0-9][A-Z0-9]{0,3}[A-Z]\b/g) || []).filter((c) => c !== cwMy.call && /[A-Z]/.test(c[0] + c.slice(-1)));
  return calls.length ? calls[calls.length - 1] : "";
}
let cwCallTouched = 0;
// a typed call stays until another signal is clicked (or the field is emptied)
$("cw-call").addEventListener("input", (e) => { cwCallTouched = e.target.value.trim() ? Date.now() : 0; });
$("cw-call").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); cwNext(); } });

// ---- CW assistant: one key (NEXT / Enter) moves the QSO on, as the "Enter
// sends message" of contest loggers. Run: CQ → REPORT → TU + LOG (then CQ
// again). Search & pounce (double-click a signal): ANSWER → REPORT → 73 + LOG
// (contest: REPORT + LOG). AUTO CQ repeats CQ with a listening pause; a call
// heard near the own pitch comes into CALL and waits for NEXT - nothing is
// answered or logged without the operator. All in this browser: closing the
// page stops it.
const cwA = { phase: "idle", rx: {}, tOn: null, heard: "", seen: new Map(), busyUntil: 0,
  listenUntil: 0, cqLeft: 0, acq: false, foundCall: "" };
let cwStyle = store.get("cwStyle", "qso"), cwSer = store.get("cwSerial", false), cwNr = store.get("cwNr", 1);
$("cw-name").value = store.get("cwName", "");
$("cw-qth").value = store.get("cwQth", "");
$("cw-nr").value = cwNr;
$("cw-acq-s").value = store.get("cwAcqS", 6);
const cwNr3 = () => String(cwNr).padStart(3, "0");
const cwCall = () => $("cw-call").value.trim().toUpperCase();
function cwStepText(step) {
  const C = cwStyle === "contest", nr = cwSer ? ` ${cwNr3()}` : "";
  const name = $("cw-name").value.trim().toUpperCase(), qth = $("cw-qth").value.trim().toUpperCase();
  const rst = `UR RST 599 599${cwSer ? ` NR ${cwNr3()} ${cwNr3()}` : ""}`;
  const op = (name ? ` = NAME ${name} ${name}` : "") + (qth ? ` = QTH ${qth} ${qth}` : "");
  const t = {
    cq: C ? "CQ TEST {MY} {MY}" : "CQ CQ CQ DE {MY} {MY} {MY} K",
    report: C ? `{CALL} 5NN${nr}` : `{CALL} DE {MY} = TNX FER CALL = ${rst}${op} = HW? {CALL} DE {MY} KN`,
    tu: C ? "TU {MY}" : "{CALL} DE {MY} = TNX FER QSO ES 73 = {CALL} DE {MY} SK",
    answer: C ? "{MY}" : "{CALL} DE {MY} {MY} K",
    spreport: C ? `TU 5NN${nr}` : `{CALL} DE {MY} = R TNX FER RPT = ${rst}${op} = HW? {CALL} DE {MY} KN`,
    sp73: "{CALL} DE {MY} = TNX FER QSO ES 73 = {CALL} DE {MY} SK",
  }[step];
  return t.replaceAll("{MY}", cwMy.call).replaceAll("{CALL}", cwCall()).replace(/\s+/g, " ").trim();
}
// the step NEXT sends now, from the phase and whether CALL holds a callsign
function cwStep() {
  const call = !!cwCall(), C = cwStyle === "contest";
  switch (cwA.phase) {
    case "rpt": return { step: "tu", label: "TU + LOG", log: true, then: "cq" };
    case "sp-call": return C ? { step: "spreport", label: "REPORT + LOG", log: true, then: "idle" }
      : { step: "spreport", label: "REPORT", then: "sp-rpt" };
    case "sp-rpt": return { step: "sp73", label: "73 + LOG", log: true, then: "idle" };
    case "cq": return call ? { step: "report", label: "REPORT", then: "rpt", start: true } : { step: "cq", label: "CQ", then: "cq" };
    default: return call ? { step: "answer", label: "ANSWER", then: "sp-call", start: true } : { step: "cq", label: "CQ", then: "cq" };
  }
}
function cwShow() {
  $("cw-auto").classList.toggle("contest", cwStyle === "contest");
  for (const b of $("cw-style").children) b.classList.toggle("on", b.dataset.v === cwStyle);
  $("cw-ser").classList.toggle("on", cwSer);
  $("cw-nr").disabled = !cwSer;
  $("cw-acq").classList.toggle("on", cwA.acq);
  $("cw-acq").classList.toggle("listen", cwA.acq && Date.now() >= cwA.busyUntil && cwA.phase === "cq" && !cwCall());
  const st = cwStep();
  $("cw-next").textContent = `NEXT ▸ ${st.label}`;
  $("cw-next").classList.toggle("go", cwA.phase !== "idle" && cwA.phase !== "cq" || (cwA.phase === "cq" && !!cwCall()));
  $("cw-next").title = cwMy.call ? cwStepText(st.step) : "Set your callsign in Settings first";
  const r = cwA.rx, parts = [];
  if (r.rst) parts.push(`RST <b>${esc(r.rst)}</b>`);
  if (r.nr) parts.push(`NR <b>${esc(r.nr)}</b>`);
  if (r.name) parts.push(`<b>${esc(r.name)}</b>`);
  if (r.qth) parts.push(`<b>${esc(r.qth)}</b>`);
  $("cw-heard").innerHTML = parts.length ? `RCVD ${parts.join(" · ")}` : "";
}
function cwNewQso() { cwA.rx = {}; cwA.tOn = null; cwA.heard = ""; cwA.foundCall = ""; $("cw-call").classList.remove("found"); }
async function cwNext() {
  if (!cwMy.call) { toast("Set your callsign in Settings first", true); return; }
  const st = cwStep();
  if (st.step === "cq" && cwA.phase !== "cq") cwNewQso();
  try {
    await cwSendText(cwStepText(st.step));
  } catch { cwAcqSet(false); return; }
  if (st.start) { cwA.tOn = new Date(); cwA.rx = {}; }
  cwA.heard = "";                                   // listen afresh after this transmission
  $("cw-call").classList.remove("found");
  cwA.phase = st.then;
  if (st.step === "cq") cwA.cqLeft--;
  if (st.log) await cwLog();
  if (cwA.phase === "cq" || cwA.phase === "idle") cwA.listenUntil = cwA.busyUntil + (+$("cw-acq-s").value || 6) * 1000;
  cwShow();
}
async function cwLog() {
  const call = cwCall(), on = cwA.tOn || new Date(), off = new Date();
  const ymd = (d) => d.toISOString().slice(0, 10).replaceAll("-", ""), hms = (d) => d.toISOString().slice(11, 19).replaceAll(":", "");
  const q = { call, mode: "CW", tx_offset_hz: 0, rst_sent: "599", rst_rcvd: cwA.rx.rst || "599",
    name: cwA.rx.name || "", qth: cwA.rx.qth || "", qso_date: ymd(on), time_on: hms(on), time_off: hms(off) };
  if (cwSer) { q.stx = cwNr3(); if (cwA.rx.nr) q.srx = cwA.rx.nr; }
  try {
    const r = await api("/api/log/qso", q);
    toast(r.ok === false ? `${call}: ${r.message}` : `Logged ${call} (CW${cwSer ? `, NR ${q.stx}` : ""})`, r.ok === false);
  } catch { /* toast */ }
  if (cwSer) { cwNr = Math.min(99999, cwNr + 1); store.set("cwNr", cwNr); $("cw-nr").value = cwNr; }
  $("cw-call").value = ""; cwCallTouched = 0;
  cwNewQso();
}
// what the other station sends: RST, serial (cut numbers T=0 N=9 O=0 A=1), name, QTH
function cwParse(h) {
  const r = cwA.rx, t = ` ${h} `;
  const m = t.match(/\b(?:RST\s+(?:IS\s+)?)?([1-5][1-9N][9N])\b/);
  if (m) r.rst = m[1].replace(/N/g, "9");
  const n = t.match(/\b(?:5NN|599)\s+(?:NR\s+)?([0-9TNOA]{1,5})\b/);
  if (n) { const v = n[1].replace(/[TO]/g, "0").replace(/N/g, "9").replace(/A/g, "1"); if (/\d/.test(n[1])) r.nr = v; }
  const nm = t.match(/\b(?:NAME|OP)\s+(?:IS\s+|HR\s+)?([A-Z]{2,12})\b/);
  if (nm && !["IS", "HR"].includes(nm[1])) r.name = nm[1];
  const q = t.match(/\bQTH\s+(?:IS\s+|HR\s+)?([A-Z]{2,16})\b/);
  if (q && !["IS", "HR"].includes(q[1])) r.qth = q[1];
}
// fed with every skimmer update: new text of the signals near the own pitch
// (where a caller zero-beats) or of the selected one, while not transmitting
function cwHear(channels) {
  const pitch = cwRadio?.pitch || 700, now = Date.now();
  for (const c of channels) {
    const old = cwA.seen.get(c.id) || "";
    let add = c.text;
    if (old) {
      const tail = old.slice(-30), i = c.text.lastIndexOf(tail);
      add = i >= 0 ? c.text.slice(i + tail.length) : c.text;
    }
    cwA.seen.set(c.id, c.text);
    if (!add || now < cwA.busyUntil) continue;
    if (c.id !== cwSel && Math.abs(c.hz - pitch) > 120) continue;
    cwA.heard = (cwA.heard + add).slice(-300);
  }
  if (cwA.seen.size > 64) cwA.seen = new Map([...cwA.seen].slice(-32));
  if (!cwA.heard) return;
  if (cwA.phase !== "idle") cwParse(cwA.heard);
  // a caller after my CQ: into CALL, highlighted - NEXT sends the report
  if (cwA.phase === "cq" && !cwCall()) {
    const call = cwCallFrom(cwA.heard);
    if (call && call !== cwA.foundCall) {
      cwA.foundCall = call;
      $("cw-call").value = call;
      $("cw-call").classList.add("found");
      toast(`Caller ${call} — NEXT (Enter) sends the report`);
    }
  }
  cwShow();
}
function cwAcqSet(on) {
  cwA.acq = on;
  if (on) {
    cwA.cqLeft = 30;
    if (cwA.phase !== "cq") { cwA.phase = "cq"; cwNewQso(); }
    cwA.listenUntil = Math.max(Date.now(), cwA.busyUntil);
  }
  cwShow();
}
// AUTO CQ: a CQ whenever the listening pause has passed with no caller
setInterval(() => {
  if (!cwA.acq) return;
  const now = Date.now();
  if (now < cwA.busyUntil || cwA.phase !== "cq" || cwCall()) { cwShow(); return; }
  if (now < cwA.listenUntil) { cwShow(); return; }
  if (cwA.cqLeft <= 0) { cwAcqSet(false); toast("Auto CQ: 30 calls without an answer — stopped"); return; }
  cwA.listenUntil = now + 60000;                   // till the send below sets it
  cwNext();
}, 250);
for (const b of $("cw-style").children) b.onclick = () => { cwStyle = b.dataset.v; store.set("cwStyle", cwStyle); cwShow(); };
$("cw-ser").onclick = () => { cwSer = !cwSer; store.set("cwSerial", cwSer); cwShow(); };
$("cw-nr").onchange = (e) => { cwNr = Math.max(1, Math.min(99999, Math.round(+e.target.value) || 1)); e.target.value = cwNr; store.set("cwNr", cwNr); cwShow(); };
$("cw-acq-s").onchange = (e) => { const v = Math.max(2, Math.min(30, Math.round(+e.target.value) || 6)); e.target.value = v; store.set("cwAcqS", v); };
$("cw-name").onchange = (e) => { store.set("cwName", e.target.value.trim().toUpperCase()); cwShow(); };
$("cw-qth").onchange = (e) => { store.set("cwQth", e.target.value.trim().toUpperCase()); cwShow(); };
$("cw-acq").onclick = () => cwAcqSet(!cwA.acq);
$("cw-next").onclick = () => cwNext();
$("cw-reset").onclick = () => { cwAcqSet(false); cwA.phase = "idle"; $("cw-call").value = ""; cwCallTouched = 0; cwNewQso(); cwShow(); };
$("cw-call").addEventListener("input", () => { $("cw-call").classList.remove("found"); cwShow(); });
cwShow();
$("cw-sent-clear").onclick = () => { $("cw-sent").innerHTML = ""; };
$("cw-stop").onclick = () => (cwSidetoneStop(false), cwAcqSet(false), api("/api/cw/stop", {})).then(() => toast("CW stopped after the current chunk")).catch(() => {});

// ---------------------------------------------------------------- RTTY skimmer + AFSK
let rtState = { channels: [] }, rtSel = null;
const RT_SIDES = ["LSB", "DATA-L", "RTTY-L", "CW-R"];
function rtRf(tone) {                          // the signal's centre on the air
  const v = radio.vfo;
  if (!v?.freq_hz) return null;
  return RT_SIDES.includes(v.mode) ? v.freq_hz - tone : v.freq_hz + tone;
}
const RT_TX_MODES = ["DATA-L", "DATA-U", "USB"];
function renderRtty(s) {
  rtState = s;
  $("rt-on").classList.toggle("on", !!s.enabled);
  $("rt-rev").classList.toggle("on", !!s.rev);
  $("rt-side").textContent = s.upper_mark ? "MARK ↑" : "MARK ↓";
  const txOk = RT_TX_MODES.includes(s.mode);
  $("rt-stat").textContent = s.sending ? "SENDING" : (txOk ? "" : `TX needs DATA-L / DATA-U (radio: ${s.mode || "—"})`);
  $("rt-stat").classList.toggle("rt-sending", !!s.sending);
  $("rt-send").disabled = !!s.sending;
  $("rt-count").textContent = s.enabled ? `${s.channels.length} signal${s.channels.length === 1 ? "" : "s"}` : "";
  const body = $("rt-body");
  if (!s.enabled || !s.channels.length) {
    body.innerHTML = `<tr class="empty"><td colspan="5">${s.enabled ? "Listening … no RTTY signal in the passband yet." : "Switch DECODE on — every RTTY signal in the passband gets a row. Click one to follow it."}</td></tr>`;
  } else {
    body.innerHTML = s.channels.map((c) => {
      const rf = rtRf(c.hz);
      return `<tr data-id="${c.id}" class="${c.id === rtSel ? "sel" : ""}"><td class="n">${Math.round(c.hz)}</td>` +
        `<td class="n">${rf ? (rf / 1000).toFixed(2) : "—"}</td><td class="n">${c.snr}</td><td class="n">${c.q}</td>` +
        `<td class="msg cw-tail"><span>${esc(c.text.replace(/\n+/g, " ").slice(-120))}</span></td></tr>`;
    }).join("");
    for (const tr of body.querySelectorAll("tr[data-id]")) tr.onclick = () => {
      rtSel = +tr.dataset.id;
      const c = rtState.channels.find((x) => x.id === rtSel);
      if (c) { $("rt-txhz").value = Math.round(c.hz); store.set("rttyTxHz", Math.round(c.hz)); }   // answer on its frequency
      renderRtty(rtState);
    };
  }
  const sel = s.channels.find((c) => c.id === rtSel);
  $("rt-sel-lbl").textContent = sel ? `${Math.round(sel.hz)} Hz · ${(rtRf(sel.hz) / 1000).toFixed(2)} kHz · Q ${sel.q} %` : "no signal selected";
  if (sel) {
    const t = $("rt-text");
    const atEnd = t.scrollTop + t.clientHeight >= t.scrollHeight - 8;
    t.innerHTML = streamHtml(sel);
    if (atEnd) t.scrollTop = t.scrollHeight;
    const c = cwCallFrom(sel.text.toUpperCase());
    if (c && Date.now() - rtCallTouched > 20000) $("rt-call").value = c;
  }
}
let rtCallTouched = 0;
$("rt-call").addEventListener("input", () => { rtCallTouched = Date.now(); });
$("rt-txhz").value = store.get("rttyTxHz", 2210);
$("rt-txhz").onchange = (e) => store.set("rttyTxHz", Math.max(300, Math.min(2600, +e.target.value || 2210)));
$("rt-txhz-def").onclick = () => { $("rt-txhz").value = 2210; store.set("rttyTxHz", 2210); };
async function loadRtty() { try { renderRtty(await api("/api/rtty")); } catch { /* backend down */ } }
ws("/ws/rtty", (m) => { if (m.t === "rtty") renderRtty(m); });
loadRtty();
setInterval(loadRtty, 10000);
$("rt-on").onclick = async () => { try { renderRtty(await api("/api/rtty/enable", { on: !rtState.enabled })); } catch { /* toast */ } };
$("rt-rev").onclick = async () => { try { renderRtty(await api("/api/rtty/rev", { on: !rtState.rev })); } catch { /* toast */ } };
$("rt-clear").onclick = async () => { try { renderRtty(await api("/api/rtty/clear", {})); $("rt-text").textContent = ""; } catch { /* toast */ } };
$("rt-send").onclick = async () => {
  const text = $("rt-msg").value.trim();
  if (!text) return;
  const hz = Math.max(300, Math.min(2600, +$("rt-txhz").value || 2210));
  try {
    const r = await api("/api/rtty/send", { text: text.toUpperCase(), hz });
    toast(`Sending RTTY at ${hz} Hz (${r.seconds} s)`);
    $("rt-msg").value = "";
    const row = document.createElement("div");
    row.innerHTML = `<span class="t">${new Date().toISOString().slice(11, 19)}</span>${esc(text.toUpperCase())}`;
    $("rt-sent").appendChild(row);
    $("rt-sent").scrollTop = $("rt-sent").scrollHeight;
  } catch { /* toast */ }
};
$("rt-msg").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("rt-send").click(); } });
$("rt-stop").onclick = () => api("/api/rtty/stop", {}).then(() => toast("RTTY stopped")).catch(() => {});
$("rt-sent-clear").onclick = () => { $("rt-sent").innerHTML = ""; };
// RTTY macros: click puts the text into the send line (Enter / SEND transmits)
const RT_MACROS = [
  ["CQ", "CQ CQ CQ DE {MY} {MY} {MY} PSE K"], ["CALL", "{CALL} DE {MY} {MY} K"],
  ["599", "{CALL} DE {MY} TU UR 599 599 {LOC} {LOC} BK"], ["TU", "{CALL} TU 73 DE {MY} SK"],
  ["AGN", "AGN AGN PSE"], ["QRZ", "QRZ? DE {MY} K"], ["RY", "RYRYRYRYRYRYRYRYRYRY"],
];
$("rt-macro-btns").innerHTML = RT_MACROS.map(([n]) => `<button class="btn sm rt-mac" data-n="${n}">${n}</button>`).join("");
for (const b of document.querySelectorAll(".rt-mac")) {
  const tpl = RT_MACROS.find(([n]) => n === b.dataset.n)[1];
  b.title = tpl;
  b.onclick = () => {
    const call = $("rt-call").value.trim().toUpperCase();
    if (tpl.includes("{CALL}") && !call) { toast("No callsign — select a signal or type one into CALL", true); $("rt-call").focus(); return; }
    $("rt-msg").value = tpl.replaceAll("{MY}", cwMy.call).replaceAll("{LOC}", cwMy.loc).replaceAll("{CALL}", call);
    $("rt-msg").focus();
  };
}

// ---------------------------------------------------------------- JTTY
// WSJT-X 3.2+'s keyboard mode: messages instead of channels - every message
// a row (growing while it arrives), a click follows that station's frequency
// (its conversation in Text, CALL and TX taken over). Sent any time.
let jtState = { msgs: [], enabled: false }, jtSelHz = null, jtCallTouched = 0, jtBandsBuilt = false;
const JT_NEAR = 15;                                   // Hz: the same station
const JT_TX_MODES = ["DATA-U", "USB"];
const jtUtc = (t) => new Date(t * 1000).toISOString().slice(11, 19);
// growing RX "…", own TX "sending …" / "not sent"
const jtSuffix = (m) => m.dir === "tx" ? (m.sending ? " · sending …" : m.term === 2 ? " · not sent" : "")
  : m.term === 0 ? " …" : "";
function renderJtty(s) {
  jtState = s;
  $("jt-on").classList.toggle("on", !!s.enabled);
  if (!jtBandsBuilt && s.bands) {
    $("jt-band").innerHTML = `<option value="">—</option>` +
      s.bands.map(([b, hz]) => `<option value="${hz}">${b} m · ${(hz / 1e6).toFixed(3)}</option>`).join("");
    jtBandsBuilt = true;
  }
  const mode = radio.vfo?.mode;
  const stat = s.sending ? "SENDING"
    : s.state === "starting" ? "STARTING … (decoder set-up, ~25 s)"
    : s.state === "error" ? `ERROR: ${s.error}`
    : !s.available ? "jttyd not installed (decoder/jttyd)"
    : mode && !JT_TX_MODES.includes(mode) ? `TX needs DATA-U / USB (radio: ${mode})` : "";
  $("jt-stat").textContent = stat;
  $("jt-stat").classList.toggle("rt-sending", !!s.sending);
  $("jt-send").disabled = !!s.sending;
  const msgs = s.msgs || [];
  $("jt-count").textContent = s.enabled ? `${msgs.length} message${msgs.length === 1 ? "" : "s"}` : "";
  const body = $("jt-body"), tbl = body.closest(".tbl");
  const atEnd = tbl.scrollTop + tbl.clientHeight >= tbl.scrollHeight - 8;
  if (!s.enabled || !msgs.length) {
    body.innerHTML = `<tr class="empty"><td colspan="4">${s.enabled ? (s.state === "ready" ? "Listening … no JTTY message in the passband yet." : "Starting the decoder …") : "Switch DECODE on — every JTTY message in the passband gets a row. Click one to follow that station."}</td></tr>`;
  } else {
    body.innerHTML = msgs.slice(-80).map((m) => {
      const sel = jtSelHz != null && Math.abs(m.hz - jtSelHz) <= JT_NEAR;
      const tx = m.dir === "tx";
      const cls = [sel ? "sel" : "", tx ? "jt-tx" : "", !tx && m.term === 0 ? "jt-growing" : ""].filter(Boolean).join(" ");
      return `<tr data-hz="${m.hz}" class="${cls}"><td>${jtUtc(m.utc)}</td>` +
        `<td class="n">${Math.round(m.hz)}</td><td class="n">${tx ? "TX" : m.snr}</td>` +
        `<td class="msg"><span>${esc(m.text)}${jtSuffix(m)}</span></td></tr>`;
    }).join("");
    for (const tr of body.querySelectorAll("tr[data-hz]")) tr.onclick = () => {
      jtSelHz = +tr.dataset.hz;
      $("jt-txhz").value = Math.round(jtSelHz); store.set("jttyTxHz", Math.round(jtSelHz));   // answer on its frequency
      jtCallTouched = 0;
      renderJtty(jtState);
    };
    if (atEnd) tbl.scrollTop = tbl.scrollHeight;
  }
  // Text: the selected station's conversation (every message on its frequency)
  const near = jtSelHz == null ? [] : msgs.filter((m) => Math.abs(m.hz - jtSelHz) <= JT_NEAR);
  $("jt-sel-lbl").textContent = jtSelHz == null ? "no station selected"
    : `${Math.round(jtSelHz)} Hz · ${near.length} message${near.length === 1 ? "" : "s"}`;
  const t = $("jt-text");
  const tEnd = t.scrollTop + t.clientHeight >= t.scrollHeight - 8;
  // both sides of the conversation: RX as received, TX in the transmit colour
  t.innerHTML = near.map((m) => {
    const tx = m.dir === "tx";
    return `<div class="jt-line ${tx ? "tx" : "rx"}"><span class="t">${jtUtc(m.utc)}</span>` +
      `<span class="d">${tx ? "TX" : "RX"}</span><span class="x">${esc(m.text)}${jtSuffix(m)}</span></div>`;
  }).join("");
  if (tEnd) t.scrollTop = t.scrollHeight;
  const heard = near.filter((m) => m.dir !== "tx");          // the call comes from what they sent
  if (heard.length) {
    const c = cwCallFrom(heard.map((m) => m.text).join(" ").toUpperCase());
    if (c && !jtCallTouched) $("jt-call").value = c;      // a typed call stays until a station is clicked
  }
}
$("jt-call").addEventListener("input", (e) => { jtCallTouched = e.target.value.trim() ? Date.now() : 0; });
$("jt-txhz").value = store.get("jttyTxHz", 1500);
$("jt-txhz").onchange = (e) => store.set("jttyTxHz", Math.max(300, Math.min(2600, Math.round(+e.target.value) || 1500)));
$("jt-txhz-def").onclick = () => { $("jt-txhz").value = 1500; store.set("jttyTxHz", 1500); };
async function loadJtty() { try { renderJtty(await api("/api/jtty")); } catch { /* backend down */ } }
ws("/ws/jtty", (m) => { if (m.t === "jtty") renderJtty(m); });
loadJtty();
setInterval(loadJtty, 10000);
$("jt-on").onclick = async () => {
  $("jt-on").disabled = true;
  try { renderJtty(await api("/api/jtty/enable", { on: !jtState.enabled })); } catch { /* toast */ } finally { $("jt-on").disabled = false; }
};
$("jt-clear").onclick = async () => { try { jtSelHz = null; renderJtty(await api("/api/jtty/clear", {})); } catch { /* toast */ } };
$("jt-band").onchange = async (e) => {
  const hz = +e.target.value;
  if (!hz) return;
  try {
    await api("/api/frequency", { hz, vfo: "A" });
    await api("/api/mode", { mode: "DATA-U" });
    toast(`JTTY: VFO A ${(hz / 1e6).toFixed(3)} MHz DATA-U`);
  } catch { /* toast */ }
  e.target.value = "";
};
$("jt-send").onclick = async () => {
  const text = $("jt-msg").value.trim().toUpperCase().replace(/\s+/g, " ");
  if (!text) return;
  const hz = Math.max(300, Math.min(2600, Math.round(+$("jt-txhz").value) || 1500));
  try {
    await api("/api/jtty/send", { text, hz });
    toast(`Sending JTTY at ${hz} Hz`);
    $("jt-msg").value = "";
    const row = document.createElement("div");
    row.innerHTML = `<span class="t">${new Date().toISOString().slice(11, 19)}</span>${esc(text)}`;
    $("jt-sent").appendChild(row);
    $("jt-sent").scrollTop = $("jt-sent").scrollHeight;
  } catch { /* toast */ }
};
$("jt-msg").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("jt-send").click(); } });
$("jt-stop").onclick = () => api("/api/jtty/stop", {}).then(() => toast("JTTY stopped")).catch(() => {});
$("jt-sent-clear").onclick = () => { $("jt-sent").innerHTML = ""; };
// JTTY macros: WSJT-X's F-key forms - every call once, no RTTY doubling: JTTY's
// FEC needs no repetition, and its compact atoms carry each of these in 1-3
// frames ("CQ DJ0SH CQ" = 1 frame, 1.9 s; "CQ CQ DJ0SH DJ0SH JO62" was 5)
const JT_MACROS = [
  ["CQ", "CQ {MY} CQ"], ["CALL", "{CALL} {MY}"], ["MY", "{MY}"], ["599", "{CALL} 599 {LOC}"],
  ["TU CQ", "{CALL} TU CQ {MY} CQ"], ["73", "{CALL} TU 73 {MY}"], ["AGN", "{CALL} AGN?"], ["QRZ", "QRZ? {MY}"],
];
$("jt-macro-btns").innerHTML = JT_MACROS.map(([n]) => `<button class="btn sm jt-mac" data-n="${n}">${n}</button>`).join("");
for (const b of document.querySelectorAll(".jt-mac")) {
  const tpl = JT_MACROS.find(([n]) => n === b.dataset.n)[1];
  b.title = tpl;
  b.onclick = () => {
    const call = $("jt-call").value.trim().toUpperCase();
    if (tpl.includes("{CALL}") && !call) { toast("No callsign — select a station or type one into CALL", true); $("jt-call").focus(); return; }
    $("jt-msg").value = tpl.replaceAll("{MY}", cwMy.call).replaceAll("{LOC}", cwMy.loc).replaceAll("{CALL}", call);
    $("jt-msg").focus();
  };
}

// ---------------------------------------------------------------- MFSK32
// The skimmer as RTTY (every MFSK32 signal in the passband a row, a click
// follows it); fldigi-compatible, upper and lower case as typed.
let mfState = { channels: [] }, mfSel = null, mfCallTouched = 0;
const MF_TX_MODES = ["DATA-U", "USB", "DATA-L"];
function renderMfsk(s) {
  mfState = s;
  $("mf-on").classList.toggle("on", !!s.enabled);
  $("mf-side").textContent = s.reverse ? "REV (LSB)" : "USB";
  const txOk = MF_TX_MODES.includes(s.mode);
  $("mf-stat").textContent = s.sending ? "SENDING" : (txOk ? "" : `TX needs DATA-U / USB (radio: ${s.mode || "—"})`);
  $("mf-stat").classList.toggle("rt-sending", !!s.sending);
  $("mf-send").disabled = !!s.sending;
  $("mf-count").textContent = s.enabled ? `${s.channels.length} signal${s.channels.length === 1 ? "" : "s"}` : "";
  const body = $("mf-body");
  if (!s.enabled || !s.channels.length) {
    body.innerHTML = `<tr class="empty"><td colspan="5">${s.enabled ? "Listening … no MFSK32 signal in the passband yet." : "Switch DECODE on — every MFSK32 signal in the passband gets a row. Click one to follow it."}</td></tr>`;
  } else {
    body.innerHTML = s.channels.map((c) => {
      const rf = rtRf(c.hz);
      return `<tr data-id="${c.id}" class="${c.id === mfSel ? "sel" : ""}"><td class="n">${Math.round(c.hz)}</td>` +
        `<td class="n">${rf ? (rf / 1000).toFixed(2) : "—"}</td><td class="n">${c.snr}</td><td class="n">${c.q}</td>` +
        `<td class="msg cw-tail"><span>${esc(c.text.replace(/\n+/g, " ").slice(-120))}</span></td></tr>`;
    }).join("");
    for (const tr of body.querySelectorAll("tr[data-id]")) tr.onclick = () => {
      mfSel = +tr.dataset.id;
      mfCallTouched = 0;
      const c = mfState.channels.find((x) => x.id === mfSel);
      if (c) { $("mf-txhz").value = Math.round(c.hz); store.set("mfskTxHz", Math.round(c.hz)); }   // answer on its frequency
      renderMfsk(mfState);
    };
  }
  const sel = s.channels.find((c) => c.id === mfSel);
  $("mf-sel-lbl").textContent = sel ? `${Math.round(sel.hz)} Hz · ${(rtRf(sel.hz) / 1000).toFixed(2)} kHz · Q ${sel.q}` : "no signal selected";
  if (sel) {
    const t = $("mf-text");
    const atEnd = t.scrollTop + t.clientHeight >= t.scrollHeight - 8;
    t.innerHTML = streamHtml(sel);
    if (atEnd) t.scrollTop = t.scrollHeight;
    const c = cwCallFrom(sel.text.toUpperCase());
    if (c && !mfCallTouched) $("mf-call").value = c;
  }
}
$("mf-call").addEventListener("input", (e) => { mfCallTouched = e.target.value.trim() ? Date.now() : 0; });
$("mf-txhz").value = store.get("mfskTxHz", 1500);
$("mf-txhz").onchange = (e) => store.set("mfskTxHz", Math.max(400, Math.min(2400, +e.target.value || 1500)));
$("mf-txhz-def").onclick = () => { $("mf-txhz").value = 1500; store.set("mfskTxHz", 1500); };
async function loadMfsk() { try { renderMfsk(await api("/api/mfsk")); } catch { /* backend down */ } }
ws("/ws/mfsk", (m) => { if (m.t === "mfsk") renderMfsk(m); });
loadMfsk();
setInterval(loadMfsk, 10000);
$("mf-on").onclick = async () => { try { renderMfsk(await api("/api/mfsk/enable", { on: !mfState.enabled })); } catch { /* toast */ } };
$("mf-clear").onclick = async () => { try { renderMfsk(await api("/api/mfsk/clear", {})); $("mf-text").textContent = ""; } catch { /* toast */ } };
$("mf-send").onclick = async () => {
  const text = $("mf-msg").value.trim();
  if (!text) return;
  const hz = Math.max(400, Math.min(2400, +$("mf-txhz").value || 1500));
  try {
    const r = await api("/api/mfsk/send", { text, hz });
    toast(`Sending MFSK32 at ${hz} Hz (${r.seconds} s)`);
    $("mf-msg").value = "";
    const row = document.createElement("div");
    row.innerHTML = `<span class="t">${new Date().toISOString().slice(11, 19)}</span>${esc(text)}`;
    $("mf-sent").appendChild(row);
    $("mf-sent").scrollTop = $("mf-sent").scrollHeight;
  } catch { /* toast */ }
};
$("mf-msg").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("mf-send").click(); } });
$("mf-stop").onclick = () => api("/api/mfsk/stop", {}).then(() => toast("MFSK32 stopped")).catch(() => {});
$("mf-sent-clear").onclick = () => { $("mf-sent").innerHTML = ""; };
// MFSK32 macros (fldigi style; case as written)
const MF_MACROS = [
  ["CQ", "CQ CQ CQ de {MY} {MY} {MY} pse k"], ["CALL", "{CALL} de {MY} {MY} pse k"],
  ["RST", "{CALL} de {MY} - ur RST 599 599 - loc {LOC} - {CALL} de {MY} k"],
  ["TU", "{CALL} de {MY} - tnx for the QSO, 73 - {CALL} de {MY} sk"],
  ["AGN", "{CALL} pse agn - {MY} k"], ["QRZ", "QRZ? de {MY} k"],
];
$("mf-macro-btns").innerHTML = MF_MACROS.map(([n]) => `<button class="btn sm mf-mac" data-n="${n}">${n}</button>`).join("");
for (const b of document.querySelectorAll(".mf-mac")) {
  const tpl = MF_MACROS.find(([n]) => n === b.dataset.n)[1];
  b.title = tpl;
  b.onclick = () => {
    const call = $("mf-call").value.trim().toUpperCase();
    if (tpl.includes("{CALL}") && !call) { toast("No callsign — select a signal or type one into CALL", true); $("mf-call").focus(); return; }
    $("mf-msg").value = tpl.replaceAll("{MY}", cwMy.call).replaceAll("{LOC}", cwMy.loc).replaceAll("{CALL}", call);
    $("mf-msg").focus();
  };
}

// ---------------------------------------------------------------- station statistics
// Beside Globe: who heard us on this band (PSK Reporter, fetched by the Pi at
// most every 5 min and only after a transmission) and the QRZ page views.
function ago(t) {
  if (!t) return "never";
  const m = Math.round((Date.now() / 1000 - t) / 60);
  return m < 1 ? "just now" : `${m} min ago`;
}
async function loadStats() {
  let s;
  try { s = await api("/api/stats"); } catch { return; }
  const p = s.psk || {}, q = s.qrz || {};
  $("st-psk").hidden = p.enabled === false;               // Settings ▸ FT8: switched off
  $("st-qrz").hidden = q.enabled === false;
  // receivers · DXCC entities · farthest km (the words in the tooltip: short, the place is reserved)
  $("st-psk-v").textContent = p.n ? `${p.n} · ${p.countries} · ${p.far_km ? p.far_km.toLocaleString("de-DE") + " km" : "—"}` : (p.error ? "!" : "0");
  $("st-psk").title = `PSK Reporter: stations that heard you on ${p.band || "this band"} in the last ${p.window_min || 30} min` +
    `\nshown: receivers · DXCC entities · farthest\n${p.n || 0} receivers, ${p.countries || 0} DXCC entities` + (p.far_call ? `, farthest ${p.far_call} ${p.far_km} km` : "") +
    `\nupdated ${ago(p.updated)} — fetched at most every 5 min, 5 min after a transmission` + (p.waiting ? " (one is due)" : "") +
    (p.error ? `\nerror: ${p.error}` : "");
  $("st-psk").classList.toggle("dim", !p.n);
  const qv = q.views != null ? q.views.toLocaleString("de-DE") : (q.configured ? "…" : "—");
  $("st-qrz-v").textContent = qv + (q.today ? ` +${q.today}` : "");
  $("st-qrz").title = q.configured
    ? `QRZ.com: views of your QRZ page${q.views != null ? ` — ${q.views}, today +${q.today ?? 0}` : ""}\nupdated ${ago(q.updated)} (every 5 min)` + (q.error ? `\n${q.error}` : "")
    : "QRZ.com: set up the QRZ login (Settings ▸ Log) - needs a QRZ XML subscription";
  $("st-qrz").classList.toggle("dim", q.views == null);
  // the countdowns to the next fetch, in the Pi's clock (now: its time at this answer)
  stSkew = p.now ? p.now - Date.now() / 1000 : 0;
  stNext = { psk: p.next || null, qrz: q.next || null };
  stTick();
}
// time to the next fetch beside each figure (dim, its width reserved): m:ss, ticking each second; at 0 "…"
// until the fetch is in (the Pi looks every 10 s) - then the figures are reloaded.
// PSK without a transmission: "–" (no query is due).
let stNext = { psk: null, qrz: null }, stSkew = 0, stReload = 0;
function stTick() {
  const now = Date.now() / 1000 + stSkew;
  for (const k of ["psk", "qrz"]) {
    const el = $(`st-${k}-cd`), t = stNext[k];
    if (!el) continue;
    let txt = "–", tip = k === "psk" ? "next PSK Reporter query: after your next transmission (+5 min)" : "no QRZ lookup scheduled";
    if (t) {
      const s = Math.round(t - now);
      txt = s > 0 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "…";
      tip = s > 0 ? `next ${k === "psk" ? "PSK Reporter query" : "QRZ lookup"} in ${txt}` : "fetching…";
      if (s <= -12 && Date.now() - stReload > 30000) { stReload = Date.now(); loadStats(); }   // at most every 30 s
    }
    el.textContent = txt;
    el.title = tip;
  }
}
loadStats();
setInterval(loadStats, 60000);
setInterval(stTick, 1000);

// ---------------------------------------------------------------- DIGIMODES tabs
// CW · RTTY · JTTY · MFSK32 in one panel (as TM-V71 Remote): the tab shows a
// mode, its decoder keeps running while another one is shown - a dot on the
// tab tells which decoders are on.
const DM_ON = { cw: "cw-on", rtty: "rt-on", jtty: "jt-on", mfsk: "mf-on" };
function dmShow(mode) {
  if (!DM_ON[mode]) mode = "cw";
  for (const p of document.querySelectorAll("#digimodes .dm-pane")) p.hidden = p.dataset.dm !== mode;
  for (const b of $("dm-tabs").children) {
    b.classList.toggle("on", b.dataset.dm === mode);
    b.setAttribute("aria-selected", String(b.dataset.dm === mode));
  }
  $("digimodes").dataset.mode = mode;
  if (typeof pidxLit === "function" && $("pidx")?.children.length) pidxLit();   // its accent colour
  if (typeof dmLive === "function" && $("dm-decode")) dmLive();
}
// one DECODE in the head (after the title) for the mode shown; the modes'
// own DECODE buttons stay in the page, hidden, and do the work
function dmLive() {
  for (const b of $("dm-tabs").children) b.classList.toggle("live", !!$(DM_ON[b.dataset.dm])?.classList.contains("on"));
  const own = $(DM_ON[$("digimodes").dataset.mode]);
  $("dm-decode").classList.toggle("on", !!own?.classList.contains("on"));
  $("dm-decode").title = own?.title || "";
}
for (const id of Object.values(DM_ON)) {
  $(id).hidden = true;
  new MutationObserver(dmLive).observe($(id), { attributes: true, attributeFilter: ["class"] });
}
$("dm-decode").onclick = () => $(DM_ON[$("digimodes").dataset.mode]).click();
for (const b of $("dm-tabs").children) b.onclick = () => { store.set("dmMode", b.dataset.dm); dmShow(b.dataset.dm); };
dmShow(store.get("dmMode", "cw"));
setInterval(dmLive, 1000);
dmLive();

// ---------------------------------------------------------------- panel index
// On the right edge, one entry per panel (hidden ones left out); a click
// scrolls to the panel's top, just under the fixed title bar. The panel in
// view is lit.
const PIDX = [["#vfo", "VFO", "VFO"], ["#pttp", "PTT", "PTT · Memory"], ["#audiop", "AUDIO", "Audio"],
  ["#digi", "DIGI", "DIGI · FT8 / FT4"], ["#digimodes", "MODES", "Digimodes · CW · RTTY · JTTY · MFSK32"],
  ["#hackrf", "HRF", "HackRF waterfall"], ["#log", "LOG", "Log"]];
function pidxBuild() {
  $("pidx").innerHTML = PIDX.filter(([sel]) => { const el = document.querySelector(sel); return el && !el.classList.contains("panel-off"); })
    .map(([sel, short, name]) => `<button type="button" data-sel="${sel}" title="${esc(name)}">${short}</button>`).join("");
  pidxLit();
}
function pidxLit() {
  // the panel whose top part is in view (below the title bar)
  const bar = document.querySelector(".topbar")?.getBoundingClientRect().bottom || 0;
  let cur = null;
  for (const b of $("pidx").children) {
    const r = document.querySelector(b.dataset.sel).getBoundingClientRect();
    if (r.top <= bar + 120) cur = b;
  }
  if (!cur) cur = $("pidx").firstElementChild;
  // at the end of the page the last panels cannot scroll up to the bar: then
  // the last one in view is lit (LOG, when it was clicked)
  if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4) {
    for (const b of $("pidx").children)
      if (document.querySelector(b.dataset.sel).getBoundingClientRect().top < window.innerHeight - 80) cur = b;
  }
  for (const b of $("pidx").children) {
    b.classList.toggle("on", b === cur);
    // the panel's accent colour (Settings ▸ Appearance; Digimodes: the mode shown)
    const acc = getComputedStyle(document.querySelector(b.dataset.sel)).getPropertyValue("--accent").trim();
    if (acc) b.style.setProperty("--pc", acc);
  }
}
$("pidx").onclick = (e) => {
  const b = e.target.closest("button[data-sel]");
  if (!b) return;
  const el = document.querySelector(b.dataset.sel);
  const bar = document.querySelector(".topbar")?.getBoundingClientRect().height || 0;
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - bar - 8, behavior: "smooth" });
};
window.addEventListener("scroll", () => requestAnimationFrame(pidxLit), { passive: true });
window.addEventListener("resize", pidxLit);

// ---------------------------------------------------------------- Settings ▸ Appearance
// Panels on/off and their accent colours, per browser (as TM-V71 Remote's Panels tab).
// VFO, PTT and Audio always stay (`fixed`: no tile, only an accent colour) - the radio
// cannot be worked without them; the others get one tile each.
const PANELS = [
  { key: "vfo", sel: "#vfo", name: "VFO", fixed: true },
  { key: "ptt", sel: "#pttp", name: "PTT · Memory", fixed: true },
  { key: "audio", sel: "#audiop", name: "Audio · WebRTC", fixed: true },
  { key: "digi", sel: "#digi", name: "DIGI · FT8/FT4" },
  { key: "digimodes", sel: "#digimodes", name: "Digimodes · CW · RTTY · JTTY · MFSK32" },
  { key: "hackrf", sel: "#hackrf", name: "HackRF waterfall" },
  { key: "log", sel: "#log", name: "Log · Wavelog" },
];
const panelEl = (p) => document.querySelector(p.sel);
// keys this build no longer has are dropped, so SHOW ALL never does nothing
// saved = what SAVE stored; panelsOff / accents = the working copy, shown live as a preview
const savedPanels = () => store.get("panelsOff", []).filter((k) => PANELS.some((p) => p.key === k && !p.fixed));
let panelsOff = new Set(savedPanels());
let accents = store.get("accents", {});

function applyPanels() {
  for (const p of PANELS) panelEl(p)?.classList.toggle("panel-off", panelsOff.has(p.key));
  pidxBuild();                                          // the index: hidden panels out
}
function setPanelHidden(key, hidden) {
  if (hidden) panelsOff.add(key); else panelsOff.delete(key);
  applyPanels();
  // canvases laid out while hidden come up zero-sized: measure again on the way back
  requestAnimationFrame(() => {
    window.dispatchEvent(new Event("resize"));
    if (key === "digi" && !hidden) buildAxis();
    if (key === "hackrf") hrfPanelToggled();      // hidden: the sweep stops, shown: resumes
  });
}
// the station's defaults (Settings ▸ Appearance ▸ SAVE AS DEFAULT, kept on the
// Pi): every browser starts with them, its own colours win
let accentDefaults = {};
api("/api/ui/accents").then((r) => { accentDefaults = r.accents || {}; applyAccents(); }).catch(() => {});
function applyAccents() {
  requestAnimationFrame(() => { if ($("pidx").children.length) pidxLit(); });   // the index takes the new colours
  for (const p of PANELS) {
    const el = panelEl(p), c = accents[p.key] || accentDefaults[p.key];
    if (!el) continue;
    if (c) { el.style.setProperty("--accent", c); el.style.setProperty("--accent-glow", c); }
    else { el.style.removeProperty("--accent"); el.style.removeProperty("--accent-glow"); }
  }
}
function accentNow(el) {                        // the accent in effect, as #rrggbb
  const ctx = document.createElement("canvas").getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillStyle = getComputedStyle(el).getPropertyValue("--accent").trim() || "#000";
  return ctx.fillStyle.startsWith("#") ? ctx.fillStyle : "#000000";
}
function renderAppearance() {
  $("peak-hold").checked = peakOn;
  $("afu-on").checked = afuOn;
  $("afu-plan").value = afuPlan;
  const box = $("panel-list");
  box.textContent = "";
  for (const p of PANELS) {
    if (!panelEl(p) || p.fixed) continue;
    const tile = document.createElement("label");
    tile.className = "switch-label panel-tile";
    tile.title = p.name;
    tile.innerHTML = `<span class="panel-row-txt">${esc(p.name)}</span><input type="checkbox" class="switch">`;
    const cb = tile.querySelector("input");
    cb.checked = !panelsOff.has(p.key);
    tile.classList.toggle("is-off", !cb.checked);
    cb.onchange = () => {
      tile.classList.toggle("is-off", !cb.checked);
      setPanelHidden(p.key, !cb.checked);
      toast(`${p.name}: ${cb.checked ? "shown" : "hidden"}`);
    };
    box.appendChild(tile);
  }
  const grid = $("accent-grid");
  grid.textContent = "";
  for (const p of PANELS) {
    const el = panelEl(p);
    if (!el) continue;
    const row = document.createElement("div");
    row.className = "color-row";
    row.innerHTML = `<input type="color" value="${accentNow(el)}" aria-label="${esc(p.name)} accent">` +
      `<span class="cname">${esc(p.name)}${accents[p.key] ? "" : accentDefaults[p.key] ? ' <small class="dim">(default)</small>' : ' <small class="dim">(theme)</small>'}</span>` +
      `<span class="cprev acc-prev">${esc(p.name.split(" ")[0])}</span>` +
      `<button type="button" class="mini-btn" title="Back to the theme colour">Reset</button>`;
    const prev = row.querySelector(".acc-prev");
    prev.style.color = prev.style.borderColor = accentNow(el);
    row.querySelector("input").oninput = (e) => {
      accents[p.key] = e.target.value;
      applyAccents();
      prev.style.color = prev.style.borderColor = e.target.value;
      row.querySelector(".cname small")?.remove();
    };
    row.querySelector("button").title = "Back to the default colour (the station's, else the theme's)";
    row.querySelector("button").onclick = () => {
      delete accents[p.key];
      applyAccents();
      renderAppearance();
    };
    grid.appendChild(row);
  }
}
$("panels-all").onclick = () => {
  for (const k of [...panelsOff]) setPanelHidden(k, false);
  renderAppearance();
  toast("All panels shown");
};
$("accents-reset").onclick = () => {
  accents = {};
  applyAccents();
  renderAppearance();
  toast("Accent colours back to the theme's");
};
$("peak-hold").onchange = (e) => {
  peakOn = e.target.checked;
  if (!peakOn) pk.held = false;                 // a held display goes at once
  $("tx-meters").classList.toggle("no-peak", !peakOn);
  $("pk-clr").hidden = !peakOn;                 // nothing to clear without peak hold
};
// this browser's colours as the default for every browser (stored on the Pi)
$("appearance-default").onclick = async () => {
  const all = {};
  for (const p of PANELS) { const el = panelEl(p); if (el) all[p.key] = accentNow(el); }
  if (!confirm("Save these accent colours as the default for every browser?\nA browser's own colours still win.")) return;
  try {
    const r = await api("/api/ui/accents", { accents: all });
    accentDefaults = r.accents;
    accents = {};                                  // this browser now follows the defaults
    store.set("accents", accents);
    applyAccents();
    renderAppearance();
    toast("Accent colours saved as the default for every browser");
  } catch { /* toast */ }
};
// AFU lamp: on/off and the frequency plan - shown at once, kept with SAVE
$("afu-on").onchange = (e) => { afuOn = e.target.checked; renderAfu(); };
$("afu-plan").onchange = (e) => { afuPlan = e.target.value; renderAfu(); };
$("appearance-save").onclick = () => {
  store.set("panelsOff", [...panelsOff]);
  store.set("accents", accents);
  store.set("peakHold", peakOn);
  store.set("afuOn", afuOn);
  store.set("afuPlan", afuPlan);
  toast("Appearance saved");
};
// closing Settings without SAVE drops the preview: back to the saved panels and colours
function revertAppearance() {
  const was = new Set(panelsOff);
  panelsOff = new Set(savedPanels());
  accents = store.get("accents", {});
  applyAccents();
  peakOn = store.get("peakHold", true);
  $("tx-meters").classList.toggle("no-peak", !peakOn);
  afuOn = store.get("afuOn", true); afuPlan = store.get("afuPlan", "de"); renderAfu();
  for (const p of PANELS) if (was.has(p.key) !== panelsOff.has(p.key)) setPanelHidden(p.key, panelsOff.has(p.key));
}
applyPanels();
applyAccents();
// at load, once everything is defined: the PO/SWR/ALC/ID digit places with their
// dimmed 8s (the HTML has plain text until the first write)
txVals(0, 0, 0, 0);

// Segment bars (PO … VDD, the S meter): equal columns at 90 % zoom land on
// fractions of a pixel, so the screen rounds the gaps to 1 or 2 pixels and they
// look uneven. Size segment and gap in whole screen pixels instead, centred.
function snapSegBars() {
  const dpr = window.devicePixelRatio || 1;
  for (const el of document.querySelectorAll(".lbar, .dsm-bar")) {
    const n = el.children.length;
    if (!n || !el.offsetWidth) continue;
    const cs = getComputedStyle(el);
    const z = el.getBoundingClientRect().width / el.offsetWidth;          // zoom of this element
    const inner = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const px = z * dpr;                                                     // screen pixels per CSS pixel
    const gapDev = Math.max(1, Math.round(2 * px));
    const segDev = Math.floor((inner * px - gapDev * (n - 1)) / n);
    if (segDev < 1) continue;
    el.style.gridTemplateColumns = `repeat(${n}, ${segDev / px}px)`;
    el.style.columnGap = `${gapDev / px}px`;
    el.style.justifyContent = "center";
  }
}
snapSegBars();
{
  const ro = new ResizeObserver(() => requestAnimationFrame(snapSegBars));
  for (const el of document.querySelectorAll(".lbar, .dsm-bar")) ro.observe(el);
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener?.("change", snapSegBars);
}
