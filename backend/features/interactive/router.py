"""API routes for Bodhi Tutor (/api/interactive) — per-user isolated with Supabase sync & local fallback."""
from __future__ import annotations

import logging
from typing import Optional

from fastapi import APIRouter, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from backend.core.supabase_client import require_user_id
from backend.core.supabase_sync import sync_tutor_session_to_supabase
from backend.features.interactive import service
from backend.features.interactive.schemas import (
    AnimateBeatReq,
    NotesReq,
    QuizReq,
    SpeakReq,
    TeachReq,
    TutorLanguage,
)
from backend.features.interactive.skills import detect_tutor_intent
from backend.security.errors import internal_error
from backend.security.guard import guard_input, limit_paid_request
from backend.security.uploads import MAX_BYTES, check_audio_duration

router = APIRouter(prefix="/api/interactive", tags=["interactive"])
logger = logging.getLogger("bodhi.tutor.api")


class IntentReq(BaseModel):
    session_id: str = ""
    text: str = Field(min_length=2, max_length=500)


def _ensure_tutor_owner(session_id: str, uid: Optional[str]) -> dict:
    if not service.session_exists(session_id):
        raise HTTPException(status_code=404, detail="Tutor session not found.")
    sess = service.load_session(session_id)
    owner = sess.get("owner_id")
    if (uid and owner != uid) or (not uid and owner not in {None, "guest"}):
        raise HTTPException(status_code=404, detail="Tutor session not found.")
    return sess


def _initialize_tutor_session(session_id: str, uid: Optional[str]) -> dict:
    if not service.session_exists(session_id):
        service.create_session(session_id, uid)
    return _ensure_tutor_owner(session_id, uid)


async def _mirror_tutor(session_id: str, uid: Optional[str]) -> None:
    if not uid:
        return
    sess = service.load_session(session_id)
    if sess.get("owner_id") != uid:
        raise HTTPException(status_code=404, detail="Tutor session not found.")
    await sync_tutor_session_to_supabase(sess, uid)


@router.get("/status")
async def interactive_status():
    return {
        "feature": "tutor",
        "ready": True,
        "message": "Bodhi Tutor ready.",
    }


@router.post("/intent")
async def api_intent(req: IntentReq, authorization: Optional[str] = Header(default=None)):
    uid = await require_user_id(authorization)
    has_hist = False
    if req.session_id:
        if service.session_exists(req.session_id):
            sess = _ensure_tutor_owner(req.session_id, uid)
            has_hist = bool(sess.get("taught_topics"))
    intent, timed = detect_tutor_intent(req.text, has_history=has_hist)
    return {"intent": intent, "timed": timed}


