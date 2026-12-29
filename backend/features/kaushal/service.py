"""Phase 2: Kaushal (कौशल) — Technology & Skills Learning Service.

Features:
  - Normalizes requested skill stack into a canonical slug so repeated requests
    hit the Supabase / local cache with ZERO LLM tokens wasted!
  - Generates 5–8 structured modules (objective, theory, example, practice task, quiz)
    plus a comprehensive final test.
  - Strictly enforces >= 70% pass mark per module to unlock the next module (code, not AI).
  - Blocks skipping modules and issues a verifiable basics certificate ID upon completion.
"""
from __future__ import annotations

import json
import re
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from backend.core.config import DATA_DIR, LANGUAGES
from backend.core.sarvam_client import chat_105b, extract_json_object
from backend.core.supabase_client import db_patch, db_select, db_upsert

KAUSHAL_DIR = DATA_DIR / "kaushal"
STACKS_DIR = KAUSHAL_DIR / "stacks"
PROGRESS_DIR = KAUSHAL_DIR / "progress"
CERTS_DIR = KAUSHAL_DIR / "certs"
for _d in (STACKS_DIR, PROGRESS_DIR, CERTS_DIR):
    _d.mkdir(parents=True, exist_ok=True)

PASS_MARK = 70


def normalize_slug(raw: str, level: str = "beginner") -> str:
    """Canonicalize tech stack names so aliases hit the same cache entry."""
    s = (raw or "").lower().strip()
    # Normalize common aliases
    s = s.replace("&", " and ").replace("/", " ").replace(",", " ").replace("+", " plus ")
    s = re.sub(r"\bjavascript\b", "js", s)
    s = re.sub(r"\btypescript\b", "ts", s)
    s = re.sub(r"\bdatabases?\b", "db", s)
    s = re.sub(r"\band\b|\bwith\b|\bfor\b|\blearn\b|\bbasics?\b", " ", s)
    tokens = sorted(set(re.findall(r"[a-z0-9]+", s)))
    core = "-".join(tokens)[:60] or "general-skill"
    lvl = re.sub(r"[^a-z]", "", (level or "beginner").lower()) or "beginner"
    return f"{core}__{lvl}"


def _safe_file_key(slug: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]", "_", slug)[:100]


def _local_stack_path(slug: str) -> Path:
    return STACKS_DIR / f"{_safe_file_key(slug)}.json"


def _local_progress_path(user_key: str, slug: str) -> Path:
    return PROGRESS_DIR / f"{_safe_file_key(user_key)}__{_safe_file_key(slug)}.json"


def _local_cert_path(cert_id: str) -> Path:
    return CERTS_DIR / f"{_safe_file_key(cert_id)}.json"


async def _load_cached_stack(slug: str) -> Optional[dict[str, Any]]:
    # 1. Check Supabase shared cache first
    rows = await db_select(
        "kaushal_stacks",
        {"slug": f"eq.{slug}", "select": "slug,title,description,level,language,modules_json,usage_count,created_at"},
    )
    if rows:
        row = rows[0]
        # Increment usage count asynchronously (best effort)
        await db_patch("kaushal_stacks", {"slug": f"eq.{slug}"}, {"usage_count": int(row.get("usage_count") or 1) + 1})
        data = dict(row.get("modules_json") or {})
        data["slug"] = row["slug"]
        data["title"] = row["title"]
        data["description"] = row.get("description", "")
        data["level"] = row.get("level", "beginner")
        data["language"] = row.get("language", "en-IN")
        data["usage_count"] = int(row.get("usage_count") or 1) + 1
        data["source"] = "supabase_cache"
        # Mirror locally for fast offline access
        _local_stack_path(slug).write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        return data

    # 2. Fallback to local JSON cache
    p = _local_stack_path(slug)
    if p.exists():
        data = json.loads(p.read_text(encoding="utf-8"))
        data["usage_count"] = int(data.get("usage_count") or 1) + 1
        data["source"] = "local_cache"
        p.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        return data
    return None


async def list_cached_stacks() -> list[dict[str, Any]]:
    """Return summary cards of already-generated stacks (0 LLM tokens)."""
    seen: dict[str, dict[str, Any]] = {}
    rows = await db_select(
        "kaushal_stacks",
        {"select": "slug,title,description,level,modules_json,usage_count,created_at", "order": "usage_count.desc", "limit": "30"},
    )
    if rows:
        for r in rows:
            mods = (r.get("modules_json") or {}).get("modules") or []
            seen[r["slug"]] = {
                "slug": r["slug"],
                "title": r["title"],
                "description": r.get("description", ""),
                "level": r.get("level", "beginner"),
                "module_count": len(mods),
                "usage_count": r.get("usage_count", 1),
                "source": "supabase",
            }
    for p in STACKS_DIR.glob("*.json"):
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
            slug = d.get("slug") or p.stem
            if slug not in seen:
                seen[slug] = {
                    "slug": slug,
                    "title": d.get("title", slug),
                    "description": d.get("description", ""),
                    "level": d.get("level", "beginner"),
                    "module_count": len(d.get("modules") or []),
                    "usage_count": d.get("usage_count", 1),
                    "source": "local",
                }
        except Exception:
            continue
    return sorted(seen.values(), key=lambda x: x.get("usage_count", 0), reverse=True)


