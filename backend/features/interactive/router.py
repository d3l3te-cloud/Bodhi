"""API routes for Bodhi Tutor (/api/interactive) — fast 60fps animated teacher, voice, timed quiz & lazy PDF notes."""
from __future__ import annotations

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel

from backend.features.interactive import service
from backend.features.interactive.schemas import AnimateBeatReq, NotesReq, QuizReq, SpeakReq, TeachReq
from backend.features.interactive.skills import detect_tutor_intent

router = APIRouter(prefix="/api/interactive", tags=["interactive"])


class IntentReq(BaseModel):
    session_id: str = ""
    text: str


@router.get("/status")
async def interactive_status():
    return {
        "feature": "tutor",
        "ready": True,
        "message": "Bodhi Tutor ready.",
    }


@router.post("/intent")
async def api_intent(req: IntentReq):
    has_hist = bool(req.session_id and service.load_session(req.session_id).get("taught_topics"))
    intent, timed = detect_tutor_intent(req.text, has_history=has_hist)
    return {"intent": intent, "timed": timed}


@router.post("/plan")
async def api_plan(req: TeachReq):
    """Stage 1: Fast storyboard planner with selective animation & look-ahead pacing."""
    try:
        return await service.plan_lesson(
            session_id=req.session_id,
            topic=req.topic.strip(),
            language=req.language,
            is_followup=req.is_followup,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/animate-beat")
async def api_animate_beat(req: AnimateBeatReq):
    """Stage 2: Dedicated Animation Architect for one key beat (runs in parallel with previous beat audio)."""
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
async def api_teach(req: TeachReq):
    try:
        return await service.teach_topic(
            session_id=req.session_id,
            topic=req.topic.strip(),
            language=req.language,
            is_followup=req.is_followup,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/voice-command")
async def api_voice_command(
    session_id: str = Form(...),
    language: str = Form(default="auto"),
    file: UploadFile = File(...),
):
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
async def api_speak(req: SpeakReq):
    try:
        return await service.speak_beat(text=req.text, language=req.language, speaker=req.speaker)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/quiz")
async def api_quiz(req: QuizReq):
    try:
        return await service.generate_tutor_quiz(
            session_id=req.session_id,
            language=req.language,
            num_questions=req.num_questions,
            timed=req.timed,
            seconds_per_q=req.seconds_per_q,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/notes")
async def api_notes(req: NotesReq):
    try:
        return await service.generate_lazy_notes(
            session_id=req.session_id,
            language=req.language,
            force_regenerate=req.force_regenerate,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/notes/{session_id}/{filename}")
async def api_download_notes(session_id: str, filename: str, inline: bool = False):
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
