"""API routes for Phase 2: Kaushal (कौशल — Technology & Skills)."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from backend.core.supabase_client import require_user_id
from backend.features.kaushal import service

router = APIRouter(prefix="/api/kaushal", tags=["kaushal"])


class GenerateStackReq(BaseModel):
    stack_name: str = Field(min_length=2, max_length=100)
    level: str = "beginner"
    language: str = "en-IN"


class SubmitQuizReq(BaseModel):
    module_index: int = Field(ge=0, le=20)
    answers: list[int]


class SubmitFinalReq(BaseModel):
    answers: list[int]
    learner_name: str = Field(default="Learner", max_length=80)


@router.get("/stacks")
async def api_list_stacks(authorization: Optional[str] = Header(default=None)):
    await require_user_id(authorization)
    return {"stacks": await service.list_cached_stacks()}


@router.post("/stacks")
async def api_get_or_generate_stack(
    req: GenerateStackReq,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    try:
        stack = await service.get_or_generate_stack(
            stack_name=req.stack_name,
            level=req.level,
            language=req.language,
            user_id=uid,
        )
        progress = await service.get_user_progress(stack["slug"], uid)
        return {"stack": stack, "progress": progress}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/stacks/{slug}")
async def api_get_stack(slug: str, authorization: Optional[str] = Header(default=None)):
    uid = await require_user_id(authorization)
    stack = await service._load_cached_stack(slug)
    if not stack:
        raise HTTPException(status_code=404, detail="Skill stack not found.")
    progress = await service.get_user_progress(slug, uid)
    return {"stack": stack, "progress": progress}


@router.post("/stacks/{slug}/modules/{module_index}/generate")
async def api_generate_module(
    slug: str,
    module_index: int,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    try:
        return await service.get_or_generate_module(slug, module_index, user_id=uid)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/stacks/{slug}/final/generate")
async def api_generate_final(
    slug: str,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    try:
        return await service.get_or_generate_final_test(slug, user_id=uid)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/stacks/{slug}/quiz")
async def api_submit_quiz(
    slug: str,
    req: SubmitQuizReq,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    try:
        return await service.submit_module_quiz(slug, req.module_index, req.answers, user_id=uid)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/stacks/{slug}/final")
async def api_submit_final(
    slug: str,
    req: SubmitFinalReq,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    try:
        return await service.submit_final_test(slug, req.answers, req.learner_name, user_id=uid)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@router.get("/verify/{cert_id}")
async def api_verify_cert(cert_id: str):
    cert = await service.verify_certificate(cert_id)
    if not cert:
        raise HTTPException(status_code=404, detail="Certificate ID not found.")
    return cert