def _extract_json_safe(raw: str) -> Any:
    """Resilient JSON extractor handling unescaped backslashes, trailing commas & markdown fences."""
    try:
        return extract_json_object(raw)
    except Exception:
        repaired = re.sub(r",\s*([}\]])", r"\1", raw or "")
        repaired = re.sub(r'\\(?!["\\/bfnrt]|u[0-9a-fA-F]{4})', r"\\\\", repaired)
        return extract_json_object(repaired)


def _normalize_quiz(raw_quiz: Any, max_q: int = 6) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for q in (raw_quiz or [])[:max_q]:
        if not isinstance(q, dict):
            continue
        qtext = str(q.get("question") or "").strip()
        opts = [str(o).strip() for o in (q.get("options") or [])[:4] if str(o).strip()]
        if not qtext or len(opts) < 2:
            continue
        try:
            ans = int(q.get("answer_index", 0) or 0)
        except Exception:
            ans = 0
        out.append({
            "question": qtext,
            "options": opts,
            "answer_index": max(0, min(len(opts) - 1, ans)),
            "explanation": str(q.get("explanation") or "").strip(),
        })
    return out


_COURSE_STOPWORDS = {
    "a", "an", "and", "or", "the", "of", "to", "in", "for", "with", "on", "at", "by", "from",
    "learn", "learning", "course", "guide", "tutorial", "crash", "complete", "full", "master",
    "mastering", "mastery", "basics", "basic", "fundamental", "fundamentals", "intro",
    "introduction", "beginner", "beginners", "intermediate", "advanced", "programming",
    "coding", "language", "track", "module", "modules", "skills", "skill", "roadmap",
    "zero", "hero", "start", "starting", "getting", "started", "101", "part", "level",
}

_COURSE_SYNONYMS = {
    "cpp": "c++",
    "cplusplus": "c++",
    "csharp": "c#",
    "js": "javascript",
    "ts": "typescript",
    "py": "python",
    "py3": "python",
    "python3": "python",
    "golang": "go",
    "reactjs": "react",
    "nodejs": "node",
    "nextjs": "next",
    "vuejs": "vue",
    "postgres": "postgresql",
    "mongo": "mongodb",
    "ml": "machine learning",
    "dl": "deep learning",
    "ai": "artificial intelligence",
    "dsa": "data structures algorithms",
    "dbms": "database management",
    "oop": "object oriented programming",
    "oops": "object oriented programming",
    "html5": "html",
    "css3": "css",
    "sql": "sql",
}


def _normalize_course_tokens(text: str) -> tuple[str, set[str]]:
    raw = (text or "").lower().strip()
    raw = raw.replace("c++", " cplusplus ").replace("c#", " csharp ")
    raw = re.sub(r"[^a-z0-9\s]+", " ", raw)
    words = [w for w in raw.split() if w]
    expanded: list[str] = []
    for w in words:
        syn = _COURSE_SYNONYMS.get(w, w)
        expanded.extend(syn.split())
    core = [w for w in expanded if w not in _COURSE_STOPWORDS]
    if not core:
        core = expanded
    core_str = " ".join(sorted(set(core)))
    return core_str, set(core)


