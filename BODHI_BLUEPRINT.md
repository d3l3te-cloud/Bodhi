# Bodhi (बोधि) — Complete Web App Blueprint

> **Tagline:** *"Learn by doing, not just searching."*
> **Repo / Path:** `d:\projects\bodhi\Bodhi`
> **Active Branch:** `feat/sculptural-home-dashboard`
> **GitHub:** `https://github.com/d3l3te-cloud/Bodhi`

---

## 1. Architecture Overview

Bodhi is a multi-pillar AI learning studio built with a lightweight **FastAPI** backend and a **vanilla HTML/CSS/JS** frontend, backed by **Supabase** (PostgreSQL + RLS + Google OAuth) and **Sarvam AI** (low-latency generation, voice/tutor streaming).

```text
Browser (Vanilla HTML/CSS/JS + Marked + MathJax 3)
   │
   ├── Auth: Supabase Google OAuth (mandatory sign-in)
   ├── API Requests: FastAPI (Python / Uvicorn on :8000)
   │      ├── Kaushal (cached skill stack outlines, lazy modules, quizzes, cert)
   │      ├── Griha (universal task safety check, flowchart, step illustrations)
   │      ├── Parikshan (document analysis, study tools, notes, flashcards, audio, exam hub)
   │      ├── Tutor (visual whiteboard + voice tutor streaming)
   │      └── Doubt (contextual quick-doubt assistant)
   │
   ├── AI Engine: Sarvam AI (non-reasoning, capped max_tokens for low latency)
   └── Persistence: Supabase PostgreSQL (6 RLS-enabled tables)
```

---

## 2. UI / UX Design System (Sculptural 5-Hue Neubrutalist)

- **Theme Toggle:** `html[data-theme="light"]` (default) and `html[data-theme="dark"]`, persisted in `localStorage` under `bodhi_theme_v2`.
- **Typography (Google Fonts):**
  - Display & Greetings: `Bricolage Grotesque`, `Fraunces` (serif)
  - Body & UI: `Plus Jakarta Sans`
  - Monospace & Badges: `JetBrains Mono`
  - Devanagari: `Noto Sans Devanagari`
- **5-Hue Palette:**
  | Pillar | Vivid Fill | Light Card Tint | Light Accent Text | Dark Accent Text | Dark Sub-page Wash |
  | :--- | :--- | :--- | :--- | :--- | :--- |
  | **Brand / Home** | `#FFC800` | `#FFF0B3` | `#9A5000` | `#FFD43B` | — |
  | **Kaushal** (Tech) | `#7094FF` | `#DCE6FF` | `#2447E0` | `#8AA8FF` | `#0F1220` |
  | **Griha** (Living) | `#2CE59B` | `#CCFBE6` | `#036B4B` | `#47F0A8` | `#0C1514` |
  | **Parikshan** (Document Analysis + Study + Exam Hub) | `#FF6B9D` | `#FFD9E7` | `#BE124E` | `#FF82AD` | `#17101B` |
  | **Tutor** (Voice) | `#B388FF` | `#EAE0FF` | `#6D28D9` | `#C39FFF` | `#141021` |
- **Neutral Tokens:**
  - Light: Canvas `#FAF9F6`, Dots `#D8D4CA`, Surface `#FFFFFF`, Border `#12131A` (2px), Text `#12131A`, Muted `#4B5265`, Shadow `4px 4px 0 #12131A`.
  - Dark: Canvas `#0F111A`, Dots `#252B42`, Surface `#181C2B`, Border `#313854` (2px), Text `#F8FAFC`, Muted `#B4BCD0`, Shadow `4px 4px 0 #07080D`.
