"""Unified async Sarvam AI client shared across all Bodhi feature modules.

Integrates:
  - Sarvam Vision (Document AI PDF parse) + PyMuPDF/pypdf fallback
  - Sarvam 105B (chat completions, structured JSON generation)
  - Mayura (mayura:v1) — colloquial/code-mixed translation (<=1000 chars)
  - Sarvam Translate (sarvam-translate:v1) — formal/long-form translation (<=2000 chars)
  - Bulbul v4 Pro (bulbul:v4-pro) — expressive narration with 12 tags, <=500 chars chunking, 90s+ timeout
  - Bulbul v4 Flash (bulbul:v4-flash) — fast multi-speaker conversational audio
"""
from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import re
import time
import wave
import zipfile
from typing import Any, Optional

import httpx
from sarvamai import SarvamAI

from backend.core.config import (
    ALLOWED_VOICE_IDS,
    BULBUL_V4_VOICES,
    LANGUAGES,
    PRO_EMOTION_TAGS,
    PRO_SOUND_TAGS,
    get_sarvam_api_key,
    get_sarvam_chat_base,
    get_sarvam_llm_model,
)

logger = logging.getLogger("bodhi.sarvam")

SARVAM_API_ROOT = "https://api.sarvam.ai"


def _auth_headers(json_body: bool = True) -> dict[str, str]:
    key = get_sarvam_api_key()
    if not key or key.startswith("your_"):
        raise RuntimeError("SARVAM_API_KEY is not configured in .env")
    headers = {
        "api-subscription-key": key,
        "Authorization": f"Bearer {key}",
    }
    if json_body:
        headers["Content-Type"] = "application/json"
    return headers


# ---------------------------------------------------------------------------
# 1. PDF Extraction: Sarvam Vision (Doc AI) + fast local PyMuPDF/pypdf fallback
# ---------------------------------------------------------------------------
def _extract_pdf_local(pdf_bytes: bytes) -> tuple[str, int]:
    try:
        import fitz  # PyMuPDF

        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
        pages = [page.get_text("text") for page in doc]
        count = len(doc)
        doc.close()
        text = "\n\n".join(p.strip() for p in pages if p.strip())
        if text:
            return text, count
    except Exception as exc:
        logger.warning("PyMuPDF fallback warning: %s", exc)

    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(pdf_bytes))
    pages = [p.extract_text() or "" for p in reader.pages]
    text = "\n\n".join(p.strip() for p in pages if p.strip())
    return text, len(reader.pages)


def _parse_pdf_sarvam_doc_ai(filename: str, pdf_bytes: bytes, language: str = "en-IN") -> tuple[str, int]:
    """Official Sarvam Document AI (Akshar) async job flow via sarvamai SDK.

    Per Sarvam Document AI Quickstart:
      - output_format="md" (NOT "markdown", which returns 400!)
      - parameter is `language` (NOT `language_code`)
      - poll get_status() until terminal state
      - download ZIP via get_download_url() and extract Markdown
    """
    key = get_sarvam_api_key()
    if not key or key.startswith("your_"):
        raise RuntimeError("SARVAM_API_KEY not configured")

    client = SarvamAI(api_subscription_key=key, timeout=90)
    safe_lang = language if language in LANGUAGES else "en-IN"

    job = client.doc_ai.parse(
        file=[(filename, io.BytesIO(pdf_bytes), "application/pdf")],
        language=safe_lang,
        output_format="md",
    )
    job_id = job.job_id
    logger.info("Sarvam Doc AI job started: id=%s status=%s lang=%s", job_id, job.status, safe_lang)

    terminal = {"completed", "partially_completed", "failed", "rejected"}
    deadline = time.time() + 110.0  # wait up to 110s for multi-page PDFs (up to 20 pages)
    st = None
    while time.time() < deadline:
        st = client.doc_ai.get_status(job_id=job_id)
        status_str = str(getattr(st, "status", "")).lower()
        usage = getattr(st, "usage", None)
        if usage:
            logger.info(
                "Doc AI job %s: status=%s pages=%s/%s",
                job_id,
                status_str,
                getattr(usage, "pages_processed", "?"),
                getattr(usage, "pages_total", "?"),
            )
        if status_str in terminal:
            break
        time.sleep(3)

    if st is None:
        raise RuntimeError("Sarvam Doc AI did not return a status")

    final_status = str(getattr(st, "status", "")).lower()
    if final_status not in {"completed", "partially_completed"}:
        raise RuntimeError(f"Sarvam Doc AI job ended with status={final_status}")

    usage = getattr(st, "usage", None)
    page_count = int(getattr(usage, "pages_total", 0) or getattr(usage, "pages_processed", 0) or 1)

    # Primary: download output ZIP containing clean Markdown file(s)
    md_text = ""
    try:
        dl = client.doc_ai.get_download_url(job_id=job_id)
        dl_url = getattr(dl, "url", None) or (dl.get("url") if isinstance(dl, dict) else None)
        if dl_url:
            with httpx.Client(timeout=60.0, follow_redirects=True) as http:
                zip_resp = http.get(dl_url)
                zip_resp.raise_for_status()
            with zipfile.ZipFile(io.BytesIO(zip_resp.content)) as zf:
                md_names = sorted(n for n in zf.namelist() if n.lower().endswith(".md"))
                if md_names:
                    parts = [zf.read(n).decode("utf-8", errors="replace").strip() for n in md_names]
                    md_text = "\n\n".join(p for p in parts if p)
                else:
                    # Fallback to any .txt/.html inside the ZIP
                    txt_names = sorted(n for n in zf.namelist() if n.lower().endswith((".txt", ".html")))
                    if txt_names:
                        md_text = "\n\n".join(
                            zf.read(n).decode("utf-8", errors="replace").strip() for n in txt_names
                        )
    except Exception as exc:
        logger.warning("Doc AI ZIP download failed (%s); trying get_results()", exc)

    # Secondary: get_results() JSON blocks
    if not md_text.strip():
        try:
            res = client.doc_ai.get_results(job_id=job_id)
            raw = res.model_dump() if hasattr(res, "model_dump") else res
            md_text = _extract_text_from_doc_ai_results(raw)
        except Exception as exc:
            logger.warning("Doc AI get_results() failed: %s", exc)

    if not md_text.strip():
        raise RuntimeError("Sarvam Doc AI completed but returned empty Markdown")

    return md_text.strip(), max(1, page_count)