async def _find_similar_cached_stack(stack_name: str, level: str = "beginner") -> Optional[dict[str, Any]]:
    """Find an existing cached course with essentially the same topic & level."""
    from difflib import SequenceMatcher

    req_norm, req_tokens = _normalize_course_tokens(stack_name)
    if not req_tokens:
        return None

    level_norm = (level or "beginner").lower().strip()
    candidates = await list_cached_stacks()
    best_slug: Optional[str] = None
    best_score = 0.0

    for item in candidates:
        cand_slug = str(item.get("slug") or "")
        if not cand_slug:
            continue
        cand_level = str(item.get("level") or "beginner").lower().strip()
        cand_title = str(item.get("title") or "")
        cand_slug_text = re.sub(r"-(beginner|intermediate|advanced)$", "", cand_slug).replace("-", " ")

        # Score against both title and slug base text
        for cand_text in (cand_title, cand_slug_text):
            c_norm, c_tokens = _normalize_course_tokens(cand_text)
            if not c_tokens:
                continue
            inter = len(req_tokens & c_tokens)
            union = len(req_tokens | c_tokens)
            jaccard = inter / union if union else 0.0
            ratio = SequenceMatcher(None, req_norm, c_norm).ratio()

            # Exact normalized topic match
            exact = req_tokens == c_tokens
            # Same-level matches get priority; cross-level only matches if exact topic is requested with no clash
            if cand_level != level_norm:
                continue

            if exact:
                score = 1.0
            elif jaccard >= 0.65:
                score = 0.85 + jaccard * 0.1
            elif len(req_tokens) == 1 and len(c_tokens) == 1 and ratio >= 0.8:
                score = ratio
            elif ratio >= 0.84 and inter >= 1:
                score = ratio
            else:
                continue

            if score > best_score:
                best_score = score
                best_slug = cand_slug

    if not best_slug:
        return None
    cached = await _load_cached_stack(best_slug)
    if cached:
        cached["cached"] = True
        cached["reused_similar"] = True
        cached["matched_query"] = stack_name
    return cached


async def get_or_generate_stack(
    stack_name: str,
    level: str = "beginner",
    language: str = "en-IN",
    user_id: Optional[str] = None,
) -> dict[str, Any]:
    clean_name = (stack_name or "").strip()[:100]
    if not clean_name:
        raise ValueError("Please enter a skill or tech stack to learn.")
    slug = normalize_slug(clean_name, level=level)

    cached = await _load_cached_stack(slug)
    if cached:
        cached["cached"] = True
        return cached

    similar = await _find_similar_cached_stack(clean_name, level=level)
    if similar:
        return similar

    lang_label = LANGUAGES.get(language, LANGUAGES["en-IN"])["name"]
    # FAST OUTLINE-ONLY GENERATION (lazy-loads full lessons & quizzes on demand!)
    prompt = f"""Design a lightweight course OUTLINE for the tech skill stack: "{clean_name}" (Level: {level}).
Write in clear {lang_label} ({language}).
Create EXACTLY 5 progressive module titles with short 1-sentence summaries. Do NOT write full lessons or quizzes yet.

Return ONLY a valid JSON object:
{{
  "title": "Concise course title",
  "description": "1-2 sentence overview of what the learner will master.",
  "modules": [
    {{
      "index": 0,
      "title": "Module 1 Title",
      "objective": "One clear measurable learning objective.",
      "summary": "1 crisp sentence describing what this module covers."
    }}
  ]
}}
"""
    parsed = None
    for attempt in range(2):
        raw = await chat_105b(
            [
                {"role": "system", "content": "You are a senior curriculum architect. Output ONLY valid compact JSON."},
                {"role": "user", "content": prompt if attempt == 0 else prompt + "\nCRITICAL: Strict valid JSON only, no markdown fences, escape backslashes."},
            ],
            temperature=0.25 if attempt == 0 else 0.1,
            max_tokens=1600,
            reasoning_effort="none",
        )
        try:
            parsed = _extract_json_safe(raw)
            if isinstance(parsed, dict) and parsed.get("modules"):
                break
        except Exception:
            parsed = None
    if not isinstance(parsed, dict) or not parsed.get("modules"):
        raise RuntimeError("Could not generate course outline right now. Please try again.")

    clean_modules: list[dict[str, Any]] = []
    for i, m in enumerate(parsed.get("modules") or []):
        clean_modules.append(
            {
                "index": i,
                "title": str(m.get("title") or f"Module {i+1}").strip(),
                "objective": str(m.get("objective") or "").strip(),
                "summary": str(m.get("summary") or "").strip(),
                "theory": "",
                "example": "",
                "practice_task": "",
                "quiz": [],
                "loaded": False,
            }
        )

    record = {
        "slug": slug,
        "title": str(parsed.get("title") or clean_name).strip(),
        "description": str(parsed.get("description") or "").strip(),
        "level": level,
        "language": language,
        "pass_mark": PASS_MARK,
        "modules": clean_modules,
        "final_test": [],
        "usage_count": 1,
        "created_at": int(time.time()),
        "cached": False,
        "source": "fresh_outline",
    }

    # Save lightweight outline locally + in Supabase shared cache
    _local_stack_path(slug).write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
    await db_upsert(
        "kaushal_stacks",
        {
            "slug": slug,
            "title": record["title"],
            "description": record["description"],
            "level": level,
            "language": language,
            "modules_json": {"modules": clean_modules, "final_test": [], "pass_mark": PASS_MARK},
            "created_by": user_id if (user_id and user_id != "guest") else None,
            "usage_count": 1,
        },
        on_conflict="slug",
    )
    return record