- **Global Navigation & Layout:**
  - **Floating Top Island Command Bar** (`.top-islands`):
    - Brand island (`#homeLogoBtn`) with `brand/bodhi-logo-short.svg` and `Bodhi बोधि` wordmark.
    - Centered nav dock (`.nav-dock`) with `Home`, `Kaushal`, `Griha`, `Parikshan`, `Tutor` pills.
    - Utility island with `Doubt?` (`#sidebarDoubtBtn`), User Profile / Sign-in (`#authBtn`), and Theme Toggle (`#themeToggleBtn`).
  - **Full-Width Canvas:** Edge-to-edge dotted canvas (`32px` outer padding, no cramped `max-width` box).
  - **Mobile (`<= 720px`):** `.nav-dock` anchors cleanly to the bottom as a mobile tab bar.

---

## 3. Features & Learning Pillars

### A. Home (`#view-home`) — Live Dashboard
- **Asymmetric Hero Split:** Greeting (`Welcome back, [User]`) with wavy underline + live count pills (`#homeCountKaushal` stacks, `#homeCountGriha` guides, `#homeCountParikshan` spaces — all starting at `0` and populated dynamically from real API responses).
- **Perforated Boarding-Pass Continue Ticket (`#resumeStrip`):** Shows the most recent active skill stack/space with an SVG progress ring (`#resumeRingArc` / `#resumeRingPct`), progress bar, and tactile `Resume` / `Start →` button.
- **Tilted Marquee Ribbon:** Continuous scrolling ticker of all pillars (`KAUSHAL · कौशल`, `GRIHA · गृह`, `PARIKSHAN · परीक्षण`, `TUTOR · गुरु`).
- **12-Column Sculptural Bento Grid:**
  - Row 1: **Kaushal** (`span 7`, file-folder card with tab, code stamp, spinning star) + **Griha** (`span 5`, arched doorway card with tape badge).
  - Row 2: **Tutor** (`span 5`, stadium capsule card with animated equalizer bars) + **Parikshan** (`span 7`, spiral-binder stacked card deck with starburst pill).

### B. Kaushal (`कौशल`) — Tech & Skill Stacks
- **Check-Cache-First Flow:** Normalizes requested skill name to a lowercase slug and checks Supabase before calling Sarvam AI. If User 1 generates a skill, User 2 loads it instantly without burning API tokens.
- **Lazy Module Generation:**
  1. Initial call generates only a lightweight outline (module titles + short summaries) for instant response.
  2. Opening a module generates its full lesson and quiz on demand, then stores it in Supabase for future learners.
- **Per-User Progress & Certification:** Tracks completed modules per user and awards completion status after finishing all modules and final test.
- **UI:** Scannable course cards with difficulty badge, module count, estimated time, 1-line description, progress bar, and `Start →` / `Continue →`.

### C. Griha (`गृह`) — Universal Home & Everyday Living
- **Open-Ended Tasks:** Supports cooking, organizing, repairs, and everyday skills (not restricted to recipes/electrical).
- **Deterministic Safety Gate:** Evaluates every requested task for risk. Risky tasks display a clear warning advising the user to consult a professional.
- **Stepwise Guide & Visuals:** Generates a structured stepwise flowchart, step illustrations, and a **sticky left-hand vertical checklist** on desktop so users can check off steps as they go.
- **Clean Metadata:** Displays real-world category tags (`Kitchen`, `Appliances`, `Home & Desk`, `Safety`, `Everyday Skill`) — backend caching states are hidden from users.

### D. Parikshan (`परीक्षण`) — Document Analysis, Study & Exam Hub
- **Document Spaces:** Upload textbooks, notes, or PDFs into named study spaces (`#spacesHub` + active space workspace with `#spaceCrumb` rename/back bar).
- **Study Outputs:** Summaries, revision notes, flashcards, audio recaps, and timed mock tests.
- **Empty State:** 3-step visual onboarding strip (`Upload` → `Generate` → `Practice`) plus quick-start templates (`Semester Exam Revision`, `Chapter Summary & Quiz`).

