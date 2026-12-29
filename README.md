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
  <img src="https://img.shields.io/badge/Supabase-Auth%20%2B%20Sync-3ecf8e?style=flat-square&logo=supabase&logoColor=white" alt="Supabase" />
</p>

---

## Overview

**Bodhi (बोधि)** turns PDFs, topics, and everyday questions into calm, interactive, multilingual learning experiences across **English and Indian languages** (Hindi, Bengali, Tamil, Telugu, Marathi, Gujarati, Kannada, Malayalam, Punjabi, Odia, and more).

Bodhi is organized around **four integrated pillars** on the landing page:

- **Kaushal (कौशल)** — Structured tech & skills courses with progressive 5-module roadmaps, lazy-loaded lessons, worked examples, `70%+` unlock quizzes (with saved-answer review & reattempt), final assessment, and verifiable basics certificates.
- **Griha (गृह)** — Everyday living guides (home skills, organization, gardening, recipes, safe low-risk fixes) with interactive flowcharts, step checklists, timers, and pre-flight safety hazard refusals.
- **Parikshan (परीक्षण)** — The document analysis, study, and exam hub. Upload PDFs or study documents, analyze them with grounded Chat, create summaries and revision materials, use Audio Studio and flashcards, and prepare with Exam Mode, timed quizzes, and MathJax 3 vector PDF / HTML / DOCX / CSV / MD exports.
- **Tutor (गुरु · Beta)** — Voice-first live teacher with 60fps speech-synced visual animations, dual verification, locked fullscreen focus mode, timed quizzes, and on-demand MathJax PDF notes.

---

## Key Features (Verified Against Code)

### Design & Brand
- **Toy UI / Papermorphism Interface** — Warm tactile paper aesthetic (`Fraunces` serif headings, `Plus Jakarta Sans` UI, `Noto Sans Devanagari`), persistent sidebar navigation, Dark/Light mode toggle, and a living mood canvas (`frontend/atmosphere.js`).
- **Transparent Bodhi Brand Kit** (`brand/`) — Cut-paper folded Bodhi leaf + 4-point enlightenment spark SVGs (`bodhi-logo-short.svg`, `bodhi-logo-transparent.svg`, `bodhi-logo-full.svg`, `bodhi-logo-full-light.svg`) with zero background box so they adapt cleanly to any surface.

### Parikshan (Document Analysis + Study + Exam Hub)
- **Multi-Source Study Workspaces** — Upload private PDF, DOCX, or TXT sources (10 MB and 100 pages maximum), then create grounded Parikshan study content from selected material.
- **Mobile Add-Source Onboarding** — Opening an empty Space on mobile/tablet (`<= 960px`) spotlights the `◧` Sources button with a floating tooltip (`Open Sources` / `Got it`, persisted in `localStorage`).
- **Exam Mode** (`backend/features/spaces/exam_mode.py`, `frontend/exam_mode.js`) — Requires selected uploaded study material:
  - Modes: **Explain**, **Formulas**, **Revision**, **Quiz** (with cross-device saved attempt sync), and **Sample Paper**.
  - Custom **Full Marks** (`5–500`), **Time / Duration**, selectable **Question Types** (`MCQ`, `Short`, `Long`, `Numericals`, `Derivations`, `Case Study`, `True/False`, `Fill Blanks`, `Coding`), plus natural-language prompt overrides.
  - Second-pass **marks audit** (counts `OR` internal-choice pairs once and strips draft thinking notes).
- **Real MathJax 3 Vector PDF Exports** (`backend/features/spaces/exporters.py`) — Renders standalone HTML with MathJax 3 via headless **Google Chrome** / **Microsoft Edge** (PyMuPDF Story fallback) using written-style `@media print` CSS (no gray scrollbars).
- **PDF Parsing** — Async **Sarvam Document AI (Akshar)** pipeline (`output_format="md"`) with `PyMuPDF` fallback, bounded PDF/DOCX inspection, TXT support, and a sandboxed file preview.
- **Live Voice Mode** — Fullscreen obsidian voice stage with a 60fps fluid orb, **16 kHz mono WAV** capture, **fast adaptive VAD** (`140ms` echo cooldown, `3`-frame trigger, `900ms` silence hang time), live subtitles, 17 voice personas, and auto language switching.
- **Audio Studio** — Brief, Deep Dive, and Conversation podcast modes with waveform visualizer, scrub bar, speed control, collapsible transcript, and per-Space episode library.
- **Context-Grounded Chat, Summaries, Flashcards, Infographics, Quizzes & File Studio** — Markdown + MathJax 3, one-click **`Translate`**, in-chat quiz mode, and standalone HTML/PDF/DOCX/CSV/MD downloads.

