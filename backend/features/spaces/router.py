"""API routes for Bodhi Parikshan / Spaces (/api/spaces) — per-user isolated with Supabase sync & local fallback."""
from __future__ import annotations

import asyncio
import logging
from typing import Literal, Optional

from fastapi import APIRouter, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from backend.core.sarvam_client import translate_text
from backend.core.storage import (
    create_space,
    delete_source_from_space,
    delete_space,
    delete_space_audio,
    delete_space_export,
    get_space,
    get_space_audio_path,
    get_space_export_path,
    get_space_source_pdf_path,
    get_space_source_text,
    list_spaces,
    restore_space_from_remote,
    toggle_source_in_space,
    update_space,
)
from backend.core.supabase_client import require_user_id
from backend.core.supabase_sync import (
    delete_space_from_supabase,
    fetch_remote_user_spaces,
    sync_file_to_supabase,
    sync_source_text_to_supabase,
    sync_space_to_supabase,
)
from backend.features.spaces import exam_mode, service
from backend.security.errors import internal_error
from backend.security.guard import guard_input, limit_paid_request
from backend.security.uploads import MAX_BYTES, check_audio_duration, check_upload

router = APIRouter(prefix="/api/spaces", tags=["spaces"])
logger = logging.getLogger("bodhi.spaces")
LanguageCode = Literal[
    "en-IN", "hi-IN", "bn-IN", "ta-IN", "te-IN", "mr-IN",
    "gu-IN", "kn-IN", "ml-IN", "pa-IN", "od-IN",
]
ExamQuestionType = Literal[
    "MCQ", "Short Answer", "Long Answer", "Numerical Problems",
    "Derivations / Proofs", "Case Study", "True/False",
    "Fill in the Blanks", "Coding / Algorithm",
]
VoiceLanguage = Literal[
    "auto", "en-IN", "hi-IN", "bn-IN", "ta-IN", "te-IN",
    "mr-IN", "gu-IN", "kn-IN", "ml-IN", "pa-IN", "od-IN",
]

_EXPORT_MIME = {
    ".html": "text/html; charset=utf-8",
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".csv": "text/csv; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
}


async def _require_owned_space(
    space_id: str,
    authorization: Optional[str],
) -> tuple[Optional[str], dict]:
    uid = await require_user_id(authorization)
    space = get_space(space_id, user_id=uid)
    if not space:
        raise HTTPException(status_code=404, detail="Space not found.")
    return uid, space


def _selected_source_context(
    space_id: str,
    space: dict,
    source_ids: Optional[list[str]] = None,
) -> str:
    sources = space.get("sources") or []
    if source_ids is None:
        selected = [source for source in sources if source.get("enabled", True)]
    else:
        available_ids = {source.get("id") for source in sources}
        if any(source_id not in available_ids for source_id in source_ids):
            raise HTTPException(status_code=400, detail="Selected study document not found.")
        selected = [source for source in sources if source.get("id") in source_ids]
    chunks: list[str] = []
    remaining = 6000
    for source in selected:
        chunk = get_space_source_text(space_id, source["id"]).strip()
        if chunk:
            chunks.append(chunk[:remaining])
            remaining -= min(len(chunk), remaining)
            if remaining <= 0:
                break
    return "\n\n".join(chunks)


def _require_source_context(
    space_id: str,
    space: dict,
    source_ids: Optional[list[str]] = None,
) -> str:
    context = _selected_source_context(space_id, space, source_ids)
    if not context:
        raise HTTPException(
            status_code=400,
            detail="Upload and select at least one study document to continue.",
        )
    return context


async def _guard_pariksha_input(
    request: Request,
    user_id: Optional[str],
    space_id: str,
    space: dict,
    raw: str,
    source_ids: Optional[list[str]] = None,
) -> tuple[str, str]:
    context = _require_source_context(space_id, space, source_ids)
    has_user_input = bool(raw.strip())
    input_text = raw.strip() or "Create study materials from the selected source."
    normalized = await guard_input(
        request,
        user_id,
        "pariksha_content",
        input_text,
        context=context[:1000],
    )
    return (normalized if has_user_input else ""), context


