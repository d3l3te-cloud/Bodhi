(() => {
  const $ = (id) => document.getElementById(id);
  const LAST_ACTIVITY_KEY = "bodhi_last_activity";

  function lastActivityKey() {
    return `${LAST_ACTIVITY_KEY}_${getCacheScope()}`;
  }

  function readLastActivity() {
    try {
      const raw = localStorage.getItem(lastActivityKey());
      const activity = raw ? JSON.parse(raw) : null;
      return activity && typeof activity === "object" ? activity : null;
    } catch (_) {
      return null;
    }
  }

  window.bodhiGetLastActivity = readLastActivity;
  window.bodhiRememberActivity = (activity) => {
    if (!activity || !activity.mode) return;
    const stored = {
      mode: String(activity.mode),
      id: String(activity.id || ""),
      title: String(activity.title || "Continue learning"),
      meta: String(activity.meta || ""),
      pct: Math.max(0, Math.min(100, Number(activity.pct || 0))),
      tab: String(activity.tab || ""),
      module: activity.module ?? "",
      updatedAt: Date.now(),
    };
    try {
      localStorage.setItem(lastActivityKey(), JSON.stringify(stored));
      window.dispatchEvent(new CustomEvent("bodhi:last-activity", { detail: stored }));
    } catch (_) {}
  };

  window.bodhiResumeLastActivity = () => {
    const activity = readLastActivity();
    if (!activity) return;
    window.bodhiSwitchMode?.(activity.mode === "spaces" ? "spaces" : activity.mode);
    if (activity.mode === "spaces" && activity.id) {
      openSpace(activity.id).then(() => {
        if (!activity.tab) return;
        const tabBtn = document.querySelector(`.tool-tab[data-tab="${activity.tab}"]`);
        tabBtn?.click();
      });
    }
    if (activity.mode === "kaushal" && activity.id) window.bodhiOpenKaushalStack?.(activity.id, activity.module);
    if (activity.mode === "griha" && activity.id) window.bodhiOpenGrihaGuide?.(activity.id);
    if (activity.mode === "tutor" && activity.id) window.bodhiOpenTutorTopic?.(activity.id);
  };

  // Header & Hub
  const apiStatusPill = $("apiStatusPill");
  const apiStatusText = $("apiStatusText");
  const spaceCrumb = $("spaceCrumb");
  const crumbDot = $("crumbDot");
  const crumbTitle = $("crumbTitle");
  const crumbRenameInput = $("crumbRenameInput");
  const spacesHub = $("spacesHub");
  const spacesGrid = $("spacesGrid");
  const hubSpaceCount = $("hubSpaceCount");
  const spaceStudio = $("spaceStudio");
  const railToggleBtn = $("railToggleBtn");

  // Studio rail
  const sourceCount = $("sourceCount");
  const selectedCountLabel = $("selectedCountLabel");
  const docLangSelect = $("docLangSelect");
  const dropzone = $("dropzone");
  const pdfInput = $("pdfInput");
  const dzTitle = $("dzTitle");
  const sourceList = $("sourceList");

  // Studio main
  const activeSpaceName = $("activeSpaceName");
  const activeSpaceDesc = $("activeSpaceDesc");
  const outputLang = $("outputLang");
  const clearChatBtn = $("clearChatBtn");
  const shareChatBtn = $("shareChatBtn");
  const chatMessages = $("chatMessages");
  const chatInput = $("chatInput");
  const chatSendBtn = $("chatSendBtn");
  const summaryBody = $("summaryBody");
  const summaryFocusInput = $("summaryFocusInput");
  const genSummaryBtn = $("genSummaryBtn");
  const audioHeroSlot = $("audioHeroSlot");
  const audioLibrarySlot = $("audioLibrarySlot");
  const audioFocusInput = $("audioFocusInput");
  const audioSpeakerSelect = $("audioSpeakerSelect");
  const genAudioBtn = $("genAudioBtn");
  const flashBody = $("flashBody");
  const flashFocusInput = $("flashFocusInput");
  const genFlashBtn = $("genFlashBtn");
  const infoBody = $("infoBody");
  const genInfoBtn = $("genInfoBtn");
  const quizBody = $("quizBody");
  const genQuizBtn = $("genQuizBtn");
  const exportBody = $("exportBody");
  const exportFromSelect = $("exportFromSelect");
  const exportFocusInput = $("exportFocusInput");
  const genExportBtn = $("genExportBtn");

  // Modals
  const createSpaceModal = $("createSpaceModal");
  const newSpaceName = $("newSpaceName");
  const newSpaceTags = $("newSpaceTags");
  const spaceTagPresets = $("spaceTagPresets");
  const textModal = $("textModal");
  const textModalTitle = $("textModalTitle");
  const textModalBody = $("textModalBody");
  const viewerPdfFrame = $("viewerPdfFrame");
  const viewerPdfTab = $("viewerPdfTab");
  const viewerTextTab = $("viewerTextTab");
  const viewerOpenNewTab = $("viewerOpenNewTab");
  const confirmModal = $("confirmModal");
  const confirmTitle = $("confirmTitle");
  const confirmDesc = $("confirmDesc");
  const confirmOkBtn = $("confirmOkBtn");
  const authModal = $("authModal");
  const toastEl = $("toast");

  // State
  let activeSpace = null;
  let maybeShowSrcOnboard = () => {};
  let dismissSrcOnboard = () => {};
  let activeTab = "chat";
  let summaryLength = "medium";
  let audioFormat = "brief";
  let audioLength = "short";
  let flashCount = 10;
  let quizCount = 5;
  let exportFormat = "html";
  let chosenAccent = "#f6b25e";
  let hubFetchSeq = 0;
  let openSpaceSeq = 0;
  let viewerObjectUrl = null;
  let audioObjectUrl = null;
  let audioLoadSequence = 0;

  // Per-user local cache helpers (stale-while-revalidate for instant Parikshan loads)
  function getCacheScope() {
    try {
      const tok = window.bodhiAuthToken?.() || "";
      if (!tok) return "guest";
      const parts = tok.split(".");
      if (parts.length < 2) return "guest";
      const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const json = JSON.parse(atob(b64));
      return json?.sub ? `u_${String(json.sub).slice(0, 18)}` : "guest";
    } catch (_) {
      return "guest";
    }
  }
  function spacesListCacheKey() {
    return `bodhi_spaces_list_${getCacheScope()}`;
  }
  function spaceDetailCacheKey(spaceId) {
    return `bodhi_space_${getCacheScope()}_${spaceId}`;
  }
  function readCache(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }
  function writeCache(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {}
  }
  function removeCache(key) {
    try {
      localStorage.removeItem(key);
    } catch (_) {}
  }
  function setHubSync(visible, label = "Syncing…") {
    const pill = $("hubSyncPill");
    const txt = $("hubSyncText");
    if (txt) txt.textContent = label;
    pill?.classList.toggle("hidden", !visible);
  }
  let toastTimer = null;
  let pendingConfirmAction = null;
  let flashState = { cards: [], idx: 0, flipped: false, grid: false };

  // Audio Studio player + live Web Audio visualizer state
  let currentEpisodeId = null;
  let audioEl = null;
  let audioCtx = null;
  let audioAnalyser = null;
  let audioSourceNode = null;
  let vizRaf = null;
  let playbackSpeed = 1.0;
  let showTranscript = false;

  const LANG_LABELS = {
    "en-IN": "English",
    "hi-IN": "हिन्दी",
    "bn-IN": "বাংলা",
    "ta-IN": "தமிழ்",
    "te-IN": "తెలుగు",
    "mr-IN": "मराठी",
    "gu-IN": "ગુજરાતી",
    "kn-IN": "ಕನ್ನಡ",
    "ml-IN": "മലയാളം",
    "pa-IN": "ਪੰਜਾਬੀ",
    "od-IN": "ଓଡ଼ିଆ",
  };
  const FORMAT_LABELS = { brief: "Brief", extensive: "Deep Dive", conversation: "Conversation" };
  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, "0")}`;
  }

  function toast(msg, ms = 2600) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add("hidden"), ms);
  }

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function formatRelative(ts) {
    if (!ts) return "just now";
    const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    if (diff < 60) return "just now";
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  }

  function bindSegGroup(groupId, onChange) {
    const group = $(groupId);
    if (!group) return;
    group.querySelectorAll(".seg").forEach((btn) => {
      btn.addEventListener("click", () => {
        group.querySelectorAll(".seg").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        onChange(btn.dataset.val);
      });
    });
  }

  // ---- Zero-Lag Markdown + MathJax 3 Pipeline ----
  function normalizeLegacyMath(text) {
    // Gently tidy common non-LaTeX caret hats from older cached replies (only outside $...$)
    return String(text || "")
      .replace(/ˆ\s*r|\^\s*r(?![a-zA-Z0-9{])/g, "r̂")
      .replace(/ˆ\s*θ|\^\s*θ/g, "θ̂");
  }

  function repairIncompleteMath(text) {
    let out = String(text || "");
    const displayDelimiters = (out.match(/\$\$/g) || []).length;
    if (displayDelimiters % 2 === 1) out += "\n$$";
    const bracketOpen = (out.match(/\\\[/g) || []).length;
    const bracketClose = (out.match(/\\\]/g) || []).length;
    if (bracketOpen > bracketClose) out += "\n\\]";
    const parenOpen = (out.match(/\\\(/g) || []).length;
    const parenClose = (out.match(/\\\)/g) || []).length;
    if (parenOpen > parenClose) out += "\\)";
    return out;
  }

  function renderRichMarkdown(rawText) {
    const text = repairIncompleteMath(normalizeLegacyMath(rawText));
    const mathTokens = [];
    const stash = (m) => {
      const idx = mathTokens.length;
      mathTokens.push(m);
      return `@@MATH_${idx}@@`;
    };

    // Protect display math first, then inline math so Marked never touches underscores/braces
    const safe = text
      .replace(/\$\$[\s\S]*?\$\$/g, stash)
      .replace(/\\\[[\s\S]*?\\\]/g, stash)
      .replace(/\\\([\s\S]*?\\\)/g, stash)
      .replace(/(^|[^\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (all, pre) => pre + stash(all.slice(pre.length)));

    let html = window.marked && typeof window.marked.parse === "function"
      ? window.marked.parse(safe, { gfm: true, breaks: true })
      : escapeHtml(safe).replace(/\n/g, "<br>");

    const restored = html.replace(/@@MATH_(\d+)@@/g, (_, idx) => {
      const raw = mathTokens[Number(idx)] || "";
      return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    });
    return window.bodhiSanitizeHtml(restored);
  }

  async function typesetMath(el) {
    if (!el || !window.MathJax) return;
    try {
      if (window.MathJax.startup?.promise) await window.MathJax.startup.promise;
      if (typeof window.MathJax.typesetPromise === "function") {
        await window.MathJax.typesetPromise([el]);
      }
    } catch (_) {}
  }

  // GPU-composited staggered block reveal (0 innerHTML loops, silky 60fps!)
  function applyBlockReveal(container) {
    const blocks = container.querySelectorAll(":scope > p, :scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > ul > li, :scope > ol > li, :scope > blockquote, :scope > pre, :scope > table, :scope > mjx-container");
    const stepMs = Math.min(45, Math.max(18, Math.floor(420 / Math.max(1, blocks.length))));
    blocks.forEach((b, idx) => {
      b.classList.add("block-reveal");
      b.style.animationDelay = `${idx * stepMs}ms`;
    });
  }

  // ---- Init ----
  async function init() {
    bindSegGroup("summaryLengthGroup", (v) => (summaryLength = v));
    bindSegGroup("audioFormatGroup", (v) => (audioFormat = v));
    bindSegGroup("audioLengthGroup", (v) => (audioLength = v));
    bindSegGroup("flashCountGroup", (v) => (flashCount = parseInt(v, 10) || 10));
    bindSegGroup("quizCountGroup", (v) => (quizCount = parseInt(v, 10) || 5));
    bindSegGroup("exportFormatGroup", (v) => (exportFormat = v));

    // Dark / Light Theme toggle (persisted in localStorage)
    const themeToggleBtn = $("themeToggleBtn");
    const themeIconSun = $("themeIconSun");
    const themeIconMoon = $("themeIconMoon");
    const brandLogoImg = $("brandLogoImg");
    const applyTheme = (mode) => {
      const isLight = mode === "light";
      document.documentElement.setAttribute("data-theme", isLight ? "light" : "dark");
      themeIconSun?.classList.toggle("hidden", isLight);
      themeIconMoon?.classList.toggle("hidden", !isLight);
      if (brandLogoImg) {
        brandLogoImg.src = "/brand/bodhi-logo-short.svg";
      }
      if (isLight) {
        document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#f5efe4");
      } else {
        document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#0a0a0d");
      }
      try { localStorage.setItem("bodhi_theme_v2", isLight ? "light" : "dark"); } catch (_) {}
    };
    const savedTheme = (() => { try { return localStorage.getItem("bodhi_theme_v2"); } catch (_) { return null; } })();
    applyTheme(savedTheme || "light");
    themeToggleBtn?.addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
      applyTheme(next);
    });

    // Toggle sources rail (desktop collapse / mobile-tablet slide-out drawer)
    const isNarrow = () => window.matchMedia("(max-width: 960px)").matches;
    const srcOnboardTip = $("srcOnboardTip");
    dismissSrcOnboard = () => {
      srcOnboardTip?.classList.add("hidden");
      railToggleBtn?.classList.remove("src-spotlight");
      try { localStorage.setItem("bodhi_src_tip_done", "1"); } catch (_) {}
    };
    maybeShowSrcOnboard = (force = false) => {
      if (!srcOnboardTip || !activeSpace) return;
      const done = (() => { try { return localStorage.getItem("bodhi_src_tip_done") === "1"; } catch (_) { return false; } })();
      const hasSources = (activeSpace.sources || []).length > 0;
      const shouldShow = isNarrow() && (force || !done) && !hasSources && !spaceStudio.classList.contains("drawer-open");
      srcOnboardTip.classList.toggle("hidden", !shouldShow);
      railToggleBtn?.classList.toggle("src-spotlight", shouldShow);
      if (shouldShow && railToggleBtn) {
        const positionTip = () => {
          const r = railToggleBtn.getBoundingClientRect();
          if (r.width > 0) {
            const left = Math.max(10, Math.min(r.left - 8, window.innerWidth - 280));
            srcOnboardTip.style.top = `${Math.round(r.bottom + 10)}px`;
            srcOnboardTip.style.left = `${Math.round(left)}px`;
            const arrow = srcOnboardTip.querySelector(".src-onboard-arrow");
            if (arrow) {
              const arrowLeft = Math.max(12, Math.min(r.left + r.width / 2 - left - 6, 220));
              arrow.style.left = `${Math.round(arrowLeft)}px`;
            }
          }
        };
        requestAnimationFrame(positionTip);
        setTimeout(positionTip, 180);
      }
    };
    $("srcOnboardGotItBtn")?.addEventListener("click", dismissSrcOnboard);
    $("srcOnboardOpenBtn")?.addEventListener("click", () => {
      dismissSrcOnboard();
      setDrawerOpen(true);
    });
    const setDrawerOpen = (open) => {
      spaceStudio.classList.toggle("drawer-open", open);
      $("railBackdrop")?.classList.toggle("hidden", !open);
      railToggleBtn.setAttribute("aria-expanded", String(open));
      if (open) dismissSrcOnboard();
    };
    railToggleBtn.addEventListener("click", () => {
      if (isNarrow()) {
        setDrawerOpen(!spaceStudio.classList.contains("drawer-open"));
      } else {
        const collapsed = spaceStudio.classList.toggle("rail-collapsed");
        railToggleBtn.setAttribute("aria-expanded", String(!collapsed));
      }
    });
    $("railCloseBtn")?.addEventListener("click", () => setDrawerOpen(false));
    $("railBackdrop")?.addEventListener("click", () => setDrawerOpen(false));
    window.addEventListener("resize", () => {
      if (!isNarrow()) {
        setDrawerOpen(false);
        srcOnboardTip?.classList.add("hidden");
        railToggleBtn?.classList.remove("src-spotlight");
      } else {
        maybeShowSrcOnboard();
      }
    });
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (spaceStudio.classList.contains("drawer-open")) setDrawerOpen(false);
      if (!textModal.classList.contains("hidden")) {
        replaceViewerFileUrl(null);
        textModal.classList.add("hidden");
      }
      if (!createSpaceModal.classList.contains("hidden")) createSpaceModal.classList.add("hidden");
      if (!confirmModal.classList.contains("hidden")) confirmModal.classList.add("hidden");
      if (!authModal.classList.contains("hidden")) authModal.classList.add("hidden");
    });

    // Mode nav (Landing Home, Kaushal, Griha, Parikshan/Spaces, Tutor) + URL routing
    const MODE_PATHS = {
      home: "/",
      kaushal: "/kaushal",
      griha: "/griha",
      spaces: "/parikshan",
      tutor: "/tutor",
    };

    function syncUrl(path, replace = false) {
      try {
        const cur = window.location.pathname + window.location.search;
        if (cur === path) return;
        if (replace) window.history.replaceState({}, "", path);
        else window.history.pushState({}, "", path);
      } catch (_) {}
    }

    const switchMode = (mode, opts = {}) => {
      document.querySelectorAll(".mode-tab").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
      document.querySelectorAll(".mode-view").forEach((v) => v.classList.remove("active"));
      $(`view-${mode}`)?.classList.add("active");
      if (mode === "spaces" && !activeSpace && !opts.skipHub) showHub({ skipUrl: true });
      if (mode !== "spaces") spaceCrumb.classList.add("hidden");
      if (!opts.skipUrl && MODE_PATHS[mode]) {
        syncUrl(MODE_PATHS[mode], !!opts.replace);
      }
    };
    window.bodhiSwitchMode = switchMode;

    const activateToolTab = (tabName, updateUrl = true) => {
      const targetTab = $(`panel-${tabName}`) ? tabName : "chat";
      activeTab = targetTab;
      document.querySelectorAll(".tool-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === targetTab));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `panel-${targetTab}`));
      clearChatBtn.classList.toggle("hidden", targetTab !== "chat");
      shareChatBtn?.classList.toggle("hidden", targetTab !== "chat");
      if (activeSpace) {
        if (updateUrl) {
          const qs = targetTab !== "chat" ? `?tab=${encodeURIComponent(targetTab)}` : "";
          syncUrl(`/parikshan/${encodeURIComponent(activeSpace.id)}${qs}`, true);
        }
        window.bodhiRememberActivity?.({
          mode: "spaces",
          id: activeSpace.id,
          title: activeSpace.name || "Study Space",
          meta: "Document analysis & study",
          pct: 0,
          tab: targetTab,
        });
      }
    };

    document.querySelectorAll(".mode-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.mode === "spaces" && activeSpace) {
          switchMode("spaces", { skipHub: true });
          const qs = activeTab !== "chat" ? `?tab=${encodeURIComponent(activeTab)}` : "";
          syncUrl(`/parikshan/${encodeURIComponent(activeSpace.id)}${qs}`);
        } else {
          if (btn.dataset.mode !== "spaces") activeSpace = null;
          switchMode(btn.dataset.mode);
        }
      });
    });
    $("enterKaushalBtn")?.addEventListener("click", () => switchMode("kaushal"));
    $("enterGrihaBtn")?.addEventListener("click", () => switchMode("griha"));
    $("enterParikshanBtn")?.addEventListener("click", () => switchMode("spaces"));
    $("enterTutorBtn")?.addEventListener("click", () => switchMode("tutor"));
    $("closeShareModal")?.addEventListener("click", () => $("shareLinkModal")?.classList.add("hidden"));
    $("copyShareUrlBtn")?.addEventListener("click", async () => {
      const val = $("shareUrlInput")?.value || "";
      if (!val) return;
      try { await navigator.clipboard.writeText(val); toast("Share link copied!"); } catch (_) {}
    });
    $("shareOpenBodhiBtn")?.addEventListener("click", () => switchMode("home"));

    // Studio tabs
    document.querySelectorAll(".tool-tab").forEach((btn) => {
      btn.addEventListener("click", () => activateToolTab(btn.dataset.tab, true));
    });

    // Hub navigation (logo goes back to Landing Home; ← Spaces goes to Spaces Hub)
    $("homeLogoBtn").addEventListener("click", () => {
      stopAudioPlayer();
      closeVoiceMode();
      activeSpace = null;
      spaceCrumb.classList.add("hidden");
      switchMode("home");
    });
    $("backToSpacesBtn").addEventListener("click", showHub);
    $("hubNewSpaceBtn").addEventListener("click", openCreateSpaceModal);
    $("closeCreateSpaceModal").addEventListener("click", () => createSpaceModal.classList.add("hidden"));
    $("confirmCreateSpaceBtn").addEventListener("click", createSpaceSubmit);
    newSpaceName.addEventListener("keydown", (e) => {
      if (e.key === "Enter") createSpaceSubmit();
    });

    document.querySelectorAll(".swatch").forEach((sw) => {
      sw.addEventListener("click", () => {
        document.querySelectorAll(".swatch").forEach((s) => s.classList.remove("active"));
        sw.classList.add("active");
        chosenAccent = sw.dataset.color;
      });
    });

    crumbTitle.addEventListener("click", startInlineRename);
    crumbRenameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); commitInlineRename(); }
      else if (e.key === "Escape") cancelInlineRename();
    });
    crumbRenameInput.addEventListener("blur", commitInlineRename);

    // Uploads (multi-document supported!)
    pdfInput.addEventListener("change", async () => {
      if (pdfInput.files?.length) {
        for (const f of Array.from(pdfInput.files)) await uploadPdf(f);
      }
      pdfInput.value = "";
    });
    ["dragenter", "dragover"].forEach((ev) => dropzone.addEventListener(ev, (e) => {
      e.preventDefault(); dropzone.classList.add("dragover");
    }));
    ["dragleave", "drop"].forEach((ev) => dropzone.addEventListener(ev, (e) => {
      e.preventDefault(); dropzone.classList.remove("dragover");
    }));
    dropzone.addEventListener("drop", async (e) => {
      const files = Array.from(e.dataTransfer?.files || []);
      for (const f of files) await uploadPdf(f);
    });

    // Output language persists per Space
    outputLang.addEventListener("change", () => {
      if (!activeSpace) return;
      fetch(`/api/spaces/${activeSpace.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ default_language: outputLang.value }),
      });
    });

    // Chat
    chatSendBtn.addEventListener("click", sendChat);
    $("chatQuizBtn")?.addEventListener("click", () => {
      if (!activeSpace) return;
      if (!selectedSourceIds().length) { toast("Upload and select study material first."); return; }
      chatInput.value = "Quiz me with 5 questions on the key concepts from these sources.";
      sendChat();
    });
    chatInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); }
    });
    clearChatBtn.addEventListener("click", clearSpaceChat);
    shareChatBtn?.addEventListener("click", () => {
      if (!activeSpace || !(activeSpace.chat_history || []).length) {
        toast("Start a conversation first to share it.");
        return;
      }
      const msgs = (activeSpace.chat_history || [])
        .filter((m) => m && (m.role === "user" || m.role === "assistant") && String(m.content || "").trim())
        .map((m) => ({ role: m.role, content: String(m.content) }));
      shareConversation(`${activeSpace.name} — Chat`, msgs, activeSpace.id, activeSpace.name);
    });

    // Generators
    genSummaryBtn.addEventListener("click", generateSummary);
    genAudioBtn.addEventListener("click", generateAudio);
    genFlashBtn.addEventListener("click", generateFlashcards);
    genInfoBtn.addEventListener("click", generateInfographic);
    genQuizBtn.addEventListener("click", generateQuiz);
    genExportBtn.addEventListener("click", generateExport);

    // Live Voice Mode bindings
    $("openVoiceBtn").addEventListener("click", openVoiceMode);
    $("closeVoiceBtn").addEventListener("click", closeVoiceMode);
    $("voiceEndFab").addEventListener("click", closeVoiceMode);
    $("voiceOrbBtn").addEventListener("click", handleVoicePrimaryTap);
    $("voiceActionBtn").addEventListener("click", handleVoicePrimaryTap);
    $("voiceMuteBtn").addEventListener("click", toggleVoiceMute);
    $("voiceCcBtn").addEventListener("click", () => {
      voiceShowCC = !voiceShowCC;
      $("voiceCcBtn").classList.toggle("active", voiceShowCC);
      $("voiceSubtitles").classList.toggle("hidden", !voiceShowCC);
    });
    $("voiceLangSelect").addEventListener("change", () => {
      const val = $("voiceLangSelect").value;
      if (val !== "auto") outputLang.value = val;
    });
    $("voiceSpeakerSelect").addEventListener("change", () => {
      if (audioSpeakerSelect) audioSpeakerSelect.value = $("voiceSpeakerSelect").value;
    });
    window.addEventListener("keydown", (e) => {
      if ($("voiceOverlay").classList.contains("hidden")) return;
      if (e.code === "Escape") closeVoiceMode();
      else if (e.code === "Space" && document.activeElement?.tagName !== "SELECT") {
        e.preventDefault();
        handleVoicePrimaryTap();
      }
    });

    // Viewer mode toggle
    viewerPdfTab.addEventListener("click", () => setViewerMode("pdf"));
    viewerTextTab.addEventListener("click", () => setViewerMode("text"));

    // Keyboard navigation for Flashcards deck
    window.addEventListener("keydown", (e) => {
      if (activeTab !== "flashcards" || !flashState.cards.length || flashState.grid) return;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
      if (e.code === "Space") { e.preventDefault(); flashState.flipped = !flashState.flipped; renderFlashcards(); }
      else if (e.code === "ArrowRight") { flashState.idx = (flashState.idx + 1) % flashState.cards.length; flashState.flipped = false; renderFlashcards(); }
      else if (e.code === "ArrowLeft") { flashState.idx = (flashState.idx - 1 + flashState.cards.length) % flashState.cards.length; flashState.flipped = false; renderFlashcards(); }
    });

    // Modals
    $("closeTextModal").addEventListener("click", () => {
      replaceViewerFileUrl(null);
      textModal.classList.add("hidden");
    });
    $("confirmCancelBtn").addEventListener("click", () => {
      pendingConfirmAction = null;
      confirmModal.classList.add("hidden");
    });
    confirmOkBtn.addEventListener("click", async () => {
      const fn = pendingConfirmAction;
      pendingConfirmAction = null;
      confirmModal.classList.add("hidden");
      if (fn) await fn();
    });
    $("authBtn").addEventListener("click", () => authModal.classList.remove("hidden"));
    $("closeAuthModal").addEventListener("click", () => authModal.classList.add("hidden"));

    await checkStatus();

    // Wait for Supabase auth session hydration before resolving deep-link routes on reload!
    if (window.bodhiAuthReady) {
      await Promise.race([
        window.bodhiAuthReady,
        new Promise((r) => setTimeout(r, 3500)),
      ]);
    }

    async function applyRouteFromUrl() {
      const path = (window.location.pathname || "/").replace(/\/+$/, "") || "/";
      const params = new URLSearchParams(window.location.search || "");
      if (path.startsWith("/share/")) {
        const shareId = path.slice("/share/".length).split("/")[0];
        await openSharedView(shareId);
        return;
      }
      if (path === "/tutor") {
        switchMode("tutor", { skipUrl: true });
        return;
      }
      if (path === "/kaushal") {
        window.bodhiCloseKaushalCourse?.({ skipUrl: true });
        switchMode("kaushal", { skipUrl: true });
        return;
      }
      if (path.startsWith("/kaushal/")) {
        const slug = decodeURIComponent(path.slice("/kaushal/".length).split("/")[0]);
        switchMode("kaushal", { skipUrl: true });
        if (slug) await window.bodhiOpenKaushalStack?.(slug, 0, { skipUrl: true });
        return;
      }
      if (path === "/griha") {
        switchMode("griha", { skipUrl: true });
        return;
      }
      if (path === "/parikshan") {
        activeSpace = null;
        switchMode("spaces", { skipUrl: true });
        return;
      }
      if (path.startsWith("/parikshan/")) {
        const spaceId = decodeURIComponent(path.slice("/parikshan/".length).split("/")[0]);
        const tabParam = params.get("tab") || "chat";
        switchMode("spaces", { skipUrl: true, skipHub: true });
        await openSpace(spaceId, { initialTab: tabParam, skipUrl: true });
        return;
      }
      switchMode("home", { skipUrl: true });
    }

    window.addEventListener("popstate", () => {
      applyRouteFromUrl();
    });

    await applyRouteFromUrl();

    if ((window.location.pathname || "/") === "/") {
      fetch("/api/spaces")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && Array.isArray(d.spaces)) writeCache(spacesListCacheKey(), d.spaces);
        })
        .catch(() => {});
    }
  }

  async function checkStatus() {
    try {
      const resp = await fetch("/api/status");
      if (!resp.ok) throw new Error("Server status check failed");
      const s = await resp.json();
      if (apiStatusPill) {
        apiStatusPill.classList.toggle("ok", !!s.sarvam_configured);
      }
      // Populate voice persona dropdowns dynamically from backend config
      if (Array.isArray(s.voices) && s.voices.length) {
        const opts = s.voices
          .map((v) => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.label)}${v.style && v.id !== "auto" ? ` · ${escapeHtml(v.style)}` : ""}</option>`)
          .join("");
        if (audioSpeakerSelect) audioSpeakerSelect.innerHTML = opts;
        const vs = $("voiceSpeakerSelect");
        if (vs) vs.innerHTML = opts.replace("Auto (Match language)", "Voice: Auto");
      }
    } catch (_) {
      toast("Connection issue — please check if the server is running.");
    }
  }

  // ---- Spaces Hub (instant cache render + background sync + shimmer skeletons) ----
  function renderSpaceCards(list) {
    hubSpaceCount.textContent = String(list.length);
    if ($("homeCountParikshan")) $("homeCountParikshan").textContent = String(list.length);
    spacesGrid.innerHTML = "";
    $("parikshanEmptyStrip")?.classList.toggle("hidden", list.length > 0);

    // Always lead with "+ Create new Space"
    const newCard = document.createElement("div");
    newCard.className = "space-card space-card-new";
    newCard.innerHTML = `
      <div class="new-plus">+</div>
      <div style="font-family:var(--font-display);font-weight:600;">Create new Space</div>
      <div class="muted-xs">Upload textbooks, notes, or PDFs</div>
    `;
    newCard.addEventListener("click", openCreateSpaceModal);
    spacesGrid.appendChild(newCard);

    if (!list.length) {
      const templates = [
        { name: "Semester Exam Revision", desc: "Upload syllabus & past papers for notes and timed mock tests", accent: "#B45309" },
        { name: "Chapter Summary & Quiz", desc: "Turn a textbook chapter into flashcards and audio recaps", accent: "#4338CA" },
      ];
      for (const tpl of templates) {
        const tCard = document.createElement("div");
        tCard.className = "space-card space-card-template";
        tCard.innerHTML = `
          <div>
            <span class="tag-pill amber">Template</span>
            <h3 style="margin-top:10px;">${escapeHtml(tpl.name)}</h3>
            <p>${escapeHtml(tpl.desc)}</p>
          </div>
          <div class="space-card-meta"><span>Use template →</span></div>
        `;
        tCard.addEventListener("click", () => {
          openCreateSpaceModal();
          if (newSpaceName) newSpaceName.value = tpl.name;
          if (newSpaceTags) newSpaceTags.value = tpl.name.includes("Exam") ? "Exam, Revision, PYQs" : "Notes, Quiz";
        });
        spacesGrid.appendChild(tCard);
      }
    }

    for (const sp of list) {
      const card = document.createElement("div");
      card.className = "space-card";
      card.style.setProperty("--card-accent", "#FF6B9D");
      const initial = (sp.name || "B").charAt(0).toUpperCase();
      const rawTags = String(sp.description || "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 4);
      const tagsHtml = rawTags.length
        ? `<div class="space-tags-row">${rawTags.map((t) => `<span class="space-tag-pill">${escapeHtml(t)}</span>`).join("")}</div>`
        : `<div class="space-tags-row"><span class="space-tag-pill space-tag-empty">General</span></div>`;
      card.innerHTML = `
        <div>
          <div class="space-card-top">
            <div class="space-icon-dot" style="background:#FF6B9D;color:#12131A">${escapeHtml(initial)}</div>
            <button class="space-del-btn" title="Delete Space" data-del="${sp.id}">×</button>
          </div>
          <h3>${escapeHtml(sp.name)}</h3>
          ${tagsHtml}
        </div>
        <div class="space-card-meta">
          <span>${sp.source_count} source${sp.source_count === 1 ? "" : "s"}</span>
          <span>·</span>
          <span>${sp.message_count} msg</span>
          <span style="margin-left:auto;">${formatRelative(sp.updated_at)}</span>
        </div>
      `;
      card.addEventListener("click", (e) => {
        if (e.target.dataset.del) {
          e.stopPropagation();
          deleteSpace(e.target.dataset.del, sp.name);
          return;
        }
        openSpace(sp.id);
      });
      spacesGrid.appendChild(card);
    }
  }

  function renderSpacesSkeleton() {
    spacesGrid.innerHTML = "";
    const newCard = document.createElement("div");
    newCard.className = "space-card space-card-new";
    newCard.innerHTML = `
      <div class="new-plus">+</div>
      <div style="font-family:var(--font-display);font-weight:600;">Create new Space</div>
      <div class="muted-xs">Add study material, chat, audio & quizzes</div>
    `;
    newCard.addEventListener("click", openCreateSpaceModal);
    spacesGrid.appendChild(newCard);

    for (let i = 0; i < 3; i++) {
      const sk = document.createElement("div");
      sk.className = "space-card space-card-skeleton";
      sk.setAttribute("aria-hidden", "true");
      sk.innerHTML = `
        <div class="sk-dot"></div>
        <div class="sk-line sk-title"></div>
        <div class="sk-line sk-desc"></div>
        <div class="sk-line sk-meta"></div>
      `;
      spacesGrid.appendChild(sk);
    }
  }

  async function showHub(opts = {}) {
    stopAudioPlayer();
    activeSpace = null;
    spaceCrumb.classList.add("hidden");
    spaceStudio.classList.add("hidden");
    spacesHub.classList.remove("hidden");
    document.documentElement.style.setProperty("--space-accent", "#f6b25e");
    if (!opts.skipUrl) {
      try { window.history.pushState({}, "", "/parikshan"); } catch (_) {}
    }

    const seq = ++hubFetchSeq;
    const cached = readCache(spacesListCacheKey());
    if (Array.isArray(cached) && cached.length >= 0) {
      renderSpaceCards(cached);
      setHubSync(true, "Syncing…");
    } else {
      renderSpacesSkeleton();
      setHubSync(true, "Loading Spaces…");
    }

    try {
      const resp = await fetch("/api/spaces");
      if (seq !== hubFetchSeq) return;
      if (!resp.ok) throw new Error("Failed to load spaces");
      const list = (await resp.json()).spaces || [];
      writeCache(spacesListCacheKey(), list);
      renderSpaceCards(list);
      setHubSync(false);
    } catch (_) {
      if (seq !== hubFetchSeq) return;
      if (!Array.isArray(cached)) {
        renderSpaceCards([]);
        toast("Couldn't fetch Spaces — check your connection.");
      }
      setHubSync(false);
    }
  }

  function openCreateSpaceModal() {
    newSpaceName.value = "";
    if (newSpaceTags) newSpaceTags.value = "";
    spaceTagPresets?.querySelectorAll(".tag-preset-btn").forEach((b) => b.classList.remove("active"));
    createSpaceModal.classList.remove("hidden");
    newSpaceName.focus();
  }

  spaceTagPresets?.addEventListener("click", (e) => {
    const btn = e.target.closest(".tag-preset-btn");
    if (!btn || !newSpaceTags) return;
    const tag = btn.dataset.tag;
    const parts = newSpaceTags.value.split(",").map((s) => s.trim()).filter(Boolean);
    const idx = parts.findIndex((p) => p.toLowerCase() === tag.toLowerCase());
    if (idx >= 0) {
      parts.splice(idx, 1);
      btn.classList.remove("active");
    } else {
      parts.push(tag);
      btn.classList.add("active");
    }
    newSpaceTags.value = parts.join(", ");
  });

  async function createSpaceSubmit() {
    const name = newSpaceName.value.trim();
    if (!name) { newSpaceName.focus(); return; }
    const tags = newSpaceTags ? newSpaceTags.value.trim() : "";
    const btn = $("confirmCreateSpaceBtn");
    if (btn) {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = "Creating…";
    }
    try {
      const resp = await fetch("/api/spaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description: tags, accent: "#FF6B9D" }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        toast(data.detail || "Could not create Space. Please try again.");
        return;
      }
      createSpaceModal.classList.add("hidden");
      await openSpace(data.id);
      // Always spotlight where to add sources on mobile right after creating a new empty Space!
      if (maybeShowSrcOnboard) maybeShowSrcOnboard(true);
      toast(`Created "${data.name}"`);
    } catch (err) {
      toast("Network error while creating Space. Please try again.");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Create Space";
      }
    }
  }

  function deleteSpace(id, name) {
    confirmTitle.textContent = `Delete "${name}"?`;
    confirmDesc.textContent = "This permanently removes the Space, its uploaded study documents, chats, and saved audio episodes.";
    pendingConfirmAction = async () => {
      await fetch(`/api/spaces/${id}`, { method: "DELETE" });
      removeCache(spaceDetailCacheKey(id));
      const cached = readCache(spacesListCacheKey());
      if (Array.isArray(cached)) {
        writeCache(spacesListCacheKey(), cached.filter((s) => s.id !== id));
      }
      toast(`Deleted "${name}"`);
      await showHub();
    };
    confirmModal.classList.remove("hidden");
  }

  function startInlineRename() {
    if (!activeSpace) return;
    crumbRenameInput.value = activeSpace.name;
    crumbTitle.classList.add("hidden");
    crumbRenameInput.classList.remove("hidden");
    crumbRenameInput.focus();
    crumbRenameInput.select();
  }

  function cancelInlineRename() {
    crumbRenameInput.classList.add("hidden");
    crumbTitle.classList.remove("hidden");
  }

  async function commitInlineRename() {
    if (crumbRenameInput.classList.contains("hidden") || !activeSpace) return;
    const next = crumbRenameInput.value.trim();
    cancelInlineRename();
    if (!next || next === activeSpace.name) return;
    const resp = await fetch(`/api/spaces/${activeSpace.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: next }),
    });
    if (resp.ok) {
      activeSpace = await resp.json();
      crumbTitle.textContent = activeSpace.name;
      activeSpaceName.textContent = activeSpace.name;
      toast("Space renamed");
    }
  }

  // ---- Inside a Space (instant cache hydrate + background sync) ----
  function hydrateSpace(sp, isSyncing = false) {
    activeSpace = sp;
    const accent = sp.accent || "#f6b25e";
    document.documentElement.style.setProperty("--space-accent", accent);
    crumbDot.style.background = accent;
    crumbTitle.textContent = sp.name;
    activeSpaceName.textContent = sp.name;
    const baseDesc = sp.description || "Multi-source learning studio";
    activeSpaceDesc.textContent = isSyncing ? `${baseDesc} · Syncing…` : baseDesc;
    outputLang.value = sp.default_language || "en-IN";

    spaceCrumb.classList.remove("hidden");
    spacesHub.classList.add("hidden");
    spaceStudio.classList.remove("hidden");
    clearChatBtn.classList.toggle("hidden", activeTab !== "chat");
    shareChatBtn?.classList.toggle("hidden", activeTab !== "chat");

    renderSourcesList();
    renderChatHistory(sp.chat_history || []);
    renderCachedArtifacts(sp.artifacts || {});
    maybeShowSrcOnboard();
    window.bodhiExamMode?.setSpace(sp);
    window.bodhiSyncExports = (exports) => {
      if (activeSpace) {
        activeSpace.artifacts = activeSpace.artifacts || {};
        activeSpace.artifacts.exports = exports || [];
        renderExports();
      }
    };
  }

  async function openSpace(spaceId, opts = {}) {
    const seq = ++openSpaceSeq;
    const requestedTab = opts.initialTab || activeTab || "chat";
    if (!opts.skipUrl) {
      const qs = requestedTab && requestedTab !== "chat" ? `?tab=${encodeURIComponent(requestedTab)}` : "";
      try { window.history.pushState({}, "", `/parikshan/${encodeURIComponent(spaceId)}${qs}`); } catch (_) {}
    }
    const cached = readCache(spaceDetailCacheKey(spaceId));
    if (cached && cached.id === spaceId) {
      hydrateSpace(cached, true);
      window.bodhiRememberActivity?.({
        mode: "spaces",
        id: spaceId,
        title: cached.name || "Study Space",
        meta: "Document analysis & study",
        pct: 0,
        tab: requestedTab,
      });
    } else {
      // Show studio immediately with a crisp loading state so clicks always feel responsive
      spaceCrumb.classList.remove("hidden");
      spacesHub.classList.add("hidden");
      spaceStudio.classList.remove("hidden");
      activeSpaceName.textContent = "Loading Space…";
      activeSpaceDesc.textContent = "Checking access & fetching history…";
      chatMessages.innerHTML = `<div class="space-loading-state"><span class="hub-sync-dot"></span><span>Opening Space…</span></div>`;
    }

    try {
      const resp = await fetch(`/api/spaces/${encodeURIComponent(spaceId)}`);
      if (seq !== openSpaceSeq) return;
      if (!resp.ok) {
        // Strict auth / ownership enforcement on direct URL open or refresh!
        removeCache(spaceDetailCacheKey(spaceId));
        if (resp.status === 401 || resp.status === 403) {
          toast("You are not authorized to access this Space.");
        } else {
          toast("Space not found or access denied.");
        }
        await showHub();
        return;
      }
      const fresh = await resp.json();
      writeCache(spaceDetailCacheKey(spaceId), fresh);
      hydrateSpace(fresh, false);
      if (opts.initialTab && $(`panel-${opts.initialTab}`)) {
        activeTab = opts.initialTab;
        document.querySelectorAll(".tool-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === activeTab));
        document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `panel-${activeTab}`));
        clearChatBtn.classList.toggle("hidden", activeTab !== "chat");
        shareChatBtn?.classList.toggle("hidden", activeTab !== "chat");
      }
      window.bodhiRememberActivity?.({
        mode: "spaces",
        id: spaceId,
        title: fresh.name || "Study Space",
        meta: "Document analysis & study",
        pct: 0,
        tab: activeTab,
      });
    } catch (_) {
      if (seq !== openSpaceSeq) return;
      if (cached) {
        activeSpaceDesc.textContent = cached.description || "Multi-source learning studio";
        window.bodhiRememberActivity?.({
          mode: "spaces",
          id: spaceId,
          title: cached.name || "Study Space",
          meta: "Document analysis & study",
          pct: 0,
          tab: activeTab,
        });
      } else {
        toast("Couldn't open Space — check your connection.");
        await showHub();
      }
    }
  }

  function renderSourcesList() {
    const sources = activeSpace?.sources || [];
    const enabledCount = sources.filter((s) => s.enabled !== false).length;
    sourceCount.textContent = String(sources.length);
    selectedCountLabel.textContent = `${enabledCount} of ${sources.length} selected`;
    window.bodhiExamMode?.refreshSourceBadge(activeSpace);

    if (!sources.length) {
      sourceList.innerHTML = `<div class="empty-rail">Add one or more study documents to this Space to start learning.</div>`;
      return;
    }
    if (typeof dismissSrcOnboard === "function") dismissSrcOnboard();

    sourceList.innerHTML = "";
    for (const s of sources) {
      const checked = s.enabled !== false;
      const isDocAi = s.extraction_engine === "sarvam-doc-ai";
      const card = document.createElement("div");
      card.className = `source-card ${checked ? "" : "unchecked"}`;
      card.innerHTML = `
        <div class="sc-top">
          <input type="checkbox" class="sc-check" ${checked ? "checked" : ""} title="Include in context" />
          <span class="sc-name" title="Click to preview extracted text">${escapeHtml(s.filename)}</span>
          <button class="sc-del" title="Remove source">×</button>
        </div>
        <div class="sc-meta">
          <span>${escapeHtml(s.file_type || "pdf").toUpperCase()} · ${s.page_count} pg</span>
          <span>·</span>
          <span>${Number(s.word_count || 0).toLocaleString()} w</span>
          <span class="eng-badge ${isDocAi ? "docai" : ""}">${isDocAi ? "HD" : "Parsed"}</span>
        </div>
      `;
      card.querySelector(".sc-check").addEventListener("change", async (e) => {
        s.enabled = e.target.checked;
        await fetch(`/api/spaces/${activeSpace.id}/sources/${s.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: s.enabled }),
        });
        renderSourcesList();
      });
      card.querySelector(".sc-name").addEventListener("click", () => openSourceText(s.id));
      card.querySelector(".sc-del").addEventListener("click", async () => {
        await fetch(`/api/spaces/${activeSpace.id}/sources/${s.id}`, { method: "DELETE" });
        activeSpace.sources = activeSpace.sources.filter((x) => x.id !== s.id);
        renderSourcesList();
        toast("Removed source");
      });
      sourceList.appendChild(card);
    }
  }

  function selectedSourceIds() {
    return (activeSpace?.sources || []).filter((s) => s.enabled !== false).map((s) => s.id);
  }

  async function uploadPdf(file) {
    if (!activeSpace) return;
    if (file.size > 10 * 1024 * 1024) { toast("Study documents must be 10 MB or smaller."); return; }
    if (!/\.(pdf|docx|txt)$/i.test(file.name)) {
      toast("Upload a PDF, DOCX, or TXT study document.");
      return;
    }
    dzTitle.textContent = "Reading document…";
    toast(`Processing ${file.name}…`, 3800);

    const form = new FormData();
    form.append("file", file);
    form.append("language", docLangSelect.value);
    try {
      const resp = await fetch(`/api/spaces/${activeSpace.id}/sources/upload`, { method: "POST", body: form });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Upload failed");
      const entry = await resp.json();
      activeSpace.sources.unshift(entry);
      renderSourcesList();
      toast(`Added ${entry.filename}`);
    } catch (err) {
      toast(err.message, 4000);
    } finally {
      dzTitle.textContent = "Add study material";
    }
  }

  function setViewerMode(mode) {
    const isPdf = mode === "pdf";
    viewerPdfTab.classList.toggle("active", isPdf);
    viewerTextTab.classList.toggle("active", !isPdf);
    viewerPdfFrame.classList.toggle("hidden", !isPdf);
    textModalBody.classList.toggle("hidden", isPdf);
  }

  function replaceViewerFileUrl(url) {
    if (viewerObjectUrl) URL.revokeObjectURL(viewerObjectUrl);
    viewerObjectUrl = url;
    viewerPdfFrame.src = url || "about:blank";
  }

  async function openSourceText(sourceId) {
    try {
      const resp = await fetch(`/api/spaces/${activeSpace.id}/sources/${sourceId}/text`);
      if (!resp.ok) throw new Error("Could not open this study document.");
      const data = await resp.json();
      textModalTitle.textContent = data.filename;
      textModalBody.textContent = data.text;
      if (data.has_pdf && data.pdf_url) {
        replaceViewerFileUrl(await window.bodhiFetchFile(data.pdf_url));
        viewerOpenNewTab.href = viewerObjectUrl;
        viewerOpenNewTab.classList.remove("hidden");
        viewerPdfTab.classList.remove("hidden");
        setViewerMode("pdf");
      } else {
        replaceViewerFileUrl(null);
        viewerOpenNewTab.classList.add("hidden");
        viewerPdfTab.classList.add("hidden");
        setViewerMode("text");
      }
      textModal.classList.remove("hidden");
    } catch (err) {
      toast(err.message || "Could not open this study document.");
    }
  }

  // ---- Artifacts Cache ----
  function renderCachedArtifacts(artifacts) {
    const sums = Object.values(artifacts.summaries || {});
    if (sums.length) renderSummaryCard(sums[sums.length - 1]);
    else summaryBody.innerHTML = `<div class="panel-placeholder">Select length & language, then click <strong>Generate Summary</strong>.</div>`;

    const audios = artifacts.audios || [];
    if (audios.length) {
      if (!currentEpisodeId || !audios.some((a) => a.id === currentEpisodeId)) {
        currentEpisodeId = audios[0].id;
      }
      renderAudioStudio();
    } else {
      currentEpisodeId = null;
      audioHeroSlot.innerHTML = `<div class="panel-placeholder">Create a <strong>Brief</strong>, <strong>Deep Dive</strong>, or two-host <strong>Conversation</strong> episode from this Space’s sources.<br/><span class="muted-xs">All generated episodes stay saved in this Space.</span></div>`;
      audioLibrarySlot.innerHTML = "";
    }

    const infos = Object.values(artifacts.infographics || {});
    if (infos.length) renderInfographic(infos[infos.length - 1].data);
    else infoBody.innerHTML = `<div class="panel-placeholder">Click <strong>Generate Infographic</strong> to visualize insights across your selected sources.</div>`;

    const fcSets = Object.values(artifacts.flashcards || {});
    if (fcSets.length) {
      flashState = { cards: fcSets[fcSets.length - 1].cards || [], idx: 0, flipped: false, grid: false };
      renderFlashcards();
    } else {
      flashState = { cards: [], idx: 0, flipped: false, grid: false };
      flashBody.innerHTML = `<div class="panel-placeholder">Generate interactive flip flashcards to master key concepts & formulas.</div>`;
    }

    const quizzes = Object.values(artifacts.quizzes || {});
    if (quizzes.length) renderQuiz(quizzes[quizzes.length - 1].questions);
    else quizBody.innerHTML = `<div class="panel-placeholder">Test your understanding across all selected sources in this Space.</div>`;

    renderExports();
  }

  // ---- Chat (Zero-Lag GPU Stagger + MathJax 3) ----
  function renderChatHistory(history) {
    if (!history.length) {
      chatMessages.innerHTML = `
        <div class="chat-empty">
          <p>Ask Bodhi anything across the selected study material in this Space.</p>
          <div class="prompt-chips">
            <button class="p-chip" data-q="What are the 3 most important ideas across these sources?">Key ideas</button>
            <button class="p-chip" data-q="Explain this simply as if I am a beginner, with clear formulas if relevant.">Explain simply</button>
            <button class="p-chip" data-q="Quiz me with 5 questions to test my understanding.">Quiz me</button>
            <button class="p-chip" data-q="Create a concise cheat sheet of key definitions, equations, and facts.">Cheat sheet</button>
          </div>
        </div>`;
      chatMessages.querySelectorAll(".p-chip").forEach((c) => {
        c.addEventListener("click", () => { chatInput.value = c.dataset.q; sendChat(); });
      });
      return;
    }

    chatMessages.innerHTML = "";
    const frag = document.createDocumentFragment();
    history.forEach((m) => frag.appendChild(createMessageNode(m.role, m.content, m.sources || [], false, m.attachment || null, m.quiz || null)));
    chatMessages.appendChild(frag);
    typesetMath(chatMessages).then(() => {
      chatMessages.scrollTop = chatMessages.scrollHeight;
    });
  }

  function buildInlineQuizWidget(quizRec) {
    const questions = quizRec?.questions || [];
    const wrap = document.createElement("div");
    wrap.className = "chat-quiz-wrap";
    if (!questions.length) return wrap;

    let score = 0;
    let answered = 0;
    const total = questions.length;

    const head = document.createElement("div");
    head.className = "chat-quiz-head";
    const scorePill = document.createElement("span");
    scorePill.className = "quiz-score";
    scorePill.textContent = `Score: 0 / ${total}`;
    const retryBtn = document.createElement("button");
    retryBtn.className = "msg-action-btn";
    retryBtn.textContent = "Retry";
    head.appendChild(scorePill);
    head.appendChild(retryBtn);
    wrap.appendChild(head);

    const cardsHost = document.createElement("div");
    cardsHost.style.display = "flex";
    cardsHost.style.flexDirection = "column";
    cardsHost.style.gap = "10px";
    wrap.appendChild(cardsHost);

    const renderQuestions = () => {
      score = 0;
      answered = 0;
      scorePill.textContent = `Score: 0 / ${total}`;
      cardsHost.innerHTML = "";
      questions.forEach((q, qi) => {
        const card = document.createElement("div");
        card.className = "chat-quiz-card";
        card.innerHTML = `<div class="q-title md-content">${qi + 1}. ${renderRichMarkdown(q.question)}</div>`;
        const opts = document.createElement("div");
        opts.className = "q-opts";
        const exp = document.createElement("div");
        exp.className = "q-exp md-content hidden";
        exp.innerHTML = renderRichMarkdown(q.explanation || "");

        (q.options || []).forEach((optText, oi) => {
          const btn = document.createElement("button");
          btn.className = "q-opt";
          btn.innerHTML = renderRichMarkdown(optText);
          btn.addEventListener("click", () => {
            opts.querySelectorAll(".q-opt").forEach((b, idx) => {
              b.disabled = true;
              if (idx === q.answer_index) b.classList.add("correct");
            });
            if (oi === q.answer_index) score++;
            else btn.classList.add("wrong");
            answered++;
            scorePill.textContent =
              answered === total
                ? `Final Score: ${score} / ${total}`
                : `Score: ${score} / ${total} (${answered}/${total})`;
            if (q.explanation) exp.classList.remove("hidden");
          });
          opts.appendChild(btn);
        });
        card.appendChild(opts);
        card.appendChild(exp);
        cardsHost.appendChild(card);
      });
      typesetMath(cardsHost);
    };

    retryBtn.addEventListener("click", renderQuestions);
    renderQuestions();
    return wrap;
  }

  async function openExportPreview(item) {
    try {
      replaceViewerFileUrl(await window.bodhiFetchFile(item.preview_url));
      textModalTitle.textContent = item.title || "Preview";
      viewerOpenNewTab.classList.add("hidden");
      viewerPdfTab.classList.add("hidden");
      viewerTextTab.classList.add("hidden");
      viewerPdfFrame.classList.remove("hidden");
      textModalBody.classList.add("hidden");
      textModal.classList.remove("hidden");
    } catch (err) {
      toast(err.message || "Could not open this preview.");
    }
  }
  window.bodhiOpenExportPreview = openExportPreview;

  async function shareConversation(title, messages, spaceId = "", spaceName = "") {
    if (!messages || !messages.length) return;
    toast("Creating share link…");
    try {
      const resp = await fetch("/api/chat/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: String(title || "Bodhi Shared Chat").slice(0, 140),
          space_id: String(spaceId || ""),
          space_name: String(spaceName || ""),
          messages: messages.slice(-60),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Could not create share link.");
      const fullUrl = `${window.location.origin}${data.share_url}`;
      if ($("shareUrlInput")) $("shareUrlInput").value = fullUrl;
      if ($("openSharePreviewLink")) $("openSharePreviewLink").href = data.share_url;
      try { await navigator.clipboard.writeText(fullUrl); toast("Share link copied!"); } catch (_) {}
      $("shareLinkModal")?.classList.remove("hidden");
    } catch (err) {
      toast(err.message || "Share failed.");
    }
  }

  async function openSharedView(shareId) {
    document.querySelectorAll(".mode-tab").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".mode-view").forEach((v) => v.classList.remove("active"));
    $("view-share")?.classList.add("active");
    spaceCrumb.classList.add("hidden");
    const thread = $("shareThread");
    if (thread) thread.innerHTML = `<div class="space-loading-state"><span class="hub-sync-dot"></span><span>Loading shared conversation…</span></div>`;
    try {
      const resp = await fetch(`/api/chat/share/${encodeURIComponent(shareId)}`);
      if (!resp.ok) throw new Error("This shared link was not found or has expired.");
      const data = await resp.json();
      if ($("sharePageTitle")) $("sharePageTitle").textContent = data.title || "Shared Conversation";
      if ($("shareSpaceBadge")) $("shareSpaceBadge").textContent = data.space_name ? `Shared from ${data.space_name}` : "Shared via Bodhi";
      if ($("sharePageMeta")) {
        const dt = data.created_at ? new Date(data.created_at * 1000).toLocaleString() : "";
        $("sharePageMeta").textContent = dt ? `Snapshot created ${dt} · Read-only` : "Read-only snapshot";
      }
      if (thread) {
        thread.innerHTML = "";
        for (const m of data.messages || []) {
          const card = document.createElement("div");
          card.className = `share-msg ${m.role === "user" ? "user" : "ai"}`;
          if (m.role === "user") {
            card.textContent = m.content;
          } else {
            card.innerHTML = `<div class="md-content">${renderRichMarkdown(m.content)}</div>`;
          }
          thread.appendChild(card);
        }
        await typesetMath(thread);
      }
      $("shareCopyAllBtn")?.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(window.location.href); toast("Link copied!"); } catch (_) {}
      }, { once: true });
    } catch (err) {
      if (thread) thread.innerHTML = `<div class="safety-stop-card"><div class="safety-stop-head">Link Unavailable</div><p>${escapeHtml(err.message)}</p></div>`;
    }
  }

  function createMessageNode(role, text, sources = [], animate = false, attachment = null, quiz = null) {
    const row = document.createElement("div");
    row.className = `msg-row ${role}`;

    if (role === "user") {
      const b = document.createElement("div");
      b.className = "bubble user";
      b.textContent = text;
      row.appendChild(b);
      return row;
    }

    const avatar = document.createElement("img");
    avatar.src = "/brand/bodhi-logo-short.svg";
    avatar.alt = "Bodhi";
    avatar.className = "msg-avatar";

    const bubble = document.createElement("div");
    bubble.className = "bubble assistant";

    const body = document.createElement("div");
    body.className = "md-content";
    body.innerHTML = renderRichMarkdown(text);
    bubble.appendChild(body);

    if (attachment && attachment.stored_name) {
      const card = document.createElement("div");
      card.className = "chat-file-card";
      const canPrev = attachment.format === "html" || attachment.format === "pdf";
      card.innerHTML = `
        <span class="exp-badge ${escapeHtml(attachment.format)}">${escapeHtml(attachment.format)}</span>
        <div class="exp-info">
          <div class="exp-title">${escapeHtml(attachment.title)}</div>
          <div class="exp-meta">${fmtBytes(attachment.size_bytes)} · Saved in Files</div>
        </div>
        <div class="exp-actions">
          ${canPrev ? `<button class="btn-amber" style="padding:6px 12px;font-size:12px;" data-prev="1">Preview</button>` : ""}
          <button class="ghost-btn" type="button" data-file-download="1">Download</button>
        </div>`;
      card.querySelector("[data-prev]")?.addEventListener("click", () => openExportPreview(attachment));
      card.querySelector("[data-file-download]")?.addEventListener("click", () => {
        window.bodhiDownloadFile(attachment.download_url, attachment.stored_name)
          .catch((err) => toast(err.message || "Download failed."));
      });
      bubble.appendChild(card);
    }

    if (quiz && Array.isArray(quiz.questions) && quiz.questions.length) {
      bubble.appendChild(buildInlineQuizWidget(quiz));
    }

    const footer = document.createElement("div");
    footer.className = "msg-footer";
    const cites = document.createElement("div");
    cites.className = "cite-row";
    (sources || []).slice(0, 3).forEach((name) => {
      const pill = document.createElement("span");
      pill.className = "cite-pill";
      pill.textContent = name;
      cites.appendChild(pill);
    });
    const actionGroup = document.createElement("div");
    actionGroup.style.display = "flex";
    actionGroup.style.gap = "4px";

    const translateBtn = document.createElement("button");
    translateBtn.className = "msg-action-btn";
    translateBtn.textContent = "Translate";
    let showingOriginal = true;
    let translatedCache = {};
    translateBtn.onclick = async () => {
      const targetLang = outputLang.value;
      if (!showingOriginal) {
        body.innerHTML = renderRichMarkdown(text);
        typesetMath(body);
        translateBtn.textContent = "Translate";
        showingOriginal = true;
        return;
      }
      if (translatedCache[targetLang]) {
        body.innerHTML = renderRichMarkdown(translatedCache[targetLang]);
        typesetMath(body);
        translateBtn.textContent = "Original";
        showingOriginal = false;
        return;
      }
      translateBtn.disabled = true;
      translateBtn.textContent = "Translating…";
      try {
        const resp = await fetch(`/api/spaces/${activeSpace.id}/translate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, target_language: targetLang, source_language: "auto", style: "colloquial" }),
        });
        if (!resp.ok) throw new Error("Translation failed");
        const data = await resp.json();
        translatedCache[targetLang] = data.translated_text;
        body.innerHTML = renderRichMarkdown(data.translated_text);
        typesetMath(body);
        translateBtn.textContent = "Original";
        showingOriginal = false;
      } catch (_) {
        translateBtn.textContent = "Translate";
        toast("Could not translate right now.");
      } finally {
        translateBtn.disabled = false;
      }
    };

    const copyBtn = document.createElement("button");
    copyBtn.className = "msg-action-btn";
    copyBtn.textContent = "Copy";
    copyBtn.onclick = () => {
      const activeText = (!showingOriginal && translatedCache[outputLang.value]) ? translatedCache[outputLang.value] : text;
      navigator.clipboard.writeText(activeText);
      toast("Answer copied");
    };

    const shareBtn = document.createElement("button");
    shareBtn.className = "msg-action-btn";
    shareBtn.textContent = "Share";
    shareBtn.title = "Create shareable link for this response";
    shareBtn.onclick = () => {
      const activeText = (!showingOriginal && translatedCache[outputLang.value]) ? translatedCache[outputLang.value] : text;
      const prevRow = row.previousElementSibling;
      const prevUserText = prevRow?.classList.contains("user") ? (prevRow.textContent || "").trim() : "";
      const payloadMsgs = prevUserText
        ? [{ role: "user", content: prevUserText }, { role: "assistant", content: activeText }]
        : [{ role: "assistant", content: activeText }];
      shareConversation(
        prevUserText ? prevUserText.slice(0, 72) : (activeSpace?.name || "Bodhi Response"),
        payloadMsgs,
        activeSpace?.id || "",
        activeSpace?.name || ""
      );
    };

    actionGroup.appendChild(translateBtn);
    actionGroup.appendChild(copyBtn);
    actionGroup.appendChild(shareBtn);
    footer.appendChild(cites);
    footer.appendChild(actionGroup);
    bubble.appendChild(footer);

    row.appendChild(avatar);
    row.appendChild(bubble);

    if (animate) applyBlockReveal(body);
    return row;
  }

  async function sendChat() {
    if (!activeSpace) return;
    const ids = selectedSourceIds();
    if (!ids.length) { toast("Upload and select study material first."); return; }
    const q = chatInput.value.trim();
    if (!q) return;
    chatInput.value = "";

    const empty = chatMessages.querySelector(".chat-empty");
    if (empty) empty.remove();

    chatMessages.appendChild(createMessageNode("user", q));

    // Lightweight animated thinking row
    const thinkRow = document.createElement("div");
    thinkRow.className = "msg-row assistant";
    thinkRow.innerHTML = `
      <img src="/brand/bodhi-logo-short.svg" class="msg-avatar thinking" alt="Bodhi" />
      <div class="bubble assistant">
        <div class="thinking-row">
          <div class="thinking-dots"><span></span><span></span><span></span></div>
          <span>Thinking across ${ids.length} source${ids.length === 1 ? "" : "s"}…</span>
        </div>
      </div>`;
    chatMessages.appendChild(thinkRow);
    chatMessages.scrollTop = chatMessages.scrollHeight;
    chatSendBtn.disabled = true;

    try {
      const resp = await fetch(`/api/spaces/${activeSpace.id}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q, language: outputLang.value, source_ids: ids }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Chat error");
      const data = await resp.json();

      // If a real file was generated inside Chat, sync it into the Space's Files tab too!
      if (data.attachment) {
        activeSpace.artifacts = activeSpace.artifacts || {};
        activeSpace.artifacts.exports = activeSpace.artifacts.exports || [];
        activeSpace.artifacts.exports.unshift(data.attachment);
        renderExports();
        toast(`Created ${data.attachment.format.toUpperCase()} file`);
      }

      if (data.quiz && Array.isArray(data.quiz.questions)) {
        activeSpace.artifacts = activeSpace.artifacts || {};
        activeSpace.artifacts.quizzes = activeSpace.artifacts.quizzes || {};
        activeSpace.artifacts.quizzes[data.quiz.language || outputLang.value] = data.quiz;
        renderQuiz(data.quiz.questions);
      }

      const msgNode = createMessageNode("assistant", data.answer, data.sources || [], true, data.attachment || null, data.quiz || null);
      thinkRow.replaceWith(msgNode);
      await typesetMath(msgNode);
      chatMessages.scrollTop = chatMessages.scrollHeight;
    } catch (err) {
      thinkRow.querySelector(".bubble").innerHTML = `<span style="color:#fb7185;">Error: ${escapeHtml(err.message)}</span>`;
    } finally {
      chatSendBtn.disabled = false;
    }
  }

  async function clearSpaceChat() {
    if (!activeSpace) return;
    await fetch(`/api/spaces/${activeSpace.id}/chat`, { method: "DELETE" });
    activeSpace.chat_history = [];
    renderChatHistory([]);
    toast("Chat cleared");
  }

  // ---- Summary ----
  function renderSummaryCard(rec) {
    summaryBody.innerHTML = `
      <div class="summary-card">
        <div class="summary-meta">
          <span class="tag-pill amber">${escapeHtml(rec.length)}</span>
          <span class="tag-pill">${escapeHtml(LANG_LABELS[rec.language] || rec.language)}</span>
          ${rec.translated ? `<span class="tag-pill teal">Translated</span>` : ""}
          <button class="ghost-btn" id="translateSumBtn" style="margin-left:auto;">Translate</button>
          <button class="ghost-btn" id="copySumBtn">Copy</button>
        </div>
        <div class="md-content" id="summaryRich"></div>
      </div>`;
    const rich = $("summaryRich");
    rich.innerHTML = renderRichMarkdown(rec.summary);
    applyBlockReveal(rich);
    typesetMath(rich);
    let currentSumText = rec.summary;
    let sumShowingOrig = true;
    $("translateSumBtn")?.addEventListener("click", async () => {
      const btn = $("translateSumBtn");
      if (!sumShowingOrig) {
        currentSumText = rec.summary;
        rich.innerHTML = renderRichMarkdown(rec.summary);
        typesetMath(rich);
        btn.textContent = "Translate";
        sumShowingOrig = true;
        return;
      }
      btn.disabled = true;
      btn.textContent = "Translating…";
      try {
        const resp = await fetch(`/api/spaces/${activeSpace.id}/translate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: rec.summary, target_language: outputLang.value, source_language: "auto", style: "colloquial" }),
        });
        if (!resp.ok) throw new Error("Translation failed");
        const data = await resp.json();
        currentSumText = data.translated_text;
        rich.innerHTML = renderRichMarkdown(currentSumText);
        typesetMath(rich);
        btn.textContent = "Original";
        sumShowingOrig = false;
      } catch (_) {
        btn.textContent = "Translate";
        toast("Could not translate summary.");
      } finally {
        btn.disabled = false;
      }
    });
    $("copySumBtn")?.addEventListener("click", () => {
      navigator.clipboard.writeText(currentSumText);
      toast("Summary copied");
    });
  }

  async function generateSummary() {
    if (!activeSpace) return;
    const ids = selectedSourceIds();
    if (!ids.length) { toast("Select at least one study source first."); return; }
    genSummaryBtn.disabled = true;
    summaryBody.innerHTML = `<div class="panel-placeholder">Writing your summary…</div>`;
    try {
      const resp = await fetch(`/api/spaces/${activeSpace.id}/summary`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          length: summaryLength,
          language: outputLang.value,
          focus_prompt: summaryFocusInput.value.trim(),
          source_ids: ids,
        }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Summary failed");
      renderSummaryCard(await resp.json());
    } catch (err) {
      summaryBody.innerHTML = `<div class="panel-placeholder">Error: ${escapeHtml(err.message)}</div>`;
    } finally {
      genSummaryBtn.disabled = false;
    }
  }

  // ---- NotebookLM-Style Audio Studio + Live Visualizer ----
  function stopAudioPlayer() {
    audioLoadSequence += 1;
    if (vizRaf) { cancelAnimationFrame(vizRaf); vizRaf = null; }
    if (audioEl) {
      audioEl.pause();
      audioEl.src = "";
      audioEl = null;
    }
    if (audioObjectUrl) {
      URL.revokeObjectURL(audioObjectUrl);
      audioObjectUrl = null;
    }
    audioSourceNode = null;
  }

  function connectAudioVisualizer(el, canvas) {
    if (!canvas) return;
    const ctx2d = canvas.getContext("2d");

    // Ensure canvas crisp DPR sizing
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (rect.width > 0 && rect.height > 0) {
      canvas.width = Math.floor(rect.width * dpr);
      canvas.height = Math.floor(rect.height * dpr);
    }

    const setupAnalyser = () => {
      try {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === "suspended") audioCtx.resume();
        if (!audioSourceNode) {
          audioSourceNode = audioCtx.createMediaElementSource(el);
          audioAnalyser = audioCtx.createAnalyser();
          audioAnalyser.fftSize = 128;
          audioAnalyser.smoothingTimeConstant = 0.82;
          audioSourceNode.connect(audioAnalyser);
          audioAnalyser.connect(audioCtx.destination);
        }
      } catch (_) {}
    };

    el.addEventListener("play", setupAnalyser, { once: false });

    const bars = 52;
    const freqData = new Uint8Array(64);
    if (vizRaf) cancelAnimationFrame(vizRaf);

    function draw(now) {
      const w = canvas.width;
      const h = canvas.height;
      ctx2d.clearRect(0, 0, w, h);

      const playing = el && !el.paused && !el.ended;
      if (playing && audioAnalyser) {
        audioAnalyser.getByteFrequencyData(freqData);
      }

      const gap = w / bars;
      const barW = Math.max(3, gap * 0.56);
      const midY = h / 2;

      for (let i = 0; i < bars; i++) {
        let amp;
        if (playing && audioAnalyser) {
          // Mirror center-weighted spectrum for gorgeous podcast look
          const idx = Math.floor(Math.abs(i - bars / 2) / (bars / 2) * 32);
          amp = 0.14 + (freqData[idx] / 255) * 0.82;
        } else {
          // Calm ambient breathing wave while paused
          amp = 0.13 + 0.08 * Math.sin(now * 0.0022 + i * 0.34);
        }
        const barH = Math.max(6 * dpr, amp * h * 0.78);
        const x = i * gap + (gap - barW) / 2;
        const y = midY - barH / 2;

        const grad = ctx2d.createLinearGradient(0, y, 0, y + barH);
        const isAmber = i % 3 !== 0;
        if (playing) {
          grad.addColorStop(0, isAmber ? "#f8c77a" : "#7dd3fc");
          grad.addColorStop(1, isAmber ? "#d97745" : "#38bdf8");
        } else {
          grad.addColorStop(0, "rgba(246,178,94,0.45)");
          grad.addColorStop(1, "rgba(217,119,69,0.28)");
        }
        ctx2d.fillStyle = grad;
        ctx2d.beginPath();
        ctx2d.roundRect(x, y, barW, barH, barW / 2);
        ctx2d.fill();
      }
      vizRaf = requestAnimationFrame(draw);
    }
    vizRaf = requestAnimationFrame(draw);
  }

  async function renderAudioStudio() {
    const audios = (activeSpace?.artifacts?.audios) || [];
    if (!audios.length) {
      stopAudioPlayer();
      audioHeroSlot.innerHTML = `<div class="panel-placeholder">Create a <strong>Brief</strong>, <strong>Deep Dive</strong>, or two-host <strong>Conversation</strong> episode from this Space’s sources.<br/><span class="muted-xs">All generated episodes stay saved in this Space.</span></div>`;
      audioLibrarySlot.innerHTML = "";
      return;
    }

    const ep = audios.find((a) => a.id === currentEpisodeId) || audios[0];
    currentEpisodeId = ep.id;

    const hostsHtml = (ep.hosts || ["Bodhi"]).map((h, i) => {
      const cls = ep.format === "conversation" ? (i === 0 ? "a" : "b") : "";
      return `<span class="host-pill ${cls}">${escapeHtml(h)}</span>`;
    }).join("");

    const turns = Array.isArray(ep.turns) && ep.turns.length
      ? ep.turns
      : [{ role: "narration", name: "Bodhi", text: ep.script || "" }];

    const transcriptHtml = turns.map((t) => `
      <div class="turn-row">
        <span class="turn-speaker ${escapeHtml(t.role || "")}">${escapeHtml(t.name || "Bodhi")}</span>
        <div>${escapeHtml(t.text || "")}</div>
      </div>`).join("");

    audioHeroSlot.innerHTML = `
      <div class="audio-hero">
        <div class="ah-top">
          <div>
            <div class="ah-badges">
              <span class="tag-pill amber">${escapeHtml(FORMAT_LABELS[ep.format] || ep.format)}</span>
              <span class="tag-pill">${escapeHtml(ep.length)}</span>
              <span class="tag-pill">${escapeHtml(LANG_LABELS[ep.language] || ep.language)}</span>
              ${ep.duration ? `<span class="tag-pill teal">${fmtTime(ep.duration)}</span>` : ""}
            </div>
            <div class="ah-title">${escapeHtml(ep.title || "Audio Overview")}</div>
            <div class="ah-sub">${escapeHtml(ep.subtitle || "")}</div>
          </div>
          <div class="ah-hosts">${hostsHtml}</div>
        </div>

        <div class="viz-wrap">
          <canvas id="audioVizCanvas"></canvas>
        </div>

        <div class="scrub-row">
          <span class="time-lbl" id="audioCurTime">0:00</span>
          <div class="scrub-bar" id="audioScrub">
            <div class="scrub-fill" id="audioScrubFill"></div>
            <div class="scrub-thumb" id="audioScrubThumb"></div>
          </div>
          <span class="time-lbl" id="audioDurTime">${ep.duration ? fmtTime(ep.duration) : "0:00"}</span>
        </div>

        <div class="transport-row">
          <div class="transport-left">
            <button class="skip-btn" id="skipBackBtn">−10s</button>
            <button class="play-fab" id="playFabBtn" aria-label="Play / Pause">
              <svg id="playFabIcon" width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="7,5 20,12 7,19"/>
              </svg>
            </button>
            <button class="skip-btn" id="skipFwdBtn">+10s</button>
          </div>
          <div class="transport-right">
            <button class="speed-btn" id="speedBtn">${playbackSpeed}×</button>
            <button class="skip-btn" id="toggleTranscriptBtn">${showTranscript ? "Hide transcript" : "Transcript"}</button>
            <button class="skip-btn" type="button" id="audioDownloadBtn">Download</button>
          </div>
        </div>

        <div class="transcript-drawer ${showTranscript ? "" : "hidden"}" id="transcriptDrawer">
          ${transcriptHtml}
        </div>
      </div>`;

    stopAudioPlayer();
    const loadSequence = audioLoadSequence;
    try {
      const objectUrl = await window.bodhiFetchFile(ep.url);
      if (loadSequence !== audioLoadSequence) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      audioObjectUrl = objectUrl;
    } catch (err) {
      toast(err.message || "Could not load this audio episode.");
      return;
    }
    audioEl = new Audio(audioObjectUrl);
    audioEl.crossOrigin = "anonymous";
    audioEl.playbackRate = playbackSpeed;
    $("audioDownloadBtn")?.addEventListener("click", () => {
      window.bodhiDownloadFile(ep.url, ep.filename || `${ep.title || "bodhi-audio"}.wav`)
        .catch((err) => toast(err.message || "Download failed."));
    });

    const canvas = $("audioVizCanvas");
    connectAudioVisualizer(audioEl, canvas);

    const playIcon = $("playFabIcon");
    const curLbl = $("audioCurTime");
    const durLbl = $("audioDurTime");
    const fill = $("audioScrubFill");
    const thumb = $("audioScrubThumb");

    const setPlayIcon = (playing) => {
      playIcon.innerHTML = playing
        ? '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>'
        : '<polygon points="7,5 20,12 7,19"/>';
    };

    audioEl.addEventListener("loadedmetadata", () => {
      if (isFinite(audioEl.duration)) durLbl.textContent = fmtTime(audioEl.duration);
    });
    audioEl.addEventListener("timeupdate", () => {
      if (!audioEl || !isFinite(audioEl.duration) || audioEl.duration <= 0) return;
      const pct = (audioEl.currentTime / audioEl.duration) * 100;
      fill.style.width = `${pct}%`;
      thumb.style.left = `${pct}%`;
      curLbl.textContent = fmtTime(audioEl.currentTime);
    });
    audioEl.addEventListener("play", () => setPlayIcon(true));
    audioEl.addEventListener("pause", () => setPlayIcon(false));
    audioEl.addEventListener("ended", () => setPlayIcon(false));

    $("playFabBtn").addEventListener("click", () => {
      if (!audioEl) return;
      if (audioEl.paused) audioEl.play().catch(() => {});
      else audioEl.pause();
    });
    $("skipBackBtn").addEventListener("click", () => {
      if (audioEl) audioEl.currentTime = Math.max(0, audioEl.currentTime - 10);
    });
    $("skipFwdBtn").addEventListener("click", () => {
      if (audioEl && isFinite(audioEl.duration)) {
        audioEl.currentTime = Math.min(audioEl.duration, audioEl.currentTime + 10);
      }
    });
    $("audioScrub").addEventListener("click", (e) => {
      if (!audioEl || !isFinite(audioEl.duration)) return;
      const r = e.currentTarget.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      audioEl.currentTime = pct * audioEl.duration;
    });
    const speeds = [1.0, 1.25, 1.5, 2.0];
    $("speedBtn").addEventListener("click", () => {
      const idx = (speeds.indexOf(playbackSpeed) + 1) % speeds.length;
      playbackSpeed = speeds[idx];
      if (audioEl) audioEl.playbackRate = playbackSpeed;
      $("speedBtn").textContent = `${playbackSpeed}×`;
    });
    $("toggleTranscriptBtn").addEventListener("click", () => {
      showTranscript = !showTranscript;
      $("transcriptDrawer").classList.toggle("hidden", !showTranscript);
      $("toggleTranscriptBtn").textContent = showTranscript ? "Hide transcript" : "Transcript";
    });

    // Saved Episodes Library
    audioLibrarySlot.innerHTML = `
      <div class="ep-lib-head">
        <span>Saved in this Space</span>
        <span class="count-pill">${audios.length}</span>
      </div>
      <div class="ep-list" id="epList"></div>`;
    const epList = $("epList");
    for (const item of audios) {
      const row = document.createElement("div");
      row.className = `ep-row ${item.id === currentEpisodeId ? "active" : ""}`;
      row.innerHTML = `
        <div class="ep-play-mini">${item.id === currentEpisodeId ? "❚❚" : "▶"}</div>
        <div class="ep-info">
          <div class="ep-info-title">${escapeHtml(item.title || "Audio Overview")}</div>
          <div class="ep-info-meta">
            <span>${escapeHtml(FORMAT_LABELS[item.format] || item.format)}</span>
            <span>·</span>
            <span>${escapeHtml(LANG_LABELS[item.language] || item.language)}</span>
            ${item.duration ? `<span>·</span><span>${fmtTime(item.duration)}</span>` : ""}
          </div>
        </div>
        <button class="ep-del" title="Delete episode">×</button>`;
      row.addEventListener("click", (e) => {
        if (e.target.classList.contains("ep-del")) {
          e.stopPropagation();
          deleteEpisode(item.id);
          return;
        }
        currentEpisodeId = item.id;
        renderAudioStudio();
        audioEl?.play().catch(() => {});
      });
      epList.appendChild(row);
    }
  }

  async function deleteEpisode(recordId) {
    if (!activeSpace) return;
    await fetch(`/api/spaces/${activeSpace.id}/audio/${recordId}`, { method: "DELETE" });
    activeSpace.artifacts.audios = (activeSpace.artifacts.audios || []).filter((a) => a.id !== recordId);
    if (currentEpisodeId === recordId) {
      currentEpisodeId = activeSpace.artifacts.audios[0]?.id || null;
    }
    renderAudioStudio();
    toast("Episode deleted");
  }

  async function generateAudio() {
    if (!activeSpace) return;
    const ids = selectedSourceIds();
    if (!ids.length) { toast("Select at least one study source first."); return; }
    genAudioBtn.disabled = true;
    genAudioBtn.textContent = "Generating…";

    const genBanner = document.createElement("div");
    genBanner.className = "generating-card";
    genBanner.innerHTML = `<div class="thinking-dots"><span></span><span></span><span></span></div><span>Writing script & recording your ${escapeHtml(FORMAT_LABELS[audioFormat] || "audio")} episode (${escapeHtml(LANG_LABELS[outputLang.value] || outputLang.value)})…</span>`;
    audioHeroSlot.prepend(genBanner);

    try {
      const resp = await fetch(`/api/spaces/${activeSpace.id}/audio`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format: audioFormat,
          length: audioLength,
          language: outputLang.value,
          focus_prompt: audioFocusInput.value.trim(),
          speaker: audioSpeakerSelect ? audioSpeakerSelect.value : "auto",
          source_ids: ids,
        }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Could not create audio.");
      const rec = await resp.json();
      activeSpace.artifacts = activeSpace.artifacts || {};
      activeSpace.artifacts.audios = activeSpace.artifacts.audios || [];
      activeSpace.artifacts.audios.unshift(rec);
      currentEpisodeId = rec.id;
      renderAudioStudio();
      toast("Episode ready & saved to Space");
    } catch (err) {
      genBanner.innerHTML = `<span style="color:#fb7185;">${escapeHtml(err.message)}</span>`;
    } finally {
      genAudioBtn.disabled = false;
      genAudioBtn.textContent = "+ Generate";
    }
  }

  // ---- Flashcards 3D Flip Deck ----
  function renderFlashcards() {
    const { cards, idx, flipped, grid } = flashState;
    if (!cards.length) {
      flashBody.innerHTML = `<div class="panel-placeholder">Generate interactive flip flashcards to master key concepts & formulas.</div>`;
      return;
    }

    if (grid) {
      const items = cards.map((c, i) => `
        <div class="fc-mini">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="tag-pill amber">${escapeHtml(c.tag || "Card")}</span>
            <span class="muted-xs">#${i + 1}</span>
          </div>
          <div class="md-content" style="font-size:14px;font-weight:500;">${renderRichMarkdown(c.front)}</div>
          <div class="fc-mini-back md-content">${renderRichMarkdown(c.back)}</div>
        </div>`).join("");
      flashBody.innerHTML = `
        <div style="max-width:960px;margin:0 auto;display:flex;justify-content:flex-end;margin-bottom:12px;">
          <button class="ghost-btn" id="fcToggleGrid">Deck view</button>
        </div>
        <div class="fc-grid">${items}</div>`;
      $("fcToggleGrid").addEventListener("click", () => { flashState.grid = false; renderFlashcards(); });
      typesetMath(flashBody);
      return;
    }

    const card = cards[idx] || cards[0];
    const pct = ((idx + 1) / cards.length) * 100;
    flashBody.innerHTML = `
      <div class="fc-wrap">
        <div class="fc-top-bar">
          <span class="fc-progress-txt">Card ${idx + 1} of ${cards.length}</span>
          <div style="display:flex;gap:8px;">
            <button class="ghost-btn" id="fcShuffleBtn">Shuffle</button>
            <button class="ghost-btn" id="fcToggleGrid">Grid view</button>
          </div>
        </div>
        <div class="fc-progress-track"><div class="fc-progress-fill" style="width:${pct}%"></div></div>
        <div class="fc-scene" id="fcScene">
          <div class="fc-card ${flipped ? "flipped" : ""}" id="fcCard">
            <div class="fc-face front">
              <span class="tag-pill amber">${escapeHtml(card.tag || "Concept")}</span>
              <div class="fc-face-content md-content">${renderRichMarkdown(card.front)}</div>
              <span class="fc-hint">Click or press Space to flip</span>
            </div>
            <div class="fc-face back">
              <span class="tag-pill teal">Answer</span>
              <div class="fc-face-content md-content">${renderRichMarkdown(card.back)}</div>
              <span class="fc-hint">Click or press Space to flip back</span>
            </div>
          </div>
        </div>
        <div class="fc-controls">
          <button class="ghost-btn" id="fcPrevBtn">← Previous</button>
          <button class="btn-amber" id="fcFlipBtn">${flipped ? "Show Question" : "Reveal Answer"}</button>
          <button class="ghost-btn" id="fcNextBtn">Next →</button>
        </div>
      </div>`;

    const doFlip = () => {
      flashState.flipped = !flashState.flipped;
      $("fcCard").classList.toggle("flipped", flashState.flipped);
      $("fcFlipBtn").textContent = flashState.flipped ? "Show Question" : "Reveal Answer";
    };
    $("fcScene").addEventListener("click", doFlip);
    $("fcFlipBtn").addEventListener("click", doFlip);
    $("fcPrevBtn").addEventListener("click", () => {
      flashState.idx = (flashState.idx - 1 + cards.length) % cards.length;
      flashState.flipped = false;
      renderFlashcards();
    });
    $("fcNextBtn").addEventListener("click", () => {
      flashState.idx = (flashState.idx + 1) % cards.length;
      flashState.flipped = false;
      renderFlashcards();
    });
    $("fcShuffleBtn").addEventListener("click", () => {
      for (let i = cards.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [cards[i], cards[j]] = [cards[j], cards[i]];
      }
      flashState.idx = 0;
      flashState.flipped = false;
      renderFlashcards();
      toast("Cards shuffled");
    });
    $("fcToggleGrid").addEventListener("click", () => { flashState.grid = true; renderFlashcards(); });
    typesetMath(flashBody);
  }

  async function generateFlashcards() {
    if (!activeSpace) return;
    const ids = selectedSourceIds();
    if (!ids.length) { toast("Select at least one study source first."); return; }
    genFlashBtn.disabled = true;
    flashBody.innerHTML = `<div class="panel-placeholder">Creating flashcards…</div>`;
    try {
      const resp = await fetch(`/api/spaces/${activeSpace.id}/flashcards`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          language: outputLang.value,
          num_cards: flashCount,
          focus_prompt: flashFocusInput.value.trim(),
          source_ids: ids,
        }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Could not create flashcards.");
      const rec = await resp.json();
      flashState = { cards: rec.cards || [], idx: 0, flipped: false, grid: false };
      renderFlashcards();
      toast(`${flashState.cards.length} flashcards ready`);
    } catch (err) {
      flashBody.innerHTML = `<div class="panel-placeholder">Error: ${escapeHtml(err.message)}</div>`;
    } finally {
      genFlashBtn.disabled = false;
    }
  }

  // ---- Infographics ----
  function renderInfographic(data) {
    const metrics = (data.metrics || []).map((m) => `
      <div class="metric-card">
        <div class="metric-val">${escapeHtml(m.value)}</div>
        <div class="metric-lbl">${escapeHtml(m.label)}</div>
        <div class="metric-note">${escapeHtml(m.note || "")}</div>
      </div>`).join("");

    const bars = ((data.chart && data.chart.bars) || []).map((b) => {
      const val = Math.max(5, Math.min(100, Number(b.value) || 50));
      return `<div class="bar-row"><span>${escapeHtml(b.label)}</span><div class="bar-track"><div class="bar-fill" style="width:${val}%"></div></div><span class="muted-xs">${val}</span></div>`;
    }).join("");

    const flow = (data.flow || []).map((f) => `
      <div class="flow-card">
        <div class="flow-num">${escapeHtml(f.step || "")}</div>
        <h4>${escapeHtml(f.title || "")}</h4>
        <p>${escapeHtml(f.detail || "")}</p>
      </div>`).join("");

    const takeaways = (data.takeaways || []).map((t) => `<li>${escapeHtml(t)}</li>`).join("");

    infoBody.innerHTML = `
      <div class="info-wrap">
        <div class="info-hero">
          <h2>${escapeHtml(data.title || "Key Insights")}</h2>
          <p class="muted-sm">${escapeHtml(data.subtitle || "")}</p>
        </div>
        ${metrics ? `<div class="metrics-grid">${metrics}</div>` : ""}
        ${bars ? `<div class="chart-card"><h3>${escapeHtml(data.chart?.title || "Highlights")}</h3>${bars}</div>` : ""}
        ${flow ? `<div class="flow-grid">${flow}</div>` : ""}
        ${takeaways ? `<div class="takeaways-card"><h3 style="font-family:var(--font-display);font-size:14px;margin-bottom:8px;">Key Takeaways</h3><ul>${takeaways}</ul></div>` : ""}
      </div>`;
  }

  async function generateInfographic() {
    if (!activeSpace) return;
    const ids = selectedSourceIds();
    if (!ids.length) { toast("Select at least one study source first."); return; }
    genInfoBtn.disabled = true;
    infoBody.innerHTML = `<div class="panel-placeholder">Extracting visual insights across selected sources…</div>`;
    try {
      const resp = await fetch(`/api/spaces/${activeSpace.id}/infographic`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language: outputLang.value, source_ids: ids }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Infographic failed");
      renderInfographic((await resp.json()).data);
    } catch (err) {
      infoBody.innerHTML = `<div class="panel-placeholder">Error: ${escapeHtml(err.message)}</div>`;
    } finally {
      genInfoBtn.disabled = false;
    }
  }

  // ---- Quiz ----
  function renderQuiz(questions) {
    let score = 0;
    let answered = 0;
    const total = questions.length;
    const wrap = document.createElement("div");
    wrap.className = "quiz-wrap";
    const scorePill = document.createElement("div");
    scorePill.className = "quiz-score";
    scorePill.textContent = `Score: 0 / ${total}`;
    wrap.appendChild(scorePill);

    questions.forEach((q, qi) => {
      const card = document.createElement("div");
      card.className = "q-card";
      card.innerHTML = `<div class="q-title md-content">${qi + 1}. ${renderRichMarkdown(q.question)}</div>`;
      const opts = document.createElement("div");
      opts.className = "q-opts";
      const exp = document.createElement("div");
      exp.className = "q-exp md-content hidden";
      exp.innerHTML = renderRichMarkdown(q.explanation || "");

      (q.options || []).forEach((optText, oi) => {
        const btn = document.createElement("button");
        btn.className = "q-opt";
        btn.innerHTML = renderRichMarkdown(optText);
        btn.addEventListener("click", () => {
          opts.querySelectorAll(".q-opt").forEach((b, idx) => {
            b.disabled = true;
            if (idx === q.answer_index) b.classList.add("correct");
          });
          if (oi === q.answer_index) score++;
          else btn.classList.add("wrong");
          answered++;
          scorePill.textContent = `Score: ${score} / ${total} (${answered} answered)`;
          if (q.explanation) exp.classList.remove("hidden");
        });
        opts.appendChild(btn);
      });

      card.appendChild(opts);
      card.appendChild(exp);
      wrap.appendChild(card);
    });

    quizBody.innerHTML = "";
    quizBody.appendChild(wrap);
    typesetMath(wrap);
  }

  async function generateQuiz() {
    if (!activeSpace) return;
    const ids = selectedSourceIds();
    if (!ids.length) { toast("Select at least one study source first."); return; }
    genQuizBtn.disabled = true;
    quizBody.innerHTML = `<div class="panel-placeholder">Creating your quiz…</div>`;
    try {
      const resp = await fetch(`/api/spaces/${activeSpace.id}/quiz`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language: outputLang.value, num_questions: quizCount, source_ids: ids }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Quiz failed");
      renderQuiz((await resp.json()).questions || []);
    } catch (err) {
      quizBody.innerHTML = `<div class="panel-placeholder">Error: ${escapeHtml(err.message)}</div>`;
    } finally {
      genQuizBtn.disabled = false;
    }
  }

  // ---- Files & Export Studio (HTML+MathJax, PDF, DOCX, CSV, MD) ----
  function fmtBytes(b) {
    const n = Number(b) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function renderExports() {
    const items = activeSpace?.artifacts?.exports || [];
    if (!items.length) {
      exportBody.innerHTML = `<div class="panel-placeholder">Create polished, downloadable <strong>HTML pages</strong> (with MathJax), <strong>PDFs</strong>, <strong>Word (.docx)</strong>, <strong>CSV</strong> spreadsheets, or <strong>Markdown</strong> files from your Space.</div>`;
      return;
    }

    const wrap = document.createElement("div");
    wrap.className = "exp-list";
    for (const item of items) {
      const row = document.createElement("div");
      row.className = "exp-row";
      const canPreview = item.format === "html" || item.format === "pdf";
      row.innerHTML = `
        <span class="exp-badge ${escapeHtml(item.format)}">${escapeHtml(item.format)}</span>
        <div class="exp-info">
          <div class="exp-title">${escapeHtml(item.title)}</div>
          <div class="exp-meta">
            <span>${escapeHtml(LANG_LABELS[item.language] || item.language)}</span>
            <span>·</span>
            <span>${fmtBytes(item.size_bytes)}</span>
            <span>·</span>
            <span>${formatRelative(item.created_at)}</span>
          </div>
        </div>
        <div class="exp-actions">
          ${canPreview ? `<button class="ghost-btn" data-preview="1">Preview</button>` : ""}
          <button class="ghost-btn" type="button" data-download="1">Download</button>
          <button class="ep-del" data-del="1" title="Delete file">×</button>
        </div>`;
      row.querySelector("[data-preview]")?.addEventListener("click", () => openExportPreview(item));
      row.querySelector("[data-download]")?.addEventListener("click", () => {
        window.bodhiDownloadFile(item.download_url, item.stored_name)
          .catch((err) => toast(err.message || "Download failed."));
      });
      row.querySelector("[data-del]").addEventListener("click", async () => {
        await fetch(`/api/spaces/${activeSpace.id}/exports/${item.id}`, { method: "DELETE" });
        activeSpace.artifacts.exports = (activeSpace.artifacts.exports || []).filter((e) => e.id !== item.id);
        renderExports();
        toast("File deleted");
      });
      wrap.appendChild(row);
    }
    exportBody.innerHTML = "";
    exportBody.appendChild(wrap);
  }

  async function generateExport() {
    if (!activeSpace) return;
    const fromVal = exportFromSelect.value;
    const ids = selectedSourceIds();
    if (fromVal === "custom" && !ids.length) {
      toast("Select at least one study source first.");
      return;
    }
    genExportBtn.disabled = true;
    genExportBtn.textContent = "Creating…";
    const banner = document.createElement("div");
    banner.className = "generating-card";
    banner.style.marginBottom = "14px";
    banner.innerHTML = `<div class="thinking-dots"><span></span><span></span><span></span></div><span>Building your ${escapeHtml(exportFormat.toUpperCase())} file…</span>`;
    if (exportBody.querySelector(".panel-placeholder")) exportBody.innerHTML = "";
    exportBody.prepend(banner);

    try {
      const resp = await fetch(`/api/spaces/${activeSpace.id}/exports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format: exportFormat,
          from_artifact: fromVal,
          language: outputLang.value,
          focus_prompt: exportFocusInput.value.trim(),
          source_ids: fromVal === "custom" ? ids : null,
        }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Export failed.");
      const rec = await resp.json();
      activeSpace.artifacts = activeSpace.artifacts || {};
      activeSpace.artifacts.exports = activeSpace.artifacts.exports || [];
      activeSpace.artifacts.exports.unshift(rec);
      renderExports();
      toast(`Created ${rec.format.toUpperCase()} file`);
    } catch (err) {
      banner.innerHTML = `<span style="color:#fb7185;">${escapeHtml(err.message)}</span>`;
    } finally {
      genExportBtn.disabled = false;
      genExportBtn.textContent = "Create File";
    }
  }

  // ---- GOATed Live Voice Mode (Orb + Auto-VAD + Live Subtitles + Sarvam STT/TTS) ----
  const voiceOverlay = $("voiceOverlay");
  const voiceOrbCanvas = $("voiceOrbCanvas");
  const voiceStateLabel = $("voiceStateLabel");
  const voiceActionLabel = $("voiceActionLabel");
  const vsubUser = $("vsubUser");
  const vsubAi = $("vsubAi");

  let voiceActive = false;
  let voiceMuted = false;
  let voiceShowCC = true;
  let voiceState = "idle"; // idle | listening | thinking | speaking
  let voiceSessionToken = 0;

  let vStream = null;
  let vMicCtx = null;
  let vMicAnalyser = null;
  let vMicProcessor = null;
  let vMicSource = null;
  let vPcmChunks = [];
  let vPreRollChunks = [];
  let vSampleRate = 16000;
  let vListeningActive = false;
  let vVadRaf = null;
  let vHasSpoken = false;
  let vLoudFrames = 0;
  let vSpeechActiveMs = 0;
  let vNoiseFloor = 0.01;
  let vLastVadTime = 0;
  let vSpeechStart = 0;
  let vSilenceStart = 0;
  let vEnergyLevel = 0;

  // Encode Float32 PCM samples -> crisp 16 kHz mono PCM WAV (Sarvam's #1 recommended format!)
  function encodeWav16k(floatChunks, inputRate) {
    let totalLen = 0;
    for (const c of floatChunks) totalLen += c.length;
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of floatChunks) { merged.set(c, offset); offset += c.length; }

    const targetRate = 16000;
    let samples = merged;
    if (inputRate !== targetRate && inputRate > targetRate) {
      const ratio = inputRate / targetRate;
      const newLen = Math.floor(merged.length / ratio);
      samples = new Float32Array(newLen);
      for (let i = 0; i < newLen; i++) {
        samples[i] = merged[Math.floor(i * ratio)];
      }
    }

    const buf = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buf);
    const writeStr = (pos, s) => { for (let i = 0; i < s.length; i++) view.setUint8(pos + i, s.charCodeAt(i)); };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + samples.length * 2, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, targetRate, true);
    view.setUint32(28, targetRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, samples.length * 2, true);
    let p = 44;
    for (let i = 0; i < samples.length; i++, p += 2) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(p, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buf], { type: "audio/wav" });
  }

  let vAudioEl = null;
  let vPlayCtx = null;
  let vPlayAnalyser = null;
  let vPlaySource = null;
  let vOrbRaf = null;

  function setVoiceState(st, label, btnLabel) {
    voiceState = st;
    voiceOverlay.dataset.vstate = st;
    voiceStateLabel.textContent = label;
    voiceActionLabel.textContent = btnLabel;
  }

  async function openVoiceMode() {
    if (!activeSpace) return;
    const ids = selectedSourceIds();
    if (!ids.length) { toast("Upload and select study material first."); return; }

    stopAudioPlayer();
    voiceActive = true;
    voiceMuted = false;
    $("voiceMuteBtn").classList.remove("muted");
    $("voiceSpaceName").textContent = activeSpace.name;
    $("voiceSrcPill").textContent = `${ids.length} source${ids.length === 1 ? "" : "s"}`;
    // Default to Auto so speaking or requesting ANY Sarvam language works naturally!
    if (!$("voiceLangSelect").value) $("voiceLangSelect").value = "auto";
    vsubUser.textContent = "";
    vsubAi.textContent = "";
    voiceOverlay.classList.remove("hidden");

    startVoiceOrbLoop();
    await startListeningTurn();
  }

  async function closeVoiceMode() {
    if (!voiceActive) { voiceOverlay.classList.add("hidden"); return; }
    voiceActive = false;
    voiceSessionToken++;
    stopListeningTurn(true);
    stopVoicePlayback();
    if (vOrbRaf) { cancelAnimationFrame(vOrbRaf); vOrbRaf = null; }
    if (vMicProcessor) { try { vMicProcessor.disconnect(); } catch (_) {} vMicProcessor = null; }
    if (vMicSource) { try { vMicSource.disconnect(); } catch (_) {} vMicSource = null; }
    if (vStream) {
      vStream.getTracks().forEach((t) => t.stop());
      vStream = null;
    }
    if (vMicCtx) { vMicCtx.close().catch(() => {}); vMicCtx = null; }
    voiceOverlay.classList.add("hidden");

    // Refresh Space chat history so every spoken turn appears cleanly in Chat!
    if (activeSpace) {
      const resp = await fetch(`/api/spaces/${activeSpace.id}`);
      if (resp.ok) {
        activeSpace = await resp.json();
        renderChatHistory(activeSpace.chat_history || []);
      }
    }
  }

  function toggleVoiceMute() {
    voiceMuted = !voiceMuted;
    $("voiceMuteBtn").classList.toggle("muted", voiceMuted);
    if (voiceMuted && voiceState === "listening") {
      stopListeningTurn(true);
      setVoiceState("idle", "Muted — tap to speak", "Speak");
    } else if (!voiceMuted && voiceState === "idle" && voiceActive) {
      startListeningTurn();
    }
  }

  function handleVoicePrimaryTap() {
    if (!voiceActive) return;
    if (voiceState === "speaking") {
      // Instant barge-in interrupt!
      stopVoicePlayback();
      startListeningTurn();
    } else if (voiceState === "listening") {
      // Manual send immediately
      stopListeningTurn(false);
    } else if (voiceState === "idle") {
      startListeningTurn();
    }
  }

  function stopVoicePlayback() {
    if (vAudioEl) {
      vAudioEl.pause();
      vAudioEl.src = "";
      vAudioEl = null;
    }
    vPlaySource = null;
  }

  async function ensureMic() {
    if (vStream) return vStream;
    vStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    vMicCtx = new (window.AudioContext || window.webkitAudioContext)();
    vSampleRate = vMicCtx.sampleRate || 48000;
    vMicSource = vMicCtx.createMediaStreamSource(vStream);
    vMicAnalyser = vMicCtx.createAnalyser();
    vMicAnalyser.fftSize = 256;
    vMicSource.connect(vMicAnalyser);

    // Lightweight PCM tap with pre-roll ring buffer (keeps only ~0.65s before speech starts!)
    vMicProcessor = vMicCtx.createScriptProcessor(4096, 1, 1);
    vMicProcessor.onaudioprocess = (ev) => {
      if (!vListeningActive) return;
      const copy = new Float32Array(ev.inputBuffer.getChannelData(0));
      if (vHasSpoken) {
        vPcmChunks.push(copy);
      } else {
        vPreRollChunks.push(copy);
        // Keep max ~8 buffers (~0.68s @ 48kHz) so first syllable is never clipped & dead silence isn't sent
        const maxPre = Math.max(4, Math.ceil((vSampleRate * 0.7) / 4096));
        while (vPreRollChunks.length > maxPre) vPreRollChunks.shift();
      }
    };
    vMicSource.connect(vMicProcessor);
    // Connect to destination via silent gain so onaudioprocess fires cleanly in all browsers
    const silent = vMicCtx.createGain();
    silent.gain.value = 0;
    vMicProcessor.connect(silent);
    silent.connect(vMicCtx.destination);
    return vStream;
  }

  async function startListeningTurn() {
    if (!voiceActive || voiceMuted) return;
    const token = ++voiceSessionToken;
    stopVoicePlayback();

    try {
      await ensureMic();
      if (!voiceActive || token !== voiceSessionToken) return;
      if (vMicCtx?.state === "suspended") await vMicCtx.resume();

      vPcmChunks = [];
      vPreRollChunks = [];
      vHasSpoken = false;
      vLoudFrames = 0;
      vSpeechActiveMs = 0;
      vNoiseFloor = 0.012;
      vSpeechStart = 0;
      vSilenceStart = 0;
      vLastVadTime = performance.now();
      const listenStart = vLastVadTime;
      vListeningActive = true;

      setVoiceState("listening", "Listening…", "Send");

      // Studio-grade adaptive VAD:
      //  1) Calibrates room noise floor during first 350ms
      //  2) Requires ~120ms (6 frames) of sustained speech to trigger (ignores taps/coughs/echo)
      //  3) Pre-rolls ~0.7s before speech so first word is intact with zero dead silence
      //  4) Waits 1.65s of silence after real speech before sending (natural mid-sentence pauses ok!)
      //  5) Measures 27s safety cap from vSpeechStart, NOT listenStart!
      const timeData = new Uint8Array(vMicAnalyser.fftSize);
      const vadTick = (now) => {
        if (!voiceActive || token !== voiceSessionToken || voiceState !== "listening") return;
        const dt = Math.min(100, Math.max(0, now - vLastVadTime));
        vLastVadTime = now;

        vMicAnalyser.getByteTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const v = (timeData[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        vEnergyLevel = vEnergyLevel * 0.7 + Math.min(1, rms * 5.0) * 0.3;

        // Continuously adapt noise floor while user is NOT speaking
        if (!vHasSpoken && rms < 0.045) {
          vNoiseFloor = vNoiseFloor * 0.9 + rms * 0.1;
        }
        // Wait 140ms before allowing auto-trigger to avoid speaker-tail self-trigger
        if (now - listenStart < 140) {
          vVadRaf = requestAnimationFrame(vadTick);
          return;
        }

        const startThreshold = Math.max(0.026, Math.min(0.09, vNoiseFloor * 2.4));
        const holdThreshold = Math.max(0.018, startThreshold * 0.65);

        if (!vHasSpoken) {
          if (rms > startThreshold) {
            vLoudFrames++;
            if (vLoudFrames >= 3) {
              vHasSpoken = true;
              vSpeechStart = now;
              vSpeechActiveMs = dt * 3;
              // Move pre-roll buffer into the live capture so no syllable is clipped
              vPcmChunks = vPreRollChunks.slice();
              vPreRollChunks = [];
              vsubUser.textContent = "";
              vsubAi.textContent = "";
              setVoiceState("listening", "Hearing you…", "Send");
            }
          } else {
            vLoudFrames = Math.max(0, vLoudFrames - 1);
          }
        } else {
          if (rms > holdThreshold) {
            vSpeechActiveMs += dt;
            vSilenceStart = 0;
          } else {
            if (!vSilenceStart) vSilenceStart = now;
            else if (now - vSilenceStart > 900 && now - vSpeechStart > 450) {
              stopListeningTurn(false);
              return;
            }
          }
          // Safety cap strictly from when user actually started speaking (<30s Sarvam REST limit)
          if (now - vSpeechStart > 27000) {
            stopListeningTurn(false);
            return;
          }
        }

        vVadRaf = requestAnimationFrame(vadTick);
      };
      vVadRaf = requestAnimationFrame(vadTick);
    } catch (_) {
      vListeningActive = false;
      setVoiceState("idle", "Mic permission needed", "Retry");
      toast("Allow microphone access to use Live Voice.");
    }
  }

  function stopListeningTurn(discard = false) {
    if (vVadRaf) { cancelAnimationFrame(vVadRaf); vVadRaf = null; }
    const wasListening = vListeningActive;
    const hadEnoughSpeech = vHasSpoken && vSpeechActiveMs >= 300;
    vListeningActive = false;
    vHasSpoken = false;
    const captured = vPcmChunks;
    vPcmChunks = [];
    vPreRollChunks = [];

    if (!wasListening || discard || !voiceActive) return;

    // If manual Send tapped before speech detection triggered, use whatever was in capture
    if (!hadEnoughSpeech && captured.length === 0) {
      startListeningTurn();
      return;
    }

    const wavBlob = encodeWav16k(captured, vSampleRate);
    // Discard tiny noise blips (< ~0.45s of 16kHz 16-bit mono PCM)
    if (wavBlob.size < 14000) {
      startListeningTurn();
      return;
    }
    sendVoiceTurn(wavBlob, voiceSessionToken);
  }

  async function sendVoiceTurn(blob, token) {
    setVoiceState("thinking", "Thinking…", "Wait");
    vsubUser.textContent = "";
    vsubAi.textContent = "";

    const form = new FormData();
    form.append("file", blob, "speech.wav");
    form.append("language", $("voiceLangSelect").value || "auto");
    form.append("speaker", $("voiceSpeakerSelect")?.value || "auto");
    form.append("source_ids", selectedSourceIds().join(","));

    try {
      const resp = await fetch(`/api/spaces/${activeSpace.id}/voice-turn`, { method: "POST", body: form });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Voice error");
      const data = await resp.json();
      if (!voiceActive || token !== voiceSessionToken) return;

      if (data.empty || !data.transcript) {
        startListeningTurn();
        return;
      }

      vsubUser.textContent = `“${data.transcript}”`;
      if (!data.audio_base64) {
        vsubAi.textContent = data.answer;
        setTimeout(() => { if (voiceActive && token === voiceSessionToken) startListeningTurn(); }, 1800);
        return;
      }

      await playVoiceReplySynced(data.audio_base64, data.answer, data.mime_type || "audio/wav", token);
    } catch (err) {
      if (!voiceActive || token !== voiceSessionToken) return;
      toast(err.message);
      setVoiceState("idle", "Tap to try again", "Speak");
    }
  }

  function playVoiceReplySynced(base64, fullText, mimeType, token) {
    return new Promise((resolve) => {
      stopVoicePlayback();
      setVoiceState("speaking", "Speaking · tap to interrupt", "Interrupt");

      const el = new Audio(`data:${mimeType};base64,${base64}`);
      vAudioEl = el;
      const words = String(fullText || "").split(/\s+/).filter(Boolean);

      try {
        if (!vPlayCtx) vPlayCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (vPlayCtx.state === "suspended") vPlayCtx.resume();
        vPlaySource = vPlayCtx.createMediaElementSource(el);
        vPlayAnalyser = vPlayCtx.createAnalyser();
        vPlayAnalyser.fftSize = 128;
        vPlayAnalyser.smoothingTimeConstant = 0.78;
        vPlaySource.connect(vPlayAnalyser);
        vPlayAnalyser.connect(vPlayCtx.destination);
      } catch (_) {}

      const syncSub = () => {
        if (!voiceActive || token !== voiceSessionToken || el.paused || el.ended) return;
        if (isFinite(el.duration) && el.duration > 0) {
          const prog = Math.min(1, el.currentTime / el.duration);
          const count = Math.max(1, Math.ceil(words.length * prog));
          vsubAi.textContent = words.slice(0, count).join(" ");
          const subBox = $("voiceSubtitles");
          if (subBox) subBox.scrollTop = subBox.scrollHeight;
        }
        requestAnimationFrame(syncSub);
      };

      el.onplay = () => requestAnimationFrame(syncSub);
      el.onended = () => {
        vsubAi.textContent = fullText;
        resolve();
        // 650ms echo cooldown prevents speaker reverb from self-triggering next turn!
        if (voiceActive && token === voiceSessionToken && !voiceMuted) {
          setTimeout(() => { if (voiceActive && token === voiceSessionToken) startListeningTurn(); }, 650);
        }
      };
      el.onerror = () => resolve();
      el.play().catch(() => {
        vsubAi.textContent = fullText;
        resolve();
      });
    });
  }

  // Hypnotic 60fps Fluid Audio-Reactive Orb Canvas
  function startVoiceOrbLoop() {
    if (vOrbRaf) cancelAnimationFrame(vOrbRaf);
    const ctx = voiceOrbCanvas.getContext("2d");
    const bins = new Uint8Array(64);

    function draw(now) {
      if (!voiceActive) return;
      const w = voiceOrbCanvas.width;
      const h = voiceOrbCanvas.height;
      const cx = w / 2;
      const cy = h / 2;
      ctx.clearRect(0, 0, w, h);

      // Compute reactive energy from mic (listening) or speaker (speaking)
      let energy = 0.08;
      if (voiceState === "speaking" && vPlayAnalyser && vAudioEl && !vAudioEl.paused) {
        vPlayAnalyser.getByteFrequencyData(bins);
        let sum = 0;
        for (let i = 0; i < 32; i++) sum += bins[i];
        energy = Math.min(1, (sum / (32 * 255)) * 1.9);
      } else if (voiceState === "listening") {
        energy = Math.max(0.08, vEnergyLevel);
      } else if (voiceState === "thinking") {
        energy = 0.25 + 0.14 * Math.sin(now * 0.006);
      }

      const palette = {
        listening: ["rgba(56, 189, 248,", "rgba(34, 211, 238,", "#bae6fd"],
        thinking: ["rgba(167, 139, 250,", "rgba(246, 178, 94,", "#ede9fe"],
        speaking: ["rgba(246, 178, 94,", "rgba(217, 119, 69,", "#fff6e5"],
        idle: ["rgba(246, 178, 94,", "rgba(99, 102, 241,", "#f7f5f0"],
      }[voiceState] || ["rgba(246, 178, 94,", "rgba(99, 102, 241,", "#f7f5f0"];

      const t = now * (voiceState === "thinking" ? 0.004 : 0.0018);
      const baseR = 112 + energy * 34;

      // Outer harmonic resonance rings
      for (let r = 0; r < 2; r++) {
        ctx.beginPath();
        const rad = baseR + 28 + r * 26 + energy * (18 + r * 14);
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.strokeStyle = `${palette[r]} ${0.14 + energy * 0.22 - r * 0.05})`;
        ctx.lineWidth = r === 0 ? 1.8 : 1.1;
        ctx.stroke();
      }

      // Layered organic fluid plasma blobs
      for (let layer = 0; layer < 3; layer++) {
        ctx.beginPath();
        const pts = 72;
        const speed = t * (layer === 0 ? 1 : layer === 1 ? -1.25 : 0.85);
        for (let i = 0; i <= pts; i++) {
          const ang = (i / pts) * Math.PI * 2;
          const wave =
            Math.sin(ang * (3 + layer) + speed) * (6 + energy * 18) +
            Math.cos(ang * (5 - layer) - speed * 1.4) * (4 + energy * 12);
          const rad = baseR - layer * 10 + wave;
          const x = cx + Math.cos(ang) * rad;
          const y = cy + Math.sin(ang) * rad;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();

        const grad = ctx.createRadialGradient(cx - 26, cy - 28, 12, cx, cy, baseR + 30);
        if (layer === 0) {
          grad.addColorStop(0, `${palette[0]} 0.42)`);
          grad.addColorStop(1, `${palette[1]} 0.06)`);
        } else if (layer === 1) {
          grad.addColorStop(0, `${palette[1]} 0.55)`);
          grad.addColorStop(1, `${palette[0]} 0.14)`);
        } else {
          grad.addColorStop(0, palette[2]);
          grad.addColorStop(0.5, `${palette[0]} 0.72)`);
          grad.addColorStop(1, `${palette[1]} 0.22)`);
        }
        ctx.fillStyle = grad;
        ctx.fill();
      }

      vOrbRaf = requestAnimationFrame(draw);
    }
    vOrbRaf = requestAnimationFrame(draw);
  }

  init();
})();
