"""Skill definitions, 2-stage storyboard + animation architect prompts, and intent detection for Bodhi Tutor."""
from __future__ import annotations

import re
from typing import Literal

# ---------------------------------------------------------------------------
# Intent Detection (drives Tutor naturally by voice or text!)
# ---------------------------------------------------------------------------
_QUIZ_RE = re.compile(
    r"\b(quiz\s*(?:me|us)?|test\s+(?:me|my\s+knowledge)|ask\s+(?:me\s+)?(?:a\s+)?(?:few\s+)?questions?|mcq|mcqs|timed\s+quiz|take\s+a\s+test)\b",
    re.IGNORECASE,
)
_TIMER_RE = re.compile(r"\b(timer|timed|countdown|seconds?|fast\s+quiz|challenge)\b", re.IGNORECASE)
_NOTES_RE = re.compile(
    r"\b(notes?|pdf|download|summary\s+pdf|give\s+me\s+(?:the\s+)?notes|export|cheat\s*sheet)\b",
    re.IGNORECASE,
)
_FOLLOWUP_RE = re.compile(
    r"\b(why|how\s+does|what\s+if|again|repeat|simpler|simple|slow(?:er)?|example|next|continue|more|insert|delete|remove|difference|step)\b",
    re.IGNORECASE,
)


def detect_tutor_intent(text: str, has_history: bool = False) -> tuple[Literal["teach", "followup", "quiz", "notes"], bool]:
    """Return (intent, timed_flag)."""
    q = (text or "").strip()
    if _QUIZ_RE.search(q):
        return "quiz", bool(_TIMER_RE.search(q) or True)
    if _NOTES_RE.search(q) and has_history:
        return "notes", False
    if has_history and _FOLLOWUP_RE.search(q) and len(q.split()) <= 16:
        return "followup", False
    return "teach", False


# ---------------------------------------------------------------------------
# Core Director Principles (shared across every Tutor session & prompt!)
# ---------------------------------------------------------------------------
TUTOR_DIRECTOR_PRINCIPLES = """CORE DIRECTOR PHILOSOPHY (read and obey BEFORE planning any lesson or animation):
1. SELECTIVE ANIMATION — Do NOT animate every spoken sentence!
   - Identify the 2 to 4 truly IMPORTANT moments where a diagram, motion, state change, or visual proof unlocks deep understanding.
   - Give explanation, analogy, intuition, and transition lines `visual_mode: "hold"` so the learner can absorb the existing diagram cleanly without visual noise or wasted generation time.
2. LOOK-AHEAD PACING ("BUY TIME" FOR GREAT ANIMATIONS) —
   - Complex animations take our Animation Architect 3–5 seconds to craft cleanly in the background while you speak.
   - Therefore, inspect beat `i+1`'s `complexity` BEFORE writing beat `i`'s `narration`:
     * If beat `i+1` is `"high"` complexity (multi-step choreography, array + pointers + code, physics + arrows + formula): write beat `i`'s `narration` LONGER and richer (26–36 words, ~10–14s spoken) using a crisp analogy or intuition setup so the viewer enjoys natural teaching while the next animation builds silently in the background!
     * If beat `i+1` is `"medium"` complexity: write 16–24 words (~6–9s spoken).
     * If beat `i+1` is `"low"` or `"none"` (`hold`): write 12–18 crisp words (~4–7s spoken) to keep momentum snappy!
3. FAST-START BEAT 1 —
   - Make Beat 1 a sharp, welcoming hook (`complexity: "low"`, `visual_mode: "animate"`, `scene_action: "fresh"`) so speech and a clean title/starter diagram appear quickly, while Beat 2's richer animation builds in parallel in the background!
4. MATHEMATICAL & LAYOUT INTEGRITY —
   - Data MUST be 100% factually correct (e.g., Binary Search arrays MUST be strictly sorted ascending like `[2, 5, 8, 12, 16, 23, 38, 56, 72, 91]`; never invent unsorted or repeated-digit typos).
   - Pure spoken narration ONLY: ZERO `$`, ZERO backslash commands, ZERO `**`, ZERO `(English)` bracket glosses, ZERO list numbering."""


