<p align="center">
  <img src="docs/assets/tidepool-logo.svg" alt="Tidepool" width="84" height="84">
</p>

<h1 align="center">Tidepool · Feeds außerhalb deines Vaults lesen, nur Bleibendes übernehmen</h1>

<p align="center"><em>Catch the web's tide outside your vault. Keep only what lasts.</em><br>Eine Local-first-Lesewerkbank für RSS, YouTube, Podcasts und Web-Clips in Obsidian. Roh-Feeds bleiben in einem isolierten Pool; nur die Markierungen, Lesekarten und Themen-Wiki-Notizen, die du bewusst auswählst, landen in deinem Vault.</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v1.0.0-22615c" alt="Version: v1.0.0">
  <img src="https://img.shields.io/badge/Obsidian-desktop%201.13%2B-7454aa" alt="Obsidian: Desktop ≥ 1.13">
  <img src="https://img.shields.io/badge/backend-none%20required-2c5d63" alt="Kein Backend erforderlich">
  <img src="https://img.shields.io/badge/license-MIT-4c6c6c" alt="Lizenz: MIT">
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>
<p align="center">
  <a href="#schnellstart">Schnellstart</a> · <a href="#neu-in-100">Neu in 1.0.0</a> · <a href="#oberfl%C3%A4che-im-%C3%BCberblick">Oberfläche</a> · <a href="#ki-modelle-und-optionale-dienste">KI & Optionen</a> · <a href="#warum-tidepool">Warum Tidepool</a>
</p>

**Tidepool** (ehemals **Guanlan Reader**) bündelt RSS/Atom-Feeds, Podcasts, YouTube-Kanäle, WeChat-Einzel-RSS-Feeds und geclippte Webartikel in einer ruhigen Obsidian-Oberfläche – **ab v1.0.0 ganz ohne externen Server**. Du liest, markierst, kommentierst und diskutierst optional mit einem KI-Modell deiner Wahl im isolierten Lesepool. Erst wenn ein Text langfristig Wert hat, destillierst du ihn als saubere Markdown-Lesekarte oder führst ihn in dein Themen-Wiki ein.

## Schnellstart

**Kein Backend und kein API-Key nötig.** Tidepool ist kostenlos, telemetriefrei und funktioniert sofort als reiner Local-first-Reader in Obsidian. *(Die Plugin-Oberfläche steht derzeit auf Englisch und vereinfachtem Chinesisch bereit; bei deutschem Obsidian startet sie standardmäßig auf Englisch.)*

