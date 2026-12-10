<div align="center">

<img src="icons/logo.png" alt="MCQ Solver AI Logo" width="116" />

# MCQ Solver AI

**Intelligent, Stealth-Ready Browser Assistant for Solving Online Multiple-Choice Questions**

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-2563eb?style=for-the-badge&logo=googlechrome&logoColor=white)](manifest.json)
[![Browser Support](https://img.shields.io/badge/Chrome%20%7C%20Edge-Compatible-0ea5e9?style=for-the-badge&logo=microsoftedge&logoColor=white)](#-installation)
[![AI Engine](https://img.shields.io/badge/AI-Gemini%202.5%20%2B%20Groq-6366f1?style=for-the-badge)](#-ai-pipeline--architecture)
[![Version](https://img.shields.io/badge/Version-1.0-10b981?style=for-the-badge)](manifest.json)
[![License: AGPL v3](https://img.shields.io/badge/License-GNU%20AGPLv3-0f172a?style=for-the-badge&logo=gnu&logoColor=white)](https://www.gnu.org/licenses/agpl-3.0)

<p align="center">
  <a href="#-features">Features</a> &bull;
  <a href="#-ai-pipeline--architecture">Architecture</a> &bull;
  <a href="#-installation">Installation</a> &bull;
  <a href="#-api-key-setup">API Setup</a> &bull;
  <a href="#-how-to-use">How to Use</a> &bull;
  <a href="#-project-structure">Structure</a> &bull;
  <a href="#-author">Author</a>
</p>

</div>

---

## Overview

**MCQ Solver AI** is a lightweight, zero-dependency **Manifest V3** extension for **Google Chrome** and **Microsoft Edge**. It captures multiple-choice questions directly from the active tab—combining structured DOM parsing with live viewport screenshots—and solves them through a resilient **Gemini + Groq** multimodal AI pipeline.

Answers, confidence scores, and concise explanations appear inside an isolated **Shadow DOM** floating panel that stays completely immune to host-page CSS interference.

---

## ✨ Features

| Category | Capabilities |
| :--- | :--- |
| **Multimodal AI Fallback** | Routes requests through **Gemini 2.5 Flash** (primary) → **Groq Llama 4 Scout Vision** → **Groq Llama 3.3 70B**, ensuring high uptime even during rate limits. |
| **Smart Question Extraction** | Reads highlighted text first, then parses quiz DOM structures (`.question`, `.qtext`, `.que`, ARIA `radiogroup`, Google Forms, radio/checkbox groups), paired with a live JPEG screenshot. |
| **Shadow DOM Floating UI** | Renders inside an isolated `#mcq-solver-host` shadow root—draggable, viewport-clamped, minimizable to a floating badge, and free from blocking `alert()` or `confirm()` dialogs. |
| **Stealth & Learning UX** | Optional **Stealth Mode** (compact translucent card that clarifies on hover), color-coded confidence badges (`≥80%` green, `60–79%` amber, `<60%` red), and 50–80 word justifications. |
| **Interactive History & Cache** | Stores the last 20 solved questions (`Q1`, `Q2`, …) with FNV-1a hashed local caching, instant **Recheck**, and expandable past explanations directly inside the popup. |
| **Built-In Key Verification** | Bring-Your-Own-Key (**BYOK**) setup with password visibility toggles and one-click **Verify** checks against Gemini and Groq endpoints from the Settings page. |
| **Copy & Selection Unlock** | Toggleable **Unlock Copy & Text Selection** mode restores right-click, copy/paste, and `user-select` without breaking form inputs or keyboard typing. |
| **Instant Status Control** | One-click **Active / Paused** switch in the popup dynamically switches the toolbar icon between full color and dimmed grayscale. |

---

## 🧠 AI Pipeline & Architecture

```mermaid
flowchart LR
    A["Trigger<br/>(Popup / Ctrl+Shift+Q / Context Menu)"] --> B["Extract Context<br/>(Selection / DOM + Tab Screenshot)"]
    B --> C{"FNV-1a Cache Hit?"}
    C -- "Yes (unless Recheck)" --> G["Render Shadow DOM Card"]
    C -- "No" --> D["1. Gemini 2.5 Flash<br/>(25s timeout + rate guard)"]
    D -- "Success" --> F["Normalize JSON & Save History"]
    D -- "Fallback" --> E["2. Groq Llama 4 Scout (Vision)<br/>→ 3. Groq Llama 3.3 70B"]
    E --> F
    F --> G
```

---

## 🚀 Installation

### Google Chrome / Microsoft Edge (Load Unpacked)

1. **Clone or download** this repository:
   ```bash
   git clone https://github.com/Iampattanayak/MCQ-solver-extension.git
   ```
2. Open your browser's Extensions page:
   - **Chrome:** `chrome://extensions/`
   - **Edge:** `edge://extensions/`
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the folder containing [`manifest.json`](manifest.json).
5. Pin **MCQ Solver AI** to your browser toolbar.

---

## 🔑 API Key Setup

MCQ Solver AI runs directly from your browser using your own free API keys—no middleman server, no shared rate limits, and complete privacy.

### Option A: Configure in Extension Settings (Recommended)
1. Click the **MCQ Solver AI** icon in the toolbar and select **Settings** (or right-click the extension icon → **Options**).
2. Generate a free key from either or both providers:
   - **Primary (Gemini):** [Google AI Studio API Keys](https://aistudio.google.com/app/apikey) (`AIzaSy...`)
   - **Fallback (Groq):** [Groq Console API Keys](https://console.groq.com/keys) (`gsk_...`)
3. Paste your key(s), click **Verify** to confirm live connectivity, and click **Save Settings**.

### Option B: Local Developer Config (Optional)
For local testing without entering keys via UI:
1. Navigate to [`background/`](background/).
2. Copy [`config.sample.js`](background/config.sample.js) to `background/config.js` (ignored by `.gitignore`).
3. Insert your keys inside `API_KEYS`.

---

## 🎯 How to Use

| Action | Windows / Linux | macOS | Notes |
| :--- | :--- | :--- | :--- |
| **Solve via Shortcut** | `Ctrl + Shift + Q` | `Cmd + Shift + Q` | Captures visible tab immediately and solves |
| **Solve via Popup** | Click toolbar icon → **Solve Question on Page** | Same | Works on any `http://`, `https://`, or `file://` page |
| **Solve via Context Menu** | Right-click page → **Solve MCQ with AI** | Same | Tip: highlight question text first for best accuracy |

> [!TIP]
> If an exam page embeds text inside an image or canvas, simply trigger the solver—the multimodal screenshot capture reads the visual question automatically.

### Preferences Available in Settings
- **Stealth Mode** *(Default: ON)* — Compact, semi-transparent floating card that turns opaque on hover.
- **Auto-Detect & Solve** *(Default: OFF)* — Automatically triggers solving when an MCQ structure is detected on page load.
- **Unlock Copy & Text Selection** *(Default: ON)* — Restores right-click, copy, and text selection while scoping tab-blur guards strictly to `window`/`document`.

---

## 📁 Project Structure

```text
MCQ-solver-extension/
├── manifest.json                 # Manifest V3 config, permissions, shortcuts, icons
├── background/
│   ├── background.js             # Service worker: AI fallback chain, caching, screenshot, icon state
│   └── config.sample.js          # Optional local API key template
├── content/
│   └── content.js                # DOM parser, safe copy unlock, Shadow DOM floating UI & bubble
├── popup/
│   ├── index.html                # Extension toolbar popup markup
│   ├── popup.css                 # Popup design tokens & component styles
│   └── popup.js                  # Toggle state, trigger delivery, interactive history
├── options/
│   ├── index.html                # Settings page markup
│   ├── options.css               # Settings page layout & styling
│   └── options.js                # Key visibility, live API verification, preference persistence
├── icons/
│   ├── logo.png                  # High-res 256×256 brand icon
│   ├── icon16.png                # Toolbar 16×16 icon
│   ├── icon32.png                # HiDPI 32×32 icon
│   ├── icon48.png                # Extensions manager 48×48 icon
│   └── icon128.png               # Store / detail 128×128 icon
├── LICENSE                       # GNU AGPL v3 License
└── README.md
```

---

## ⚠️ Educational Disclaimer

> **For Learning & Study Support Only:** MCQ Solver AI is built to help students understand concepts through step-by-step justifications and confidence feedback. Always verify critical answers manually and abide by your institution's academic integrity policies.

---

## 👤 Author

**Akash Pattanayak**

[![GitHub](https://img.shields.io/badge/GitHub-iampattanayak-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/iampattanayak)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-akashpattanayak2006-0a66c2?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/akashpattanayak2006/)

---

<div align="center">
  <sub>Licensed under the <a href="https://www.gnu.org/licenses/agpl-3.0">GNU Affero General Public License v3.0 (AGPL-3.0)</a> &copy; 2026 Akash Pattanayak</sub>
</div>
