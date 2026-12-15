<div align="center">

<img src="assets/icon.png" width="88" alt="Nutation icon" />

# Nutation

**Understand first, then remember. A local-first learning app that brings reading, card creation, and spaced review together.**

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux%20%28x64%20%2F%20ARM64%29-0078D6)](#getting-started)
[![Electron](https://img.shields.io/badge/Electron-45-47848F)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.5-3178C6)](https://www.typescriptlang.org/)
![Local-first](https://img.shields.io/badge/local--first-core%20offline-2EA043)

English | [简体中文](./README.zh-CN.md) | [日本語](./README.ja.md)

</div>

<div align="center">
<img src="assets/readme/reader-excerpts-en.png" alt="Reader with text on the left and inline structure on the right" width="100%" />
<p><sub>Reader: read the text on the left and open inline structure or excerpts on the right when needed.</sub></p>
</div>

---

## Design Philosophy

At its core, Nutation has a simple workflow: **make cards while reading, then review them with a spaced repetition algorithm.**

Most other features are designed to **help you understand the material**. Making cards should be based on understanding—memorizing something before you understand it is hard work and rarely effective. Nutation therefore includes **inline structure, Structure Overview, incremental reading, and AI explanations** to help you make sense of the material before you turn it into cards. New features will continue to follow this direction and add more subject-specific support, such as the ongoing work on foreign-language learning.

```mermaid
flowchart LR
    A["Reading material<br/>EPUB / PDF / Word / TXT / MD"]
    B["Optional comprehension tools<br/>Inline structure · Overview · Incremental reading · AI explanation"]
    C["Make cards while reading<br/>Q&A · Cloze · Image occlusion · Vocabulary, etc."]
    D["Spaced review<br/>FSRS 6.0 scheduling"]
    A --> B
    A --> C
    B --> C
    C --> D
    D -. Jump back to the source during review .-> A
```

---

## 1. Core Workflow: Read, Make Cards, and Review

### 1. Make Cards While You Read

From the reader or the excerpt list, press `Ctrl+K` (`Cmd+K` on macOS) to open the card-creation panel beside the main window. You can also use the global shortcut `Ctrl+Alt+K`, which can be customized in Settings, to open a separate always-on-top window. You can make cards manually throughout, or let AI draft them first.

**Why AI-assisted card creation?**

- **Lower the barrier to good cards**: Making useful flashcards takes practice. Without that experience, it is easy to produce cards with answers that are too long, several ideas packed into one card, or ideas that have not been broken down into small enough units—all of which make review harder later. Nutation includes card-creation prompts for concepts, formulas, processes, lists, poems, foreign-language vocabulary, and other material, making good cards easier to make even if you are new to the rules of card formulation.
- **Make card creation faster**: After reading a passage, you often need several cards based on the same text. Doing this by hand can mean repeated copying and pasting and retyping the same context. AI is good at breaking down and organizing text, so it can take over much of that repetitive work.
- **AI creates drafts; you decide**: AI-generated cards are not added directly to the review queue. They remain in the panel as drafts until you review, edit, and confirm them.

**What the card-creation panel supports:**

- **Card types**: Manual creation supports basic Q&A, reversed Q&A, cloze deletion, and image occlusion. AI creation also supports formula (LaTeX) breakdowns, sequence continuation, and foreign-language vocabulary cards, and every card can still be edited manually.
- **Screenshots and image occlusion**: When reading papers, slides, or web pages, capture a diagram or illustration with the separate capture window, then cover the parts you want to test with rectangles, ellipses, or polygons to create an image card. Images are saved locally.
- **Local CardLint checks**: Before either manually written or AI-drafted cards are saved, CardLint checks for common problems locally—for example, overly long questions or answers, too many clozes in one card, answers accidentally revealed in the prompt, and duplication of existing cards.

<div align="center">
<video src="https://github.com/user-attachments/assets/bd8af67d-1ad3-40c3-a34e-36a44b890179" controls width="760"></video>
<p><sub>Screen capture and image-occlusion cards: open the card window with a shortcut → select part of the screen → mask key details and make a card → reveal and grade it during review.</sub></p>
</div>

### 2. Schedule Reviews with FSRS

Reading something once is rarely enough to remember it. Finished cards are scheduled with the open-source **FSRS 6.0** algorithm, using the `ts-fsrs` engine. We are especially grateful to **[Jarrett Ye (L-M-Sherlock)](https://github.com/L-M-Sherlock)** and the **[Open Spaced Repetition](https://github.com/open-spaced-repetition)** team for developing and open-sourcing the algorithm.

<div align="center">
<video src="https://github.com/user-attachments/assets/0b05398e-941e-4a1e-9fc6-9babc49b7c71" controls width="760"></video>
<p><sub>FSRS review: read the question → reveal the answer → choose one of four ratings.</sub></p>
</div>

- **Schedule according to memory**: Each review uses your rating to estimate how well the card is being retained and places the next review shortly before you are likely to forget it, reducing unnecessary repetition.
- **Tune with your own review history**: The built-in `fsrs-rs` optimizer can retrain the parameters from the review logs (`review_logs`) stored on your machine, making intervals better fit your actual performance.
- **Return to the source at any time**: Cards made from reading material record their source location. If you forget the context during review or realize you did not fully understand the passage, one click takes you back to the original paragraph.

---

## 2. Supporting Understanding: Make Sense of the Material First

If you do not yet understand a passage, forcing it into a card usually makes both memorization and later use harder. The features below help you clarify meaning while reading. Use them when needed; they do not interrupt normal reading.

### 1. Inline Structure and the Structure Overview

When reading a long article or book, looking only at the current paragraphs can make it easy to lose track of where the author is in the argument. Nutation offers two ways to view the structure:

<div align="center">
<video src="https://github.com/user-attachments/assets/d30cd3c6-c554-4761-b95a-25fd6708eff3" controls width="100%"></video>
<p><sub>Inline structure → Structure Overview → back to the text.</sub></p>
</div>

- **Inline structure**: Appears beside the text and shows where the current paragraph fits within the surrounding argument or chapter. Click to expand subordinate points or jump to them.
- **Structure Overview**: Places the material's main claims, argument relationships, timeline, or comparisons on one canvas. It is organized around the author's actual line of reasoning by default, and you can switch to a table-of-contents view at any time. Clicking a relationship line shows the supporting quotation and lets you jump to its source.

#### Seven Layouts in the Structure Overview

When breaking down an author's argument, the Structure Overview works with multiple nested structural units. **It does not apply one layout to the whole diagram.** Instead, it chooses a layout for each level and each group of content according to what that part is doing—so a complete Structure Overview often combines several layouts:

1. **Tree**: Expands level by level like a tree. Well suited to outlines and classification structures with clear hierarchy.
<div align="center">
<img src="assets/readme/atlas-tree.png" alt="Structure Overview · Tree layout" width="100%" />
</div>

2. **Grid**: Arranges content in columns and rows. Well suited to parallel concepts, submodules, or categorized lists.
<div align="center">
<img src="assets/readme/atlas-grid.png" alt="Structure Overview · Grid layout" width="100%" />
</div>

3. **Argument**: Places the main claim, supporting reasons, opposing views, and rebuttals together. Well suited to papers and argumentative structures.
<div align="center">
<img src="assets/readme/atlas-argument.png" alt="Structure Overview · Argument layout" width="100%" />
</div>

4. **Timeline**: Arranges events from left to right in chronological order. Well suited to historical events, the development of ideas, or technological change.
<div align="center">
<img src="assets/readme/atlas-timeline.png" alt="Structure Overview · Timeline layout" width="100%" />
</div>

5. **Chain**: Connects numbered steps in order. Well suited to procedures, algorithm steps, or derivations.
<div align="center">
<img src="assets/readme/atlas-chain.png" alt="Structure Overview · Chain layout" width="100%" />
</div>

6. **Layered**: Shows causes, effects, and derivation chains from left to right. Well suited to explanations of mechanisms or relationships among multiple factors.
<div align="center">
<img src="assets/readme/atlas-layered.png" alt="Structure Overview · Layered layout" width="100%" />
</div>

7. **Compare**: Lists similarities and differences between multiple objects across several dimensions. Well suited to distinguishing concepts or comparing approaches.
<div align="center">
<img src="assets/readme/atlas-compare.png" alt="Structure Overview · Compare layout" width="100%" />
</div>

### 2. Incremental Reading and Excerpts

Nutation draws on the idea of incremental reading introduced by SuperMemo: with complex material, you cannot expect to master every difficult point in one pass, and forcing yourself to stay on one obstacle can stall your reading.

- When a passage is not yet clear or deserves special attention, save it as an excerpt, add notes and a priority, and return to it over several sessions.
- Each excerpt records its location in the source (CFI / page number), so you can return to the original text and recover the context whenever you revisit it.

### 3. AI Explanations

Technical books and foreign-language material often contain long, complex sentences, ellipsis, and words with several meanings. There are two main reasons for putting AI explanations directly in the reader instead of asking in a separate chat window:

- **Make asking easier**: Many people are not used to prompting AI and find it tiring to compose a request that explains both what they want and the necessary background. Select a passage while reading and ask for an explanation; the app automatically includes the title, chapter, and surrounding context, so you do not have to set the scene from scratch each time.
- **Built-in reusable prompts**: The app includes reusable prompt templates, such as **General interpretation** for ordinary material and **Concise interpretation** for complicated sentences. You do not have to retype the same instructions about focus or answer format every time.

AI explanations are not meant to replace the passage with a rough summary. They try to make the original meaning explicit:

- **Break up and clarify**: Split long nested clauses into shorter sentences, ideally with one idea per sentence, and make the logical relationships clear.
- **Flag ambiguity and terminology**: Point out references or usages that may be misunderstood, and list key terms below with explanations.
- **Stay faithful to the original**: Follow the claims and uncertainties in the source rather than making unwarranted conclusions. Where useful, an explanation can include an illustration, flowchart, or short self-test to help you check whether you understood it, and you can keep asking about anything still unclear.

<div align="center">
<video src="https://github.com/user-attachments/assets/5884b34a-633b-49ae-88f3-bc54e763add8" controls width="560"></video>
<p><sub>AI explanation: flag ambiguity, break down long sentences, and list technical terms.</sub></p>
</div>

#### Ongoing Work by Subject

Different subjects pose different difficulties in reading and understanding. Future updates will focus first on AI explanations and make them more specific to the features of each subject—for example, the ongoing work on foreign-language learning, including importing local dictionaries, looking up words, making vocabulary cards, and upcoming pronunciation and read-aloud features.

### 4. Knowledge Graph

Records concepts encountered while reading and links them to their sources in the text, helping you connect new material with what you have learned before.

---

## Privacy and Local-First

- **No account and no data collection**: There is no registration or sign-in, and reading records, cards, annotations, and review logs are not collected or uploaded.
- **Personal data stays on your machine**: Books, excerpts, cards, and review records are stored in a local SQLite database. Importing, reading, excerpting, manual card creation, FSRS review, and local dictionary lookup all work completely offline.
- **Online features run only when needed and can each be disabled in Settings (zero requests when off)**:
  - **AI services**: A request is sent to the provider you selected only after you have configured it and actively use AI explanation or AI card creation. Local Ollama and LM Studio endpoints are also supported. AI-generated cards are drafts and are saved only after you confirm them.
  - **Online images for AI explanations**: When an explanation involves a person, species, anatomical structure, object, artwork, or another subject that benefits from an image, the app can fetch an image by **object name** from public sources such as **Wikimedia Commons**, with an optional image relay or public image-search fallback. It **does not send the source paragraph, book title, cards, or any personal data**. This can be disabled in Settings.
  - **Online dictionary and online knowledge atlas**: The app uses the local dictionary and bundled core atlas first. If online lookup or online knowledge-atlas shards are enabled, they are fetched on demand, and you can switch back to local-only at any time.
  - **Update checks**: A packaged build checks GitHub Releases once at startup for a newer version. It only checks and does not download automatically; Linux `.deb` packages are updated by the system package manager. The request contains no personal data, and update checks can be disabled in Settings.

---

## Supported Formats and Reading Engines

| Format | Handling | Notes |
| --- | --- | --- |
| **EPUB · MOBI · AZW3 · AZW · FB2 · FBZ · CBZ** | Customized foliate-js | Follows the CFI specification and preserves highlight and excerpt positions across reflow where possible |
| **PDF** | Native PDF rendering | Continuous scrolling and highlights across page boundaries |
| **Word (.docx) · TXT · Markdown · HTML** | Imported as local books | Preserves heading hierarchy and embedded images |
| **Clipboard text** | One-click conversion to local material | Makes it easy to save web articles or loose text for reading in the app |

---

## Getting Started

### Requirements and Installation

Nutation supports **Windows (x64 / ARM64)**, **macOS (Apple Silicon / Intel)**, and **Linux (x64 / ARM64)**. Download the package for your platform from [GitHub Releases](https://github.com/xiongdy54/Nutation/releases):

- **Windows**: Download the `.exe` installer. The installation directory can be customized, and neither in-place upgrades nor uninstalling remove your local database.
- **macOS**: Download the `.dmg` or `.zip` (`ARM64` is for Apple Silicon; `x64` is for Intel).
- **Linux**: `.AppImage` and `.deb` packages are available. AppImage supports in-app automatic updates; update `.deb` packages through your system package manager. The app uses X11 by default.

> Note: Current releases do not have commercial code signing or notarization. If Windows or macOS shows a security warning on first launch, follow the system prompt to allow the app to run.

### Run from Source

Requires **Node.js >= 22.12**:

```bash
git clone https://github.com/xiongdy54/Nutation.git
cd Nutation
npm install        # Install dependencies and verify the native SQLite module
npm run dev        # Start the Vite + Electron development environment with hot reload
npm run build      # Compile the renderer
npm run dist:win   # Build the Windows installer (use dist:mac on macOS, dist:linux on Linux)
```

---

## Why "Nutation"?

As a plant grows, the tip of its young shoot traces a slow spiral through three-dimensional space, sensing sunlight and gravity while adjusting its posture and exploring direction. In biology, this spontaneous movement is called **circumnutation**.

Real learning is not a mechanical sprint down a fixed track. It is more like a growing seedling: start from your present circumstances, explore one loop at a time with curiosity, root yourself by another route when you meet difficulty, and grow a little with each thing you understand.

May every learner find their own pace of growth and a place to call home.

---

## License and Acknowledgements

- Open source under the **[GNU AGPL v3.0](./LICENSE)** license.
- Special thanks to **[Jarrett Ye (L-M-Sherlock)](https://github.com/L-M-Sherlock)** and **[Open Spaced Repetition](https://github.com/open-spaced-repetition)** for developing and open-sourcing the FSRS scheduler (`ts-fsrs`) and parameter optimizer (`fsrs-rs`).
- Thanks to [foliate-js](https://github.com/johnfactotum/foliate-js), [SuperMemo](https://www.supermemo.com/), and the open-source projects Electron, React, better-sqlite3, KaTeX, and others.
