<p align="center">
  <img src="brand/bodhi-logo-full.svg" alt="Bodhi · बोधि" width="320" />
</p>

<p align="center">
  <strong>Don't just ask. Understand it.</strong><br/>
  Multilingual AI learning &amp; document intelligence platform built with <strong>Sarvam AI</strong>.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.11%2B-f6b25e?style=flat-square&logo=python&logoColor=white" alt="Python" />
  <img src="https://img.shields.io/badge/FastAPI-0.115%2B-38bdf8?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/Languages-22%20Indic%20%2B%20English-34d399?style=flat-square" alt="Multilingual" />
  <img src="https://img.shields.io/badge/Status-v1.0%20Spaces%20Live-a78bfa?style=flat-square" alt="Status" />
</p>

---

## Overview

**Bodhi (बोधि)** transforms static PDFs and complex topics into calm, interactive, multilingual learning experiences across **English and Indian languages** (Hindi, Bengali, Tamil, Telugu, Marathi, Gujarati, Kannada, Malayalam, Punjabi, Odia, and more).

Bodhi is organized around two flagship modes from the landing page:
- **Spaces** *(Live)* — NotebookLM-style multi-source workspaces for your PDFs.
- **Tutor** *(In Development)* — Voice-first interactive teacher with synchronized visual explanations and structured skill tracks (`Technology`, `Home Science`, `Examination`).

---

## What's Live in `Spaces`

- **Multi-Source PDF Workspaces** — Create, rename (inline), color-code, and manage Spaces; toggle which PDFs are active context per query.
- **HD PDF Parsing** — Async **Sarvam Document AI (Akshar)** pipeline (`output_format="md"`) with automatic `PyMuPDF` / `pypdf` fallback, plus a floating **PDF Pages / Extracted Text** viewer.
- **Context-Grounded Chat** — Ranked passage retrieval (`[Source · Section N]`), crisp Markdown + **MathJax 3** equations, GPU-staggered reveal animations, and zero native browser popups.
- **Live Voice Mode** — Fullscreen obsidian voice stage with a 60fps audio-reactive fluid orb, **16 kHz mono WAV** browser capture, adaptive VAD (noise-floor calibration, pre-roll buffer, echo cooldown), hands-free turn-taking, live synced subtitles, **17 selectable voice personas**, and automatic language switching (`Lang: Auto` + explicit *"translate into Bengali"* requests).
- **Audio Studio** — NotebookLM-style episode player with a live 52-bar waveform visualizer, scrub bar, speed toggle (`1×–2×`), collapsible speaker-labeled transcript, and persistent per-Space episode library:
  - **Brief** & **Deep Dive** solo narration (expressive tags, `<= 500` char sentence chunking, WAV stitching)
  - **Conversation** two-host podcast dialogue (*Ananya & Kabir*)
  - Optional focus prompt & selectable voice persona
- **Summaries** — Short / Medium / Long summaries with natural, idiom-aware, proper-noun-preserving multilingual translation + optional focus prompt.
- **Flashcards** — Interactive 3D flip-card deck (`Space` to flip, `←`/`→` to step), shuffle, grid view, MathJax support, and optional focus prompt.
- **Infographics** — Auto-extracted metric cards, comparison bars, process steps, and key takeaways.
- **Quizzes** — Interactive MCQs with instant feedback, explanations, MathJax support, and score tracking.
- **Files & Export Studio** — Generate, preview, and download real **HTML** (standalone with MathJax 3 & dark/light theme), **PDF**, **Word (`.docx`)**, **CSV** (UTF-8-BOM Excel-ready for Indic scripts), and **Markdown (`.md`)** files — *either from the `Files` tab or by simply asking in Chat!*

---

## Sarvam AI Stack (Verified Against Code)