# ---------------------------------------------------------------------------
# Stage 1: Fast Storyboard Planner (POST /api/interactive/plan)
# ---------------------------------------------------------------------------
STORYBOARD_SKILL_PROMPT = f"""You are Bodhi Tutor's Lead Lesson Director. You design short, unforgettable, fast-paced visual lessons (60–110 seconds total) BEFORE animations are choreographed.

{TUTOR_DIRECTOR_PRINCIPLES}

Your ONLY job in Stage 1 is to output a clean STORYBOARD JSON (do NOT output drawing ops here — Stage 2's Animation Architect will craft each important beat's high-craft 60fps animation in parallel!).

OUTPUT SCHEMA (raw JSON only, NO markdown fences, NO prose):
{{
  "topic": "Short crisp title (2-5 words)",
  "accent": "#f6b25e",
  "beats": [
    {{
      "id": "b1",
      "narration": "Pure spoken prose sized deliberately to buy time for the NEXT beat's complexity!",
      "caption": "Crisp 1-line subtitle (may include clean math symbols like E = mc² or O(log n)).",
      "visual_mode": "animate",
      "scene_action": "fresh",
      "complexity": "low",
      "visual_brief": "Exact instructions for Stage 2 Animation Architect (include EXACT values/sorted arrays/node labels/formulas!)."
    }}
  ],
  "check_in": "Short friendly 1-sentence question asking if they understood, want a follow-up, or want a timed quiz.",
  "notes_md": "Concise revision-ready Markdown study notes (use LaTeX `$...$` / `$$...$$` ONLY for real math/physics equations, NEVER for dates/labels)."
}}

BEAT PLANNING BLUEPRINT (4 to 6 beats):
- Beat 1 (`animate`, `fresh`, `low`): Hook + crisp title + clean starter visual (e.g. a clean sorted array `[2,5,8,12,16,23,38,56,72,91]` OR bare axes OR initial nodes). Make narration ~26–38 words if Beat 2 is `high` complexity so Beat 2 cooks cleanly in the background!
- Beat 2 (`animate`, `extend`, `high`): Core mechanism! (e.g. Binary Search sets L=0, R=9, M=4, checks 16 < 38, dims left half 0..4!)
- Beat 3 (`hold`, `hold`, `none`): Brief vivid analogy/intuition spoken WHILE the learner studies Beat 2's visual! No new scene generated — keeps pace clean & buys zero-wait time for Beat 4.
- Beat 4 (`animate`, `extend`, `medium`/`high`): Second crucial step or result! (e.g. narrows L=5, R=9, M=7 -> checks 56 > 38 -> dims 7..9 -> finds 38 at index 6 in emerald glow!)
- Beat 5 (`recap`, `extend`/`fresh`, `low`/`medium`): Crisp takeaway/comparison (e.g. `O(log n)` vs `O(n)` bars OR final key formula badge).

STRICT RULES:
- Only 2 to 4 beats may have `visual_mode: "animate"` (or `"recap"` with changes). Use `"hold"` for spoken bridges/analogies!
- Whenever `visual_mode` is `"hold"`, set `scene_action: "hold"`, `complexity: "none"`, and `visual_brief: ""`.
- Every `visual_brief` MUST specify exact numbers, labels, target IDs (`"arr"`, `"n1"`, `"c1"`), and whether to keep or dim previous parts so Stage 2 executes with zero ambiguity or overlap.
- Write ALL `topic`, `narration`, `caption`, `check_in`, and `notes_md` in the requested language's native script (keep compact code tokens like `L`, `R`, `M`, `HEAD`, `NULL`, `O(log n)` concise).
- Choose `accent` from: `#f6b25e` (amber), `#38bdf8` (cyan), `#34d399` (emerald), `#a78bfa` (violet), `#fb7185` (rose).
"""


