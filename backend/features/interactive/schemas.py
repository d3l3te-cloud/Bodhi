"""Pydantic schemas for Bodhi Tutor's 2-stage storyboard director & validated 60fps animation DSL."""
from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field

OpAction = Literal[
    "clear",
    "clear_overlays", # wipe floating badges/formulas/bars/arrows while keeping core diagram
    "title",
    "subtitle",
    "node",           # rounded box/node (CS structures: linked lists, trees, states)
    "array",          # horizontal array row of cells with pointers & dim ranges (upserts by id!)
    "swap",           # physical 60fps arc swap of two indices i <-> j in an array
    "compare",        # glowing bracket arc comparing indices i and j in an array
    "code",           # sleek compact pseudocode/code card with highlighted active line
    "connect",        # animated arrow/pointer between two node IDs (upserts by from->to)
    "highlight_edge", # spotlight/glow a specific edge (from -> to), optionally dimming unrelated edges
    "traverse_edge",  # glowing traveling bead racing along edge (from -> to) ONLY + optional dim_others
    "pointer",        # glowing traveling pointer badge (node target OR array target+index!)
    "highlight",      # pulse glow & accent ring on an element ID (optionally set state="locked"|"active"|"dim")
    "update_label",   # change text/sublabel/color inside an existing node ID
    "move",           # smoothly animate an element ID to (x, y)
    "remove",         # smoothly fade/shrink out an element ID
    "shape",          # circle/rect with continuous motion (gravity/bounce/spring/ease/linear)
    "arrow",          # free vector arrow (x1,y1)->(x2,y2) with optional label (upserts by id)
    "axes",           # clean coordinate axes
    "curve",          # mathematical curve (parabola, sine, line, exp, gaussian)
    "tangent",        # moving tangent line gliding smoothly along active curve + drop lines
    "wave",           # live 60fps oscillating wave (amplitude, freq, color)
    "orbit",          # live 60fps central body + orbiting objects
    "particles",      # 60fps particle cloud (cluster, react, flow, lattice, diffuse)
    "formula",        # glowing formula pill (x, y, text) (upserts by id)
    "bar",            # animated comparison data bar (upserts by id)
    "badge",          # crisp floating annotation / caption pill (upserts by id)
    "timeline",       # chronological milestone dot + year + title (upserts by id/index)
]

VisualMode = Literal["animate", "hold", "recap"]
SceneAction = Literal["fresh", "extend", "hold"]
Complexity = Literal["none", "low", "medium", "high"]
TutorLanguage = Literal[
    "auto", "en-IN", "hi-IN", "bn-IN", "ta-IN", "te-IN",
    "mr-IN", "gu-IN", "kn-IN", "ml-IN", "pa-IN", "od-IN",
]


