# Bodhi (बोधि) — Team Architecture & Handoff Guide

**Don't just ask. Understand it.** — Multilingual AI Learning & Document Intelligence powered by **Sarvam AI**.

This repository is modularized so two developers (or two Antigravity agents on separate PCs) can build features in parallel with minimal merge conflicts.

---

## Verified Directory Structure

```text
brand/                         # Official Bodhi SVG brand kit (full, short, mono light/dark)
backend/
  main.py                      # FastAPI entrypoint (mounts auth, spaces, interactive, chat routers)
  core/
    config.py                  # Env loader, paths, 11 TTS languages, 17 curated Bulbul v4 voice presets
    storage.py                 # Local JSON/file persistence under data/ (swap for Postgres later)
    sarvam_client.py           # Unified async Sarvam AI client (Doc AI, 105B, STT, TTS, Translate)
  auth/
    router.py                  # Reserved Auth slot (/api/auth/status, /api/auth/me — guest mode)
  features/
    spaces/                    # [LIVE] Bodhi Spaces (multi-source PDF studio, voice, exports)
      router.py                # /api/spaces/*
      service.py               # Passage retrieval, chat, summary, audio, flashcards, quiz, infographic, voice-turn, exports
      exporters.py             # HTML+MathJax, PDF (PyMuPDF Story), DOCX (python-docx), CSV (UTF-8-BOM), MD
    interactive/               # [COLLABORATOR SLOT] Bodhi Tutor (/api/interactive/status)
      router.py
    chat/                      # [UPCOMING SLOT] General Multilingual LLM (/api/chat/status)
      router.py
frontend/
  index.html                   # Landing page (#view-home), Spaces (#view-spaces), Tutor (#view-tutor), Live Voice (#voiceOverlay)
  style.css                    # Warm obsidian + saffron-amber theme (Poppins, Hind, Tiro Devanagari Hindi)
  app.js                       # Client state, MathJax 3/Markdown, 3D flashcards, audio visualizer, 16kHz WAV VAD
```

---

## Exact Sarvam AI Feature Mapping (Verified Against Code)

| Bodhi Feature | Sarvam Product / Model | Endpoint / SDK Call | Notes & Fallbacks | Status |
| --- | --- | --- | --- | --- |
| PDF Upload & Parsing | **Sarvam Document AI (Akshar)** | `sarvamai` SDK: `client.doc_ai.parse(output_format="md")` → `get_status()` → `get_download_url()` (ZIP) | `get_results()` secondary fallback; local `PyMuPDF` (`fitz`) / `pypdf` fallback if Doc AI fails | **Active** |
| Space Chat (Context Q&A) | **`sarvam-105b`** | `POST /v2/chat/completions` (`reasoning_effort="low"`) | Retries with `reasoning_effort="none"` if empty; `/v1` fallback on `404` | **Active** |
| `"Translate this."` in Chat | **`sarvam-105b`** | `POST /v2/chat/completions` (`reasoning_effort="none"`) | Natural, idiom-aware, proper-noun-preserving contextual translation of prior answer | **Active** |
| Summaries (Short / Medium / Long) | **`sarvam-105b`** | `POST /v2/chat/completions` (`reasoning_effort="none"`) | Direct generation in target language for natural idioms & accurate names | **Active** |
| Flashcards, Quizzes & Infographics | **`sarvam-105b`** | `POST /v2/chat/completions` (`reasoning_effort="none"`) | Strict JSON output; optional focus prompt steers passage retrieval | **Active** |
| Custom HTML / PDF / DOCX / CSV / MD Exports | **`sarvam-105b`** | `POST /v2/chat/completions` (`reasoning_effort="none"`) | Rendered locally via `exporters.py` (`MathJax 3`, `PyMuPDF`, `python-docx`, `csv`) | **Active** |
| Audio Studio — **Brief** & **Deep Dive** | **`bulbul:v4-pro`** | `POST /text-to-speech` (100s timeout) | Auto-chunks `<=470` chars incl. 12 English emotion/sound tags; stitches WAV. Fallback: `bulbul:v4-flash` → `bulbul:v2` | **Active** |
| Audio Studio — **Conversation** (2-host podcast) | **`bulbul:v4-flash`** | `POST /text-to-speech` | Script by `sarvam-105b`; distinct voices (*Ananya & Kabir*) with `300ms` pauses. Fallback: `bulbul:v2` | **Active** |
| Live Voice Mode — **STT** | **`saaras:v4`** | `POST /speech-to-text` (`mode="codemix"`, `language_code="unknown"`) | Browser encodes **16 kHz mono PCM WAV**; auto-detects 22 Indic languages + English. Fallback: `saaras:v3` → `saarika:v2.5` | **Active** |
| Live Voice Mode — **Reply & TTS** | **`sarvam-105b`** + **`bulbul:v4-flash`** | `/v2/chat/completions` (`reasoning_effort="none"`) + `/text-to-speech` | Single `/api/spaces/{id}/voice-turn` round-trip; 17 selectable voices (`VOICE_PRESETS`). Fallback: `bulbul:v2` | **Active** |
| One-click `Translate` (Chat & Summary) | **`mayura:v1`** | `POST /translate` (`mode="modern-colloquial"`) via `POST /api/spaces/{id}/translate` | Preserves Markdown lines/bullets & URLs; falls back to `sarvam-translate:v1` (`formal`) if needed | **Active** |

---

## How to Add Feature 2 (Bodhi Tutor)

1. Put all new backend logic in `backend/features/interactive/` (keep `backend/core/sarvam_client.py` shared).
2. Register routes inside `backend/features/interactive/router.py` — already mounted in `backend/main.py` at `/api/interactive`.
3. Reuse the module-level async helpers from `backend.core.sarvam_client`:
   - `parse_pdf(filename, pdf_bytes, language)`
   - `chat_105b(messages, temperature, max_tokens, reasoning_effort)`
   - `translate_text(text, target_language_code, source_language_code, style)`
   - `synthesize_script(segments, language_code, preferred_model, pace, speaker_override)`
   - `transcribe_audio(audio_bytes, filename, content_type, language_code, mode)`
4. Plug the Tutor UI into the **`#view-tutor`** container in `frontend/index.html`.

---

## Quick Run
```powershell
pip install -r requirements.txt
python -m uvicorn backend.main:app --reload --port 8000
```
Open `http://localhost:8000`.