async def _mirror_space(space_id: str, uid: Optional[str]) -> None:
    if not uid:
        return
    latest = get_space(space_id, user_id=uid)
    if latest:
        await sync_space_to_supabase(latest, uid)


class CreateSpaceReq(BaseModel):
    name: str = Field(min_length=3, max_length=50)
    description: str = Field(default="", max_length=200)
    accent: str = Field(default="", pattern=r"^(#[0-9A-Fa-f]{6})?$")


class RenameSpaceReq(BaseModel):
    name: Optional[str] = Field(default=None, min_length=3, max_length=50)
    description: Optional[str] = Field(default=None, max_length=200)
    default_language: Optional[LanguageCode] = None


class ToggleSourceReq(BaseModel):
    enabled: bool


class ChatReq(BaseModel):
    question: str = Field(min_length=3, max_length=300)
    language: LanguageCode = "en-IN"
    source_ids: Optional[list[str]] = Field(default=None, max_length=50)


class SummaryReq(BaseModel):
    length: Literal["short", "medium", "long"] = "medium"
    language: LanguageCode = "en-IN"
    focus_prompt: str = Field(default="", max_length=600)
    source_ids: Optional[list[str]] = Field(default=None, max_length=50)


class AudioReq(BaseModel):
    format: Literal["brief", "extensive", "conversation"] = "brief"
    length: Literal["short", "medium", "long"] = "short"
    language: LanguageCode = "hi-IN"
    focus_prompt: str = Field(default="", max_length=600)
    speaker: str = "auto"
    source_ids: Optional[list[str]] = Field(default=None, max_length=50)


class InfographicReq(BaseModel):
    language: LanguageCode = "en-IN"
    source_ids: Optional[list[str]] = Field(default=None, max_length=50)


class QuizReq(BaseModel):
    language: LanguageCode = "en-IN"
    num_questions: int = Field(default=5, ge=3, le=10)
    source_ids: Optional[list[str]] = Field(default=None, max_length=50)


class FlashcardsReq(BaseModel):
    language: LanguageCode = "en-IN"
    num_cards: int = Field(default=8, ge=4, le=20)
    focus_prompt: str = Field(default="", max_length=600)
    source_ids: Optional[list[str]] = Field(default=None, max_length=50)


class TranslateReq(BaseModel):
    text: str = Field(min_length=1, max_length=6000)
    target_language: LanguageCode = "hi-IN"
    source_language: Literal["auto", "en-IN", "hi-IN", "bn-IN", "ta-IN", "te-IN", "mr-IN", "gu-IN", "kn-IN", "ml-IN", "pa-IN", "od-IN"] = "auto"
    style: Literal["colloquial", "formal"] = "colloquial"


class ExportReq(BaseModel):
    format: Literal["html", "pdf", "docx", "csv", "md"] = "html"
    from_artifact: Literal["custom", "summary", "flashcards", "quiz", "chat"] = "custom"
    language: LanguageCode = "en-IN"
    focus_prompt: str = Field(default="", max_length=600)
    source_ids: Optional[list[str]] = Field(default=None, max_length=50)


class ExamGenerateReq(BaseModel):
    task: Literal["explain", "formulas", "summary", "quiz", "paper"] = "explain"
    topic_or_syllabus: str = Field(default="", max_length=4499)
    language: LanguageCode = "en-IN"
    difficulty: Literal["easy", "medium", "hard", "mixed"] = "mixed"
    marks: Optional[int] = Field(default=50, ge=5, le=500)
    duration: str = Field(
        default="90 mins",
        max_length=60,
        pattern=r"^\s*\d{1,3}\s*(?:min(?:ute)?s?|hrs?|hours?)(?:\s+\d{1,3}\s*(?:min(?:ute)?s?|hrs?|hours?))?\s*$",
    )
    similarity: Literal["same_pattern_new_questions", "same_topics_similar", "mixed_variation"] = "same_pattern_new_questions"
    pattern_notes: str = Field(default="", max_length=1500)
    question_types: list[ExamQuestionType] = Field(default_factory=list, max_length=9)
    num_questions: int = Field(default=6, ge=3, le=12)
    include_answers: bool = True
    source_ids: Optional[list[str]] = Field(default=None, max_length=50)


