#!/usr/bin/env python3
"""Generate the FT-950 Remote manuals (English + German) into docs/.

Run:  python -I docs/gen_docs.py     (needs fpdf2; fonttools + brotli for the app's fonts)

The look follows the app: its own typefaces (Saira Condensed for titles, IBM
Plex Mono for code, both from frontend/fonts, OFL), its dark panel colour for
the cover and the chapter heads, its amber as the one accent. Body text is
Lato (fonts-lato), set ragged-right in a narrower column; screenshots run the
full width. Symbols none of them has (▸ ✓ ⏸ ...) come from DejaVu. Without
brotli or Lato the build still runs, on DejaVu alone.
"""
import os
import re
import time

from fpdf import FPDF

HERE = os.path.dirname(os.path.abspath(__file__))


def jpeg(path, max_w=1800, quality=88):
    """Screenshots as JPEG for the PDF (a third of the PNG size, no visible loss)."""
    import io
    from PIL import Image
    im = Image.open(path).convert("RGB")
    if im.width > max_w:
        im = im.resize((max_w, round(im.height * max_w / im.width)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=quality, optimize=True)
    buf.seek(0)
    return buf
DEJAVU = "/usr/share/fonts/truetype/dejavu/DejaVuSans%s.ttf"
LATO = "/usr/share/fonts/truetype/lato/Lato-%s.ttf"
APPFONTS = os.path.join(HERE, "..", "frontend", "fonts")
# the app's web fonts (latin subsets): Saira Condensed SemiBold / Bold, IBM Plex Mono
WOFF = {"head": "EJRLQgErUN8XuHNEtX81i9TmEkrnfc9Q962f", "headb": "EJRLQgErUN8XuHNEtX81i9TmEkrnGc5Q962f",
        "mono": "-F63fjptAgt5VM-kVkqdyU8n1i8q1w"}

INK = (15, 20, 25)            # the app's dark panel: cover, chapter heads, code
INK2 = (27, 36, 44)
ACCENT = (184, 106, 0)        # the app's amber as it prints on white
AMBER = (255, 178, 62)        # ... and as it glows on the dark panel
DARK = (27, 39, 49)           # body text
GREY = (96, 110, 122)
PALE = (147, 166, 180)        # dim text on dark
RULE = (214, 222, 228)        # hairlines
CODEBG = INK

LM, RM = 18, 18               # page margins; only titles and section headings start here
BX = 40                       # text, pictures, code and diagrams share this left edge
COL = 210 - RM - BX           # ... and this width (152 mm reads better than 174)
PW = 210
BODY_PT, BODY_LH = 10, 5.5


def _ttf(key):
    """An app web font as a TrueType file fpdf2 can embed (it cannot read
    woff2): converted once into the temp directory. None when that fails."""
    import tempfile
    try:
        src = os.path.join(APPFONTS, WOFF[key] + ".woff2")
        out = os.path.join(tempfile.gettempdir(), "ft950-docs-%s-%d.ttf" % (key, os.path.getmtime(src)))
        if not os.path.exists(out):
            from fontTools.ttLib import TTFont
            f = TTFont(src)
            f.flavor = None
            f.save(out)
        return out
    except Exception as exc:                    # no brotli, no file: DejaVu instead
        print("font %s: %s - using the fallback" % (key, exc))
        return None


def _app_version() -> str:
    """The version the running app reports, read from its one definition.

    The manual used to carry a copy of the number and the two drifted apart —
    the app said 3.4 while the PDFs still said 3.2. Parsed rather than
    imported: importing the config module would load the settings, and reading
    runtime.json has no business in a documentation build.
    """
    src = os.path.join(HERE, "..", "backend", "app", "config.py")
    with open(src, encoding="utf-8") as f:
        m = re.search(r'^APP_VERSION\s*=\s*"([^"]+)"', f.read(), re.M)
    if not m:                       # fail loudly: a wrong version is worse
        raise SystemExit(f"APP_VERSION not found in {src}")
    return m.group(1)


VERSION = _app_version()


class Doc(FPDF):
    """A4 with a quiet running head: product left, current chapter right.

    The chapter caption is what makes a long manual navigable — on any page it
    says which chapter you are in. The cover carries no furniture, and a page
    that opens a chapter has its dark title band instead of the head."""
    title_txt = ""            # document title, shown in the footer
    chapter = ""              # current chapter, shown in the running head
    running_head = False      # off for the cover
    opening = False           # this page opens a chapter -> no head

    def header(self):
        if self.page_no() <= 2 or not self.running_head or self.opening:   # cover, contents
            return
        # absolute positions: a page break inside a paragraph or a list item
        # comes with that block's left margin still set
        self.set_font("HEAD", "", 8.4)
        self.set_char_spacing(0.9)
        self.set_text_color(*ACCENT)
        self.set_xy(LM, 11)
        self.cell(60, 4, "FT-950 REMOTE", align="L")
        self.set_text_color(*GREY)
        cap = self.chapter.replace("  ", "   ").upper()
        w = self.get_string_width(cap) + 0.5
        self.set_xy(PW - RM - w, 11)
        self.cell(w, 4, cap, align="L")
        self.set_char_spacing(0)
        self.set_y(24)

    def footer(self):
        if self.page_no() <= 1:      # the cover carries no furniture; the flag
            return                   # is already back on when this page closes
        self.set_xy(LM, -14)
        self.set_font("BODY", "", 7.8)
        self.set_text_color(*GREY)
        self.cell(120, 5, f"{self.title_txt} · Version {VERSION}", align="L")
        self.set_xy(PW - RM - 20, -14)
        self.set_font("HEAD", "B", 11)
        self.set_text_color(*DARK)
        self.cell(20, 5, str(self.page_no()), align="R")


def new_pdf(title):
    pdf = Doc(orientation="P", unit="mm", format="A4")
    pdf.title_txt = title
    pdf.add_font("DV", "", DEJAVU % "")
    pdf.add_font("DV", "B", DEJAVU % "-Bold")
    pdf.add_font("DV", "I", DEJAVU % "")
    lato = os.path.exists(LATO % "Regular")
    pdf.add_font("BODY", "", LATO % "Regular" if lato else DEJAVU % "")
    pdf.add_font("BODY", "B", LATO % "Bold" if lato else DEJAVU % "-Bold")
    pdf.add_font("BODY", "I", LATO % "Italic" if lato else DEJAVU % "")
    pdf.add_font("HEAD", "", _ttf("head") or (LATO % "Bold" if lato else DEJAVU % "-Bold"))
    pdf.add_font("HEAD", "B", _ttf("headb") or (LATO % "Black" if lato else DEJAVU % "-Bold"))
    pdf.add_font("MN", "", _ttf("mono") or DEJAVU % "Mono")
    pdf.set_fallback_fonts(["DV"], exact_match=False)     # ▸ ✓ ⏸ ↑ ...: not in Lato / Saira
    pdf.set_margins(LM, 24, RM)          # top margin clears the running head
    pdf.set_auto_page_break(True, margin=20)
    pdf.set_title("FT-950 Remote — " + title)
    pdf.set_author("CQ-DJ0SH")
    pdf.set_creator("gen_docs.py (fpdf2)")
    return pdf


def _img_h(path, w):
    from PIL import Image
    with Image.open(path) as im:
        return w * im.height / im.width


def _img_fit(path, w, room=297 - 24 - 20 - 4):
    """Width and height of a picture, narrowed when it is taller than a page
    (a long Settings tab ran over the footer)."""
    w = min(w, COL)                      # never left of the text column
    h = _img_h(path, w)
    return (w * room / h, room) if h > room else (w, h)


def cover(pdf, title, subtitle, lang):
    """Title page, dark like the app: the wordmark, what the thing is, the
    station as it looks on the screen, and when this copy was generated."""
    pdf.running_head = False
    pdf.add_page()
    pdf.set_auto_page_break(False)
    pdf.set_fill_color(*INK)
    pdf.rect(0, 0, PW, 297, style="F")
    pdf.set_fill_color(*AMBER)
    pdf.rect(LM, 30, 14, 1.4, style="F")              # the one accent mark
    pdf.set_xy(LM, 36)
    pdf.set_font("HEAD", "B", 62)
    pdf.set_text_color(*AMBER)
    w = pdf.get_string_width("FT-950 ")
    pdf.cell(w, 22, "FT-950 ")
    pdf.set_text_color(238, 243, 246)
    pdf.cell(0, 22, "REMOTE", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(5)
    pdf.set_font("HEAD", "", 19)
    pdf.set_text_color(238, 243, 246)
    pdf.cell(0, 9, title, new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("BODY", "", 10.5)
    pdf.set_text_color(*PALE)
    note = ("Yaesu FT-950 web remote via the SCU-17 — CAT, WebRTC voice, FT8/FT4, "
            "CW skimmer — for a Raspberry Pi.") if lang == "en" else \
           ("Web-Fernsteuerung für den Yaesu FT-950 über das SCU-17 — CAT, "
            "WebRTC-Sprache, FT8/FT4, CW-Skimmer — für den Raspberry Pi.")
    pdf.ln(2)
    pdf.multi_cell(120, 5.4, note, align="L")
    img = os.path.join(HERE, "screenshots", "vfo.png")
    if os.path.exists(img):
        try:
            y = pdf.get_y() + 12
            w = min(174, 174 * (262 - y) / _img_h(img, 174))
            pdf.image(jpeg(img), x=LM + (174 - w) / 2, y=y, w=w)
            pdf.set_draw_color(50, 66, 80)
            pdf.set_line_width(0.2)
            pdf.rect(LM + (174 - w) / 2, y, w, _img_h(img, w))
        except Exception:
            pass
    # foot of the cover: version, date, source
    pdf.set_xy(LM, 276)
    pdf.set_font("HEAD", "", 10)
    pdf.set_char_spacing(0.6)
    pdf.set_text_color(*AMBER)
    stamp = ("VERSION %s  ·  %s" % (VERSION, time.strftime("%d.%m.%Y"))) if lang == "de" \
            else ("VERSION %s  ·  %s" % (VERSION, time.strftime("%Y-%m-%d")))
    pdf.cell(87, 5, stamp)
    pdf.set_text_color(*PALE)
    pdf.cell(87, 5, "GITHUB.COM/CQ-DJ0SH/FT950-REMOTE", align="R")
    pdf.set_char_spacing(0)
    pdf.set_auto_page_break(True, margin=20)


def toc(pdf, outline, lang):
    """Contents, rendered into the placeholder reserved after the cover: the
    chapter number in amber in its own column, sections dim beneath it, page
    numbers flush right."""
    pdf.set_left_margin(LM)
    pdf.set_x(LM)                        # the placeholder page does not start at the margin
    pdf.set_font("HEAD", "B", 30)
    pdf.set_text_color(*DARK)
    pdf.cell(0, 14, "Inhalt" if lang == "de" else "Contents", new_x="LMARGIN", new_y="NEXT")
    pdf.set_fill_color(*ACCENT)
    pdf.rect(LM, pdf.get_y() + 1, 14, 1.2, style="F")
    pdf.ln(7)
    for e in outline:
        chapter = e.level == 0
        num, _, name = e.name.partition("  ") if chapter else ("", "", e.name)
        if chapter:
            pdf.ln(1.9)
            y = pdf.get_y()
            pdf.set_draw_color(*RULE)
            pdf.set_line_width(0.15)
            pdf.line(LM, y, PW - RM, y)
            pdf.ln(1.5)
            pdf.set_font("HEAD", "B", 12)
            pdf.set_text_color(*ACCENT)
            pdf.set_x(LM)
            pdf.cell(BX - LM - 12, 5.2, num)
            pdf.set_font("BODY", "B", 10.2)
            pdf.set_text_color(*DARK)
        else:
            pdf.set_x(BX - 12)
            pdf.set_font("BODY", "", 9.2)
            pdf.set_text_color(*GREY)
        pdf.cell(130, 4.9 if chapter else 4.5, name)
        pdf.set_x(PW - RM - 12)
        pdf.set_font("HEAD", "B" if chapter else "", 10.5 if chapter else 9.5)
        pdf.set_text_color(*(DARK if chapter else GREY))
        pdf.cell(12, 4.9 if chapter else 4.5, str(e.page_number), align="R",
                 new_x="LMARGIN", new_y="NEXT")


# ---------------------------------------------------------------------------
# Block diagrams. Drawn with fpdf primitives rather than embedded as an image:
# they stay sharp at any zoom, cost no file, and the labels are searchable text.
# ---------------------------------------------------------------------------
BOX_BG = (240, 244, 247)
BOX_ED = (164, 180, 193)
ACC_BG = (252, 240, 220)
LINE = (96, 112, 122)


def _box(pdf, x, y, w, h, title, sub=(), accent=False):
    pdf.set_line_width(0.3)
    pdf.set_draw_color(*(ACCENT if accent else BOX_ED))
    pdf.set_fill_color(*(ACC_BG if accent else BOX_BG))
    pdf.rect(x, y, w, h, style="DF", round_corners=True, corner_radius=1.2)
    pdf.set_xy(x + 1, y + 1.3)
    pdf.set_font("BODY", "B", 7)
    pdf.set_text_color(*(ACCENT if accent else DARK))
    pdf.multi_cell(w - 2, 3.1, title, align="C")
    if sub:
        pdf.set_x(x + 1)
        pdf.set_font("BODY", "", 5.8)
        pdf.set_text_color(*GREY)
        pdf.multi_cell(w - 2, 2.6, "\n".join(sub), align="C")


def _frame(pdf, x, y, w, h, label):
    """Dashed enclosure with a caption — one physical machine."""
    pdf.set_dash_pattern(dash=1.2, gap=1.2)
    pdf.set_draw_color(*BOX_ED)
    pdf.set_line_width(0.25)
    pdf.rect(x, y, w, h, style="D", round_corners=True, corner_radius=2)
    pdf.set_dash_pattern()
    pdf.set_xy(x + 2, y + 1)
    pdf.set_font("BODY", "B", 6.4)
    pdf.set_text_color(*GREY)
    pdf.cell(w - 4, 3.4, label)


def _arrow(pdf, x1, y1, x2, y2, label="", both=False, above=True):
    import math
    pdf.set_draw_color(*LINE)
    pdf.set_fill_color(*LINE)
    pdf.set_line_width(0.3)
    pdf.line(x1, y1, x2, y2)
    a = math.atan2(y2 - y1, x2 - x1)
    for ax, ay, ang in (((x2, y2, a),) if not both
                        else ((x2, y2, a), (x1, y1, a + math.pi))):
        pdf.polygon([(ax, ay),
                     (ax - 1.9 * math.cos(ang) + 1.0 * math.sin(ang),
                      ay - 1.9 * math.sin(ang) - 1.0 * math.cos(ang)),
                     (ax - 1.9 * math.cos(ang) - 1.0 * math.sin(ang),
                      ay - 1.9 * math.sin(ang) + 1.0 * math.cos(ang))], style="F")
    if label:
        pdf.set_font("BODY", "", 5.6)
        pdf.set_text_color(*GREY)
        mx, my = (x1 + x2) / 2, (y1 + y2) / 2
        pdf.set_xy(mx - 14, my - (3.2 if above else -0.6))
        pdf.cell(28, 2.6, label, align="C")


def _chain(pdf, y, x0, items, w, gap, h, accent=(), labels=()):
    """A left-to-right row of boxes joined by arrows. Returns their x spans."""
    xs = []
    x = x0
    for i, (title, sub) in enumerate(items):
        _box(pdf, x, y, w, h, title, sub, accent=(i in accent))
        xs.append((x, x + w))
        x += w + gap
    for i in range(len(items) - 1):
        lbl = labels[i] if i < len(labels) else ""
        _arrow(pdf, xs[i][1] + 0.5, y + h / 2, xs[i + 1][0] - 0.5, y + h / 2, lbl)
    return xs


def _diagram(pdf, height, fn):
    """Reserve the space, keep it on one page, then draw."""
    s = COL / 174                        # drawn for 174 mm from x=18: into the text column
    if pdf.get_y() + height * s > pdf.h - 20:
        pdf.add_page()
    pdf.set_auto_page_break(False)
    y0 = pdf.get_y() + 2
    with pdf.local_context():
        pdf._out("%.5f 0 0 %.5f %.3f %.3f cm" % (s, s, (BX - s * 18) * pdf.k, (1 - s) * (pdf.h - y0) * pdf.k))
        fn(pdf, y0)
    pdf.set_auto_page_break(True, margin=20)
    pdf.set_xy(LM, y0 + height * s)
    pdf.set_text_color(*DARK)


def _cap(pdf, x, y, w, text):
    pdf.set_xy(x, y)
    pdf.set_font("BODY", "I", 6.6)
    pdf.set_text_color(*GREY)
    pdf.multi_cell(w, 3, text, align="C")




def draw_system(pdf, lang):
    de = lang == "de"
    def fn(pdf, y):
        _box(pdf, 18, y + 22, 32, 20, "Browser" if not de else "Browser",
             ("PC / Tablet / Phone", "HTTPS · PWA") if not de else ("PC / Tablet / Handy", "HTTPS · PWA"))
        _frame(pdf, 60, y, 82, 64, "Raspberry Pi (.139)  ·  FT-950 Remote")
        _box(pdf, 64, y + 7, 74, 12, "FastAPI backend (uvicorn, HTTPS :8444)",
             ("REST · WebSocket · WebRTC/Opus",), accent=True)
        _box(pdf, 64, y + 23, 35, 16, "CAT driver", ("ft950.py · 38400 Bd", "status poll 0.1 s"))
        _box(pdf, 103, y + 23, 35, 16, "Audio", ("arecord / aplay 48 kHz", "voice · recorder"))
        _box(pdf, 64, y + 43, 35, 16, "jt9 (WSJT-X)", ("FT8/FT4, 3 cores", "sequencer"))
        _box(pdf, 103, y + 43, 35, 16, "CW skimmer", ("STFT · per-signal", "Morse timing"))
        _box(pdf, 152, y + 14, 40, 14, "Yaesu SCU-17", ("CP2105 CAT · PCM2903B",))
        _box(pdf, 152, y + 36, 40, 14, "Yaesu FT-950", ("CAT · DATA jack",), accent=True)
        _arrow(pdf, 50.5, y + 32, 63.5, y + 13, "HTTPS/WSS", both=True)
        _arrow(pdf, 138.5, y + 21, 151.5, y + 21, "USB", both=True)
        _arrow(pdf, 172, y + 28.5, 172, y + 35.5, "", both=True)
        _box(pdf, 18, y + 52, 32, 12, ".155: TM-V71 Remote", ("HackRF One",))
        _arrow(pdf, 50.5, y + 58, 63.5, y + 51, "/ws/hackrf", above=False)
        _box(pdf, 152, y + 54, 40, 10, "Shelly relay", ("13.8 V of the radio" if not de else "13,8 V des Funkgeräts",))
        _arrow(pdf, 142.5, y + 57, 151.5, y + 59, "HTTP")
    _diagram(pdf, 70, fn)


def draw_audio(pdf, lang):
    de = lang == "de"
    def fn(pdf, y):
        pdf.set_font("BODY", "B", 7.5)
        pdf.set_text_color(*ACCENT)
        pdf.set_xy(18, y); pdf.cell(0, 4, "RECEIVE" if not de else "EMPFANG")
        # the chain sits level with the middle of the four sinks and leaves
        # 20 mm for the arrows fanning out to them
        cy = y + 21.2                                  # middle of the sinks
        xs = _chain(pdf, cy - 7, 18, [
            ("FT-950", ("DATA OUT",)), ("SCU-17 codec", ("48 kHz, 16 bit",)),
            ("Capture", ("UTC-anchored ring",))], 30, 8, 14, accent=(0,))
        bx = 144
        for i, (t, sub) in enumerate([("Browser", ("WebRTC/Opus, RX gain",) if not de else ("WebRTC/Opus, RX-Gain",)),
                                      ("jt9 · waterfall", ("DIGI RX level",) if not de else ("DIGI-RX-Pegel",)),
                                      ("CW skimmer", ("all carriers",) if not de else ("alle Träger",)),
                                      ("Recorder", ("WAV 16 kHz",))]):
            yy = y + i * 11
            _box(pdf, bx, yy, 48, 9.5, t, sub)
            _arrow(pdf, xs[-1][1] + 0.5, cy, bx - 0.5, yy + 4.7)
        y2 = y + 50
        pdf.set_font("BODY", "B", 7.5); pdf.set_text_color(*ACCENT)
        pdf.set_xy(18, y2); pdf.cell(0, 4, "TRANSMIT" if not de else "SENDEN")
        _chain(pdf, y2 + 5, 18, [
            ("Browser mic", ("muted until PTT",) if not de else ("stumm bis PTT",)),
            ("Gain / AGC", ("pre-roll",)), ("Compressor", ("optional",)),
            ("Pre-emphasis", ("+ 3 kHz LP",)), ("Limiter", ("−1 dBFS",)),
            ("SCU-17 → FT-950", ("DATA IN",))], 25, 4.8, 14, accent=(5,))
        _cap(pdf, 18, y2 + 21, 174,
             "FT8/FT4 and TUNE: tones generated on the Pi (ft8code/ft4code) go straight to the codec; "
             "CW is keyed by the radio itself (keyer memory)." if not de else
             "FT8/FT4 und TUNE: Töne vom Pi (ft8code/ft4code) gehen direkt in den Codec; "
             "CW tastet das Funkgerät selbst (Keyer-Speicher).")
    _diagram(pdf, 80, fn)


DIAGRAMS = {"system": draw_system, "audio": draw_audio}


LEAD = re.compile(r"^([A-ZÄÖÜ0-9][^:]{1,44}): (?=\S)")


def _text(pdf, text, x, lh=BODY_LH):
    """One paragraph, ragged right, from column ``x``. A short lead-in before
    the first colon ("Lost: ...", "Title bar: ...") is set bold: most
    paragraphs and list items of the manual open with the name of the control
    they describe, and that is what the eye searches for."""
    pdf.set_left_margin(x)
    pdf.set_x(x)
    pdf.set_text_color(*DARK)
    m = LEAD.match(text)
    if m and ". " not in m.group(1):
        pdf.set_font("BODY", "B", BODY_PT)
        pdf.write(lh, m.group(1) + ": ")
        text = text[m.end():]
    pdf.set_font("BODY", "", BODY_PT)
    pdf.write(lh, text)
    pdf.ln(lh)
    pdf.set_left_margin(LM)


def _room(pdf, need):
    """Start a new page unless ``need`` mm are left on this one."""
    if pdf.get_y() + need > pdf.h - pdf.b_margin:
        pdf.add_page()


def _after(blocks, i):
    """Height the block after a heading needs at least, so the heading is
    never left alone at the foot of a page (a screenshot moves as a whole)."""
    nxt = blocks[i + 1] if i + 1 < len(blocks) else ("p", "")
    if nxt[0] == "img":
        path = os.path.join(HERE, nxt[1])
        if os.path.exists(path):
            return _img_fit(path, nxt[2] if len(nxt) > 2 else 150)[1] + 4
    if nxt[0] == "code":
        return (nxt[1].count("\n") + 1) * 4.7 + 9
    return 18


def render(pdf, blocks):
    for i, (kind, *rest) in enumerate(blocks):
        if kind == "h1":
            # both are set BEFORE the page break: header() runs while the new
            # page is created, so it would otherwise print the previous chapter
            pdf.chapter = rest[0]
            pdf.opening = True
            # a chapter starts on its own page — unless the current one is still
            # untouched, which is the case for the page the ToC placeholder left
            if pdf.get_y() > pdf.t_margin + 0.5 or pdf.page_no() <= 2:
                pdf.add_page()
            pdf.opening = False
            pdf.start_section(rest[0], 0)     # PDF outline + table of contents
            # the dark band of the app across the head of the page: the chapter
            # number in amber, the title in white
            num, _, name = rest[0].partition("  ")
            pdf.set_fill_color(*INK)
            pdf.rect(0, 0, PW, 46, style="F")
            pdf.set_fill_color(*AMBER)
            pdf.rect(LM, 14, 14, 1.2, style="F")
            pdf.set_xy(LM, 20)
            pdf.set_font("HEAD", "B", 40)
            pdf.set_text_color(*AMBER)
            pdf.cell(BX - LM, 16, num)
            size = 30
            pdf.set_font("HEAD", "B", size)
            while pdf.get_string_width(name) > PW - RM - BX and size > 16:
                size -= 1
                pdf.set_font("HEAD", "B", size)
            pdf.set_text_color(240, 244, 247)
            pdf.cell(0, 16, name)
            pdf.set_xy(LM, 56)
        elif kind == "h2":
            pdf.ln(4)
            # Keep the heading with what follows, so a section title never
            # lands at the very bottom of a page.
            _room(pdf, 13 + _after(blocks, i))
            pdf.start_section(rest[0], 1)
            # set from the page margin, left of the text column: the eye runs
            # down the margin to find a section
            pdf.set_fill_color(*ACCENT)
            pdf.rect(LM, pdf.get_y(), 8, 0.9, style="F")
            pdf.ln(2.2)
            pdf.set_x(LM)
            pdf.set_font("HEAD", "B", 15.5)
            pdf.set_text_color(*DARK)
            pdf.multi_cell(0, 7, rest[0], align="L", new_x="LMARGIN", new_y="NEXT")
            pdf.ln(1.6)
        elif kind == "h3":
            # a sub-heading inside a section: no outline entry — it marks a
            # turn in the argument, not a place to navigate to
            pdf.ln(2)
            _room(pdf, 7 + _after(blocks, i))
            pdf.set_x(BX)
            pdf.set_font("HEAD", "", 12.5)
            pdf.set_text_color(*ACCENT)
            pdf.multi_cell(0, 6, rest[0], align="L", new_x="LMARGIN", new_y="NEXT")
            pdf.ln(0.8)
        elif kind == "p":
            _room(pdf, 3 * BODY_LH)                # no single line left behind
            _text(pdf, rest[0], BX)
            pdf.ln(2.4)
        elif kind == "ul":
            for item in rest[0]:
                _room(pdf, 2 * BODY_LH)
                pdf.set_fill_color(*ACCENT)
                pdf.rect(BX + 0.4, pdf.get_y() + BODY_LH / 2 - 0.65, 1.3, 1.3, style="F")
                _text(pdf, item, BX + 5)
                pdf.ln(1.1)
            pdf.ln(1.6)
        elif kind == "code":
            lines = rest[0].split("\n")
            size = 8.4
            pdf.set_font("MN", "", size)
            widest = max(lines, key=len)
            while pdf.get_string_width(widest) > PW - RM - BX - 8 and size > 5.5:
                size -= 0.2
                pdf.set_font("MN", "", size)
            lh, pad = size * 0.56, 3.2
            h = len(lines) * lh + 2 * pad
            _room(pdf, h + 2)
            y = pdf.get_y()
            pdf.set_fill_color(*CODEBG)
            pdf.rect(BX, y, PW - RM - BX, h, style="F", round_corners=True, corner_radius=1.6)
            pdf.set_text_color(214, 224, 231)
            for n, line in enumerate(lines):
                pdf.set_xy(BX + 4, y + pad + n * lh)
                # a trailing comment is dimmed, as an editor would
                code, sep, note = line.partition("   #") if "   #" in line else (line, "", "")
                pdf.cell(pdf.get_string_width(code), lh, code)
                if sep:
                    pdf.set_text_color(*PALE)
                    pdf.cell(0, lh, sep + note)
                    pdf.set_text_color(214, 224, 231)
            pdf.set_xy(LM, y + h + 3.5)
        elif kind == "img":
            path = os.path.join(HERE, rest[0])
            if os.path.exists(path):
                try:
                    w, h = _img_fit(path, rest[1] if len(rest) > 1 else 150)
                    _room(pdf, h + 2)
                    x, y = BX, pdf.get_y()         # the text's left edge
                    pdf.image(jpeg(path), x=x, y=y, w=w)
                    pdf.set_draw_color(*RULE)
                    pdf.set_line_width(0.15)
                    pdf.rect(x, y, w, h)
                    pdf.set_xy(LM, y + h + 4.5)
                except Exception:
                    pass
        elif kind == "diagram":
            DIAGRAMS[rest[0]](pdf, rest[1])
            pdf.ln(2)
        elif kind == "space":
            pdf.ln(rest[0] if rest else 3)


def build(path, title, subtitle, lang, blocks):
    pdf = new_pdf(title)
    cover(pdf, title, subtitle, lang)
    pdf.running_head = True
    pdf.chapter = "Inhalt" if lang == "de" else "Contents"
    pdf.opening = True                   # the contents page has its own big title
    pdf.add_page()
    pdf.opening = False
    pdf.insert_toc_placeholder(lambda p, outline: toc(p, outline, lang), pages=1,
                               allow_extra_pages=True)
    render(pdf, blocks)
    pdf.output(path)
    print("wrote", path, "-", pdf.page_no(), "pages")


if __name__ == "__main__":
    import sys
    sys.path.insert(0, HERE)
    from manual_en import EN
    from manual_de import DE
    build(os.path.join(HERE, "Manual-EN.pdf"), "User & Technical Manual",
          "Yaesu FT-950 web remote", "en", EN)
    build(os.path.join(HERE, "Handbuch-DE.pdf"), "Benutzer- & Technikhandbuch",
          "Yaesu FT-950 Web-Fernsteuerung", "de", DE)
