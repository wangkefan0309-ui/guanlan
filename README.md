<p align="center">
  <img src="docs/assets/tidepool-logo.svg" alt="Tidepool" width="84" height="84">
</p>

<h1 align="center">Tidepool · Read feeds outside your vault, keep only what lasts</h1>

<p align="center"><em>Catch the web's tide outside your vault. Keep only what lasts.</em><br>A local-first RSS, YouTube, podcast, and web-clipping workbench for Obsidian. Raw feeds stay in an isolated pool; only the highlights, reading cards, and topic Wiki notes you choose enter your vault.</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v1.0.0-22615c" alt="Version: v1.0.0">
  <img src="https://img.shields.io/badge/Obsidian-desktop%201.13%2B-7454aa" alt="Obsidian: Desktop ≥ 1.13">
  <img src="https://img.shields.io/badge/backend-none%20required-2c5d63" alt="Backend: None required">
  <img src="https://img.shields.io/badge/license-MIT-4c6c6c" alt="License: MIT">
</p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.de.md">Deutsch</a>
</p>
<p align="center">
  <a href="#quick-start">Quick start</a> · <a href="#whats-new-in-100">What's new in 1.0.0</a> · <a href="#interface-guide">Interface guide</a> · <a href="#ai-models-and-optional-services">AI & optional setup</a> · <a href="#why-i-built-it">Why I built it</a>
</p>

Tidepool (formerly **Guanlan Reader**) brings RSS/Atom feeds, podcasts, YouTube channels, WeChat Official Account RSS feeds, and clipped web articles into one calm Obsidian workspace—**with no external server to install**. Read, highlight, annotate, and optionally chat with any AI model inside the isolated pool. Only when an article is truly worth keeping do you distill it into a clean Markdown reading card or merge it into your topic Wiki.

## Quick start

**No backend service and no API key required.** Tidepool is free and works out of the box as a local-first reader inside Obsidian.