### Kaushal (Technology & Skills)
- **Fast Outline + Lazy-Loaded Modules** (`backend/features/kaushal/service.py`) — Generates a 5-module roadmap first, then generates & caches each full module lesson, example, practice task, and 3-question quiz on demand.
- **Resilient JSON Parsing** (`backend/core/sarvam_client.py`) — Outer-only Markdown fence stripping so inner ```` ```python ```` / ```` ```rust ```` code blocks never break `json.loads()`.
- **Sequential `70%+` Unlock + Full Quiz Review & Reattempt** (`frontend/modules.js`) — Instant rail refresh & **`Next: Module N →`** button on pass; previously submitted module quizzes and final tests open in **Review Mode** (green/red badges, explanations, score pill, and **`↻ Reattempt`** button), synced cross-device via `kaushal_progress.quiz_scores`.
- **Responsive Mobile/Tablet Layout** — Horizontal swipeable module rail on `<= 820px`, full-width stacked controls (`16px` inputs), wrapping quiz options, and horizontally scrollable code blocks.

### Instant Doubt Solver & `Ask Bodhi` Selection Pill
- **Floating Draggable FAB & Window** (`frontend/doubt.js`) — Drag the `? Doubt` button (persisted in `localStorage`) or the **Quick Doubt Solver** window header anywhere outside Parikshan.
- **Hidden FAB in Parikshan + `Ask Bodhi` on Selection** — Inside Parikshan, the `? Doubt` FAB is hidden; selecting any phrase shows a floating **`Ask Bodhi`** chip that opens the drawer with **only the selected text** in the user bubble and the surrounding message sent silently as background context.
- **Conversational Memory, Multilingual Auto-Switch & Site Guide** (`backend/features/chat/router.py`) — Keeps 12 turns of history until closed, defaults to `Auto` language (correctly handling follow-ups like `"in bangla"` or `"hindi me"`), and includes `BODHI_SITE_GUIDE` for site navigation help.

### Authentication, Per-User Isolation & Sync
- **Supabase Google OAuth + Mandatory Gate** — Same-origin API requests use `Authorization: Bearer <jwt>`; protected media and downloads use authenticated fetches and blob URLs rather than URL tokens. Guest mode is development-only.
- **Dual Storage** (`backend/core/supabase_sync.py`, `backend/core/storage.py`) — Syncs Spaces, chats, source texts, files/audio (private bucket `bodhi-files`), Kaushal progress, and Tutor sessions to Supabase when configured, with automatic local JSON fallback.

---

## Sarvam AI Stack (Verified Against Code)

| Bodhi Feature | Sarvam Model / Product | Role |
| --- | --- | --- |
| PDF Upload & Parsing | **Sarvam Document AI (Akshar)** | Async `doc_ai.parse(output_format="md")` → poll → ZIP Markdown (`PyMuPDF` fallback) |
| Chat, Exam Mode, Kaushal, Griha, Tutor, Doubt Solver, Exports | **`sarvam-105b`** | Grounded Q&A, structured JSON, exam papers, HTML/DOCX/PDF/CSV/MD authoring, animations |
| Audio Studio — Brief & Deep Dive | **`bulbul:v4-pro`** | Expressive narration (`<=470` char chunks, WAV stitching; fallback `v4-flash` → `v2`) |
| Audio Studio — Conversation Podcast | **`bulbul:v4-flash`** | Fast two-host dialogue (*Ananya & Kabir*) with stitched WAV |
| Live Voice, Tutor & Voice Doubts — STT | **`saaras:v4`** | `mode="codemix"`, auto-detect across 22 Indic languages + English, 16 kHz mono WAV |
| Live Voice, Tutor & Listen — TTS | **`bulbul:v4-flash`** | Fast natural speech across 17 selectable voice personas |
| One-click `Translate` (Chat & Summary) | **`mayura:v1`** | `mode="modern-colloquial"` preserving Markdown structure & URLs (fallback `sarvam-translate:v1`) |

---

## Project Structure

