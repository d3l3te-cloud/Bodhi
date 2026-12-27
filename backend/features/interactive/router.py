"""API routes for Bodhi Tutor (/api/interactive) — per-user isolated with Supabase sync & local fallback."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel

from backend.core.supabase_client import require_user_id
from backend.core.supabase_sync import sync_tutor_session_to_supabase
from backend.features.interactive import service
from backend.features.interactive.schemas import AnimateBeatReq, NotesReq, QuizReq, SpeakReq, TeachReq
from backend.features.interactive.skills import detect_tutor_intent

router = APIRouter(prefix="/api/interactive", tags=["interactive"])


class IntentReq(BaseModel):
    session_id: str = ""
    text: str


def _ensure_tutor_owner(session_id: str, uid: Optional[str]) -> dict:
    sess = service.load_session(session_id)
    if uid:
        owner = sess.get("owner_id")
        if owner and owner != uid:
            raise HTTPException(status_code=404, detail="Tutor session not found.")
        if not owner:
            sess["owner_id"] = uid
            service.save_session(sess)
    return sess


async def _mirror_tutor(session_id: str, uid: Optional[str]) -> None:
    if not uid:
        return
    sess = service.load_session(session_id)
    if not sess.get("owner_id"):
        sess["owner_id"] = uid
        service.save_session(sess)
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
        sess = _ensure_tutor_owner(req.session_id, uid)
        has_hist = bool(sess.get("taught_topics"))
    intent, timed = detect_tutor_intent(req.text, has_history=has_hist)
    return {"intent": intent, "timed": timed}


@router.post("/plan")
async def api_plan(req: TeachReq, authorization: Optional[str] = Header(default=None)):
    """Stage 1: Fast storyboard planner with selective animation & look-ahead pacing."""
    uid = await require_user_id(authorization)
    _ensure_tutor_owner(req.session_id, uid)
    try:
        res = await service.plan_lesson(
            session_id=req.session_id,
            topic=req.topic.strip(),
            language=req.language,
            is_followup=req.is_followup,
        )
        await _mirror_tutor(req.session_id, uid)
        return res
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/animate-beat")
async def api_animate_beat(req: AnimateBeatReq, authorization: Optional[str] = Header(default=None)):
    """Stage 2: Dedicated Animation Architect for one key beat (runs in parallel with previous beat audio)."""
    await require_user_id(authorization)
    try:
        return await service.animate_beat(
            session_id=req.session_id,
            topic=req.topic.strip(),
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
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/teach")
async def api_teach(req: TeachReq, authorization: Optional[str] = Header(default=None)):
    uid = await require_user_id(authorization)
    _ensure_tutor_owner(req.session_id, uid)
    try:
        res = await service.teach_topic(
            session_id=req.session_id,
            topic=req.topic.strip(),
            language=req.language,
            is_followup=req.is_followup,
        )
        await _mirror_tutor(req.session_id, uid)
        return res
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/voice-command")
async def api_voice_command(
    session_id: str = Form(...),
    language: str = Form(default="auto"),
    file: UploadFile = File(...),
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    _ensure_tutor_owner(session_id, uid)
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty audio clip.")
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Audio clip too large.")
    try:
        return await service.process_voice_command(
            session_id=session_id,
            audio_bytes=data,
            filename=file.filename or "speech.wav",
            content_type=file.content_type or "audio/wav",
            language=language,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/speak")
async def api_speak(req: SpeakReq, authorization: Optional[str] = Header(default=None)):
    await require_user_id(authorization)
    try:
        return await service.speak_beat(text=req.text, language=req.language, speaker=req.speaker)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/quiz")
async def api_quiz(req: QuizReq, authorization: Optional[str] = Header(default=None)):
    uid = await require_user_id(authorization)
    _ensure_tutor_owner(req.session_id, uid)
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
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/notes")
async def api_notes(req: NotesReq, authorization: Optional[str] = Header(default=None)):
    uid = await require_user_id(authorization)
    _ensure_tutor_owner(req.session_id, uid)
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
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/notes/{session_id}/{filename}")
async def api_download_notes(
    session_id: str,
    filename: str,
    inline: bool = False,
    authorization: Optional[str] = Header(default=None),
    token: Optional[str] = Query(default=None),
):
    auth_val = authorization or (f"Bearer {token}" if token else None)
    uid = await require_user_id(auth_val)
    _ensure_tutor_owner(session_id, uid)
    path = service.get_notes_file_path(session_id, filename)
    if not path:
        raise HTTPException(status_code=404, detail="Notes file not found.")
    mime = "text/html; charset=utf-8" if path.suffix.lower() == ".html" else "application/pdf"
    disp = "inline" if inline else "attachment"
    return FileResponse(
        str(path),
        media_type=mime,
        headers={"Content-Disposition": f'{disp}; filename="{path.name}"'},
    )
