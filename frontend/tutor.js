/* Bodhi Tutor — Verified Slide-Deck Teacher with MathJax, real Wikimedia/Wikipedia images & pure voiceover */
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeHtml = (html) => (window.bodhiSafeHtml ? window.bodhiSafeHtml(html) : html);
  const downloadFile = async (url, filename) => {
    if (window.bodhiDownloadFile) {
      return window.bodhiDownloadFile(url, filename);
    }
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Download failed (${resp.status})`);
    const blob = await resp.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = filename || "bodhi-download";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
  };

  const shell = $("tutorShell");
  const topicLbl = $("tutorTopicLbl");
  const langSelect = $("tutorLangSelect");
  const voiceSelect = $("tutorVoiceSelect");
  const quizBtn = $("tutorQuizBtn");
  const slidesDlBtn = $("tutorSlidesDlBtn");
  const notesBtn = $("tutorNotesBtn");
  const newBtn = $("tutorNewBtn");
  const fsBtn = $("tutorFsBtn");
  const fsLockBar = $("tutorFsLockBar");
  const fsExitBtn = $("tutorFsExitBtn");

  const orbView = $("tutorOrbView");
  const statusText = $("tutorStatusText");
  const progressBox = $("tutorProgressBox");
  const deckView = $("tutorDeckView");
  const slideCard = $("tutorSlideCard");
  const slideTag = $("tutorSlideTag");
  const srcPill = $("tutorSrcPill");
  const slideCounter = $("tutorSlideCounter");
  const slideTitle = $("tutorSlideTitle");
  const slideGrid = $("tutorSlideGrid");
  const slideBullets = $("tutorSlideBullets");
  const slideFormula = $("tutorSlideFormula");
  const slideExample = $("tutorSlideExample");
  const slideFig = $("tutorSlideFig");
  const slideImg = $("tutorSlideImg");
  const slideFigCap = $("tutorSlideFigCap");
  const slideTakeaway = $("tutorSlideTakeaway");
  const prevBtn = $("tutorPrevSlideBtn");
  const nextBtn = $("tutorNextSlideBtn");
  const dotsWrap = $("tutorSlideDots");
  const playVoiceBtn = $("tutorPlayVoiceBtn");
  const captionEl = $("tutorCaption");
  const checkinBox = $("tutorCheckin");
  const checkinQ = $("tutorCheckinQ");
  const sourcesStrip = $("tutorSourcesStrip");

  const quizCard = $("tutorQuizCard");
  const notesCard = $("tutorNotesCard");
  const micBtn = $("tutorMicBtn");
  const inputEl = $("tutorInput");
  const sendBtn = $("tutorSendBtn");

  if (!shell || !deckView) return;

  function makeSessionId() {
    const arr = new Uint8Array(12);
    if (window.crypto?.getRandomValues) window.crypto.getRandomValues(arr);
    else for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    return "ts_" + Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  let sessionId = makeSessionId();
  let slides = [];
  let sources = [];
  let deckTitle = "";
  let deckLang = "en-IN";
  let checkinText = "";
  let slideIdx = 0;
  let audioEl = null;
  let isPlaying = false;
  let isLoading = false;
  let ttsCache = new Map(); // "${slide.id}|${lang}|${speaker}" -> data URI
  let quizTimerId = null;
  let progressPollId = null;

  function setBusy(busy) {
    isLoading = busy;
    const lockIds = [
      inputEl, sendBtn, micBtn, quizBtn, slidesDlBtn, notesBtn, newBtn, langSelect, voiceSelect,
    ];
    lockIds.forEach((el) => { if (el) el.disabled = busy; });
    document.querySelectorAll(".tutor-chip").forEach((c) => { c.disabled = busy; });
    shell.classList.toggle("is-busy", busy);
  }

  const PROGRESS_STEPS = [
    { key: "researching", label: "Researching sources" },
    { key: "summarizing", label: "Cross-checking facts" },
    { key: "designing_slides", label: "Crafting lesson" },
    { key: "fetching_diagrams", label: "Verifying visuals" },
  ];

  function renderProgress(step = "researching", label = "Researching topic…", pct = 14) {
    if (!progressBox) return;
    const activeIdx = Math.max(0, PROGRESS_STEPS.findIndex((s) => s.key === step));
    progressBox.classList.remove("hidden");
    progressBox.innerHTML = `
      <div class="tprog-head">
        <div class="bodhi-spinner" style="width:22px;height:22px;border-width:2.5px;"></div>
        <strong class="tprog-label">${esc(label)}</strong>
        <span class="tprog-pct">${Math.min(100, Math.max(5, Math.round(pct)))}%</span>
      </div>
      <div class="tprog-bar"><div class="tprog-fill" style="width:${Math.min(100, Math.max(5, pct))}%"></div></div>
      <div class="tprog-steps">
        ${PROGRESS_STEPS.map((s, i) => `
          <span class="tprog-step ${i < activeIdx ? "done" : i === activeIdx ? "active" : ""}">
            <span class="tprog-dot"></span>${esc(s.label)}
          </span>`).join("")}
      </div>`;
  }

  function hideProgress() {
    if (progressPollId) { clearInterval(progressPollId); progressPollId = null; }
    progressBox?.classList.add("hidden");
    if (progressBox) progressBox.innerHTML = "";
  }

  // Mic / 16 kHz WAV capture
  let mStream = null;
  let mCtx = null;
  let mRate = 16000;
  let mProcessor = null;
  let mChunks = [];
  let mRecording = false;

  // Populate voice persona list from /api/status
  (async () => {
    try {
      const s = await (await fetch("/api/status")).json();
      if (Array.isArray(s.voices) && voiceSelect) {
        voiceSelect.innerHTML = s.voices
          .map((v) => `<option value="${esc(v.id)}">${esc(v.id === "auto" ? "Voice: Auto" : v.label)}</option>`)
          .join("");
      }
    } catch (_) {}
  })();

  function setState(state, statusMsg = "") {
    shell.setAttribute("data-tstate", state);
    if (statusMsg && statusText) statusText.textContent = statusMsg;
  }

  function showToast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(window.__bodhiToastTimer);
    window.__bodhiToastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
  }

  function stopVoice() {
    if (audioEl) {
      audioEl.pause();
      audioEl.onended = null;
      audioEl = null;
    }
    isPlaying = false;
    if (playVoiceBtn) playVoiceBtn.textContent = "🔊 Play";
  }

  function typeset(el) {
    if (!el || !window.MathJax?.typesetPromise) return;
    window.MathJax.typesetPromise([el]).catch(() => {});
  }

  function renderMdInline(raw) {
    const s = String(raw || "");
    const tokens = [];
    const stash = (m) => { const i = tokens.length; tokens.push(m); return `@@TM_${i}@@`; };
    const protectedStr = s
      .replace(/\$\$[\s\S]*?\$\$/g, stash)
      .replace(/\\\[[\s\S]*?\\\]/g, stash)
      .replace(/\\\([\s\S]*?\\\)/g, stash)
      .replace(/(?<![\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)/g, stash);
    let html = window.marked
      ? window.marked.parseInline(protectedStr)
      : esc(protectedStr);
    html = html.replace(/@@TM_(\d+)@@/g, (_, i) => esc(tokens[Number(i)] || ""));
    return safeHtml(html);
  }

  function showDeckView() {
    orbView?.classList.add("hidden");
    quizCard?.classList.add("hidden");
    notesCard?.classList.add("hidden");
    deckView.classList.remove("hidden");
    quizBtn?.classList.remove("hidden");
    slidesDlBtn?.classList.remove("hidden");
    notesBtn?.classList.remove("hidden");
    newBtn?.classList.remove("hidden");
  }

  function resetToHome() {
    stopVoice();
    clearInterval(quizTimerId);
    sessionId = makeSessionId();
    slides = [];
    sources = [];
    deckTitle = "";
    checkinText = "";
    slideIdx = 0;
    ttsCache.clear();
    if (topicLbl) topicLbl.textContent = "Bodhi Tutor";
    if (sourcesStrip) { sourcesStrip.innerHTML = ""; sourcesStrip.classList.add("hidden"); }
    deckView.classList.add("hidden");
    quizCard?.classList.add("hidden");
    notesCard?.classList.add("hidden");
    orbView?.classList.remove("hidden");
    quizBtn?.classList.add("hidden");
    slidesDlBtn?.classList.add("hidden");
    notesBtn?.classList.add("hidden");
    newBtn?.classList.add("hidden");
    setState("idle", "Research-backed visual lessons with MathJax, verified diagrams, clear narration & downloadable PDFs.");
  }

  function renderDots() {
    if (!dotsWrap) return;
    dotsWrap.innerHTML = slides
      .map(
        (_, i) =>
          `<button type="button" class="tslide-dot ${i === slideIdx ? "active" : ""}" data-i="${i}" aria-label="Go to slide ${i + 1}"></button>`
      )
      .join("");
    dotsWrap.querySelectorAll(".tslide-dot").forEach((b) => {
      b.addEventListener("click", () => goToSlide(Number(b.dataset.i), true));
    });
  }

  function goToSlide(idx, autoPlay = false) {
    if (!slides.length) return;
    stopVoice();
    slideIdx = Math.max(0, Math.min(slides.length - 1, idx));
    const s = slides[slideIdx];

    // Retrigger subtle slide-in text animation
    slideCard?.classList.remove("anim-in");
    void slideCard?.offsetWidth;
    slideCard?.classList.add("anim-in");

    if (slideTag) slideTag.textContent = s.tag || "Concept";
    if (slideCounter) slideCounter.textContent = `${slideIdx + 1} / ${slides.length}`;
    if (slideTitle) slideTitle.textContent = s.title || "";

    if (sources.length && srcPill) {
      srcPill.href = sources[0].url;
      srcPill.textContent =
        sources.length > 1 ? `${sources.length} Verified Sources ↗` : `Source: ${sources[0].source || "Verified"} ↗`;
      srcPill.classList.remove("hidden");
    } else {
      srcPill?.classList.add("hidden");
    }
    if (sourcesStrip) {
      if (sources.length) {
        sourcesStrip.innerHTML =
          `<span class="tsrc-label">Sources:</span>` +
          sources
            .map(
              (src) =>
                `<a class="tsrc-chip" href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.source || "Web")} · ${esc((src.title || "").slice(0, 36))} ↗</a>`
            )
            .join("");
        sourcesStrip.classList.remove("hidden");
      } else {
        sourcesStrip.innerHTML = "";
        sourcesStrip.classList.add("hidden");
      }
    }

    if (slideBullets) {
      slideBullets.innerHTML = (s.bullets || [])
        .map((b, i) => `<li style="animation-delay:${90 + i * 95}ms">${renderMdInline(b)}</li>`)
        .join("");
    }

    if (s.formula && slideFormula) {
      slideFormula.innerHTML = `$$ ${esc(s.formula)} $$`;
      slideFormula.classList.remove("hidden");
    } else if (slideFormula) {
      slideFormula.classList.add("hidden");
      slideFormula.innerHTML = "";
    }

    if (s.example && slideExample) {
      slideExample.innerHTML = `<strong>Example:</strong> ${renderMdInline(s.example)}`;
      slideExample.classList.remove("hidden");
    } else if (slideExample) {
      slideExample.classList.add("hidden");
      slideExample.innerHTML = "";
    }

    if (s.key_takeaway && slideTakeaway) {
      slideTakeaway.innerHTML = `<strong>Key Takeaway:</strong> ${renderMdInline(s.key_takeaway)}`;
      slideTakeaway.classList.remove("hidden");
    } else if (slideTakeaway) {
      slideTakeaway.classList.add("hidden");
      slideTakeaway.innerHTML = "";
    }

    // Verified Wikimedia / Wikipedia image only — gracefully hidden if missing or fails to load
    if (s.image && s.image.url && slideFig && slideImg) {
      slideImg.onerror = () => {
        slideFig.classList.add("hidden");
        slideGrid?.classList.remove("has-image");
      };
      slideImg.src = s.image.url;
      slideImg.alt = s.image.caption || s.title;
      if (slideFigCap) {
        const creditPart = s.image.credit ? ` · ${esc(s.image.credit)}` : "";
        const srcLink = s.image.source_url
          ? `<a href="${esc(s.image.source_url)}" target="_blank" rel="noopener noreferrer">${esc(s.image.source || "Wikimedia Commons")}</a>`
          : esc(s.image.source || "Wikimedia Commons");
        slideFigCap.innerHTML = `${esc(s.image.caption || "")} — ${srcLink}${creditPart}`;
      }
      slideFig.classList.remove("hidden");
      slideGrid?.classList.add("has-image");
    } else if (slideFig) {
      slideFig.classList.add("hidden");
      slideGrid?.classList.remove("has-image");
    }

    if (captionEl) captionEl.textContent = s.narration || "";
    if (prevBtn) prevBtn.disabled = slideIdx === 0;
    if (nextBtn) nextBtn.disabled = slideIdx >= slides.length - 1;
    renderDots();

    const isLast = slideIdx === slides.length - 1;
    if (checkinBox) {
      checkinBox.classList.toggle("hidden", !isLast);
      if (checkinQ) checkinQ.textContent = checkinText || "Ready for a quick quiz, or want to download the slides and notes?";
    }

    typeset(slideCard);
    if (autoPlay && s.narration) {
      playCurrentSlideVoice();
    }
  }

  async function fetchSlideAudio(slide) {
    const spk = voiceSelect?.value || "auto";
    const key = `${slide.id}|${deckLang}|${spk}`;
    if (ttsCache.has(key)) return ttsCache.get(key);
    const resp = await fetch("/api/interactive/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: slide.narration || slide.title,
        language: deckLang,
        speaker: spk,
        session_id: sessionId,
        slide_id: slide.id,
      }),
    });
    if (!resp.ok) throw new Error("Voiceover unavailable");
    const d = await resp.json();
    if (!d.audio_base64) return "";
    const uri = `data:${d.mime_type || "audio/wav"};base64,${d.audio_base64}`;
    ttsCache.set(key, uri);
    return uri;
  }

  async function playCurrentSlideVoice() {
    const slide = slides[slideIdx];
    if (!slide || !slide.narration) return;
    if (isPlaying) {
      stopVoice();
      return;
    }
    const spk = voiceSelect?.value || "auto";
    const cacheKey = `${slide.id}|${deckLang}|${spk}`;
    if (playVoiceBtn) playVoiceBtn.textContent = ttsCache.has(cacheKey) ? "⏸ Pause" : "Loading…";
    try {
      const uri = await fetchSlideAudio(slide);
      if (!uri || slides[slideIdx]?.id !== slide.id) return;
      audioEl = new Audio(uri);
      isPlaying = true;
      if (playVoiceBtn) {
        playVoiceBtn.textContent = "⏸ Pause";
        playVoiceBtn.title = "Playing cached slide audio";
      }
      setState("speaking");

      // Silently prefetch the next slide's .wav so moving forward is instant!
      const next = slides[slideIdx + 1];
      if (next) {
        const nextKey = `${next.id}|${deckLang}|${spk}`;
        if (!ttsCache.has(nextKey)) fetchSlideAudio(next).catch(() => {});
      }

      audioEl.onended = () => {
        isPlaying = false;
        if (playVoiceBtn) playVoiceBtn.textContent = "🔊 Replay";
        setState("ready");
        if (slideIdx < slides.length - 1) {
          setTimeout(() => {
            if (!isPlaying && slides[slideIdx]?.id === slide.id) {
              goToSlide(slideIdx + 1, true);
            }
          }, 650);
        }
      };
      await audioEl.play().catch(() => {
        isPlaying = false;
        if (playVoiceBtn) playVoiceBtn.textContent = "🔊 Play";
      });
    } catch (_) {
      isPlaying = false;
      if (playVoiceBtn) playVoiceBtn.textContent = "🔊 Play";
    }
  }

  async function startLesson(topicText, isFollowup = false) {
    const q = (topicText || "").trim();
    if (!q || isLoading) return;
    stopVoice();
    setBusy(true);
    deckView.classList.add("hidden");
    quizCard?.classList.add("hidden");
    notesCard?.classList.add("hidden");
    orbView?.classList.remove("hidden");
    setState("thinking", `Preparing lesson for “${q}”…`);
    renderProgress("researching", `Researching verified facts on “${q.slice(0, 36)}”…`, 16);

    // Poll backend live stage so user sees Research → Summarize → Slides → Diagrams in real time!
    progressPollId = setInterval(async () => {
      try {
        const pr = await fetch(`/api/interactive/progress/${encodeURIComponent(sessionId)}`);
        if (!pr.ok) return;
        const p = await pr.json();
        if (p && p.step && p.step !== "idle" && p.step !== "ready") {
          renderProgress(p.step, p.label || "Preparing slides…", p.pct || 30);
        }
      } catch (_) {}
    }, 650);

    try {
      const resp = await fetch("/api/interactive/teach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: sessionId,
          topic: q,
          language: langSelect?.value || "auto",
          is_followup: isFollowup,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Could not create slides.");
      slides = data.slides || [];
      sources = data.sources || [];
      deckTitle = data.deck_title || q;
      deckLang = data.language || "en-IN";
      checkinText = data.checkin_question || "";
      if (topicLbl) topicLbl.textContent = deckTitle;
      ttsCache.clear();
      hideProgress();
      setState("ready");
      showDeckView();
      goToSlide(0, true);
    } catch (err) {
      hideProgress();
      setState("idle", `Sorry: ${err.message}`);
      showToast(err.message);
    } finally {
      hideProgress();
      setBusy(false);
    }
  }

  async function openQuiz(timed = true) {
    if (!slides.length) return;
    stopVoice();
    deckView.classList.add("hidden");
    notesCard?.classList.add("hidden");
    quizCard.classList.remove("hidden");
    quizCard.innerHTML = window.bodhiLoaderHtml
      ? window.bodhiLoaderHtml("Preparing Quiz…", "Writing questions from your verified slides")
      : `<div class="muted-sm">Preparing quiz…</div>`;
    try {
      const resp = await fetch("/api/interactive/quiz", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, language: langSelect?.value || "auto", num_questions: 5, timed }),
      });
      const q = await resp.json();
      if (!resp.ok) throw new Error(q.detail || "Could not generate quiz.");
      renderQuiz(q);
    } catch (err) {
      quizCard.innerHTML = `<p>${esc(err.message)}</p><button class="tutor-pill-btn accent" id="tqBackBtn">← Back to Slides</button>`;
      $("tqBackBtn")?.addEventListener("click", showDeckView);
    }
  }

  function renderQuiz(quiz) {
    clearInterval(quizTimerId);
    const qs = quiz.questions || [];
    let timeLeft = quiz.timed ? qs.length * (quiz.seconds_per_q || 25) : 0;
    quizCard.innerHTML = `
      <div class="toverlay-head">
        <div>
          <span class="tslide-tag">Quiz</span>
          <h3>${esc(quiz.topic || deckTitle)}</h3>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          ${quiz.timed ? `<span class="tslide-counter" id="tqTimer">${Math.floor(timeLeft / 60)}:${String(timeLeft % 60).padStart(2, "0")}</span>` : ""}
          <button class="tutor-pill-btn" id="tqCloseBtn">← Slides</button>
        </div>
      </div>
      <div id="tqList">
        ${qs.map((item, qi) => `
          <div class="q-card" id="tqCard_${qi}" style="margin-top:12px;">
            <div class="q-title">${qi + 1}. ${renderMdInline(item.question)}</div>
            <div class="q-opts">
              ${(item.options || []).map((o, oi) => `
                <label class="q-radio">
                  <input type="radio" name="tq_${qi}" value="${oi}" />
                  <span>${renderMdInline(o)}</span>
                </label>`).join("")}
            </div>
            <div class="q-exp hidden" id="tqExp_${qi}"></div>
          </div>`).join("")}
      </div>
      <div style="margin-top:16px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
        <button class="btn-amber" id="tqSubmitBtn">Submit Quiz</button>
        <span id="tqScore" class="muted-sm"></span>
      </div>`;
    typeset(quizCard);
    $("tqCloseBtn")?.addEventListener("click", () => { clearInterval(quizTimerId); showDeckView(); });
    const submit = () => {
      clearInterval(quizTimerId);
      let correct = 0;
      qs.forEach((item, qi) => {
        const picked = quizCard.querySelector(`input[name="tq_${qi}"]:checked`);
        const val = picked ? Number(picked.value) : -1;
        const ok = val === Number(item.answer_index);
        if (ok) correct++;
        const exp = $(`tqExp_${qi}`);
        if (exp) {
          exp.classList.remove("hidden");
          exp.innerHTML = `<strong style="color:${ok ? "var(--emerald)" : "var(--rose)"};">${ok ? "Correct!" : "Review:"}</strong> ${renderMdInline(item.explanation || "")}`;
        }
      });
      const pct = qs.length ? Math.round((correct / qs.length) * 100) : 0;
      if ($("tqScore")) $("tqScore").innerHTML = `<strong style="color:${pct >= 70 ? "var(--emerald)" : "var(--amber)"};">Score: ${pct}% (${correct}/${qs.length})</strong>`;
      typeset(quizCard);
    };
    $("tqSubmitBtn")?.addEventListener("click", submit);
    if (quiz.timed) {
      quizTimerId = setInterval(() => {
        timeLeft--;
        const t = $("tqTimer");
        if (t) t.textContent = `${Math.floor(Math.max(0, timeLeft) / 60)}:${String(Math.max(0, timeLeft) % 60).padStart(2, "0")}`;
        if (timeLeft <= 0) submit();
      }, 1000);
    }
  }

  async function downloadSlides(fmt = "pdf") {
    if (!slides.length) return;
    const orig = slidesDlBtn?.textContent || "Deck PDF";
    if (slidesDlBtn) { slidesDlBtn.disabled = true; slidesDlBtn.textContent = "Preparing…"; }
    showToast(fmt === "pdf" ? "Preparing Lesson Deck PDF with MathJax…" : "Building Interactive Deck…");
    try {
      const resp = await fetch("/api/interactive/slides/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, format: fmt }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Could not export deck.");
      await downloadFile(data.download_url, data.filename || `bodhi-lesson.${fmt}`);
      showToast(`Downloaded ${data.filename}!`);
    } catch (err) {
      showToast(err.message || "Download failed.");
    } finally {
      if (slidesDlBtn) { slidesDlBtn.disabled = false; slidesDlBtn.textContent = orig; }
    }
  }

  async function openNotes() {
    if (!slides.length) return;
    stopVoice();
    deckView.classList.add("hidden");
    quizCard?.classList.add("hidden");
    notesCard.classList.remove("hidden");
    notesCard.innerHTML = window.bodhiLoaderHtml
      ? window.bodhiLoaderHtml("Generating Study Notes…", "Building MathJax PDF & HTML notes")
      : `<div class="muted-sm">Generating notes…</div>`;
    try {
      const resp = await fetch("/api/interactive/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, language: langSelect?.value || "auto" }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Could not generate notes.");
      notesCard.innerHTML = `
        <div class="toverlay-head">
          <div>
            <span class="tslide-tag">Study Notes</span>
            <h3>${esc(data.title || deckTitle)}</h3>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn-amber" id="tnDownloadPdfBtn" style="padding:7px 14px;font-size:12.5px;">Download PDF</button>
            ${data.html_url ? `<button type="button" class="tutor-pill-btn" id="tnDownloadHtmlBtn">HTML</button>` : ""}
            <button type="button" class="tutor-pill-btn" id="tnCloseBtn">← Back to Lesson</button>
          </div>
        </div>
        <div class="md-content tnotes-body">${safeHtml(window.marked ? window.marked.parse(data.markdown || "") : esc(data.markdown || "").replace(/\n/g, "<br>"))}</div>`;
      $("tnCloseBtn")?.addEventListener("click", showDeckView);
      $("tnDownloadPdfBtn")?.addEventListener("click", async () => {
        try {
          await downloadFile(data.download_url, data.filename || "bodhi-notes.pdf");
          showToast(`Downloaded ${data.filename}!`);
        } catch (err) {
          showToast(err.message || "PDF download failed.");
        }
      });
      $("tnDownloadHtmlBtn")?.addEventListener("click", async () => {
        try {
          await downloadFile(data.html_url, data.html_filename || "bodhi-notes.html");
          showToast(`Downloaded ${data.html_filename || "notes.html"}!`);
        } catch (err) {
          showToast(err.message || "HTML download failed.");
        }
      });
      typeset(notesCard);
    } catch (err) {
      notesCard.innerHTML = `<p>${esc(err.message)}</p><button class="tutor-pill-btn accent" id="tnBackBtn">← Back to Lesson</button>`;
      $("tnBackBtn")?.addEventListener("click", showDeckView);
    }
  }

  async function handlePrompt(text) {
    const t = (text || "").trim();
    if (!t) return;
    if (inputEl) inputEl.value = "";
    if (slides.length) {
      try {
        const r = await fetch("/api/interactive/intent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ session_id: sessionId, text: t }),
        });
        const d = await r.json();
        if (d.intent === "quiz") return openQuiz(d.timed !== false);
        if (d.intent === "notes") return openNotes();
        if (d.intent === "slides_export") return downloadSlides("pdf");
        if (d.intent === "followup") return startLesson(t, true);
      } catch (_) {}
    }
    return startLesson(t, false);
  }

  // ---- Voice Input (16 kHz mono WAV) ----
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
    if (mRecording) {
      mRecording = false;
      micBtn?.classList.remove("recording");
      const chunks = mChunks; mChunks = [];
      if (!chunks.length) return;
      const wav = encodeWav16k(chunks, mRate);
      if (wav.size < 6000) return;
      setState("thinking", "Transcribing…");
      const form = new FormData();
      form.append("session_id", sessionId);
      form.append("language", langSelect?.value || "auto");
      form.append("file", wav, "speech.wav");
      try {
        const resp = await fetch("/api/interactive/voice-command", { method: "POST", body: form });
        const d = await resp.json();
        if (!resp.ok) throw new Error(d.detail || "Voice failed");
        if (d.empty || !d.transcript) { showToast("Didn't catch that — try again."); return; }
        handlePrompt(d.transcript);
      } catch (err) {
        showToast(err.message);
      }
      return;
    }
    try {
      stopVoice();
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
      micBtn?.classList.add("recording");
      setState("listening", "Listening… tap mic again to send");
    } catch (_) {
      showToast("Allow microphone access to speak to Tutor.");
    }
  }

  // ---- Event Listeners ----
  sendBtn?.addEventListener("click", () => handlePrompt(inputEl?.value));
  inputEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); handlePrompt(inputEl.value); }
  });
  micBtn?.addEventListener("click", toggleMic);
  document.querySelectorAll(".tutor-chip").forEach((c) => {
    c.addEventListener("click", () => startLesson(c.dataset.topic || c.textContent, false));
  });
  prevBtn?.addEventListener("click", () => goToSlide(slideIdx - 1, false));
  nextBtn?.addEventListener("click", () => goToSlide(slideIdx + 1, false));
  playVoiceBtn?.addEventListener("click", playCurrentSlideVoice);
  quizBtn?.addEventListener("click", () => openQuiz(true));
  notesBtn?.addEventListener("click", openNotes);
  slidesDlBtn?.addEventListener("click", () => downloadSlides("pdf"));
  newBtn?.addEventListener("click", resetToHome);
  $("tutorCheckQuizBtn")?.addEventListener("click", () => openQuiz(true));
  $("tutorCheckNotesBtn")?.addEventListener("click", openNotes);
  $("tutorCheckSlidesPdfBtn")?.addEventListener("click", () => downloadSlides("pdf"));
  $("tutorCheckSlidesHtmlBtn")?.addEventListener("click", () => downloadSlides("html"));

  // Fullscreen mode
  fsBtn?.addEventListener("click", () => {
    shell.requestFullscreen?.().catch(() => {});
    shell.classList.add("is-fullscreen");
    fsBtn.classList.add("hidden");
    fsLockBar?.classList.remove("hidden");
  });
  fsExitBtn?.addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    shell.classList.remove("is-fullscreen");
    fsBtn?.classList.remove("hidden");
    fsLockBar?.classList.add("hidden");
  });
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) {
      shell.classList.remove("is-fullscreen");
      fsBtn?.classList.remove("hidden");
      fsLockBar?.classList.add("hidden");
    }
  });

  // Keyboard shortcuts inside Slide Tutor
  window.addEventListener("keydown", (e) => {
    if (!$("view-tutor")?.classList.contains("active")) return;
    if (document.activeElement?.closest("input, textarea, select")) return;
    if (!slides.length || deckView.classList.contains("hidden")) return;
    if (e.key === "ArrowRight") goToSlide(slideIdx + 1, false);
    if (e.key === "ArrowLeft") goToSlide(slideIdx - 1, false);
  });
})();