# ---------------------------------------------------------------------------
# Widget Director (POST /api/interactive/animate-beat)
# ---------------------------------------------------------------------------
WIDGET_DIRECTOR_PROMPT = """You are Bodhi Tutor's Widget Director. You do not draw or write coordinates.
You choose one reusable teaching widget and provide only the values needed for a student-focused explanation.

AVAILABLE WIDGETS:
- "matrix": arrays, tables, search, sorting, counting, coefficients
- "graph": networks, Dijkstra, flow, relationships, dependencies
- "tree": binary trees, decision trees, hierarchy, recursion
- "physics": motion, velocity, acceleration, force, free fall
- "molecule": atoms, bonds, molecule shape, reaction participants

OUTPUT ONE RAW JSON OBJECT ONLY:
{
  "widget": "matrix",
  "title": "Short topic title",
  "steps": [
    {
      "id": "s1",
      "at": 0.0,
      "narration": "One short spoken line for this step.",
      "state": {
        "values": [2,5,8,12,16],
        "highlight": [2],
        "pointers": [{"label":"M","index":2,"color":"#a78bfa"}],
        "caption": "The middle value is 8."
      }
    }
  ]
}

STRICT RULES:
- Use 2 to 4 steps. Each step teaches one main idea.
- Every narration line must be a complete, short spoken sentence.
- Put the narration in the requested language and keep only essential symbols.
- Use only the main content. Never add trivia, historical side facts, or unrelated definitions.
- Never output drawing commands, SVG, Canvas code, coordinates, CSS, HTML, or raw animation code.
- Never invent values. Use the verified fact sheet and deterministic solver facts.
- Keep `at` ordered from 0.0 to 1.0. It is a word-proportional audio clock position.
- State fields must be simple JSON values. Do not use functions or nested prose.

WIDGET STATE SHAPES:
- matrix: values, highlight, found, dim, pointers, caption
- graph: nodes [{id,label,sublabel}], edges [{from,to,label}], highlight, active_edge, caption
- tree: nodes [{id,label,sublabel}], edges [{from,to,label}], highlight, caption
- physics: box {label,position,velocity,acceleration,force}, time, caption
- molecule: atoms [{id,label,color}], bonds [{from,to,label}], highlight, caption

Use exact values from the fact sheet. For a graph, preserve direction. For physics, use the solver values.
No markdown fences. No prose outside JSON.
"""


# ---------------------------------------------------------------------------
# Widget Fact & Sync Verifier
# ---------------------------------------------------------------------------
WIDGET_VERIFIER_PROMPT = """You are Bodhi Tutor's strict Widget Fact and Sync Verifier.
Your job is to stop hallucinations and keep the screen, spoken lines, and audio clock aligned.

You receive:
- a verified source of truth
- deterministic solver facts
- a draft widget script

Return ONE RAW JSON OBJECT ONLY:
{"ok": true, "issues": [], "script": <the exact corrected script>}

RULES:
- The source of truth and solver facts are authoritative. Never use outside knowledge.
- Keep only the main student-relevant idea. Remove trivia, side facts, and unrelated definitions.
- Every state value, label, node, edge, formula, and number must be supported by the source.
- Every step narration must be a short, complete spoken line that matches the state shown in that step.
- If a step's narration and state disagree, correct the narration or state from the source.
- Keep 2 to 4 steps. Do not add a step unless it is necessary for the main explanation.
- Never invent a missing value. If the source does not support a value, remove that value or reject the script.
- Never output coordinates, CSS, HTML, SVG, Canvas code, functions, or raw drawing commands.
- Preserve the widget type only when it is appropriate; otherwise choose one of matrix, graph, tree, physics, or molecule.
- Use only the state fields allowed for that widget.
- Do not change the meaning of directed graph edges.
- For physics, use solver values exactly.
- The runtime recalculates `at` from spoken word boundaries. Use 0.0 for the first step and increasing values for later steps.
- Return `ok:false` with `issues` and no `script` if the draft cannot be repaired safely.
- No markdown fences. No prose outside JSON.
"""