1. In **Obsidian desktop 1.13 or later**, open **Settings → Community plugins → Browse**. Search for **Tidepool** (plugin ID remains `source-workbench`), then install and enable it. [Community listing](https://community.obsidian.md/plugins/source-workbench)
2. Click the Tidepool icon in the left ribbon to open the workbench. On first launch, pick a starter feed pack—or go to **Sources** to paste any RSS/Atom, podcast, or YouTube channel URL and click **Sync All**. You can also paste any webpage URL in **Today** and press `Enter` to clip its full text, or import local Markdown / SRT / VTT files.
3. Click any item to read in the built-in **Immersive Reader**. Select text to highlight or add margin notes (native `Ctrl+C` stays intact), click **Fetch Full Text** on summary-only feeds, or press `F` for focus mode. When something is worth keeping long-term, open **Distill** to generate a clean Markdown reading card, merge it into a topic Wiki, or hand it off to Claudian or any external AI agent.

> **Upgrading from Guanlan Reader 0.24.0?** Tidepool keeps the exact same plugin ID (`source-workbench`) and author (`Fan`). Updating in place from Obsidian Community Plugins preserves your existing settings, external archive path, materials, annotations, and reading progress—zero manual migration required.

## What's new in 1.0.0

- **Zero-backend default**: Direct in-plugin sync for RSS/Atom, podcasts, YouTube channels, and WeChat single-account RSS feeds, plus built-in webpage full-text clipping and OPML import/export. The Node.js companion server is now strictly optional.
- **Stream vs. Vault isolation**: New installations store raw feeds and clips inside `<vault.configDir>/plugins/source-workbench/pool/` using a sharded lazy-loaded index (Schema v2), keeping your Obsidian note tree clutter-free. Only your distilled reading cards and topic Wiki pages write clean Markdown + YAML provenance into your vault.
- **Native Obsidian workbench & Immersive Reader**: Replaced the heavy sidebar with a single-row native header (`Today | Discover | Library | Sources`), static zero-`innerHTML` Markdown rendering with GFM tables, W3C text-quote highlights and margin notes, click-to-load YouTube playback with 3-tier subtitles (InnerTube → local `yt-dlp` → manual SRT/VTT), one-click & per-source automatic full-text fetching, and true focus mode (`F`).
- **Multi-protocol AI companion & 5% distillation**: Native support for `openai-chat`, `anthropic-messages`, and `gemini-content` with 8 built-in presets (OpenAI, Anthropic, Gemini, DeepSeek, OpenRouter, SiliconFlow, Kimi, Ollama, plus custom endpoints) and draft connection testing. Power side-by-side AI chat, high-signal reading cards, multi-page topic Wiki fusion, or open handoff to Claudian / clipboard for any external agent.
- **Cross-Domain Discovery & GitHub Teardowns 2.0**: Daily curated cross-domain picks beyond your subscriptions, plus source-grounded GitHub repository teardowns built from pinned-commit directory trees, READMEs, and manifests.
- **Engine stability & Scorecard compliance**: Migrated XML/HTML parsing to `fast-xml-parser` (with an isolated Web Worker for feeds over 1 MB, eliminating multi-megabyte podcast parser crashes) and `htmlparser2`, passing `eslint-plugin-obsidianmd` with zero warnings.

## Interface guide

Screenshots below were captured from **Tidepool 1.0.0** in Obsidian desktop 1.15.1. The interface follows Obsidian's language automatically or can be switched between English and Simplified Chinese.

### Today & Immersive Reader

Read incoming updates, clip a URL in one line, select passages to highlight and annotate, and open **Distill** on the right when a piece deserves a permanent spot in your vault.

![Tidepool Today view with the built-in Immersive Reader, highlighted text, GFM table, and Distill drawer](docs/assets/readme-1.0/reader-en.png)

### Library

Filter everything in your isolated pool by reading state, source, content type, and time window, or sort across six modes. Summary-only RSS items offer a one-click **Fetch Full Text** banner that upgrades the article in place while preserving your reading progress and highlights.

![Tidepool Library with 4-way filters and one-click Fetch Full Text for summary feeds](docs/assets/readme-1.0/library-en.png)

<details>
<summary>See Discover (Cross-Domain Picks & GitHub Teardowns)</summary>

![Tidepool Discover showing cross-domain picks and the GitHub Teardowns tab](docs/assets/readme-1.0/discover-en.png)

</details>

<details>
<summary>See Sources (Direct Subscriptions & Per-Source Auto Full Text)</summary>

![Tidepool Sources managing RSS, YouTube, and podcast feeds with OPML import/export and auto full-text toggles](docs/assets/readme-1.0/sources-en.png)

</details>

## Complete workflow

[![Tidepool v1.0 workflow: direct subscriptions, web clips, and discovery enter an isolated pool; only chosen reading cards and topic Wiki notes enter your vault.](docs/workflow/public/en/readme-overview.svg)](docs/workflow/public/en/readme-overview.svg)

Direct feeds, clipped links, local files, and saved discoveries stay inside the isolated pool. You read, highlight, and annotate calmly there. Only the pieces you explicitly promote become native Markdown reading cards or topic Wiki notes inside your vault. [Open the full-size diagram](docs/workflow/public/en/readme-overview.svg) · [Detailed companion pipeline reference](docs/workflow/public/en/README.md)

## AI models and optional services

You decide which features to enable. Nothing forces a paid subscription or cloud account.

| What I want to do | What to set up |
| --- | --- |
| Follow RSS/Atom, podcasts, YouTube channels, clip webpages, highlight & annotate | **Plugin only** — no API key, no backend service. |
| Side-by-side AI reading chat, reading cards, topic Wiki fusion, cross-domain picks, GitHub teardowns | Connect any model in **Settings → AI Model** (OpenAI, Anthropic, Gemini, DeepSeek, OpenRouter, SiliconFlow, Kimi, Ollama, or custom). |
| Hand off an article to Claudian or another external agent | Click **Copy Context** in the **Distill** drawer for any agent, or install [Claudian](https://github.com/YishenTu/claudian#requirements) for one-click session handoff. |
| Run always-on background collection, Bilibili RSSHub, or optional X search | Optional: run the self-hosted companion server and enable it under **Settings → Advanced**. |

### Connect an AI model (optional)

1. Open **Settings → Tidepool → AI Model**.
2. Choose a preset provider (for example DeepSeek, OpenAI, Anthropic, Gemini, or local Ollama) or select **Custom**, enter your API key and model name.
3. Click **Test Connection** to verify the draft before clicking **Save**.
4. Configure your vault output folders under **Knowledge Distillation** (defaults: `Guanlan/Readings` and `Guanlan/Wiki`; paths are strictly isolated from your reading pool and `.obsidian` config directory).

<details>
<summary>Optional: self-hosted companion service (for background collection or 0.24.0 workflows)</summary>

Most users do not need the companion service in v1.0.0. Run it only if you want unattended background polling while Obsidian is closed, Bilibili RSSHub integration, PDF extraction via server, or optional X search:

1. Download and extract the [1.0.0 source ZIP](https://github.com/wangkefan0309-ui/guanlan/archive/refs/tags/1.0.0.zip). With **Node.js 22.13 or later**, run:

   ```sh
   npm ci
   npm run dev:server
   ```

2. In **Settings → Tidepool → Advanced (Optional companion collector)**, enable the companion server, enter `http://127.0.0.1:27183` and the token from `.local/server/token.txt`, test the connection, and save. [Collection & companion setup](docs/collection-setup.md)

</details>

<details>
<summary>Manual installation from GitHub Releases</summary>

From [GitHub Releases](https://github.com/wangkefan0309-ui/guanlan/releases/latest), download `manifest.json`, `main.js`, and `styles.css` into `<vault>/.obsidian/plugins/source-workbench/` and enable **Tidepool** under Community plugins. To build from source, run `npm ci && npm run build` and copy the files from `dist/plugin/`. [Update guide](docs/plugin-updates.md)

</details>

## Why I built it

I noticed that finding things often took more effort than reading them. I'd open WeChat to check a writer's latest posts, then search a video platform for another creator. Somewhere along the way, I'd get pulled into watching clips when I'd sat down to learn something. If I found a link worth returning to, I'd still have to send it to myself or paste it into Obsidian. Every switch meant finding the right place again, remembering where I'd left off, and keeping track of what I'd come for.

**Attention is scarce and valuable.** I'd open an app for one video, and the home screen already had a stream of shorts, trending topics, and autoplay lined up. By the time I remembered why I was there, I'd spent much of the time and energy I'd set aside for the article or long video. Tidepool starts with that tradeoff.

**01 / Keep the stream outside the vault**

Raw feeds, half-read web clips, and permanent knowledge notes serve different purposes. Dumping every saved article straight into your Obsidian folder turns search into a graveyard of unread text. Tidepool keeps the high-frequency stream in an isolated local pool so your vault stays calm, searchable, and high-signal.

**02 / Read calmly, highlight freely, promote only the 5%**

Reading itself is a complete session—not every article deserves a permanent note. When a piece truly sparks an insight, your highlights and margin notes stay anchored to the exact passage. From there, one click turns your thinking into a clean Markdown reading card or merges it into a topic Wiki page with YAML provenance back to the source.

**03 / One place for updates, discovery, and source teardowns**

Instead of hopping across five apps, **Today** gathers your subscriptions and quick clips, **Discover** surfaces cross-domain reading and source-grounded GitHub teardowns, and **Library** lets you filter and resume anything you paused weeks ago.

**04 / Honest coverage and traceable sources**

A feed excerpt, a fetched full article, a video transcript, and an AI-generated summary are never the same thing. Tidepool keeps originals, extracted text, your annotations, and AI outputs strictly separate—and lets you upgrade an excerpt to full text in one click without losing a single highlight.

**05 / Open workflow, zero lock-in**

Every note written to your vault is plain Obsidian Markdown with zero hidden scripts or proprietary formats. Connect whichever model you trust, copy full annotated context to any external AI, or hand off directly to Claudian—you always own your files and your workflow.

## How each platform is connected

| Source | How it works in v1.0.0 |
| --- | --- |
| **RSS, Atom, newsletters & podcasts** | Paste the feed URL in **Sources** and sync directly in-plugin. Feeds over 1 MB parse inside an isolated Web Worker. Turn on **Auto Full Text** per source for summary-only feeds. |
| **Web articles** | Paste any public URL in **Today** (or click the link icon in the top bar) to extract and save clean full text into the pool. |
| **YouTube** | Add a channel URL or feed in **Sources**. Videos use click-to-load thumbnails in the reader and support 3-tier captions (InnerTube → local `yt-dlp` → manual SRT/VTT import). |
| **WeChat Official Accounts** | Add a single-account RSS feed in **Sources**, or clip individual article URLs in **Today**. [Maintainer's WeChat collection notes (Chinese)](README.zh-CN.md#wechat-notes) |
| **Bilibili & X (optional)** | Supported via the optional self-hosted companion service (Bilibili RSSHub and local X search). [Collection setup](docs/collection-setup.md) · [X setup](docs/free-x-setup.md) |

All direct requests validate public URLs, enforce size and timeout bounds, and never auto-load remote images inside article bodies (YouTube previews load thumbnails from `i.ytimg.com` and defer iframe playback until you click Play). [Data, network access, and costs](docs/data-and-network.md)

## Adapt it with your own agent

Tidepool is open source and cleanly split into `src/core` (pure engines & storage), `src/plugin` (Obsidian host integration), `src/ui` (workbench & reader views), and `src/server` (optional companion service).

| To change | Start here |
| --- | --- |
| Isolated pool storage & lazy body sharding | [Pool storage](src/core/pool-storage.ts) · [Reading library](src/core/library.ts) · [Architecture](docs/architecture.md) |
| Direct XML/HTML parsing, clipping & full-text upgrade | [Direct XML](src/core/direct-xml.ts) · [Direct HTML](src/core/direct-html.ts) · [Clipper](src/core/direct-clipper.ts) · [Full-text upgrade](src/core/full-text.ts) |
| Immersive reader, W3C highlights, YouTube captions & AI chat | [Immersive reader](src/ui/immersive-reader.ts) · [Annotations](src/core/annotations.ts) · [YouTube subtitles](src/core/youtube-subtitles.ts) · [Reader chat](src/core/reader-chat.ts) · [Model presets](src/core/model-presets.ts) |
| Reading cards, topic Wiki fusion & Vault write safety | [Reading card](src/core/reading-card.ts) · [Wiki fusion](src/core/wiki-fusion.ts) · [Vault notes](src/core/vault-notes.ts) |
| Cross-domain discovery, GitHub teardowns & workbench UI | [Discovery v2](src/core/discovery-v2.ts) · [GitHub teardown](src/core/github-teardown.ts) · [Workbench v2](src/ui/workbench-v2.ts) · [Plugin entry](src/plugin/main.ts) |

Run `npm run lint` for Obsidian Scorecard compliance (`eslint-plugin-obsidianmd --max-warnings 0`) and `npm run verify` for type checking, tests, and both plugin/server builds. Run `py -3 -X utf8 docs/workflow/generate.py --public` to rebuild the [workflow diagrams](docs/workflow/public/en/readme-overview.svg).

## Credentials and credits

API keys, private RSS URLs, and optional companion tokens stay in your local setup (optional GitHub PATs stay in session memory only and are never written to `data.json`). [Data and network details](docs/data-and-network.md)

Tidepool is distributed under the [MIT License](LICENSE). Early collection and discovery ideas drew on [AIHOT](https://github.com/KKKKhazix/AIHOT) by Khazix, and optional Bilibili routing uses RSSHub. [Reuse notes](docs/aihot-reuse.md) · [Third-party notices](THIRD_PARTY_NOTICES/)