class VisualOp(BaseModel):
    action: OpAction
    at: float = Field(default=0.0, ge=0.0, le=1.0)
    id: Optional[str] = None
    target: Optional[str] = None
    text: Optional[str] = None
    label: Optional[str] = None
    sublabel: Optional[str] = None
    color: Optional[str] = None
    x: Optional[float] = None
    y: Optional[float] = None
    w: Optional[float] = None
    h: Optional[float] = None
    r: Optional[float] = None
    x1: Optional[float] = None
    y1: Optional[float] = None
    x2: Optional[float] = None
    y2: Optional[float] = None
    from_id: Optional[str] = Field(default=None, alias="from")
    to_id: Optional[str] = Field(default=None, alias="to")
    curved: Optional[bool] = False
    dashed: Optional[bool] = False
    dim_others: Optional[bool] = None   # spotlight this edge while dimming unrelated edges
    state: Optional[str] = None         # active | locked | dim | default
    phrase: Optional[str] = None        # exact spoken phrase from narration for word-level sync!
    shape: Optional[str] = None
    motion: Optional[str] = None        # gravity | bounce | ease | linear | spring
    duration: Optional[float] = None
    trail: Optional[bool] = False
    # Array & sorting/search enhancements
    values: Optional[list[Any]] = None
    highlight_index: Optional[int] = None
    found_index: Optional[int] = None
    dim_left: Optional[int] = None      # indices < dim_left smoothly dimmed
    dim_right: Optional[int] = None     # indices > dim_right smoothly dimmed
    muted_indices: Optional[list[int]] = None
    pointers: Optional[list[dict[str, Any]]] = None  # [{label, index, color}]
    show_indices: Optional[bool] = None
    target_index: Optional[int] = None
    i: Optional[int] = None
    j: Optional[int] = None
    # Math / physics / particles
    fn: Optional[str] = None            # parabola | sine | line | exp | gaussian
    from_t: Optional[float] = None
    to_t: Optional[float] = None
    amp: Optional[float] = None
    freq: Optional[float] = None
    count: Optional[int] = None
    pattern: Optional[str] = None       # cluster | react | flow | lattice | diffuse
    # Code panel
    lines: Optional[list[str]] = None
    highlight_line: Optional[int] = None
    # Timeline / bars
    index: Optional[int] = None
    total: Optional[int] = None
    year: Optional[str] = None
    value: Optional[float] = None
    max_value: Optional[float] = None
    unit: Optional[str] = None
    accent: Optional[bool] = False

    model_config = {"populate_by_name": True, "extra": "ignore"}

    def to_dict(self) -> dict[str, Any]:
        return self.model_dump(by_alias=True, exclude_none=True)


class TutorBeat(BaseModel):
    id: str
    narration: str
    caption: str = ""
    ops: list[VisualOp] = Field(default_factory=list)


class StoryboardBeat(BaseModel):
    id: str
    narration: str
    caption: str = ""
    visual_mode: VisualMode = "animate"
    scene_action: SceneAction = "extend"
    complexity: Complexity = "medium"
    visual_brief: str = ""
    next_anim_complexity: Complexity = "none"
    est_voice_sec: float = 0.0
    est_next_anim_sec: float = 0.0
    buys_time: bool = True


WidgetType = Literal["matrix", "graph", "tree", "physics", "molecule"]


class WidgetStep(BaseModel):
    id: str
    narration: str
    at: float = Field(default=0.0, ge=0.0, le=1.0)
    state: dict[str, Any] = Field(default_factory=dict)


class WidgetScript(BaseModel):
    widget: WidgetType
    title: str
    steps: list[WidgetStep] = Field(min_length=2, max_length=4)


class TutorLesson(BaseModel):
    topic: str
    language: str = "en-IN"
    beats: list[TutorBeat]
    check_in: str = "Did that make sense? Ask a follow-up, say continue, or say quiz me."
    notes_md: str = ""
    accent: str = "#f6b25e"


class TeachReq(BaseModel):
    session_id: str = Field(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    topic: str = Field(min_length=2, max_length=500)
    language: TutorLanguage = "auto"
    is_followup: bool = False


class AnimateBeatReq(BaseModel):
    session_id: str = Field(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    topic: str = Field(min_length=2, max_length=500)
    beat_id: str = Field(min_length=1, max_length=32)
    narration: str = Field(min_length=1, max_length=1200)
    caption: str = Field(default="", max_length=300)
    visual_brief: str = Field(default="", max_length=500)
    fact_sheet: str = Field(default="", max_length=1500)
    scene_action: SceneAction = "extend"
    complexity: Complexity = "medium"
    visual_mode: VisualMode = "animate"
    language: TutorLanguage = "en-IN"
    previous_ops: list[dict[str, Any]] = Field(default_factory=list, max_length=20)


class SpeakReq(BaseModel):
    text: str = Field(min_length=2, max_length=500)
    language: TutorLanguage = "en-IN"
    speaker: str = "auto"


class QuizReq(BaseModel):
    session_id: str = Field(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    language: TutorLanguage = "auto"
    num_questions: int = Field(default=4, ge=3, le=8)
    timed: bool = True
    seconds_per_q: int = Field(default=20, ge=10, le=60)


class NotesReq(BaseModel):
    session_id: str = Field(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    language: TutorLanguage = "auto"
    force_regenerate: bool = False
