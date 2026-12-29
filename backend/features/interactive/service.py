"""Bodhi Tutor service — Verified Slide-Deck Teacher with MathJax, clean voiceover & PDF/HTML exports."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import html as html_lib
import json
import logging
import re
import time
import uuid
from pathlib import Path
from typing import Any, Optional

from backend.core.config import DATA_DIR, LANGUAGES
from backend.core.sarvam_client import (
    chat_105b,
    clean_for_speech,
    extract_json_object,
    synthesize_script,
    transcribe_audio,
)
from backend.features.interactive.schemas import SlideImage, TutorSlide
from backend.features.interactive.skills import (
    RESEARCH_SUMMARY_SYSTEM,
    SLIDE_TEACHER_SYSTEM,
    build_research_prompt,
    build_slides_prompt,
)
from backend.features.interactive.sources import fetch_verified_image, fetch_verified_sources
from backend.features.spaces.exporters import (
    build_html_document,
    build_pdf_document,
    markdown_to_html_with_math,
    render_html_to_pdf_bytes,
)

logger = logging.getLogger("bodhi.tutor.service")

TUTOR_DIR = DATA_DIR / "tutor_sessions"
TUTOR_DIR.mkdir(parents=True, exist_ok=True)


def _safe_id(session_id: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9_-]", "", session_id or "")
    if not clean:
        raise ValueError("Invalid session_id.")
    return clean[:64]


def _session_path(session_id: str) -> Path:
    return TUTOR_DIR / f"{_safe_id(session_id)}.json"


def _session_files_dir(session_id: str) -> Path:
    d = TUTOR_DIR / f"{_safe_id(session_id)}_files"
    d.mkdir(parents=True, exist_ok=True)
    return d


def session_exists(session_id: str) -> bool:
    try:
        return _session_path(session_id).exists()
    except ValueError:
        return False


# In-memory live progress status per session for crisp frontend loading feedback
_PROGRESS: dict[str, dict[str, Any]] = {}


def set_progress(session_id: str, step: str, label: str, pct: int) -> None:
    try:
        sid = _safe_id(session_id)
        _PROGRESS[sid] = {"step": step, "label": label, "pct": pct, "ts": time.time()}
    except ValueError:
        pass


def get_progress(session_id: str) -> dict[str, Any]:
    try:
        sid = _safe_id(session_id)
        return _PROGRESS.get(sid) or {"step": "idle", "label": "", "pct": 0}
    except ValueError:
        return {"step": "idle", "label": "", "pct": 0}


def create_session(session_id: str, owner_id: Optional[str] = None) -> dict[str, Any]:
    sid = _safe_id(session_id)
    now = int(time.time())
    sess: dict[str, Any] = {
        "id": sid,
        "session_id": sid,
        "title": "New Tutor Session",
        "owner_id": owner_id or "guest",
        "created_at": now,
        "updated_at": now,
        "topic": "",
        "subtitle": "",
        "language": "en-IN",
        "taught_topics": [],
        "research_summary": "",
        "slides": [],
        "sources": [],
        "quizzes": [],
        "notes_cache": None,
        "slides_export": None,
    }
    save_session(sess)
    return sess


def load_session(session_id: str) -> dict[str, Any]:
    p = _session_path(session_id)
    if not p.exists():
        raise FileNotFoundError("Tutor session not found.")
    sess = json.loads(p.read_text(encoding="utf-8"))
    # Backfill id/title for any older saved session JSON
    if not sess.get("id") and sess.get("session_id"):
        sess["id"] = sess["session_id"]
    if not sess.get("title"):
        sess["title"] = sess.get("topic") or "New Tutor Session"
    return sess


def save_session(sess: dict[str, Any]) -> None:
    sess["updated_at"] = int(time.time())
    p = _session_path(sess["session_id"])
    p.write_text(json.dumps(sess, ensure_ascii=False, indent=2), encoding="utf-8")


# ---------------------------------------------------------------------------
# Strict Voiceover Sanitizer (zero brackets, zero MathJax, zero repetitions)
# ---------------------------------------------------------------------------
def sanitize_narration(raw: str) -> str:
    """Produce pure, smooth, TTS-ready spoken text with zero brackets, LaTeX, or repeats."""
    if not raw:
        return ""
    s = clean_for_speech(str(raw), keep_v4_tags=False)
    # Remove any leftover parenthetical/bracketed/braced segments completely so TTS never repeats terms
    for _ in range(3):
        s = re.sub(r"\([^()]*\)", " ", s)
        s = re.sub(r"\[[^\[\]]*\]", " ", s)
        s = re.sub(r"\{[^{}]*\}", " ", s)
    # Strip stray math/markdown characters
    s = s.replace("$", " ").replace("\\", " ").replace("*", " ").replace("`", " ").replace("#", " ")
    s = s.replace("(", " ").replace(")", " ").replace("[", " ").replace("]", " ")
    s = re.sub(r"\s+", " ", s).strip()

    # Deduplicate consecutive repeated sentences (case-insensitive)
    parts = re.split(r"(?<=[.!?।])\s+", s)
    deduped: list[str] = []
    seen_last = ""
    for part in parts:
        p = part.strip()
        if not p:
            continue
        norm = re.sub(r"\W+", "", p.lower())
        if norm and norm == seen_last:
            continue
        deduped.append(p)
        seen_last = norm
    return " ".join(deduped).strip()


def _detect_script_lang(text: str) -> str:
    if re.search(r"[\u0980-\u09FF]", text):
        return "bn-IN"
    if re.search(r"[\u0900-\u097F]", text):
        return "hi-IN"
    if re.search(r"[\u0B80-\u0BFF]", text):
        return "ta-IN"
    if re.search(r"[\u0C00-\u0C7F]", text):
        return "te-IN"
    if re.search(r"[\u0A80-\u0AFF]", text):
        return "gu-IN"
    if re.search(r"[\u0C80-\u0CFF]", text):
        return "kn-IN"
    if re.search(r"[\u0D00-\u0D7F]", text):
        return "ml-IN"
    if re.search(r"[\u0A00-\u0A7F]", text):
        return "pa-IN"
    if re.search(r"[\u0B00-\u0B7F]", text):
        return "od-IN"
    return "en-IN"


def _resolve_lang(topic: str, requested: str) -> str:
    if requested and requested != "auto" and requested in LANGUAGES:
        return requested
    low = (topic or "").lower()
    hints = {
        "bn-IN": ("bangla", "bengali", "বাংলা"),
        "hi-IN": ("hindi", "हिन्दी", "हिंदी"),
        "ta-IN": ("tamil", "தமிழ்"),
        "te-IN": ("telugu", "తెలుగు"),
        "mr-IN": ("marathi", "मराठी"),
        "gu-IN": ("gujarati", "ગુજરાતી"),
        "kn-IN": ("kannada", "ಕನ್ನಡ"),
        "ml-IN": ("malayalam", "മലയാളം"),
        "pa-IN": ("punjabi", "ਪੰਜਾਬੀ"),
        "od-IN": ("odia", "oriya", "ଓଡ଼ିଆ"),
    }
    for code, words in hints.items():
        if any(w in low for w in words):
            return code
    return _detect_script_lang(topic)


# ---------------------------------------------------------------------------
# 1. Verified Slide-Deck Generation (Wikipedia + Wikimedia Commons + 105B)
# ---------------------------------------------------------------------------
async def teach_topic(
    session_id: str,
    topic: str,
    language: str = "auto",
    is_followup: bool = False,
) -> dict[str, Any]:
    sess = load_session(session_id)
    eff_lang = _resolve_lang(topic, language)
    lang_label = LANGUAGES.get(eff_lang, LANGUAGES["en-IN"])["name"]

    # Step 1: Gather verified context concurrently across Wikipedia, Wikibooks, OpenAlex & DuckDuckGo
    set_progress(session_id, "researching", f"Researching multiple verified sources on {topic[:36]}…", 18)
    multi = await fetch_verified_sources(topic)
    verified_context = multi.get("combined_context", "")
    verified_title = multi.get("primary_title", topic)
    sources: list[dict[str, str]] = list(multi.get("sources") or [])

    # Step 2: Sarvam-105B Research & Summarize pass (cross-checks & distills verified facts!)
    set_progress(session_id, "summarizing", "Cross-checking & summarizing key concepts…", 42)
    research_summary = ""
    try:
        research_summary = await chat_105b(
            [
                {"role": "system", "content": RESEARCH_SUMMARY_SYSTEM},
                {
                    "role": "user",
                    "content": build_research_prompt(
                        topic=topic,
                        lang_label=lang_label,
                        verified_context=verified_context,
                        verified_title=verified_title,
                    ),
                },
            ],
            temperature=0.2,
            max_tokens=1200,
            reasoning_effort="none",
        )
    except Exception as exc:
        logger.info("Research summary pass fell back to direct reference: %s", exc)

    combined_verified = "\n\n".join(
        p for p in [
            (f"SARVAM RESEARCH SUMMARY:\n{research_summary.strip()}" if research_summary.strip() else ""),
            (f"EXTERNAL VERIFIED SOURCES:\n{verified_context[:2600]}" if verified_context else ""),
        ] if p
    )

    # Step 3: Generate crisp 5–6 slide deck JSON strictly grounded in the summarized research
    set_progress(session_id, "designing_slides", "Writing clean slides & voiceover script…", 68)
    prompt = build_slides_prompt(
        topic=topic,
        lang_label=lang_label,
        lang_code=eff_lang,
        verified_context=combined_verified,
        verified_title=verified_title or topic,
        prior_topics=sess.get("taught_topics") or [],
        is_followup=is_followup,
    )

    parsed: Optional[dict[str, Any]] = None
    for attempt in range(2):
        raw = await chat_105b(
            [
                {"role": "system", "content": SLIDE_TEACHER_SYSTEM},
                {
                    "role": "user",
                    "content": prompt if attempt == 0 else prompt + "\nCRITICAL: Return ONLY valid JSON object, properly escape all quotes and LaTeX backslashes (e.g. \\\\frac).",
                },
            ],
            temperature=0.2 if attempt == 0 else 0.1,
            max_tokens=4500,
            reasoning_effort="none",
        )
        try:
            cand = extract_json_object(raw)
            if isinstance(cand, dict) and isinstance(cand.get("slides"), list) and cand["slides"]:
                parsed = cand
                break
        except Exception:
            # Repair common stray backslashes from LaTeX inside JSON strings
            try:
                repaired = re.sub(r'\\(?!["\\/bfnrt]|u[0-9a-fA-F]{4})', r"\\\\", raw or "")
                cand = extract_json_object(repaired)
                if isinstance(cand, dict) and isinstance(cand.get("slides"), list) and cand["slides"]:
                    parsed = cand
                    break
            except Exception:
                continue

    if not parsed:
        set_progress(session_id, "error", "Could not generate slides right now.", 0)
        raise RuntimeError("Could not generate slides right now. Please try again.")

    raw_slides = (parsed.get("slides") or [])[:7]
    used_urls: set[str] = set()

    # Step 4: Fetch verified Wikimedia Commons diagrams ONLY for up to 2 slides that truly need one!
    set_progress(session_id, "fetching_diagrams", "Verifying diagrams (only where truly needed)…", 86)
    diagram_budget = 2
    img_slots: list[tuple[int, str]] = []
    for i, s in enumerate(raw_slides):
        if isinstance(s, dict) and str(s.get("image_query") or "").strip() and len(img_slots) < diagram_budget:
            img_slots.append((i, str(s["image_query"]).strip()))

    img_map: dict[int, Optional[SlideImage]] = {}
    if img_slots:
        async def _fetch_one(idx: int, q: str) -> tuple[int, Optional[SlideImage]]:
            hit = await fetch_verified_image(q, topic=topic, used_urls=used_urls)
            return idx, (SlideImage(**hit) if hit else None)
        results = await asyncio.gather(*(_fetch_one(i, q) for i, q in img_slots), return_exceptions=True)
        for item in results:
            if isinstance(item, tuple) and len(item) == 2:
                img_map[item[0]] = item[1]

    slides: list[dict[str, Any]] = []
    for i, s in enumerate(raw_slides):
        if not isinstance(s, dict):
            continue
        img_obj = img_map.get(i)
        raw_formula = str(s.get("formula") or "").strip()
        # Normalize formula so MathJax renders cleanly without doubled delimiters
        raw_formula = raw_formula.strip("$").strip()
        if raw_formula.startswith("\\[") and raw_formula.endswith("\\]"):
            raw_formula = raw_formula[2:-2].strip()

        bullets = [str(b).strip() for b in (s.get("bullets") or [])[:5] if str(b).strip()]
        title = str(s.get("title") or f"Slide {i + 1}").strip()
        narration = sanitize_narration(str(s.get("narration") or ""))
        if not narration:
            narration = sanitize_narration(f"{title}. " + " ".join(bullets[:2]))

        slide = TutorSlide(
            id=f"slide_{uuid.uuid4().hex[:8]}",
            index=i,
            tag=str(s.get("tag") or "Concept").strip()[:32],
            title=title[:120],
            bullets=bullets,
            formula=raw_formula[:400],
            example=str(s.get("example") or "").strip()[:400],
            key_takeaway=str(s.get("key_takeaway") or "").strip()[:220],
            image_query=str(s.get("image_query") or "").strip()[:100],
            image=img_obj,
            narration=narration,
        )
        slides.append(slide.model_dump())

    deck_title = str(parsed.get("deck_title") or verified_title or topic).strip()[:120]
    subtitle = str(parsed.get("subtitle") or "").strip()[:200]
    checkin = sanitize_narration(
        str(parsed.get("checkin_question") or "Did that make sense? You can ask a follow-up, take a quick quiz, or download the deck and notes.")
    )

    # Persist into session (append slides for follow-ups or replace on fresh topic)
    if is_followup and sess.get("slides"):
        base_idx = len(sess["slides"])
        for offset, sl in enumerate(slides):
            sl["index"] = base_idx + offset
        sess["slides"] = sess["slides"] + slides
    else:
        sess["id"] = sess["session_id"]
        sess["title"] = deck_title
        sess["topic"] = deck_title
        sess["subtitle"] = subtitle
        sess["research_summary"] = research_summary.strip()[:4000]
        sess["slides"] = slides
        sess["sources"] = sources
    sess["language"] = eff_lang
    sess["notes_cache"] = None
    sess["slides_export"] = None
    if deck_title not in sess.setdefault("taught_topics", []):
        sess["taught_topics"].append(deck_title)
    save_session(sess)
    set_progress(session_id, "ready", "Slides ready!", 100)

    return {
        "session_id": sess["session_id"],
        "deck_title": deck_title,
        "subtitle": subtitle,
        "language": eff_lang,
        "slides": slides,
        "sources": sources,
        "research_summary": research_summary.strip()[:2000],
        "checkin_question": checkin,
        "total_session_slides": len(sess["slides"]),
    }


# ---------------------------------------------------------------------------
# 2. Voice Input (STT) & Clean Voiceover (TTS)
# ---------------------------------------------------------------------------
async def process_voice_command(
    session_id: str,
    audio_bytes: bytes,
    filename: str = "speech.wav",
    content_type: str = "audio/wav",
    language: str = "auto",
) -> dict[str, Any]:
    lang_hint = language if (language and language != "auto" and language in LANGUAGES) else "unknown"
    transcript, detected = await transcribe_audio(
        audio_bytes=audio_bytes,
        filename=filename,
        content_type=content_type,
        language_code=lang_hint,
        mode="codemix",
    )
    if not transcript or not transcript.strip():
        return {"empty": True, "transcript": "", "detected_language": detected}
    return {
        "empty": False,
        "transcript": transcript.strip(),
        "detected_language": detected or "en-IN",
    }


async def speak_beat(
    text: str,
    language: str = "en-IN",
    speaker: str = "auto",
    session_id: Optional[str] = None,
    slide_id: Optional[str] = None,
) -> dict[str, Any]:
    pure_text = sanitize_narration(text)
    if not pure_text:
        return {"audio_base64": "", "mime_type": "audio/wav", "spoken_text": "", "cached": False}
    eff_lang = language if (language and language != "auto" and language in LANGUAGES) else _detect_script_lang(pure_text)
    spk = (speaker or "auto").strip()

    # Check persistent .wav disk cache so back-and-forth navigation is INSTANT (0ms TTS cost!)
    cache_path: Optional[Path] = None
    if session_id:
        try:
            key_src = f"{slide_id or ''}|{eff_lang}|{spk}|{pure_text}"
            digest = hashlib.sha1(key_src.encode("utf-8")).hexdigest()[:16]
            cache_path = _session_files_dir(session_id) / f"voice_{digest}.wav"
            if cache_path.exists() and cache_path.stat().st_size > 200:
                cached_bytes = cache_path.read_bytes()
                return {
                    "audio_base64": base64.b64encode(cached_bytes).decode("ascii"),
                    "mime_type": "audio/wav",
                    "spoken_text": pure_text,
                    "language": eff_lang,
                    "cached": True,
                }
        except Exception:
            cache_path = None

    audio_bytes, _model, _dur, _notes = await synthesize_script(
        segments=[{"role": "narrator", "text": pure_text}],
        language_code=eff_lang,
        preferred_model="bulbul:v4-flash",
        speaker_override=None if spk == "auto" else spk,
    )
    if audio_bytes and cache_path:
        try:
            cache_path.write_bytes(audio_bytes)
        except Exception:
            pass
    return {
        "audio_base64": base64.b64encode(audio_bytes).decode("ascii") if audio_bytes else "",
        "mime_type": "audio/wav",
        "spoken_text": pure_text,
        "language": eff_lang,
        "cached": False,
    }


# ---------------------------------------------------------------------------
# 3. Timed Interactive Quiz (grounded in session slides)
# ---------------------------------------------------------------------------
async def generate_tutor_quiz(
    session_id: str,
    language: str = "auto",
    num_questions: int = 5,
    timed: bool = True,
    seconds_per_q: int = 25,
) -> dict[str, Any]:
    sess = load_session(session_id)
    slides = sess.get("slides") or []
    if not slides:
        raise ValueError("Start a lesson first so I can quiz you on it.")
    eff_lang = sess.get("language", "en-IN") if language == "auto" else language
    lang_label = LANGUAGES.get(eff_lang, LANGUAGES["en-IN"])["name"]

    deck_digest = "\n".join(
        f"Slide {i+1} ({s.get('title','')}): " + "; ".join(s.get("bullets") or []) + (f" | Formula: {s['formula']}" if s.get("formula") else "")
        for i, s in enumerate(slides[:12])
    )
    prompt = f"""Create {num_questions} accurate MCQ quiz questions strictly from these lesson slides.
