(() => {
  const $ = (id) => document.getElementById(id);
  const escapeHtml = (text) =>
    String(text ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[char]);
  const newTutorSessionId = () => {
    const bytes = new Uint8Array(20);
    crypto.getRandomValues(bytes);
    return `tut_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  };

  // DOM refs
  const shell = $("tutorShell");
  const topicLbl = $("tutorTopicLbl");
  const langSelect = $("tutorLangSelect");
  const voiceSelect = $("tutorVoiceSelect");
  const quizBtn = $("tutorQuizBtn");
  const notesBtn = $("tutorNotesBtn");
  const newBtn = $("tutorNewBtn");
  const fsBtn = $("tutorFsBtn");
  const fsLockBar = $("tutorFsLockBar");
  const fsLockToggle = $("tutorFsLockToggle");
  const fsLockIcon = $("tutorFsLockIcon");
  const fsLockTxt = $("tutorFsLockTxt");
  const fsExitBtn = $("tutorFsExitBtn");

  const orbView = $("tutorOrbView");
  const orbCanvas = $("tutorOrbCanvas");
  const statusText = $("tutorStatusText");
  const starters = $("tutorStarters");

  const canvasView = $("tutorCanvasView");
  const canvasFrame = $("tutorCanvasFrame");
  const animCanvas = $("tutorAnimCanvas");
  const widgetHost = $("tutorWidgetHost");
  const miniOrbCanvas = $("tutorMiniOrb");
  const beatFill = $("tutorBeatFill");
  const captionEl = $("tutorCaption");
  const syncPill = $("tutorSyncPill");
  const syncTxt = $("tutorSyncTxt");
  const beatStepEl = $("tutorBeatStep");
  const checkinEl = $("tutorCheckin");
  const checkinQ = $("tutorCheckinQ");

  const quizCard = $("tutorQuizCard");
  const notesCard = $("tutorNotesCard");

  const micBtn = $("tutorMicBtn");
  const inputEl = $("tutorInput");
  const pauseBtn = $("tutorPauseBtn");
  const pauseIcon = $("tutorPauseIcon");
  const sendBtn = $("tutorSendBtn");

  if (!shell || !animCanvas) return;

  // Logical coordinate space directed by the Animation Architect
  const LOGICAL_W = 1000;
  const LOGICAL_H = 520;

  // Session state
  let sessionId = newTutorSessionId();
  let tutorState = "idle"; // idle | listening | thinking | speaking
  let hasTaught = false;
  let runToken = 0;
  let isPaused = false;
  let activeAudio = null;
  let playCtx = null;
  let playAnalyser = null;
  let playSource = null;
  let ttsCache = new Map();
  let animCache = new Map();
  let tutorNotesPreviewUrl = null;
  let buyingTimeTimer = null;
  let quizTimerId = null;
  let currentLessonAccent = "#f6b25e";
  let isHoldBeat = false;

  // Fullscreen & Lock state
  let isFullscreen = false;
  let isFsLocked = false;

  // Mic / 16 kHz mono WAV capture + adaptive VAD
  let mStream = null;
  let mCtx = null;
  let mAnalyser = null;
  let mSource = null;
  let mProcessor = null;
  let mRecording = false;
  let mPcm = [];
  let mPreRoll = [];
  let mRate = 16000;
  let mVadRaf = null;
  let mHasSpoken = false;
  let mLoudFrames = 0;
  let mNoiseFloor = 0.012;
  let mSpeechStart = 0;
  let mSilenceStart = 0;
  let mEnergy = 0;

  function themeColors() {
    const light = document.documentElement.getAttribute("data-theme") === "light";
    return {
      light,
      text: light ? "#181512" : "#f7f5f0",
      muted: light ? "#675e54" : "rgba(247,245,240,0.62)",
      nodeBg: light ? "#ffffff" : "rgba(18,17,26,0.96)",
      codeBg: light ? "#f7f5f1" : "rgba(13,12,20,0.96)",
      axis: light ? "rgba(24,21,18,0.22)" : "rgba(247,245,240,0.22)",
      grid: light ? "rgba(24,21,18,0.055)" : "rgba(255,255,255,0.042)",
      pillBg: light ? "rgba(255,255,255,0.94)" : "rgba(10,10,16,0.9)",
      amber: light ? "#c96a22" : "#f6b25e",
    };
  }

  function hexToRgba(hex, alpha) {
    if (!hex || typeof hex !== "string" || !hex.startsWith("#")) return `rgba(246,178,94,${alpha})`;
    const clean = hex.replace("#", "");
    const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
    const n = parseInt(full, 16);
    if (Number.isNaN(n)) return `rgba(246,178,94,${alpha})`;
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
  }

  // ---- Upgraded 60fps Scene Graph (strict upsert by ID — ZERO duplicate stacking!) ----
  const scene = {
    title: "",
    titleColor: "#f6b25e",
    titleT: 0,
    subtitle: "",
    nodes: new Map(),      // id -> { id, label, sublabel, x, y, tx, ty, w, h, color, alpha, pulse, createdAt }
    edges: new Map(),      // `${from}->${to}` -> { key, from, to, label, color, curved, dashed, createdAt }
    pointers: new Map(),   // id -> { id, label, color, targetId, targetIndex, x, y, tx, ty }
    arrays: new Map(),     // id -> { id, values, x, y, color, hi, found, dimLeft, dimRight, muted:Set, pointers:Map, compares:[], swaps:[], createdAt, updatedAt }
    codes: new Map(),      // id -> { id, title, lines, highlightLine, x, y, w, color, createdAt }
    shapes: new Map(),     // id -> { id, shape, x1, y1, x2, y2, r, motion, duration, trail, color, startMs, pts:[] }
    arrows: new Map(),     // id -> { id, x1, y1, x2, y2, label, color, createdAt }
    hasAxes: false,
    curve: null,           // { fn, color, label, createdAt }
    tangent: null,         // { fromT, toT, label, color, startMs, durMs }
    waves: new Map(),      // id -> { id, y, amp, freq, color, label }
    orbits: new Map(),     // id -> { id, x, y, count, color, label }
    particles: [],
    particleLabels: [],
    formulas: new Map(),   // id -> { id, text, x, y, color, accent, createdAt }
    bars: new Map(),       // id -> { id, x, y, w, label, value, max, unit, color, createdAt }
    badges: new Map(),     // id -> { id, text, x, y, color, createdAt }
    timelines: new Map(),  // key -> { id, index, total, year, title, color, createdAt }
    clearOverlays() {
      this.badges.clear();
      this.formulas.clear();
      this.bars.clear();
      this.arrows.clear();
      for (const a of this.arrays.values()) a.compares = [];
      // Clear transient spotlight states while preserving locked shortest-path edges!
      for (const e of this.edges.values()) {
        if (e.state === "active" || e.state === "dim") e.state = "default";
        e.activeLabel = "";
        e.traverseStart = 0;
      }
    },
    reset() {
      this.title = "";
      this.subtitle = "";
      this.nodes.clear();
      this.edges.clear();
      this.pointers.clear();
      this.arrays.clear();
      this.codes.clear();
      this.shapes.clear();
      this.arrows.clear();
      this.hasAxes = false;
      this.curve = null;
      this.tangent = null;
      this.waves.clear();
      this.orbits.clear();
      this.particles = [];
      this.particleLabels = [];
      this.formulas.clear();
      this.bars.clear();
      this.badges.clear();
      this.timelines.clear();
    },
    snapshot() {
      const out = [];
      if (this.title) out.push({ action: "title", text: this.title });
      for (const a of this.arrays.values()) {
        out.push({
          action: "array",
          id: a.id,
          values: a.values,
          x: Math.round(a.x),
          y: Math.round(a.y),
          highlight_index: a.hi,
          dim_left: a.dimLeft,
          dim_right: a.dimRight,
        });
      }
      for (const n of this.nodes.values()) {
        if (n.alpha > 0.1) out.push({ action: "node", id: n.id, label: n.label, sublabel: n.sublabel, x: Math.round(n.tx), y: Math.round(n.ty), state: n.state || "default" });
      }
      for (const e of this.edges.values()) {
        out.push({ action: "connect", from: e.from, to: e.to, label: e.label, state: e.state || "default" });
      }
      for (const c of this.codes.values()) {
        out.push({ action: "code", id: c.id, x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w) });
      }
      for (const b of this.bars.values()) {
        out.push({ action: "bar", id: b.id, label: b.label, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w) });
      }
      if (this.curve) out.push({ action: "curve", fn: this.curve.fn, label: this.curve.label });
      for (const w of this.waves.values()) out.push({ action: "wave", id: w.id, y: w.y });
      for (const o of this.orbits.values()) out.push({ action: "orbit", id: o.id, x: o.x, y: o.y });
      return out.slice(-26);
    },
  };

  function easeOutCubic(t) { return 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3); }
  function easeOutQuart(t) { return 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 4); }
  function easeInOutCubic(t) {
    const x = Math.max(0, Math.min(1, t));
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }
  function easeOutBack(t) {
    const x = Math.max(0, Math.min(1, t));
    const c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  }

  function arrayMetrics(arr) {
    const count = Math.max(1, arr.values.length);
    const maxTotalW = 840;
    const cellW = Math.min(76, Math.max(46, Math.floor(maxTotalW / count)));
    const cellH = count >= 10 ? 54 : 60;
    const totalW = count * cellW;
    const startX = arr.x - totalW / 2;
    return { cellW, cellH, totalW, startX };
  }

  function applyOp(op, now) {
    if (!op || !op.action) return;
    const c = op.color || currentLessonAccent || "#f6b25e";
    switch (op.action) {
      case "clear":
        scene.reset();
        break;
      case "clear_overlays":
        scene.clearOverlays();
        break;
      case "title":
        scene.title = op.text || "";
        scene.titleColor = op.color || themeColors().amber;
        scene.titleT = now;
        break;
      case "subtitle":
        scene.subtitle = op.text || "";
        break;
      case "node": {
        const id = op.id || `n_${Math.random().toString(36).slice(2, 6)}`;
        const w = op.w || Math.max(100, String(op.label || "").length * 15 + 48);
        const h = op.h || 66;
        const x = op.x ?? 500;
        const y = op.y ?? 258;
        const existing = scene.nodes.get(id);
        if (existing) {
          existing.label = String(op.label ?? existing.label);
          if (op.sublabel !== undefined) existing.sublabel = op.sublabel;
          existing.tx = x; existing.ty = y;
          existing.w = w; existing.h = h;
          if (op.color) existing.color = op.color;
          if (op.state) existing.state = op.state;
          existing.alpha = 1; existing.pulse = 0.7;
        } else {
          scene.nodes.set(id, {
            id, label: String(op.label ?? ""), sublabel: op.sublabel || "",
            x, y, tx: x, ty: y, w, h, color: c, state: op.state || "default", createdAt: now, pulse: 0, alpha: 1,
          });
        }
        break;
      }
      case "connect": {
        const key = `${op.from}->${op.to}`;
        const prev = scene.edges.get(key);
        scene.edges.set(key, {
          key, from: op.from, to: op.to,
          label: op.label !== undefined ? String(op.label) : (prev?.label || ""),
          color: op.color || prev?.color || "#38bdf8",
          baseColor: op.color || prev?.baseColor || "#38bdf8",
          curved: !!op.curved, dashed: !!op.dashed,
          state: op.state || prev?.state || "default",
          activeLabel: "",
          traverseStart: 0,
          traverseDur: 1300,
          createdAt: prev?.createdAt || now,
        });
        break;
      }
      case "traverse_edge":
      case "highlight_edge": {
        const fwdKey = `${op.from}->${op.to}`;
        const revKey = `${op.to}->${op.from}`;
        let edge = scene.edges.get(fwdKey) || scene.edges.get(revKey);
        const reverse = !scene.edges.get(fwdKey) && !!scene.edges.get(revKey);
        if (!edge && scene.nodes.has(op.from) && scene.nodes.has(op.to)) {
          edge = {
            key: fwdKey, from: op.from, to: op.to, label: op.label || "",
            color: op.color || "#f6b25e", baseColor: "#38bdf8",
            curved: !!op.curved, dashed: !!op.dashed, state: "default",
            activeLabel: "", traverseStart: 0, traverseDur: 1300, createdAt: now,
          };
          scene.edges.set(fwdKey, edge);
        }
        if (edge) {
          if (op.dim_others !== false && op.action === "traverse_edge") {
            for (const other of scene.edges.values()) {
              if (other !== edge && other.state !== "locked") other.state = "dim";
            }
          } else if (op.dim_others === true) {
            for (const other of scene.edges.values()) {
              if (other !== edge && other.state !== "locked") other.state = "dim";
            }
          }
          const stillRacing = op.action === "highlight_edge" && edge.traverseStart && (now - edge.traverseStart) < (edge.traverseDur * 0.85);
          if (stillRacing) {
            setTimeout(() => {
              edge.state = op.state || "locked";
              edge.activeColor = op.color || "#34d399";
            }, Math.max(80, edge.traverseDur * 0.85 - (now - edge.traverseStart)));
          } else {
            edge.state = op.state || "active";
            edge.activeColor = op.color || (edge.state === "locked" ? "#34d399" : "#f6b25e");
          }
          edge.activeLabel = op.label || edge.activeLabel || "";
          if (op.action === "traverse_edge") {
            edge.traverseStart = now;
            edge.traverseDur = (op.duration || 1.4) * 1000;
            edge.traverseReverse = reverse;
          }
          // Gently pulse endpoint nodes so eye follows origin -> destination
          const fn = scene.nodes.get(op.from), tn = scene.nodes.get(op.to);
          if (fn) fn.pulse = 0.7;
          if (tn) tn.pulse = 0.9;
        }
        break;
      }
      case "pointer": {
        const id = op.id || "ptr";
        let tx = op.x ?? 500;
        let ty = op.y ?? 186;
        const tgtNode = scene.nodes.get(op.target);
        const tgtArr = scene.arrays.get(op.target);
        if (tgtNode) {
          tx = tgtNode.tx;
          ty = tgtNode.ty - tgtNode.h / 2 - 26;
        } else if (tgtArr && op.target_index !== undefined && op.target_index !== null) {
          const { cellW, cellH, startX } = arrayMetrics(tgtArr);
          const idx = Math.max(0, Math.min(tgtArr.values.length - 1, Number(op.target_index)));
          tx = startX + idx * cellW + cellW / 2;
          ty = tgtArr.y - cellH / 2 - 26;
        }
        const existing = scene.pointers.get(id);
        if (existing) {
          existing.tx = tx; existing.ty = ty;
          existing.targetId = op.target; existing.targetIndex = op.target_index;
          if (op.label) existing.label = op.label;
          if (op.color) existing.color = op.color;
        } else {
          scene.pointers.set(id, {
            id, label: op.label || "ptr", color: op.color || "#a78bfa",
            targetId: op.target, targetIndex: op.target_index, x: tx, y: ty - 22, tx, ty,
          });
        }
        break;
      }
      case "array": {
        // STRICT UPSERT by ID — eliminates duplicate overlapping arrays like "28"/"23"!
        const id = op.id || "arr";
        const vals = Array.isArray(op.values) && op.values.length ? op.values.slice(0, 12) : null;
        let arr = scene.arrays.get(id);
        if (!arr) {
          arr = {
            id,
            values: vals || [1, 2, 3, 4, 5],
            x: op.x ?? 500,
            y: op.y ?? 258,
            color: op.color || "#38bdf8",
            hi: op.highlight_index ?? null,
            found: op.found_index ?? null,
            dimLeft: op.dim_left ?? null,
            dimRight: op.dim_right ?? null,
            muted: new Set(Array.isArray(op.muted_indices) ? op.muted_indices : []),
            cellAlphas: [],
            pointers: new Map(), // label -> { label, idx, x, tx, color }
            compares: [],
            swaps: [],
            createdAt: now,
            updatedAt: now,
          };
          scene.arrays.set(id, arr);
        } else {
          if (vals) arr.values = vals;
          if (op.x !== undefined && op.x !== null) arr.x = op.x;
          if (op.y !== undefined && op.y !== null) arr.y = op.y;
          if (op.color) arr.color = op.color;
          arr.hi = op.highlight_index !== undefined ? op.highlight_index : null;
          arr.found = op.found_index !== undefined ? op.found_index : null;
          arr.dimLeft = op.dim_left !== undefined ? op.dim_left : null;
          arr.dimRight = op.dim_right !== undefined ? op.dim_right : null;
          arr.muted = new Set(Array.isArray(op.muted_indices) ? op.muted_indices : []);
          arr.updatedAt = now;
        }
        // Keep alpha array matched to length
        while (arr.cellAlphas.length < arr.values.length) arr.cellAlphas.push(1);
        if (arr.cellAlphas.length > arr.values.length) arr.cellAlphas.length = arr.values.length;

        // Smooth multi-pointers (e.g. L, M, R gliding across indices!)
        if (Array.isArray(op.pointers)) {
          const seen = new Set();
          const { cellW, startX } = arrayMetrics(arr);
          for (const p of op.pointers) {
            if (!p || p.index === undefined || p.index === null) continue;
            const lbl = String(p.label || "p");
            const idx = Math.max(0, Math.min(arr.values.length - 1, Number(p.index)));
            const tx = startX + idx * cellW + cellW / 2;
            seen.add(lbl);
            const cur = arr.pointers.get(lbl);
            if (cur) {
              cur.idx = idx; cur.tx = tx;
              if (p.color) cur.color = p.color;
            } else {
              arr.pointers.set(lbl, { label: lbl, idx, x: tx, tx, color: p.color || "#a78bfa" });
            }
          }
          for (const key of [...arr.pointers.keys()]) {
            if (!seen.has(key)) arr.pointers.delete(key);
          }
        }
        break;
      }
      case "swap": {
        const arr = scene.arrays.get(op.target || "arr") || scene.arrays.values().next().value;
        if (arr && op.i !== undefined && op.j !== undefined && op.i !== op.j) {
          const i = Math.max(0, Math.min(arr.values.length - 1, Number(op.i)));
          const j = Math.max(0, Math.min(arr.values.length - 1, Number(op.j)));
          arr.swaps.push({ i, j, startMs: now, durMs: (op.duration || 0.9) * 1000, done: false, color: op.color || "#f6b25e" });
        }
        break;
      }
      case "compare": {
        const arr = scene.arrays.get(op.target || "arr") || scene.arrays.values().next().value;
        if (arr && op.i !== undefined && op.j !== undefined) {
          arr.compares = [{
            i: Math.max(0, Math.min(arr.values.length - 1, Number(op.i))),
            j: Math.max(0, Math.min(arr.values.length - 1, Number(op.j))),
            label: op.label || "",
            color: op.color || "#a78bfa",
            createdAt: now,
          }];
        }
        break;
      }
      case "code": {
        const id = op.id || "cd";
        scene.codes.set(id, {
          id,
          title: op.title || "pseudocode",
          lines: Array.isArray(op.lines) ? op.lines.slice(0, 7) : [],
          highlightLine: op.highlight_line ?? null,
          x: op.x ?? 500,
          y: op.y ?? 255,
          w: op.w ?? 400,
          color: op.color || "#a78bfa",
          createdAt: now,
        });
        break;
      }
      case "highlight": {
        const n = scene.nodes.get(op.target);
        if (n) {
          n.pulse = 1.15;
          if (op.color) n.color = op.color;
          if (op.state) n.state = op.state;
        }
        const a = scene.arrays.get(op.target);
        if (a && op.highlight_index !== undefined) { a.hi = op.highlight_index; a.updatedAt = now; }
        if (!n && !a && op.from && op.to) {
          const e = scene.edges.get(`${op.from}->${op.to}`) || scene.edges.get(`${op.to}->${op.from}`);
          if (e) { e.state = op.state || "active"; e.activeColor = op.color || "#f6b25e"; }
        }
        break;
      }
      case "update_label": {
        const n = scene.nodes.get(op.target);
        if (n) {
          if (op.label !== undefined && op.label !== null) n.label = String(op.label);
          if (op.sublabel !== undefined && op.sublabel !== null) n.sublabel = String(op.sublabel);
          if (op.color) n.color = op.color;
          n.pulse = 1.0;
        }
        break;
      }
      case "move": {
        const n = scene.nodes.get(op.target);
        if (n) { if (op.x !== undefined) n.tx = op.x; if (op.y !== undefined) n.ty = op.y; }
        break;
      }
      case "remove": {
        const n = scene.nodes.get(op.target);
        if (n) n.alpha = 0;
        scene.codes.delete(op.target);
        scene.bars.delete(op.target);
        scene.badges.delete(op.target);
        scene.formulas.delete(op.target);
        break;
      }
      case "shape": {
        const id = op.id || `s_${Math.random().toString(36).slice(2, 6)}`;
        scene.shapes.set(id, {
          id, shape: op.shape || "circle",
          x1: op.x ?? 300, y1: op.y ?? 145,
          x2: op.x2 ?? (op.x ?? 300), y2: op.y2 ?? 395,
          r: op.r || 20, motion: op.motion || "gravity",
          duration: (op.duration || 2.2) * 1000, trail: op.trail !== false,
          color: op.color || "#38bdf8", startMs: now, pts: [],
        });
        break;
      }
      case "arrow": {
        const id = op.id || `ar_${scene.arrows.size}`;
        scene.arrows.set(id, {
          id, x1: op.x1 ?? 300, y1: op.y1 ?? 195, x2: op.x2 ?? 300, y2: op.y2 ?? 330,
          label: op.label || "", color: op.color || "#fb7185", createdAt: now,
        });
        break;
      }
      case "axes":
        scene.hasAxes = true;
        break;
      case "curve":
        scene.hasAxes = true;
        scene.curve = { fn: op.fn || "parabola", color: op.color || "#38bdf8", label: op.label || "", createdAt: now };
        break;
      case "tangent":
        scene.tangent = {
          fromT: op.from_t ?? 0.16, toT: op.to_t ?? 0.84,
          label: op.label || "slope", color: op.color || "#34d399",
          startMs: now, durMs: (op.duration || 3.4) * 1000,
        };
        break;
      case "wave": {
        const id = op.id || "w1";
        scene.waves.set(id, {
          id, y: op.y ?? 268, amp: op.amp ?? 60,
          freq: op.freq ?? 2.3, color: op.color || "#38bdf8", label: op.label || "",
        });
        break;
      }
      case "orbit": {
        const id = op.id || "orb";
        scene.orbits.set(id, {
          id, x: op.x ?? 500, y: op.y ?? 268,
          count: Math.max(1, Math.min(6, op.count || 3)), color: op.color || "#f6b25e", label: op.label || "",
        });
        break;
      }
      case "particles": {
        const cx = op.x ?? 500, cy = op.y ?? 268, cnt = Math.min(54, op.count || 26);
        const pat = op.pattern || "cluster";
        if (pat === "react" && scene.particles.length) {
          scene.particles.forEach((p, idx) => {
            const ang = (idx / scene.particles.length) * Math.PI * 2;
            const rad = 22 + (idx % 3) * 20;
            p.tx = cx + Math.cos(ang) * rad; p.ty = cy + Math.sin(ang) * rad; p.color = c; p.pattern = "cluster";
          });
        } else {
          scene.particles = [];
          scene.particleLabels = [];
          for (let i = 0; i < cnt; i++) {
            const ang = (i / cnt) * Math.PI * 2 + Math.random() * 0.4;
            const rad = pat === "cluster" ? 18 + Math.random() * 58 : 42 + Math.random() * 108;
            scene.particles.push({
              x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad,
              tx: cx + Math.cos(ang) * rad, ty: cy + Math.sin(ang) * rad,
              cx, cy, r: 3.5 + Math.random() * 3.8, color: c, phase: Math.random() * Math.PI * 2, pattern: pat,
            });
          }
        }
        if (op.label) scene.particleLabels = [{ text: op.label, x: cx, y: cy + 96, color: c }];
        break;
      }
      case "formula": {
        const id = op.id || "f1";
        const fx = op.x ?? 500, fy = op.y ?? 452;
        // Replace any overlapping lower-band badge/formula at the same slot so text never stacks!
        for (const [k, b] of scene.badges) if (Math.abs(b.x - fx) < 220 && Math.abs(b.y - fy) < 36) scene.badges.delete(k);
        for (const [k, f] of scene.formulas) if (k !== id && Math.abs(f.x - fx) < 220 && Math.abs(f.y - fy) < 36) scene.formulas.delete(k);
        scene.formulas.set(id, {
          id, text: op.text || "", x: fx, y: fy,
          color: op.color || "#f6b25e", accent: op.accent !== false, createdAt: now,
        });
        break;
      }
      case "bar": {
        const id = op.id || `bar_${scene.bars.size}`;
        scene.bars.set(id, {
          id,
          x: op.x ?? 300,
          y: op.y ?? (210 + scene.bars.size * 68),
          w: Math.max(180, Math.min(420, Number(op.w) || 360)),
          label: op.label || "",
          value: Number(op.value) || 50,
          max: Number(op.max_value) || 100,
          unit: op.unit || "",
          color: op.color || "#34d399",
          createdAt: now,
        });
        break;
      }
      case "badge": {
        const id = op.id || "bg1";
        const bx = op.x ?? 500, by = op.y ?? 452;
        for (const [k, b] of scene.badges) if (k !== id && Math.abs(b.x - bx) < 220 && Math.abs(b.y - by) < 36) scene.badges.delete(k);
        for (const [k, f] of scene.formulas) if (Math.abs(f.x - bx) < 220 && Math.abs(f.y - by) < 36) scene.formulas.delete(k);
        scene.badges.set(id, {
          id, text: op.text || "", x: bx, y: by,
          color: op.color || "#34d399", createdAt: now,
        });
        break;
      }
      case "timeline": {
        const idx = op.index ?? scene.timelines.size;
        const id = op.id || `tl_${idx}`;
        scene.timelines.set(id, {
          id, index: idx, total: Math.max(2, op.total || 4),
          year: op.year || "", title: op.title || "", color: op.color || "#f6b25e", createdAt: now,
        });
        break;
      }
    }
  }

  function evalCurve(fn, u) {
    switch (fn) {
      case "sine": return 0.5 + 0.38 * Math.sin(u * Math.PI * 2);
      case "line": return 0.1 + 0.8 * u;
      case "exp": return (Math.exp(u * 2.4) - 1) / (Math.exp(2.4) - 1);
      case "gaussian": return Math.exp(-Math.pow((u - 0.5) * 4, 2));
      default: return u * u;
    }
  }

  function drawArrowHead(ctx, x, y, ang, size, color) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(-size, -size * 0.52); ctx.lineTo(-size * 0.72, 0); ctx.lineTo(-size, size * 0.52);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  function drawPillLabel(ctx, text, cx, cy, color, tc) {
    if (!text) return;
    ctx.save();
    ctx.font = '600 12px "Poppins", "Hind", sans-serif';
    const w = ctx.measureText(text).width + 16;
    ctx.fillStyle = tc.pillBg;
    ctx.strokeStyle = hexToRgba(color, 0.5);
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(cx - w / 2, cy - 11, w, 22, 11); ctx.fill(); ctx.stroke();
    ctx.fillStyle = color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(text, cx, cy + 0.5);
    ctx.restore();
  }

  // Live collision guard for floating badges/formulas/bars
  function getOccupiedBands() {
    const bands = [];
    for (const a of scene.arrays.values()) bands.push({ lo: a.y - 68, hi: a.y + 62 });
    for (const n of scene.nodes.values()) if (n.alpha > 0.1) bands.push({ lo: n.y - n.h / 2 - 14, hi: n.y + n.h / 2 + 26 });
    for (const c of scene.codes.values()) {
      const ch = Math.max(88, c.lines.length * 24 + 42);
      bands.push({ lo: c.y - ch / 2 - 8, hi: c.y + ch / 2 + 8 });
    }
    return bands;
  }

  function resolveSafeY(y, bands, halfH = 18) {
    let out = Math.max(122, Math.min(476, y));
    for (const b of bands) {
      if (out + halfH > b.lo && out - halfH < b.hi) {
        if (b.hi + halfH + 14 <= 478) out = Math.max(448, b.hi + halfH + 14);
        else out = Math.max(124, b.lo - halfH - 14);
      }
    }
    return out;
  }

  function renderFrame(now) {
    requestAnimationFrame(renderFrame);
    const tc = themeColors();
    const tutorVisible = $("view-tutor")?.classList.contains("active");
    if (!tutorVisible) return;

    const audioEnergy = getAudioEnergy(now);
    if (!orbView.classList.contains("hidden")) {
      drawPlasmaOrb(orbCanvas, audioEnergy, now, tutorState, tc.light);
    }
    if (!canvasView.classList.contains("hidden")) {
      drawPlasmaOrb(miniOrbCanvas, audioEnergy, now, tutorState, tc.light, true);
    }

    if (canvasView.classList.contains("hidden")) return;
    // Measure PARENT frame (fixes the 300x150 width:auto HTML canvas bug permanently!)
    const host = canvasFrame || animCanvas.parentElement || animCanvas;
    const fw = host.clientWidth || 1000;
    const fh = host.clientHeight || 520;
    if (fw < 40 || fh < 40) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.floor(fw * dpr);
    const targetH = Math.floor(fh * dpr);
    if (animCanvas.width !== targetW || animCanvas.height !== targetH) {
      animCanvas.width = targetW;
      animCanvas.height = targetH;
    }

    const ctx = animCanvas.getContext("2d");
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, fw, fh);

    // Fill the ENTIRE canvas frame edge-to-edge with ambient aura + crisp dot matrix!
    const breathe = isHoldBeat ? 0.09 + 0.03 * Math.sin(now * 0.0022) : 0.08;
    const amb = ctx.createRadialGradient(fw * 0.5, fh * 0.46, 20, fw * 0.5, fh * 0.48, Math.max(fw, fh) * 0.58);
    amb.addColorStop(0, hexToRgba(currentLessonAccent, tc.light ? breathe * 0.8 : breathe));
    amb.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = amb;
    ctx.fillRect(0, 0, fw, fh);

    const gridStep = Math.max(30, Math.min(48, fw / 28));
    ctx.fillStyle = tc.grid;
    for (let gx = gridStep; gx < fw; gx += gridStep) {
      for (let gy = gridStep; gy < fh; gy += gridStep) {
        ctx.beginPath(); ctx.arc(gx, gy, 1.25, 0, Math.PI * 2); ctx.fill();
      }
    }

    // Center & maximally scale the 1000x520 logical stage inside the full frame (razor-sharp, zero crop!)
    const stageScale = Math.min(fw / LOGICAL_W, fh / LOGICAL_H);
    const offX = (fw - LOGICAL_W * stageScale) / 2;
    const offY = (fh - LOGICAL_H * stageScale) / 2;
    ctx.translate(offX, offY);
    ctx.scale(stageScale, stageScale);

    // Header Title + Subtitle (safe top band y: 42..96)
    if (scene.title) {
      const tp = easeOutQuart((now - scene.titleT) / 420);
      ctx.save();
      ctx.globalAlpha = tp;
      ctx.font = '600 26px "Poppins", "Hind", sans-serif';
      ctx.textAlign = "center";
      ctx.fillStyle = tc.text;
      ctx.fillText(scene.title, LOGICAL_W / 2, 54 - (1 - tp) * 8);
      if (scene.subtitle) {
        ctx.font = '400 13.5px "Hind", sans-serif';
        ctx.fillStyle = tc.muted;
        ctx.fillText(scene.subtitle, LOGICAL_W / 2, 78);
      }
      // Subtle hairline accent divider
      const divW = 76 * tp;
      ctx.strokeStyle = hexToRgba(scene.titleColor || currentLessonAccent, 0.55);
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(LOGICAL_W / 2 - divW, 92); ctx.lineTo(LOGICAL_W / 2 + divW, 92); ctx.stroke();
      ctx.restore();
    }

    // Axes, Curve & Tangent (with rise/run drop lines!)
    if (scene.hasAxes) {
      ctx.save();
      ctx.strokeStyle = tc.axis; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(148, 405); ctx.lineTo(848, 405); ctx.moveTo(185, 435); ctx.lineTo(185, 128); ctx.stroke();
      drawArrowHead(ctx, 852, 405, 0, 8, tc.axis);
      drawArrowHead(ctx, 185, 124, -Math.PI / 2, 8, tc.axis);
      ctx.restore();
    }
    if (scene.curve) {
      const p = easeOutCubic((now - scene.curve.createdAt) / 1050);
      ctx.save();
      ctx.strokeStyle = scene.curve.color; ctx.lineWidth = 4; ctx.lineCap = "round";
      ctx.shadowColor = scene.curve.color; ctx.shadowBlur = tc.light ? 0 : 14;
      ctx.beginPath();
      const maxI = Math.floor(96 * p);
      for (let i = 0; i <= maxI; i++) {
        const u = i / 96;
        const x = 185 + u * 620;
        const y = 400 - evalCurve(scene.curve.fn, u) * 255;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
      if (scene.curve.label && p > 0.65) {
        drawPillLabel(ctx, scene.curve.label, 760, 146, scene.curve.color, tc);
      }
    }
    if (scene.tangent && scene.curve) {
      const rawP = Math.min(1, (now - scene.tangent.startMs) / scene.tangent.durMs);
      const ep = rawP < 0.5 ? 2 * rawP * rawP : 1 - Math.pow(-2 * rawP + 2, 2) / 2;
      const u = scene.tangent.fromT + (scene.tangent.toT - scene.tangent.fromT) * ep;
      const x = 185 + u * 620;
      const y = 400 - evalCurve(scene.curve.fn, u) * 255;
      const eps = 0.005;
      const slope = -((evalCurve(scene.curve.fn, u + eps) - evalCurve(scene.curve.fn, u - eps)) / (2 * eps)) * (255 / 620);
      ctx.save();
      // Subtle dashed drop lines to axes
      ctx.setLineDash([4, 5]); ctx.strokeStyle = hexToRgba(scene.tangent.color, 0.35); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, 405); ctx.moveTo(x, y); ctx.lineTo(185, y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = scene.tangent.color; ctx.lineWidth = 3.2; ctx.lineCap = "round";
      ctx.shadowColor = scene.tangent.color; ctx.shadowBlur = tc.light ? 0 : 12;
      ctx.beginPath(); ctx.moveTo(x - 110, y - 110 * slope); ctx.lineTo(x + 110, y + 110 * slope); ctx.stroke();
      ctx.fillStyle = scene.tangent.color;
      ctx.beginPath(); ctx.arc(x, y, 7.5, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      drawPillLabel(ctx, scene.tangent.label, x + 58, y - 24, scene.tangent.color, tc);
      ctx.restore();
    }

    // Live 60fps Waves
    for (const w of scene.waves.values()) {
      ctx.save();
      // Ghost reference midline
      ctx.strokeStyle = tc.axis; ctx.lineWidth = 1; ctx.setLineDash([5, 6]);
      ctx.beginPath(); ctx.moveTo(118, w.y); ctx.lineTo(882, w.y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = w.color; ctx.lineWidth = 4; ctx.lineCap = "round";
      ctx.shadowColor = w.color; ctx.shadowBlur = tc.light ? 0 : 14;
      ctx.beginPath();
      for (let x = 118; x <= 882; x += 4) {
        const u = (x - 118) / 764;
        const env = Math.sin(u * Math.PI);
        const y = w.y + Math.sin(u * Math.PI * 2 * w.freq - now * 0.0052) * w.amp * (0.45 + 0.55 * env);
        if (x === 118) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
      if (w.label) drawPillLabel(ctx, w.label, 500, w.y - w.amp - 24, w.color, tc);
      ctx.restore();
    }

    // Live 60fps Orbits
    for (const o of scene.orbits.values()) {
      ctx.save();
      const sunGrad = ctx.createRadialGradient(o.x - 6, o.y - 6, 4, o.x, o.y, 28);
      sunGrad.addColorStop(0, "#fff6e5");
      sunGrad.addColorStop(1, o.color);
      ctx.fillStyle = sunGrad;
      ctx.shadowColor = o.color; ctx.shadowBlur = tc.light ? 0 : 28;
      ctx.beginPath(); ctx.arc(o.x, o.y, 25, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      for (let i = 0; i < o.count; i++) {
        const rad = 70 + i * 40;
        ctx.strokeStyle = tc.axis; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(o.x, o.y, rad, 0, Math.PI * 2); ctx.stroke();
        const ang = now * (0.0018 - i * 0.0003) + i * 2.1;
        const px = o.x + Math.cos(ang) * rad;
        const py = o.y + Math.sin(ang) * rad;
        // Subtle trail arc
        ctx.strokeStyle = hexToRgba(i % 2 === 0 ? "#38bdf8" : "#34d399", 0.35); ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(o.x, o.y, rad, ang - 0.55, ang); ctx.stroke();
        ctx.fillStyle = i % 2 === 0 ? "#38bdf8" : "#34d399";
        ctx.beginPath(); ctx.arc(px, py, 8.5 + (i === 1 ? 2 : 0), 0, Math.PI * 2); ctx.fill();
      }
      if (o.label) drawPillLabel(ctx, o.label, o.x, Math.min(468, o.y + 70 + o.count * 40), o.color, tc);
      ctx.restore();
    }

    // Live 60fps Particles
    for (const p of scene.particles) {
      p.x += (p.tx - p.x) * 0.06;
      p.y += (p.ty - p.y) * 0.06;
      const driftX = p.pattern === "flow" ? Math.sin(now * 0.003 + p.phase) * 35 : Math.sin(now * 0.0025 + p.phase) * 7;
      const driftY = Math.cos(now * 0.002 + p.phase) * 7;
      ctx.save();
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color; ctx.shadowBlur = tc.light ? 0 : 12;
      ctx.beginPath(); ctx.arc(p.x + driftX, p.y + driftY, p.r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    for (const pl of scene.particleLabels) {
      drawPillLabel(ctx, pl.text, pl.x, Math.min(468, pl.y), pl.color, tc);
    }

    // Edges between nodes (supports spotlight dimming, locked emerald glow & traveling comet bead!)
    for (const e of scene.edges.values()) {
      const a = scene.nodes.get(e.from), b = scene.nodes.get(e.to);
      if (!a || !b) continue;
      const p = easeOutCubic((now - e.createdAt) / 560);
      const dx = b.x - a.x, dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist, uy = dy / dist;
      const sx = a.x + ux * (a.w / 2 + 4), sy = a.y + uy * (a.h / 2 + 2);
      const ex = b.x - ux * (b.w / 2 + 12), ey = b.y - uy * (b.h / 2 + 4);
      const cx = (sx + ex) / 2, cy = (sy + ey) / 2 - (e.curved ? 62 : 0);

      const isActive = e.state === "active";
      const isLocked = e.state === "locked";
      const isDim = e.state === "dim";
      const col = isActive ? (e.activeColor || "#f6b25e") : (isLocked ? "#34d399" : (e.color || "#38bdf8"));

      ctx.save();
      ctx.globalAlpha = isDim ? 0.22 : 1.0;
      ctx.strokeStyle = col;
      ctx.lineWidth = isActive ? 5.0 : (isLocked ? 4.0 : 2.8);
      ctx.lineCap = "round";
      if (!tc.light && (isActive || isLocked)) {
        ctx.shadowColor = col;
        ctx.shadowBlur = isActive ? 20 : 14;
      }
      if (e.dashed && !isActive && !isLocked) ctx.setLineDash([7, 6]);
      ctx.beginPath();
      if (e.curved) {
        ctx.moveTo(sx, sy);
        const mx = sx + (cx - sx) * p, my = sy + (cy - sy) * p;
        const tx = (1 - p) * (1 - p) * sx + 2 * (1 - p) * p * cx + p * p * ex;
        const ty = (1 - p) * (1 - p) * sy + 2 * (1 - p) * p * cy + p * p * ey;
        ctx.quadraticCurveTo(mx, my, tx, ty);
        ctx.stroke();
        if (p > 0.85) drawArrowHead(ctx, ex, ey, Math.atan2(ey - cy, ex - cx), isActive ? 14 : 11, col);
      } else {
        const tx = sx + (ex - sx) * p, ty = sy + (ey - sy) * p;
        ctx.moveTo(sx, sy); ctx.lineTo(tx, ty); ctx.stroke();
        if (p > 0.85) drawArrowHead(ctx, ex, ey, Math.atan2(ey - sy, ex - sx), isActive ? 14 : 11, col);
      }
      ctx.setLineDash([]);

      // Traveling glowing pulse bead racing along the EXACT edge from source -> target!
      if (isActive && e.traverseStart) {
        const rawLoop = ((now - e.traverseStart) % (e.traverseDur || 1300)) / (e.traverseDur || 1300);
        const u = e.traverseReverse ? (1 - easeInOutCubic(rawLoop)) : easeInOutCubic(rawLoop);
        const bx = e.curved
          ? (1 - u) * (1 - u) * sx + 2 * (1 - u) * u * cx + u * u * ex
          : sx + (ex - sx) * u;
        const by = e.curved
          ? (1 - u) * (1 - u) * sy + 2 * (1 - u) * u * cy + u * u * ey
          : sy + (ey - sy) * u;
        ctx.shadowColor = col; ctx.shadowBlur = 22;
        ctx.fillStyle = "#fff8eb";
        ctx.beginPath(); ctx.arc(bx, by, 7.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = col; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(bx, by, 12, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.shadowBlur = 0;

      const shownLbl = (isActive && e.activeLabel) ? e.activeLabel : e.label;
      if (shownLbl && p > 0.55) {
        drawPillLabel(ctx, shownLbl, cx, e.curved ? cy + 8 : cy - 17, col, tc);
      }
      ctx.restore();
    }

    // Nodes (smooth lerp + subtle specular highlight + spring enter + ripple pulse)
    for (const n of scene.nodes.values()) {
      n.x += (n.tx - n.x) * 0.14;
      n.y += (n.ty - n.y) * 0.14;
      n.pulse *= 0.94;
      const enter = easeOutBack((now - n.createdAt) / 420);
      const scale = enter * (1 + n.pulse * 0.09);
      ctx.save();
      ctx.globalAlpha = n.alpha;
      ctx.translate(n.x, n.y); ctx.scale(scale, scale);

      if (n.pulse > 0.08) {
        ctx.strokeStyle = hexToRgba(n.color, n.pulse * 0.5);
        ctx.lineWidth = 2;
        const ex = (1 - n.pulse) * 18;
        ctx.beginPath(); ctx.roundRect(-n.w / 2 - ex, -n.h / 2 - ex, n.w + ex * 2, n.h + ex * 2, 18); ctx.stroke();
      }
      ctx.fillStyle = tc.nodeBg;
      ctx.strokeStyle = n.color;
      ctx.lineWidth = 2.4 + n.pulse * 2;
      ctx.shadowColor = n.color; ctx.shadowBlur = tc.light ? 0 : (12 + n.pulse * 18);
      ctx.beginPath(); ctx.roundRect(-n.w / 2, -n.h / 2, n.w, n.h, 15); ctx.fill(); ctx.stroke();
      ctx.shadowBlur = 0;

      // Subtle inner sheen
      const sheen = ctx.createLinearGradient(0, -n.h / 2, 0, 0);
      sheen.addColorStop(0, tc.light ? "rgba(255,255,255,0.6)" : "rgba(255,255,255,0.08)");
      sheen.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = sheen;
      ctx.beginPath(); ctx.roundRect(-n.w / 2 + 2, -n.h / 2 + 2, n.w - 4, n.h / 2, 13); ctx.fill();

      ctx.font = '700 22px "Poppins", "Hind", sans-serif';
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = tc.text; ctx.fillText(n.label, 0, 1);

      if (n.sublabel) {
        ctx.font = '600 13px "Poppins", sans-serif';
        ctx.fillStyle = n.color;
        ctx.fillText(n.sublabel, 0, n.h / 2 + 19);
      }
      ctx.restore();
    }

    // Gliding Pointer Markers (for nodes or arrays)
    for (const pt of scene.pointers.values()) {
      pt.x += (pt.tx - pt.x) * 0.14;
      pt.y += (pt.ty - pt.y) * 0.14;
      ctx.save();
      ctx.translate(pt.x, pt.y + Math.sin(now * 0.0055) * 2.5);
      drawPillLabel(ctx, pt.label, 0, -20, pt.color, tc);
      ctx.fillStyle = pt.color;
      ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(-8, -9); ctx.lineTo(8, -9); ctx.closePath(); ctx.fill();
      ctx.restore();
    }

    // Upgraded Arrays (dim ranges, multi-pointers with auto-stacking, compare bracket, swap arc, found glow!)
    for (const a of scene.arrays.values()) {
      const { cellW, cellH, startX } = arrayMetrics(a);
      const p = easeOutQuart((now - a.createdAt) / 480);

      // Process physical swap arcs
      const swapOffsets = new Map();
      for (const sw of a.swaps) {
        const rp = Math.min(1, (now - sw.startMs) / sw.durMs);
        if (rp >= 1 && !sw.done) {
          const tmp = a.values[sw.i];
          a.values[sw.i] = a.values[sw.j];
          a.values[sw.j] = tmp;
          sw.done = true;
        } else if (!sw.done) {
          const ep = easeInOutCubic(rp);
          const dx = (sw.j - sw.i) * cellW;
          const arcH = Math.min(68, Math.abs(sw.j - sw.i) * 22 + 24);
          swapOffsets.set(sw.i, { x: dx * ep, y: -Math.sin(ep * Math.PI) * arcH, color: sw.color });
          swapOffsets.set(sw.j, { x: -dx * ep, y: Math.sin(ep * Math.PI) * arcH, color: sw.color });
        }
      }
      a.swaps = a.swaps.filter((sw) => !sw.done);

      // Render cells
      a.values.forEach((v, idx) => {
        const eliminated =
          (a.dimLeft !== null && idx < a.dimLeft) ||
          (a.dimRight !== null && idx > a.dimRight) ||
          a.muted.has(idx);
        const targetAlpha = eliminated ? 0.27 : 1.0;
        const curA = a.cellAlphas[idx] ?? 1;
        a.cellAlphas[idx] = curA + (targetAlpha - curA) * 0.14;

        const isFound = a.found === idx;
        const isHi = a.hi === idx;
        const off = swapOffsets.get(idx) || { x: 0, y: 0, color: null };
        const cx = startX + idx * cellW + cellW / 2 + off.x;
        const cy = a.y + off.y;
        const accentColor = isFound ? "#34d399" : (off.color || a.color);

        ctx.save();
        ctx.globalAlpha = p * a.cellAlphas[idx];
        if (isFound) {
          const wave = ((now - a.updatedAt) % 1400) / 1400;
          ctx.strokeStyle = hexToRgba("#34d399", (1 - wave) * 0.55);
          ctx.lineWidth = 2.2;
          ctx.beginPath(); ctx.roundRect(cx - (cellW - 6) / 2 - wave * 12, cy - cellH / 2 - wave * 12, (cellW - 6) + wave * 24, cellH + wave * 24, 14); ctx.stroke();
        }
        ctx.fillStyle = isFound
          ? "rgba(52,211,153,0.22)"
          : (isHi ? hexToRgba(a.color, 0.2) : tc.nodeBg);
        ctx.strokeStyle = (isFound || isHi || off.color) ? accentColor : tc.axis;
        ctx.lineWidth = (isFound || isHi || off.color) ? 2.8 : 1.6;
        if (!tc.light && (isFound || isHi)) {
          ctx.shadowColor = accentColor; ctx.shadowBlur = 16;
        }
        ctx.beginPath(); ctx.roundRect(cx - (cellW - 6) / 2, cy - cellH / 2, cellW - 6, cellH, 11); ctx.fill(); ctx.stroke();
        ctx.shadowBlur = 0;

        const fontSize = a.values.length >= 10 ? 18 : 20;
        ctx.font = `600 ${fontSize}px "Poppins", sans-serif`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillStyle = isFound ? "#34d399" : tc.text;
        ctx.fillText(String(v), cx, cy + 0.5);

        // Index readout underneath
        ctx.globalAlpha = p * (eliminated ? 0.35 : 0.72);
        ctx.font = '500 11px "JetBrains Mono", monospace';
        ctx.fillStyle = isFound ? "#34d399" : tc.muted;
        ctx.fillText(String(idx), cx, a.y + cellH / 2 + 17);
        ctx.restore();
      });

      // Multi-pointers (smooth gliding + automatic vertical stacking when sharing an index!)
      const slotCounts = new Map();
      for (const ptr of a.pointers.values()) {
        ptr.x += (ptr.tx - ptr.x) * 0.16;
        const stackIdx = slotCounts.get(ptr.idx) || 0;
        slotCounts.set(ptr.idx, stackIdx + 1);
        const py = a.y - cellH / 2 - 22 - stackIdx * 28;
        ctx.save();
        ctx.translate(ptr.x, py + Math.sin(now * 0.005 + ptr.idx) * 2);
        drawPillLabel(ctx, ptr.label, 0, -14, ptr.color, tc);
        if (stackIdx === 0) {
          ctx.fillStyle = ptr.color;
          ctx.beginPath(); ctx.moveTo(0, 12); ctx.lineTo(-7, 1); ctx.lineTo(7, 1); ctx.closePath(); ctx.fill();
        }
        ctx.restore();
      }

      // Compare bracket arc
      for (const cmp of a.compares) {
        const cp = easeOutCubic((now - cmp.createdAt) / 450);
        const xi = startX + cmp.i * cellW + cellW / 2;
        const xj = startX + cmp.j * cellW + cellW / 2;
        const yTop = a.y + cellH / 2 + 34;
        ctx.save();
        ctx.globalAlpha = cp;
        ctx.strokeStyle = cmp.color; ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(xi, yTop - 6);
        ctx.quadraticCurveTo((xi + xj) / 2, yTop + 34, xj, yTop - 6);
        ctx.stroke();
        if (cmp.label) drawPillLabel(ctx, cmp.label, (xi + xj) / 2, yTop + 26, cmp.color, tc);
        ctx.restore();
      }
    }

    // Code / Pseudocode cards
    for (const c of scene.codes.values()) {
      const p = easeOutQuart((now - c.createdAt) / 420);
      const lineH = 24;
      const boxH = Math.max(84, c.lines.length * lineH + 40);
      const lx = c.x - c.w / 2, ty = c.y - boxH / 2;
      ctx.save();
      ctx.globalAlpha = p;
      ctx.fillStyle = tc.codeBg;
      ctx.strokeStyle = hexToRgba(c.color, 0.48);
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.roundRect(lx, ty, c.w, boxH, 14); ctx.fill(); ctx.stroke();

      // Tiny mac-style dots + title
      ["#fb7185", "#f6b25e", "#34d399"].forEach((dc, di) => {
        ctx.fillStyle = dc; ctx.beginPath(); ctx.arc(lx + 16 + di * 12, ty + 15, 3.6, 0, Math.PI * 2); ctx.fill();
      });
      ctx.font = '600 11px "Poppins", sans-serif'; ctx.fillStyle = tc.muted; ctx.textAlign = "right";
      ctx.fillText(c.title, lx + c.w - 14, ty + 19);

      c.lines.forEach((ln, li) => {
        const yRow = ty + 42 + li * lineH;
        const active = c.highlightLine === li + 1;
        if (active) {
          ctx.fillStyle = hexToRgba(c.color, 0.16);
          ctx.beginPath(); ctx.roundRect(lx + 8, yRow - 14, c.w - 16, lineH - 2, 6); ctx.fill();
          ctx.fillStyle = c.color;
          ctx.fillRect(lx + 8, yRow - 12, 3, lineH - 6);
        }
        ctx.font = '500 12px "JetBrains Mono", monospace';
        ctx.textAlign = "left";
        ctx.fillStyle = tc.muted;
        ctx.fillText(String(li + 1), lx + 18, yRow);
        ctx.fillStyle = active ? tc.text : hexToRgba(tc.light ? "#181512" : "#f7f5f0", 0.8);
        ctx.fillText(String(ln).slice(0, 44), lx + 36, yRow);
      });
      ctx.restore();
    }

    // Animated Physics Shapes
    for (const s of scene.shapes.values()) {
      const raw = Math.min(1, (now - s.startMs) / s.duration);
      let t = raw;
      if (s.motion === "gravity") t = raw * raw;
      else if (s.motion === "bounce") t = raw < 0.72 ? Math.pow(raw / 0.72, 2) : 1 - Math.sin(((raw - 0.72) / 0.28) * Math.PI) * 0.24;
      else if (s.motion === "spring") t = easeOutBack(raw);
      else if (s.motion === "ease") t = easeOutCubic(raw);
      const px = s.x1 + (s.x2 - s.x1) * (s.motion === "gravity" ? raw : t);
      const py = s.y1 + (s.y2 - s.y1) * t;
      if (s.motion === "gravity" || s.motion === "bounce") {
        ctx.strokeStyle = tc.axis; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(140, s.y2 + s.r + 6); ctx.lineTo(860, s.y2 + s.r + 6); ctx.stroke();
      }
      if (s.trail && raw < 0.99 && (!s.pts.length || Math.hypot(px - s.pts[s.pts.length - 1].x, py - s.pts[s.pts.length - 1].y) > 20)) {
        s.pts.push({ x: px, y: py });
      }
      for (let i = 0; i < s.pts.length; i++) {
        ctx.fillStyle = s.color; ctx.globalAlpha = 0.22 * ((i + 1) / s.pts.length);
        ctx.beginPath(); ctx.arc(s.pts[i].x, s.pts[i].y, 6, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.save();
      ctx.fillStyle = s.color; ctx.shadowColor = s.color; ctx.shadowBlur = tc.light ? 0 : 18;
      if (s.shape === "rect") {
        ctx.beginPath(); ctx.roundRect(px - s.r, py - s.r, s.r * 2, s.r * 2, 8); ctx.fill();
      } else {
        ctx.beginPath(); ctx.arc(px, py, s.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    // Vector arrows (with pill-backed label)
    for (const ar of scene.arrows.values()) {
      const p = easeOutCubic((now - ar.createdAt) / 480);
      const tx = ar.x1 + (ar.x2 - ar.x1) * p, ty = ar.y1 + (ar.y2 - ar.y1) * p;
      ctx.save();
      ctx.strokeStyle = ar.color; ctx.lineWidth = 3.5; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(ar.x1, ar.y1); ctx.lineTo(tx, ty); ctx.stroke();
      if (p > 0.7) drawArrowHead(ctx, tx, ty, Math.atan2(ar.y2 - ar.y1, ar.x2 - ar.x1), 12, ar.color);
      if (ar.label && p > 0.5) drawPillLabel(ctx, ar.label, (ar.x1 + ar.x2) / 2 + 44, (ar.y1 + ar.y2) / 2, ar.color, tc);
      ctx.restore();
    }

    // Live collision guard bands for bars / formulas / badges
    const bands = getOccupiedBands();
    const labelBands = [...bands];

    // Data bars (compact, gradient fill, auto-nudged out of arrays!)
    for (const b of scene.bars.values()) {
      const by = resolveSafeY(b.y, bands, 26);
      labelBands.push({ lo: by - 26, hi: by + 26 });
      const p = easeOutCubic((now - b.createdAt) / 680);
      const pct = Math.max(0.04, Math.min(1, b.value / b.max)) * p;
      ctx.save();
      ctx.font = '600 13.5px "Poppins", "Hind", sans-serif'; ctx.fillStyle = tc.text; ctx.textAlign = "left";
      ctx.fillText(b.label, b.x, by - 11);
      ctx.fillStyle = tc.grid;
      ctx.beginPath(); ctx.roundRect(b.x, by, b.w, 16, 8); ctx.fill();
      const grad = ctx.createLinearGradient(b.x, by, b.x + b.w, by);
      grad.addColorStop(0, hexToRgba(b.color, 0.75));
      grad.addColorStop(1, b.color);
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.roundRect(b.x, by, b.w * pct, 16, 8); ctx.fill();
      ctx.font = '600 12.5px "JetBrains Mono", monospace';
      ctx.fillStyle = b.color;
      ctx.fillText(`${Math.round(b.value * p)}${b.unit || ""}`, b.x + b.w + 12, by + 13);
      ctx.restore();
    }

    // Timeline steps (alternating labels when dense!)
    if (scene.timelines.size) {
      const items = [...scene.timelines.values()].sort((a, b) => a.index - b.index);
      ctx.save();
      ctx.strokeStyle = tc.axis; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(130, 265); ctx.lineTo(870, 265); ctx.stroke();
      items.forEach((t, pos) => {
        const p = easeOutBack((now - t.createdAt) / 420);
        const gap = 680 / Math.max(1, t.total - 1);
        const x = t.total === 1 ? 500 : 160 + t.index * gap;
        const flip = t.total >= 4 && pos % 2 === 1;
        ctx.save();
        ctx.translate(x, 265); ctx.scale(p, p);
        ctx.fillStyle = t.color;
        ctx.shadowColor = t.color; ctx.shadowBlur = tc.light ? 0 : 12;
        ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
        ctx.font = '700 15px "Poppins", sans-serif'; ctx.textAlign = "center"; ctx.fillStyle = t.color;
        ctx.fillText(t.year, 0, flip ? 30 : -24);
        ctx.font = '500 13.5px "Hind", sans-serif'; ctx.fillStyle = tc.text;
        ctx.fillText(t.title, 0, flip ? 50 : -44);
        ctx.restore();
      });
      ctx.restore();
    }

    // Formula Pills (collision-safe against arrays, nodes, codes & bars!)
    for (const f of scene.formulas.values()) {
      const fy = resolveSafeY(f.y, labelBands, 24);
      const p = easeOutCubic((now - f.createdAt) / 380);
      ctx.save();
      ctx.globalAlpha = p;
      ctx.font = '600 18px "Poppins", "Hind", sans-serif';
      const w = Math.max(150, ctx.measureText(f.text).width + 42);
      ctx.fillStyle = f.accent ? hexToRgba(f.color, 0.14) : tc.nodeBg;
      ctx.strokeStyle = f.color; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.roundRect(f.x - w / 2, fy - 22, w, 44, 14); ctx.fill(); ctx.stroke();
      ctx.fillStyle = tc.text; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(f.text, f.x, fy + 0.5);
      ctx.restore();
    }

    // Floating Badges (collision-safe against arrays, nodes, codes & bars!)
    for (const bg of scene.badges.values()) {
      const by = resolveSafeY(bg.y, labelBands, 18);
      const p = easeOutBack((now - bg.createdAt) / 360);
      ctx.save();
      ctx.translate(bg.x, by); ctx.scale(p, p);
      ctx.font = '600 13.5px "Poppins", "Hind", sans-serif';
      const w = ctx.measureText(bg.text).width + 30;
      ctx.fillStyle = tc.pillBg;
      ctx.strokeStyle = bg.color; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.roundRect(-w / 2, -18, w, 36, 18); ctx.fill(); ctx.stroke();
      ctx.fillStyle = bg.color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(bg.text, 0, 0.5);
      ctx.restore();
    }

    ctx.restore();
  }

  // ---- Audio-Reactive Plasma Orb Renderer ----
  const freqBins = new Uint8Array(64);
  function getAudioEnergy(now) {
    if (tutorState === "speaking" && playAnalyser && activeAudio && !activeAudio.paused) {
      playAnalyser.getByteFrequencyData(freqBins);
      let s = 0; for (let i = 0; i < 32; i++) s += freqBins[i];
      return Math.min(1, (s / (32 * 255)) * 1.9);
    }
    if (tutorState === "listening") return Math.max(0.08, mEnergy);
    if (tutorState === "thinking") return 0.25 + 0.14 * Math.sin(now * 0.006);
    return 0.08 + 0.04 * Math.sin(now * 0.002);
  }

  function drawPlasmaOrb(cv, energy, now, st, light, mini = false) {
    if (!cv) return;
    const ctx = cv.getContext("2d");
    const w = cv.width, h = cv.height, cx = w / 2, cy = h / 2;
    ctx.clearRect(0, 0, w, h);

    const pal = {
      listening: ["rgba(56,189,248,", "rgba(34,211,238,", "#bae6fd"],
      thinking: ["rgba(167,139,250,", "rgba(246,178,94,", "#ede9fe"],
      speaking: light ? ["rgba(201,106,34,", "rgba(180,83,9,", "#fff5e4"] : ["rgba(246,178,94,", "rgba(217,119,69,", "#fff6e5"],
      idle: light ? ["rgba(201,106,34,", "rgba(11,114,133,", "#fff8ee"] : ["rgba(246,178,94,", "rgba(99,102,241,", "#f7f5f0"],
    }[st] || ["rgba(246,178,94,", "rgba(99,102,241,", "#f7f5f0"];

    const t = now * (st === "thinking" ? 0.0045 : 0.002);
    const baseR = (mini ? 22 : 102) + energy * (mini ? 9 : 34);

    if (!mini) {
      for (let r = 0; r < 2; r++) {
        ctx.beginPath();
        ctx.arc(cx, cy, baseR + 26 + r * 24 + energy * 18, 0, Math.PI * 2);
        ctx.strokeStyle = `${pal[r]} ${0.15 + energy * 0.22 - r * 0.05})`;
        ctx.lineWidth = r === 0 ? 1.8 : 1.1; ctx.stroke();
      }
    }

    for (let layer = 0; layer < 3; layer++) {
      ctx.beginPath();
      const pts = mini ? 36 : 72;
      const spd = t * (layer === 0 ? 1 : layer === 1 ? -1.25 : 0.85);
      for (let i = 0; i <= pts; i++) {
        const ang = (i / pts) * Math.PI * 2;
        const amp = (mini ? 2.2 : 6) + energy * (mini ? 3.8 : 16);
        const wave = Math.sin(ang * (3 + layer) + spd) * amp + Math.cos(ang * (5 - layer) - spd * 1.4) * (amp * 0.55);
        const rad = baseR - layer * (mini ? 2.8 : 9) + wave;
        const x = cx + Math.cos(ang) * rad, y = cy + Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const grad = ctx.createRadialGradient(cx - baseR * 0.25, cy - baseR * 0.25, 4, cx, cy, baseR + 24);
      grad.addColorStop(0, layer === 2 ? pal[2] : `${pal[layer % 2]} 0.45)`);
      grad.addColorStop(1, `${pal[(layer + 1) % 2]} 0.09)`);
      ctx.fillStyle = grad; ctx.fill();
    }
  }

  // ---- Locked Fullscreen Mode ----
  function syncFsUi() {
    shell.classList.toggle("is-fullscreen", isFullscreen);
    shell.classList.toggle("is-fs-locked", isFullscreen && isFsLocked);
    fsLockBar?.classList.toggle("hidden", !isFullscreen);
    if (fsLockIcon) fsLockIcon.textContent = isFsLocked ? "🔒" : "🔓";
    if (fsLockTxt) fsLockTxt.textContent = isFsLocked ? "Locked" : "Unlocked";
    if (fsLockToggle) fsLockToggle.setAttribute("aria-label", isFsLocked ? "Unlock controls" : "Lock controls");
  }

  async function enterLockedFullscreen() {
    isFullscreen = true;
    isFsLocked = true;
    document.body.style.overflow = "hidden";
    syncFsUi();
    try {
      if (shell.requestFullscreen && !document.fullscreenElement) {
        await shell.requestFullscreen();
      }
    } catch (_) {
      // CSS fixed-viewport fallback stays active cleanly (iOS/embedded browsers)
    }
  }

  async function exitFullscreen() {
    isFullscreen = false;
    isFsLocked = false;
    document.body.style.overflow = "";
    syncFsUi();
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
    } catch (_) {}
  }

  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement && isFullscreen) {
      isFullscreen = false;
      isFsLocked = false;
      document.body.style.overflow = "";
      syncFsUi();
    }
  });

  // ---- State & Helpers ----
  function setTutorState(st, msg = "") {
    tutorState = st;
    shell.dataset.tstate = st;
    if (msg) statusText.textContent = msg;
  }

  function showSync(msg) {
    if (!syncPill) return;
    if (!msg) { syncPill.classList.add("hidden"); return; }
    syncTxt.textContent = msg;
    syncPill.classList.remove("hidden");
  }

  function startBuyingTimePhrases() {
    clearInterval(buyingTimeTimer);
    const lines = [
      "Structuring the key ideas…",
      "Sorting out what needs animation…",
      "Pacing speech with live visuals…",
      "Preparing your stage…",
    ];
    let i = 0;
    statusText.textContent = lines[0];
    buyingTimeTimer = setInterval(() => {
      i = (i + 1) % lines.length;
      statusText.textContent = lines[i];
    }, 1500);
  }
  function stopBuyingTime() { clearInterval(buyingTimeTimer); buyingTimeTimer = null; }

  function stopPlayback() {
    runToken++;
    isPaused = false;
    isHoldBeat = false;
    showSync("");
    pauseBtn.classList.add("hidden");
    if (activeAudio) { activeAudio.pause(); activeAudio.src = ""; activeAudio = null; }
    playSource = null;
    beatFill.style.width = "0%";
  }

  function showOrbStage() {
    widgetHost?.classList.add("hidden");
    window.BodhiTutorWidgets?.destroy();
    canvasView.classList.add("hidden");
    quizCard.classList.add("hidden");
    notesCard.classList.add("hidden");
    orbView.classList.remove("hidden");
  }

  function showCanvasStage() {
    orbView.classList.add("hidden");
    quizCard.classList.add("hidden");
    notesCard.classList.add("hidden");
    canvasView.classList.remove("hidden");
    widgetHost?.classList.add("hidden");
    animCanvas.classList.remove("hidden");
  }

  // ---- Parallel Background Asset Pipeline (Animation Architect + Voice TTS!) ----
  function prefetchBeatTTS(beat, lang, narrationOverride = "") {
    const cacheKey = `${beat.id}:${narrationOverride || beat.narration}`;
    if (ttsCache.has(cacheKey)) return ttsCache.get(cacheKey);
    const p = fetch("/api/interactive/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: narrationOverride || beat.narration,
        language: lang,
        speaker: voiceSelect?.value || "auto",
      }),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    ttsCache.set(cacheKey, p);
    return p;
  }

  function prefetchBeatAnimation(lesson, beat, prevOps) {
    if (animCache.has(beat.id)) return animCache.get(beat.id);
    if (beat.visual_mode === "hold" || beat.scene_action === "hold" || beat.complexity === "none") {
      const held = Promise.resolve({ beat_id: beat.id, ops: [], held: true });
      animCache.set(beat.id, held);
      return held;
    }
    const p = fetch("/api/interactive/animate-beat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: sessionId,
        topic: lesson.topic,
        beat_id: beat.id,
        narration: beat.narration,
        caption: beat.caption || "",
        visual_brief: beat.visual_brief || "",
        fact_sheet: lesson.fact_sheet || "",
        scene_action: beat.scene_action || "extend",
        complexity: beat.complexity || "medium",
        visual_mode: beat.visual_mode || "animate",
        language: lesson.language,
        previous_ops: prevOps || [],
      }),
    }).then((r) => (r.ok ? r.json() : { beat_id: beat.id, ops: [], held: true }))
      .catch(() => ({ beat_id: beat.id, ops: [], held: true }));
    animCache.set(beat.id, p);
    return p;
  }

  function playBase64Beat(base64, mime, onProgress, token) {
    return new Promise((resolve) => {
      const el = new Audio(`data:${mime};base64,${base64}`);
      activeAudio = el;
      try {
        if (!playCtx) playCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (playCtx.state === "suspended") playCtx.resume();
        playSource = playCtx.createMediaElementSource(el);
        playAnalyser = playCtx.createAnalyser();
        playAnalyser.fftSize = 128;
        playSource.connect(playAnalyser);
        playAnalyser.connect(playCtx.destination);
      } catch (_) {}

      const tick = () => {
        if (token !== runToken) return resolve();
        if (el.duration && isFinite(el.duration)) {
          const p = Math.min(1, el.currentTime / el.duration);
          beatFill.style.width = `${(p * 100).toFixed(1)}%`;
          onProgress(p, el.currentTime, el.duration);
        }
        if (!el.ended && token === runToken) requestAnimationFrame(tick);
      };
      el.onplay = () => requestAnimationFrame(tick);
      el.onended = () => resolve();
      el.onerror = () => resolve();
      el.play().catch(() => resolve());
    });
  }

  function playSilentTimedFallback(narration, onProgress, token) {
    const estMs = Math.max(2800, narration.split(/\s+/).length * 360);
    let t0 = performance.now();
    return new Promise((resolve) => {
      const tick = (now) => {
        if (token !== runToken) return resolve();
        if (isPaused) t0 += 16;
        else {
          const p = Math.min(1, (now - t0) / estMs);
          beatFill.style.width = `${(p * 100).toFixed(1)}%`;
          onProgress(p);
          if (p >= 1) return resolve();
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  // ---- Main 2-Stage Parallel Lesson Runner ----
  async function teach(topicText, isFollowup = false) {
    const clean = (topicText || "").trim();
    if (!clean) return;
    stopPlayback();
    stopListening(true);
    clearInterval(quizTimerId);
    ttsCache.clear();
    animCache.clear();
    const token = runToken;

    checkinEl.classList.add("hidden");
    starters.classList.add("hidden");
    showOrbStage();
    setTutorState("thinking");
    startBuyingTimePhrases();

    try {
      // STAGE 1: Fast Storyboard Plan (sorts key visual moments + look-ahead narration pacing)
      const resp = await fetch("/api/interactive/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: sessionId,
          topic: clean,
          language: langSelect?.value || "auto",
          is_followup: isFollowup,
        }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Could not prepare lesson.");
      const lesson = await resp.json();
      if (token !== runToken) return;

      stopBuyingTime();
      hasTaught = true;
      currentLessonAccent = lesson.accent || "#f6b25e";
      topicLbl.textContent = lesson.topic;
      window.bodhiRememberActivity?.({
        mode: "tutor",
        id: lesson.topic,
        title: lesson.topic,
        meta: "Last Tutor topic",
        pct: 0,
      });
      quizBtn.classList.remove("hidden");
      notesBtn.classList.remove("hidden");
      newBtn.classList.remove("hidden");
      pauseBtn.classList.remove("hidden");
      isPaused = false;
      updatePauseIcon();

      // Immediately show crisp title card stage while Beat 1's animation + TTS build in parallel!
      const beats = lesson.beats || [];
      if (!isFollowup || !scene.title) {
        scene.reset();
        scene.title = lesson.topic;
        scene.titleColor = currentLessonAccent;
        scene.titleT = performance.now();
        scene.subtitle = beats[0]?.caption || "";
      }
      showCanvasStage();

      if (beats.length) {
        captionEl.textContent = beats[0].caption || beats[0].narration;
        beatStepEl.textContent = `1 / ${beats.length}`;
        showSync("Choreographing opening scene…");
        prefetchBeatAnimation(lesson, beats[0], scene.snapshot());
      }

      // Lock the widget script first, then generate voiceover for those exact lines.
      for (let i = 0; i < beats.length; i++) {
        if (token !== runToken) return;
        const beat = beats[i];
        const nextBeat = beats[i + 1] || null;
        isHoldBeat = beat.visual_mode === "hold";

        const animP = animCache.get(beat.id) || prefetchBeatAnimation(lesson, beat, scene.snapshot());
        if (i > 0) showSync("Syncing next scene…");
        const animRes = await animP;
        if (token !== runToken) return;
        showSync("");

        beatStepEl.textContent = `${i + 1} / ${beats.length}`;
        captionEl.textContent = beat.caption || beat.narration;
        beatFill.style.width = "0%";

        const widgetScript = animRes?.widget_script || null;
        const opsList = Array.isArray(animRes?.ops) ? animRes.ops : [];
        let fire;
        let spokenText = beat.narration;

        if (widgetScript?.steps?.length && window.BodhiTutorWidgets) {
          widgetHost.classList.remove("hidden");
          animCanvas.classList.add("hidden");
          window.BodhiTutorWidgets.mount(widgetHost, widgetScript);
          const pendingSteps = [...widgetScript.steps].sort((a, b) => (a.at || 0) - (b.at || 0));
          spokenText = pendingSteps.map((step) => step.narration).join(" ");
          fire = (prog) => {
            while (pendingSteps.length && (pendingSteps[0].at || 0) <= prog) {
              window.BodhiTutorWidgets.applyStep(pendingSteps.shift());
            }
          };
        } else {
          widgetHost.classList.add("hidden");
          animCanvas.classList.remove("hidden");
          const pending = [...opsList].sort((a, b) => (a.at || 0) - (b.at || 0));
          fire = (prog) => {
            const now = performance.now();
            while (pending.length && (pending[0].at || 0) <= prog) applyOp(pending.shift(), now);
          };
        }
        fire(0);

        // Voiceover is created only after the exact widget script is locked.
        const tts = await prefetchBeatTTS(beat, lesson.language, spokenText);
        if (token !== runToken) return;

        // Prefetch only the next widget script while this beat speaks.
        if (nextBeat) {
          prefetchBeatAnimation(lesson, nextBeat, scene.snapshot());
        }

        setTutorState("speaking");
        if (tts && tts.audio_base64) {
          await playBase64Beat(tts.audio_base64, tts.mime_type || "audio/wav", fire, token);
        } else {
          await playSilentTimedFallback(spokenText, fire, token);
        }
        if (token !== runToken) return;
        fire(1.0);
        beatFill.style.width = "100%";
        await new Promise((r) => setTimeout(r, 220));
      }

      if (token !== runToken) return;
      isHoldBeat = false;
      showSync("");
      pauseBtn.classList.add("hidden");
      setTutorState("idle");
      checkinQ.textContent = lesson.check_in || "Did that make sense? Ask anything, continue, or take a quiz.";
      checkinEl.classList.remove("hidden");

      const chkTTS = await fetch("/api/interactive/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: lesson.check_in, language: lesson.language, speaker: voiceSelect?.value || "auto" }),
      }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (chkTTS?.audio_base64 && token === runToken) {
        setTutorState("speaking");
        await playBase64Beat(chkTTS.audio_base64, chkTTS.mime_type || "audio/wav", () => {}, token);
        if (token === runToken) setTutorState("idle");
      }
    } catch (err) {
      stopBuyingTime();
      showSync("");
      showOrbStage();
      starters.classList.remove("hidden");
      setTutorState("idle", err.message || "Could not start lesson — try again.");
    }
  }

  // ---- Interactive Timed Quiz ----
  async function launchQuiz(timed = true) {
    if (!hasTaught) { setTutorState("idle", "Ask a topic first, then I'll quiz you!"); return; }
    stopPlayback();
    stopListening(true);
    clearInterval(quizTimerId);
    checkinEl.classList.add("hidden");
    notesCard.classList.add("hidden");
    quizCard.classList.remove("hidden");
    quizCard.innerHTML = `<div class="tutor-status-text">Building a quick quiz from what you just learned…</div>`;

    try {
      const resp = await fetch("/api/interactive/quiz", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, language: langSelect?.value || "auto", num_questions: 4, timed, seconds_per_q: 20 }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Quiz failed.");
      const quiz = await resp.json();
      renderTimedQuiz(quiz);
    } catch (err) {
      quizCard.innerHTML = `<p style="color:var(--rose);">${escapeHtml(err.message)}</p><button class="tutor-pill-btn" id="tqCloseErr">Close</button>`;
      $("tqCloseErr")?.addEventListener("click", () => quizCard.classList.add("hidden"));
    }
  }

  function renderTimedQuiz(quiz) {
    const qs = quiz.questions || [];
    let idx = 0, score = 0;

    function showQ() {
      clearInterval(quizTimerId);
      if (idx >= qs.length) {
        quizCard.innerHTML = `
          <div class="tq-head">
            <h3 style="font-family:var(--font-display);">Quiz Complete</h3>
            <span class="tq-timer-pill">${score} / ${qs.length}</span>
          </div>
          <p style="color:var(--muted);">Great work! Want to review, ask a follow-up, or download your session notes?</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="tutor-pill-btn accent" id="tqDoneNotes">Get Notes (PDF)</button>
            <button class="tutor-pill-btn" id="tqDoneClose">Back to Stage</button>
          </div>`;
        $("tqDoneNotes").addEventListener("click", () => { quizCard.classList.add("hidden"); openNotesSheet(); });
        $("tqDoneClose").addEventListener("click", () => quizCard.classList.add("hidden"));
        return;
      }

      const q = qs[idx];
      let timeLeft = quiz.timed ? (quiz.seconds_per_q || 20) : 0;
      const totalSec = timeLeft || 1;
      let locked = false;

      quizCard.innerHTML = `
        <div class="tq-head">
          <span class="muted-xs">Question ${idx + 1} of ${qs.length} · Score ${score}</span>
          <div style="display:flex;align-items:center;gap:8px;">
            ${quiz.timed ? `<span class="tq-timer-pill" id="tqTimer">${timeLeft}s</span>` : ""}
            <button class="tutor-pill-btn" id="tqExitBtn">×</button>
          </div>
        </div>
        ${quiz.timed ? `<div class="tq-timer-wrap"><div class="tq-timer-fill" id="tqTimerFill"></div></div>` : ""}
        <div class="tq-q">${window.bodhiRenderMarkdown(q.question)}</div>
        <div class="tq-opts" id="tqOpts"></div>
        <div class="tq-exp hidden" id="tqExp"></div>
        <div style="display:flex;justify-content:flex-end;">
          <button class="tutor-pill-btn accent hidden" id="tqNextBtn">${idx + 1 === qs.length ? "Finish" : "Next →"}</button>
        </div>`;

      $("tqExitBtn").addEventListener("click", () => { clearInterval(quizTimerId); quizCard.classList.add("hidden"); });
      const optsHost = $("tqOpts");
      const expEl = $("tqExp");
      const nextBtn = $("tqNextBtn");

      const finishQ = (pickedIdx) => {
        if (locked) return;
        locked = true;
        clearInterval(quizTimerId);
        optsHost.querySelectorAll("button").forEach((b, i) => {
          b.disabled = true;
          if (i === q.answer_index) b.classList.add("correct");
          else if (i === pickedIdx) b.classList.add("wrong");
        });
        if (pickedIdx === q.answer_index) score++;
        if (q.explanation) { expEl.textContent = q.explanation; expEl.classList.remove("hidden"); }
        nextBtn.classList.remove("hidden");
      };

      (q.options || []).forEach((opt, oi) => {
        const b = document.createElement("button");
        b.className = "tq-opt"; b.textContent = opt;
        b.addEventListener("click", () => finishQ(oi));
        optsHost.appendChild(b);
      });

      nextBtn.addEventListener("click", () => { idx++; showQ(); });
      if (window.MathJax?.typesetPromise) window.MathJax.typesetPromise([quizCard]).catch(() => {});

      if (quiz.timed) {
        const tLbl = $("tqTimer"), tFill = $("tqTimerFill");
        quizTimerId = setInterval(() => {
          timeLeft--;
          if (tLbl) { tLbl.textContent = `${Math.max(0, timeLeft)}s`; tLbl.classList.toggle("urgent", timeLeft <= 5); }
          if (tFill) tFill.style.width = `${Math.max(0, (timeLeft / totalSec) * 100)}%`;
          if (timeLeft <= 0) finishQ(-1);
        }, 1000);
      }
    }
    showQ();
  }

  // ---- Lazy On-Demand Notes (PDF + MathJax HTML) ----
  async function openNotesSheet() {
    if (!hasTaught) { setTutorState("idle", "Learn a topic first to generate notes!"); return; }
    stopPlayback();
    quizCard.classList.add("hidden");
    notesCard.classList.remove("hidden");
    if (tutorNotesPreviewUrl) URL.revokeObjectURL(tutorNotesPreviewUrl);
    tutorNotesPreviewUrl = null;
    notesCard.innerHTML = `<div class="tutor-status-text">Compiling your session notes (PDF & MathJax HTML)…</div>`;

    try {
      const resp = await fetch("/api/interactive/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, language: langSelect?.value || "auto" }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Could not create notes.");
      const n = await resp.json();
      const kb = (b) => `${(Number(b || 0) / 1024).toFixed(1)} KB`;
      notesCard.innerHTML = `
        <div class="tq-head">
          <h3 style="font-family:var(--font-display);">${escapeHtml(n.title)}</h3>
          <button class="tutor-pill-btn" id="tnCloseBtn">×</button>
        </div>
        <p style="color:var(--muted);font-size:13.5px;">Your cached Tutor session is ready to download. For crisp MathJax equations, open the HTML version and click <strong>Print / Save PDF</strong>.</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button class="btn-amber" id="tnPdfDownload">Download PDF (${kb(n.pdf_size)})</button>
          <button class="tutor-pill-btn accent" id="tnOpenHtml">Preview MathJax Notes (${kb(n.html_size)})</button>
          <button class="tutor-pill-btn" id="tnHtmlDownload">Download HTML</button>
        </div>
        <div id="tnPreviewHost"></div>`;
      $("tnCloseBtn").addEventListener("click", () => {
        notesCard.classList.add("hidden");
        if (tutorNotesPreviewUrl) URL.revokeObjectURL(tutorNotesPreviewUrl);
        tutorNotesPreviewUrl = null;
      });
      $("tnPdfDownload").addEventListener("click", () => {
        window.bodhiDownloadFile(n.pdf_url, `${n.title || "tutor-notes"}.pdf`)
          .catch((err) => setTutorState("idle", err.message || "Download failed."));
      });
      $("tnHtmlDownload").addEventListener("click", () => {
        window.bodhiDownloadFile(n.html_download_url, `${n.title || "tutor-notes"}.html`)
          .catch((err) => setTutorState("idle", err.message || "Download failed."));
      });
      $("tnOpenHtml").addEventListener("click", async () => {
        try {
          if (tutorNotesPreviewUrl) URL.revokeObjectURL(tutorNotesPreviewUrl);
          tutorNotesPreviewUrl = await window.bodhiFetchFile(n.html_url);
          const frame = document.createElement("iframe");
          frame.title = "Tutor notes preview";
          frame.setAttribute("sandbox", "allow-scripts");
          frame.src = tutorNotesPreviewUrl;
          frame.style.cssText = "width:100%;height:55vh;border:1px solid var(--border);border-radius:12px;margin-top:12px;";
          $("tnPreviewHost").replaceChildren(frame);
        } catch (err) {
          setTutorState("idle", err.message || "Could not open notes preview.");
        }
      });
    } catch (err) {
      notesCard.innerHTML = `<p style="color:var(--rose);">${escapeHtml(err.message)}</p><button class="tutor-pill-btn" id="tnCloseErr">Close</button>`;
      $("tnCloseErr")?.addEventListener("click", () => notesCard.classList.add("hidden"));
    }
  }

  // ---- 16 kHz Mono WAV Voice Input + Adaptive VAD ----
  function encodeWav16k(chunks, inputRate) {
    let len = 0; for (const c of chunks) len += c.length;
    const merged = new Float32Array(len);
    let off = 0; for (const c of chunks) { merged.set(c, off); off += c.length; }
    let samples = merged;
    if (inputRate > 16000) {
      const ratio = inputRate / 16000;
      const nLen = Math.floor(merged.length / ratio);
      samples = new Float32Array(nLen);
      for (let i = 0; i < nLen; i++) samples[i] = merged[Math.floor(i * ratio)];
    }
    const buf = new ArrayBuffer(44 + samples.length * 2);
    const v = new DataView(buf);
    const ws = (p, s) => { for (let i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i)); };
    ws(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); ws(8, "WAVE");
    ws(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    ws(36, "data"); v.setUint32(40, samples.length * 2, true);
    for (let i = 0, p = 44; i < samples.length; i++, p += 2) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(p, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buf], { type: "audio/wav" });
  }

  async function toggleMic() {
    if (mRecording) { stopListening(false); return; }
    stopPlayback();
    stopBuyingTime();
    checkinEl.classList.add("hidden");
    try {
      if (!mStream) {
        mStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        mCtx = new (window.AudioContext || window.webkitAudioContext)();
        mRate = mCtx.sampleRate || 48000;
        mSource = mCtx.createMediaStreamSource(mStream);
        mAnalyser = mCtx.createAnalyser(); mAnalyser.fftSize = 256;
        mSource.connect(mAnalyser);
        mProcessor = mCtx.createScriptProcessor(4096, 1, 1);
        mProcessor.onaudioprocess = (ev) => {
          if (!mRecording) return;
          const copy = new Float32Array(ev.inputBuffer.getChannelData(0));
          if (mHasSpoken) mPcm.push(copy);
          else {
            mPreRoll.push(copy);
            const maxPre = Math.max(4, Math.ceil((mRate * 0.7) / 4096));
            while (mPreRoll.length > maxPre) mPreRoll.shift();
          }
        };
        mSource.connect(mProcessor);
        const silent = mCtx.createGain(); silent.gain.value = 0;
        mProcessor.connect(silent); silent.connect(mCtx.destination);
      }
      if (mCtx.state === "suspended") await mCtx.resume();
      mPcm = []; mPreRoll = []; mHasSpoken = false; mLoudFrames = 0;
      mNoiseFloor = 0.012; mSpeechStart = 0; mSilenceStart = 0; mRecording = true;
      setTutorState("listening", "Listening… speak naturally");
      const timeData = new Uint8Array(mAnalyser.fftSize);
      const vad = (now) => {
        if (!mRecording) return;
        mAnalyser.getByteTimeDomainData(timeData);
        let sq = 0; for (let i = 0; i < timeData.length; i++) { const d = (timeData[i] - 128) / 128; sq += d * d; }
        const rms = Math.sqrt(sq / timeData.length);
        mEnergy = mEnergy * 0.7 + Math.min(1, rms * 5) * 0.3;
        if (!mHasSpoken && rms < 0.045) mNoiseFloor = mNoiseFloor * 0.9 + rms * 0.1;
        const startThr = Math.max(0.026, Math.min(0.09, mNoiseFloor * 2.4));
        if (!mHasSpoken) {
          if (rms > startThr) {
            mLoudFrames++;
            if (mLoudFrames >= 3) {
              mHasSpoken = true; mSpeechStart = now;
              mPcm = mPreRoll.slice(); mPreRoll = [];
              statusText.textContent = "Hearing you…";
            }
          } else mLoudFrames = Math.max(0, mLoudFrames - 1);
        } else {
          if (rms > Math.max(0.018, startThr * 0.65)) mSilenceStart = 0;
          else if (!mSilenceStart) mSilenceStart = now;
          else if (now - mSilenceStart > 900 && now - mSpeechStart > 450) { stopListening(false); return; }
          if (now - mSpeechStart > 26000) { stopListening(false); return; }
        }
        mVadRaf = requestAnimationFrame(vad);
      };
      mVadRaf = requestAnimationFrame(vad);
    } catch (_) {
      mRecording = false;
      setTutorState("idle", "Allow microphone permission to talk.");
    }
  }

  async function stopListening(discard = false) {
    if (mVadRaf) { cancelAnimationFrame(mVadRaf); mVadRaf = null; }
    const was = mRecording; mRecording = false;
    const chunks = mPcm; mPcm = []; mPreRoll = [];
    if (!was || discard) return;
    const wav = encodeWav16k(chunks, mRate);
    if (wav.size < 12000) { setTutorState("idle", "Didn't catch that — tap mic or type."); return; }

    showOrbStage();
    setTutorState("thinking", "Hearing what you asked…");
    const form = new FormData();
    form.append("session_id", sessionId);
    form.append("language", langSelect?.value || "auto");
    form.append("file", wav, "speech.wav");
    try {
      const resp = await fetch("/api/interactive/voice-command", { method: "POST", body: form });
      if (!resp.ok) throw new Error("Voice failed");
      const data = await resp.json();
      if (data.empty || !data.transcript) { setTutorState("idle", "Didn't catch that — try again."); return; }
      routeCommand(data.transcript, data.intent, data.timed);
    } catch (_) {
      setTutorState("idle", "Could not process voice — try typing.");
    }
  }

  async function handleTextSubmit() {
    const text = inputEl.value.trim();
    if (!text) return;
    inputEl.value = "";
    try {
      const r = await fetch("/api/interactive/intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, text }),
      });
      const data = r.ok ? await r.json() : { intent: "teach", timed: true };
      routeCommand(text, data.intent, data.timed);
    } catch (_) {
      routeCommand(text, "teach", true);
    }
  }

  function routeCommand(text, intent, timed = true) {
    if (intent === "quiz") launchQuiz(timed);
    else if (intent === "notes") openNotesSheet();
    else teach(text, intent === "followup");
  }

  function updatePauseIcon() {
    pauseIcon.innerHTML = isPaused
      ? '<polygon points="6,4 20,12 6,20"/>'
      : '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>';
  }

  // Sync voice persona presets from /api/status
  fetch("/api/status").then((r) => r.json()).then((s) => {
    if (Array.isArray(s.voices) && voiceSelect) {
      voiceSelect.innerHTML = s.voices
        .map((v) => `<option value="${v.id}">${v.id === "auto" ? "Voice: Auto" : v.label}</option>`)
        .join("");
    }
  }).catch(() => {});

  // ---- Bindings ----
  $("tutorHomeBtn")?.addEventListener("click", () => {
    if (isFullscreen) exitFullscreen();
    stopPlayback(); stopListening(true);
    document.querySelectorAll(".mode-tab").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".mode-view").forEach((v) => v.classList.remove("active"));
    $("view-home")?.classList.add("active");
  });
  fsBtn?.addEventListener("click", enterLockedFullscreen);
  fsLockToggle?.addEventListener("click", () => { isFsLocked = !isFsLocked; syncFsUi(); });
  fsExitBtn?.addEventListener("click", exitFullscreen);
  micBtn.addEventListener("click", toggleMic);
  $("tutorOrbTap")?.addEventListener("click", toggleMic);
  sendBtn.addEventListener("click", handleTextSubmit);
  inputEl.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); handleTextSubmit(); } });
  pauseBtn.addEventListener("click", () => {
    isPaused = !isPaused; updatePauseIcon();
    if (activeAudio) { isPaused ? activeAudio.pause() : activeAudio.play().catch(() => {}); }
  });
  quizBtn.addEventListener("click", () => launchQuiz(true));
  $("tutorCheckQuizBtn")?.addEventListener("click", () => launchQuiz(true));
  notesBtn.addEventListener("click", openNotesSheet);
  $("tutorCheckNotesBtn")?.addEventListener("click", openNotesSheet);
  $("tutorAskFollowBtn")?.addEventListener("click", toggleMic);
  newBtn.addEventListener("click", () => {
    stopPlayback(); stopListening(true); clearInterval(quizTimerId);
    ttsCache.clear(); animCache.clear();
    sessionId = newTutorSessionId();
    hasTaught = false; scene.reset();
    topicLbl.textContent = "";
    quizBtn.classList.add("hidden"); notesBtn.classList.add("hidden"); newBtn.classList.add("hidden");
    checkinEl.classList.add("hidden"); starters.classList.remove("hidden");
    showOrbStage(); setTutorState("idle", "Ask anything — speak or type below");
  });
  document.querySelectorAll(".tutor-chip").forEach((btn) => {
    btn.addEventListener("click", () => teach(btn.dataset.topic, false));
  });

  window.bodhiOpenTutorTopic = (topic) => {
    if (!topic) return;
    window.bodhiSwitchMode?.("tutor");
    teach(topic, false);
  };
  window.addEventListener("keydown", (e) => {
    if (!$("view-tutor")?.classList.contains("active")) return;
    if (e.code === "Escape" && isFullscreen && !document.fullscreenElement) { exitFullscreen(); return; }
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    if (e.code === "Space") { e.preventDefault(); toggleMic(); }
    if (e.key === "f" || e.key === "F") { e.preventDefault(); isFullscreen ? exitFullscreen() : enterLockedFullscreen(); }
  });

  requestAnimationFrame(renderFrame);
})();
