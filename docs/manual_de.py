"""Deutscher Handbuchinhalt für gen_docs.py — gleiche Blockstruktur wie manual_en.EN."""

DE = [
    ("h1", "1  Überblick"),
    ("p", "FT-950 Remote ist eine Web-Fernbedienung für den Yaesu FT-950, einen "
          "KW/6-m-Transceiver. Die Software läuft auf einem Raspberry Pi neben dem "
          "Funkgerät, spricht über ein Yaesu SCU-17 direkt mit ihm — CAT mit 38400 Bd "
          "und USB-Audio — und stellt die ganze Station als eine einzige HTTPS-Seite "
          "bereit. Kein Hamlib, keine Desktop-Software: Jedes Bedienelement ist auf "
          "den dokumentierten CAT-Befehl des Funkgeräts abgebildet und wird durch "
          "Zurücklesen des Werts überprüft."),
    ("p", "Der Schwerpunkt liegt auf Digitalbetrieb (FT8/FT4 mit dem Decoder von "
          "WSJT-X) und Fern-Sprechfunk über WebRTC. Dazu kommen ein CW-Skimmer, ein "
          "HackRF-Panoramaempfang von einem zweiten Pi, Logbuchführung in Wavelog und "
          "QRZ.com sowie das Ein- und Ausschalten aus der Ferne über ein Shelly-Relais."),
    ("img", "screenshots/vfo.png", 174),
    ("h1", "2  Funktionen"),
    ("ul", [
        "VFO-Feld mit einem LCD nach dem Vorbild des FT-950-Displays: Analoginstrument "
        "im Stil des FT-950, Signalweg als beleuchtete Felder, Betriebsartenlampen, "
        "DSP-Balken, Sieben-Segment-Frequenzanzeige, Ablage (Clarifier), VFO-B sowie "
        "PO/SWR/ALC/ID/AF-Balken beim Senden.",
        "Schalter in der Titelleiste: Split, ANT 1/2, Tuner und ATU-Abstimmung, "
        "CLAR/CLR, FLT · IPO · R.FLT · AGC, VOICE PROFILE und FT8 PROFILE.",
        "Abstimmen per Mausrad oder durch Ziehen an einer Ziffer, Frequenzeingabe, "
        "Band- und Betriebsartentasten, ein Frequenz-Shuttle, CTCSS (ENC/TSQ), MON, "
        "NAR und eine skalierte Einstellung der Sendeleistung.",
        "Sendetaste im Browser mit Watchdog, PTT-LOCK, Roger-Piep, 1750-Hz-Rufton, "
        "MUTE und DROP; 32 Speichertasten (Klick ruft ab, 3 s halten speichert).",
        "Audio in beide Richtungen über WebRTC/Opus: RX/TX-Pegel, Mikrofon-AGC, "
        "Kompressor, Höhenanhebung (Pre-Emphasis), Mikrofon-Echotest, "
        "Empfangsrekorder mit WAV-Download.",
        "FT8/FT4-Dekodierung mit jt9 auf drei CPU-Kernen, Ablaufsteuerung wie in "
        "WSJT-X mit automatischem Antworten, einer Warteschlange für mehrere "
        "Anrufer auf einen CQ, Wasserfall, DXCC- und Worked-before-Markierung; "
        "Spots der gehörten Stationen an PSK Reporter.",
        "KW-Ausbreitung unter dem Wasserfall, mit echtem VOACAP für den eigenen "
        "Locator berechnet: 80-40, 30-20, 17-15, 12-10 und 6m in Grün / Gelb / Rot, "
        "mit Sonne/Mond-Schalter für Tag und Nacht.",
        "DIGIMODES: CW, RTTY, JTTY und MFSK32 in einem Feld mit Umschalter; der "
        "Decoder jeder Betriebsart läuft weiter, während eine andere gezeigt wird.",
        "RTTY-Skimmer: alle RTTY-Signale im Durchlassbereich werden gleichzeitig "
        "dekodiert (45,45 Bd, 170 Hz); Senden als AFSK über den DATA-Eingang, mit "
        "Makros.",
        "CW-Skimmer: Alle CW-Signale im Durchlassbereich werden gleichzeitig "
        "dekodiert; gesendet wird über den eingebauten Keyer des Funkgeräts, mit Makros, "
        "WPM-Regler und Mithörton im Browser (MON); ein CW-Assistent bringt ein QSO mit "
        "einer Taste weiter (QSO- oder Contest-Stil, Seriennummer bei Bedarf, Auto-CQ, "
        "Anrufer-Erkennung, Logbuch).",
        "JTTY, die Tastaturbetriebsart von WSJT-X 3.2+: getippt wie RTTY, jederzeit, "
        "mit Fehlerkorrektur (lesbar bis etwa −15 dB); jede Meldung im Durchlassbereich, "
        "Gespräch pro Station, Makros, Senden über den DATA-Eingang.",
        "MFSK32 wie fldigi (16 Töne, Fehlerkorrektur, etwa 120 WPM, lesbar bis etwa "
        "−11 dB): alle MFSK32-Signale im Durchlassbereich gleichzeitig dekodiert; "
        "Senden über den DATA-Eingang, Groß- und Kleinschreibung, mit Makros.",
        "HackRF-Wasserfall, weitergereicht von TM-V71 Remote, der dem Amateurfunkband "
        "von VFO A folgt.",
        "Logbuch in Wavelog und QRZ.com, Auto-Log in der LOG-Titelzeile schaltbar; "
        "Worked-before-Index aus Wavelog.",
        "QSL-Karte per E-Mail: das eigene Bild mit den QSO-Daten darauf, versandt über "
        "das eigene Mailkonto — für ein QSO, mehrere markierte oder automatisch nach "
        "jedem Log; Stationen, die keine QSL wünschen (QRZ.com), werden übersprungen.",
        "Stromversorgung des Funkgeräts über ein Shelly-Relais mit automatischer "
        "Abschaltung.",
        "Dunkles und helles Design, 90 % Zoom der Felder, als PWA installierbar.",
    ]),

    ("h1", "3  Hardware und Einrichtung des Funkgeräts"),
    ("h2", "Was man braucht"),
    ("ul", [
        "Raspberry Pi mit Debian 13 / Raspberry Pi OS. Ein Raspberry Pi 5 wird "
        "dringend empfohlen: Die FT8/FT4-Dekodierung mit jt9 ist die aufwendigste "
        "Aufgabe, und der Pi 5 dekodiert ein volles Band in einem Bruchteil der Zeit "
        "eines Pi 4. Ein Pi 4 funktioniert, braucht bei Tiefe D2 aber 4–6 s pro "
        "Periode statt 1,5–2 s.",
        "Yaesu SCU-17 zwischen Pi und Funkgerät (USB zum Pi; CAT- und "
        "RTTY/DATA-Kabel zum Funkgerät).",
        "Optional: ein zweiter Pi mit TM-V71 Remote und einem HackRF One "
        "(Panoramaempfang), ein Shelly-Relais in der 13,8-V-Zuleitung des Funkgeräts "
        "(Fernein- und -ausschalten).",
    ]),
    ("h2", "Das SCU-17 am Pi"),
    ("p", "Im SCU-17 stecken ein CP2105-Doppel-UART und ein USB-Codec TI PCM2903B. "
          "Der „Enhanced“-Port des CP2105 (Interface 0) führt CAT, der "
          "„Standard“-Port PTT/CW über RTS/DTR. Der Codec ist der Audioweg zur und "
          "von der DATA-Buchse des Funkgeräts. Tragen Sie in den Einstellungen den "
          "festen Pfad unter /dev/serial/by-id ein — er bleibt auch nach erneutem "
          "Einstecken gleich."),
    ("code", "/dev/serial/by-id/usb-Silicon_Labs_CP2105_..._if00-port0   CAT, 38400 Bd 8N1\n"
             "/dev/serial/by-id/usb-Silicon_Labs_CP2105_..._if01-port0   PTT/CW (RTS/DTR)\n"
             "hw:CARD=CODEC,DEV=0                                        Audio ein/aus"),
    ("h2", "Menüs am Funkgerät"),
    ("ul", [
        "026 CAT RATE = 38400 Bd (3), 027 CAT TOT = 10 ms (0).",
        "031 TX TOT als Sicherheitsnetz für den Fernbetrieb.",
        "050 DATA TX GAIN — Sendepegel von der DATA-Buchse (FT8, TUNE, Sprache). "
        "Mit TUNE so einstellen, dass die Leistung erreicht wird und ALC gerade "
        "eben anspricht.",
        "051 DATA OUTPUT LEVEL — Empfangspegel zum Pi (der Codec hat keinen "
        "Aufnahmeregler).",
        "054/055 (DATA-Shift / VOX) wie in docs/FT8-DECODING.md beschrieben.",
    ]),
    ("p", "Audio vom Pi erreicht das Funkgerät über die DATA-Buchse, die der FT-950 "
          "in den DATA-Betriebsarten (PKT) verwendet. Fern-Sprechfunk läuft deshalb in "
          "DATA-U / DATA-L — das VOICE PROFILE richtet das für das aktuelle Band ein."),

    ("h1", "4  Installation"),
    ("code", "sudo apt install wsjtx voacapl    # jt9, ft8code, ft4code; VOACAP\n"
             "git clone https://github.com/CQ-DJ0SH/ft950-remote /opt/ft950-remote\n"
             "cd /opt/ft950-remote/backend\n"
             "python3 -m venv .venv && .venv/bin/pip install -r requirements.txt\n"
             "mkdir -p certs && cd certs && bash ../../deploy/gen-server-cert.sh /path/to/ca\n"
             "sudo cp ../../deploy/systemd/ft950-remote.service /etc/systemd/system/\n"
             "sudo systemctl enable --now ft950-remote"),
    ("p", "Der Dienst ist unter https://<pi>:8444/ erreichbar. Das Zertifikat ist von "
          "einer privaten Root-CA signiert (gemeinsam mit TM-V71 Remote), mit "
          "zufälliger Seriennummer und der eigenen Adresse des Pi; die CA lässt sich "
          "unter Settings ▸ General und auf dem Ausschalt-Schild herunterladen. "
          "Browser geben das Mikrofon nur über HTTPS frei — installieren Sie die CA "
          "daher einmal auf jedem Gerät."),
    ("p", "Optionaler nächtlicher Neustart, der eine laufende Station schont: "
          "deploy/nightly-reboot.sh (installiert als /usr/local/bin/ft950-nightly-"
          "reboot, root-crontab 00 4 * * *) startet den Pi nur neu, wenn das "
          "Funkgerät aus ist — er lässt die Nacht aus, wenn der FT-950 über CAT "
          "antwortet oder sein Shelly-Relais an ist, und startet neu, wenn das Backend "
          "nicht antwortet. Jede Entscheidung steht im Journal (journalctl -t "
          "nightly-reboot)."),
    ("p", "Danach Settings ▸ General öffnen: Rufzeichen, Locator, CAT-Port und "
          "Baudrate. Stationsdaten, Logbuch-Zugangsdaten und Speichernamen werden in "
          "backend/runtime.json (Rechte 0600) abgelegt und nie an den Browser "
          "zurückgeschickt."),

    ("h1", "5  Die Seite"),
    ("img", "manual/titlebar.png", 174),
    ("p", "Die Titelleiste zeigt das Logo (wird unter Settings hochgeladen und ist "
          "nie Teil des Repositorys), Ihr Rufzeichen (mit durchgestrichener Null), das "
          "Typenschild, die Lampen CAT und USB AUDIO, die UTC-Uhr, den Meldungen-Knopf, "
          "den Design-Umschalter, Settings und — sobald ein Shelly eingerichtet ist — den "
          "Netzschalter."),
    ("p", "Meldungen (die Sprechblase): Jede kurze Meldung am Fuß der Seite wird "
          "aufbewahrt, die letzten 20 dieses Tabs. Der Hover zeigt die letzte, ein Klick "
          "listet sie mit Uhrzeit erneut auf, die neueste oben, Fehler rot markiert - eine "
          "zu schnell verschwundene Meldung geht nicht verloren. Ein Klick daneben oder Esc "
          "schließt die Liste. In Telefonbreite ist der Knopf ausgeblendet, dort fehlt "
          "der Platz."),
    ("p", "Darunter folgen die Felder VFO, PTT · MEMORY und AUDIO, DIGI, DIGIMODES, HackRF "
          "und LOG. Die meisten lassen sich mit ▲ einklappen; PTT und AUDIO bleiben "
          "immer offen. Die Felder werden mit 90 % Zoom dargestellt, damit die ganze "
          "Station auf einen Bildschirm passt. Ein Index am rechten Rand (VFO, PTT, AUDIO, "
          "DIGI, MODES, HRF, LOG, jeweils in der Akzentfarbe seines Felds; ausgeblendete "
          "Felder fehlen) springt zum Anfang eines Felds und hebt das gerade sichtbare hervor."),

    ("h1", "6  VFO-Feld"),
    ("img", "manual/vfo.png", 174),
    ("h2", "Titelleiste"),
    ("ul", [
        "Lampen LOCK und PLL: Abstimmsperre, PLL nicht eingerastet (ein Gerätefehler). "
        "Ein Klick auf LOCK (oder Enter/Leertaste) sperrt den Abstimmknopf oder gibt "
        "ihn frei (LK, durch Zurücklesen geprüft).",
        "SPLIT: Empfang auf VFO A, Senden auf VFO B.",
        "ANT 1 / ANT 2, TUNER (interner Antennentuner ein/aus), ATU TUNE (startet "
        "einen Abstimmvorgang — das Funkgerät sendet einen Träger; mit Rückfrage).",
        "FLT · IPO · R.FLT · AGC schalten durch VRF/THRU, IPO/AMP1/AMP2, "
        "AUTO/15k/6k/3k und OFF/FAST/MID/SLOW/AUTO; das LCD zeigt den Zustand.",
        "VOICE PROFILE und FT8 PROFILE: lesen jeden Wert, schreiben nur das, was "
        "abweicht, prüfen durch Zurücklesen und melden, was geändert wurde.",
    ]),
    ("h2", "LCD"),
    ("img", "manual/lcd.png", 174),
    ("p", "Linkes Fenster: das Analoginstrument — S-Meter beim Empfang, PO beim "
          "Senden — mit den Skalen des FT-950 (S, PO 0–150 W, COMP 0–20 dB, ID, SWR "
          "1–∞, ALC/VDD 13,8 V), weiß auf Schwarz mit stahlblauen Bögen, und "
          "den Anzeigen MONI/NB/TUNER/MIC EQ."),
    ("p", "Rechtes Fenster: der Signalweg ANT · ATT · FLT · IPO · R.FLT · AGC als "
          "feste Felder (nur die aktiven Werte leuchten), BUSY, die "
          "Betriebsartenlampen LSB USB CW AM FM RTTY PKT REV (bei DATA-U leuchten PKT "
          "+ USB, bei CW-R CW + REV), TX-Lampe und eingestellte Leistung, die "
          "PO/SWR/ALC/ID/VDD-Balken, die DSP-Balken, die Frequenz bis 1 Hz, die "
          "CLARIFIER-Lampe, die Ablageskala (roter Zeiger = Ablage, ±1 kHz, lange "
          "Striche an den Enden, ein kurzer je 200 Hz) mit ihrem Wert (das Vorzeichen "
          "hat einen festen Platz), VFO-B unter VFO A und ein digitales S-Meter."),
    ("p", "Die DSP-Balken CONTOUR · NOTCH · WIDTH · SHIFT sehen aus wie beim "
          "FT-950: eine blaue Klammer mit rotem Zeiger in der Mitte, die leuchtenden "
          "Segmente als grüne Striche. CONTOUR zeigt zwei Reihen mit einer V-förmigen "
          "Lücke an der Contour-Position, NOTCH je einen Strich links und rechts der "
          "Notch-Frequenz in zwei Reihen; ihre Beschriftung bleibt dunkel, solange "
          "die Funktion aus ist."),
    ("p", "Das digitale S-Meter unter VFO-B ist ein Balken aus 40 Segmenten, blau "
          "bis S9 und rot darüber, mit der Skala 1 … 9, +20, +40, +60 an den S-Punkten "
          "der Nadel; beim Senden bleibt es dunkel. Wie beim LCD des FT-950 zeigt "
          "jede 7-Segment-Stelle eine abgedunkelte 8, unbeleuchtete Balkensegmente "
          "sind abgedunkelt, und nichts wechselt die Farbe — der PWR-Kasten behält "
          "beim Senden seine Farben, das zeigt die TX-Lampe."),
    ("p", "PO und SWR arbeiten mit ungefähren Kalibrierpunkten; ID (Ampere) folgt "
          "den 5/10/15-A-Marken des Instruments. VDD ist die Versorgungsspannung "
          "(RM8, auch beim Senden gelesen), ungefähr: 13,8 V an der 13.8-Marke des "
          "Instruments; der Balken reicht von 9,25 bis 15,25 V, 0,25 V je Segment. "
          "Rote Zonen: die letzten drei Segmente von PO, ID und VDD, SWR ab 2:1, ALC "
          "über seinem Bereich und die ersten drei von VDD (unter 10 V). Spitzenwerte: beim Senden markiert ein "
          "stehendes Segment den höchsten Wert jeder Anzeige; nach der Durchgabe "
          "zeigen Balken und Werte diese Spitzen — die Werte in einem grünen Kasten, "
          "daneben leuchtet PEAK HOLD — bis zum nächsten Senden (abschaltbar unter "
          "Settings ▸ Appearance); bei VDD bleibt der niedrigste Wert stehen, der "
          "Spannungseinbruch unter Last. CLEAR PH neben NAR löscht die gehaltenen "
          "Spitzen sofort (nur sichtbar, wenn Peak Hold an ist). SWR zählt nur mit etwas "
          "Ausgangsleistung. Die Werte haben feste Stellenzahlen (SWR als 1.5:1), "
          "damit nichts springt. Die Nadel bewegt sich wie bei einem "
          "Drehspulinstrument: gedämpft, sie steigt in etwa 0,35 s an und fällt "
          "etwas langsamer zurück. "
          "Die Frequenz steht in kHz als 7.152,800 (MHz . kHz , Hz), ebenso VFO B und "
          "die Frequenzeingabe. AFU über kHz leuchtet auf — grünes Feld, dunkle Schrift, wie BUSY —, "
          "solange VFO A in einem Amateurfunkband des "
          "Frequenzplans liegt, der unter Settings ▸ Appearance gewählt ist "
          "(Deutschland, IARU Region 1, 2 / USA oder 3); der Tooltip nennt Band und "
          "Grenzen."),
    ("h2", "Abstimmen"),
    ("ul", [
        "Mausrad oder Ziehen an einer Ziffer der LCD-Frequenz.",
        "Frequenzeingabe mit ▲▼ (UP/DN am Mikrofon), A⇄B und A→B.",
        "Die BAND- und MODE-Tasten leuchten sofort auf und bestätigen, sobald das "
        "Funkgerät zurückmeldet. Die BAND-Tasten tragen die MHz-Namen des Funkgeräts, "
        "darunter steht die Wellenlänge (7 · 40 m).",
        "Shuttle neben BAND (◀ DOWN · TUNE · UP ▶): links der Mitte halten stimmt "
        "abwärts, rechts aufwärts; je weiter außen, desto größer die Schritte (10 Hz, "
        "100 Hz, 1 kHz, 10 kHz) — die Beschriftung zeigt den aktuellen Schritt.",
        "CTCSS: aus / ENC (Ton senden) / TSQ (Tonsquelch) und die 50 Töne, die das "
        "Funkgerät selbst erzeugt. MON schaltet die Mithörkontrolle. NAR wählt die "
        "schmalen Filter; CLEAR PH daneben löscht die gehaltenen LCD-Spitzen.",
    ]),
    ("h2", "TX POWER und RX · FILTER · LEVEL"),
    ("p", "Der rote Regler TX POWER stellt die Sendeleistung von 5–100 W ein. "
          "RX · FILTER · LEVEL öffnet die Gruppen RX (Vorverstärker, AGC, ATT), "
          "FILTER (Bandbreite, Shift, Squelch SQL 0–255), LEVEL (HF-Verstärkung in %), "
          "CLARIFIER und DSP; FILTER bis DSP sind gleich breit, jeder Wert steht "
          "direkt neben seinem Regler. Alle Regler sehen aus wie in TM-V71 Remote: "
          "in der Feldfarbe gefüllt bis zu einem rechteckigen Fader-Knopf, mit einem "
          "dünnen Ring in dieser Farbe (Senderegler rot). Das "
          "Roofing-Filter schaltet R.FLT in der Titelleiste."),
    ("ul", [
        "CLARIFIER: ON schaltet die Empfangsablage, CLR setzt sie auf 0; der Regler "
        "stellt die Ablage ein (±2,5 kHz in 10-Hz-Schritten, Doppelklick = 0) und "
        "schaltet RX CLAR ein. Die Ablage wird vom Funkgerät zurückgelesen und geprüft.",
        "DSP: DNF, NR und NB als Schalter in einer Reihe; darunter NOTCH (manuelles "
        "Notch, 10–3000 Hz in 10-Hz-Schritten) und CONTOUR (Position 1–30), je mit "
        "Schalter, Regler und Wert. Der Regler stellt nur Frequenz bzw. Position "
        "ein, ein- und ausgeschaltet wird mit dem Schalter. Contour-Pegel und "
        "-Breite bleiben im Menü des Funkgeräts (069/070).",
    ]),

    ("h1", "7  PTT · Speicher"),
    ("img", "manual/ptt.png", 174),
    ("ul", [
        "PTT: die Taste oder die Leertaste gedrückt halten. Der Browser erneuert "
        "jede Sekunde eine Freigabe — bleibt die Seite stumm, nimmt der Pi die PTT "
        "nach 2,5 s weg. Höchstens 180 s pro Durchgabe. Das Mikrofon ist "
        "stummgeschaltet, solange Sie nicht senden.",
        "PTT-LOCK hält das Senden fest; ROGER hängt einen Roger-Piep an; 1.750 kHz "
        "wählt den Relais-Rufton vor: Das nächste PTT sendet 1750 Hz statt des "
        "Mikrofons, beim Loslassen erlischt die Vorwahl (FM-Betriebsarten).",
        "MUTE schaltet den Empfangston stumm (absteigender Gong), DROP blendet nur "
        "die laufende Durchgabe aus und hebt sich auf, sobald die Gegenstation "
        "aufhört (aufsteigender Gong).",
        "PTT → VFO zeigt, auf welchem VFO gesendet wird. In der installierten PWA "
        "stehen links und rechts der PTT-Taste Pegelbalken für RX und MIC.",
        "Speichertasten M1–M32 (2 × 8 je Seite): Klick holt Frequenz und Betriebsart auf "
        "VFO A, in FM mit CTCSS, dazu VFO B und Split, wenn die Taste sie hat; "
        "3 s halten speichert VFO A in diesen Speicherkanal (mit Rückfrage vor dem "
        "Überschreiben).",
    ]),
    ("p", "Unter Settings ▸ Memories lassen sich alle 32 Speicherkanäle bearbeiten: "
          "Frequenz, Betriebsart und CTCSS (Art und Ton) gehen mit MW ins Funkgerät "
          "und werden mit MR geprüft; Split, VFO B und ein Name liegen auf dem Pi, "
          "weil die Speicher des FT-950 nichts davon kennen. DEFAULTS (M1-M32) belegt "
          "je Tastenzeile ein Band für 80/40/20/15/10/6 m — links SSB | CW auf den "
          "Anruffrequenzen, rechts FT8 | FT4 —, dazu FM auf 10/6 m, das 10-m-Relais "
          "(Split −100 kHz), SSTV und die Notfunk-Frequenzen der IARU Region 1."),

    ("h1", "8  Audio"),
    ("img", "manual/audio.png", 174),
    ("p", "CONNECT startet WebRTC: Der Ton des Funkgeräts wird im Browser "
          "wiedergegeben, das Mikrofon geht beim Senden zum Funkgerät. RX GAIN und "
          "TX GAIN stellen die Pegel ein. Die Schalter in der Titelzeile: AGC führt "
          "das Mikrofon auf einen Zielpegel nach; MIC TEST nimmt Ihr Mikrofon über "
          "den gesamten Signalweg auf und spielt es wieder ab, ohne zu senden — in "
          "Hörlautstärke, die Pegelanzeigen zeigen weiter den echten Sendepegel. Am "
          "Desktop bleibt die Mikrofon-Verarbeitung des Browsers an (ausgeschaltet "
          "fällt der Pegel unter macOS um etwa 40 dB); ein eingebautes Mikrofon hat "
          "Vorrang vor einem Bluetooth-Headset."),
    ("p", "REC zeichnet den Empfangston auf dem Pi auf (bis zu 30 Minuten, 16 kHz), "
          "▶ spielt ihn ab, ↓ WAV lädt ihn herunter. Settings ▸ Audio bietet "
          "zusätzlich Kompressor und Höhenanhebung für SSB-Sprache, die "
          "FT8-Sendeansteuerung, den Ausgangspegel des Codecs und die Audiomenüs des "
          "FT-950 mit gespeicherten Grundwerten."),
    ("p", "Der Graph ist geteilt: oben die Pegel der letzten 30 s, darunter das "
          "Audio-Spektrum 0–3 kHz (der SSB/DATA-Durchlassbereich des FT-950) — "
          "der Empfangston violett mit gelbem Peak Hold, der nach etwa 10 s "
          "abfällt, Ihr Mikrofon rot, solange Sie senden oder MIC TEST läuft. "
          "PEAK in der Legende schaltet den Peak Hold. Das Spektrum wird im "
          "Browser berechnet und startet mit CONNECT."),
    ("diagram", "audio", "de"),

    ("h1", "9  DIGI — FT8 / FT4"),
    ("img", "manual/digi.png", 174),
    ("p", "DECODE in der Titelzeile des Felds schaltet die Dekodierung ein und aus "
          "(wie beim CW-Skimmer); aus, steht der Wasserfall still und wird geleert "
          "(der Pi berechnet dann auch keinen). AUTO wählt FT8 oder FT4 nach der "
          "nächstgelegenen Standardfrequenz — auf 80 m liegen FT8 (3,573) und FT4 "
          "(3,575 MHz) nur 2 kHz auseinander. Dekodiert wird in jeder Periode mit jt9 aus WSJT-X — oder mit einem "
          "schnelleren Build aus Settings ▸ FT8 ▸ Decoder (siehe unten); das WSJT-X-Schild in "
          "der Titelzeile zeigt den laufenden an (2.7, 2.7 fast, 3.3 MT). Der Durchlassbereich "
          "wird auf drei Kerne verteilt. Die Tiefe wählen D1/D2/D3/AUTO in der "
          "Fußzeile: D2 (Standard) bringt die Dekodierungen auf dem Pi 5 etwa 1,5–2 s "
          "nach Periodenende, D3 findet ein paar schwache Signale mehr und braucht "
          "etwa 3 s, AUTO richtet die Tiefe nach der gemessenen Laufzeit. "
          "Empfangene Meldungen zeigen UTC-Datum (Tag/Monat) und -Zeit (in jeder Zeile, "
          "nach der ersten eines Durchgangs gedimmt), die Ortszeit der Station als "
          "Abstand zu UTC (Local: aus ihrem Land; in großen Ländern - Kanada, USA, "
          "Russland, Australien, Brasilien … - aus ihrem Locator oder, in Kanada und "
          "Australien, ihrem Rufzeichenbezirk; mit Sommerzeit in Europa, Nordamerika, "
          "Südost-Australien und Neuseeland; ≈ grob, noch kein Locator gehört; Maus "
          "darüber: die Uhrzeit der Station), "
          "eine Level-Spalte (fünf neutrale Balken, je stärker desto heller, ab -20 / "
          "-15 / -10 / -3 / +5 dB), SNR, Zeitversatz, Frequenz, Text (gepunktet "
          "unterstrichen: Station schon einmal gearbeitet, auf irgendeinem Band), DXCC "
          "mit dem Hauptpräfix davor (DL, G, UA9 …) und farblich nach Worked-before, und "
          "die Entfernung in km vom eigenen Locator — "
          "vom Locator der Station (aus dieser oder einer früheren Meldung), sonst mit ~ "
          "markiert und zur Mitte ihres DXCC-Gebiets gemessen."),
    ("p", "Titelzeile: DECODE, CQ mit Ziel, Auto Answer, Auto Hunt, das "
          "WSJT-X-Schild, die nächste Sendung, Halt TRX und die TX-Lampe. Leiste "
          "unter den Tabellen: Betriebsart (AUTO · FT8, FT8, FT4), der "
          "Zyklusbalken (RX oder TX und die Sekunden in der Periode), EVEN/ODD, "
          "DECODE mit Laufzeit und Anzahl der Dekodierungen des letzten "
          "Durchlaufs, der NTP-LED und der PSK-Reporter-LED, dann RX mit dem "
          "Empfangspegel und TX mit TUNE. Fußzeile: Frequenz und Leistung "
          "(eingerahmt), Dekodiertiefe, OVL "
          "(Übersteuerung des Codecs), die TX-Frequenz mit Adopt Frequency, "
          "Farbschema, Kontrast und Helligkeit des Wasserfalls und die "
          "VOACAP-Bandbedingungen."),
    ("ul", [
        "Klick auf eine Dekodierung legt das Empfangsfenster (grüner Rahmen, wenn unter "
        "Settings ▸ FT8 eingeschaltet) dorthin. Ist "
        "Adopt Frequency an (Fußzeile, neben der TX-Frequenz), wandert die TX-Box "
        "(rot) mit, und Auto Answer und Auto Hunt antworten auf der Frequenz der "
        "Gegenstation — die TX-Box folgt, solange ihr QSO läuft. Ein Klick in den "
        "Wasserfall setzt TX von Hand (der Klick ist die Mitte der Box, sie liegt "
        "also über dem angeklickten Signal; die TX-Frequenz selbst bleibt ihr "
        "tiefster Ton, wie bei WSJT-X) und schaltet Adopt Frequency aus, damit die "
        "nächste Station es nicht wieder wegzieht; Umschalt+Klick verschiebt nur "
        "das Empfangsfenster. Doppelklick antwortet der Station — in Received und in My "
        "Messages — und wählt ihre Session in Sessions aus, so dass Session "
        "Messages dieses QSO zeigt. Ein Doppelklick in den ersten etwa 1,7 s der eigenen "
        "Sendeperiode sendet noch in dieser Periode (sofortiger Start, die "
        "Gegenstation sieht ein leicht positives DT); später geht es in der "
        "nächsten hinaus.",
        "Settings ▸ FT8 ▸ Callsigns in the waterfall zeigt bei jedem Farbschema am Fuß "
        "des Wasserfalls einen Rufzeichenstreifen: jede dekodierte Station der "
        "letzten Periode mit einem Strich an ihrer Frequenz, in bis zu vier Zeilen. "
        "Der Wasserfall wird um diesen Streifen kürzer, die Beschriftung verdeckt "
        "also keine Signale. Der Hover über einem Rufzeichen zeigt Land, SNR und die "
        "Meldung; ein Doppelklick ruft die Station, wie in Received. Ausgeschaltet "
        "erscheinen keine Rufzeichen.",
        "Die Filter über Received Messages zeigen alles, nur CQ, nur RR73 (samt RRR) "
        "oder nur 73. Das Pfeilsymbol ↓ im Kopf jeder Liste (follow) hält die neueste Zeile im Blick, auch in "
        "Session Messages.",
        "Eine fehlgeschlagene Session zeigt in der Liste nur error; den Grund "
        "bringt ein Toast (beim Auftreten und beim Klick auf die Zeile) und der Tooltip.",
        "Eine markierte Session (Klick auf die Zeile) öffnet mit QRZ Visit die Seite der "
        "Station auf QRZ.com und mit Map Display eine Weltkarte: Standort nach Locator (ohne "
        "Locator die Mitte des DXCC-Gebiets), Großkreis, Entfernung und Richtung ab "
        "dem eigenen Locator. Beide öffnen ein Popup-Fenster.",
        "CQ ruft CQ — an alle (–) oder gerichtet mit der Auswahl daneben: DX, EU, "
        "NA, SA, AF, AS, OC, POTA oder SOTA (CQ DX DJ0SH JO62). Auto Answer: Im "
        "Ruhezustand wird eine Station, die Sie anruft, automatisch beantwortet.",
        "My Messages: auf Ihren TX-Zeilen zählt die letzte Spalte (DXCC/CNT) die "
        "Versuche — 2/5 bei einer QSO-Nachricht (fünf Wiederholungen ohne Antwort "
        "beenden den Ablauf; eine von Hunt gewählte Station wird 3-mal gerufen, bis sie "
        "antwortet, Settings ▸ FT8 ▸ \u201eCalls per station\u201c, 1–5), 3/40 bei CQ; der "
        "letzte Versuch ist bernsteinfarben.",
        "DX Call im Kopf von My Messages ruft eine eingetippte Station: Rufzeichen, "
        "Locator (optional; 6 Zeichen werden auf 4 gekürzt, ein ungültiger "
        "entfällt), Periode auto / even / odd, dann Call DX. auto antwortet auf "
        "die letzte Dekodierung der Station, wenn sie gehört wurde, sonst wird in "
        "der nächsten Periode gerufen. Das eigene Rufzeichen wird abgelehnt; ein "
        "Klick auf eine Dekodierung füllt die Felder.",
        "Auto Hunt ruft neue Stationen selbst an: Läuft kein QSO, nimmt er nach "
        "jedem vollen Dekodierdurchlauf den besten neuen CQ (ein normaler CQ, kein "
        "CQ DX/NA/…; neues DXCC zuerst, dann das stärkste Signal) und wartet, bis "
        "das QSO zu Ende ist. Mit Settings ▸ FT8 ▸ Renew QSOs older than (never = nie, "
        "die Voreinstellung, oder 1, 3, 6, 12 oder 24 Monate) gilt eine geloggte Station als wieder fällig, "
        "sobald ihr letztes QSO auf dem Band so alt ist: Ihr CQ erscheint orange "
        "statt rot, und Hunt ruft sie an — nach den wirklich neuen Stationen. "
        "Eine Station, die nie antwortet, wird in Received "
        "Messages durchgestrichen und nicht wieder angerufen (die Liste übersteht "
        "Neustarts). Eingeschaltet ist der Knopf rot und zeigt Hunt und die "
        "Restzeit als m:ss (∞: keine Abschaltung). Er ruft nur an, solange ein Browser das DIGI-Feld "
        "zeigt. Wen er anruft, das Mindest-SNR, die Abschaltzeit (Standard 180 min, "
        "0 = nie) und die Liste stehen unter Settings ▸ FT8.",
        "Lost (verloren): Antwortet die gerufene Station zuerst jemand anderem (Rapport "
        "an ein anderes Rufzeichen, bevor sie uns antwortet), hört Hunt sofort auf zu "
        "rufen, die Sitzung endet als \u201elost\u201c (bernsteinfarben, die schnellere "
        "Station im Tooltip). Ein RR73 oder 73 an ein anderes Rufzeichen zählt nicht: "
        "Damit schließt die Station ihr vorheriges QSO ab, Hunt ruft weiter. Eine "
        "verlorene Station kommt nicht auf die Keine-Antwort-Liste: Hunt ruft sie bei "
        "ihrem nächsten CQ wieder, wenn jenes QSO vorbei ist — und antwortet sofort, "
        "wenn sie sich ohne neues CQ an uns wendet. Das gilt auch, wenn du eine Station "
        "überspringst oder ihre Versuche ausgehen, während sie andere gearbeitet hat. "
        "Nach drei Verlusten innerhalb einer Stunde kommt die Station doch auf die "
        "Keine-Antwort-Liste (Pile-up, oder sie hört uns nicht). Eine verlorene Sitzung "
        "löst keine Nachtpause aus.",
        "Hunt und die zwei Perioden: Nach einem QSO ruft Hunt aus der ersten "
        "Periode, die es hört — der Gegenperiode zu unserem TX — und bleibt so oft "
        "lange bei einer Parität. Settings ▸ FT8 ▸ \u201ePick only after hearing both "
        "periods\u201c (Standard aus) lässt es eine Periode länger hören (etwa 15 s je "
        "QSO) und die beste Station aus beiden wählen, gerade und ungerade.",
        "Nachtbetrieb: Settings ▸ FT8 ▸ \u201eRest 3 min after each QSO\u201c "
        "(Standard aus) schont das Funkgerät, wenn Hunt unbeaufsichtigt läuft. Nach "
        "jedem Hunt-QSO, auch nach einem Ruf ohne Antwort, pausiert Hunt 3 Minuten: "
        "es ruft niemanden und ruft keinen eigenen CQ, ein laufender Hunt-CQ endet. "
        "Der Hunt-Knopf zeigt die Pause als Countdown anstelle der Laufzeit (\u201eHunt ⏸ 2:12\u201c). "
        "Auto Answer wird nicht aufgehalten: Wer dich ruft, bekommt weiter Antwort.",
        "Hunts eigener CQ: Hört Hunt 4 Perioden lang (volle Durchläufe, in FT8 etwa "
        "eine Minute) keine neue Station, ruft es selbst CQ — auf einer freien Stelle, "
        "die es über diese Perioden gemessen hat: jedes dekodierte Signal und jede "
        "Energie mehr als 6 dB über dem Rauschen gelten als belegt, der CQ geht in die "
        "Mitte der breitesten freien Lücke zwischen 600 und 2400 Hz (keine Lücke: das "
        "ruhigste Fenster). Ein Anrufer wird wie gewohnt gearbeitet; der CQ der "
        "nächsten neuen Station beendet Hunts CQ und wird angerufen (ein Anrufer auf "
        "unseren CQ in derselben Periode hat Vorrang). Der Knopf zeigt dann Hunt · CQ. "
        "Hunt aus beendet seinen CQ (ein laufendes QSO wird zu Ende geführt). Während "
        "der CQ läuft, hört Hunt nur die andere Periode. Settings ▸ FT8 ▸ "
        "\u201eCQ after quiet periods\u201c (Standard 4, 0 = Hunt hört nur).",
        "Zeitablauf: Die nächste Nachricht wird etwa 0,7 s nach Periodenbeginn "
        "entschieden und geht bei etwa +1 s hinaus (spätester Start +2 s). Ein "
        "Frühdurchlauf bei 13,4 s durchsucht das ganze Band, auf drei Kerne verteilt "
        "(~0,6 s), noch während die Gegenstation sendet — Anrufer, ein Partner, der "
        "die Frequenz gewechselt hat, und eine leere Periode sind vor unserem "
        "nächsten Start bekannt. Direkt nach der Periode prüft ein schmaler "
        "Partnerdurchlauf (~0,4 s) die Frequenz der Gegenstation; der Volldurchlauf "
        "(~1,5 s) füllt die Tabellen. Messungen: docs/FT8-DECODING.md §13.",
        "SKIP im Kopf der Sessions (bernsteinfarben, solange ein QSO läuft) beendet "
        "das laufende QSO sofort: TX zu dieser Station stoppt, der Rest läuft weiter "
        "— CQ ruft wieder (oder nimmt einen wartenden Anrufer), Auto Hunt und Auto "
        "Answer gehen zur nächsten Station. Eine Station, die Auto Hunt gerade "
        "anrief, kommt auf die No-Reply-Liste und wird nicht gleich wieder "
        "gewählt; die Session steht als skipped da. HALT dagegen hält alles an.",
        "Die Ablaufsteuerung folgt WSJT-X: Anruf, Rapport, R-Rapport, RR73, 73; "
        "mit Auto-log im Kopf der Sessions (Standard an) wird jedes fertige QSO "
        "automatisch nach Wavelog geloggt, und unter Settings ▸ Log kann es "
        "zusätzlich ins QRZ.com-Logbuch gehen (eigener Schalter, Standard aus); ist "
        "beides aus, landet es im Logformular. Eine Session gilt als geloggt, wenn "
        "jedes Ziel sie angenommen hat. Antworten, die vom Lehrbuch abweichen: RR73 "
        "oder RRR, während wir noch unseren Rapport wiederholen, wird mit 73 "
        "beantwortet (ihr RR73 sagt, dass unser Rapport ankam); \u201eR <Locator>\u201c "
        "(die Contest-Bestätigung von WSJT-X) zählt wie ein R-Rapport und wird mit "
        "RR73 beantwortet (empfangener RST bleibt leer); ein bloßes 73 schließt das "
        "QSO erst ab, wenn die Rapporte ausgetauscht sind — kommt es zu früh, wird es "
        "übergangen, so wird nichts halb fertig geloggt oder mit einer Karte "
        "bestätigt. Ein neues QSO, das die Ablaufsteuerung selbst "
        "beginnt (Auto Hunt, Auto Answer, ein Anrufer auf unseren CQ), wird in "
        "Sessions ausgewählt, so dass Session Messages ihm folgt; eine danach "
        "angeklickte Session bleibt, bis das nächste beginnt. Während eines QSOs "
        "zeigt Session Messages auch die Meldungen der Gegenstation an andere (ihr "
        "CQ, ihr QSO mit jemand anderem) in Grau — sie ändern nichts am Ablauf; "
        "ebenso die Dekodierung, mit der die Session begann, wenn sie nicht an Sie "
        "ging. Die eigenen Zeilen erscheinen, sobald die nächste Nachricht "
        "feststeht, etwa eine Sekunde vor dem Tasten: TX ▷ abgeblendet, solange "
        "sie wartet, TX ▶ sobald sie gesendet wird, TX ✕ durchgestrichen, wenn sie "
        "nicht hinausging (zu spät für die Periode oder angehalten). "
        "Kommt eine Antwort, während unsere "
        "ältere Nachricht noch gesendet wird, geht die passende Antwort in der "
        "nächsten Periode hinaus — das QSO endet nicht vor unserem eigenen 73. "
        "Während eines QSOs liefert eine schmale Dekodierung um die Gegenstation "
        "(FT8 ±200 Hz, FT4 ±300 Hz — FT4 braucht den breiteren Rand) ihre Antwort "
        "etwa 0,1 s nach Periodenende, die nächste Nachricht startet meist 0,5–1 s "
        "nach Beginn unserer Periode; ohne Antwort dort wird sofort wiederholt. Statt RR73 kann sie RRR "
        "senden (Settings ▸ FT8).",
        "Mehrere Anrufer auf einen CQ: der erste kommt ins QSO, die anderen warten "
        "in einer Warteschlange und werden nach dem QSO der Reihe nach "
        "beantwortet, statt des nächsten CQ. Reihenfolge: neues DXCC, DXCC neu auf "
        "diesem Band, auf diesem Band nicht gearbeitet, dann der stärkste. Eine "
        "wartende Station fällt nach 2 Minuten ohne neuen Anruf heraus, oder sobald "
        "sie mit jemand anderem oder mit CQ zu hören ist; eine gerade gearbeitete "
        "reiht sich nicht wieder ein. Wartende Stationen stehen kursiv am Ende von "
        "Sessions (next, waiting 2, …; der Tooltip zeigt Nachricht und SNR); ein "
        "Klick setzt eine nach vorn.",
        "Ein Anrufer, der dekodiert wird, während unser CQ schon läuft: der CQ wird "
        "abgebrochen und die Antwort geht in derselben Periode hinaus, solange sie "
        "noch rechtzeitig starten kann (FT8 bis 1,7 s, FT4 bis 1,2 s in die "
        "Periode); später in der nächsten Periode. Ein abgebrochener CQ zählt "
        "nicht zum CQ-Limit.",
        "Rufzeichen, die FT8 nicht vollständig übertragen kann (DL1ABC/QRP, "
        "W1AW/4, PA/DJ0SH — nur /P und /R passen), gehen wie bei WSJT-X in "
        "Kurzform (Hash) hinaus: <DL1ABC/QRP> DJ0SH JO62. Die Gegenstation erkennt "
        "ihr eigenes Rufzeichen; Ihr Rufzeichen, Locator und Rapporte bleiben "
        "vollständig.",
        "Eigenes Rufzeichen mit Zusatz (DJ0SH/T, PA/DJ0SH): Auch ein solches passt "
        "nicht in eine Standardmeldung. Die Ablaufsteuerung sendet dann die Formen "
        "von WSJT-X: CQ DJ0SH/T ohne Locator, den Anruf als <W9XYZ> DJ0SH/T, die "
        "Rapporte als W9XYZ <DJ0SH/T> -03 und W9XYZ <DJ0SH/T> R-03, den Abschluss als "
        "<W9XYZ> DJ0SH/T RR73 bzw. 73. Der Locator wird in einem solchen QSO nicht "
        "übertragen. Ein gerichtetes CQ geht nur hinaus, solange es in 13 Zeichen "
        "passt (CQ DX DJ0SH/T); ein längeres wird als einfaches CQ gesendet. /P und "
        "/R brauchen das nicht.",
        "Kurzform-Rufzeichen in der Dekodierliste: <EB5EEV/1> EA5WZ IM98 heißt, "
        "EA5WZ ruft EB5EEV/1, dessen Rufzeichen in Kurzform kam. Der Decoder kann "
        "ein solches Rufzeichen erst nennen, nachdem er es einmal vollständig "
        "gehört hat; bis dahin zeigt die Liste <...>. Die Rufzeichen werden eine "
        "Stunde lang gemerkt, sodass spätere Perioden sie auflösen und Antworten "
        "an ein eigenes Rufzeichen wie <DJ0SH/T> erkannt werden. Das setzt den "
        "Decoder jt9-fast oder jt9-33 voraus; das jt9 von Debian vergisst nach "
        "jeder Periode alle Rufzeichen und zeigt weiter <...>.",
        "PSK Reporter (Settings ▸ FT8): jede hier dekodierte Station wird an "
        "pskreporter.info gemeldet, mit Ihrem Rufzeichen und Locator als Empfänger. "
        "Die PSK-Reporter-LED in der Leiste ist nach einem erfolgreichen Upload "
        "grün, rot wenn der letzte fehlschlug, dunkel bis zum ersten; ihr Tooltip "
        "zeigt die Einzelheiten. Ist das Melden aus, ist die LED unsichtbar, ihr "
        "Platz bleibt frei. Unter 1450 px Fensterbreite verkürzt sich die "
        "Beschriftung auf PSK.",
        "RX in der Leiste stellt den DIGI-Empfangspegel auf dem Pi ein "
        "(Software-Verstärkung −20 … +20 dB, Doppelklick: 0 dB); die Anzeige rechts "
        "daneben zeigt den Empfangspegel, Ziel −40 … −20 dBFS. TX stellt den "
        "FT8/FT4-Sendepegel ein (wie FT8 TX DRIVE in Settings ▸ Audio); TUNE "
        "daneben sendet einen Dauerton auf der TX-Frequenz und zählt die "
        "restlichen Sekunden herunter. Halt TRX rechts in der Titelzeile "
        "ist bei einer FT8/FT4-Sendung, während einer Sequenz oder bei laufendem Auto "
        "Hunt aktiv (sonst abgedunkelt); er bricht sofort ab und schaltet Auto Hunt "
        "aus. NTP in der Leiste ist eine LED: grün bei synchroner Uhr, rot ohne "
        "(dann wird nicht dekodiert).",
    ]),
    ("h2", "3D-Wasserfall"),
    ("img", "manual/wf3d.png", 174),
    ("p", "Settings ▸ FT8 ▸ Waterfall ▸ 3D waterfall zeigt den DIGI-Wasserfall in der "
          "Perspektive, nach Yaesus 3D-Anzeige: das neueste Spektrum vorn über die ganze "
          "Breite, ältere weiter hinten in der Tiefe - höher und schmaler - und jedes Signal "
          "als Spitze, so werden FT8-Stationen zu Graten, die in den Raum laufen. Gezeichnet "
          "mit WebGL in der eigenen Auflösung und Bildrate des Bildschirms (scharf, "
          "gleitend), 1024 Spalten (eine je Frequenzstufe); ohne WebGL übernimmt eine "
          "einfachere Zeichnung."),
    ("ul", [
        "Der Raum: Linien auf dem Boden alle 250 Hz und in Zeitschritten, an der Rückwand "
        "und an den Seiten; an der schrägen rechten Kante eine feste Zeitskala (Sekunden "
        "zurück). Jeder Periodenbeginn ist eine flache gestrichelte Linie über den Boden, gerade Türkis "
        "und ungerade Violett wie der EVEN/ODD-Chip, die mit den Daten nach hinten wandert. "
        "TX-Fenster (rot) und RX-Fenster (grün) stehen als durchscheinende Scheiben "
        "aufrecht im Raum, so steht ein Signal im Fenster - auch der Grat der eigenen "
        "Aussendung - zwischen ihren Wänden.",
        "Oben links die Legende (Farben mit ihrem dB-Bereich, die Linien, die Tiefe), oben "
        "rechts die letzte Periode: Dekodierungen, bestes SNR, CQs, wie belegt das Band ist "
        "(Anteil über dem Rauschen) und der Rauschpegel.",
        "Beim Senden läuft die Ansicht weiter und zeigt, was der Empfänger misst, aber nur "
        "im TX-Fenster (±25 Hz) - links und rechts davon das Empfangsrauschen, so ist das "
        "eigene Signal ein Grat. Das Umschalten Senden/Empfang (je 0,8 s) und jedes Bild, "
        "das über das halbe Band stark ist, werden durch das Empfangsrauschen ersetzt: "
        "keine Linie mit Vollausschlag.",
        "Einstellungen: Depth (15 s bis 2 min), Height der Spitzen, Colours (Yaesu Blau "
        "bis Rot oder das Farbschema des Wasserfalls). Markierungen, Skala, "
        "Rufzeichenstreifen und Klicks beziehen sich auf die Vorderkante; der flache "
        "Wasserfall läuft darunter weiter, das Umschalten geht sofort.",
    ]),
    ("h2", "Stationsstatistik"),
    ("p", "Zwischen Globe und den Filtern von Received Messages zeigen zwei kleine Felder, "
          "wie es der Station geht. PSK: wer dich auf dem Band von VFO A in den letzten "
          "30 Minuten gehört hat, als Empfänger · DXCC-Gebiete · der Fernste in km (das "
          "Rufzeichen im Tooltip), von PSK Reporter. Der Pi fragt PSK Reporter so, wie es "
          "sein Betreiber wünscht: nur nach einer eigenen Aussendung, 5 Minuten danach, "
          "höchstens alle 5 Minuten, komprimiert und nur das Neue - keine Aussendung, keine "
          "Abfrage (ein Blick nach einem Neustart). Die Meldungen bleiben 24 h gespeichert, "
          "ein Bandwechsel zeigt das andere Band also sofort. QRZ: die Aufrufe deiner "
          "QRZ.com-Seite und, nach +, die seit Beginn des UTC-Tages - alle 5 Minuten über "
          "den QRZ-Zugang aus Settings ▸ Log (braucht ein QRZ-XML-Abo). Neben jedem Wert "
          "zählt eine kleine Zeit bis zum nächsten Abruf herunter (PSK: \u2013, solange keiner "
          "fällig ist, also vor einer Aussendung); die Felder behalten ihre Breite, auch für "
          "sechsstellige QRZ-Zahlen, die Zeile bricht nie um."),
    ("h2", "Globus"),
    ("img", "manual/globe.jpg", 174),
    ("p", "Globe neben dem Titel von Received Messages öffnet ein Popup mit den "
          "gehörten Stationen auf einem sich langsam drehenden, durchscheinenden "
          "Hologramm-Globus (Land als gleichmäßiges Punktraster, das von jeder Seite "
          "gleich aussieht, auch über den Polen); die eigene Station hebt sich in Bernstein mit Rufzeichen "
          "und Locator ab. Stationen der letzten 30 Minuten sind Punkte mit ihrem "
          "Rufzeichen (wo sie sich überdecken würden, gewinnen die wichtigen): "
          "magenta ein neues DXCC, grün neu auf diesem Band, rot gearbeitet; ein "
          "hohler Ring sitzt in der Mitte des DXCC-Gebiets, wenn die Station keinen "
          "Locator gesendet hat. Ein Rufzeichen, das zum ersten Mal erscheint, zieht "
          "eine Linie von Ihnen aus, die nach etwa 20 s verblasst; Stationen, die "
          "gerade CQ rufen (letzte 45 s), haben eine gestrichelte Linie, das "
          "laufende QSO eine bernsteinfarbene Linie mit wandernden Impulsen."),
    ("ul", [
        "Die Tabelle daneben trägt Ihr Rufzeichen als Titel, die Frequenz mit Band "
        "und Betriebsart, eine TX-Lampe (rot leuchtend beim Senden, mit der "
        "gesendeten Nachricht) und HALT TRX wie auf der Hauptseite. Spalten: UTC, "
        "Rufzeichen (mit CQ-Markierung, solange es ruft), Locator, km, Richtung, "
        "Level (die Balken von Received Messages), SNR, DXCC (voller Name mit der Maus).",
        "Ein Klick auf eine Zeile (oder einen Punkt) dreht den Globus zur Station "
        "und hält ihn dort an; RESUME unten links dreht ihn wieder - auch nachdem "
        "er von Hand mit der Maus gedreht wurde. Das Mausrad zoomt. Eine auf dem "
        "Globus angeklickte Station wird auch in der Tabelle markiert (cyanfarbener "
        "Streifen) und in den sichtbaren Bereich gescrollt; die Tabelle hält sie "
        "dort, während sie neu sortiert, bis Sie selbst scrollen.",
        "Beim Senden zeigt eine kleine TX-Zeile oben rechts am Globus, was "
        "hinausgeht (TX ▸ Nachricht, TUNE, VOICE oder PTT). Während eines QSOs "
        "steht darüber die letzte Nachricht der Gegenstation (RX ◂ Nachricht und "
        "SNR), und sie bleibt auch in den Empfangsperioden stehen, Ihre letzte "
        "Nachricht dann abgeblendet.",
        "✕ CLEAR in der Fußzeile der Tabelle leert Tabelle und Globus; nur danach "
        "gehörte Stationen kommen wieder. GRAY LINE daneben (bernsteinfarben, wenn "
        "an, gemerkt) schattiert die Nachtseite nach dem aktuellen Sonnenstand — "
        "Dämmerung bis −12°, die Tagseite leicht aufgehellt — mit der Tag-Nacht-"
        "Grenze als gestrichelter bernsteinfarbener Linie: DX entlang dieser Linie "
        "geht oft gut.",
        "Ein Doppelklick auf eine Zeile ruft die Station - über die Hauptseite, "
        "genau wie ein Doppelklick in Received Messages (RX-Fenster, Adopt "
        "Frequency, Logformular, dann der Ruf). Ohne Hauptseite ruft das Popup nicht.",
        "Unter dem Globus läuft über die ganze Breite das FT8-Spektrum: ein "
        "Wasserfall über den Durchlassbereich des Decoders (200-3000 Hz aus "
        "Settings ▸ FT8, die Daten des DIGI-Wasserfalls) in den Hologramm-Farben "
        "mit dem aktuellen Spektrum darüber, die Stationen der letzten Periode mit "
        "Rufzeichen an ihrer Audiofrequenz (nur bei aufgeklappter Legende — "
        "eingeklappt bleibt der Streifen frei), die Gegenstation des QSOs in Bernstein "
        "und Ihre TX-Frequenz als rote Linie, solange eine Sequenz läuft. Bei "
        "DECODE aus bleibt es leer. Legende und FT8-Spektrum klappen über ihre "
        "Kopfzeile ein und aus (▾/▸); der Browser merkt es sich.",
        "Das Popup folgt dem hellen oder dunklen Thema der Hauptseite (☀/☾), "
        "auch während es offen ist.",
    ]),
    ("h2", "Bandbedingungen (VOACAP)"),
    ("p", "Unten rechts im Feld zeigen eine Sonne oder ein Mond und fünf Felder — "
          "80-40, 30-20, 17-15, 12-10, 6m — in Grün, Gelb oder Rot, wie offen die "
          "Bänder vom eigenen Locator aus sind, so wie iDigi sie zeigt. Berechnet "
          "wird das auf dem Pi mit VOACAP (voacapl). VOACAP rechnet einen Pfad, "
          "keinen Ort; deshalb geht die Frage an einen Ring aus 36 Pfaden rund um "
          "die Station (12 Richtungen × 1500 / 4000 / 9000 km) bei 100 W FT8 mit "
          "isotroper Antenne. Je Band zählt der Mittelwert der Zuverlässigkeit "
          "über den Ring, und ein Bandpaar ist so gut wie sein besseres Band: Grün "
          "ab 0,6, Gelb ab 0,3, darunter Rot. Mit der Maus über einem Feld stehen "
          "beide Bänder in Prozent und der Verlauf der nächsten drei Stunden."),
    ("ul", [
        "Sonne oder Mond folgen der echten Tageszeit am eigenen Locator. Ein Klick "
        "zeigt die andere Tageshälfte — den Mittelwert über die heutigen hellen "
        "bzw. dunklen Stunden dort — mit umrandetem Schalter und gestrichelten "
        "Feldern; ein zweiter Klick führt zurück zu jetzt.",
        "Aktualisierung: Ein Lauf deckt alle 24 UTC-Stunden der mittleren "
        "Ionosphäre des Monats ab (etwa 0,5 s, mit niedriger Priorität, damit jt9 "
        "nie warten muss). Gerechnet wird einmal pro UTC-Tag und erneut, wenn sich "
        "Locator oder Sonnenfleckenzahl ändern. Die Sonnenfleckenzahl ist der "
        "letzte Monatswert von NOAA SWPC, einmal täglich abgeholt; der letzte "
        "gültige Wert bleibt für einen Pi ohne Internet gespeichert. Die Seite "
        "fragt alle 5 Minuten, die nächste Stunde sowie Sonnenauf- und -untergang "
        "erscheinen also spätestens nach 5 Minuten.",
        "Grenzen: VOACAP ist ein Monatsmittel der F2-Schicht. Flares und "
        "geomagnetische Stürme sieht es nicht, und auf 6 m zeigt es nur die "
        "seltenen F2-Öffnungen eines Sonnenmaximums — nicht Sporadic-E, das 6 m im "
        "europäischen Sommer öffnet. Ein rotes 6m-Feld schließt Es nicht aus.",
        "Ohne voacapl oder ohne Locator unter Settings ▸ General erscheint die "
        "Leiste nicht.",
    ]),

    ("h1", "10  Digimodes · RTTY"),
    ("p", "Das Feld DIGIMODES unter DIGI enthält die Tastaturbetriebsarten CW, RTTY, JTTY "
          "und MFSK32, umgeschaltet über die Reiter in seiner Kopfzeile (wie bei TM-V71 "
          "Remote). DECODE, gleich hinter dem Titel, schaltet den Decoder der gezeigten "
          "Betriebsart; jeder Decoder läuft weiter, während ein anderer Reiter gezeigt "
          "wird, ein grüner Punkt auf dem Reiter zeigt, welche an sind. Das Feld nimmt die "
          "Farbe der gezeigten Betriebsart an (CW Türkis, RTTY Rosé, JTTY Blau, MFSK32 "
          "Violett); der Reiter wird gemerkt. Die Kapitel 10 bis 12 beschreiben die "
          "Betriebsarten."),
    ("img", "manual/rtty.png", 174),
    ("p", "Der Reiter RTTY dekodiert jedes RTTY-Signal im Durchlassbereich "
          "gleichzeitig — Standard-Amateurfunk-RTTY: 45,45 Baud, 170 Hz Shift, "
          "Baudot mit US-Ziffern, 1,5 Stoppbits. DECODE schaltet es ein (es läuft "
          "auf dem Pi nur, solange es an ist). Jedes Signal bekommt eine Zeile: Ton "
          "(die NF-Mitte zwischen Mark und Space), Frequenz auf dem Band, SNR, "
          "Qualität (Anteil der Zeichen mit korrektem Stoppbit) und der laufende "
          "Text; ein Klick zeigt den ganzen Text rechts und übernimmt das "
          "Rufzeichen in CALL."),
    ("ul", [
        "Arbeitsweise: alle 0,5 s wird ein Spektrum der letzten 2 s nach "
        "Spitzenpaaren im Abstand von 170 Hz mit einer Senke dazwischen durchsucht "
        "(bis zu 8 Signale, langsame Drift wird nachgeführt). Pro Signal laufen "
        "Mark und Space durch ein auf das Bit abgestimmtes Filter; ihre Pegel "
        "werden verglichen, nachdem jeder auf seine eigene Spitze normiert ist, so "
        "dass Schwund eines Tons die Bits nicht kippt. Ein UART findet Startbit, "
        "fünf Datenbits und Stoppbit. Ein Zeichen zählt nur, wo ein Ton deutlich "
        "über dem anderen steht — Rauschen druckt nichts —, und eine Zeile "
        "erscheint erst, wenn die meisten ihrer Rahmen sauber sind.",
        "Mark und Space: auf dem Band ist Mark die höhere Frequenz. In LSB / "
        "DATA-L ist das der tiefere NF-Ton, in USB / DATA-U der höhere — das Feld "
        "folgt der Betriebsart des Funkgeräts (MARK ↓ / ↑). REV vertauscht beide, "
        "für eine Station, die verkehrt sendet (Empfang und Senden).",
        "Senden: AFSK über den DATA-Eingang, wie FT8 — das Funkgerät in DATA-L "
        "(üblich), DATA-U oder USB, mit dem FT8-Sendepegel. Der Text kommt in die "
        "Sendezeile, von Hand oder aus den Makros CQ, CALL, 599, TU, AGN, QRZ und RY "
        "({MY}, {LOC} und das Feld CALL werden eingesetzt); Enter oder SEND sendet "
        "ihn mit CR LF davor und danach, mit Mark-Ruhe vorweg. TX ist die "
        "Mittenfrequenz in Hz NF (300–2600); ein Klick auf ein Signal setzt sie auf "
        "diese Station; DEFAULT stellt sie zurück auf 2210 Hz (Mark 2125 / Space "
        "2295 Hz). STOP und Halt TRX brechen sofort ab; ein Watchdog beendet "
        "die Sendung spätestens 3 s nach ihrer Länge. Solange die FT8-Ablaufsteuerung "
        "oder Auto Hunt läuft, sendet RTTY nicht.",
        "Eigene Sendungen unter Text: jede erscheint als roter TX-Block im empfangenen "
        "Text der Station auf der TX-Frequenz, an der Stelle, an der sie hinausging — "
        "das QSO liest sich der Reihe nach, und der Block bleibt an seinem Platz, "
        "während der Text weiterläuft. Sent behält die Liste. Während wir senden (und "
        "0,6 s danach) hören die RTTY-, CW- und JTTY-Empfänger Stille: das Funkgerät "
        "legt unser eigenes Signal auf seinen Audioausgang, und es käme als Echo des "
        "TX-Texts zurück.",
        "Das Feld lässt sich unter Settings ▸ Appearance ausblenden und bekommt "
        "dort eine eigene Akzentfarbe.",
    ]),

    ("h1", "11  Digimodes · CW"),
    ("img", "manual/cw.png", 174),
    ("p", "DECODE startet den Skimmer. Jeder CW-Träger im Durchlassbereich bekommt "
          "einen eigenen Decoder; die Tabelle zeigt Tonhöhe, HF-Frequenz, Tempo, SNR "
          "und den laufenden Text. Ein Klick auf eine Zeile verfolgt dieses Signal: "
          "Sein Text erscheint unter Text, ZERO BEAT stimmt VFO A genau darauf ab."),
    ("p", "Gesendet wird mit dem eingebauten Keyer des Funkgeräts: Der Text wird in "
          "Keyer-Speicher 5 geschrieben und abgespielt (KM/KY), in Stücken zu 50 "
          "Zeichen. Das Funkgerät muss in CW oder CW-R stehen und BK-IN muss "
          "eingeschaltet sein. Makros (CQ, CALL, 5NN, RR, 73, AGN, QRZ) füllen die "
          "Sendezeile, jedes Wort einmal (CQ DE <call> K) — zweimal klicken zum "
          "Wiederholen; CALL wird vom ausgewählten Signal übernommen, ein getipptes "
          "Rufzeichen bleibt, bis ein anderes Signal angeklickt oder das Feld geleert wird. Eigene Sendungen "
          "stehen als rote TX-Blöcke im empfangenen Text des Signals auf der Tonhöhe "
          "des Funkgeräts (auf das wir abgestimmt sind), wie bei RTTY; während wir "
          "senden, hört der Skimmer Stille (kein Echo)."),
    ("ul", [
        "WPM ist ein Schieberegler (4–60) im Kopf des Felds, AUTO daneben lässt den Keyer dem gemessenen Tempo des gewählten Signals folgen (nach einigen dekodierten Zeichen, nicht während des Sendens; ein Zug am Regler schaltet AUTO aus); der Regler stellt das "
        "Keyer-Tempo des Funkgeräts (KS), sobald man loslässt, und folgt alle 10 s "
        "dem Funkgerät. Bei jeder Verbindung des Dienstes mit dem Funkgerät startet "
        "es mit 20 WPM (FT950_CW_START_WPM in .env, 0 behält das Tempo des "
        "Funkgeräts). Die Tonhöhe daneben wird vom Funkgerät gelesen (KP).",
        "Vor jedem Senden schaltet das Feld den Keyer des Funkgeräts ein (KR1) und "
        "stellt CW-Speicher 5 auf TEXT (Menü 023), beides per Rücklesen geprüft. "
        "Abgespielt wird mit KYA — beim FT-950 spielt per KM geschriebener Text mit "
        "KY6…KYA (Speicher 1…5), nicht mit KY1…5. Eine mit dem Paddle in Speicher 5 "
        "aufgenommene Nachricht steht daher nicht zur Verfügung.",
        "MON spielt das eigene CW im Browser: Mithörton und Monitor des Funkgeräts "
        "erreichen nur dessen Lautsprecher, nicht den Pi. Die Seite tastet einen Ton "
        "mit Tempo und Tonhöhe des Funkgeräts, im Takt seiner Stücke, mit weichen "
        "Flanken (ohne Knacken). Er entsteht im Browser und wird nie gesendet; STOP "
        "beendet ihn mit dem Funkgerät, MON aus sofort.",
        "Geht nichts hinaus, zeigt GET /api/cw/diag (nur lesend) Keyer, Typ von "
        "Speicher 5, beide Tastenbuchsen und den Inhalt von Speicher 5.",
    ]),
    ("p", "Der CW-Assistent (die Zeile über der Sendezeile) bringt ein QSO mit einer "
          "Taste weiter: NEXT, oder Enter in der leeren Sendezeile oder in CALL. Der "
          "Knopf nennt den Schritt, den er sendet."),
    ("ul", [
        "Selbst CQ rufen: CQ → REPORT → TU + LOG, dann wieder CQ. Nach dem eigenen CQ "
        "kommt ein Rufzeichen, das nahe der eigenen Tonhöhe gehört wird (dort, wo ein "
        "Anrufer auf Schwebungsnull geht), umrandet in CALL — beantwortet wird erst "
        "mit NEXT. Was die Gegenstation sendet, wird aus ihrem Text gelesen und als "
        "RCVD gezeigt: RST, Seriennummer (gekürzte Ziffern wie 1T2 = 102), Name und "
        "QTH; es geht ins Logbuch.",
        "Eine Station anrufen: Ein Doppelklick auf ein Signal stimmt darauf ab (Zero "
        "Beat), übernimmt das Rufzeichen in CALL und sendet ANSWER; danach REPORT und "
        "73 + LOG (Contest: REPORT + LOG).",
        "QSO oder CONTEST: QSO sendet den vollen Austausch mit RST 599, NAME und QTH "
        "(im Browser gespeichert); CONTEST den kurzen (CQ TEST, CALL 5NN, TU).",
        "SERIAL hängt bei Bedarf eine Seriennummer an den Rapport; das Feld zeigt die "
        "nächste (änderbar), sie zählt nach jedem geloggten QSO weiter.",
        "AUTO CQ wiederholt CQ mit einer Hörpause (PAUSE), bis eine Station antwortet, "
        "STOP oder RESET — höchstens 30 Anrufe. Es läuft in diesem Browser: Schließen "
        "der Seite beendet es.",
        "Der Logeintrag geht als Betriebsart CW mit gesendetem und empfangenem RST, "
        "Name, QTH, Beginn und Ende nach Wavelog und QRZ.com, mit SERIAL auch STX/SRX.",
    ]),

    ("h1", "12  Digimodes · JTTY und MFSK32"),
    ("h2", "JTTY"),
    ("img", "manual/jtty.png", 174),
    ("p", "JTTY ist die Tastaturbetriebsart von WSJT-X ab 3.2, von Joe Taylor K1JT, "
          "Steve Franke K9AN, Rob Sherwood G4KLA und dem WSJT-X-Team (GPL v3). Sie wird "
          "wie RTTY betrieben — beide Seiten tippen und senden, wann sie wollen, es gibt "
          "keine Durchgänge —, aber mit Fehlerkorrektur: 4-GFSK mit 31,25 Baud, 127 Hz "
          "breit, Rahmen von 1,89 s, lesbar bis etwa −15 dB, wo 45,45-Baud-RTTY längst "
          "unlesbar ist. Rufzeichen, Rapporte und Locatoren gehen in kompakter Form."),
    ("ul", [
        "DECODE startet jttyd auf dem Pi (decoder/jttyd, gebaut gegen den Decoder von "
        "WSJT-X 3.3). Es legt zuerst an einem eigenen Testsignal seine Tabellen an "
        "(STARTING, etwa 25 s) und hört dann den ganzen Durchlassbereich ab — etwa "
        "12 % eines Kerns.",
        "Jede Meldung ist eine Zeile: UTC, NF-Frequenz, SNR, Text; eine, die noch "
        "hereinkommt, steht kursiv mit … . Ein Klick verfolgt diese Station: Text zeigt "
        "ihr Gespräch (jede Meldung auf ihrer Frequenz), CALL übernimmt ihr Rufzeichen, "
        "TX ihre Frequenz. Eigene Sendungen stehen als rote TX-Zeilen in der Liste "
        "und im Gespräch (\u201esending …\u201c, solange sie hinausgehen); empfangene sind "
        "mit RX markiert. CALL kommt nur aus dem, was die Gegenstation sendete.",
        "Senden: die Sendezeile oder die Makros, die F-Tasten-Formen von WSJT-X mit "
        "jedem Rufzeichen einmal (JTTYs FEC braucht keine Wiederholung): CQ (CQ <ich> "
        "CQ, 1 Frame), CALL, MY, 599, TU CQ, 73, AGN, QRZ — je 1 bis 3 Frames. Ein in "
        "CALL getipptes Rufzeichen bleibt, bis eine andere Station angeklickt wird. Enter oder SEND sendet "
        "sofort — kein Warten auf einen Durchgang. Das Funkgerät muss in DATA-U oder "
        "USB stehen; der Pegel ist der FT8-Sendepegel; in DATA-L oder LSB (gespiegelte "
        "Töne, nicht dekodierbar) verweigert JTTY das Senden. STOP und Halt TRX beenden es; "
        "solange die FT8-Ablaufsteuerung läuft, sendet JTTY nicht. DEFAULT setzt TX "
        "auf 1500 Hz, die Mitte des Anrufbereichs.",
        "BAND stimmt VFO A auf eine JTTY-Frequenz in DATA-U ab (Liste von WSJT-X 3.3, "
        "vorläufig): 1,839, 3,572, 7,078, 10,140, 14,090, 18,104, 21,090, 24,920, "
        "28,090, 50,160 MHz. 20 m auf 14,090 MHz ist der empfohlene erste Treffpunkt.",
        "Der Decoder von WSJT-X hört auf der Empfangsfrequenz und 1200–1800 Hz; jttyd "
        "setzt seine Toleranz auf den ganzen Durchlassbereich, so wird jedes "
        "JTTY-Signal gefunden — gemessen ohne Verlust an Empfindlichkeit.",
    ]),
    ("h2", "MFSK32"),
    ("img", "manual/mfsk.png", 174),
    ("p", "MFSK32 ist die MFSK-Betriebsart, wie fldigi sie sendet (nach IZ8BLY und "
          "ZL1BPU): 16 Töne im Abstand von 31,25 Hz, 469 Hz breit, 31,25 Baud, "
          "Fehlerkorrektur (ein Faltungscode K=7 mit Viterbi-Dekodierung und ein "
          "Interleaver) und der MFSK-Varicode - etwa 120 WPM, lesbar bis etwa −11 dB, "
          "Groß- und Kleinschreibung. Die Kodierung ist aus dem Quelltext von fldigi "
          "übernommen (GPL v3), daher arbeitet sie mit fldigi-Stationen zusammen. Sie "
          "läuft auf dem Pi in Python, etwa 2 % eines Kerns je Signal."),
    ("ul", [
        "DECODE: jedes MFSK32-Signal im Durchlassbereich bekommt eine Zeile - Mitte, "
        "Frequenz auf dem Band, SNR und Q (die Güte des Decoders, fldigis Metrik "
        "0-100) und der laufende Text. Ein Signal wird an seinem Kamm aus 16 Tönen "
        "erkannt; RTTY, Träger und Rauschen werden nicht dafür gehalten. Ein neues "
        "Signal wird aus den letzten 8 s Audio dekodiert, so geht der Anfang einer "
        "Aussendung nicht verloren; Text erscheint nur, solange Q über der Rauschsperre "
        "liegt, und das Nachlaufen nach der Endmarke (EOT) wird ausgelassen.",
        "Ein Klick folgt einem Signal: Text zeigt sein Gespräch mit unseren eigenen "
        "Sendungen als rote TX-Blöcke, CALL übernimmt sein Rufzeichen, TX seine Mitte.",
        "Senden: die Sendezeile (wie getippt, Groß- und Kleinschreibung) oder die "
        "Makros CQ, CALL, RST, TU, AGN, QRZ; Enter oder SEND sendet über den "
        "DATA-Eingang mit dem Rahmen von fldigi (Vorspann, CR STX CR … CR EOT CR, "
        "Nachlauf). DATA-U oder USB; in DATA-L oder LSB wird die Tonfolge für Empfang "
        "und Senden gespiegelt, so ist das Signal auf dem Band dasselbe (angezeigt als "
        "REV (LSB)). DEFAULT setzt TX auf 1500 Hz (Töne 1266-1734 Hz). STOP und Halt "
        "TRX beenden es; solange die FT8-Ablaufsteuerung läuft, sendet MFSK32 nicht.",
    ]),

    ("h1", "13  HackRF-Wasserfall"),
    ("img", "manual/hackrf.png", 174),
    ("p", "Der HackRF One hängt am zweiten Pi mit TM-V71 Remote. FT-950 Remote "
          "reicht dessen Wasserfall weiter (Settings ▸ General ▸ HackRF source). Mit "
          "follow zeigt die Ansicht das ganze Amateurfunkband von VFO A; ein Klick "
          "stimmt VFO A dorthin ab. Der HackRF wird gemeinsam genutzt: Was Sie hier "
          "einstellen, gilt auch für den Wasserfall des TM-V71."),
    ("p", "In der Bandansicht schickt TM-V71 Remote eine feine Zeile nur für dieses "
          "Band (FFT mit 8192 Punkten, 244 Hz pro Punkt, über 4 Blöcke gemittelt) — "
          "820 Punkte für 40 m statt etwa 50 aus der normalen 2-MHz-Zeile. Die Maus "
          "zeigt Frequenz und Pegel unter dem Zeiger."),

    ("h1", "14  Logbuch"),
    ("p", "Das Feld LOG loggt in Wavelog (API-Schlüssel und Stationsprofil) und "
          "ins QRZ.com-Logbuch — jeweils mit eigenem Knopf neben dem Rufzeichen: LOG "
          "WAVELOG und LOG QRZ.COM (das Formular bleibt stehen, so kann ein QSO in "
          "beide; ein ✓ zeigt, wohin es ging). QRZ LOOKUP füllt Name, QTH und Locator "
          "aus; NEW STATION / WORKED steht in der Titelzeile. "
          "Der Worked-before-Index wird aus Wavelog geladen und färbt die FT8-Liste. "
          "Unter Settings ▸ Log stehen die Zugänge — die Schlüssel verlassen den Pi nie."),
    ("p", "In der Titelzeile LEDs wie in der Titelleiste der Seite: WAVELOG und QRZ "
          "grün, wenn eingerichtet. Drei Schalter (gefüllt = an): AUTO WAVELOG loggt "
          "von der Ablaufsteuerung beendete QSOs nach Wavelog (wie Auto-log in "
          "Sessions und Settings ▸ Log), AUTO QRZ zusätzlich ins QRZ.com-Logbuch, "
          "AUTO QSL schickt nach jedem erfolgreichen Log die QSL-Karte per E-Mail "
          "(Kapitel 15). Die LOG-Knöpfe sind nur umrandet, solange das Formular leer "
          "ist, und gefüllt, sobald ein Rufzeichen darin steht — dann gibt es etwas "
          "zu loggen."),
    ("p", "Recent QSOs: Der Kopf zeigt die Zahl der heutigen QSOs (UTC-Tag) und den Worked-before-Index (Rufzeichen, DXCC-Gebiete, letzte Aktualisierung). Ein Klick markiert eine Zeile, Strg/Cmd-Klick nimmt eine "
          "hinzu oder heraus, Umschalt-Klick markiert einen Bereich. QRZ Visit, Map "
          "Display und QSL Card (zeigt die Karte) gelten für die zuletzt geklickte "
          "Zeile, Send QSL für alle markierten. Die Liste folgt Änderungen auf dem Pi "
          "von selbst (Prüfung alle 5 s): automatisch geloggte QSOs und von AUTO QSL "
          "verschickte Karten erscheinen sofort, Letztere mit einem Hinweis. Die "
          "Spalte QSL zeigt ✓ gesendet, ✗ "
          "nicht gesendet, ⊘ übersprungen — der Hover sagt, warum."),

    ("h1", "15  QSL-Karte per E-Mail"),
    ("img", "manual/qsl-card.jpg", 150),
    ("p", "Eine QSL-Karte ist das eigene Bild, auf das der Pi die QSO-Daten zeichnet: "
          "das eigene Rufzeichen als Schild (in der Schrift des Namensschilds, die 0 "
          "durchgestrichen), der Datenblock (an Station, Datum, UTC, Band, Betriebsart, RST, QSL und "
          "darunter OP, QTH, RIG, PWR, ANT nebeneinander) und eine eigene Notiz. Die "
          "Mail ist HTML mit der Karte darin, dem Titelschild der Seite im Kopf "
          "(Titelleiste in Stahl, beide Rufzeichen in Bernstein), einem Link zu diesem "
          "Projekt und einem Textteil; sie geht über das eigene Mailkonto hinaus. Im "
          "HTML-Teil steht das eigene Rufzeichen wie auf der Karte mit Ø; der Textteil "
          "behält die 0, damit es sich kopieren lässt."),
    ("img", "manual/set-qsl.jpg", 120),
    ("ul", [
        "Settings ▸ QSL ▸ Card: + fügt Bilder hinzu (auf dem Pi gedreht und auf "
        "2000 px verkleinert), ein Klick wählt eines. Die Vorschau zeichnet der Pi "
        "genau wie die Karte; Rufzeichen, Datenblock und Notiz werden an ihren Platz "
        "gezogen. Die Notiz kennt Platzhalter, z. B. TNX {CALL} 73; leere Zeilen "
        "fallen weg.",
        "Farben: Callsign colour (das Schild auf der Karte und beide Rufzeichen im "
        "Mailkopf, Standard Bernstein), Data block colour (die Werte; Beschriftung "
        "und Trennlinie nehmen sie blasser, Standard Weiß) und Note colour (Standard "
        "Türkis) — jeweils mit Knopf zum Zurücksetzen; die Vorschau folgt sofort. "
        "Das Rufzeichen der Gegenstation wird nie breiter als 10 Zeichen "
        "(DJ0ABC/QRP): ein längeres wird kleiner gezeichnet, so wächst der "
        "Datenblock nicht in die anderen Blöcke. Platz für ein Rufzeichen mit 8 "
        "Zeichen (DA1XYZ/T) ist immer reserviert, der Block ist auf der Karte also "
        "so breit wie in der Vorschau.",
        "Mail server: SMTP-Server, Port und Verschlüsselung, Benutzername und Passwort "
        "(bleibt auf dem Pi, geht nie zurück an den Browser), Absender. Mit "
        "Benutzername meldet sich der Pi an (587 STARTTLS oder 465 SSL/TLS) — die "
        "Mail bekommt dann die DKIM-Signatur der eigenen Domain und besteht DMARC. "
        "Ohne Benutzername wird sie ohne Anmeldung übergeben, für einen Server, der "
        "für den Pi anhand seiner Adresse weiterleitet; dessen DKIM-Signierer und SPF "
        "müssen diese Adresse dann auch kennen. Test login meldet sich nur an und "
        "sendet nichts.",
        "E-Mail: Betreff und Text mit Platzhaltern {CALL} {NAME} {MY} {OP} {DATE} "
        "{UTC} {BAND} {MODE} {RST} {FREQ}. Title colour stellt die Titelleiste der "
        "Mail (Verlauf und Kanten folgen daraus; STEEL setzt sie zurück). Preview "
        "mail öffnet die Mail so, wie der Empfänger sie sieht, mit dem Formular, wie "
        "es gerade steht — Beispiel-QSO, nichts wird gespeichert oder gesendet. Send "
        "test card schickt eine Karte für ein Beispiel-QSO an den Testempfänger.",
        "Versand: QSOs in Recent QSOs markieren und Send QSL klicken. Die Adresse "
        "kommt von QRZ.com (XML-Abfrage, Settings ▸ Log). Bei einem QSO zeigt die "
        "Rückfrage sie änderbar an, mit den QSL-Hinweisen von QRZ.com (eQSL / LoTW / "
        "Papier und die QSL-Notiz des Operators). Bei mehreren gibt es eine Rückfrage; "
        "Stationen ohne Adresse, solche, die keine QSL wünschen, und QSOs, die schon "
        "eine Karte bekamen, werden übersprungen und genannt.",
        "Eine Karte pro Station, Band, Betriebsart und UTC-Tag: AUTO QSL und mehrere "
        "markierte QSOs überspringen eine Station, die heute auf diesem Band und in "
        "dieser Betriebsart schon ihre Karte bekam (Spalte QSL ⊘); eine einzeln von "
        "Hand geschickte Karte geht nach einer Warnung trotzdem hinaus.",
        "Keine QSL gewünscht: eine QSL-Notiz auf QRZ.com wie NO QSL, NO EQSL, NO "
        "CARDS, LOTW ONLY, QRZ ONLY oder OQRS ONLY, oder eQSL: nein. Solche "
        "Stationen werden bei mehreren markierten QSOs und von AUTO QSL "
        "übersprungen; bei einem einzelnen QSO warnt die Rückfrage und lässt die "
        "Wahl.",
        "AUTO QSL (LOG-Titelzeile oder Settings ▸ QSL ▸ Automation) schickt die "
        "Karte nach jedem erfolgreichen Log, im Hintergrund auf dem Pi — ohne "
        "offenen Browser.",
        "Was nur auf dem Pi bleibt: das Mailkonto mit Passwort, die Bilder und das "
        "Titelschild (backend/qsl_images/, runtime.json, backend/app/assets/ — alle "
        "in .gitignore).",
    ]),

    ("h1", "16  Einstellungen"),
    ("img", "manual/set-general.png", 120),
    ("ul", [
        "General: Rufzeichen, Locator, CAT-Port und Baudrate, Shelly und "
        "automatische Abschaltung, HackRF-Quelle, Logo, Root-CA.",
        "FT8: der Decoder — jt9 (WSJT-X 2.7, Debian-Paket), jt9-fast (derselbe "
        "Decoder, für den Pi 5 gebaut, OSD in Rust: identische Dekodierungen, etwa "
        "doppelt so schnell) oder jt9-33 (WSJT-X 3.3 Beta, Multithread-Decoder "
        "MTft8 mit Rust-OSD: etwa 6 % mehr Dekodierungen, etwa 2,4 s nach "
        "Periodenende fertig; wählt seine Tiefe selbst). Nicht installierte Builds "
        "sind ausgegraut. Dann Dekodiertiefe (wie D1/D2/D3/AUTO im Feld) und "
        "-bereich, Abschluss RR73 oder RRR, PSK Reporter (Schalter, Standard aus, "
        "daneben das Ziel report.pskreporter.info:4739 (UDP); eine optionale "
        "Antennenbeschreibung; Links zur PSK-Reporter-Karte — von Ihnen gehörte "
        "Stationen und Stationen, die Sie hören, letzte Stunde; Statistik seit dem "
        "Start des Dienstes: Uploads, Spots, verschiedene Stationen, wartend, "
        "letzter Upload, Spots je Band. Upload alle 5 Minuten, jede Station "
        "höchstens einmal pro Stunde je Band und Betriebsart, früher nur, wenn ihr "
        "Locator neu bekannt wird; unsichere Dekodierungen und das eigene "
        "Rufzeichen werden nicht gemeldet), Auto Hunt (wen anrufen: auf diesem "
        "Band nicht gearbeitet, nie gearbeitet, DXCC neu auf diesem Band, DXCC nie "
        "gearbeitet; Mindest-SNR; Abschaltzeit, 0 = nie; die Liste ohne Antwort "
        "als Tabelle — Sperrzeit, Rufzeichen, Land, Locator, Band, SNR, Versuche — "
        "mit fester Kopfzeile, × zum Entfernen, einem Feld zum Hinzufügen von Hand "
        "und Clear list; diese Änderungen wirken sofort), den Wasserfall (pro "
        "Browser, sofort wirksam: das grüne Empfangsfenster ein/aus — Standard aus —, "
        "den Rufzeichenstreifen für alle Farbschemas "
        "und das Standard-Farbschema, gewählt per Klick auf sein Farbbeispiel; die "
        "Palette-Auswahl unter dem Wasserfall gilt dann nur bis zum Neuladen der "
        "Seite) und die Farben der Meldungslisten mit Vorschau und Zurücksetzen; den "
        "3D-Wasserfall mit Tiefe, Höhe und Farben; und die Stationsstatistik neben Globe "
        "- PSK (Abfragen bei PSK Reporter) und QRZ-Seitenaufrufe, jede abschaltbar, dann "
        "ganz ohne Abfragen.",
        "Audio: Aufnahmegerät, Codec-Pegel, FT8-Sendeansteuerung, die Audiomenüs des "
        "FT-950, Sprachaufbereitung beim Senden, WebRTC-Puffer.",
        "Log: Wavelog und QRZ.com; Automatik: QRZ-Abfrage vor jedem Log, Auto-log "
        "nach Wavelog (wie Auto-log in Sessions) und, davon getrennt, Auto-log ins "
        "QRZ.com-Logbuch (braucht dessen API-Key).",
        "QSL: Kartenbild und Anordnung, Mailserver, E-Mail-Text, Testkarte, "
        "automatischer Versand (Kapitel 15).",
        "Memories: die 32 Speichertasten mit CTCSS, Split und VFO B.",
        "Ansichtseinstellungen \u201epro Browser\u201c (Farbschema, Rufzeichenstreifen, "
        "Empfangsfenster, Kontrast / Helligkeit, Theme, ausgeblendete Felder und Akzentfarben, "
        "AFU-Lampe, CW-Name / -QTH, RTTY- / JTTY-Sendefrequenz …) liegen zusätzlich auf dem "
        "Pi: ein Browser ohne eigene - neu oder Cache geleert - startet mit den zuletzt "
        "geänderten.",
        "Appearance (pro Browser): die Felder DIGI, Digimodes, HackRF und Log "
        "ausblenden (VFO, PTT und Audio bleiben immer; ein ausgeblendetes HackRF stoppt "
        "den Sweep), eine Akzentfarbe pro Feld mit Reset, Peak Hold der LCD-Anzeigen "
        "(PO · SWR · ALC · ID · VDD) ein/aus und die AFU-Lampe ein/aus mit ihrem "
        "Frequenzplan. Änderungen wirken sofort und bleiben mit SAVE. SAVE AS DEFAULT "
        "legt die Akzentfarben dieses Browsers auf dem Pi als Standard für jeden "
        "Browser ab — eigene Farben eines Browsers gehen weiter vor.",
        "Antenna: misst, wo eine Trap-Vertikalantenne auf jedem Band resonant ist, "
        "und nennt, um wie viel das Teil, das ein Band abstimmt, kürzer oder länger "
        "werden muss. Drei Antennen sind hinterlegt, jede mit den Daten ihres "
        "Handbuchs: Diamond CP-6AR (ein Radial je Band, für beide "
        "Radialanordnungen — Spread around = rundum, One direction = in eine "
        "Richtung), Hy-Gain AV-640 (40 m mit Rohr L40; 30, 20 und 15 m mit einer "
        "Speiche des Kapazitätshuts; 17, 12, 10 und 6 m mit dem Stub) und "
        "Cushcraft R8 (40 m mit Rohr BH, 6 m mit Stub SB; die übrigen sechs "
        "Bänder sind durch die Traps festgelegt und werden nur gemessen). Ein "
        "vierter Eintrag, Generic antenna, gilt für jede andere Antenne und "
        "umfasst alle Bänder, auf denen der FT-950 sendet, 160 m bis 6 m "
        "einschließlich 60 m: Ohne Herstellerangabe steht die Korrektur in Prozent "
        "der Länge des Elements, das das Band bestimmt (die Länge verhält sich wie "
        "1 / Frequenz; ein verkürztes Element oder eines mit Traps reagiert "
        "stärker, daher in Schritten annähern). MEASURE führt einen Träger mit 5 W — der kleinsten Leistung "
        "des Funkgeräts — in Schritten über jedes angehakte Band, erst grob, dann "
        "fein um die Senke, und liest bei jedem Schritt das SWR. Der Träger steht "
        "nur so lange, wie eine Ablesung dauert, etwa 0,4 s je Schritt; ein Band "
        "kommt auf 8 bis 17 Sekunden Sendezeit. Der Antennentuner des Funkgeräts ist für "
        "den Lauf überbrückt, denn er würde die Antenne anpassen und verdecken, "
        "was die Radials tun; Frequenz, Betriebsart, Leistung und Tuner werden "
        "danach zurückgestellt. Der Träger ist der TUNE-Ton in DATA-U, TUNE muss "
        "also Leistung liefern. Der Lauf bleibt innerhalb der Bandgrenzen des unter "
        "Appearance gewählten Frequenzplans, startet nicht, solange Hunt oder die "
        "Ablaufsteuerung läuft, und endet mit STOP oder HALT sofort.",
        "Antenna, Ziel: TARGET legt fest, wo jedes Band resonant sein soll — FT8 "
        "oder FT4 (die Dial-Frequenz plus 1,5 kHz, dort liegen die Signale), CW "
        "oder SSB (die Mitte des meistgenutzten Bereichs; auf 6 m die "
        "Anruffrequenz) oder Custom mit einem kHz-Wert je Band in der Tabelle. "
        "Das Ziel lässt sich nach einem Lauf ändern; die Empfehlung folgt ohne "
        "neue Messung.",
        "Antenna, Ergebnis: Je Band zeigt ein Diagramm das SWR über der Frequenz, "
        "mit Resonanz, Ziel und der Linie SWR 1,5; der vorige Lauf bleibt als "
        "gestrichelte Linie stehen, so ist die Wirkung einer Änderung sichtbar. "
        "Die Tabelle nennt Resonanz, kleinstes SWR, die Breite bei SWR 1,5, die "
        "Abweichung vom Ziel und die Empfehlung: um so viele mm kürzen (shorten) "
        "oder verlängern (lengthen). Sie ist die Abweichung mal dem Wert aus dem "
        "Handbuch der Antenne (CP-6AR: 75/80 m 5 mm, 40 m 1 mm, 20 m 0,75 mm, 15 m "
        "0,64 mm, 10 m 0,7 mm, 6 m 0,05 mm je kHz; AV-640: von 17 kHz je Zoll auf "
        "40 m bis 300 kHz je halbem Zoll auf 6 m; R8: aus seinen Abstimmtabellen "
        "errechnet, etwa 1,4 mm je kHz auf 40 m); ein längeres Teil senkt die "
        "Frequenz. Ist das SWR über einen Bereich am kleinsten (das Meter zeigt "
        "unter etwa 1,1 nur 1,0), gilt ein Ziel in diesem Bereich als passend. "
        "Liegt die Senke jenseits einer Bandgrenze, sagt die Empfehlung "
        "das und nennt einen Mindestwert. Typical ist die Ausgangslänge aus dem "
        "Handbuch für die gewählte Anordnung, kein Messwert. Die Werte sind "
        "Näherungen: Die mm-Werte stammen aus dem Handbuch, und das SWR-Meter des "
        "Funkgeräts ist unter 1,3 grob. Das Radial in Schritten ändern und neu "
        "messen.",
        "Pi Hardware: Last, Temperatur, Arbeitsspeicher, Datenträger und ein "
        "24-h-Verlauf; darunter der WSJT-X-Decoder (jt9) für sich — der letzte "
        "Durchlauf (CPU-Sekunden, Laufzeit, Teile), sein Speicher (die parallelen "
        "Teile zusammengezählt, Spitze) und die CPU der letzten Minute als Anteil am "
        "Pi, mit eigenem 24-h-Verlauf von CPU-Anteil und Speicher. Die CPU-Zeit "
        "meldet der Kernel, wenn ein jt9-Lauf endet; der Speicher ist jt9s eigene "
        "Spitze, gelesen während er läuft. "
        "Zwei Zeilen zählen Audio-Aussetzer seit dem Start des Dienstes: Audio · sound "
        "card zeigt die Überläufe der Soundkarte (Samples verloren — Decoder, Wasserfall "
        "und Browser fehlen sie gleichermaßen), langsame 20-ms-Blöcke (mehr als 15 ms "
        "Verarbeitung) mit dem längsten, und Neustarts von arecord; Audio · to browser "
        "zeigt Lücken (der Puffer eines Browsers lief leer: kurze Stille), Verwürfe "
        "(ein Browser kam nicht nach, das älteste Audio wurde verworfen) und wie viele "
        "Browser zuhören. Überall 0 heißt sauberes Audio.",
    ]),
    ("img", "manual/set-ft8.png", 120),
    ("img", "manual/set-appearance.png", 120),
    ("img", "manual/set-antenna.png", 120),
    ("p", "Der Reiter Antenna nach Läufen auf drei Bändern mit einer CP-6AR, Radials "
          "in eine Richtung, Ziel FT8. 20 m ist bei 14 076,5 kHz mit SWR 1,0 resonant "
          "und passt. 10 m zeigt SWR 1,0 von der unteren Bandgrenze bis 28 082 kHz; "
          "die FT8-Frequenz liegt in diesem Bereich, es passt also ebenfalls. Auf "
          "75/80 m fällt das SWR bis zur unteren Bandgrenze: Die Senke liegt unter "
          "3500 kHz, das Radial ist zu lang, und der Betrag ist als Mindestwert "
          "angegeben. Die gestrichelte Linie dort ist der Lauf davor. Die übrigen "
          "Bänder wurden nicht gemessen."),
    ("p", "Beim Laden der Seite ist kein Band angehakt, und die Taste zeigt SELECT "
          "BAND, bis eines angehakt ist: Ein Lauf sendet nur auf den dafür "
          "angehakten Bändern. Die Kurven früherer Läufe bleiben, sie liegen auf "
          "dem Pi."),
    ("p", "Manual EN / DE im Kopf von Settings öffnet dieses Handbuch als PDF, "
          "vom Pi selbst ausgeliefert — es passt also zur laufenden Version."),
    ("p", "Jeder Reiter endet mit derselben Leiste: CLOSE, bei General, FT8, Log, "
          "QSL und Appearance dazu SAVE. Unter Audio wirken Änderungen sofort, unter Memories hat jede "
          "Zeile ihr eigenes WRITE, Pi Hardware ist nur zur Ansicht. Solange Settings "
          "offen ist, pausieren die Animationen dahinter (Zyklusbalken, Anzeigen, "
          "Spektrum, Wasserfälle), um die CPU des Browsers zu schonen; Daten und "
          "Dekodierung laufen weiter, die Wasserfälle zeichnen beim Schließen nach."),

    ("h1", "17  Fernein- und -ausschalten"),
    ("p", "Ein Shelly-Relais (Gen1 oder Gen2/Plus/Pro, wird automatisch erkannt) "
          "schaltet die 13,8 V des Funkgeräts. Der Netzschalter in der Titelleiste "
          "schaltet ein und aus — bevor die Versorgung getrennt wird, werden eine "
          "laufende Sendung und die Ablaufsteuerung beendet. Nach dem Ausschalten "
          "bleibt der Strom mindestens 3 s aus. Solange das Funkgerät aus ist, deckt "
          "ein Schild die Seite ab. Die automatische Abschaltung schaltet das "
          "Funkgerät aus, wenn die Seite für die eingestellte Zeit in keinem Browser "
          "mehr offen war."),

    ("h1", "18  Fehlersuche"),
    ("ul", [
        "CAT offline: by-id-Port prüfen und Menü 026 = 3 (38400 Bd).",
        "Kein Empfangston: CONNECT, dann RX GAIN prüfen und ob MUTE/DROP aus sind.",
        "Nichts dekodiert: NTP muss synchron sein (NTP-Lampe), Betriebsart DATA-U, "
        "DIGI-Pegel im grünen Bereich.",
        "FT8 zu leise: FT8-Sendeansteuerung (Settings ▸ Audio) und Menü 050.",
        "Kein Mikrofon: Die Seite muss über HTTPS mit vertrauenswürdiger CA geöffnet "
        "werden.",
        "Nach einem Neustart des Backends: Seite neu laden und erneut CONNECT.",
        "Keine Bandleiste unter dem Wasserfall: apt install voacapl, und unter "
        "Settings ▸ General einen Locator eintragen.",
    ]),

    ("h1", "19  Technische Referenz"),
    ("diagram", "system", "de"),
    ("h2", "Backend"),
    ("ul", [
        "FastAPI auf uvicorn, systemd-Unit mit RuntimeDirectory, StateDirectory, "
        "Speicherbegrenzung und Restart=always.",
        "ft950.py: CAT-Treiber mit Prüfung durch Zurücklesen; radio_service.py fragt "
        "Frequenz/Betriebsart/Instrumente alle 0,1 s und die Empfangskette jede "
        "Sekunde ab.",
        "digi.py: an UTC ausgerichtete Zeitscheiben, jt9 parallel in Teilbändern, "
        "adaptive Tiefe, Früh- und Partnerdurchläufe; sequencer.py: der "
        "QSO-Zustandsautomat.",
        "voice.py: WebRTC-Hub, PTT-Freigabe, Vorlauf (Pre-Roll), AGC, Kompressor, "
        "Höhenanhebung.",
        "cw.py: der CW-Skimmer; rtty.py: RTTY-Skimmer und AFSK; jtty.py mit "
        "decoder/jttyd: JTTY Empfang und Senden; stats.py: PSK-Reporter-Empfänge und "
        "QRZ-Seitenaufrufe für das DIGI-Feld; mfsk.py: MFSK32-Skimmer und Senden "
        "(aus fldigi übernommen); dec_history.py: "
        "die Decoder-Werte; hackrf_proxy.py; shelly.py; recorder.py.",
        "propagation.py: VOACAP-Bandbedingungen — der Ring aus 36 Pfaden, ein Lauf "
        "pro UTC-Tag, die Tag- und Nachthälfte; GET /api/propagation.",
    ]),
    ("h2", "Dateien auf dem Pi"),
    ("code", "backend/runtime.json      Stationsdaten und Zugangsdaten (0600, nicht in git)\n"
             "backend/ex_defaults.json  gespeicherte Grundwerte der FT-950-Audiomenüs\n"
             "backend/certs/            Serverzertifikat (von der privaten CA)\n"
             "/run/ft950                Zeitscheiben für den Decoder (tmpfs)\n"
             "/var/lib/ft950            Arbeitsdaten von jt9\n"
             "backend/itshfbc/          VOACAP-Arbeitsverzeichnis (Kopie von makeitshfbc)\n"
             "backend/propagation.json  letzte Sonnenfleckenzahl von NOAA"),
    ("p", "Quellcode, Issues und Updates: github.com/CQ-DJ0SH/ft950-remote — GPL v3."),
]
