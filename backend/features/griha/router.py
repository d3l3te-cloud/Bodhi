"""API routes for Phase 3: Griha (गृह — Home & Everyday Living)."""
from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from backend.core.supabase_client import require_user_id
from backend.features.griha import service

router = APIRouter(prefix="/api/griha", tags=["griha"])


class GuideReq(BaseModel):
    task_type: Literal["general", "recipe", "repair"] = "general"
    task_name: str = Field(min_length=2, max_length=140)
    details: str = Field(default="", max_length=500)
    hazard_flags: list[str] = Field(default_factory=list)
    language: str = "en-IN"


class ProgressReq(BaseModel):
    checked_steps: list[int] = Field(default_factory=list)
    completed: bool = False
    feedback: str = Field(default="", max_length=500)


@router.get("/guides")
async def api_list_guides(authorization: Optional[str] = Header(default=None)):
    await require_user_id(authorization)
    return {"guides": await service.list_cached_guides()}


@router.post("/guides")
async def api_get_or_generate_guide(
    req: GuideReq,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    try:
        return await service.get_or_generate_guide(
            task_type=req.task_type,
            task_name=req.task_name,
            details=req.details,
            hazard_flags=req.hazard_flags,
            language=req.language,
            user_id=uid,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/guides/{slug}")
async def api_get_guide(slug: str, authorization: Optional[str] = Header(default=None)):
    await require_user_id(authorization)
    guide = await service._load_cached_guide(slug)
    if not guide:
        raise HTTPException(status_code=404, detail="Guide not found.")
    return {"refused": False, "guide": guide, "cached": True}


@router.post("/guides/{slug}/progress")
async def api_save_progress(
    slug: str,
    req: ProgressReq,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    return await service.save_guide_progress(
        slug=slug,
        checked_steps=req.checked_steps,
        completed=req.completed,
        feedback=req.feedback,
        user_id=uid,
    )