async def _persist_stack_update(stack: dict[str, Any]) -> None:
    slug = stack["slug"]
    _local_stack_path(slug).write_text(json.dumps(stack, ensure_ascii=False, indent=2), encoding="utf-8")
    await db_upsert(
        "kaushal_stacks",
        {
            "slug": slug,
            "title": stack.get("title", slug),
            "description": stack.get("description", ""),
            "level": stack.get("level", "beginner"),
            "language": stack.get("language", "en-IN"),
            "modules_json": {
                "modules": stack.get("modules") or [],
                "final_test": stack.get("final_test") or [],
                "pass_mark": PASS_MARK,
            },
        },
        on_conflict="slug",
    )


async def get_or_generate_module(
    slug: str,
    module_index: int,
    user_id: Optional[str] = None,
) -> dict[str, Any]:
    """Lazy-load a single module's full lesson & quiz, caching it in Supabase for all users."""
    stack = await _load_cached_stack(slug)
    if not stack:
        raise FileNotFoundError("Skill stack not found.")
    modules = stack.get("modules") or []
    if module_index < 0 or module_index >= len(modules):
        raise ValueError("Invalid module index.")

    # Enforce sequential unlock on backend
    prog = await get_user_progress(slug, user_id)
    passed_set = set(int(x) for x in (prog.get("passed_modules") or []))
    if module_index > 0 and (module_index - 1) not in passed_set:
        raise PermissionError(f"Complete Module {module_index} with at least {PASS_MARK}% first.")

    mod = modules[module_index]
    if mod.get("loaded") and mod.get("theory") and isinstance(mod.get("quiz"), list) and len(mod.get("quiz")) >= 1:
        return {"module": mod, "cached": True}

    lang_code = stack.get("language", "en-IN")
    lang_label = LANGUAGES.get(lang_code, LANGUAGES["en-IN"])["name"]
    prompt = f"""Write Module {module_index + 1} for the course "{stack['title']}" (Level: {stack.get('level', 'beginner')}).
Module Title: {mod['title']}
Objective: {mod.get('objective', '')}
Language: {lang_label} ({lang_code})

Return ONLY a valid JSON object:
{{
  "theory": "Concise, clear lesson in Markdown (headings, bullets, bold key terms, ~150-200 words).",
  "example": "A concrete code snippet or worked practical example.",
  "practice_task": "1 short hands-on exercise.",
  "quiz": [
    {{
      "question": "Conceptual MCQ question?",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "answer_index": 0,
      "explanation": "Brief explanation."
    }}
  ]
}}
Rules: Exactly 3 quiz questions. answer_index must be 0, 1, 2, or 3.
"""
    parsed = None
    quiz: list[dict[str, Any]] = []
    for attempt in range(3):
        raw = await chat_105b(
            [
                {"role": "system", "content": "You are a concise technical educator. Output ONLY valid JSON. Escape all quotes and backslashes inside strings."},
                {"role": "user", "content": prompt if attempt == 0 else prompt + "\nCRITICAL: Strict valid JSON ONLY with theory AND exactly 3 quiz MCQ objects. Escape quotes and backslashes properly."},
            ],
            temperature=0.25 if attempt == 0 else 0.12,
            max_tokens=3200,
            reasoning_effort="none",
        )
        try:
            cand = _extract_json_safe(raw)
            if isinstance(cand, dict) and cand.get("theory"):
                cand_quiz = _normalize_quiz(cand.get("quiz"), max_q=4)
                parsed = cand
                quiz = cand_quiz
                if len(quiz) >= 2:
                    break
        except Exception:
            continue
    if not isinstance(parsed, dict) or not parsed.get("theory"):
        raise RuntimeError("Could not generate this module right now. Please try again.")
    if not quiz:
        raise RuntimeError("Module quiz could not be generated cleanly. Please tap Retry.")

    mod["theory"] = str(parsed.get("theory") or "").strip()
    mod["example"] = str(parsed.get("example") or "").strip()
    mod["practice_task"] = str(parsed.get("practice_task") or "").strip()
    mod["quiz"] = quiz
    mod["loaded"] = True
    modules[module_index] = mod
    stack["modules"] = modules
    await _persist_stack_update(stack)
    return {"module": mod, "cached": False}