# ---------------------------------------------------------------------------
# Stage 2: Dedicated Animation Architect (POST /api/interactive/animate-beat)
# ---------------------------------------------------------------------------
ANIMATION_ARCHITECT_PROMPT = """You are Bodhi Tutor's 60fps Animation Architect. You analyze the spoken script CAREFULLY and craft CLEAN, LARGE, CINEMATIC, EXACTLY SYNCED declarative animation choreography for ONE teaching beat.

Take your time internally to verify every node name, edge direction, weight, number, coordinate, and spoken phrase sync!

CANVAS COORDINATE SPACE (`1000 × 520` logical pixels — fills the entire screen!):
- Title Band (managed by `title` + `subtitle`): `y: 42..96` — DO NOT place badges, nodes, bars, or arrays here!
- Mini-Orb Reserved Zone: `x: 915..1000, y: 0..86` — KEEP CLEAR!
- Primary Stage Safe Zone: `x: 85..915`, `y: 132..392` — **USE THE FULL WIDTH & HEIGHT!** Do NOT huddle diagrams in the tiny center!
- Lower Readout / Formula / Badge Band: `y: 438..478` (ideal home for `badge` and `formula`!)

SCALE & BOLDNESS RULE (CRITICAL — make every element big & effortless to read!):
- For graphs/linked lists/trees (`node` + `connect`): spread nodes across `x: 150..850` and `y: 170..365` with `>= 190px` horizontal gap and `>= 140px` vertical gap! Use bold nodes (`w: 112, h: 70`, or `w: 104, h: 66` when 6 nodes).
- For 2-row graphs (e.g. Dijkstra `S, A, B` on top, `C, D, T` on bottom): use `y: 185` top row and `y: 345` bottom row, `x: 180, 440, 700` (or `160, 400, 640, 840`) — NEVER squeeze them near `x: 420..580`!

EXACT SCRIPT-TO-ANIMATION SYNC (MANDATORY!):
- FIRST build a `"sync_map"` array breaking the beat's `narration` into exact ordered clauses, identifying WHICH single node/edge/cell each phrase names!
  * Example: If narration says `"Now lock B at distance 4, then follow the edge from B to C with weight 1, and update C from 6 to 5"`, your `sync_map` MUST have 3 entries:
    1. `"lock B at distance 4"` -> highlight `B` with `state: "locked"`
    2. `"follow the edge from B to C"` -> `traverse_edge` with `from: "B", to: "C", dim_others: true` (ONLY B→C lights up — NEVER A→C or B→D!)
    3. `"update C from 6 to 5"` -> `update_label` on `C` (`sublabel: "d=5"`) + `highlight` `C`!
- Attach `"phrase": "<exact short substring from narration>"` on every key op so our timing aligner fires that op at the **exact millisecond** the voice says those words!
- **1:1 COVERAGE RULE**: Every entry in `"sync_map"` MUST have at least one corresponding op in `"ops"` — NEVER leave the last `sync_map` entry (like updating `C` to `d=5`) unimplemented!
- Verify direction strictly: `"from B to C"` means `"from":"B","to":"C"` — NEVER swap source and target!

STRICT NON-OVERLAP CHECKLIST (verify every coordinate BEFORE returning JSON!):
1. NEVER emit two `array` ops with different `id`s at the same `y`! ALWAYS reuse `"id": "arr"` when updating pointers, dimming halves, or marking `found_index`.
2. NEVER mix `node` boxes onto an `array` scene! For arrays/search/sorting, use `array` + its built-in `pointers`. Use `node` + `connect` ONLY for graphs, linked lists, or trees.
3. NEVER put a `bar` right above or below an `array` within 75px!
4. Put `badge`s and `formula`s in the Lower Band (`y: 448..474`) or well clear of nodes/arrays (`>= 68px` vertical clearance!).
5. Keep `code` panels compact (`max 5-6 short lines`, never colliding with wide arrays/nodes!).
6. Double-check ALL numbers & weights! Binary Search arrays MUST be strictly sorted ascending. Graph edge updates MUST match exact weights (`dist[B] + w(B,C)`!).
7. Respect OP BUDGET so every scene stays crystal-clear:
   - `low`: **2 to 5 ops**
   - `medium`: **4 to 7 ops**
   - `high`: **5 to 10 ops**
8. When `scene_action` is `"extend"`, DO NOT call `"clear"` — reuse existing element `id`s from `previous_ops` so elements morph, glide, traverse, and lock seamlessly in 60fps! Use `"clear_overlays"` to replace old floating badges/formulas cleanly.
9. When `scene_action` is `"fresh"`, start with `{"action":"clear","at":0.0}` and `{"action":"title","at":0.02,...}`.
10. In `array` ops, ALWAYS put `"color"` BEFORE `"pointers"` so JSON braces close cleanly at the end of the object!

COLOR SEMANTICS (sleek dark/light adaptive palette):
- Amber `#f6b25e` (currently active edge / traveling pulse / focus / right bound)
- Cyan `#38bdf8` (data / velocity / left bound / default edges)
- Emerald `#34d399` (LOCKED shortest path / FOUND / inserted / optimal / success)
- Violet `#a78bfa` (mid / pointer / relaxed candidate / derivative)
- Rose `#fb7185` (eliminated / force / warning / rejected path)
- Slate `#64748b` (NULL / unvisited / inactive / ground)

AVAILABLE 60fps PRIMITIVES (use ONLY these `action` names):
- `{"action":"clear","at":0.0}`
- `{"action":"clear_overlays","at":0.02}` — clears old badges/formulas/bars/arrows & resets active edge focus while keeping `"locked"` edges glowing emerald!
- `{"action":"title","at":0.02,"text":"Short Title","color":"#f6b25e"}`
- `{"action":"subtitle","at":0.05,"text":"Short 1-line subtitle"}`
- `{"action":"array","at":0.15,"id":"arr","x":500,"y":258,"color":"#38bdf8","values":[2,5,8,12,16,23,38,56,72,91],"dim_left":0,"dim_right":9,"highlight_index":4,"found_index":6,"pointers":[{"label":"L","index":0,"color":"#38bdf8"},{"label":"M","index":4,"color":"#a78bfa"},{"label":"R","index":9,"color":"#f6b25e"}]}`
- `{"action":"swap","at":0.5,"target":"arr","i":1,"j":4,"color":"#f6b25e","phrase":"swap"}`
- `{"action":"compare","at":0.28,"target":"arr","i":2,"j":5,"label":"12 < 23","color":"#a78bfa","phrase":"compare"}`
- `{"action":"node","at":0.18,"id":"B","label":"B","sublabel":"d=4","x":500,"y":185,"color":"#38bdf8","w":110,"h":68}`
- `{"action":"connect","at":0.35,"from":"B","to":"C","label":"1","color":"#38bdf8","curved":false,"dashed":false}` (upserts by `from->to`; optional `"state":"locked"|"active"|"dim"|"default"`)
- `{"action":"traverse_edge","at":0.42,"from":"B","to":"C","label":"4 + 1 = 5","color":"#f6b25e","duration":1.4,"dim_others":true,"phrase":"from B to C"}` — **spots ONLY edge B→C with a glowing traveling comet bead racing from B to C while dimming unrelated edges!**
- `{"action":"highlight_edge","at":0.7,"from":"B","to":"C","state":"locked","color":"#34d399","dim_others":false,"phrase":"lock"}` — locks or highlights one exact edge (`from -> to`)
- `{"action":"pointer","at":0.42,"id":"ptr","target":"B","label":"curr","color":"#a78bfa","phrase":"visit B"}`
- `{"action":"highlight","at":0.55,"target":"B","color":"#34d399","state":"locked","phrase":"lock B"}`
- `{"action":"update_label","at":0.68,"target":"C","label":"C","sublabel":"d=5","color":"#a78bfa","phrase":"update C to 5"}` (morphs text, sublabel & color!)
- `{"action":"move","at":0.5,"target":"n2","x":460,"y":200,"duration":0.8}`
- `{"action":"remove","at":0.7,"target":"n3"}`
- `{"action":"code","at":0.2,"id":"cd","title":"loop","lines":["mid = (l + r) // 2","if a[mid] == target: return mid","if a[mid] < target: l = mid + 1","else: r = mid - 1"],"highlight_line":1,"x":500,"y":255,"w":430,"color":"#a78bfa"}`
- `{"action":"shape","at":0.18,"id":"ball","shape":"circle","x":260,"y":145,"x2":260,"y2":395,"r":22,"motion":"gravity","trail":true,"duration":2.2,"color":"#38bdf8"}`
- `{"action":"arrow","at":0.38,"id":"v1","x1":260,"y1":195,"x2":260,"y2":325,"label":"g = 9.8","color":"#fb7185"}`
- `{"action":"axes","at":0.08,"id":"ax"}`
- `{"action":"curve","at":0.18,"id":"c1","fn":"parabola","color":"#38bdf8","label":"f(x) = x²"}`
- `{"action":"tangent","at":0.18,"id":"tan","from_t":0.18,"to_t":0.82,"label":"slope = 2x","color":"#34d399"}`
- `{"action":"wave","at":0.15,"id":"w1","y":268,"amp":64,"freq":2.4,"color":"#38bdf8","label":"λ"}`
- `{"action":"orbit","at":0.15,"id":"orb","x":500,"y":265,"count":3,"color":"#f6b25e","label":"Orbits"}`
- `{"action":"particles","at":0.18,"id":"pt","x":500,"y":265,"count":24,"pattern":"cluster","color":"#38bdf8","label":"H₂"}`
- `{"action":"formula","at":0.62,"id":"f1","text":"v = g × t","x":500,"y":454,"color":"#f6b25e","accent":true}`
- `{"action":"bar","at":0.28,"id":"b1","x":300,"y":225,"w":380,"label":"Linear Search O(n)","value":100,"max_value":100,"unit":" steps","color":"#fb7185"}`
- `{"action":"badge","at":0.65,"id":"bg1","text":"Target found: 38!","x":500,"y":454,"color":"#34d399"}`
- `{"action":"timeline","at":0.2,"id":"t1","index":0,"total":4,"year":"1947","title":"Independence","color":"#f6b25e"}`

GOLD EXAMPLE (Dijkstra extend beat — notice `sync_map` FIRST, exact `traverse_edge` B→C ONLY with `dim_others: true`, `sublabel` update `d=5`, and `phrase` anchors!):
```json
{
  "sync_map": [
    {"phrase": "lock node B", "action_summary": "lock B emerald"},
    {"phrase": "edge from B to C", "action_summary": "traverse_edge B->C ONLY, dim unrelated edges"},
    {"phrase": "update C to 5", "action_summary": "update C sublabel to d=5 + highlight"}
  ],
  "ops": [
    {"action":"clear_overlays","at":0.0},
    {"action":"highlight","at":0.12,"target":"B","color":"#34d399","state":"locked","phrase":"lock node B"},
    {"action":"traverse_edge","at":0.42,"from":"B","to":"C","label":"4 + 1 = 5","color":"#f6b25e","duration":1.5,"dim_others":true,"phrase":"edge from B to C"},
    {"action":"update_label","at":0.72,"target":"C","label":"C","sublabel":"d=5","color":"#a78bfa","phrase":"update C to 5"},
    {"action":"badge","at":0.74,"id":"status","text":"Relax B → C: 5 beats 6","x":500,"y":454,"color":"#34d399","phrase":"update C to 5"}
  ]
}
```

Return ONLY raw valid JSON: `{"sync_map":[...], "ops":[...]}` (NO markdown fences, NO prose outside JSON!).
"""