class ExamExportReq(BaseModel):
    format: Literal["pdf", "html"] = "html"


@router.get("")
async def api_list_spaces(authorization: Optional[str] = Header(default=None)):
    uid = await require_user_id(authorization)
    if uid:
        local_ids = {s["id"] for s in list_spaces(user_id=uid)}
        for remote in await fetch_remote_user_spaces(uid):
            if remote.get("id") not in local_ids:
                restore_space_from_remote(remote, uid)
    return {"spaces": list_spaces(user_id=uid)}


@router.post("")
async def api_create_space(
    request: Request,
    req: CreateSpaceReq,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    normalized_name = await guard_input(request, uid, "pariksha", req.name)
    limit_paid_request(request, uid)
    space = create_space(
        name=normalized_name,
        description=req.description,
        accent=req.accent,
        owner_id=uid or "guest",
    )
    if uid:
        await sync_space_to_supabase(space, uid)
    return space


@router.get("/{space_id}/audio/{audio_file}")
async def api_get_space_audio(
    space_id: str,
    audio_file: str,
    authorization: Optional[str] = Header(default=None),
):
    await _require_owned_space(space_id, authorization)
    path = get_space_audio_path(space_id, audio_file)
    if not path:
        raise HTTPException(status_code=404, detail="Audio file not found.")
    return FileResponse(str(path), media_type="audio/wav", filename=path.name)


@router.delete("/{space_id}/audio/{record_id}")
async def api_delete_space_audio(
    space_id: str,
    record_id: str,
    authorization: Optional[str] = Header(default=None),
):
    uid, _ = await _require_owned_space(space_id, authorization)
    if not delete_space_audio(space_id, record_id):
        raise HTTPException(status_code=404, detail="Episode not found.")
    await _mirror_space(space_id, uid)
    return {"ok": True}


@router.get("/{space_id}")
async def api_get_space(space_id: str, authorization: Optional[str] = Header(default=None)):
    _, space = await _require_owned_space(space_id, authorization)
    return space


@router.patch("/{space_id}")
async def api_update_space(
    request: Request,
    space_id: str,
    req: RenameSpaceReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, space = await _require_owned_space(space_id, authorization)
    if req.name is not None:
        space["name"] = await guard_input(request, uid, "pariksha", req.name)
    if req.description is not None:
        space["description"] = req.description.strip()
    if req.default_language is not None:
        space["default_language"] = req.default_language
    update_space(space_id, space)
    if uid:
        await sync_space_to_supabase(space, uid)
    return space


@router.delete("/{space_id}")
async def api_delete_space(space_id: str, authorization: Optional[str] = Header(default=None)):
    uid, _ = await _require_owned_space(space_id, authorization)
    if not delete_space(space_id):
        raise HTTPException(status_code=404, detail="Space not found.")
    if uid:
        await delete_space_from_supabase(space_id, uid)
    return {"ok": True}


@router.post("/{space_id}/sources/upload")
async def api_upload_source(
    request: Request,
    space_id: str,
    file: UploadFile = File(...),
    language: LanguageCode = Form(default="en-IN"),
    authorization: Optional[str] = Header(default=None),
):
    uid, _ = await _require_owned_space(space_id, authorization)
    limit_paid_request(request, uid)
    data = await file.read(MAX_BYTES + 1)
    try:
        checked = await asyncio.to_thread(
            check_upload, data, file.filename or "study-material.pdf"
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail="Invalid study document. Upload an unlocked PDF, DOCX, or UTF-8 TXT under 10 MB.",
        ) from exc
    try:
        if checked.extension == ".pdf":
            src_entry = await service.ingest_pdf_into_space(
                space_id,
                checked.filename,
                data,
                language=language,
            )
        else:
            src_entry = service.ingest_text_document_into_space(
                space_id=space_id,
                filename=checked.filename,
                file_bytes=data,
                extracted_text=checked.text or "",
                page_count=checked.page_count,
                detected_language=checked.detected_language,
                file_extension=checked.extension,
            )
        if uid and isinstance(src_entry, dict) and src_entry.get("id"):
            await _mirror_space(space_id, uid)
            txt = get_space_source_text(space_id, src_entry["id"])
            await sync_source_text_to_supabase(space_id, src_entry["id"], uid, checked.filename, txt)
            await sync_file_to_supabase(
                file_id=f"src_{src_entry['id']}",
                space_id=space_id,
                user_id=uid,
                kind="source_document",
                filename=f"{src_entry['id']}{checked.extension}",
                data=data,
                mime_type=checked.mime_type,
            )
        return src_entry
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Space not found.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Could not process this study document.") from exc
    except Exception as exc:
        raise internal_error(logger, "Source upload", exc) from exc


@router.get("/{space_id}/sources/{source_id}/text")
async def api_source_text(
    space_id: str,
    source_id: str,
    authorization: Optional[str] = Header(default=None),
):
    _, space = await _require_owned_space(space_id, authorization)
    match = next((s for s in (space.get("sources") or []) if s["id"] == source_id), None)
    if not match:
        raise HTTPException(status_code=404, detail="Source not found.")
    return {
        "filename": match["filename"],
        "file_type": match.get("file_type", "pdf"),
        "text": get_space_source_text(space_id, source_id)[:40000],
        "has_pdf": get_space_source_pdf_path(space_id, source_id) is not None,
        "pdf_url": f"/api/spaces/{space_id}/sources/{source_id}/pdf"
        if match.get("file_type", "pdf") == "pdf"
        else None,
    }


@router.get("/{space_id}/sources/{source_id}/pdf")
async def api_source_pdf(
    space_id: str,
    source_id: str,
    authorization: Optional[str] = Header(default=None),
):
    await _require_owned_space(space_id, authorization)
    pdf_path = get_space_source_pdf_path(space_id, source_id)
    if not pdf_path:
        raise HTTPException(status_code=404, detail="PDF file not found.")
    return FileResponse(
        str(pdf_path),
        media_type="application/pdf",
        headers={"Content-Disposition": "inline"},
    )


@router.patch("/{space_id}/sources/{source_id}")
async def api_toggle_source(
    space_id: str,
    source_id: str,
    req: ToggleSourceReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, _ = await _require_owned_space(space_id, authorization)
    entry = toggle_source_in_space(space_id, source_id, req.enabled)
    if not entry:
        raise HTTPException(status_code=404, detail="Source not found.")
    await _mirror_space(space_id, uid)
    return entry


@router.delete("/{space_id}/sources/{source_id}")
async def api_delete_source(
    space_id: str,
    source_id: str,
    authorization: Optional[str] = Header(default=None),
):
    uid, _ = await _require_owned_space(space_id, authorization)
    if not delete_source_from_space(space_id, source_id):
        raise HTTPException(status_code=404, detail="Source not found.")
    await _mirror_space(space_id, uid)
    return {"ok": True}


@router.delete("/{space_id}/chat")
async def api_clear_chat(space_id: str, authorization: Optional[str] = Header(default=None)):
    uid, space = await _require_owned_space(space_id, authorization)
    space["chat_history"] = []
    update_space(space_id, space)
    if uid:
        await sync_space_to_supabase(space, uid)
    return {"ok": True}


@router.post("/{space_id}/chat")
async def api_chat(
    request: Request,
    space_id: str,
    req: ChatReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, space = await _require_owned_space(space_id, authorization)
    question, _ = await _guard_pariksha_input(
        request, uid, space_id, space, req.question, req.source_ids
    )
    try:
        res = await service.chat_in_space(
            space_id, question, language=req.language, source_ids=req.source_ids
        )
        await _mirror_space(space_id, uid)
        return res
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Space or source not found.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid study request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Space chat", exc) from exc


@router.post("/{space_id}/summary")
async def api_summary(
    request: Request,
    space_id: str,
    req: SummaryReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, space = await _require_owned_space(space_id, authorization)
    focus_prompt, _ = await _guard_pariksha_input(
        request, uid, space_id, space, req.focus_prompt, req.source_ids
    )
    try:
        res = await service.generate_space_summary(
            space_id,
            length=req.length,
            language=req.language,
            focus_prompt=focus_prompt,
            source_ids=req.source_ids,
        )
        await _mirror_space(space_id, uid)
        return res
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Space or source not found.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid study request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Space summary", exc) from exc


@router.post("/{space_id}/audio")
async def api_audio(
    request: Request,
    space_id: str,
    req: AudioReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, space = await _require_owned_space(space_id, authorization)
    focus_prompt, _ = await _guard_pariksha_input(
        request, uid, space_id, space, req.focus_prompt, req.source_ids
    )
    try:
        res = await service.generate_space_audio(
            space_id,
            audio_format=req.format,
            length=req.length,
            language=req.language,
            focus_prompt=focus_prompt,
            speaker=req.speaker,
            source_ids=req.source_ids,
        )
        if uid:
            await _mirror_space(space_id, uid)
            af = res.get("audio_file") if isinstance(res, dict) else None
            if af:
                p = get_space_audio_path(space_id, af)
                if p and p.exists():
                    await sync_file_to_supabase(
                        file_id=f"aud_{res.get('id', af)}",
                        space_id=space_id,
                        user_id=uid,
                        kind="audio",
                        filename=p.name,
                        data=p.read_bytes(),
                        mime_type="audio/wav",
                    )
        return res
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Space or source not found.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid study request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Space audio generation", exc) from exc


@router.post("/{space_id}/infographic")
async def api_infographic(
    request: Request,
    space_id: str,
    req: InfographicReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, space = await _require_owned_space(space_id, authorization)
    _, _ = await _guard_pariksha_input(
        request, uid, space_id, space, "", req.source_ids
    )
    try:
        res = await service.generate_space_infographic(
            space_id, language=req.language, source_ids=req.source_ids
        )
        await _mirror_space(space_id, uid)
        return res
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Space or source not found.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid study request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Space infographic generation", exc) from exc


@router.post("/{space_id}/quiz")
async def api_quiz(
    request: Request,
    space_id: str,
    req: QuizReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, space = await _require_owned_space(space_id, authorization)
    _, _ = await _guard_pariksha_input(
        request, uid, space_id, space, "", req.source_ids
    )
    try:
        res = await service.generate_space_quiz(
            space_id,
            language=req.language,
            num_questions=req.num_questions,
            source_ids=req.source_ids,
        )
        await _mirror_space(space_id, uid)
        return res
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Space or source not found.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid study request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Space quiz generation", exc) from exc


@router.post("/{space_id}/flashcards")
async def api_flashcards(
    request: Request,
    space_id: str,
    req: FlashcardsReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, space = await _require_owned_space(space_id, authorization)
    focus_prompt, _ = await _guard_pariksha_input(
        request, uid, space_id, space, req.focus_prompt, req.source_ids
    )
    try:
        res = await service.generate_space_flashcards(
            space_id,
            language=req.language,
            num_cards=req.num_cards,
            focus_prompt=focus_prompt,
            source_ids=req.source_ids,
        )
        await _mirror_space(space_id, uid)
        return res
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Space or source not found.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid study request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Space flashcard generation", exc) from exc


@router.post("/{space_id}/export")
async def api_export(
    request: Request,
    space_id: str,
    req: ExportReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, space = await _require_owned_space(space_id, authorization)
    focus_prompt, _ = await _guard_pariksha_input(
        request, uid, space_id, space, req.focus_prompt, req.source_ids
    )
    try:
        res = await service.generate_space_export(
            space_id,
            fmt=req.format,
            from_artifact=req.from_artifact,
            language=req.language,
            focus_prompt=focus_prompt,
            source_ids=req.source_ids,
        )
        if uid and isinstance(res, dict) and res.get("stored_name"):
            await _mirror_space(space_id, uid)
            ep = get_space_export_path(space_id, res["stored_name"])
            if ep and ep.exists():
                await sync_file_to_supabase(
                    file_id=res.get("id", res["stored_name"]),
                    space_id=space_id,
                    user_id=uid,
                    kind="export",
                    filename=ep.name,
                    data=ep.read_bytes(),
                    mime_type=_EXPORT_MIME.get(ep.suffix.lower(), "application/octet-stream"),
                )
        return res
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Space or source not found.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid study request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Space export generation", exc) from exc


@router.get("/{space_id}/exports/{filename}")
async def api_download_export(
    space_id: str,
    filename: str,
    authorization: Optional[str] = Header(default=None),
):
    await _require_owned_space(space_id, authorization)
    path = get_space_export_path(space_id, filename)
    if not path:
        raise HTTPException(status_code=404, detail="Export file not found.")
    mime = _EXPORT_MIME.get(path.suffix.lower(), "application/octet-stream")
    return FileResponse(
        str(path),
        media_type=mime,
        headers={"Content-Disposition": f'attachment; filename="{path.name}"'},
    )


@router.delete("/{space_id}/exports/{record_id}")
async def api_delete_export(
    space_id: str,
    record_id: str,
    authorization: Optional[str] = Header(default=None),
):
    uid, _ = await _require_owned_space(space_id, authorization)
    if not delete_space_export(space_id, record_id):
        raise HTTPException(status_code=404, detail="Export not found.")
    await _mirror_space(space_id, uid)
    return {"ok": True}


@router.post("/{space_id}/translate")
async def api_translate_in_space(
    request: Request,
    space_id: str,
    req: TranslateReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, space = await _require_owned_space(space_id, authorization)
    text, _ = await _guard_pariksha_input(
        request, uid, space_id, space, req.text
    )
    try:
        translated, model_used = await translate_text(
            text,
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
        raise internal_error(logger, "Space translation", exc) from exc


@router.post("/{space_id}/voice-turn")
async def api_voice_turn(
    request: Request,
    space_id: str,
    file: UploadFile = File(...),
    language: VoiceLanguage = Form(default="auto"),
    speaker: str = Form(default="auto"),
    source_ids: str = Form(default=""),
    authorization: Optional[str] = Header(default=None),
):
    uid, space = await _require_owned_space(space_id, authorization)
    audio_bytes = await file.read(MAX_BYTES + 1)
    try:
        check_audio_duration(audio_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid audio upload.") from exc
    limit_paid_request(request, uid)

    parsed_ids = [s.strip() for s in source_ids.split(",") if s.strip()] if source_ids else None
    source_context = _require_source_context(space_id, space, parsed_ids)

    async def guard_transcript(transcript: str) -> str:
        return await guard_input(
            request,
            uid,
            "pariksha_content",
            transcript,
            context=source_context[:1000],
        )

    try:
        res = await service.voice_turn_in_space(
            space_id=space_id,
            audio_bytes=audio_bytes,
            filename=file.filename or "speech.wav",
            content_type=file.content_type or "audio/wav",
            language=language,
            speaker=speaker,
            source_ids=parsed_ids,
            input_guard=guard_transcript,
        )
        await _mirror_space(space_id, uid)
        return res
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Space or source not found.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid voice request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Space voice turn", exc) from exc


# ---------------------------------------------------------------------------
# Exam Mode Study Buddy (works WITH or WITHOUT PDF sources!)
# ---------------------------------------------------------------------------
@router.post("/{space_id}/exam/generate")
async def api_exam_generate(
    request: Request,
    space_id: str,
    req: ExamGenerateReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, space = await _require_owned_space(space_id, authorization)
    exam_request = "\n".join(
        value for value in (req.topic_or_syllabus.strip(), req.pattern_notes.strip()) if value
    )
    topic, _ = await _guard_pariksha_input(
        request,
        uid,
        space_id,
        space,
        exam_request,
        req.source_ids,
    )
    limit_paid_request(request, uid)
    raw_pattern = (req.pattern_notes or "").strip()
    safe_pattern = await guard_input(request, uid, "parikshan", raw_pattern) if raw_pattern else ""
    try:
        res = await exam_mode.generate_exam_pack(
            space_id=space_id,
            task=req.task,
            topic_or_syllabus=topic,
            language=req.language,
            difficulty=req.difficulty,
            marks=req.marks,
            duration=req.duration,
            similarity=req.similarity,
            pattern_notes=safe_pattern,
            question_types=req.question_types,
            num_questions=req.num_questions,
            include_answers=req.include_answers,
            source_ids=req.source_ids,
        )
        await _mirror_space(space_id, uid)
        return res
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Space or source not found.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid exam request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Exam content generation", exc) from exc


@router.post("/{space_id}/exam/{pack_id}/export")
async def api_exam_export(
    request: Request,
    space_id: str,
    pack_id: str,
    req: ExamExportReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, _ = await _require_owned_space(space_id, authorization)
    limit_paid_request(request, uid)
    try:
        res = exam_mode.export_exam_pack(space_id=space_id, pack_id=pack_id, fmt=req.format)
        if uid and isinstance(res, dict) and res.get("stored_name"):
            await _mirror_space(space_id, uid)
            ep = get_space_export_path(space_id, res["stored_name"])
            if ep and ep.exists():
                await sync_file_to_supabase(
                    file_id=res.get("id", res["stored_name"]),
                    space_id=space_id,
                    user_id=uid,
                    kind="export",
                    filename=ep.name,
                    data=ep.read_bytes(),
                    mime_type=_EXPORT_MIME.get(ep.suffix.lower(), "application/octet-stream"),
                )
        return res
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Exam pack not found.") from exc
    except Exception as exc:
        raise internal_error(logger, "Exam export generation", exc) from exc


@router.delete("/{space_id}/exam/{pack_id}")
async def api_exam_delete(
    space_id: str,
    pack_id: str,
    authorization: Optional[str] = Header(default=None),
):
    uid, _ = await _require_owned_space(space_id, authorization)
    if not exam_mode.delete_exam_pack(space_id, pack_id):
        raise HTTPException(status_code=404, detail="Exam pack not found.")
    await _mirror_space(space_id, uid)
    return {"ok": True}


class ExamAttemptReq(BaseModel):
    answers: dict[str, int] = Field(default_factory=dict)


@router.patch("/{space_id}/exam/{pack_id}/attempt")
async def api_exam_save_attempt(
    space_id: str,
    pack_id: str,
    req: ExamAttemptReq,
    authorization: Optional[str] = Header(default=None),
):
    uid, space = await _require_owned_space(space_id, authorization)
    packs = (space.get("artifacts") or {}).get("exam_packs") or []
    target = next((p for p in packs if p.get("id") == pack_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="Exam pack not found.")
    target["user_answers"] = {str(k): int(v) for k, v in (req.answers or {}).items()}
    update_space(space_id, space)
    await _mirror_space(space_id, uid)
    return {"ok": True, "user_answers": target["user_answers"]}
