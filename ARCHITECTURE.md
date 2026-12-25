# Bodhi (बोधि) — Team Architecture & Handoff Guide

**Don't just ask. Understand it.** — Multilingual AI Learning & Document Intelligence powered by **Sarvam AI**.

This repository is modularized so two developers (or two Antigravity agents on separate PCs) can build features in parallel with zero merge conflicts.

## Directory Structure

```text
brand/                         # Official Bodhi SVG brand kit (full, short, mono light/dark)
backend/
  main.py                      # FastAPI entrypoint (mounts core, auth slot, & feature routers)
  core/
    config.py                  # Env vars, language catalog, Bulbul v4 Pro/Flash voice registry
    storage.py                 # Local file/JSON persistence under data/ (swap for Postgres later)
    sarvam_client.py           # Unified async client: Vision, 105B, Mayura, Translate, Bulbul v4 Pro/Flash
  auth/                        # Reserved Auth Slot (JWT/OAuth ready)
    router.py                  # /api/auth/status, /api/auth/me (currently guest mode)
  features/
    spaces/                    # [FEATURE 1 — LIVE] Bodhi Spaces (NotebookLM-style multi-source studio)
      router.py                # /api/spaces/*
      service.py               # Multi-PDF Doc AI -> 105B -> Translate/Mayura -> Bulbul v4 Pro/Flash
    interactive/               # [FEATURE 2 — FRIEND'S MODULE] Visual Interactive Teacher
      router.py                # /api/interactive/* (plug your routes & engine here!)
    chat/                      # [FEATURE 3 — NEXT] General Multilingual LLM Mode
      router.py                # /api/chat/*
frontend/
  index.html                   # App shell with mode switcher + Auth slot
  style.css                    # Bodhi design tokens (Indian-origin fonts: Poppins, Hind, Tiro Devanagari Hindi)
  app.js                       # Client logic for Feature 1 + clean module hooks
```

## How to Add Feature 2 (Interactive Teacher)
1. Put all new backend logic in `backend/features/interactive/` (keep `backend/core/sarvam_client.py` shared!).
2. Register routes inside `backend/features/interactive/router.py` — it is **already mounted** in `backend/main.py` at `/api/interactive`.
3. Reuse `core.sarvam_client.sarvam` for `chat_105b`, `synthesize_tts_pro`, `synthesize_tts_flash`, `translate_text`, and `parse_pdf`.
4. Plug the UI panel into the `#view-interactive` container in `frontend/index.html`.

## Sarvam Models Wired in `core/sarvam_client.py`
| Capability | Model | Notes |
| --- | --- | --- |
| PDF Extraction | **Sarvam Vision** (`/doc-ai/v1/job/parse`) | With automatic local `pypdf` fallback if Doc AI is unavailable |
| Chat / Summary / Scripts / Infographic / Quiz | **`sarvam-105b`** (`/v2/chat/completions`) | `reasoning_effort="low"` with safe fallback |
| Colloquial / Code-mixed Translation | **`mayura:v1`** (`/translate`) | <=1000 chars per chunk, 11 languages |
| Long-form / Formal Translation | **`sarvam-translate:v1`** (`/translate`) | <=2000 chars per chunk, 22 Indian languages |
| Summary Audio (Brief / Extensive) | **`bulbul:v4-pro`** (`/text-to-speech`) | Auto-chunks <=500 chars incl. 12 tags, 90s timeout, WAV stitch |
| Conversation / Podcast Audio | **`bulbul:v4-flash`** (`/text-to-speech`) | Fast multi-speaker dialogue stitching |

## Quick Run
```powershell
pip install -r requirements.txt
uvicorn backend.main:app --reload --port 8000
```
Open `http://localhost:8000`.