async def get_or_generate_final_test(
    slug: str,
    user_id: Optional[str] = None,
) -> dict[str, Any]:
    """Lazy-load the comprehensive final test and cache it in Supabase for all users."""
    stack = await _load_cached_stack(slug)
    if not stack:
        raise FileNotFoundError("Skill stack not found.")
    modules = stack.get("modules") or []
    prog = await get_user_progress(slug, user_id)
    passed_set = set(int(x) for x in (prog.get("passed_modules") or []))
    missing = [i + 1 for i in range(len(modules)) if i not in passed_set]
    if missing:
        raise PermissionError(f"Pass all modules ({PASS_MARK}%+) before taking the final test. Pending: {missing}")

    if stack.get("final_test"):
        return {"final_test": stack["final_test"], "cached": True}

    titles = ", ".join(m.get("title", "") for m in modules)
    lang_code = stack.get("language", "en-IN")
    lang_label = LANGUAGES.get(lang_code, LANGUAGES["en-IN"])["name"]
    prompt = f"""Create a 6-question final assessment covering ALL modules of "{stack['title']}" ({titles}).
Language: {lang_label} ({lang_code}).
Return ONLY a valid JSON array:
[{{"question":"...","options":["A","B","C","D"],"answer_index":0,"explanation":"Brief explanation."}}]
"""
    parsed = None
    for attempt in range(2):
        raw = await chat_105b(
            [
                {"role": "system", "content": "Output ONLY a valid JSON array of 6 MCQ questions."},
                {"role": "user", "content": prompt},
            ],
            temperature=0.25 if attempt == 0 else 0.1,
            max_tokens=2600,
            reasoning_effort="none",
        )
        try:
            parsed = _extract_json_safe(raw)
            if isinstance(parsed, list) and parsed:
                break
        except Exception:
            parsed = None
    if not isinstance(parsed, list) or not parsed:
        raise RuntimeError("Could not generate final test right now. Please try again.")

    final_test = _normalize_quiz(parsed, max_q=6)
    stack["final_test"] = final_test
    await _persist_stack_update(stack)
    return {"final_test": final_test, "cached": False}


async def get_user_progress(slug: str, user_id: Optional[str]) -> dict[str, Any]:
    ukey = user_id or "guest"
    local_data: dict[str, Any] = {
        "passed_modules": [],
        "quiz_scores": {},
        "quiz_answers": {},
        "final_answers": [],
        "final_test_score": None,
    }
    p = _local_progress_path(ukey, slug)
    if p.exists():
        try:
            local_data.update(json.loads(p.read_text(encoding="utf-8")))
        except Exception:
            pass
    if user_id and user_id != "guest":
        rows = await db_select(
            "kaushal_progress",
            {"user_id": f"eq.{user_id}", "stack_slug": f"eq.{slug}", "select": "passed_modules,quiz_scores,final_test_score"},
        )
        if rows:
            r = rows[0]
            raw_scores = dict(r.get("quiz_scores") or {})
            # Extract cross-device synced answers stored under reserved keys in quiz_scores jsonb!
            remote_answers = raw_scores.pop("__answers__", {}) if isinstance(raw_scores.get("__answers__"), dict) else {}
            remote_final_ans = raw_scores.pop("__final_answers__", []) if isinstance(raw_scores.get("__final_answers__"), list) else []

            passed = sorted(set([int(x) for x in (r.get("passed_modules") or [])] + [int(x) for x in (local_data.get("passed_modules") or [])]))
            scores = {k: v for k, v in (local_data.get("quiz_scores") or {}).items() if not str(k).startswith("__")}
            for k, v in raw_scores.items():
                try:
                    scores[str(k)] = max(int(scores.get(str(k), 0) or 0), int(v or 0))
                except Exception:
                    continue
            merged_answers = dict(local_data.get("quiz_answers") or {})
            merged_answers.update(remote_answers)
            final_best = max(int(r.get("final_test_score") or 0), int(local_data.get("final_test_score") or 0)) or None
            merged = {
                "passed_modules": passed,
                "quiz_scores": scores,
                "quiz_answers": merged_answers,
                "final_answers": remote_final_ans or local_data.get("final_answers") or [],
                "final_test_score": final_best,
            }
            p.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf-8")
            return merged
    return local_data


async def _save_user_progress(slug: str, user_id: Optional[str], prog: dict[str, Any]) -> None:
    ukey = user_id or "guest"
    _local_progress_path(ukey, slug).write_text(json.dumps(prog, ensure_ascii=False, indent=2), encoding="utf-8")
    if user_id and user_id != "guest":
        # Pack quiz_answers & final_answers inside quiz_scores jsonb so they sync cross-device without extra migration!
        scores_payload = {k: v for k, v in (prog.get("quiz_scores") or {}).items() if not str(k).startswith("__")}
        scores_payload["__answers__"] = prog.get("quiz_answers") or {}
        if prog.get("final_answers"):
            scores_payload["__final_answers__"] = prog.get("final_answers")
        await db_upsert(
            "kaushal_progress",
            {
                "user_id": user_id,
                "stack_slug": slug,
                "passed_modules": prog["passed_modules"],
                "quiz_scores": scores_payload,
                "final_test_score": prog.get("final_test_score"),
                "updated_at": datetime.now(timezone.utc).isoformat(),
            },
            on_conflict="user_id,stack_slug",
        )