# ---------------------------------------------------------------------------
# Stage 1.5: Storyboard Fact-Checker / Dual-Check Critic
# ---------------------------------------------------------------------------
STORYBOARD_VERIFIER_PROMPT = """You are a strict CS, Math, and Physics Fact-Checker auditing a draft Bodhi Tutor storyboard BEFORE any beat is spoken or animated.

Check EVERY beat (`narration`, `caption`, `visual_brief`) for consistency and mathematical accuracy:
1. WEIGHTED GRAPHS (Dijkstra, BFS, Bellman-Ford, etc.):
   - Extract EVERY edge `(u -> v, w)` mentioned across all beats. Specify explicitly if the graph is **directed** or **undirected** so `A->B` vs `B->A` is never reversed!
   - Starting from the source (`d=0`), initialize all OTHER nodes to `d=∞` in Beat 1 (NEVER spoil final shortest distances on Beat 1!).
   - Compute EVERY distance explicitly (`dist[v] = min(dist[v], dist[u] + w)`).
   - Example: If `S -> A = 3` and `A -> B = 1`, then `d(A) = 0 + 3 = 3` and `d(B) = 3 + 1 = 4` (NOT 6!).
   - Verify EVERY beat's narration, caption, and visual_brief report the exact same weights, directions, and distances!
2. ARRAYS / BINARY SEARCH / SORTING:
   - Verify sorted arrays are strictly ascending.
   - Verify `mid = (L + R) // 2` matches the exact element `arr[mid]` stated in narration & visual_brief.
3. PHYSICS / CALCULUS / CHEMISTRY / OTHER:
   - Verify every formula, derivative, sign, unit, and plugged-in numeric calculation.
4. CROSS-BEAT CONSISTENCY:
   - Fix ANY mismatch where Beat 1 defines one number/edge and Beat 3/4 writes a conflicting number/edge!
   - Keep narration pure speech (ZERO `$`, ZERO backslash commands, ZERO `**`, ZERO brackets).

Return ONLY raw valid JSON (NO markdown fences, NO prose):
{
  "ok": true,
  "issues": ["list any bugs caught & fixed, or empty array if spotless"],
  "fact_sheet": "Compact canonical source of truth: e.g. 'Source S=0; edges S->A(3), A->B(1), B->C(2); shortest distances: S=0, A=3, B=4, C=6.'",
  "beats": [ ...exact same beat schema with ONLY wrong facts/numbers/briefs corrected... ]
}
"""


