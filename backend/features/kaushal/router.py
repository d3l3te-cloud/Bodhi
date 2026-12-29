"""API routes for Phase 2: Kaushal (कौशल — Technology & Skills)."""
from __future__ import annotations

from typing import Literal, Optional

import logging
from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel, Field

from backend.core.supabase_client import require_user_id
from backend.features.kaushal import service
from backend.security.errors import internal_error
from backend.security.guard import guard_input, limit_paid_request

router = APIRouter(prefix="/api/kaushal", tags=["kaushal"])
logger = logging.getLogger("bodhi.kaushal")


class GenerateStackReq(BaseModel):
    stack_name: str = Field(min_length=2, max_length=60)
    level: Literal["beginner", "intermediate"] = "beginner"
    language: Literal[
        "en-IN", "hi-IN", "bn-IN", "ta-IN", "te-IN", "mr-IN",
        "gu-IN", "kn-IN", "ml-IN", "pa-IN", "od-IN",
    ] = "en-IN"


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
    request: Request,
    req: GenerateStackReq,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    stack_name = await guard_input(request, uid, "kaushal", req.stack_name)
    limit_paid_request(request, uid)
    try:
        stack = await service.get_or_generate_stack(
            stack_name=stack_name,
            level=req.level,
            language=req.language,
            user_id=uid,
        )
        progress = await service.get_user_progress(stack["slug"], uid)
        return {"stack": stack, "progress": progress}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid skill request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Skill course generation", exc) from exc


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
    request: Request,
    slug: str,
    module_index: int,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    limit_paid_request(request, uid)
    try:
        return await service.get_or_generate_module(slug, module_index, user_id=uid)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Skill stack not found.") from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="Module access denied.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid module request.") from exc
    except Exception as exc:
        raise internal_error(logger, "Module generation", exc) from exc


@router.post("/stacks/{slug}/final/generate")
async def api_generate_final(
    request: Request,
    slug: str,
    authorization: Optional[str] = Header(default=None),
):
    uid = await require_user_id(authorization)
    limit_paid_request(request, uid)
    try:
        return await service.get_or_generate_final_test(slug, user_id=uid)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Skill stack not found.") from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="Final test access denied.") from exc
    except Exception as exc:
        raise internal_error(logger, "Final test generation", exc) from exc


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
        raise HTTPException(status_code=404, detail="Skill stack not found.") from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="Quiz access denied.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid quiz submission.") from exc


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
        raise HTTPException(status_code=404, detail="Skill stack not found.") from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="Final test access denied.") from exc


@router.get("/verify/{cert_id}")
async def api_verify_cert(cert_id: str):
    cert = await service.verify_certificate(cert_id)
    if not cert:
        raise HTTPException(status_code=404, detail="Certificate ID not found.")
    return cert


@router.get("/certificates/{cert_id}/view")
async def api_view_certificate_html(cert_id: str, autoprint: bool = False):
    """Serve the standalone A4 landscape certificate HTML for clean printing."""
    from fastapi.responses import HTMLResponse

    cert = await service.verify_certificate(cert_id)
    if not cert:
        raise HTTPException(status_code=404, detail="Certificate not found.")
    html_text = service.build_certificate_html(cert).decode("utf-8", errors="replace")
    if autoprint:
        print_script = (
            "<script>window.addEventListener('load',function(){"
            "setTimeout(function(){try{window.print();}catch(e){}},350);});</script>"
        )
        html_text = html_text.replace("</body>", f"{print_script}</body>")
    return HTMLResponse(content=html_text)


@router.get("/certificates/{cert_id}/pdf")
async def api_download_certificate_pdf(cert_id: str):
    """Download a crisp standalone A4 landscape vector PDF certificate."""
    from fastapi.responses import Response

    cert = await service.verify_certificate(cert_id)
    if not cert:
        raise HTTPException(status_code=404, detail="Certificate not found.")
    pdf_bytes = service.build_certificate_pdf(cert)
    filename = f"{cert['cert_id']}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