Language: {lang_label} ({eff_lang}).
Use `$...$` for math formulas where helpful. Never invent facts not in the slides.

SLIDES:
{deck_digest}

Return ONLY a valid JSON array:
[
  {{
    "question": "Clear conceptual or numerical question?",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "answer_index": 0,
    "explanation": "Brief accurate explanation."
  }}
]"""

    raw = await chat_105b(
        [
            {"role": "system", "content": "Output ONLY a valid JSON array of accurate MCQ objects."},
            {"role": "user", "content": prompt},
        ],
        temperature=0.25,
        max_tokens=2800,
        reasoning_effort="none",
    )
    parsed = extract_json_object(raw)
    if not isinstance(parsed, list) or not parsed:
        raise RuntimeError("Could not generate quiz right now. Please try again.")

    questions: list[dict[str, Any]] = []
    for q in parsed[:num_questions]:
        if not isinstance(q, dict):
            continue
        opts = [str(o).strip() for o in (q.get("options") or [])[:4] if str(o).strip()]
        if not q.get("question") or len(opts) < 2:
            continue
        try:
            ans = max(0, min(len(opts) - 1, int(q.get("answer_index", 0) or 0)))
        except Exception:
            ans = 0
        questions.append({
            "question": str(q["question"]).strip(),
            "options": opts,
            "answer_index": ans,
            "explanation": str(q.get("explanation") or "").strip(),
        })

    quiz_obj = {
        "id": f"quiz_{uuid.uuid4().hex[:8]}",
        "topic": sess.get("topic", "Lesson Quiz"),
        "language": eff_lang,
        "timed": timed,
        "seconds_per_q": seconds_per_q,
        "questions": questions,
        "created_at": int(time.time()),
    }
    sess.setdefault("quizzes", []).append(quiz_obj)
    save_session(sess)
    return quiz_obj


# ---------------------------------------------------------------------------
# 4. Download Notes (MathJax 3 Vector PDF / HTML)
# ---------------------------------------------------------------------------
def _slides_to_notes_markdown(sess: dict[str, Any]) -> str:
    lines: list[str] = []
    for i, s in enumerate(sess.get("slides") or [], start=1):
        lines.append(f"## {i}. {s.get('title', 'Slide')}")
        for b in s.get("bullets") or []:
            lines.append(f"- {b}")
        if s.get("formula"):
            lines.append(f"\n$$\n{s['formula']}\n$$\n")
        if s.get("example"):
            lines.append(f"> **Example:** {s['example']}")
        if s.get("key_takeaway"):
            lines.append(f"\n**Key Takeaway:** {s['key_takeaway']}")
        lines.append("")
    sources = sess.get("sources") or []
    if sources:
        lines.append("---")
        lines.append("### Verified Sources")
        for src in sources:
            lines.append(f"- [{src.get('title', 'Source')}]({src.get('url', '')}) ({src.get('source', 'Reference')})")
    return "\n".join(lines).strip()


async def generate_lazy_notes(
    session_id: str,
    language: str = "auto",
    force_regenerate: bool = False,
) -> dict[str, Any]:
    sess = load_session(session_id)
    if not sess.get("slides"):
        raise ValueError("Start a lesson first to generate study notes.")
    if sess.get("notes_cache") and not force_regenerate:
        cached = sess["notes_cache"]
        p = _session_files_dir(session_id) / cached["filename"]
        if p.exists():
            return cached

    eff_lang = sess.get("language", "en-IN") if language == "auto" else language
    title = sess.get("topic") or "Bodhi Tutor Notes"
    subtitle = sess.get("subtitle") or "Verified study notes"
    md_content = _slides_to_notes_markdown(sess)

    # Render crisp MathJax 3 vector PDF (with PyMuPDF fallback inside build_pdf_document)
    pdf_bytes = build_pdf_document(title=title, subtitle=subtitle, md_content=md_content, language=eff_lang)
    safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", title.lower()).strip("-")[:40] or "bodhi-notes"
    filename = f"{safe_slug}-notes.pdf"
    out_path = _session_files_dir(session_id) / filename
    out_path.write_bytes(pdf_bytes)

    # Also save standalone HTML notes copy
    html_bytes = build_html_document(title=title, subtitle=subtitle, md_content=md_content, language=eff_lang)
    html_name = f"{safe_slug}-notes.html"
    (_session_files_dir(session_id) / html_name).write_bytes(html_bytes)

    meta = {
        "filename": filename,
        "html_filename": html_name,
        "title": title,
        "markdown": md_content,
        "download_url": f"/api/interactive/notes/{sess['session_id']}/{filename}",
        "html_url": f"/api/interactive/notes/{sess['session_id']}/{html_name}",
        "size_bytes": len(pdf_bytes),
    }
    sess["notes_cache"] = meta
    save_session(sess)
    return meta


# ---------------------------------------------------------------------------
# 5. Download Slides (Landscape 16:9 Presentation PDF & Interactive HTML Deck)
# ---------------------------------------------------------------------------
def _build_slides_deck_html(sess: dict[str, Any], for_print: bool = False) -> bytes:
    title = html_lib.escape(sess.get("topic") or "Bodhi Tutor Slides")
    subtitle = html_lib.escape(sess.get("subtitle") or "")
    slides = sess.get("slides") or []
    sources = sess.get("sources") or []
    src_note = html_lib.escape(", ".join(f"{s.get('source', 'Reference')}: {s.get('title', '')}" for s in sources))

    slide_sections: list[str] = []
    # Title Cover Slide
    slide_sections.append(f"""
    <section class="slide cover active">
      <div class="eyebrow">BODHI TUTOR · VERIFIED SLIDE DECK</div>
      <h1>{title}</h1>
      {f'<p class="cover-sub">{subtitle}</p>' if subtitle else ''}
      <div class="cover-meta">{len(slides)} slides{f' · {src_note}' if src_note else ''}</div>
    </section>""")

    for idx, s in enumerate(slides, start=1):
        tag = html_lib.escape(str(s.get("tag") or "Concept"))
        stitle = html_lib.escape(str(s.get("title") or f"Slide {idx}"))
        bullets_html = "".join(
            f"<li>{markdown_to_html_with_math(str(b))}</li>" for b in (s.get("bullets") or [])
        )
        formula = str(s.get("formula") or "").strip()
        formula_html = f'<div class="formula-box">$$ {html_lib.escape(formula)} $$</div>' if formula else ""
        example = str(s.get("example") or "").strip()
        example_html = f'<div class="example-box"><strong>Example:</strong> {markdown_to_html_with_math(example)}</div>' if example else ""
        takeaway = str(s.get("key_takeaway") or "").strip()
        takeaway_html = f'<div class="takeaway-bar"><strong>Key Takeaway:</strong> {markdown_to_html_with_math(takeaway)}</div>' if takeaway else ""

        img = s.get("image") or {}
        img_html = ""
        if isinstance(img, dict) and str(img.get("url") or "").startswith("https://"):
            iurl = html_lib.escape(img["url"])
            icap = html_lib.escape(str(img.get("caption") or ""))
            isrc = html_lib.escape(str(img.get("source") or "Wikimedia Commons"))
            img_html = f"""
            <figure class="slide-fig">
              <img src="{iurl}" alt="{icap}" crossorigin="anonymous" />
              <figcaption>{icap}{f' · <span>{isrc}</span>' if isrc else ''}</figcaption>
            </figure>"""

        layout_cls = "slide-body with-img" if img_html else "slide-body"
        slide_sections.append(f"""
        <section class="slide">
          <div class="slide-top">
            <span class="eyebrow">{tag}</span>
            <span class="slide-num">{idx} / {len(slides)}</span>
          </div>
          <h2>{stitle}</h2>
          <div class="{layout_cls}">
            <div class="slide-text">
              <ul class="bullet-list">{bullets_html}</ul>
              {formula_html}
              {example_html}
            </div>
            {img_html}
          </div>
          {takeaway_html}
        </section>""")

    nav_controls = "" if for_print else """
    <div class="deck-controls">
      <button id="prevBtn">← Prev</button>
      <span id="counter">1 / 1</span>
      <button id="nextBtn">Next →</button>
    </div>
    <script>
      const slides = Array.from(document.querySelectorAll('.slide'));
      let cur = 0;
      const counter = document.getElementById('counter');
      function show(i) {
        cur = Math.max(0, Math.min(slides.length - 1, i));
        slides.forEach((s, idx) => s.classList.toggle('active', idx === cur));
        counter.textContent = (cur + 1) + ' / ' + slides.length;
      }
      document.getElementById('prevBtn').onclick = () => show(cur - 1);
      document.getElementById('nextBtn').onclick = () => show(cur + 1);
      window.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === ' ') show(cur + 1);
        if (e.key === 'ArrowLeft') show(cur - 1);
      });
      show(0);
    </script>"""

    page_css = """
      @page { size: 1280px 720px; margin: 0; }
      body { background: #FAF7F2; }
      .slide { display: flex !important; page-break-after: always; break-after: page; margin: 0; border-radius: 0; border: none; box-shadow: none; width: 1280px; height: 720px; }
      .slide:last-of-type { page-break-after: auto; }
      .deck-controls { display: none !important; }
    """ if for_print else """
      body { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; background: #161514; padding: 20px; }
      .slide { display: none; width: min(1060px, 96vw); min-height: min(596px, 80vh); border-radius: 18px; border: 1.5px solid #33302C; box-shadow: 0 24px 60px rgba(0,0,0,0.45); }
      .slide.active { display: flex; }
    """

    html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{title} — Bodhi Slides</title>
  <script>
    window.MathJax = {{
      tex: {{ inlineMath: [['$','$'],['\\\\(','\\\\)']], displayMath: [['$$','$$'],['\\\\[','\\\\]']] }},
      svg: {{ fontCache: 'global' }}
    }};
  </script>
  <script src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-svg.js"></script>
  <style>
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{ font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif; color: #1C1917; }}
    {page_css}
    .slide {{
      background: #FAF7F2;
      padding: 46px 56px;
      flex-direction: column;
      justify-content: space-between;
      gap: 20px;
      overflow: hidden;
    }}
    .slide.cover {{
      justify-content: center;
      align-items: flex-start;
      background: linear-gradient(135deg, #FFFBEB 0%, #FAF7F2 60%, #FEF3C7 100%);
    }}
    .eyebrow {{ font-size: 13px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: #B45309; }}
    .slide-top {{ display: flex; justify-content: space-between; align-items: center; }}
    .slide-num {{ font-size: 13px; color: #57534E; font-weight: 600; }}
    h1 {{ font-family: Georgia, serif; font-size: 52px; line-height: 1.12; color: #1C1917; max-width: 920px; }}
    h2 {{ font-family: Georgia, serif; font-size: 34px; line-height: 1.18; color: #1C1917; border-bottom: 2px solid #E7E2D8; padding-bottom: 12px; }}
    .cover-sub {{ font-size: 22px; color: #57534E; max-width: 820px; line-height: 1.4; }}
    .cover-meta {{ font-size: 14px; color: #78716C; margin-top: 8px; }}
    .slide-body {{ flex: 1; display: grid; grid-template-columns: 1fr; gap: 28px; align-items: center; min-height: 0; }}
    .slide-body.with-img {{ grid-template-columns: 1.25fr 0.9fr; }}
    .bullet-list {{ list-style: none; display: flex; flex-direction: column; gap: 13px; }}
    .bullet-list li {{ font-size: 20px; line-height: 1.42; padding-left: 24px; position: relative; color: #1C1917; }}
    .bullet-list li::before {{ content: "●"; color: #D97706; position: absolute; left: 0; top: 2px; font-size: 13px; }}
    .bullet-list p {{ margin: 0; display: inline; }}
    .formula-box {{ margin-top: 16px; padding: 14px 20px; border-radius: 12px; background: #FFFBEB; border: 1.5px solid #FDE68A; font-size: 22px; text-align: center; }}
    .example-box {{ margin-top: 14px; padding: 12px 16px; border-left: 4px solid #4338CA; background: #EEF2FF; border-radius: 0 10px 10px 0; font-size: 16px; line-height: 1.45; }}
    .takeaway-bar {{ padding: 12px 18px; border-radius: 10px; background: #F2EDE4; font-size: 16px; color: #1C1917; border: 1px solid #E7E2D8; }}
    .slide-fig {{ display: flex; flex-direction: column; align-items: center; gap: 8px; background: #FFFFFF; padding: 12px; border-radius: 14px; border: 1px solid #E7E2D8; max-height: 390px; }}
    .slide-fig img {{ max-width: 100%; max-height: 320px; object-fit: contain; border-radius: 8px; }}
    .slide-fig figcaption {{ font-size: 12px; color: #57534E; text-align: center; }}
    .deck-controls {{ margin-top: 16px; display: flex; align-items: center; gap: 14px; color: #FAF7F2; font-size: 14px; }}
    .deck-controls button {{ padding: 8px 18px; border-radius: 999px; border: 1px solid #44403C; background: #211F1D; color: #FAF7F2; cursor: pointer; font-weight: 600; }}
    .deck-controls button:hover {{ border-color: #D97706; color: #FDE68A; }}
  </style>
</head>
<body>
  {''.join(slide_sections)}
  {nav_controls}
</body>
</html>"""
    return html_doc.encode("utf-8")


async def generate_slides_export(session_id: str, fmt: str = "pdf") -> dict[str, Any]:
    sess = load_session(session_id)
    if not sess.get("slides"):
        raise ValueError("Start a lesson first to download slides.")
    title = sess.get("topic") or "Bodhi Slides"
    safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", title.lower()).strip("-")[:40] or "bodhi-slides"
    files_dir = _session_files_dir(session_id)

    if fmt == "html":
        html_bytes = _build_slides_deck_html(sess, for_print=False)
        filename = f"{safe_slug}-slides.html"
        (files_dir / filename).write_bytes(html_bytes)
        return {
            "filename": filename,
            "format": "html",
            "download_url": f"/api/interactive/slides/{sess['session_id']}/{filename}",
            "size_bytes": len(html_bytes),
        }

    # Try landscape MathJax vector PDF via headless Chrome/Edge first
    print_html = _build_slides_deck_html(sess, for_print=True)
    pdf_bytes = render_html_to_pdf_bytes(print_html, timeout_sec=40)
    if not pdf_bytes:
        # Clean fallback to PyMuPDF markdown PDF if no headless browser exists on host
        pdf_bytes = build_pdf_document(
            title=f"{title} — Slides",
            subtitle=sess.get("subtitle") or "Bodhi Tutor Slide Deck",
            md_content=_slides_to_notes_markdown(sess),
            language=sess.get("language", "en-IN"),
        )
    filename = f"{safe_slug}-slides.pdf"
    (files_dir / filename).write_bytes(pdf_bytes)
    return {
        "filename": filename,
        "format": "pdf",
        "download_url": f"/api/interactive/slides/{sess['session_id']}/{filename}",
        "size_bytes": len(pdf_bytes),
    }


def get_session_file_path(session_id: str, filename: str) -> Optional[Path]:
    clean_name = Path(filename or "").name
    if not clean_name or clean_name in {".", ".."}:
        return None
    base = _session_files_dir(session_id).resolve()
    target = (base / clean_name).resolve()
    if not str(target).startswith(str(base)) or not target.exists():
        return None
    return target


def get_notes_file_path(session_id: str, filename: str) -> Optional[Path]:
    return get_session_file_path(session_id, filename)