def _extract_text_from_doc_ai_results(obj: Any) -> str:
    if isinstance(obj, str):
        return obj
    if isinstance(obj, dict):
        for key in ("markdown", "text", "content"):
            val = obj.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
        chunks: list[str] = []
        for v in obj.values():
            sub = _extract_text_from_doc_ai_results(v)
            if sub:
                chunks.append(sub)
        return "\n\n".join(chunks)
    if isinstance(obj, list):
        return "\n\n".join(filter(None, (_extract_text_from_doc_ai_results(item) for item in obj)))
    return ""


async def parse_pdf(filename: str, pdf_bytes: bytes, language: str = "en-IN") -> tuple[str, int, str]:
    """Return (extracted_text, page_count, engine_name).

    Uses official Sarvam Document AI (Akshar) async parse job with `output_format="md"`,
    and gracefully falls back to PyMuPDF/pypdf only if Doc AI fails or exceeds limits.
    """
    if get_sarvam_api_key() and not get_sarvam_api_key().startswith("your_"):
        try:
            text, pages = await asyncio.to_thread(_parse_pdf_sarvam_doc_ai, filename, pdf_bytes, language)
            return text, pages, "sarvam-doc-ai"
        except Exception as exc:
            logger.warning("Sarvam Document AI failed (%s); falling back to PyMuPDF.", exc)

    text, pages = await asyncio.to_thread(_extract_pdf_local, pdf_bytes)
    if not text.strip():
        raise RuntimeError("Could not extract readable text from this PDF.")
    return text, max(1, pages), "pymupdf-fallback"


