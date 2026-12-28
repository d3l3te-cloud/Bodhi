"""Feature 3 & Instant Doubt Solver (/api/chat) — conversational, multilingual, site-aware voice/text assistant."""
from __future__ import annotations

import json
import re
from typing import Optional

from fastapi import APIRouter, File, Form, Header, HTTPException, UploadFile
from pydantic import BaseModel, Field

from backend.core.config import LANGUAGES
from backend.core.sarvam_client import chat_105b, clean_for_speech, transcribe_audio
from backend.core.supabase_client import require_user_id
from backend.features.spaces.service import _resolve_target_language

router = APIRouter(prefix="/api/chat", tags=["chat"])


BODHI_SITE_GUIDE = """BODHI SITE MAP & HELP (use when the learner asks how to navigate or use Bodhi):
- **Kaushal (कौशल)**: Technology & skills courses. Enter any stack (e.g. Python, Rust, SQL, Web Dev) → complete 5 progressive modules with lessons, code examples, practice tasks & 70%+ quizzes → pass the Final Test for a basics certificate.
- **Griha (गृह)**: Home & everyday living guides (recipes, organizing, gardening, safe household fixes) with flowcharts, timers, step checklists, and automatic safety hazard checks.
- **Parikshan (परीक्षण)**: The document analysis, study, and exam hub. Create/open a Space → upload PDFs or other study documents (optional!) → analyze sources with grounded **Chat**, generate **Summary**, **Revision Notes**, **Flashcards**, **Infographics**, **Audio Studio** recaps, or **Quiz** activities, and use **Exam Mode** for formula sheets, MCQs, and custom-marks/time Sample Papers with PDF/HTML export. Click **Voice** inside Chat for live voice Q&A. Remember that Parikshan is not only an exam screen; it is where users analyze documents and study from them.
- **Tutor (Beta)**: Voice-first animated teacher. Speak or type any topic (e.g. Binary Search, Linked List, Gravity, Derivatives) → watch speech-synced 60fps animations, press **F** for locked fullscreen, take timed quizzes, and click **Notes** for on-demand PDF/MathJax notes.
- **Top Bar**: Switch between Kaushal / Griha / Parikshan / Tutor, tap the **Sun/Moon** icon for Light/Dark mode, and tap the **avatar** for account & sync."""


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


class DoubtReq(BaseModel):
    question: str = Field(min_length=1, max_length=1500)
    context_hint: str = Field(default="", max_length=2500)
    language: str = "auto"
    history: list[dict[str, str]] = Field(default_factory=list)


@router.get("/status")
async def chat_status():
    return {
        "feature": "doubt_solver",
        "ready": True,
        "message": "Instant Doubt Solver ready.",
    }


@router.post("/doubt")
async def api_solve_doubt(
    req: DoubtReq,
    authorization: Optional[str] = Header(default=None),
):
    """Solve an immediate doubt with full drawer memory, multilingual auto-switch & Bodhi site guidance."""
    await require_user_id(authorization)
    q = req.question.strip()
    detected = _detect_script_lang(q)
    # Honor explicit language requests like "In bangla", "Hindi me batao", "বাংলায় বলো" even if dropdown is English/Auto!
    eff_lang = _resolve_target_language(q, req.language, detected)
    lang_label = LANGUAGES.get(eff_lang, LANGUAGES["en-IN"])["name"]

    raw_ctx = (req.context_hint or "").strip()
    # Ignore generic landing title so follow-ups like "In bangla" never translate "Bodhi · बोधि"!
    if raw_ctx.lower() in {"bodhi · बोधि", "bodhi", "बोधि"}:
        raw_ctx = ""
    ctx_block = (
        f"\nPage context (use ONLY if relevant to the doubt):\n{raw_ctx[:1800]}\n"
        if raw_ctx
        else ""
    )

    sys_prompt = (
        "You are Bodhi's Instant Doubt Solver & friendly Site Guide.\n"
        "RULES:\n"
        f"- **MANDATORY OUTPUT LANGUAGE**: Reply in **{lang_label} ({eff_lang}) native script**! (If the user asks 'in bangla' / 'in hindi' / 'বাংলায়' etc., explain the **previous topic from conversation history** in that requested language!)\n"
        "- ALWAYS use the conversation history for short follow-ups like 'in bangla', 'give an example', 'simpler', 'why?', 'explain step 2'.\n"
        "- If the user asks how to use or navigate Bodhi, answer accurately using the Site Map below.\n"
        "- Keep answers crisp and clear (3–7 short lines, intuitive + 1 concrete example; use `$...$` / `$$...$$` ONLY for genuine math/physics equations; never mention internal AI/API/model names).\n\n"
        f"{BODHI_SITE_GUIDE}"
        f"{ctx_block}"
    )

    messages: list[dict[str, str]] = [{"role": "system", "content": sys_prompt}]
    for turn in (req.history or [])[-12:]:
        role = "assistant" if turn.get("role") == "assistant" else "user"
        content = str(turn.get("content") or "").strip()
        if content:
            messages.append({"role": role, "content": content[:2000]})
    messages.append({"role": "user", "content": q})

    try:
        answer = await chat_105b(
            messages,
            temperature=0.3,
            max_tokens=1100,
            reasoning_effort="none",
        )
        return {
            "question": q,
            "answer": answer.strip(),
            "spoken_text": clean_for_speech(answer, keep_v4_tags=False),
            "language": eff_lang,
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/doubt/voice")
async def api_solve_doubt_voice(
    file: UploadFile = File(...),
    language: str = Form(default="auto"),
    context_hint: str = Form(default=""),
    history_json: str = Form(default="[]"),
    authorization: Optional[str] = Header(default=None),
):
    """Transcribe a voice doubt (any supported Indian language + English) and answer with context."""
    await require_user_id(authorization)
    audio_bytes = await file.read()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Empty audio clip.")
    if len(audio_bytes) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Audio clip too large.")
    try:
        transcript, detected = await transcribe_audio(
            audio_bytes=audio_bytes,
            filename=file.filename or "doubt.wav",
            content_type=file.content_type or "audio/wav",
            language_code="unknown",
            mode="codemix",
        )
        if not transcript.strip():
            return {"empty": True, "transcript": ""}
        try:
            hist = json.loads(history_json)
            if not isinstance(hist, list):
                hist = []
        except Exception:
            hist = []
        eff_lang = detected if (language == "auto" or language not in LANGUAGES) else language
        ans = await api_solve_doubt(
            DoubtReq(question=transcript.strip(), context_hint=context_hint, language=eff_lang, history=hist),
            authorization=authorization,
        )
        ans["empty"] = False
        ans["transcript"] = transcript.strip()
        ans["detected_language"] = detected
        return ans
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