```text
brand/                                  # Transparent Bodhi SVG logo kit (short, transparent, full dark/light)
backend/
  main.py                               # FastAPI entrypoint (mounts auth + all feature routers)
  core/
    config.py                           # Env loader, paths, languages, voice persona presets
    sarvam_client.py                    # Unified Sarvam AI client (safe JSON extraction, TTS/STT/Doc AI)
    storage.py                          # Per-user local JSON/file storage & remote restore helper
    supabase_client.py                  # Supabase REST/Storage/JWT helpers
    supabase_sync.py                    # Cloud sync for Spaces, source texts, files & Tutor sessions
  auth/router.py                        # Supabase Google OAuth status & profile sync
  security/                             # Input/upload validation, limits, error sanitizers & tests
  sql/
    002_bodhi_spaces_tutor_schema.sql   # RLS schema for spaces, source texts, files & tutor sessions
    003_grant_service_role.sql          # Explicit service_role GRANTs (fixes 403 / 42501)
  features/
    kaushal/                            # Kaushal courses, lazy modules, 70% quizzes & certificates
    griha/                              # Griha everyday guides, flowcharts & safety checks
    spaces/                             # Parikshan Spaces, Exam Mode, audio studio & exporters
    interactive/                        # Bodhi Tutor (Beta) 60fps synced animations & notes
    chat/                               # Conversational multilingual Doubt Solver & Site Guide
frontend/
  index.html                            # Single-page shell (4 pillars, modals, Doubt drawer, Ask Bodhi pill)
  style.css                             # Dark/Light theme, mobile 2-row navbar, responsive styles
  app.js                                # Parikshan Spaces, caching/skeletons, Live Voice VAD, onboarding
  modules.js                            # Auth fetch interceptor, Kaushal UI/review/reattempt, Griha UI
  exam_mode.js                          # Exam Mode UI, custom marks/time/question types, quiz sync
  doubt.js                              # Floating draggable Doubt FAB/window, Ask Bodhi selection pill
  atmosphere.js                         # Living mood canvas / ambient background effects
  tutor.js                              # Tutor Beta canvas engine, fast VAD, fullscreen & notes
  tutor_widgets.js                      # Interactive Tutor visual widgets
  safe.js                               # DOMPurify / HTML sanitization helpers
  mathjax-config.js                     # MathJax 3 configuration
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
Copy `.env.example` to `.env` and fill in your keys:
```bash
cp .env.example .env
```
```env
SARVAM_API_KEY=your_sarvam_api_key_here
SARVAM_BASE_URL=https://api.sarvam.ai/v2
SARVAM_MODEL=sarvam-105b
PORT=8000
APP_ENV=development

# Optional: Supabase Google OAuth & cross-device sync
SUPABASE_URL=your_supabase_project_url
SUPABASE_ANON_KEY=your_supabase_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
```

> **Security:** `.env`, `data/`, and `projects/` are gitignored. Never commit API keys, service role keys, or private uploaded PDFs.

### Security behavior and deployment
- Set `APP_ENV=production` in production and configure Supabase Auth; requests fail closed when production authentication is unavailable.
- Parikshan generation requires selected study material. Uploads accept PDF, DOCX, and UTF-8 TXT up to 10 MB and 100 pages; PDF parsing is time-bounded. Do not upload identity documents or marksheets.
- Browser-rendered Markdown is sanitized with DOMPurify. File previews use sandboxed iframes; security headers restrict framing to the same origin.
- In-memory request quotas protect a single server process and reset on restart. Use a shared limiter such as Redis before deploying multiple workers or replicas.
- Configure HTTPS at the reverse proxy. Keep Supabase service-role credentials server-side and enforce RLS on private storage and database tables.

### 3. Supabase setup (optional, for Google Sign-In & cloud sync)
1. Run [backend/sql/002_bodhi_spaces_tutor_schema.sql](backend/sql/002_bodhi_spaces_tutor_schema.sql) in the Supabase SQL Editor (creates `spaces`, `space_source_texts`, `space_files`, `tutor_sessions` with RLS).
2. Run [backend/sql/003_grant_service_role.sql](backend/sql/003_grant_service_role.sql) to ensure `service_role` has full table privileges.
3. Create a **private** Storage bucket named `bodhi-files` for synced PDFs/audio/exports.
4. Under **Authentication → URL Configuration → Redirect URLs**, add `http://localhost:8000/**` (and `https://*.trycloudflare.com/**` if testing via Cloudflare tunnel).

### 4. Run the server
```bash
python -m uvicorn backend.main:app --reload --port 8000
```
Open `http://localhost:8000`.

---

## Collaborating (Branch Control)

See **[CONTRIBUTING.md](CONTRIBUTING.md)** for full details:
- `main` — stable merged release with all features working together
- `dev` — shared integration branch
- `feat/*` — short-lived feature branches (e.g., `feat/transparent-logo-docs`, `feat/ui-toy-papermorphism`, `feat/exam-kaushal-ux`, `feat/spaces`, `feat/tutor`, `feat/struct`)