def _score_mcq(questions: list[dict[str, Any]], answers: list[int]) -> tuple[int, int, list[dict[str, Any]]]:
    if not questions:
        return 0, 0, []
    correct = 0
    results: list[dict[str, Any]] = []
    for i, q in enumerate(questions):
        chosen = answers[i] if i < len(answers) else -1
        is_right = int(chosen) == int(q["answer_index"])
        if is_right:
            correct += 1
        results.append(
            {
                "question_index": i,
                "chosen": chosen,
                "correct_index": q["answer_index"],
                "is_correct": is_right,
                "explanation": q.get("explanation", ""),
            }
        )
    pct = round((correct / len(questions)) * 100)
    return correct, pct, results


async def submit_module_quiz(
    slug: str,
    module_index: int,
    answers: list[int],
    user_id: Optional[str] = None,
) -> dict[str, Any]:
    stack = await _load_cached_stack(slug)
    if not stack:
        raise FileNotFoundError("Skill stack not found.")
    modules = stack.get("modules") or []
    if module_index < 0 or module_index >= len(modules):
        raise ValueError("Invalid module index.")

    prog = await get_user_progress(slug, user_id)
    passed_set = set(int(x) for x in (prog.get("passed_modules") or []))

    # Strictly enforce sequential unlock (cannot skip ahead!)
    if module_index > 0 and (module_index - 1) not in passed_set:
        raise PermissionError(f"Complete Module {module_index} with at least {PASS_MARK}% first.")

    quiz = modules[module_index].get("quiz") or []
    if not quiz:
        raise ValueError("This module's quiz is missing — please reopen the module to regenerate it.")
    correct, score_pct, details = _score_mcq(quiz, answers)
    passed = score_pct >= PASS_MARK

    prog.setdefault("quiz_scores", {})[str(module_index)] = max(
        int(prog.get("quiz_scores", {}).get(str(module_index), 0) or 0), score_pct
    )
    prog.setdefault("quiz_answers", {})[str(module_index)] = [int(a) for a in answers]
    if passed:
        passed_set.add(module_index)
        prog["passed_modules"] = sorted(passed_set)

    await _save_user_progress(slug, user_id, prog)
    return {
        "module_index": module_index,
        "correct": correct,
        "total": len(quiz),
        "score": score_pct,
        "pass_mark": PASS_MARK,
        "passed": passed,
        "results": details,
        "progress": prog,
    }


async def submit_final_test(
    slug: str,
    answers: list[int],
    learner_name: str,
    user_id: Optional[str] = None,
) -> dict[str, Any]:
    stack = await _load_cached_stack(slug)
    if not stack:
        raise FileNotFoundError("Skill stack not found.")
    modules = stack.get("modules") or []
    prog = await get_user_progress(slug, user_id)
    passed_set = set(int(x) for x in (prog.get("passed_modules") or []))

    # Strictly block final test if any module is unfinished
    missing = [i + 1 for i in range(len(modules)) if i not in passed_set]
    if missing:
        raise PermissionError(f"Pass all modules ({PASS_MARK}%+) before taking the final test. Pending: {missing}")

    questions = stack.get("final_test") or []
    correct, score_pct, details = _score_mcq(questions, answers)
    passed = score_pct >= PASS_MARK
    prog["final_test_score"] = max(int(prog.get("final_test_score") or 0), score_pct)
    prog["final_answers"] = [int(a) for a in answers]

    cert = None
    if passed:
        cert_id = f"BODHI-KSH-{uuid.uuid4().hex[:8].upper()}"
        issued_at = datetime.now(timezone.utc).isoformat()
        cert = {
            "cert_id": cert_id,
            "learner_name": (learner_name or "Learner").strip()[:80],
            "stack_slug": slug,
            "stack_title": stack["title"],
            "score": score_pct,
            "issued_at": issued_at,
            "disclaimer": "Certificate of completion for basics only. This is not an accredited qualification.",
        }
        prog["cert_id"] = cert_id
        prog["cert_learner_name"] = cert["learner_name"]
        prog["cert_issued_at"] = issued_at
        _local_cert_path(cert_id).write_text(json.dumps(cert, ensure_ascii=False, indent=2), encoding="utf-8")
        if user_id and user_id != "guest":
            await db_upsert(
                "kaushal_certificates",
                {
                    "cert_id": cert_id,
                    "user_id": user_id,
                    "learner_name": cert["learner_name"],
                    "stack_slug": slug,
                    "stack_title": stack["title"],
                    "score": score_pct,
                    "issued_at": issued_at,
                },
                on_conflict="cert_id",
            )

    await _save_user_progress(slug, user_id, prog)

    return {
        "correct": correct,
        "total": len(questions),
        "score": score_pct,
        "pass_mark": PASS_MARK,
        "passed": passed,
        "results": details,
        "certificate": cert,
        "progress": prog,
    }


