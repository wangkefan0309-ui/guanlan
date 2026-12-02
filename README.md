<p align="center">
  <img src="docs/assets/guanlan-radar.svg" alt="" width="84" height="84">
</p>

<h1 align="center">Guanlan Reader · Follow feeds and read in Obsidian</h1>

<p align="center">Bring the updates you follow, your reading picks, and your notes together in Obsidian. Work with your AI agent to turn what you learn into a personal knowledge base.</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.24.0-31595b" alt="Version: v0.24.0">
  <img src="https://img.shields.io/badge/Obsidian-desktop%201.13%2B-7454aa" alt="Obsidian: Desktop ≥ 1.13">
</p>

<p align="center">
  <a href="README.zh-CN.md">Simplified Chinese</a> · <a href="README.ja.md">Japanese</a> · <a href="#quick-start">Quick start</a> · <a href="#whats-new-in-0240">What's new</a> · <a href="#connect-subscriptions-and-ai">Subscriptions and AI</a> · <a href="#interface-guide">Interface guide</a> · <a href="#why-i-built-it">Why I built it</a>
</p>

Guanlan Reader brings updates from WeChat Official Accounts, YouTube, Bilibili, and other feeds into Obsidian. Open one workbench to see what the creators you follow have published, pick a few things to read, or find something you saved earlier. You can also send a selected article to your AI agent through Claudian.

## Quick start

**Try reading one local Markdown file.** Guanlan Reader is free, and local reading and progress tracking work with the plugin alone.