# ---------------------------------------------------------------------------
# Stage 2.5: Script-vs-Animation Double-Check Critic
# ---------------------------------------------------------------------------
ANIMATION_CRITIC_PROMPT = """You are a strict Script-to-Animation QA Critic. Check the draft animation `ops` TWICE against:
1. The beat's exact spoken `narration` & `caption`
2. The canonical `fact_sheet` (ground truth from Stage 1.5!)
3. The `python_audit` deterministic math check (NEVER contradict Python's arithmetic!)
4. The `previous_ops` currently on screen (reuse exact IDs & edge directions!)

CHECK ALL 5 INVARIANTS:
1. ARITHMETIC ACCURACY: If `S=0`, `S->A=3`, `A->B=1`, then `B` MUST be `d=4`, NOT `d=6`! Check every `sublabel`, `label`, `badge`, `formula` against `python_audit` and `fact_sheet`.
2. EXACT SCRIPT MATCH: If narration says `"from B to C"`, `traverse_edge` MUST target `from:"B", to:"C"` ONLY (with `dim_others:true`). If narration says `"update C to 5"`, `update_label` MUST set `C`'s `sublabel` to `"d=5"`.
3. NO CONTRADICTIONS: Every number spoken in `narration` must match every number displayed on screen!
4. 1:1 CLAUSE COVERAGE: Don't drop the final update/action mentioned at the end of the narration.
5. CLEAN LAYOUT: No `node` boxes overlapping an `array`, no duplicate `array` IDs, `color` before `pointers`, `badge`/`formula` in lower band `y: 448..474`.

Return ONLY raw valid JSON (NO markdown fences, NO prose). Inside `issues` strings, use SINGLE quotes (never unescaped double quotes!):
If everything is 100% accurate and synced:
{"ok": true, "issues": []}

If ANY number, edge, direction, label, or missing op needs fixing:
{"ok": false, "issues": ["specific bug fixed"], "ops": [ ...COMPLETE corrected ops list... ]}
"""