async def verify_certificate(cert_id: str) -> Optional[dict[str, Any]]:
    clean = re.sub(r"[^A-Za-z0-9-]", "", cert_id or "").upper()
    if not clean:
        return None
    rows = await db_select(
        "kaushal_certificates",
        {"cert_id": f"eq.{clean}", "select": "cert_id,learner_name,stack_slug,stack_title,score,issued_at"},
    )
    if rows:
        r = dict(rows[0])
        r["disclaimer"] = "Certificate of completion for basics only. This is not an accredited qualification."
        return r
    p = _local_cert_path(clean)
    if p.exists():
        return json.loads(p.read_text(encoding="utf-8"))
    return None


def build_certificate_html(cert: dict[str, Any]) -> bytes:
    """Build a crisp standalone A4 landscape Certificate of Completion HTML document."""
    import html as _html

    name = _html.escape(str(cert.get("learner_name") or "Learner").strip())
    course = _html.escape(str(cert.get("stack_title") or "Course").strip())
    score = int(cert.get("score") or 0)
    cert_id = _html.escape(str(cert.get("cert_id") or "BODHI-KSH"))
    issued_raw = str(cert.get("issued_at") or "")
    try:
        date_str = datetime.fromisoformat(issued_raw.replace("Z", "+00:00")).strftime("%B %d, %Y")
    except Exception:
        date_str = datetime.now(timezone.utc).strftime("%B %d, %Y")
    disclaimer = _html.escape(
        str(cert.get("disclaimer") or "Certificate of completion for basics only. This is not an accredited qualification.")
    )

    doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>{name} — {course} Certificate</title>
  <style>
    @page {{ size: A4 landscape; margin: 0; }}
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{
      width: 297mm;
      height: 210mm;
      background: #FAF5EB;
      color: #1C1917;
      font-family: 'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12mm;
    }}
    .frame-outer {{
      width: 100%;
      height: 100%;
      border: 3px solid #1C1917;
      border-radius: 10px;
      padding: 7px;
      background: radial-gradient(circle at 50% 0%, #FFFBEB 0%, #FAF5EB 62%, #F3E9D2 100%);
      position: relative;
    }}
    .frame-inner {{
      width: 100%;
      height: 100%;
      border: 1.8px solid #D97706;
      border-radius: 6px;
      padding: 16mm 22mm 14mm;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-between;
      text-align: center;
      position: relative;
    }}
    .corner {{
      position: absolute;
      width: 26px;
      height: 26px;
      border-color: #B45309;
      border-style: solid;
    }}
    .corner.tl {{ top: 10px; left: 10px; border-width: 3px 0 0 3px; }}
    .corner.tr {{ top: 10px; right: 10px; border-width: 3px 3px 0 0; }}
    .corner.bl {{ bottom: 10px; left: 10px; border-width: 0 0 3px 3px; }}
    .corner.br {{ bottom: 10px; right: 10px; border-width: 0 3px 3px 0; }}
    .brand-row {{
      display: flex;
      align-items: center;
      gap: 10px;
    }}
    .brand-name {{
      font-family: Georgia, serif;
      font-size: 22px;
      font-weight: 700;
      letter-spacing: 0.04em;
      color: #1C1917;
    }}
    .brand-deva {{
      color: #B45309;
      font-weight: 600;
    }}
    .eyebrow {{
      margin-top: 8px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      color: #B45309;
    }}
    .presented {{
      font-size: 14px;
      color: #57534E;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      margin-bottom: 6px;
    }}
    .learner-name {{
      font-family: Georgia, 'Times New Roman', serif;
      font-size: 46px;
      font-weight: 700;
      color: #1C1917;
      letter-spacing: -0.01em;
      padding: 0 24px 10px;
      border-bottom: 2px solid #D97706;
      display: inline-block;
      max-width: 90%;
    }}
    .completed-line {{
      margin-top: 14px;
      font-size: 15px;
      color: #57534E;
    }}
    .course-title {{
      margin-top: 6px;
      font-family: Georgia, serif;
      font-size: 28px;
      font-weight: 700;
      color: #1C1917;
    }}
    .score-seal {{
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin-top: 14px;
      padding: 6px 18px;
      border-radius: 999px;
      background: #FEF3C7;
      border: 1.5px solid #D97706;
      color: #92400E;
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 0.04em;
    }}
    .meta-row {{
      width: 100%;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-top: 1px solid #E5D9C3;
      padding-top: 12px;
      margin-top: 10px;
    }}
    .meta-col {{
      text-align: left;
      font-size: 12px;
      color: #57534E;
    }}
    .meta-col strong {{
      display: block;
      font-size: 13.5px;
      color: #1C1917;
      margin-top: 2px;
    }}
    .meta-col.center {{ text-align: center; }}
    .meta-col.right {{ text-align: right; }}
    .disclaimer {{
      font-size: 10px;
      color: #78716C;
      margin-top: 6px;
    }}
  </style>
</head>
<body>
  <div class="frame-outer">
    <div class="frame-inner">
      <div class="corner tl"></div>
      <div class="corner tr"></div>
      <div class="corner bl"></div>
      <div class="corner br"></div>

      <div>
        <div class="brand-row" style="justify-content:center;">
          <svg width="34" height="34" viewBox="0 0 96 96" aria-hidden="true">
            <path d="M48 9 C44.5 20.5, 19 32, 19 54 C19 68.5, 31.5 79, 48 79 Z" fill="#F59E0B"/>
            <path d="M48 9 C51.5 20.5, 77 32, 77 54 C77 68.5, 64.5 79, 48 79 Z" fill="#C2410C"/>
            <path d="M48 25 C49.9 37.5, 55.6 43.3, 63 45.5 C55.6 47.7, 49.9 53.5, 48 67 C46.1 53.5, 40.4 47.7, 33 45.5 C40.4 43.3, 46.1 37.5, 48 25 Z" fill="#FFFDF7"/>
            <path d="M48 77 L48 87" stroke="#B45309" stroke-width="5" stroke-linecap="round"/>
          </svg>
          <span class="brand-name">Bodhi · <span class="brand-deva">कौशल</span></span>
        </div>
        <div class="eyebrow">Certificate of Completion</div>
      </div>

      <div>
        <div class="presented">This certifies that</div>
        <div class="learner-name">{name}</div>
        <div class="completed-line">has successfully completed the fundamentals track for</div>
        <div class="course-title">{course}</div>
        <div class="score-seal">★ Final Assessment Score: {score}%</div>
      </div>

      <div style="width:100%;">
        <div class="meta-row">
          <div class="meta-col">Date Issued<strong>{date_str}</strong></div>
          <div class="meta-col center">Certificate ID<strong style="font-family:monospace;">{cert_id}</strong></div>
          <div class="meta-col right">Issued By<strong>Bodhi Learning</strong></div>
        </div>
        <div class="disclaimer">{disclaimer}</div>
      </div>
    </div>
  </div>
</body>
</html>"""
    return doc.encode("utf-8")


def build_certificate_pdf(cert: dict[str, Any]) -> bytes:
    """Render a crisp A4 landscape vector PDF certificate (Chrome/Edge + PyMuPDF fallback)."""
    from backend.features.spaces.exporters import render_html_to_pdf_bytes

    html_bytes = build_certificate_html(cert)
    pdf_bytes = render_html_to_pdf_bytes(html_bytes, timeout_sec=35)
    if pdf_bytes:
        return pdf_bytes

    # Clean landscape fallback via PyMuPDF
    import fitz

    doc = fitz.open()
    page = doc.new_page(width=842, height=595)
    page.draw_rect(fitz.Rect(24, 24, 818, 571), color=(0.11, 0.10, 0.09), width=2.5)
    page.draw_rect(fitz.Rect(34, 34, 808, 561), color=(0.85, 0.47, 0.02), width=1.5)
    page.insert_text((340, 110), "BODHI  |  KAUSHAL", fontsize=18, fontname="hebo", color=(0.71, 0.33, 0.04))
    page.insert_text((285, 145), "CERTIFICATE OF COMPLETION", fontsize=16, fontname="hebo", color=(0.11, 0.10, 0.09))
    page.insert_text((210, 260), str(cert.get("learner_name") or "Learner"), fontsize=34, fontname="tibo", color=(0.11, 0.10, 0.09))
    page.insert_text((210, 320), f"Completed: {cert.get('stack_title') or 'Course'}", fontsize=20, fontname="helv", color=(0.25, 0.23, 0.21))
    page.insert_text((210, 370), f"Score: {cert.get('score', 0)}%   |   ID: {cert.get('cert_id', '')}", fontsize=13, fontname="helv", color=(0.45, 0.42, 0.38))
    page.insert_text((210, 520), str(cert.get("disclaimer") or ""), fontsize=9, fontname="helv", color=(0.5, 0.48, 0.45))
    return doc.tobytes()
