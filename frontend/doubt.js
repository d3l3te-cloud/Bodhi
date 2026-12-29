/* Bodhi Instant Doubt Solver — floating draggable FAB/window, Ask Bodhi on text selection, multilingual & site-aware */
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const fab = $("doubtFab");
  const drawer = $("doubtDrawer");
  const dragHandle = $("doubtDragHandle");
  const closeBtn = $("doubtCloseBtn");
  const bodyEl = $("doubtMessages");
  const inputEl = $("doubtInput");
  const sendBtn = $("doubtSendBtn");
  const micBtn = $("doubtMicBtn");
  const langEl = $("doubtLangSelect");
  const ctxLbl = $("doubtCtxLbl");
  const askPill = $("askBodhiPill");

  if (!fab || !drawer) return;

  const FAB_POS_KEY = "bodhi_doubt_fab_pos";
  const DEFAULT_EMPTY_HTML =
    `<div class="doubt-empty">Ask any doubt or how to use Bodhi — in <strong>text or voice</strong>, in <strong>any language</strong>. Follow-ups stay in context until you close this drawer!</div>`;

  let history = []; // Kept in memory until user closes the drawer!
  let selectionCtx = null; // Silent background context from "Ask Bodhi" text selection
  let pendingSelection = null; // { text, context } while the Ask Bodhi pill is visible
  let selTimer = null;
  let mStream = null;
  let mCtx = null;
  let mRate = 16000;
  let mProcessor = null;
  let mChunks = [];
  let mRecording = false;
  let activeAudio = null;

  // ---- Hide Doubt FAB when inside a Parikshan Space (#spaceStudio active) ----
  function isInsideSpace() {
    const v = $("view-spaces");
    const studio = $("spaceStudio");
    return Boolean(v && v.classList.contains("active") && studio && !studio.classList.contains("hidden"));
  }

  function syncModeVisibility() {
    const hideFab = isInsideSpace();
    fab.classList.toggle("doubt-fab-hidden", hideFab);
    document.body.classList.toggle("in-parikshan", hideFab);
    document.body.classList.toggle("in-tutor", Boolean($("view-tutor")?.classList.contains("active")));
  }

  const modeObserver = new MutationObserver(syncModeVisibility);
  document.querySelectorAll(".mode-view").forEach((el) => {
    modeObserver.observe(el, { attributes: true, attributeFilter: ["class"] });
  });
  const studioEl = $("spaceStudio");
  if (studioEl) modeObserver.observe(studioEl, { attributes: true, attributeFilter: ["class"] });
  syncModeVisibility();

  window.bodhiOpenDoubt = () => openDrawer(false);

  // ---- Clamp helper for floating elements ----
  function clampPos(x, y, elW, elH, pad = 8) {
    const maxX = Math.max(pad, window.innerWidth - elW - pad);
    const maxY = Math.max(pad, window.innerHeight - elH - pad);
    return {
      left: Math.min(Math.max(pad, x), maxX),
      top: Math.min(Math.max(pad, y), maxY),
    };
  }

  function applyFabPos(left, top) {
    fab.style.right = "auto";
    fab.style.bottom = "auto";
    fab.style.left = `${left}px`;
    fab.style.top = `${top}px`;
  }

  // Restore saved floating FAB position
  try {
    const saved = JSON.parse(localStorage.getItem(FAB_POS_KEY) || "null");
    if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
      const rect = fab.getBoundingClientRect();
      const pos = clampPos(saved.left, saved.top, rect.width || 88, rect.height || 40);
      applyFabPos(pos.left, pos.top);
    }
  } catch (_) {}

  // Make Doubt FAB draggable (tap = open/close, drag = float anywhere)
  let fabDrag = null;
  let fabMoved = false;
  let suppressFabClick = false;

  function toggleDrawer() {
    drawer.classList.contains("hidden") ? openDrawer(false) : closeDrawer();
  }

  fab.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const rect = fab.getBoundingClientRect();
    fabDrag = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origLeft: rect.left,
      origTop: rect.top,
      w: rect.width,
      h: rect.height,
    };
    fabMoved = false;
    fab.setPointerCapture?.(e.pointerId);
  });

  fab.addEventListener("pointermove", (e) => {
    if (!fabDrag || e.pointerId !== fabDrag.id) return;
    const dx = e.clientX - fabDrag.startX;
    const dy = e.clientY - fabDrag.startY;
    if (!fabMoved && Math.hypot(dx, dy) < 6) return;
    fabMoved = true;
    fab.classList.add("is-dragging");
    const pos = clampPos(fabDrag.origLeft + dx, fabDrag.origTop + dy, fabDrag.w, fabDrag.h);
    applyFabPos(pos.left, pos.top);
  });

  function endFabDrag(e) {
    if (!fabDrag || e.pointerId !== fabDrag.id) return;
    fab.classList.remove("is-dragging");
    fab.releasePointerCapture?.(e.pointerId);
    if (fabMoved) {
      const rect = fab.getBoundingClientRect();
      try {
        localStorage.setItem(FAB_POS_KEY, JSON.stringify({ left: rect.left, top: rect.top }));
      } catch (_) {}
    }
    fabDrag = null;
  }

  fab.addEventListener("pointerup", (e) => {
    const wasDrag = fabMoved;
    endFabDrag(e);
    suppressFabClick = true;
    if (!wasDrag) toggleDrawer();
    setTimeout(() => { suppressFabClick = false; }, 0);
  });
  fab.addEventListener("pointercancel", endFabDrag);
  fab.addEventListener("click", () => {
    if (!suppressFabClick) toggleDrawer();
  });

  // Make Doubt Drawer window floating & draggable via its header
  let winDrag = null;

  function applyDrawerPos(left, top) {
    drawer.style.right = "auto";
    drawer.style.bottom = "auto";
    drawer.style.left = `${left}px`;
    drawer.style.top = `${top}px`;
  }

  if (dragHandle) {
    dragHandle.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button, select, input, a")) return;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const rect = drawer.getBoundingClientRect();
      winDrag = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origLeft: rect.left,
        origTop: rect.top,
        w: rect.width,
        h: rect.height,
      };
      drawer.classList.add("is-dragging");
      dragHandle.setPointerCapture?.(e.pointerId);
    });

    dragHandle.addEventListener("pointermove", (e) => {
      if (!winDrag || e.pointerId !== winDrag.id) return;
      const pos = clampPos(
        winDrag.origLeft + (e.clientX - winDrag.startX),
        winDrag.origTop + (e.clientY - winDrag.startY),
        winDrag.w,
        winDrag.h
      );
      applyDrawerPos(pos.left, pos.top);
    });

    const endWinDrag = (e) => {
      if (!winDrag || e.pointerId !== winDrag.id) return;
      drawer.classList.remove("is-dragging");
      dragHandle.releasePointerCapture?.(e.pointerId);
      winDrag = null;
    };
    dragHandle.addEventListener("pointerup", endWinDrag);
    dragHandle.addEventListener("pointercancel", endWinDrag);
  }

  // Keep floating FAB & drawer inside viewport on resize
  window.addEventListener("resize", () => {
    if (fab.style.left && fab.style.top && !fab.classList.contains("doubt-fab-hidden")) {
      const r = fab.getBoundingClientRect();
      const pos = clampPos(r.left, r.top, r.width, r.height);
      applyFabPos(pos.left, pos.top);
    }
    if (!drawer.classList.contains("hidden") && drawer.style.left && drawer.style.top) {
      const r = drawer.getBoundingClientRect();
      const pos = clampPos(r.left, r.top, r.width, r.height);
      applyDrawerPos(pos.left, pos.top);
    }
    hideAskPill();
  });

  // ---- Page context & selection context ----
  function grabPageContext() {
    if (selectionCtx && selectionCtx.text) {
      return selectionCtx;
    }
    const sel = String(window.getSelection?.() || "").trim();
    if (sel.length >= 2 && sel.length <= 400) {
      return { label: `Selected: “${sel.slice(0, 38)}…”`, text: sel };
    }
    const activeView = document.querySelector(".mode-view.active");
    if (!activeView || activeView.id === "view-home") {
      return { label: "Bodhi Home", text: "" };
    }
    const h = activeView.querySelector(".ws-doc-name, #kCourseTitle, #tutorTopicLbl, h2, h1")?.textContent?.trim() || "";
    const lower = h.toLowerCase();
    if (!h || lower.startsWith("bodhi") || lower === "बोधि") {
      return { label: "", text: "" };
    }
    return { label: h.slice(0, 44), text: h };
  }

  function extractSurroundingContext(range) {
    const startNode = range.commonAncestorContainer;
    const el = startNode.nodeType === 1 ? startNode : startNode.parentElement;
    if (!el) return "";
    const container = el.closest(
      ".msg-bubble, .chat-msg, .md-content, .exm-doc, .exm-q-card, .exm-section, .k-lesson, .g-step, .flash-card, .summary-card, .panel-body, article, p, li"
    ) || el;
    const text = String(container.innerText || container.textContent || "").replace(/\s+/g, " ").trim();
    return text.slice(0, 1800);
  }

  function setCtxLabel(label) {
    if (!ctxLbl) return;
    ctxLbl.textContent = label ? `Context: ${label}` : "";
    ctxLbl.classList.toggle("hidden", !label);
  }

  // ---- Floating "Ask Bodhi" selection pill ----
  function hideAskPill() {
    if (askPill) askPill.classList.add("hidden");
    pendingSelection = null;
  }

  function updateAskPillFromSelection() {
    if (!askPill) return;
    const sel = window.getSelection?.();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      hideAskPill();
      return;
    }
    const text = String(sel.toString() || "").replace(/\s+/g, " ").trim();
    if (text.length < 2 || text.length > 260) {
      hideAskPill();
      return;
    }
    const range = sel.getRangeAt(0);
    const anchorEl = range.commonAncestorContainer.nodeType === 1
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
    if (!anchorEl) {
      hideAskPill();
      return;
    }
    // Ignore selections inside inputs, textareas, or inside the Doubt Solver itself
    if (anchorEl.closest("input, textarea, #doubtDrawer, #doubtFab, #askBodhiPill")) {
      hideAskPill();
      return;
    }
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      hideAskPill();
      return;
    }

    const bgContext = extractSurroundingContext(range);
    pendingSelection = {
      text,
      context: bgContext || text,
    };

    askPill.classList.remove("hidden");
    const pillRect = askPill.getBoundingClientRect();
    const isTouch = window.matchMedia("(pointer: coarse)").matches;
    const centerX = rect.left + rect.width / 2 - pillRect.width / 2;
    // On touch devices place slightly below the selection to stay clear of the native OS Copy bar
    let top = isTouch ? rect.bottom + 12 : rect.top - pillRect.height - 10;
    if (top < 10) top = rect.bottom + 10;
    if (top + pillRect.height > window.innerHeight - 10) {
      top = Math.max(10, rect.top - pillRect.height - 10);
    }
    const clamped = clampPos(centerX, top, pillRect.width, pillRect.height, 8);
    askPill.style.left = `${clamped.left}px`;
    askPill.style.top = `${clamped.top}px`;
  }

  function scheduleSelectionCheck() {
    clearTimeout(selTimer);
    selTimer = setTimeout(updateAskPillFromSelection, 120);
  }

  document.addEventListener("selectionchange", scheduleSelectionCheck);
  document.addEventListener("mouseup", scheduleSelectionCheck);
  document.addEventListener("touchend", () => {
    clearTimeout(selTimer);
    selTimer = setTimeout(updateAskPillFromSelection, 260);
  }, { passive: true });
  window.addEventListener("scroll", hideAskPill, true);

  if (askPill) {
    // Prevent losing the text selection when pressing the pill
    askPill.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    askPill.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const picked = pendingSelection;
      if (!picked || !picked.text) return;
      hideAskPill();
      try { window.getSelection?.()?.removeAllRanges(); } catch (_) {}
      askAboutSelection(picked.text, picked.context);
    });
  }

  function renderMd(raw) {
    const tokens = [];
    let safe = String(raw || "");
    const stash = (m) => { const i = tokens.length; tokens.push(m); return `@@DBT_M_${i}@@`; };
    safe = safe
      .replace(/\$\$[\s\S]*?\$\$/g, stash)
      .replace(/\\\[[\s\S]*?\\\]/g, stash)
      .replace(/\\\([\s\S]*?\\\)/g, stash)
      .replace(/(?<![\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)/g, stash);
    let out = window.marked ? window.marked.parse(safe, { gfm: true, breaks: true }) : esc(safe).replace(/\n/g, "<br>");
    return window.bodhiSanitizeHtml(
      out.replace(/@@DBT_M_(\d+)@@/g, (_, i) => tokens[Number(i)] || "")
    );
  }

  function addBubble(role, htmlOrText, spokenText = "", lang = "en-IN") {
    const empty = bodyEl.querySelector(".doubt-empty");
    if (empty) empty.remove();
    const div = document.createElement("div");
    div.className = `doubt-msg ${role}`;
    if (role === "user") {
      div.textContent = htmlOrText;
    } else {
      div.innerHTML = `<div class="md-content">${renderMd(htmlOrText)}</div>`;
      if (spokenText) {
        const readBtn = document.createElement("button");
        readBtn.className = "doubt-read-btn";
        readBtn.textContent = "🔊 Listen";
        readBtn.addEventListener("click", () => speakReply(spokenText, lang, readBtn));
        div.appendChild(readBtn);
      }
    }
    bodyEl.appendChild(div);
    bodyEl.scrollTop = bodyEl.scrollHeight;
    if (role === "ai" && window.MathJax?.typesetPromise) {
      window.MathJax.typesetPromise([div]).catch(() => {});
    }
    return div;
  }

  async function speakReply(text, lang, btn) {
    if (activeAudio) { activeAudio.pause(); activeAudio = null; }
    const orig = btn.textContent;
    btn.disabled = true; btn.textContent = "Loading…";
    try {
      const r = await fetch("/api/interactive/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, language: lang, speaker: "auto" }),
      });
      if (!r.ok) throw new Error("TTS failed");
      const d = await r.json();
      if (d.audio_base64) {
        activeAudio = new Audio(`data:${d.mime_type || "audio/wav"};base64,${d.audio_base64}`);
        activeAudio.onended = () => { btn.textContent = orig; btn.disabled = false; };
        btn.textContent = "🔊 Playing…";
        await activeAudio.play().catch(() => {});
      }
    } catch (_) {
      btn.textContent = orig;
    } finally {
      btn.disabled = false;
    }
  }

  function openDrawer(silent = false) {
    drawer.classList.remove("hidden");
    const ctx = grabPageContext();
    setCtxLabel(ctx.label);
    if (!silent) {
      const sel = String(window.getSelection?.() || "").trim();
      if (sel.length >= 2 && sel.length <= 120 && !inputEl.value.trim()) {
        inputEl.value = `Explain "${sel}" simply`;
      }
      inputEl.focus();
    }
  }

  window.bodhiOpenDoubt = () => {
    openDrawer(false);
    const trigger = $("sidebarDoubtBtn");
    trigger?.setAttribute("aria-expanded", "true");
  };
  window.bodhiCloseDoubt = closeDrawer;

  function closeDrawer() {
    drawer.classList.add("hidden");
    if (mRecording) stopMic(true);
    if (activeAudio) { activeAudio.pause(); activeAudio = null; }
    // Reset conversation context & silent selection context when user closes the drawer
    history = [];
    selectionCtx = null;
    bodyEl.innerHTML = DEFAULT_EMPTY_HTML;
    setCtxLabel("");
    $("sidebarDoubtBtn")?.setAttribute("aria-expanded", "false");
  }

  // Silently passes the enclosing message/paragraph as context_hint while showing ONLY the selected phrase in the chat bubble
  async function askAboutSelection(selectedText, bgContext) {
    const shortLbl = selectedText.length > 38 ? `${selectedText.slice(0, 38)}…` : selectedText;
    selectionCtx = {
      label: `“${shortLbl}”`,
      text: bgContext || selectedText,
    };
    openDrawer(true);
    setCtxLabel(selectionCtx.label);

    addBubble("user", selectedText);
    const thinking = addBubble("ai", "Thinking…");
    sendBtn.disabled = true;
    try {
      const resp = await fetch("/api/chat/doubt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: `Explain "${selectedText}" clearly based on the surrounding context.`,
          context_hint: selectionCtx.text,
          language: langEl?.value || "auto",
          history: history.slice(-12),
        }),
      });
      const data = await resp.json();
      thinking.remove();
      if (!resp.ok) throw new Error(data.detail || "Could not answer doubt.");
      history.push({ role: "user", content: selectedText });
      history.push({ role: "assistant", content: data.answer });
      addBubble("ai", data.answer, data.spoken_text, data.language);
    } catch (err) {
      thinking.remove();
      addBubble("ai", `Sorry: ${err.message}`);
    } finally {
      sendBtn.disabled = false;
    }
  }

  async function sendTextDoubt() {
    const q = inputEl.value.trim();
    if (!q) return;
    inputEl.value = "";
    const ctx = grabPageContext();
    addBubble("user", q);
    const thinking = addBubble("ai", "Thinking…");
    sendBtn.disabled = true;
    try {
      const resp = await fetch("/api/chat/doubt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          context_hint: ctx.text,
          language: langEl?.value || "auto",
          history: history.slice(-12),
        }),
      });
      const data = await resp.json();
      thinking.remove();
      if (!resp.ok) throw new Error(data.detail || "Could not answer doubt.");
      history.push({ role: "user", content: q });
      history.push({ role: "assistant", content: data.answer });
      addBubble("ai", data.answer, data.spoken_text, data.language);
    } catch (err) {
      thinking.remove();
      addBubble("ai", `Sorry: ${err.message}`);
    } finally {
      sendBtn.disabled = false;
    }
  }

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
    if (mRecording) { await stopMic(false); return; }
    try {
      if (!mStream) {
        mStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        mCtx = new (window.AudioContext || window.webkitAudioContext)();
        mRate = mCtx.sampleRate || 48000;
        const src = mCtx.createMediaStreamSource(mStream);
        mProcessor = mCtx.createScriptProcessor(4096, 1, 1);
        mProcessor.onaudioprocess = (ev) => {
          if (mRecording) mChunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
        };
        src.connect(mProcessor);
        const g = mCtx.createGain(); g.gain.value = 0;
        mProcessor.connect(g); g.connect(mCtx.destination);
      }
      if (mCtx.state === "suspended") await mCtx.resume();
      mChunks = []; mRecording = true;
      micBtn.classList.add("recording");
      micBtn.title = "Tap again to send doubt";
    } catch (_) {
      addBubble("ai", "Allow microphone permission to ask by voice.");
    }
  }

  async function stopMic(discard) {
    mRecording = false;
    micBtn.classList.remove("recording");
    micBtn.title = "Ask by voice";
    const chunks = mChunks; mChunks = [];
    if (discard || !chunks.length) return;
    const wav = encodeWav16k(chunks, mRate);
    if (wav.size < 8000) return;

    const ctx = grabPageContext();
    const thinking = addBubble("ai", "Listening & solving your doubt…");
    const form = new FormData();
    form.append("file", wav, "doubt.wav");
    form.append("language", langEl?.value || "auto");
    form.append("context_hint", ctx.text);
    form.append("history_json", JSON.stringify(history.slice(-12)));
    try {
      const resp = await fetch("/api/chat/doubt/voice", { method: "POST", body: form });
      const data = await resp.json();
      thinking.remove();
      if (!resp.ok) throw new Error(data.detail || "Voice doubt failed.");
      if (data.empty || !data.transcript) { addBubble("ai", "Didn't catch that — try again."); return; }
      history.push({ role: "user", content: data.transcript });
      history.push({ role: "assistant", content: data.answer });
      addBubble("user", `🎙 ${data.transcript}`);
      addBubble("ai", data.answer, data.spoken_text, data.language);
    } catch (err) {
      thinking.remove();
      addBubble("ai", `Sorry: ${err.message}`);
    }
  }

  closeBtn?.addEventListener("click", closeDrawer);
  sendBtn?.addEventListener("click", sendTextDoubt);
  micBtn?.addEventListener("click", toggleMic);
  inputEl?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); sendTextDoubt(); } });
})();
