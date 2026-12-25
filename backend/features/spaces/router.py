"""API routes for Bodhi Spaces (/api/spaces) — multi-source NotebookLM-style workspace."""
from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from backend.core.sarvam_client import translate_text
from backend.core.storage import (
    create_space,
    delete_source_from_space,
    delete_space,
    delete_space_audio,
    delete_space_export,
    get_audio_path,
    get_space,
    get_space_audio_path,
    get_space_export_path,
    get_space_source_pdf_path,
    get_space_source_text,
    list_spaces,
    toggle_source_in_space,
    update_space,
)
from backend.features.spaces import service

router = APIRouter(prefix="/api/spaces", tags=["spaces"])

MAX_PDF_BYTES = 25 * 1024 * 1024


class CreateSpaceReq(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=200)
    accent: str = ""


class RenameSpaceReq(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    description: Optional[str] = Field(default=None, max_length=200)
    default_language: Optional[str] = None


class ToggleSourceReq(BaseModel):
    enabled: bool


class ChatReq(BaseModel):
    question: str = Field(min_length=1, max_length=2500)
    language: str = "en-IN"
    source_ids: Optional[list[str]] = None


class SummaryReq(BaseModel):
    length: Literal["short", "medium", "long"] = "medium"
    language: str = "en-IN"
    focus_prompt: str = Field(default="", max_length=600)
    source_ids: Optional[list[str]] = None


class AudioReq(BaseModel):
    format: Literal["brief", "extensive", "conversation"] = "brief"
    length: Literal["short", "medium", "long"] = "short"
    language: str = "hi-IN"
    focus_prompt: str = Field(default="", max_length=600)
    speaker: str = "auto"
    source_ids: Optional[list[str]] = None


class InfographicReq(BaseModel):
    language: str = "en-IN"
    source_ids: Optional[list[str]] = None


class QuizReq(BaseModel):
    language: str = "en-IN"
    num_questions: int = Field(default=5, ge=3, le=10)
    source_ids: Optional[list[str]] = None


class FlashcardsReq(BaseModel):
    language: str = "en-IN"
    num_cards: int = Field(default=8, ge=4, le=20)
    focus_prompt: str = Field(default="", max_length=600)
    source_ids: Optional[list[str]] = None


class TranslateReq(BaseModel):
    text: str = Field(min_length=1, max_length=12000)
    target_language: str = "hi-IN"
    source_language: str = "auto"
    style: Literal["colloquial", "formal"] = "colloquial"


class ExportReq(BaseModel):
    format: Literal["html", "pdf", "docx", "csv", "md"] = "html"
    from_artifact: Literal["custom", "summary", "flashcards", "quiz", "chat"] = "custom"
    language: str = "en-IN"
    focus_prompt: str = Field(default="", max_length=600)
    source_ids: Optional[list[str]] = None


@router.get("")
async def api_list_spaces():
    return {"spaces": list_spaces()}


@router.post("")
async def api_create_space(req: CreateSpaceReq):
    return create_space(name=req.name, description=req.description, accent=req.accent)


@router.get("/audio/{audio_file}")
async def api_get_audio_legacy(audio_file: str):
    path = get_audio_path(audio_file)
    if not path:
        raise HTTPException(status_code=404, detail="Audio file not found.")
    return FileResponse(str(path), media_type="audio/wav", filename=path.name)


@router.get("/{space_id}/audio/{audio_file}")
async def api_get_space_audio(space_id: str, audio_file: str):
    path = get_space_audio_path(space_id, audio_file)
    if not path:
        raise HTTPException(status_code=404, detail="Audio file not found.")
    return FileResponse(str(path), media_type="audio/wav", filename=path.name)


@router.delete("/{space_id}/audio/{record_id}")
async def api_delete_space_audio(space_id: str, record_id: str):
    if not delete_space_audio(space_id, record_id):
        raise HTTPException(status_code=404, detail="Episode not found.")
    return {"ok": True}


@router.get("/{space_id}")
async def api_get_space(space_id: str):
    space = get_space(space_id)
    if not space:
        raise HTTPException(status_code=404, detail="Space not found.")
    return space


@router.patch("/{space_id}")
async def api_update_space(space_id: str, req: RenameSpaceReq):
    space = get_space(space_id)
    if not space:
        raise HTTPException(status_code=404, detail="Space not found.")
    if req.name is not None:
        space["name"] = req.name.strip()
    if req.description is not None:
        space["description"] = req.description.strip()
    if req.default_language is not None:
        space["default_language"] = req.default_language
    update_space(space_id, space)
    return space


@router.delete("/{space_id}")
async def api_delete_space(space_id: str):
    if not delete_space(space_id):
        raise HTTPException(status_code=404, detail="Space not found.")
    return {"ok": True}


@router.post("/{space_id}/sources/upload")
async def api_upload_source(
    space_id: str,
    file: UploadFile = File(...),
    language: str = Form(default="en-IN"),
):
    name = file.filename or "document.pdf"
    if not name.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Please upload a PDF file.")
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(data) > MAX_PDF_BYTES:
        raise HTTPException(status_code=413, detail="PDF exceeds 25 MB limit.")
    try:
        return await service.ingest_pdf_into_space(space_id, name, data, language=language)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/{space_id}/sources/{source_id}/text")
async def api_source_text(space_id: str, source_id: str):
    space = get_space(space_id)
    if not space:
        raise HTTPException(status_code=404, detail="Space not found.")
    match = next((s for s in (space.get("sources") or []) if s["id"] == source_id), None)
    if not match:
        raise HTTPException(status_code=404, detail="Source not found.")
    return {
        "filename": match["filename"],
        "text": get_space_source_text(space_id, source_id)[:40000],
        "has_pdf": get_space_source_pdf_path(space_id, source_id) is not None,
        "pdf_url": f"/api/spaces/{space_id}/sources/{source_id}/pdf",
    }


@router.get("/{space_id}/sources/{source_id}/pdf")
async def api_source_pdf(space_id: str, source_id: str):
    pdf_path = get_space_source_pdf_path(space_id, source_id)
    if not pdf_path:
        raise HTTPException(status_code=404, detail="PDF file not found.")
    return FileResponse(
        str(pdf_path),
        media_type="application/pdf",
        headers={"Content-Disposition": "inline"},
    )


@router.patch("/{space_id}/sources/{source_id}")
async def api_toggle_source(space_id: str, source_id: str, req: ToggleSourceReq):
    entry = toggle_source_in_space(space_id, source_id, req.enabled)
    if not entry:
        raise HTTPException(status_code=404, detail="Source not found.")
    return entry


@router.delete("/{space_id}/sources/{source_id}")
async def api_delete_source(space_id: str, source_id: str):
    if not delete_source_from_space(space_id, source_id):
        raise HTTPException(status_code=404, detail="Source not found.")
    return {"ok": True}


@router.delete("/{space_id}/chat")
async def api_clear_chat(space_id: str):
    space = get_space(space_id)
    if not space:
        raise HTTPException(status_code=404, detail="Space not found.")
    space["chat_history"] = []
    update_space(space_id, space)
    return {"ok": True}


@router.post("/{space_id}/chat")
async def api_chat(space_id: str, req: ChatReq):
    try:
        return await service.chat_in_space(
            space_id, req.question, language=req.language, source_ids=req.source_ids
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/{space_id}/summary")
async def api_summary(space_id: str, req: SummaryReq):
    try:
        return await service.generate_space_summary(
            space_id,
            length=req.length,
            language=req.language,
            focus_prompt=req.focus_prompt,
            source_ids=req.source_ids,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/{space_id}/audio")
async def api_audio(space_id: str, req: AudioReq):
    try:
        return await service.generate_space_audio(
            space_id,
            audio_format=req.format,
            length=req.length,
            language=req.language,
            focus_prompt=req.focus_prompt,
            speaker=req.speaker,
            source_ids=req.source_ids,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/{space_id}/infographic")
async def api_infographic(space_id: str, req: InfographicReq):
    try:
        return await service.generate_space_infographic(
            space_id, language=req.language, source_ids=req.source_ids
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/{space_id}/quiz")
async def api_quiz(space_id: str, req: QuizReq):
    try:
        return await service.generate_space_quiz(
            space_id,
            language=req.language,
            num_questions=req.num_questions,
            source_ids=req.source_ids,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/{space_id}/flashcards")
async def api_flashcards(space_id: str, req: FlashcardsReq):
    try:
        return await service.generate_space_flashcards(
            space_id,
            language=req.language,
            num_cards=req.num_cards,
            focus_prompt=req.focus_prompt,
            source_ids=req.source_ids,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/{space_id}/exports")
async def api_create_export(space_id: str, req: ExportReq):
    try:
        return await service.generate_space_export(
            space_id,
            file_format=req.format,
            from_artifact=req.from_artifact,
            language=req.language,
            focus_prompt=req.focus_prompt,
            source_ids=req.source_ids,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


_EXPORT_MIME = {
    ".html": "text/html; charset=utf-8",
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".csv": "text/csv; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
}


@router.get("/{space_id}/exports/{filename}")
async def api_download_export(space_id: str, filename: str, inline: bool = False):
    path = get_space_export_path(space_id, filename)
    if not path:
        raise HTTPException(status_code=404, detail="Export file not found.")
    mime = _EXPORT_MIME.get(path.suffix.lower(), "application/octet-stream")
    disposition = "inline" if inline else "attachment"
    return FileResponse(
        str(path),
        media_type=mime,
        headers={"Content-Disposition": f'{disposition}; filename="{path.name}"'},
    )


@router.delete("/{space_id}/exports/{record_id}")
async def api_delete_export(space_id: str, record_id: str):
    if not delete_space_export(space_id, record_id):
        raise HTTPException(status_code=404, detail="Export not found.")
    return {"ok": True}


@router.post("/{space_id}/translate")
async def api_translate_in_space(space_id: str, req: TranslateReq):
    if not get_space(space_id):
        raise HTTPException(status_code=404, detail="Space not found.")
    try:
        translated, model_used = await translate_text(
            req.text,
            target_language_code=req.target_language,
            source_language_code=req.source_language,
            style=req.style,
        )
        return {
            "translated_text": translated,
            "target_language": req.target_language,
            "model": model_used,
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/{space_id}/voice-turn")
async def api_voice_turn(
    space_id: str,
    file: UploadFile = File(...),
    language: str = Form(default="auto"),
    speaker: str = Form(default="auto"),
    source_ids: str = Form(default=""),
):
    audio_bytes = await file.read()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Empty audio clip.")
    if len(audio_bytes) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Audio clip too large.")

    parsed_ids = [s.strip() for s in source_ids.split(",") if s.strip()] if source_ids else None
    try:
        return await service.voice_turn_in_space(
            space_id=space_id,
            audio_bytes=audio_bytes,
            filename=file.filename or "speech.wav",
            content_type=file.content_type or "audio/wav",
            language=language,
            speaker=speaker,
            source_ids=parsed_ids,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