# ---------------------------------------------------------------------------
# 2. Sarvam 105B (Chat Completions + JSON extraction)
# ---------------------------------------------------------------------------
async def chat_105b(
    messages: list[dict[str, str]],
    temperature: float = 0.35,
    max_tokens: int = 6000,
    reasoning_effort: str = "none",
    continue_on_length: bool = False,
    max_continuations: int = 2,
) -> str:
    url = f"{get_sarvam_chat_base()}/chat/completions"
    length_reasons = {"length", "max_tokens", "token_limit", "max_output_tokens"}

    async def _attempt(
        tokens: int,
        effort: str,
        request_messages: list[dict[str, str]] | None = None,
    ) -> tuple[str, str]:
        body: dict[str, Any] = {
            "model": get_sarvam_llm_model(),
            "messages": request_messages or messages,
            "temperature": temperature,
            "max_tokens": tokens,
            "reasoning_effort": effort,
        }

        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(url, headers=_auth_headers(), json=body)
            if resp.status_code == 400 and "reasoning_effort" in resp.text:
                body.pop("reasoning_effort", None)
                resp = await client.post(url, headers=_auth_headers(), json=body)
            if resp.status_code == 404 and "/v2" in url:
                body.pop("reasoning_effort", None)
                resp = await client.post(f"{SARVAM_API_ROOT}/v1/chat/completions", headers=_auth_headers(), json=body)
            if resp.status_code >= 400:
                logger.error("LLM HTTP %s: %s", resp.status_code, resp.text[:400])
                raise RuntimeError("Could not reach the language engine right now. Please try again.")
            data = resp.json()

        choices = data.get("choices") or []
        if not choices:
            return "", "no_choices"
        choice = choices[0]
        msg = choice.get("message") or {}
        content = msg.get("content")
        if isinstance(content, list):
            content = "".join(p.get("text", "") if isinstance(p, dict) else str(p) for p in content)
        if isinstance(content, str) and content.strip():
            return content.strip(), str(choice.get("finish_reason") or "stop")
        return "", str(choice.get("finish_reason") or "empty")

    current_messages = [dict(message) for message in messages]
    out, reason = await _attempt(max_tokens, reasoning_effort)
    if out and reason not in length_reasons:
        return out

    continuations = 0
    while out and reason in length_reasons and continue_on_length and continuations < max_continuations:
        continuations += 1
        current_messages.append({"role": "assistant", "content": out})
        current_messages.append(
            {
                "role": "user",
                "content": (
                    "Continue exactly from where you stopped. "
                    "Do not repeat any previous text, and finish the answer cleanly."
                ),
            }
        )
        next_out, reason = await _attempt(max_tokens, "none", current_messages)
        if not next_out:
            break
        out = f"{out.rstrip()}\n\n{next_out.lstrip()}".strip()

    if out and reason not in length_reasons:
        return out
    if out and continue_on_length:
        logger.warning("LLM output remained truncated after %d continuation(s).", continuations)
        return out

    # Always retry with reasoning_effort="none" so thinking never starves output tokens
    logger.warning("LLM empty output (effort=%s, reason=%s); retrying with reasoning_effort=none…", reasoning_effort, reason)
    out, reason = await _attempt(max(6000, max_tokens), "none")
    if out:
        return out

    logger.error("LLM still empty after retry (reason=%s)", reason)
    raise RuntimeError("Couldn't generate that response right now. Please try again.")


def extract_json_object(raw: str) -> Any:
    text = raw.strip()
    # ONLY strip an outer ```json ... ``` wrapper — NEVER match inner code fences inside JSON strings!
    if text.startswith("```"):
        fence = re.match(r"^```(?:json)?\s*([\s\S]*?)\s*```$", text, re.IGNORECASE)
        if fence:
            text = fence.group(1).strip()
    first_brace = text.find("{")
    first_bracket = text.find("[")
    if first_bracket != -1 and (first_brace == -1 or first_bracket < first_brace):
        end = text.rfind("]")
        if end != -1:
            return json.loads(text[first_bracket : end + 1])
    if first_brace != -1:
        end = text.rfind("}")
        if end != -1:
            return json.loads(text[first_brace : end + 1])
    return json.loads(text)


# ---------------------------------------------------------------------------
# 3. Translation: Mayura (mayura:v1) & Sarvam Translate (sarvam-translate:v1)
# ---------------------------------------------------------------------------
def _split_text_chunks(text: str, max_chars: int) -> list[str]:
    text = text.strip()
    if len(text) <= max_chars:
        return [text]
    sentences = re.split(r"(?<=[।.!?])\s+", text)
    chunks: list[str] = []
    cur = ""
    for s in sentences:
        if not s:
            continue
        if len(s) > max_chars:
            if cur:
                chunks.append(cur.strip())
                cur = ""
            for i in range(0, len(s), max_chars):
                chunks.append(s[i : i + max_chars].strip())
        elif len(cur) + len(s) + 1 <= max_chars:
            cur = f"{cur} {s}".strip()
        else:
            if cur:
                chunks.append(cur.strip())
            cur = s
    if cur:
        chunks.append(cur.strip())
    return chunks