@router.post("/plan")
async def api_plan(
    req: TeachReq,
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    """Stage 1: Fast storyboard planner with selective animation & look-ahead pacing."""
    uid = await require_user_id(authorization)
    if service.session_exists(req.session_id):
        _ensure_tutor_owner(req.session_id, uid)
    topic = await guard_input(request, uid, "tutor", req.topic)
    limit_paid_request(request, uid)
    _initialize_tutor_session(req.session_id, uid)
    try:
        res = await service.plan_lesson(
            session_id=req.session_id,
            topic=topic,
            language=req.language,
            is_followup=req.is_followup,
        )
        await _mirror_tutor(req.session_id, uid)
        return res
    except Exception as exc:
        raise internal_error(logger, "Tutor lesson planning", exc) from exc


@router.post("/animate-beat")
async def api_animate_beat(
    req: AnimateBeatReq,
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    """Stage 2: Dedicated Animation Architect for one key beat (runs in parallel with previous beat audio)."""
    uid = await require_user_id(authorization)
    _ensure_tutor_owner(req.session_id, uid)
    topic = await guard_input(
        request,
        uid,
        "tutor",
        req.topic,
        context=f"{req.narration} {req.caption} {req.visual_brief} {req.fact_sheet}",
    )
    limit_paid_request(request, uid)
    try:
        return await service.animate_beat(
            session_id=req.session_id,
            topic=topic,
            beat_id=req.beat_id,
            narration=req.narration,
            caption=req.caption,
            visual_brief=req.visual_brief,
            fact_sheet=req.fact_sheet,
            scene_action=req.scene_action,
            complexity=req.complexity,
            visual_mode=req.visual_mode,
            language=req.language,
            previous_ops=req.previous_ops,
        )
    except Exception as exc:
        raise internal_error(logger, "Tutor animation generation", exc) from exc


@router.post("/teach")
async def api_teach(
    req: TeachReq,
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    if service.session_exists(req.session_id):
        _ensure_tutor_owner(req.session_id, uid)
    topic = await guard_input(request, uid, "tutor", req.topic)
    limit_paid_request(request, uid)
    _initialize_tutor_session(req.session_id, uid)
    try:
        res = await service.teach_topic(
            session_id=req.session_id,
            topic=topic,
            language=req.language,
            is_followup=req.is_followup,
        )
        await _mirror_tutor(req.session_id, uid)
        return res
    except Exception as exc:
        raise internal_error(logger, "Tutor teaching", exc) from exc


@router.post("/voice-command")
async def api_voice_command(
    request: Request,
    session_id: str = Form(..., min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$"),
    language: TutorLanguage = Form(default="auto"),
    file: UploadFile = File(...),
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    has_session = service.session_exists(session_id)
    if has_session:
        _ensure_tutor_owner(session_id, uid)
    data = await file.read(MAX_BYTES + 1)
    try:
        check_audio_duration(data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid audio upload.") from exc
    limit_paid_request(request, uid)
    if not has_session:
        _initialize_tutor_session(session_id, uid)
    try:
        return await service.process_voice_command(
            session_id=session_id,
            audio_bytes=data,
            filename=file.filename or "speech.wav",
            content_type=file.content_type or "audio/wav",
            language=language,
        )
    except Exception as exc:
        raise internal_error(logger, "Tutor voice transcription", exc) from exc


@router.post("/speak")
async def api_speak(
    req: SpeakReq,
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    text = await guard_input(request, uid, "tutor", req.text)
    limit_paid_request(request, uid)
    try:
        return await service.speak_beat(text=text, language=req.language, speaker=req.speaker)
    except Exception as exc:
        raise internal_error(logger, "Tutor speech synthesis", exc) from exc


@router.post("/quiz")
async def api_quiz(
    req: QuizReq,
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    _ensure_tutor_owner(req.session_id, uid)
    limit_paid_request(request, uid)
    try:
        res = await service.generate_tutor_quiz(
            session_id=req.session_id,
            language=req.language,
            num_questions=req.num_questions,
            timed=req.timed,
            seconds_per_q=req.seconds_per_q,
        )
        await _mirror_tutor(req.session_id, uid)
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid quiz request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Tutor quiz generation", exc) from exc


@router.post("/notes")
async def api_notes(
    req: NotesReq,
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    _ensure_tutor_owner(req.session_id, uid)
    limit_paid_request(request, uid)
    try:
        res = await service.generate_lazy_notes(
            session_id=req.session_id,
            language=req.language,
            force_regenerate=req.force_regenerate,
        )
        await _mirror_tutor(req.session_id, uid)
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid notes request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Tutor notes generation", exc) from exc


@router.get("/notes/{session_id}/{filename}")
async def api_download_notes(
    session_id: str,
    filename: str,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    _ensure_tutor_owner(session_id, uid)
    path = service.get_notes_file_path(session_id, filename)
    if not path:
        raise HTTPException(status_code=404, detail="Notes file not found.")
    mime = "text/html; charset=utf-8" if path.suffix.lower() == ".html" else "application/pdf"
    return FileResponse(
        str(path),
        media_type=mime,
        headers={"Content-Disposition": f'attachment; filename="{path.name}"'},
    )
