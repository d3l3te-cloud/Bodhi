# Bodhi (बोधि) — Product Roadmap & Saved Innovations

This document preserves our agreed **Bodhi Tutor** build plan, architectural decisions, safety principles, and innovation backlog.

---

## 1. Platform Direction

- **Backend**: Keep **FastAPI (Python)** as the core AI/PDF/voice orchestration layer (superior for OCR, audio stitching, document export, and multi-step pipelines). Plug **Supabase (Postgres + Auth + Storage + pgvector)** directly into Python later when enabling real accounts.
- **Multilingual & Voice First**: Every mode inherits **Bodhi + Sarvam AI** (English + 22 Indian languages for STT, natural contextual translation, Live Voice Mode, and expressive audio).
- **Zero-duplication reuse**: Share `backend/core/sarvam_client.py` and `backend/auth/` across all modes.

---

## 2. Bodhi Tutor — Three Tracks (`backend/features/interactive/`)

```text
backend/features/interactive/
  animations/     # Voice-synced visual explanation engine (SVG/Canvas primitives + segment sync)
  tech/           # Technology track: modules, 70% quiz lock, final test, certificate IDs
  home/           # Home Science track: curated recipes/repairs, hard safety gate, step timers
  exam/           # Examination track: extends Spaces with blueprint papers, marking & weak topics
```

### Track A — Examination *(Recommended first — extends existing Spaces)*
- **Per-page PDF indexing**: Upgrade storage from merged `content.txt` to `pages.json` (`[{"page": 1, "text": "..."}]`) so every citation, note, and question traces to a **real page number**.
- **Exam Blueprint Generator**: Editable 70-mark default pattern (Part A `10×1`, Part B `6×5`, Part C `3×10`). **Code, not AI, validates that marks add up.**
- **Hidden Answer Key**: Stays hidden until submission.
- **Attempt & AI-Suggested Marking**: Clearly labeled as *suggested marks*, never official results.
- **Weak Topics Report**: Feeds back into targeted notes, flashcards, and practice papers.
- **PYQ Pattern Analyzer**: Upload 2–3 previous-year papers to detect high-weightage chapters & recurring question patterns before generating mock papers.

### Track B — Home Science *(Safety-first practical guide)*
- **Deterministic Pre-Flight Safety Gate (in code, NOT LLM-only)**:
  - Checkboxes / keyword blocklist for *sparks, burning smell, water damage, shock, wiring, switchboards, opening microwave/TV/AC/fridge/geyser/inverter*.
  - If tripped, API immediately returns the **Stop / call a professional** screen **without ever calling the LLM**.
- **Curated Reviewed Guides first**: Start with ~10 reviewed recipes + ~5 safe tasks (unplugged/mains-off). Unreviewed AI drafts clearly labeled; **never** for electrical repairs.
- **Recipes**: Ask for servings, available ingredients, and allergies; show cooking/handling warnings before step 1.
- **Hands-Free Voice Mode *(killer feature)***: Voice-controlled *"Next step"*, *"Repeat"*, *"Set a 5-minute timer"* in Hindi/Bengali/English when hands are wet or busy.

### Track C — Technology *(Structured skill mastery)*
- **First complete stack**: e.g., HTML, CSS & JavaScript (5–8 modules: objective, short lesson, example, practice task, quiz).
- **Strict 70% mastery unlock**: Unlimited retries with fresh questions; skipping and failing are blocked server-side.
- **In-Browser Code Sandbox**: Live HTML/CSS/JS preview right beside each module lesson.
- **Verifiable Certificate (`/verify/<cert_id>`)**: Shows learner name, stack, date, and verifiable ID — clearly stating it is **not an accredited qualification**. Downloadable as PDF/HTML via `exporters.py`.

---

## 3. Synced Animated Visual Teacher Engine

Core architecture from the original Interactive AI vision:
- **AI decides WHAT to show; the renderer decides HOW to show it** (strict Pydantic-validated `visual_events` JSON — never arbitrary generated JS/HTML).
- **Bite-sized 2–4 min lessons**: Short spoken segments ending with a quick check-in (*"Did that make sense? Continue / Explain simpler / Ask a question"*) which naturally buys time to prepare the next segment.
- **Audio-synced progress**: Visual events carry normalized `at` (`0.0–1.0`) triggers tied directly to real audio playback `currentTime / duration`.
- **Generic Visual Primitives**:
  - Motion Engine (gravity, waves, projectile, oscillations)
  - Math Engine (curves, moving tangent, derivatives, formulas)
  - Structure Engine (linked lists, trees, networks)
  - Particle Engine (chemical reactions, states of matter)
  - Illustration Engine (labeled timelines, step-by-step concepts)

---

## 4. Cross-Cutting Innovations & Upgrades

- **Weak-Topic Spaced Loop**: Failed quiz or module questions automatically feed into Space Flashcards + focused 2-minute Live Voice drills.
- **Ultra-Low-Latency Streaming Voice**: Upgrade `/voice-turn` from single REST round-trip to **WebSocket streaming** (sentence-by-sentence LLM stream → TTS stream) for sub-1s first-word playback.
- **Batch STT for Long Lectures (>30s)**: Wire Sarvam's `/speech-to-text/job/v1` with `with_diarization: true` for uploaded lecture recordings.
- **Offline / Low-Bandwidth Printable Packs**: Reuse the `Files` exporter (`HTML + MathJax`, `PDF`, `DOCX`, `CSV`, `MD`) for offline exam papers and study packs.
- **Unified Progress Dashboard**: Single `progress` record (`user_id, section, item_id, status, score, updated_at`) spanning Spaces + all 3 Tutor tracks.

---

## 5. Security, Privacy & Reliability Checklist

- Keep all API keys strictly server-side in `.env` (never in browser code or git).
- Treat uploaded PDF text strictly as untrusted study material (prompt-injection guard).
- Keep user uploads private and deletable (enforce owner scoping once Auth is live).
- Check **India's DPDP Act** rules for under-18 learners (minimal data collection, no ads/public profiles).
- Always label practice papers as *practice* and AI marks as *suggestions*.
- Never invent citations, page numbers, or video links.
- Add automated tests for: quiz unlocking, repair safety refusals, exact paper mark totals, and private file isolation.