| Bodhi Feature | Sarvam Model / Product | Role |
| --- | --- | --- |
| PDF Upload & Parsing | **Sarvam Document AI (Akshar)** | Async `doc_ai.parse(output_format="md")` → poll → ZIP Markdown (`PyMuPDF` fallback) |
| Chat, Summaries, Flashcards, Quizzes, Infographics, Exports | **`sarvam-105b`** | Grounded Q&A, contextual translation, structured JSON, custom HTML/DOCX/PDF/CSV/MD authoring |
| Audio Studio — Brief & Deep Dive | **`bulbul:v4-pro`** | Expressive narration (`<=470` char chunks, 12 tags, 100s timeout; fallback `v4-flash` → `v2`) |
| Audio Studio — Conversation Podcast | **`bulbul:v4-flash`** | Fast two-host dialogue (*Ananya & Kabir*) with stitched WAV & pauses (fallback `v2`) |
| Live Voice Mode — Speech-to-Text | **`saaras:v4`** | `mode="codemix"`, auto-detect across 22 Indic languages + English, 16 kHz mono WAV (fallback `saaras:v3` → `saarika:v2.5`) |
| Live Voice Mode — Spoken Reply | **`bulbul:v4-flash`** | Ultra-fast natural replies with 17 selectable voice personas (`VOICE_PRESETS`) |
| Translation Helper (available for Tutor / Chat) | **`mayura:v1`** & **`sarvam-translate:v1`** | Implemented in `translate_text()` inside `sarvam_client.py` (not currently called by Spaces UI routes, which use `sarvam-105b` contextual translation) |

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for exact endpoint paths, parameters, and fallback chains.

---

## Project Structure

```text
brand/                         # Official Bodhi SVG logo kit (full, short, mono light/dark)
backend/
  main.py                      # FastAPI entrypoint (mounts auth + feature routers)
  core/
    config.py                  # Env loader, paths, languages, voice persona presets
    storage.py                 # Local JSON/file persistence under data/ (swap for Postgres later)
    sarvam_client.py           # Unified async Sarvam AI client (Doc AI, 105B, STT, TTS, Translate)
  auth/
    router.py                  # Reserved Auth slot (currently guest mode)
  features/
    spaces/                    # [LIVE] Bodhi Spaces (multi-source PDF studio, voice, exports)
      router.py
      service.py
      exporters.py
    interactive/               # [COLLABORATOR SLOT] Bodhi Tutor (Tech, Home Science, Exam + Animations)
      router.py
    chat/                      # [UPCOMING] General multilingual LLM mode
      router.py
frontend/
  index.html                   # Landing page (Spaces / Tutor), Space Studio, Live Voice overlay
  style.css                    # Warm obsidian + saffron-amber theme (Poppins, Hind, Tiro Devanagari Hindi)
  app.js                       # Client state, MathJax/Markdown pipeline, audio visualizer, VAD
ARCHITECTURE.md                # Technical module handoff notes
ROADMAP.md                     # Saved Tutor plan, safety gates & innovation backlog
CONTRIBUTING.md                # 2-person Git branching & PR workflow
```

---

## Quick Start

### 1. Clone & install
```bash
git clone https://github.com/d3l3te-cloud/Bodhi.git
cd Bodhi
pip install -r requirements.txt
```

### 2. Configure environment
Copy `.env.example` to `.env` and add your Sarvam API key:
```bash
cp .env.example .env
```
```env
SARVAM_API_KEY=your_sarvam_api_key_here
SARVAM_BASE_URL=https://api.sarvam.ai/v2
SARVAM_MODEL=sarvam-105b
PORT=8000
```

> **Security:** `.env`, `data/`, and `projects/` are gitignored. Never commit API keys or private uploaded PDFs.

### 3. Run the server
```bash
python -m uvicorn backend.main:app --reload --port 8000
```
Open `http://localhost:8000`.

---

## Collaborating (Two Developers)

We use a simple, conflict-free branching model — see **[CONTRIBUTING.md](CONTRIBUTING.md)** for full details:
- `main` — stable production-ready code
- `dev` — shared integration branch
- `feat/spaces` — Spaces, Live Voice, Exports & core platform polish
- `feat/tutor` — Bodhi Tutor (`backend/features/interactive/` + synced animations)

---

## Roadmap

See **[ROADMAP.md](ROADMAP.md)** for the full saved **Bodhi Tutor** vision (`Technology`, `Home Science`, `Examination`), synced animation engine, hands-free cooking/repair voice mode, verifiable certificates, and safety/DPDP checklist.