1. Öffne in **Obsidian Desktop 1.13 oder neuer** **Einstellungen → Community-Plugins → Durchsuchen**, suche nach **Tidepool** (die Plugin-ID bleibt `source-workbench`), installiere und aktiviere es. [Community-Eintrag](https://community.obsidian.md/plugins/source-workbench)
2. Klicke links im Ribbon auf das Tidepool-Symbol. Wähle beim ersten Start ein Starter-Paket – oder füge unter **Sources** beliebige RSS/Atom-, Podcast- oder YouTube-Kanal-URLs ein und klicke auf **Sync All**. In **Today** kannst du außerdem jede Artikel-URL einfügen und per `Enter` als Volltext clippen oder lokale Markdown-, SRT- und VTT-Dateien importieren.
3. Klicke auf einen Eintrag für den integrierten **Immersive Reader**: Markiere Stellen für Highlights und Randnotizen (`Ctrl+C` bleibt nativ erhalten), lade bei Kurz-Feeds per **Fetch Full Text** den Volltext nach oder drücke `F` für den Vollbildmodus. Für die wertvollsten 5 % öffnest du rechts **Distill**, um eine Markdown-Lesekarte zu erzeugen, sie mit deinem Themen-Wiki zu verschmelzen oder sie an Claudian bzw. jeden externen KI-Agenten zu übergeben.

> **Upgrade von Guanlan Reader 0.24.0?** Tidepool behält exakt dieselbe Plugin-ID (`source-workbench`) und denselben Autor (`Fan`). Ein direktes Update über Obsidians Community-Plugins erhält deine Einstellungen, deinen externen Archivpfad, gespeicherte Artikel, Notizen und Lesestände – ganz ohne manuelle Migration.

## Neu in 1.0.0

- **Reines Plugin ohne Backend als Standard**: Direkte Synchronisation von RSS/Atom, Podcasts, YouTube-Kanälen und WeChat-Einzel-RSS direkt im Plugin, inklusive Volltext-Webclipper und OPML-Import/-Export. Der Node.js-Companion-Server ist nun rein optional.
- **Saubere Trennung von Lesestrom und Zettelkasten (Vault)**: Neuinstallationen speichern Roh-Feeds und Clips unter `<vault.configDir>/plugins/source-workbench/pool/` in einem segmentierten Lazy-Load-Index (Schema v2), damit dein Obsidian-Notizbaum sauber bleibt. Nur deine kuratierten Lesekarten und Themen-Wiki-Seiten landen als pures Markdown mit YAML-Quellennachweis im Vault.
- **Native Obsidian-Oberfläche & Immersive Reader**: Statt einer schweren Seitenleiste gibt es eine einzeilige native Kopfzeile (`Today | Discover | Library | Sources`), einen statischen Markdown-Renderer mit GFM-Tabellen (ohne `innerHTML` im Quellcode), W3C-TextQuote-Highlights und Randnotizen, YouTube-Vorschau mit 3-stufigen Untertiteln (InnerTube → lokales `yt-dlp` → manuelles SRT/VTT), Ein-Klick- & automatischen Volltextabruf pro Quelle sowie echten Fokusmodus (`F`).
- **Multi-Protokoll-KI & offener Workflow**: Native Unterstützung für `openai-chat`, `anthropic-messages` und `gemini-content` mit 8 Presets (OpenAI, Anthropic, Gemini, DeepSeek, OpenRouter, SiliconFlow, Kimi, Ollama + eigene Endpunkte) und Verbindungstest. Für Side-by-Side-KI-Chat, Lesekarten, mehrseitige Wiki-Fusion sowie offenen Handoff an Claudian oder die Zwischenablage.
- **Cross-Domain Discovery & GitHub Teardowns 2.0**: Tägliche themenübergreifende Leseempfehlungen jenseits deiner Abos sowie quellcodebasierte GitHub-Projektanalysen auf Basis eines fixierten Commits (Dateibaum, README und Manifest).
- **Stabilität bei großen Feeds & Scorecard-Konformität**: XML/HTML-Parsing nutzt `fast-xml-parser` (Feeds über 1 MB UTF-8 laufen in einem isolierten Web Worker, was Abstürze bei riesigen Podcast-Feeds verhindert) und `htmlparser2`, mit null Warnungen unter `eslint-plugin-obsidianmd`.

## Oberfläche im Überblick

Die folgenden Screenshots stammen direkt aus **Tidepool 1.0.0** unter **Obsidian Desktop 1.15.1** (englische UI).

### Today & Immersive Reader

Lies neue Einträge, clippe URLs in einer Zeile, markiere Textstellen mit Randnotizen und öffne rechts **Distill**, sobald ein Artikel einen festen Platz in deinem Vault verdient.

![Tidepool Today-Ansicht mit Immersive Reader, Textmarkierung, GFM-Tabelle und Distill-Drawer](docs/assets/readme-1.0/reader-en.png)

### Library & Volltext auf einen Klick

Filtere deinen gesamten Lesepool nach Lesestatus, Quelle, Inhaltstyp und Zeitraum oder sortiere nach sechs Kriterien. Bei Kurz-RSS-Feeds bietet der Banner **Fetch Full Text** ein direktes Upgrade auf den Volltext, während Lesestand und Markierungen erhalten bleiben.

![Tidepool Library mit 4-Wege-Filtern und Fetch-Full-Text-Banner für Kurz-Feeds](docs/assets/readme-1.0/library-en.png)

<details>
<summary>Discover ansehen (Cross-Domain Picks & GitHub Teardowns)</summary>

![Tidepool Discover mit themenübergreifenden Empfehlungen und GitHub-Teardowns-Tab](docs/assets/readme-1.0/discover-en.png)

</details>

<details>
<summary>Sources ansehen (Direkte Abos & automatischer Volltext pro Quelle)</summary>

![Tidepool Sources für RSS-, YouTube- und Podcast-Feeds mit OPML und Auto-Full-Text](docs/assets/readme-1.0/sources-en.png)

</details>

## Gesamtablauf

[![Tidepool v1.0 Workflow: Direkte Abos, Web-Clips und Discovery landen im isolierten Pool; nur ausgewählte Lesekarten und Themen-Wiki-Notizen kommen in deinen Vault.](docs/workflow/public/de/readme-overview.svg)](docs/workflow/public/de/readme-overview.svg)

Feeds, geclippte Links, lokale Dateien und gespeicherte Entdeckungen bleiben im isolierten Pool. Erst die Inhalte, die du bewusst beförderst, werden als saubere Markdown-Lesekarten oder Themen-Wiki-Seiten in deinen Vault geschrieben. [Diagramm in voller Größe öffnen](docs/workflow/public/de/readme-overview.svg) · [Referenz zum optionalen Companion-Dienst (Englisch)](docs/workflow/public/en/README.md)

## KI-Modelle und optionale Dienste

Du entscheidest, was aktiv ist – kein Cloud-Zwang, kein Lock-in, keine Telemetrie.

| Was ich tun möchte | Was dafür nötig ist |
| --- | --- |
| RSS/Atom, Podcasts & YouTube abonnieren, Webartikel clippen, markieren & kommentieren | **Nur das Plugin** – kein API-Key, kein Backend. |
| KI-Lesechat, Lesekarten, Themen-Wiki-Fusion, Cross-Domain Discovery, GitHub Teardowns | Beliebiges Modell unter **Settings → AI Model** verbinden (OpenAI, Anthropic, Gemini, DeepSeek, OpenRouter, SiliconFlow, Kimi, Ollama oder Custom). |
| Artikel an Claudian oder andere KI-Agenten übergeben | Im **Distill**-Drawer **Copy Context** für beliebige Agenten nutzen oder [Claudian](https://github.com/YishenTu/claudian#requirements) für Ein-Klick-Übergabe installieren. |
| Dauerhaftes Hintergrund-Polling, Bilibili RSSHub oder optionale X-Suche | Optional: Selbst gehosteten Companion-Server starten und unter **Settings → Advanced** aktivieren. |

### KI-Modell verbinden (optional)

1. Öffne **Settings → Tidepool → AI Model**.
2. Wähle ein Preset (z. B. DeepSeek, OpenAI, Anthropic, Gemini oder lokales Ollama) oder **Custom**, und trage API-Key und Modellnamen ein.
3. Prüfe die Verbindung per **Test Connection** und klicke auf **Save**.
4. Prüfe unter **Knowledge Distillation** die Zielordner in deinem Vault (Standard: `Guanlan/Readings` und `Guanlan/Wiki`).

<details>
<summary>Optional: Selbst gehosteter Companion-Dienst</summary>

Für die meisten Nutzer ist der Companion-Dienst in v1.0.0 nicht mehr nötig. Nutze ihn nur, wenn du unbeaufsichtigtes Polling bei geschlossenem Obsidian, Bilibili RSSHub, serverseitige PDF-Extraktion oder X-Suche benötigst:

1. Lade das [1.0.0-Quellcode-ZIP](https://github.com/wangkefan0309-ui/guanlan/archive/refs/tags/1.0.0.zip) herunter und starte mit **Node.js 22.13+**:

   ```sh
   npm ci
   npm run dev:server
   ```

2. Aktiviere unter **Settings → Tidepool → Advanced** den Companion-Dienst, trage `http://127.0.0.1:27183` sowie das Token aus `.local/server/token.txt` ein und speichere. [Sammlungs-Anleitung (Chinesisch)](docs/collection-setup.md)

</details>

<details>
<summary>Manuelle Installation über GitHub Releases</summary>

Lade aus [GitHub Releases](https://github.com/wangkefan0309-ui/guanlan/releases/latest) `manifest.json`, `main.js` und `styles.css` in `<vault>/.obsidian/plugins/source-workbench/` und aktiviere **Tidepool** unter Community-Plugins. Für einen eigenen Build: `npm ci && npm run build` (Ausgabe in `dist/plugin/`). [Update-Hinweis (Chinesisch)](docs/plugin-updates.md)

</details>

## Warum Tidepool

Wer regelmäßig Blogs, Newsletter und Videos verfolgt, verliert oft mehr Energie beim Einsammeln als beim eigentlichen Lesen. Und wer im Gegenzug jeden Web-Clip ungefiltert in seinen Obsidian-Vault kippt, verwässert nach wenigen Monaten Suche und Verlinkung mit unverdauten Rohtexten.

**Aufmerksamkeit ist knapp – und ein klarer Zettelkasten lebt von hohem Signal-Rausch-Verhältnis.** Genau dafür steht **Tidepool**: Der tägliche Informationsstrom bleibt lokal im isolierten Pool außerhalb deines Notizbaums; nur die **5 %**, die echtes Denken auslösen, wandern mit sauberem YAML-Quellennachweis als pures Markdown in deinen Vault.

## Unterstützte Plattformen

| Quelle | Funktionsweise in v1.0.0 |
| --- | --- |
| **RSS, Atom, Newsletter & Podcasts** | Feed-URL unter **Sources** direkt im Plugin synchronisieren. Feeds über 1 MB (UTF-8) werden isoliert im Web Worker geparst. Pro Quelle lässt sich **Auto Full Text** aktivieren; OPML-Import/-Export ist integriert. |
| **Webartikel** | Öffentliche URL in **Today** (oder über das Link-Symbol oben rechts) als bereinigten Volltext in den Pool clippen. |
| **YouTube** | Kanal-URL oder Feed unter **Sources** hinzufügen. Beim Öffnen wird vor dem Abspielen das Vorschaubild von `i.ytimg.com` geladen; erst beim Klick auf Play lädt der `youtube-nocookie.com`-Player. Untertitel arbeiten 3-stufig (InnerTube → lokales `yt-dlp` → manuelles SRT/VTT). |
| **WeChat Official Accounts** | Einzel-Account-RSS unter **Sources** einbinden oder einzelne Artikel-URLs in **Today** clippen. [Praxisnotizen des Autors (Chinesisch)](README.zh-CN.md#wechat-notes) |
| **Bilibili & X (optional)** | Über den optionalen selbst gehosteten Companion-Dienst verfügbar. [Collection-Setup (Chinesisch)](docs/collection-setup.md) · [X-Setup (Chinesisch)](docs/free-x-setup.md) |

Alle direkten Anfragen prüfen öffentliche URLs, begrenzen Größe und Timeouts und laden im Artikeltext keine externen Tracking-Bilder automatisch nach (YouTube-Vorschauen laden Thumbnails von `i.ytimg.com` wie oben beschrieben). [Daten, Netzwerkzugriffe & Kosten (Englisch)](docs/data-and-network.md)

## Mit eigenem KI-Agenten anpassen

Die Architektur ist klar in `src/core` (reine Engine & Speicher), `src/plugin` (Obsidian-Integration), `src/ui` (Oberfläche & Reader) und `src/server` (optionaler Companion) getrennt.

| Bereich | Einstiegspunkte |
| --- | --- |
| Isolierter Pool & Lazy-Body-Sharding | [Pool storage](src/core/pool-storage.ts) · [Reading library](src/core/library.ts) · [Architecture](docs/architecture.md) |
| XML/HTML-Parsing, Webclipper & Volltext-Upgrade | [Direct XML](src/core/direct-xml.ts) · [Direct HTML](src/core/direct-html.ts) · [Clipper](src/core/direct-clipper.ts) · [Full-text](src/core/full-text.ts) |
| Immersive Reader, W3C-Highlights, YouTube-Untertitel & KI-Chat | [Immersive reader](src/ui/immersive-reader.ts) · [Annotations](src/core/annotations.ts) · [YouTube subtitles](src/core/youtube-subtitles.ts) · [Reader chat](src/core/reader-chat.ts) · [Model presets](src/core/model-presets.ts) |
| Lesekarten, Wiki-Fusion & Vault-Schreibschutz | [Reading card](src/core/reading-card.ts) · [Wiki fusion](src/core/wiki-fusion.ts) · [Vault notes](src/core/vault-notes.ts) |
| Discovery 2.0, GitHub Teardowns & Workbench-UI | [Discovery v2](src/core/discovery-v2.ts) · [GitHub teardown](src/core/github-teardown.ts) · [Workbench v2](src/ui/workbench-v2.ts) · [Plugin entry](src/plugin/main.ts) |

`npm run lint` prüft die Obsidian-Scorecard-Regeln, `npm run verify` führt Typecheck, Tests und beide Builds aus. Mit `py -3 -X utf8 docs/workflow/generate.py --public` lassen sich die [Workflow-Diagramme](docs/workflow/public/de/readme-overview.svg) neu erzeugen.

## Zugangsdaten & Lizenz

API-Keys, private RSS-URLs und optionale Companion-Tokens verbleiben lokal (optionale GitHub-PATs liegen nur im Sitzungsspeicher und werden nie in `data.json` geschrieben; bitte beachte, dass OPML-Exporte abonnierte Feed-URLs im Klartext enthalten). [Datenschutz- & Netzwerkdetails (Englisch)](docs/data-and-network.md)

Tidepool steht unter der [MIT-Lizenz](LICENSE). Frühe Sammel- und Discovery-Ideen griffen Impulse aus [AIHOT](https://github.com/KKKKhazix/AIHOT) von Khazix auf; die optionale Bilibili-Route nutzt RSSHub. [Hinweise zur Wiederverwendung (Chinesisch)](docs/aihot-reuse.md) · [Drittanbieter-Lizenzen](THIRD_PARTY_NOTICES/)