### E. Tutor (`गुरु`) — Visual Voice Teacher
- **Interactive Whiteboard:** Dot-grid paper canvas built to render synced diagrams, math (`MathJax 3`), and code.
- **Starter Topic Chips:** `Binary Search`, `Linked List`, `Gravity`, `Derivatives`, `Sound Waves`.
- **Voice & Text Dock:** Anchored bottom dock with mic button, speaking waveform indicator, language/voice selectors, and text input. Marked with a subtle `Beta` badge inside the Tutor header.

### F. Ask a Doubt (`#sidebarDoubtBtn`)
- Global contextual doubt drawer/assistant accessible from any pillar via the top utility island.

---

## 4. Storage, Auth & Security

- **Database:** Supabase PostgreSQL (`https://gckynqllhoqgbhpgmxop.supabase.co`, project ref `gckynqllhoqgbhpgmxop`).
- **Tables:** 6 RLS-enabled tables storing:
  - Authenticated user profiles (via Google OAuth)
  - Shared/cached **Kaushal** skill stack outlines and lazily generated module contents
  - Per-user **Kaushal** module completion progress & certificates
  - Shared/cached **Griha** guides, safety evaluations, and step flows
  - Per-user **Parikshan** document-analysis and study spaces with uploaded source artifacts
- **Authentication:** Google OAuth via Supabase (mandatory sign-in gate).
- **Browser Storage:** `localStorage` stores UI theme preference (`bodhi_theme_v2`).
- **Environment Variables (`.env`):**
  - `SARVAM_API_KEY` (configured)
  - Supabase URL & keys (configured)
  - Admin configuration (configured)

---

## 5. Plugins, Libraries & Integrations

| Tool / Library | Purpose |
| :--- | :--- |
| **Sarvam AI** (`sarvam-mcp` / API) | Low-latency LLM generation for outlines, modules, guides, quizzes, and tutor responses |
| **Supabase** (`supabase_mcp` / REST & Auth) | PostgreSQL storage, Row-Level Security, and Google OAuth |
| **FastAPI + Uvicorn** | Python backend serving API routes and static frontend assets |
| **Marked.js (`12.0.2` CDN)** | Fast client-side Markdown rendering |
| **MathJax 3 (`tex-chtml.js` CDN)** | Fast LaTeX/math rendering inside notes and Tutor whiteboard |
| **Google Fonts** | `Bricolage Grotesque`, `Fraunces`, `Plus Jakarta Sans`, `JetBrains Mono`, `Noto Sans Devanagari` |
| **21st.dev** | UI/design reference & component inspiration MCP |
| **GitHub (`gh`)** | Version control & branch management (`d3l3te-cloud/Bodhi`) |

---

## 6. Key File Map

```text
Bodhi/
├── backend/
│   └── main.py              # FastAPI server, API endpoints, Sarvam & Supabase integration
├── frontend/
│   ├── index.html           # Shell, floating top islands, Home/Kaushal/Griha/Parikshan/Tutor views
│   ├── style.css            # 5-hue neubrutalist tokens, light/dark themes, sculptural bento grid
│   ├── app.js               # Core navigation, auth, theme toggle, Parikshan spaces & counts
│   ├── modules.js           # Kaushal & Griha flows, lazy module loading, live resume strip
│   ├── tutor.js             # Visual whiteboard & voice tutor dock logic
│   ├── doubt.js             # Global Ask a Doubt panel logic
│   └── atmosphere.js        # Background/theme ambient sync
├── brand/
│   ├── bodhi-logo-short.svg # Primary header/favicon logo
│   └── bodhi-om-logo.png    # Full Bodhi Om emblem
├── .env                     # API & Supabase secrets (do not commit)
└── BODHI_BLUEPRINT.md       # This blueprint
```

---

## 7. Running Locally

```powershell
cd d:\projects\bodhi\Bodhi
python -m uvicorn backend.main:app --reload --port 8000
```

Open **`http://localhost:8000`** in your browser (`Ctrl+Shift+R` after CSS updates).