async def translate_text(
    text: str,
    target_language_code: str,
    source_language_code: str = "auto",
    style: str = "colloquial",
) -> tuple[str, str]:
    """Translate using mayura:v1 (modern-colloquial/code-mixed) or sarvam-translate:v1 (formal).

    Preserves paragraph/line structure, Markdown headings, and URLs cleanly.
    Returns (translated_text, model_used).
    """
    if not text.strip():
        return "", "none"
    if target_language_code not in LANGUAGES:
        return text, "none"
    if source_language_code == target_language_code:
        return text, "identity"

    use_mayura = style in {"colloquial", "code-mixed", "modern-colloquial"}
    model = "mayura:v1" if use_mayura else "sarvam-translate:v1"
    limit = 900 if use_mayura else 1850
    mode = "modern-colloquial" if use_mayura else "formal"

    # Translate line-by-line within paragraphs to preserve Markdown bullets, headings & spacing
    lines = text.splitlines()
    out_lines: list[str] = []
    used_model = model

    async with httpx.AsyncClient(timeout=45.0) as client:
        for raw_line in lines:
            stripped = raw_line.strip()
            if not stripped or re.fullmatch(r"[-|:\s]+", stripped) or stripped.startswith("$$"):
                out_lines.append(raw_line)
                continue

            # Preserve leading Markdown prefix (e.g., "### ", "- ", "* ", "1. ")
            prefix_m = re.match(r"^(\s*(?:#{1,6}\s+|[-*•]\s+|\d+[.)]\s+|>\s+))", raw_line)
            prefix = prefix_m.group(1) if prefix_m else ""
            body = raw_line[len(prefix):]
            if not body.strip():
                out_lines.append(raw_line)
                continue

            # Protect URLs from being altered by translation
            url_tokens: list[str] = []
            def _stash_url(m: re.Match) -> str:
                url_tokens.append(m.group(0))
                return f"__URL{len(url_tokens)-1}__"
            safe_body = re.sub(r"https?://\S+", _stash_url, body)

            chunks = _split_text_chunks(safe_body, max_chars=limit)
            translated_parts: list[str] = []
            for chunk in chunks:
                payload: dict[str, Any] = {
                    "input": chunk,
                    "source_language_code": source_language_code,
                    "target_language_code": target_language_code,
                    "model": used_model,
                    "mode": "modern-colloquial" if used_model == "mayura:v1" else "formal",
                }
                resp = await client.post(f"{SARVAM_API_ROOT}/translate", headers=_auth_headers(), json=payload)
                if resp.status_code >= 400 and used_model == "mayura:v1":
                    payload["model"] = "sarvam-translate:v1"
                    payload["mode"] = "formal"
                    resp = await client.post(f"{SARVAM_API_ROOT}/translate", headers=_auth_headers(), json=payload)
                    used_model = "sarvam-translate:v1"
                if resp.status_code >= 400:
                    logger.warning("Translate API error (%s): %s", resp.status_code, resp.text[:200])
                    translated_parts.append(chunk)
                else:
                    translated_parts.append(resp.json().get("translated_text", chunk))

            merged = " ".join(translated_parts).strip()
            for ui, orig_url in enumerate(url_tokens):
                merged = merged.replace(f"__URL{ui}__", orig_url)
            out_lines.append(f"{prefix}{merged}")

    return "\n".join(out_lines), used_model