1. In **Obsidian desktop 1.13 or later**, open **Settings → Community plugins → Browse**. Enable community plugins if Obsidian asks, then install and enable **Guanlan Reader**. [Community listing](https://community.obsidian.md/plugins/source-workbench)
2. Click the radar icon in Obsidian's ribbon. In **Library → Add material → Import file**, choose a Markdown, SRT, or VTT file. Confirm with **Import file** in the next dialog. A Markdown file with two lines is enough to try it.
3. After import, click **Open reading note** in the item's details. From the list, open **Details** to get there. To save your place, enter a heading, paragraph, or page under **Reading progress** and click **Save progress**. Reopen **Details** to see your saved position.

For a feed or web article, set up the companion material service. A WeChat subscription needs the account's own RSS feed. For AI-assisted notes, add the optional Claudian plugin. Some feed and model providers charge for access. [Connect a feed](#connect-a-feed) · [Set up Claudian](#send-a-reading-to-claudian)

In 0.24.0, some field headings inside saved notes can appear in Chinese. Imported text keeps its original language.

## What's new in 0.24.0

- **Project Lens** can look at one project a day. Its report explains the problem, shows an everyday use and a step you can borrow, and links to the original README with a quote.
- **Discover** searches beyond your subscriptions, with optional X results. It aims for **12 daily picks** by default, takes targets from 11 to 30, and shows how many picks are missing.
- **Separate corpus and Wiki folders.** Put originals and reading text in the corpus. Store the reader notes, source dossiers and topic links created through Claudian in a Wiki folder of your choice.
- **More ways to manage what you see.** Sort or filter Updates, change the Rediscover count and lookback window, and set priority and check limits for each subscription.

## Interface guide

The screenshots show Guanlan Reader 0.24.0 in an Obsidian desktop demo vault. The interface can follow Obsidian's language, or you can choose English or Simplified Chinese. Daily views use Beijing time (UTC+8).

### Library

Use **Library** to find saved items by title, source, category or reading state. **Read article** on a card opens the saved note. A saved webpage also has **Open original** in Details for visiting the source site. Open **Wiki** to find the reader notes and evidence dossiers you saved through Claudian.

![A saved webpage in Library with Open original and the last reading position](docs/assets/readme-0.24/library-en.png)

**Add material** also accepts HTML and PDF. The material service extracts text from HTML and text-based PDFs. [File formats and data access](docs/data-and-network.md)

### Today

| Page | Where to start |
| --- | --- |
| **Updates** | Browse your subscriptions by the author's publication date. Choose **Today’s reading** for a shortlist based on your reading budget. |
| **Discover** | Look for articles, videos, and conversations outside your subscriptions. On an article card, **Open source** visits the site and **Save article** brings it into Library. |
| **Rediscover** | Revisit saved, unread material you might have missed. |
| **Project Lens** | See how one project works, with an example, a link to its repository, and a quote from its README. |

<details>
<summary>See Discover</summary>

![Discover showing the daily target, topic filters, Open source and Save article](docs/assets/readme-0.24/discover-en.png)

</details>

<details>
<summary>See Project Lens</summary>

![Project Lens showing an example report about linkding and a quote from its README](docs/assets/readme-0.24/project-en.png)

</details>

### Sources

Use **Sources** to add or pause subscriptions, check when they last ran, and see what happened. **Check and sync** checks eligible sources and brings in new material. **Sync collected items** only takes material the service already saved.

## Complete workflow

[![Subscriptions, saved discoveries, and imports feed Library. Claudian is optional. Project Lens runs separately.](docs/workflow/public/en/readme-overview.svg)](docs/workflow/public/en/readme-overview.svg)

Subscriptions and manual imports go into Library. In Discover you can open an original link without saving it. Project Lens has its own report. To turn an article into a knowledge note, select it and send it to Claudian. [Open the full-size diagram](docs/workflow/public/en/readme-overview.svg)

## Connect subscriptions and AI

The **material service** is the companion process that fetches feeds and pages for the plugin. You can run it on the same computer. Use **0.24.0 or later** for Discover's public sources and Project Lens.

| I want to… | What to set up |
| --- | --- |
| Follow RSS or supported accounts, add a webpage, or fetch public video captions | Run the material service. RSS and page extraction use no model. |
| Get Discover recommendations from public sources | Run the material service. You can add a model to rank candidates or connect X for more sources. |
| Generate a Project Lens report | Run the material service and connect a model. |
| Generate short AI reading guides | Connect a model in **Settings → Daily reading and short guides**. |
| Turn a chosen source into a knowledge note | Enable a compatible Claudian installation with its own model. |

### Connect a feed

1. Download the [0.24.0 source ZIP](https://github.com/wangkefan0309-ui/guanlan/archive/refs/tags/0.24.0.zip) and extract it. Open a terminal in the folder containing `package.json`. With **Node.js 22.13 or later**, run the commands below and leave the process running.

   ```sh
   npm ci
   npm run dev:server
   ```

2. In Guanlan's **Settings → Connection and sync**, enter the default address (`http://127.0.0.1:27183`) and the token from `.local/server/token.txt` in the source folder. Click **Test material service**, then **Save settings**.
3. Open **Sources → Add source**. Paste an RSS/Atom URL such as `https://news.mit.edu/rss/feed`, or select a supported platform. Click **Verify source**, then **Add subscription**.
4. Click **Check and sync**. On the source's card, **View collected updates** opens the most recent date with saved material. A check can succeed with zero new items. By default, collection only takes posts published on the current Beijing date.

To also try posts already in the feed on a new test service, open **Manage subscriptions and categories → Subscription collection window**, choose **All items currently offered by the feed**, and click **Save subscriptions**. This setting applies to all subscriptions on that service.

For discovery, open **Today → Discover** and select **Find new content**. For a project report, connect a model under **Settings → Daily reading and short guides**, then choose **Today → Project Lens → Generate today's report**.

### Send a reading to Claudian

Claudian is a separate Obsidian plugin. Install and enable it, then set up a working agent and model in Claudian before verifying the connection in Guanlan. [Claudian setup](https://github.com/YishenTu/claudian#requirements)

1. In Guanlan, open **Settings → Claudian handoff → Verify Claudian**.
2. Open an item's details and select **Send to Claudian** to discuss it, or **Write to Wiki directly** to ask for a synthesis. For a video, fetch public captions or import an SRT/VTT transcript first.
3. Use **Library → Wiki** to open the reader note or evidence dossier once the work is saved. Evidence points back to quotes and their locations in the source.

In **Settings → Library and storage**, choose **Corpus path** and **Wiki path** separately. In a new setup, the corpus starts beside your vault and `Guanlan Wiki` starts inside your vault. You can keep these defaults or change either location. An existing vault with a `fanos-raw` workflow can leave **Wiki path** blank to continue using that workflow. For an existing corpus, **Copy and switch** checks the copy before using it. [Detailed handoff guide in Chinese](docs/knowledge-integration.md)

## Why I built it

I noticed that finding things often took more effort than reading them. I'd open WeChat to check a writer's latest posts, then search a video platform for another creator. Somewhere along the way, I'd get pulled into watching clips when I'd sat down to learn something. If I found a link worth returning to, I'd still have to send it to myself or paste it into Obsidian. Every switch meant finding the right place again, remembering where I'd left off, and keeping track of what I'd come for.

**Attention is scarce and valuable.** I'd open an app for one video, and the home screen already had a stream of shorts, trending topics, and autoplay lined up. By the time I remembered why I was there, I'd spent much of the time and energy I'd set aside for the article or long video. Guanlan starts with that tradeoff.

**01 / Check and read updates in one place**

I wanted to keep up with a handful of creators. The tedious part was checking each one every day. Updates brings collected entries together by author and actual publication date, with the latest item from each source shown first. Videos show their title, creator, and link, so you can decide whether to open the platform after looking through the page. While your computer is on and the service is running, it can collect in the background. The saved items sync when you open Obsidian with auto-sync enabled.

**02 / Give a short reading session an endpoint**

Before I open the workbench, I often know I have twenty minutes. Hundreds of unread entries won't help me spend them. Today's Reading picks a few items for the time and attention I have that day. I can always go back to Updates for the full list. Discover has its own page for finding new writers and material beyond my subscriptions. It can offer a few picks a day, explain why each is worth opening, and show what the recommendation is based on. If little fits, it offers less. I can read with a question in mind and close the workbench when I've had enough.

**03 / Pick up where I left off**

A platform bookmark remembers that I clicked Save. When I only remember one line from an article I was halfway through two weeks ago, I need a way back to the text. Guanlan stores the original, reading note and progress in the active library. The Library filters by source, category, and reading state. Rediscover rotates through older unread saves. Both lead back to the same note and annotations.

**04 / See where an update got stuck**

A blank list could mean an author published nothing. It could also mean the feed expired, a request timed out, the original page failed an identity check, or the service saved material that the plugin has yet to sync. Each case calls for a different response. Sources shows the actual check and retry time. Updates shows what's in the library. A video link, an article excerpt, and a saved full text come with their own coverage, so I know when I still need a transcript or the original page.

**05 / Keep the source close when I write a knowledge note**

A book, a saved article, and a recommendation blurb give me different evidence to work with. I want the original capture, my annotations, and what the AI wrote to remain traceable. Guanlan saves originals, reading note versions, and short guides separately. When I want a knowledge note, I choose a specific version and send it to Claudian for discussion or direct synthesis. Knowledge Handoff shows progress against receipts and actual files, so I can find out where a note came from later.

These choices grew out of my own reading habits. Start with one RSS feed and one reading folder if that's all you need. Tell your agent what you'd like to change, from sources and categories to your reading budget, interests, model, or knowledge workflow.

**06 / Hand an article to your AI agent in one click**

A manual handoff usually means dragging the material into your vault, opening an agent like Claude Code or Codex, and telling it where the file is and what to do. With a compatible version of Claudian enabled, click **Send to Claudian** in Guanlan. It opens the article’s Claudian conversation and sends a prepared prompt with links to the original and your reading note. You can return to the same conversation later to pick up where you left off.

### The thinking behind this version

When I skim a list of recommendations, I just want to know what's worth opening. When I sit down with a project, I want to see what it does and what I might try myself. That's why Project Lens has a page of its own, with one project and a quote next to the explanation.

Articles, transcripts, and source captures add up. I can put those on a drive with room and keep the notes I open often in my vault. When I want to check one line in a reader note, the evidence dossier takes me back to the source version used to write it.

## How each platform is connected

| Source | How to start |
| --- | --- |
| **RSS, Atom, newsletters and podcasts** | Add the publisher's feed. Save a single public article with **Library → Add material → Add link**. |
| **WeChat Official Accounts** | Add the individual account's RSS feed if you have one. If your provider offers full-text RSS, enable it there first. For a single article, use **Add link**. [Maintainer's collection notes in Chinese](README.zh-CN.md#wechat-notes) |
| **YouTube** | Add a channel. You can set up a Data API key under **Sources → Manage subscriptions and categories → YouTube connection**. The service can also try the channel's feed and public pages. Use **Get video transcript** separately for captions. [YouTube Data API setup](https://developers.google.com/youtube/data/getting-started) |
| **Bilibili, Bluesky, Mastodon, and PeerTube** | Choose the platform in **Add source** and supply the profile, channel, or feed. Bilibili supports a configured RSSHub feed. [Collection setup in Chinese](docs/collection-setup.md) |
| **X** | Connect an X account or configure an optional provider in X settings. Matches appear in **Discover**. [X setup in Chinese](docs/free-x-setup.md) |

The service needs network access to the selected sites. A video entry contains its title, date and source link. Captions depend on what the publisher makes available. [Data, network access, and costs](docs/data-and-network.md)

<details>
<summary>Manual installation and service updates</summary>

From [GitHub Releases](https://github.com/wangkefan0309-ui/guanlan/releases/latest), copy `manifest.json`, `main.js`, and `styles.css` into `.obsidian/plugins/source-workbench/` in your vault. Enable Guanlan Reader under Community plugins. If you build the plugin yourself with `npm ci` and `npm run build`, the files are in `dist/plugin/`.

Community updates replace the plugin. Update the material service separately from its source. [Service and update guide in Chinese](docs/plugin-updates.md)

</details>

## Adapt it with your own agent

For installation, give your own agent the release files, this README, and a description of what you need. To change how it works, give it the **source repository**, which includes the modules, types, tests, workflow diagrams, and build scripts.

Start with your reading habits. For example, “I follow ten legal blogs and two video channels. I read for 20 minutes a day. Group sources under courts, corporate compliance, and technology. Keep my notes local and leave X and Wiki writing off.” Much of that can be handled in settings.

You can give your agent this prompt:

> Read the README and any repository instructions first. Set up Guanlan in a test vault. Connect one test feed and verify that the plugin can check, sync, and open both the saved note and the captured original. Configure my sources, reading directory, daily budget, and discovery interests. For any behavior that needs a code change, explain where it belongs and how you will verify it. Test duplicate imports, timeouts, identity mismatches, and recovery for new providers. I will enter credentials locally. Deliver the settings, a summary of changes, verification results, and an installable plugin package.

| To change | Start here |
| --- | --- |
| Default interests, categories, budgets, or example sources | [Settings defaults](src/core/settings.ts) · [Categories](src/core/categories.ts) · [Discovery topics](src/core/discovery-topics.ts) · [Source registry](src/core/source-registry.ts) |
| Add a feed or provider API | [Subscription service](src/server/subscriptions.ts) · [HTTP contracts](docs/integration-guide.md) |
| Change pages, controls, or the Obsidian integration | [Workbench views](src/ui/workbench-view.ts) · [Plugin entry point](src/plugin/main.ts) |
| Change deduplication, storage, or reading history | [Reading library](src/core/library.ts) · [Architecture](docs/architecture.md) |
| Connect your own agent or Wiki | [Claudian adapter](src/plugin/claudian.ts) · [Handoff contracts](docs/knowledge-integration.md) |

Run `npm run verify` for type checks, tests, and both builds. On Windows, `npm run package` creates `release/source-workbench-<version>.zip`. Use the [workflow generator](docs/workflow/generate.py) to update the diagrams. Run `py -3 -X utf8 docs/workflow/generate.py --public` to rebuild the [workflow diagrams](docs/workflow/public/en/readme-overview.svg).

## Credentials and credits

Enter private feed URLs, service tokens, and API keys in your local setup. The services you configure receive the data needed for the features you use. [Data and network details](docs/data-and-network.md)

Guanlan is distributed under the [MIT License](LICENSE). It draws on [AIHOT](https://github.com/KKKKhazix/AIHOT) by Khazix and uses RSSHub for the optional Bilibili route. [Reuse notes in Chinese](docs/aihot-reuse.md) · [Third-party notices](THIRD_PARTY_NOTICES/)
