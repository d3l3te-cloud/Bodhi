/* Bodhi Parikshan — Exam Mode AI Study Buddy (works with OR without PDF sources!) */
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let currentSpace = null;
  let currentTask = "explain"; // explain | formulas | summary | quiz | paper
  let activePack = null;
  const selectedQTypes = new Set();

  const topicInput = $("examTopicInput");
  const sourceBadge = $("examSourceBadge");
  const taskGroup = $("examTaskGroup");
  const paperOpts = $("examPaperOpts");
  const quizOpts = $("examQuizOpts");
  const marksInput = $("examMarksSelect");
  const durInput = $("examDurationSelect");
  const diffSelect = $("examDiffSelect");
  const simSelect = $("examSimSelect");
  const patternInput = $("examPatternInput");
  const includeAnsCheck = $("examIncludeAnswers");
  const quizCountSelect = $("examQuizCountSelect");
  const genBtn = $("examGenerateBtn");
  const activeSlot = $("examActiveSlot");
  const librarySlot = $("examLibrarySlot");
  const outputLang = $("outputLang");

  if (!genBtn || !activeSlot) return;

  function toast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(window.__bodhiToastTimer);
    window.__bodhiToastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
  }

  function enabledSourceIds() {
    const srcs = currentSpace?.sources || [];
    return srcs.filter((s) => s.enabled !== false).map((s) => s.id);
  }

  function refreshSourceBadge(space = currentSpace) {
    if (!sourceBadge) return;
    const ids = (space?.sources || []).filter((s) => s.enabled !== false).map((s) => s.id);
    if (ids.length) {
      sourceBadge.textContent = `Using ${ids.length} selected PDF${ids.length > 1 ? "s" : ""}`;
      sourceBadge.className = "tag-pill teal";
    } else {
      sourceBadge.textContent = "Topic / Syllabus only · No PDF needed";
      sourceBadge.className = "tag-pill amber";
    }
  }

  function renderMdWithMath(rawMd) {
    const tokens = [];
    let safe = String(rawMd || "");
    const stash = (m) => {
      const idx = tokens.length;
      tokens.push(m);
      return `@@EXM_MATH_${idx}@@`;
    };
    safe = safe.replace(/\$\$[\s\S]*?\$\$/g, stash);
    safe = safe.replace(/\\\[[\s\S]*?\\\]/g, stash);
    safe = safe.replace(/\\\([\s\S]*?\\\)/g, stash);
    safe = safe.replace(/(?<![\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)/g, stash);

    let html = window.marked ? window.marked.parse(safe, { gfm: true, breaks: true }) : esc(safe).replace(/\n/g, "<br>");
    html = html.replace(/@@EXM_MATH_(\d+)@@/g, (_, i) => tokens[Number(i)] || "");
    return html;
  }

  function typeset(el) {
    if (window.MathJax?.typesetPromise && el) {
      window.MathJax.typesetPromise([el]).catch(() => {});
    }
  }

  function setTask(task) {
    currentTask = task;
    taskGroup?.querySelectorAll(".seg").forEach((b) => b.classList.toggle("active", b.dataset.val === task));
    paperOpts?.classList.toggle("hidden", task !== "paper");
    quizOpts?.classList.toggle("hidden", task !== "quiz");
    const labels = {
      explain: "Explain Easily",
      formulas: "Get Formula Sheet",
      summary: "Get Revision Notes",
      quiz: "Start Practice Quiz",
      paper: "Generate Sample Paper",
    };
    genBtn.textContent = labels[task] || "Generate";
  }

  async function generatePack(overrideTask = null) {
    if (!currentSpace?.id) {
      toast("Open a Space in Parikshan first.");
      return;
    }
    const task = overrideTask || currentTask;
    if (overrideTask) setTask(overrideTask);

    const topic = (topicInput?.value || "").trim();
    const srcIds = enabledSourceIds();
    if (!topic && !srcIds.length) {
      toast("Enter a topic/syllabus OR upload a PDF source.");
      topicInput?.focus();
      return;
    }

    const busyLabels = {
      explain: "Breaking this topic down simply…",
      formulas: "Collecting key formulas, variables & SI units…",
      summary: "Building high-yield revision notes…",
      quiz: "Crafting exam-style MCQs…",
      paper: "Drafting your patterned question paper…",
    };
    genBtn.disabled = true;
    genBtn.textContent = "Generating…";
    document.querySelector(".exm-setup")?.classList.add("collapsed");
    activeSlot.innerHTML = `
      <div class="bodhi-loader-card" role="status" aria-live="polite" style="max-width:none;margin:8px 0;">
        <div class="bodhi-spinner"></div>
        <div class="bodhi-loader-title">Generating ${esc(task === "paper" ? "Sample Paper" : task === "formulas" ? "Formula Sheet" : task === "summary" ? "Revision Notes" : task === "quiz" ? "Practice Quiz" : "Explanation")}…</div>
        <div class="bodhi-loader-sub">${esc(busyLabels[task] || "Working on your study pack…")}</div>
        <div class="bodhi-shimmer-bars" style="max-width:420px;">
          <div class="bodhi-shimmer-bar"></div>
          <div class="bodhi-shimmer-bar short"></div>
        </div>
      </div>`;
    activeSlot.scrollIntoView({ behavior: "smooth", block: "start" });

    try {
      const resp = await fetch(`/api/spaces/${currentSpace.id}/exam/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task,
          topic_or_syllabus: topic,
          language: outputLang?.value || "en-IN",
          difficulty: diffSelect?.value || "mixed",
          marks: Number(marksInput?.value || 50),
          duration: (durInput?.value || "90 mins").trim(),
          similarity: simSelect?.value || "same_pattern_new_questions",
          pattern_notes: (patternInput?.value || "").trim(),
          question_types: Array.from(selectedQTypes),
          num_questions: Number(quizCountSelect?.value || 6),
          include_answers: includeAnsCheck ? !!includeAnsCheck.checked : true,
          source_ids: srcIds.length ? srcIds : null,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.detail || "Could not generate Exam Mode content.");
      }
      const pack = await resp.json();
      activePack = pack;
      currentSpace.artifacts = currentSpace.artifacts || {};
      currentSpace.artifacts.exam_packs = currentSpace.artifacts.exam_packs || [];
      currentSpace.artifacts.exam_packs.unshift(pack);
      renderActivePack(pack);
      renderLibrary();
      toast("Ready!");
    } catch (err) {
      activeSlot.innerHTML = `<div class="summary-card" style="border-color:rgba(251,113,133,0.45);"><p style="color:var(--rose);">${esc(err.message)}</p></div>`;
    } finally {
      genBtn.disabled = false;
      setTask(currentTask);
    }
  }

  async function exportPack(pack, fmt, triggerBtn = null) {
    if (!currentSpace?.id || !pack?.id) return;
    const origTxt = triggerBtn ? triggerBtn.textContent : "";
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = fmt === "pdf" ? "Rendering PDF…" : "Opening…";
    }
    toast(`Generating ${fmt.toUpperCase()} with MathJax…`);
    try {
      const resp = await fetch(`/api/spaces/${currentSpace.id}/exam/${pack.id}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: fmt }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || "Export failed.");
      const exp = await resp.json();
      currentSpace.artifacts = currentSpace.artifacts || {};
      currentSpace.artifacts.exports = currentSpace.artifacts.exports || [];
      currentSpace.artifacts.exports.unshift(exp);
      window.bodhiSyncExports?.(currentSpace.artifacts.exports);

      const withTok = (u) => (window.bodhiWithToken ? window.bodhiWithToken(u) : u);
      if (fmt === "html" && exp.preview_url) {
        window.open(withTok(exp.preview_url), "_blank", "noopener");
      } else if (exp.url) {
        const a = document.createElement("a");
        a.href = withTok(exp.url);
        a.download = exp.stored_name || `exam-pack.${fmt}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      toast(`${fmt.toUpperCase()} saved to Files tab!`);
    } catch (err) {
      toast(err.message || "Export failed.");
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = origTxt;
      }
    }
  }

  async function deletePack(packId) {
    if (!currentSpace?.id) return;
    const resp = await fetch(`/api/spaces/${currentSpace.id}/exam/${packId}`, { method: "DELETE" });
    if (!resp.ok) { toast("Could not delete pack."); return; }
    currentSpace.artifacts.exam_packs = (currentSpace.artifacts.exam_packs || []).filter((p) => p.id !== packId);
    if (activePack?.id === packId) {
      activePack = null;
      activeSlot.innerHTML = "";
    }
    renderLibrary();
    toast("Removed.");
  }

  function renderActivePack(pack) {
    const setup = document.querySelector(".exm-setup");
    if (!pack) {
      setup?.classList.remove("collapsed");
      activeSlot.innerHTML = "";
      return;
    }
    // Collapse setup cleanly so the generated notes/formulas/paper fill the screen!
    setup?.classList.add("collapsed");
    const taskBadge = {
      explain: "Easy Explanation",
      formulas: "Formula Sheet",
      summary: "Revision Notes",
      quiz: "Practice Quiz",
      paper: `Sample Paper · ${pack.marks || 50} marks`,
    }[pack.task] || pack.task;

    const headerHtml = `
      <div class="exm-result-head">
        <div>
          <div class="summary-meta" style="margin-bottom:6px;">
            <span class="tag-pill amber">${esc(taskBadge)}</span>
            <span class="tag-pill">${esc((pack.difficulty || "mixed").toUpperCase())}</span>
            ${(pack.source_names || []).length ? `<span class="tag-pill teal">${esc(pack.source_names.join(", "))}</span>` : `<span class="tag-pill">Topic mode</span>`}
          </div>
          <h3 class="exm-result-title">${esc(pack.title || "Exam Pack")}</h3>
        </div>
        <div class="exm-export-actions">
          <button class="tutor-pill-btn" id="exmToggleSetupBtn">+ New / Edit</button>
          <button class="tutor-pill-btn accent" id="exmBtnPdf">PDF</button>
          <button class="tutor-pill-btn accent" id="exmBtnHtml">Open HTML</button>
          <button class="tutor-pill-btn" id="exmBtnCopy">Copy</button>
        </div>
      </div>`;

    const buddyFollowups = `
      <div class="exm-followup-bar">
        <span class="muted-xs">Next with your study buddy:</span>
        ${pack.task !== "explain" ? `<button class="p-chip exm-next" data-next="explain">Explain Easily</button>` : ""}
        ${pack.task !== "formulas" ? `<button class="p-chip exm-next" data-next="formulas">Formulas</button>` : ""}
        ${pack.task !== "summary" ? `<button class="p-chip exm-next" data-next="summary">Revision Notes</button>` : ""}
        ${pack.task !== "quiz" ? `<button class="p-chip exm-next" data-next="quiz">Quiz Me</button>` : ""}
        ${pack.task !== "paper" ? `<button class="p-chip exm-next" data-next="paper">Sample Paper</button>` : ""}
      </div>`;

    if (pack.task === "quiz" && Array.isArray(pack.questions)) {
      activeSlot.innerHTML = `<div class="summary-card exm-card">${headerHtml}<div id="exmQuizHost"></div>${buddyFollowups}</div>`;
      renderInlineQuiz($("exmQuizHost"), pack.questions, pack);
    } else {
      const paperCls = pack.task === "paper" ? "exm-paper-sheet" : "";
      const metaStrip = pack.task === "paper"
        ? `<div class="exm-paper-meta"><span>Time: ${esc(pack.duration || "90 mins")}</span><span>Difficulty: ${esc(pack.difficulty || "mixed")}</span><span>Max Marks: ${esc(pack.marks || 50)}</span></div>`
        : "";
      activeSlot.innerHTML = `
        <div class="summary-card exm-card ${paperCls}">
          ${headerHtml}
          ${metaStrip}
          <div class="md-content exm-md-body">${renderMdWithMath(pack.content_md || "")}</div>
          ${buddyFollowups}
        </div>`;
    }

    $("exmToggleSetupBtn")?.addEventListener("click", () => {
      const setup = document.querySelector(".exm-setup");
      if (!setup) return;
      const nowOpen = setup.classList.toggle("collapsed");
      if (!nowOpen) {
        setup.scrollIntoView({ behavior: "smooth", block: "start" });
        topicInput?.focus();
      }
    });
    $("exmBtnPdf")?.addEventListener("click", (e) => exportPack(pack, "pdf", e.currentTarget));
    $("exmBtnHtml")?.addEventListener("click", (e) => exportPack(pack, "html", e.currentTarget));
    $("exmBtnCopy")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(pack.content_md || pack.title || "");
        toast("Copied!");
      } catch (_) {
        toast("Could not copy.");
      }
    });
    activeSlot.querySelectorAll(".exm-next").forEach((b) => {
      b.addEventListener("click", () => {
        if (!topicInput.value.trim() && pack.topic) topicInput.value = pack.topic;
        generatePack(b.dataset.next);
      });
    });
    typeset(activeSlot);
  }

  function renderInlineQuiz(host, qs, pack = null) {
    if (!host) return;
    const saved = (pack && pack.user_answers) || {};
    let userAns = { ...saved };
    let score = 0;
    const answered = new Set();
    host.innerHTML = `<div class="quiz-wrap" style="max-width:none;"><div class="quiz-score" id="exmQuizScore">Score: 0 / ${qs.length}</div><div id="exmQuizCards" style="display:flex;flex-direction:column;gap:12px;"></div><div><button class="tutor-pill-btn" id="exmQuizRetry">Retry Quiz</button></div></div>`;
    const scoreEl = $("exmQuizScore");
    const listEl = $("exmQuizCards");

    const applyPick = (qi, oi, card, opts, exp, persist = true) => {
      if (answered.has(qi)) return;
      answered.add(qi);
      const q = qs[qi];
      opts.querySelectorAll("button").forEach((btn, idx) => {
        btn.disabled = true;
        if (idx === q.answer_index) btn.classList.add("correct");
        else if (idx === oi) btn.classList.add("wrong");
      });
      if (oi === q.answer_index) score++;
      userAns[String(qi)] = oi;
      if (pack) pack.user_answers = { ...userAns };
      if (answered.size === qs.length && persist) {
        scoreEl.textContent = "Calculating results…";
        setTimeout(() => { scoreEl.textContent = `Final Score: ${score} / ${qs.length}`; }, 350);
      } else {
        scoreEl.textContent = `Score: ${score} / ${qs.length}`;
      }
      if (q.explanation) {
        exp.textContent = q.explanation;
        exp.classList.remove("hidden");
      }
      typeset(exp);
      if (persist && currentSpace?.id && pack?.id) {
        fetch(`/api/spaces/${currentSpace.id}/exam/${pack.id}/attempt`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answers: userAns }),
        }).catch(() => {});
      }
    };

    qs.forEach((q, qi) => {
      const card = document.createElement("div");
      card.className = "q-card";
      card.innerHTML = `<div class="q-title"><strong>Q${qi + 1}.</strong> ${esc(q.question)}</div><div class="q-opts"></div><div class="q-exp hidden"></div>`;
      const opts = card.querySelector(".q-opts");
      const exp = card.querySelector(".q-exp");

      (q.options || []).forEach((opt, oi) => {
        const b = document.createElement("button");
        b.className = "q-opt";
        b.textContent = `${String.fromCharCode(65 + oi)}) ${opt}`;
        b.addEventListener("click", () => applyPick(qi, oi, card, opts, exp, true));
        opts.appendChild(b);
      });
      listEl.appendChild(card);

      if (saved[String(qi)] !== undefined) {
        applyPick(qi, Number(saved[String(qi)]), card, opts, exp, false);
      }
    });

    $("exmQuizRetry")?.addEventListener("click", () => {
      if (pack) pack.user_answers = {};
      if (currentSpace?.id && pack?.id) {
        fetch(`/api/spaces/${currentSpace.id}/exam/${pack.id}/attempt`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answers: {} }),
        }).catch(() => {});
      }
      renderInlineQuiz(host, qs, pack ? { ...pack, user_answers: {} } : null);
    });
    typeset(host);
  }

  function renderLibrary() {
    const packs = (currentSpace?.artifacts?.exam_packs) || [];
    if (!packs.length) {
      librarySlot.innerHTML = "";
      return;
    }
    librarySlot.innerHTML = `
      <div class="ep-lib-head" style="margin-top:8px;"><span>Saved Exam Mode Packs</span><span class="count-pill">${packs.length}</span></div>
      <div class="exp-list" style="max-width:none;">
        ${packs
          .map(
            (p) => `
          <div class="exp-row exm-lib-row" data-id="${esc(p.id)}" style="cursor:pointer;">
            <span class="exp-badge ${p.task === "paper" ? "pdf" : p.task === "quiz" ? "csv" : p.task === "formulas" ? "docx" : "md"}">${esc(p.task)}</span>
            <div class="exp-info">
              <div class="exp-title">${esc(p.title || "Exam Pack")}</div>
              <div class="exp-meta">
                <span>${esc((p.difficulty || "mixed").toUpperCase())}</span>
                ${p.marks ? `<span>${esc(p.marks)} marks</span>` : ""}
                <span>${(p.source_names || []).length ? `${p.source_names.length} PDF` : "Topic mode"}</span>
              </div>
            </div>
            <div class="exp-actions">
              <button class="ep-del exm-del" data-del="${esc(p.id)}" title="Delete">×</button>
            </div>
          </div>`
          )
          .join("")}
      </div>`;

    librarySlot.querySelectorAll(".exm-lib-row").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest(".exm-del")) return;
        const found = packs.find((x) => x.id === row.dataset.id);
        if (found) {
          activePack = found;
          renderActivePack(found);
          activeSlot.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      });
    });
    librarySlot.querySelectorAll(".exm-del").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        deletePack(btn.dataset.del);
      });
    });
  }

  // Bind controls
  document.querySelectorAll(".exm-qt").forEach((chip) => {
    chip.addEventListener("click", () => {
      const qt = chip.dataset.qt;
      if (!qt) return;
      if (selectedQTypes.has(qt)) {
        selectedQTypes.delete(qt);
        chip.classList.remove("active");
      } else {
        selectedQTypes.add(qt);
        chip.classList.add("active");
      }
    });
  });
  taskGroup?.querySelectorAll(".seg").forEach((b) => {
    b.addEventListener("click", () => {
      setTask(b.dataset.val);
      // Expand setup cleanly whenever user picks a mode so its options & Generate button are right there!
      const setup = document.querySelector(".exm-setup");
      if (setup?.classList.contains("collapsed")) {
        setup.classList.remove("collapsed");
        setup.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });
  genBtn.addEventListener("click", () => generatePack());
  document.querySelectorAll(".exm-starter").forEach((chip) => {
    chip.addEventListener("click", () => {
      topicInput.value = chip.dataset.topic || "";
      if (chip.dataset.task) setTask(chip.dataset.task);
    });
  });

  // Expose lightweight hooks for app.js
  window.bodhiExamMode = {
    setSpace(space) {
      currentSpace = space;
      refreshSourceBadge(space);
      const packs = (space?.artifacts?.exam_packs) || [];
      activePack = packs[0] || null;
      renderActivePack(activePack);
      renderLibrary();
    },
    refreshSourceBadge,
  };

  setTask("explain");
})();
