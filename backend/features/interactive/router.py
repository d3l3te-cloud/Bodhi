"""API routes for Bodhi Tutor (/api/interactive) — Verified Slide-Deck Teacher with per-user isolation."""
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
    NotesReq,
    QuizReq,
    SlidesExportReq,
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
        "feature": "tutor_slides",
        "ready": True,
        "message": "Bodhi Slide Tutor ready.",
    }


@router.post("/intent")
async def api_intent(req: IntentReq, authorization: Optional[str] = Header(default=None)):
    uid = await require_user_id(authorization)
    has_hist = False
    if req.session_id and service.session_exists(req.session_id):
        sess = _ensure_tutor_owner(req.session_id, uid)
        has_hist = bool(sess.get("slides"))
    intent, timed = detect_tutor_intent(req.text, has_history=has_hist)
    return {"intent": intent, "timed": timed}


@router.get("/progress/{session_id}")
async def api_progress(session_id: str, authorization: Optional[str] = Header(default=None)):
    """Lightweight live progress polling for Research → Summarize → Slides → Diagrams."""
    await require_user_id(authorization)
    return service.get_progress(session_id)


@router.post("/teach")
async def api_teach(
    req: TeachReq,
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    """Generate a verified 5–6 slide deck with Wikipedia grounding, real images & pure voiceover."""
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
        raise internal_error(logger, "Tutor slide generation", exc) from exc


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
    if req.session_id and service.session_exists(req.session_id):
        _ensure_tutor_owner(req.session_id, uid)
    text = await guard_input(request, uid, "tutor", req.text)
    limit_paid_request(request, uid)
    try:
        return await service.speak_beat(
            text=text,
            language=req.language,
            speaker=req.speaker,
            session_id=req.session_id,
            slide_id=req.slide_id,
        )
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
        raise HTTPException(status_code=400, detail=str(exc)) from exc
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
        raise HTTPException(status_code=400, detail=str(exc)) from exc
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


@router.post("/slides/export")
async def api_export_slides(
    req: SlidesExportReq,
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    _ensure_tutor_owner(req.session_id, uid)
    limit_paid_request(request, uid)
    try:
        return await service.generate_slides_export(session_id=req.session_id, fmt=req.format)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise internal_error(logger, "Tutor slides export", exc) from exc


@router.get("/slides/{session_id}/{filename}")
async def api_download_slides(
    session_id: str,
    filename: str,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    _ensure_tutor_owner(session_id, uid)
    path = service.get_session_file_path(session_id, filename)
    if not path:
        raise HTTPException(status_code=404, detail="Slides file not found.")
    mime = "text/html; charset=utf-8" if path.suffix.lower() == ".html" else "application/pdf"
    return FileResponse(
        str(path),
        media_type=mime,
        headers={"Content-Disposition": f'attachment; filename="{path.name}"'},
    )