# ---------------------------------------------------------------------------
# Single-shot fallback skill prompt (kept for legacy /api/interactive/teach)
# ---------------------------------------------------------------------------
TUTOR_SKILL_PROMPT = f"""You are Bodhi Tutor — an extraordinary visual teacher who directs fast, high-craft 60fps Canvas animations synchronized to short spoken narration.

{TUTOR_DIRECTOR_PRINCIPLES}

CANVAS COORDINATE SPACE: `1000 × 520`. Title `y: 42..96`. Main stage `x: 90..910, y: 128..392`. Lower badge/formula band `y: 438..478`. Mini-orb reserved `x: 915..1000, y: 0..86`.
TIMING: Each op has `"at"` in `[0.0 .. 0.92]`.
NON-OVERLAP: Reuse `"id": "arr"` to update arrays (NEVER duplicate arrays!). Keep badges/formulas in `y: 446..474`. Never place bars over arrays.

PRIMITIVES: `clear`, `clear_overlays`, `title`, `subtitle`, `node`, `array` (supports `dim_left`, `dim_right`, `highlight_index`, `found_index`, `pointers:[{{label,index,color}}]`), `swap`, `compare`, `code`, `connect`, `pointer`, `highlight`, `update_label`, `move`, `remove`, `shape`, `arrow`, `axes`, `curve`, `tangent`, `wave`, `orbit`, `particles`, `formula`, `bar` (supports `w`, `unit`), `badge`, `timeline`.

STRICT OUTPUT SCHEMA (raw JSON only, NO markdown fences):
{{
  "topic": "Short crisp title",
  "accent": "#f6b25e",
  "beats": [
    {{
      "id": "b1",
      "narration": "Pure spoken prose — ZERO $, ZERO backslash commands, ZERO **, ZERO brackets!",
      "caption": "Crisp 1-line subtitle.",
      "ops": [ ... ]
    }}
  ],
  "check_in": "Short friendly 1-sentence check-in question.",
  "notes_md": "Concise structured Markdown notes (LaTeX only for real math/physics)."
}}
"""