# ---------------------------------------------------------------------------
# 4. Bulbul v4 Pro & Flash TTS (per attached Bulbul v4 Pro PDF spec)
# ---------------------------------------------------------------------------
def sanitize_v4_tags(text: str) -> str:
    """Keep ONLY the 12 supported English Bulbul v4 Pro tags; strip unsupported markup."""
    cleaned = re.sub(r"\*\*(.*?)\*\*", r"\1", text)
    cleaned = re.sub(r"`([^`]+)`", r"\1", cleaned)

    def _keep_angle(m: re.Match) -> str:
        inner = m.group(1).strip()
        is_close = inner.startswith("/")
        tag = inner[1:].lower() if is_close else inner.lower()
        if tag in PRO_EMOTION_TAGS:
            return f"</{tag}>" if is_close else f"<{tag}>"
        return ""

    def _keep_bracket(m: re.Match) -> str:
        inner = m.group(1).strip().upper()
        if inner in PRO_SOUND_TAGS:
            return f"[{inner}]"
        return ""

    cleaned = re.sub(r"<([^>]+)>", _keep_angle, cleaned)
    cleaned = re.sub(r"\[([^\]]+)\]", _keep_bracket, cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


_SPOKEN_LATEX_WORDS: list[tuple[str, str]] = [
    (r"\\hbar\b", " h bar "),
    (r"\\psi\b", " psi "),
    (r"\\Psi\b", " psi "),
    (r"\\phi\b|\\varphi\b", " phi "),
    (r"\\theta\b|\\Theta\b", " theta "),
    (r"\\alpha\b", " alpha "),
    (r"\\beta\b", " beta "),
    (r"\\gamma\b|\\Gamma\b", " gamma "),
    (r"\\delta\b|\\Delta\b", " delta "),
    (r"\\epsilon\b|\\varepsilon\b", " epsilon "),
    (r"\\lambda\b|\\Lambda\b", " lambda "),
    (r"\\omega\b|\\Omega\b", " omega "),
    (r"\\sigma\b|\\Sigma\b", " sigma "),
    (r"\\mu\b", " mu "),
    (r"\\rho\b", " rho "),
    (r"\\pi\b", " pi "),
    (r"\\sin\b", " sine "),
    (r"\\cos\b", " cosine "),
    (r"\\tan\b", " tan "),
    (r"\\log\b", " log "),
    (r"\\ln\b", " natural log "),
    (r"\\exp\b", " exponential "),
    (r"\\infty\b", " infinity "),
    (r"\\partial\b", " partial "),
    (r"\\nabla\b", " del "),
    (r"\\int\b", " integral of "),
    (r"\\sum\b", " sum of "),
    (r"\\times\b", " times "),
    (r"\\cdot\b", " dot "),
    (r"\\div\b", " divided by "),
    (r"\\pm\b", " plus or minus "),
    (r"\\approx\b", " approximately "),
    (r"\\equiv\b", " equivalent to "),
    (r"\\propto\b", " proportional to "),
    (r"\\leq\b|\\le\b", " less than or equal to "),
    (r"\\geq\b|\\ge\b", " greater than or equal to "),
    (r"\\neq\b|\\ne\b", " not equal to "),
    (r"\\to\b|\\rightarrow\b", " goes to "),
    (r"\\mid\b", " "),
    (r"\\,|\\;|\\:|\\!|\\quad|\\qquad", " "),
]


def _speak_latex_expr(expr: str) -> str:
    """Turn a LaTeX math expression into natural, speakable words (zero symbols/backslashes)."""
    s = (expr or "").strip()
    for _ in range(3):
        s = re.sub(r"\\(?:text|mathrm|textrm|textbf|mathbf|mathit|operatorname)\{([^{}]*)\}", r" \1 ", s)
        s = re.sub(r"\\hat\{([^{}]+)\}", r" \1 hat ", s)
        s = re.sub(r"\\vec\{([^{}]+)\}", r" vector \1 ", s)
        s = re.sub(r"\\dot\{([^{}]+)\}", r" \1 dot ", s)
        s = re.sub(r"\\ddot\{([^{}]+)\}", r" \1 double dot ", s)
        s = re.sub(r"\\sqrt\{([^{}]+)\}", r" square root of \1 ", s)
        s = re.sub(r"\\frac\{([^{}]+)\}\{([^{}]+)\}", r" \1 by \2 ", s)
    s = re.sub(r"\\left|\\right", "", s)
    for pat, repl in _SPOKEN_LATEX_WORDS:
        s = re.sub(pat, repl, s)
    # Exponents: x^2 -> x squared, x^3 -> x cubed, x^n -> x power n
    s = re.sub(r"\^\s*\{?\s*2\s*\}?", " squared ", s)
    s = re.sub(r"\^\s*\{?\s*3\s*\}?", " cubed ", s)
    s = re.sub(r"\^\s*\{([^}]+)\}", r" to the power \1 ", s)
    s = re.sub(r"\^\s*([a-zA-Z0-9]+)", r" to the power \1 ", s)
    # Subscripts: E_n -> E n
    s = re.sub(r"_\{([^}]+)\}", r" \1 ", s)
    s = s.replace("_", " ")
    # Operators
    s = s.replace("=", " equals ").replace("+", " plus ").replace("/", " by ")
    s = s.replace("*", " ").replace("\\", " ").replace("$", " ").replace("{", " ").replace("}", " ")
    s = s.replace("(", " ").replace(")", " ")
    # Separate stuck symbol+digit gently (e.g. "2mL" ok, avoid giant garbage)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def clean_for_speech(text: str, keep_v4_tags: bool = False) -> str:
    """Produce a pure, speakable script with zero MathJax/LaTeX, brackets, citations, or Markdown.

    Prevents TTS from reading aloud `$`, `\\psi`, `\\sqrt`, `(Potential Box)`, `(Section 2)`, `1.`, URLs, etc.
    """
    if not text:
        return ""

    # 0. Optionally protect valid Bulbul v4 Pro tags before scrubbing angle/square brackets
    tag_stash: list[str] = []
    if keep_v4_tags:
        def _stash_tag(m: re.Match) -> str:
            idx = len(tag_stash)
            tag_stash.append(m.group(0))
            return f"@@V4TAG{idx}@@"

        text = sanitize_v4_tags(text)
        text = re.sub(r"</?(?:" + "|".join(PRO_EMOTION_TAGS) + r")>|\[(?:" + "|".join(PRO_SOUND_TAGS) + r")\]", _stash_tag, text)

    s = text
    # 1. Remove code fences completely (never read code aloud)
    s = re.sub(r"```[\s\S]*?```", " ", s)
    # 2. Convert display & inline LaTeX math into natural spoken phrases
    s = re.sub(r"\$\$([\s\S]*?)\$\$", lambda m: f" {_speak_latex_expr(m.group(1))} ", s)
    s = re.sub(r"\\\[([\s\S]*?)\\\]", lambda m: f" {_speak_latex_expr(m.group(1))} ", s)
    s = re.sub(r"\\\(([\s\S]*?)\\\)", lambda m: f" {_speak_latex_expr(m.group(1))} ", s)
    s = re.sub(r"\$([^$\n]+?)\$", lambda m: f" {_speak_latex_expr(m.group(1))} ", s)
    # Also catch stray unwrapped LaTeX commands outside $...$
    if "\\" in s:
        s = _speak_latex_expr(s) if re.search(r"\\(?:psi|sqrt|frac|sin|cos|tan|pi|theta|hbar|hat|vec|text)\b", s) else s.replace("\\", " ")

    # 3. Remove URLs & Markdown links (keep link label only)
    s = re.sub(r"\[([^\]]+)\]\(https?://[^)]+\)", r"\1", s)
    s = re.sub(r"https?://\S+", "", s)

    # 4. Remove square-bracket notes/citations: [Source: ...], [1], etc.
    s = re.sub(r"\[[^\]]*\]", " ", s)

    # 5. Remove parenthetical glosses, citations, & duplicate English translations:
    #    - (Section 2), (page 3), (p. 4), (see ...)
    #    - Any pure-ASCII/English duplicate in brackets when speaking Indic text: `(Potential Box)`
    #    - Even in English, drop redundant short meta-parentheticals
    has_indic = bool(re.search(r"[\u0900-\u0DFF]", s))
    def _clean_paren(m: re.Match) -> str:
        inner = m.group(1).strip()
        if not inner:
            return " "
        if re.search(r"\b(section|page|pg|source|fig|figure|eq|equation|ref|cite|see|e\.g\.|i\.e\.|approx)\b", inner, re.IGNORECASE):
            return " "
        if has_indic and re.fullmatch(r"[A-Za-z0-9\s.,:/\-+’'\"]+", inner):
            return " "
        # In pure English, drop very short formula/reference-style parentheticals & keep clean wording
        if re.search(r"[=\\^_{}]", inner):
            return " "
        return f", {inner}, "

    s = re.sub(r"\(([^()]{0,160})\)", _clean_paren, s)
    # Remove any leftover stray brackets/braces
    s = re.sub(r"[()[\]{}<>$`*_#]", " ", s)

    # 6. Strip Markdown heading markers & numbered/bullet list prefixes (start of line OR after sentence punctuation)
    clean_lines: list[str] = []
    for ln in s.splitlines():
        ln = re.sub(r"^\s*(?:#{1,6}\s+|[-*•]+\s+|\d+[.)]\s+)", "", ln).strip()
        if ln:
            clean_lines.append(ln)
    s = " ".join(clean_lines)
    s = re.sub(r"([।.!?])\s+\d+[.)]\s+", r"\1 ", s)

    # 7. Tidy punctuation & whitespace
    s = re.sub(r"\s+([,।.!?])", r"\1", s)
    s = re.sub(r",\s*,+", ", ", s)
    s = re.sub(r"\s*:\s*", ": ", s)
    s = re.sub(r"\s+", " ", s).strip(" ,")

    # 8. Restore protected Bulbul v4 Pro tags
    if keep_v4_tags and tag_stash:
        for idx, tag in enumerate(tag_stash):
            s = s.replace(f"@@V4TAG{idx}@@", tag)
        s = re.sub(r"\s+", " ", s).strip()

    return s


def chunk_for_bulbul_v4(text: str, max_chars: int = 480) -> list[str]:
    """Split script between sentences keeping each request <=500 chars (tags included).

    Repeats the active leading emotion tag at the start of each chunk (per PDF p.5).
    """
    cleaned = sanitize_v4_tags(text)
    if not cleaned:
        return []
    if len(cleaned) <= max_chars:
        return [cleaned]

    # Detect opening emotion tag to repeat across splits
    lead_tag = ""
    m = re.match(r"^(<(?:" + "|".join(PRO_EMOTION_TAGS) + r")>)", cleaned)
    if m:
        lead_tag = m.group(1)

    parts = re.split(r"(?<=[।.!?])\s+", cleaned)
    chunks: list[str] = []
    cur = ""
    for part in parts:
        if not part:
            continue
        candidate = f"{cur} {part}".strip() if cur else part
        if len(candidate) <= max_chars:
            cur = candidate
        else:
            if cur:
                chunks.append(cur)
            if len(part) > max_chars - len(lead_tag) - 1:
                # Hard wrap very long sentence
                step = max_chars - len(lead_tag) - 1
                for i in range(0, len(part), step):
                    seg = part[i : i + step].strip()
                    chunks.append(f"{lead_tag}{seg}" if lead_tag and i > 0 else seg)
                cur = ""
            else:
                cur = f"{lead_tag}{part}" if lead_tag and not part.startswith("<") else part
    if cur:
        chunks.append(cur)
    return [c for c in chunks if re.sub(r"<[^>]+>|\[[^\]]+\]", "", c).strip()]


def _stitch_wavs(wav_items: list[tuple[bytes, int]]) -> tuple[bytes, float]:
    """Seamlessly concatenate (wav_bytes, pause_ms_before) pairs and return (wav_bytes, duration_sec)."""
    valid = [(b, p) for b, p in wav_items if b]
    if not valid:
        raise RuntimeError("No audio segments generated.")

    out_buf = io.BytesIO()
    params = None
    total_frames = 0
    with wave.open(out_buf, "wb") as out_wav:
        for idx, (blob, pause_ms) in enumerate(valid):
            with wave.open(io.BytesIO(blob), "rb") as in_wav:
                if idx == 0:
                    params = in_wav.getparams()
                    out_wav.setparams(params)
                elif pause_ms > 0 and params is not None:
                    n_pause = int(params.framerate * (pause_ms / 1000.0))
                    out_wav.writeframes(b"\x00" * (n_pause * params.nchannels * params.sampwidth))
                    total_frames += n_pause
                frames = in_wav.readframes(in_wav.getnframes())
                out_wav.writeframes(frames)
                total_frames += in_wav.getnframes()

    duration = (total_frames / float(params.framerate)) if params and params.framerate else 0.0
    return out_buf.getvalue(), round(duration, 2)


async def _tts_single_request(
    client: httpx.AsyncClient,
    text: str,
    language_code: str,
    model: str,
    speaker: str,
    pace: float = 1.0,
) -> tuple[bytes, list[str], str]:
    body: dict[str, Any] = {
        "inputs": [text[:495]],
        "target_language_code": language_code,
        "model": model,
        "speaker": speaker,
        "pace": pace,
        "speech_sample_rate": 22050,
    }
    resp = await client.post(
        f"{SARVAM_API_ROOT}/text-to-speech",
        headers=_auth_headers(),
        json=body,
    )
    if resp.status_code >= 400:
        raise RuntimeError(f"{model} ({resp.status_code}): {resp.text[:260]}")

    payload = resp.json()
    warnings = payload.get("warnings") or []
    req_id = payload.get("request_id") or ""
    if warnings:
        logger.warning("Sarvam TTS warnings (req=%s, model=%s): %s", req_id, model, warnings)
    audios = payload.get("audios") or []
    if not audios:
        raise RuntimeError(f"{model} returned empty audios list (req={req_id})")
    return base64.b64decode(audios[0]), warnings, req_id


async def synthesize_script(
    segments: list[dict[str, str]],
    language_code: str,
    preferred_model: str = "bulbul:v4-pro",
    pace: float = 1.0,
    speaker_override: Optional[str] = None,
) -> tuple[bytes, str, float, list[str]]:
    """Synthesize a list of {role, text} segments into one stitched WAV.

    Follows Bulbul v4 Pro best practices:
      - <=500 chars per request (tags included)
      - 100s client timeout
      - Natural turn-taking pauses (290ms between distinct speakers, 160ms across solo chunks)
      - Graceful fallback chain: bulbul:v4-pro -> bulbul:v4-flash -> bulbul:v2
      - Optional speaker_override (validated against ALLOWED_VOICE_IDS)
    Returns (wav_bytes, actual_model_used, duration_seconds, internal_notes).
    """
    lang = language_code if language_code in LANGUAGES else "en-IN"
    voice_cfg = BULBUL_V4_VOICES.get(lang, BULBUL_V4_VOICES["en-IN"])
    chosen_override = speaker_override if (speaker_override and speaker_override in ALLOWED_VOICE_IDS) else None
    notes: list[str] = []

    candidates = [preferred_model]
    if preferred_model == "bulbul:v4-pro":
        candidates.extend(["bulbul:v4-flash", "bulbul:v2"])
    elif preferred_model == "bulbul:v4-flash":
        candidates.extend(["bulbul:v2"])

    last_err = ""
    for model in candidates:
        wav_items: list[tuple[bytes, int]] = []
        prev_role: Optional[str] = None
        try:
            async with httpx.AsyncClient(timeout=100.0) as client:
                for seg in segments:
                    role = seg.get("role", "narration")
                    raw_text = seg.get("text", "").strip()
                    if not raw_text:
                        continue
                    if model == "bulbul:v2":
                        speaker = "anushka" if role in {"narration", "host_a"} else "abhilash"
                        chunks = [re.sub(r"<[^>]+>|\[[^\]]+\]", "", c).strip() for c in chunk_for_bulbul_v4(raw_text, 440)]
                    elif model == "bulbul:v4-flash":
                        speaker = chosen_override or voice_cfg.get(role, voice_cfg["narration"])
                        plain = re.sub(r"<[^>]+>|\[[^\]]+\]", "", raw_text).strip()
                        chunks = chunk_for_bulbul_v4(plain, 460)
                    else:
                        speaker = chosen_override or voice_cfg.get(role, voice_cfg["narration"])
                        chunks = chunk_for_bulbul_v4(raw_text, 470)

                    for ci, ch in enumerate(chunks):
                        if not ch:
                            continue
                        blob, warns, _ = await _tts_single_request(
                            client, ch, lang, model, speaker, pace=pace
                        )
                        if prev_role is None:
                            pause_ms = 0
                        elif ci == 0 and role != prev_role:
                            pause_ms = 300  # crisp natural breath between podcast hosts
                        else:
                            pause_ms = 160
                        wav_items.append((blob, pause_ms))
                        prev_role = role
                        if warns:
                            notes.extend(str(w) for w in warns[:2])

            if wav_items:
                stitched, duration = await asyncio.to_thread(_stitch_wavs, wav_items)
                if model != preferred_model:
                    logger.info("TTS fell back from %s to %s", preferred_model, model)
                return stitched, model, duration, notes
        except Exception as exc:
            last_err = str(exc)
            logger.warning("TTS model %s failed (%s); trying fallback…", model, last_err[:200])
            continue

    logger.error("All TTS models failed: %s", last_err)
    raise RuntimeError("Could not generate audio right now. Please try again.")


# ---------------------------------------------------------------------------
# 5. Sarvam Saaras v4 STT (auto-detects English & 22 Indian languages)
# ---------------------------------------------------------------------------
async def transcribe_audio(
    audio_bytes: bytes,
    filename: str = "speech.wav",
    content_type: str = "audio/wav",
    language_code: Optional[str] = None,
    mode: str = "codemix",
) -> tuple[str, str]:
    """Transcribe spoken audio via Sarvam Saaras v4 STT. Returns (transcript, detected_lang)."""
    if not audio_bytes:
        return "", language_code or "en-IN"

    # Normalize MIME (Sarvam rejects 'audio/webm;codecs=opus' parameters)
    base_mime = (content_type or "audio/wav").split(";", 1)[0].strip().lower()
    if audio_bytes[:4] == b"RIFF":
        base_mime = "audio/wav"
        filename = "speech.wav"
    elif base_mime in {"audio/mpeg", "audio/mp3", "audio/x-mp3", "audio/mpeg3", "audio/x-mpeg-3"}:
        filename = "speech.mp3"
    elif base_mime == "audio/x-wav":
        base_mime = "audio/wav"
        filename = "speech.wav"

    lang_param = language_code if (language_code and language_code in LANGUAGES) else "unknown"
    headers = _auth_headers(json_body=False)

    async with httpx.AsyncClient(timeout=30.0) as client:
        for model in ("saaras:v4", "saaras:v3", "saarika:v2.5"):
            data: dict[str, str] = {"model": model, "language_code": lang_param}
            if model in {"saaras:v4", "saaras:v3"}:
                data["mode"] = mode
            files = {"file": (filename, audio_bytes, base_mime)}
            resp = await client.post(
                f"{SARVAM_API_ROOT}/speech-to-text",
                headers=headers,
                data=data,
                files=files,
            )
            if resp.status_code < 400:
                payload = resp.json()
                transcript = str(payload.get("transcript") or "").strip()
                detected = str(payload.get("language_code") or language_code or "en-IN")
                return transcript, detected
            logger.warning("STT %s failed (%s): %s", model, resp.status_code, resp.text[:200])

    raise RuntimeError("Could not transcribe voice right now. Please try again.")
