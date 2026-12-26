/* Bodhi Phase 2 (Kaushal) + Phase 3 (Griha) + Supabase Google OAuth */
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let supabaseClient = null;
  let authToken = "";
  let currentUser = { id: "guest", name: "Guest Learner", email: "", avatar_url: "" };

  function authHeaders(extra = {}) {
    return authToken ? { ...extra, Authorization: `Bearer ${authToken}` } : { ...extra };
  }

  function showToast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(window.__bodhiToastTimer);
    window.__bodhiToastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
  }

  function renderMd(raw) {
    if (window.marked && typeof window.marked.parse === "function") {
      return window.marked.parse(String(raw || ""), { gfm: true, breaks: true });
    }
    return esc(raw).replace(/\n/g, "<br>");
  }

  function loaderHtml(title = "Loading…", sub = "Preparing your content") {
    return `
      <div class="bodhi-loader-card" role="status" aria-live="polite">
        <div class="bodhi-spinner"></div>
        <div class="bodhi-loader-title">${esc(title)}</div>
        <div class="bodhi-loader-sub">${esc(sub)}</div>
        <div class="bodhi-shimmer-bars">
          <div class="bodhi-shimmer-bar"></div>
          <div class="bodhi-shimmer-bar short"></div>
        </div>
      </div>`;
  }
  window.bodhiLoaderHtml = loaderHtml;

  // =========================================================================
  // 1. SUPABASE GOOGLE OAUTH
  // =========================================================================
  async function initAuth() {
    const msgEl = $("authStatusMsg");
    const signInBtn = $("googleSignInBtn");
    const signOutBtn = $("signOutBtn");
    const authBtn = $("authBtn");
    const gateOverlay = $("authGateOverlay");
    const gateBtn = $("gateGoogleBtn");
    const gateNote = $("authGateNote");
    if (!msgEl || !signInBtn) return;

    try {
      const status = await (await fetch("/api/auth/status")).json();
      if (!status.enabled || !status.supabase?.configured || !window.supabase) {
        gateOverlay?.classList.add("hidden");
        msgEl.innerHTML =
          "Currently running in <strong>Guest Mode</strong>. Add <code>SUPABASE_URL</code>, <code>SUPABASE_ANON_KEY</code> &amp; <code>SUPABASE_SERVICE_ROLE_KEY</code> to <code>.env</code> and enable Google Auth in Supabase.";
        signInBtn.disabled = true;
        signInBtn.textContent = "Google OAuth (Add Supabase keys)";
        loadKaushalLibrary();
        loadGrihaLibrary();
        return;
      }

      supabaseClient = window.supabase.createClient(status.supabase.url, status.supabase.anon_key);

      const triggerGoogleLogin = async () => {
        const { error } = await supabaseClient.auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo: window.location.origin },
        });
        if (error) {
          showToast(error.message);
          if (gateNote) gateNote.textContent = error.message;
        }
      };

      const applySession = async (session) => {
        if (session?.access_token) {
          authToken = session.access_token;
          const u = session.user || {};
          const meta = u.user_metadata || {};
          currentUser = {
            id: u.id,
            email: u.email || "",
            name: meta.full_name || meta.name || (u.email || "Learner").split("@")[0],
            avatar_url: meta.avatar_url || "",
          };
          authBtn.querySelector(".avatar-dot").textContent = currentUser.name.charAt(0).toUpperCase();
          authBtn.querySelector("span:last-child").textContent = currentUser.name.split(" ")[0];
          msgEl.innerHTML = `Signed in as <strong>${esc(currentUser.name)}</strong> (${esc(currentUser.email)}). Progress &amp; certificates sync to Supabase.`;
          signInBtn.classList.add("hidden");
          signOutBtn?.classList.remove("hidden");
          // Unlock mandatory auth gate!
          gateOverlay?.classList.add("hidden");
          await fetch("/api/auth/sync-profile", { method: "POST", headers: authHeaders() }).catch(() => {});
          loadKaushalLibrary();
          loadGrihaLibrary();
        } else {
          authToken = "";
          currentUser = { id: "guest", name: "Guest Learner", email: "", avatar_url: "" };
          authBtn.querySelector(".avatar-dot").textContent = "G";
          authBtn.querySelector("span:last-child").textContent = "Sign in";
          msgEl.textContent = "Google sign-in is required to access Bodhi and save your progress.";
          signInBtn.classList.remove("hidden");
          signInBtn.disabled = false;
          signInBtn.textContent = "Continue with Google";
          signOutBtn?.classList.add("hidden");
          // Enforce mandatory Google Sign-In gate!
          gateOverlay?.classList.remove("hidden");
        }
      };

      const { data } = await supabaseClient.auth.getSession();
      await applySession(data?.session || null);
      supabaseClient.auth.onAuthStateChange((_ev, session) => applySession(session));

      signInBtn.addEventListener("click", triggerGoogleLogin);
      gateBtn?.addEventListener("click", triggerGoogleLogin);

      signOutBtn?.addEventListener("click", async () => {
        await supabaseClient.auth.signOut();
        $("authModal")?.classList.add("hidden");
        showToast("Signed out");
      });
    } catch (_) {}
  }

  // =========================================================================
  // 2. KAUSHAL (Technology & Skills — Caching + 70% Lock + Certificate)
  // =========================================================================
  let kStack = null;
  let kProgress = { passed_modules: [], quiz_scores: {}, final_test_score: null };
  let kActiveIdx = 0; // 0..N-1 for modules, "final" for final test

  async function loadKaushalLibrary() {
    const grid = $("kaushalCachedGrid");
    const countEl = $("kaushalCacheCount");
    if (!grid) return;
    try {
      const data = await (await fetch("/api/kaushal/stacks", { headers: authHeaders() })).json();
      const stacks = data.stacks || [];
      countEl.textContent = String(stacks.length);
      if (!stacks.length) {
        grid.innerHTML = `<div class="muted-sm">No cached stacks yet. Pick one above to generate the first course!</div>`;
        return;
      }
      grid.innerHTML = stacks
        .map(
          (s) => `
        <button class="cached-card" data-slug="${esc(s.slug)}">
          <div class="cached-card-top">
            <span class="tag-pill teal">${esc(s.level)}</span>
            <span class="muted-xs">${s.module_count} modules · 0 tokens</span>
          </div>
          <h4>${esc(s.title)}</h4>
          <p class="muted-xs">${esc(s.description || "Structured modules, quizzes & certificate")}</p>
        </button>`
        )
        .join("");
      grid.querySelectorAll(".cached-card").forEach((btn) => {
        btn.addEventListener("click", () => openKaushalStack(btn.dataset.slug));
      });
    } catch (_) {}
  }

  async function generateKaushalStack() {
    const name = $("kaushalStackInput")?.value.trim();
    const level = $("kaushalLevelSelect")?.value || "beginner";
    if (!name) {
      $("kaushalStackInput")?.focus();
      return;
    }
    const btn = $("kaushalGenerateBtn");
    btn.disabled = true;
    btn.textContent = "Checking cache / building…";
    try {
      const resp = await fetch("/api/kaushal/stacks", {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ stack_name: name, level, language: $("outputLang")?.value || "en-IN" }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Could not load skill stack");
      kStack = data.stack;
      kProgress = data.progress || { passed_modules: [], quiz_scores: {}, final_test_score: null };
      kActiveIdx = 0;
      showToast(kStack.cached ? "Loaded from cache (0 tokens used)!" : "Course generated & cached!");
      renderKaushalCourse();
      loadKaushalLibrary();
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Start Learning →";
    }
  }

  async function openKaushalStack(slug) {
    try {
      const resp = await fetch(`/api/kaushal/stacks/${encodeURIComponent(slug)}`, { headers: authHeaders() });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Not found");
      kStack = data.stack;
      kProgress = data.progress || { passed_modules: [], quiz_scores: {}, final_test_score: null };
      kActiveIdx = 0;
      renderKaushalCourse();
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderKaushalCourse() {
    if (!kStack) return;
    $("kaushalPicker")?.classList.add("hidden");
    $("kaushalLibraryWrap")?.classList.add("hidden");
    $("kaushalCourseView")?.classList.remove("hidden");

    $("kCourseTitle").textContent = kStack.title;
    $("kCourseDesc").textContent = kStack.description || "";
    $("kCacheBadge").textContent = kStack.cached ? "Loaded from cache · 0 tokens" : "Generated & saved to cache";

    const mods = kStack.modules || [];
    const passedSet = new Set((kProgress.passed_modules || []).map(Number));
    const rail = $("kModuleRail");
    const allPassed = mods.length > 0 && mods.every((_, i) => passedSet.has(i));

    rail.innerHTML =
      mods
        .map((m, i) => {
          const unlocked = i === 0 || passedSet.has(i - 1);
          const done = passedSet.has(i);
          const best = kProgress.quiz_scores?.[String(i)];
          return `
        <button class="k-mod-btn ${kActiveIdx === i ? "active" : ""} ${done ? "done" : ""} ${unlocked ? "" : "locked"}"
          data-idx="${i}" ${unlocked ? "" : "disabled"}>
          <span class="k-mod-status">${done ? "✓" : unlocked ? i + 1 : "🔒"}</span>
          <span class="k-mod-meta">
            <strong>${esc(m.title)}</strong>
            <small>${best != null ? `Best: ${best}%` : unlocked ? "Pass: 70%" : "Locked"}</small>
          </span>
        </button>`;
        })
        .join("") +
      `<button class="k-mod-btn ${kActiveIdx === "final" ? "active" : ""} ${allPassed ? "" : "locked"}" data-idx="final" ${allPassed ? "" : "disabled"}>
        <span class="k-mod-status">${kProgress.final_test_score >= 70 ? "🎓" : allPassed ? "★" : "🔒"}</span>
        <span class="k-mod-meta"><strong>Final Test &amp; Certificate</strong><small>${allPassed ? "Pass: 70%" : "Finish all modules"}</small></span>
      </button>`;

    rail.querySelectorAll(".k-mod-btn:not(:disabled)").forEach((b) => {
      b.addEventListener("click", () => {
        kActiveIdx = b.dataset.idx === "final" ? "final" : Number(b.dataset.idx);
        renderKaushalCourse();
      });
    });

    if (kActiveIdx === "final") renderKaushalFinal();
    else renderKaushalModule(mods[kActiveIdx], kActiveIdx);
  }

  function renderKaushalModule(mod, idx) {
    const main = $("kModuleContent");
    if (!mod || !main) return;

    // Lazy-load full lesson & quiz on demand if only the outline is stored
    if (!mod.loaded || !mod.theory) {
      main.innerHTML = loaderHtml(
        `Loading Module ${idx + 1}: ${mod.title}`,
        "Generating lesson & quiz once — future learners get it instantly!"
      );
      fetch(`/api/kaushal/stacks/${encodeURIComponent(kStack.slug)}/modules/${idx}/generate`, {
        method: "POST",
        headers: authHeaders(),
      })
        .then(async (resp) => {
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.detail || "Could not load module");
          kStack.modules[idx] = data.module;
          if (kActiveIdx === idx) renderKaushalModule(data.module, idx);
        })
        .catch((err) => {
          main.innerHTML = `<div class="safety-stop-card"><div class="safety-stop-head">Could not load module</div><p>${esc(err.message)}</p><button class="btn-amber" id="kRetryModBtn">Retry</button></div>`;
          $("kRetryModBtn")?.addEventListener("click", () => renderKaushalModule(mod, idx));
        });
      return;
    }

    const quiz = mod.quiz || [];
    main.innerHTML = `
      <div class="k-lesson-card">
        <span class="tag-pill teal">Module ${idx + 1}</span>
        <h2>${esc(mod.title)}</h2>
        ${mod.objective ? `<p class="k-objective"><strong>Objective:</strong> ${esc(mod.objective)}</p>` : ""}
        <div class="k-theory md-content">${renderMd(mod.theory)}</div>
        ${mod.example ? `<div class="k-example"><h4>Example</h4><pre><code>${esc(mod.example)}</code></pre></div>` : ""}
        ${mod.practice_task ? `<div class="k-practice"><h4>Practice Task</h4><p>${esc(mod.practice_task)}</p></div>` : ""}
      </div>
      <div class="k-quiz-card">
        <h3>Module Quiz (Score 70%+ to unlock next module)</h3>
        <div id="kQuizQuestions">
          ${quiz
            .map(
              (q, qi) => `
            <div class="q-card" style="margin-top:12px;">
              <div class="q-title">${qi + 1}. ${esc(q.question)}</div>
              <div class="q-opts">
                ${(q.options || [])
                  .map(
                    (o, oi) =>
                      `<label class="q-radio"><input type="radio" name="kq_${qi}" value="${oi}" /> <span>${esc(o)}</span></label>`
                  )
                  .join("")}
              </div>
              <div class="q-exp hidden" id="kqExp_${qi}"></div>
            </div>`
            )
            .join("")}
        </div>
        <div style="margin-top:16px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
          <button class="btn-amber" id="kSubmitQuizBtn">Submit Quiz</button>
          <span id="kQuizResult" class="muted-sm"></span>
        </div>
      </div>`;

    $("kSubmitQuizBtn")?.addEventListener("click", async () => {
      const answers = quiz.map((_, qi) => {
        const picked = main.querySelector(`input[name="kq_${qi}"]:checked`);
        return picked ? Number(picked.value) : -1;
      });
      const resp = await fetch(`/api/kaushal/stacks/${encodeURIComponent(kStack.slug)}/quiz`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ module_index: idx, answers }),
      });
      const res = await resp.json();
      if (!resp.ok) {
        showToast(res.detail || "Could not submit quiz");
        return;
      }
      kProgress = res.progress;
      (res.results || []).forEach((r) => {
        const exp = $(`kqExp_${r.question_index}`);
        if (exp) {
          exp.classList.remove("hidden");
          exp.innerHTML = `<strong style="color:${r.is_correct ? "var(--emerald)" : "var(--rose)"};">${r.is_correct ? "Correct!" : "Review:"}</strong> ${esc(r.explanation)}`;
        }
      });
      $("kQuizResult").innerHTML = `<strong style="color:${res.passed ? "var(--emerald)" : "var(--rose)"};">Score: ${res.score}% (${res.correct}/${res.total}) — ${res.passed ? "Passed! Next module unlocked." : "Need 70% to pass. Try again!"}</strong>`;
      if (res.passed) {
        showToast(`Passed Module ${idx + 1} (${res.score}%)!`);
        // Re-render rail to unlock next module
        const rail = $("kModuleRail");
        const mods = kStack.modules || [];
        const passedSet = new Set((kProgress.passed_modules || []).map(Number));
        const allPassed = mods.every((_, i) => passedSet.has(i));
        rail.querySelectorAll(".k-mod-btn").forEach((b) => {
          const id = b.dataset.idx;
          if (id === "final") {
            b.disabled = !allPassed;
            b.classList.toggle("locked", !allPassed);
          } else {
            const mi = Number(id);
            const unl = mi === 0 || passedSet.has(mi - 1);
            b.disabled = !unl;
            b.classList.toggle("locked", !unl);
            b.classList.toggle("done", passedSet.has(mi));
          }
        });
      }
    });
  }

  function renderKaushalFinal() {
    const main = $("kModuleContent");
    const questions = kStack.final_test || [];
    if (!questions.length) {
      main.innerHTML = loaderHtml(
        "Preparing Final Assessment…",
        "Building 6 questions across all modules (cached for future learners)."
      );
      fetch(`/api/kaushal/stacks/${encodeURIComponent(kStack.slug)}/final/generate`, {
        method: "POST",
        headers: authHeaders(),
      })
        .then(async (resp) => {
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.detail || "Could not load final test");
          kStack.final_test = data.final_test || [];
          if (kActiveIdx === "final") renderKaushalFinal();
        })
        .catch((err) => {
          main.innerHTML = `<div class="safety-stop-card"><div class="safety-stop-head">Could not load final test</div><p>${esc(err.message)}</p><button class="btn-amber" id="kRetryFinalBtn">Retry</button></div>`;
          $("kRetryFinalBtn")?.addEventListener("click", renderKaushalFinal);
        });
      return;
    }
    main.innerHTML = `
      <div class="k-quiz-card">
        <span class="tag-pill amber">Final Assessment</span>
        <h2 style="margin-top:6px;">${esc(kStack.title)} — Final Test</h2>
        <p class="muted-sm">Score 70% or higher to receive your verifiable basics certificate.</p>
        <div class="field-stack" style="margin-top:12px;max-width:340px;">
          <label class="field-lbl">Name on certificate</label>
          <input type="text" id="kLearnerName" class="text-input" value="${esc(currentUser.name || "Learner")}" maxlength="80" />
        </div>
        ${questions
          .map(
            (q, qi) => `
          <div class="q-card" style="margin-top:12px;">
            <div class="q-title">${qi + 1}. ${esc(q.question)}</div>
            <div class="q-opts">
              ${(q.options || [])
                .map((o, oi) => `<label class="q-radio"><input type="radio" name="kf_${qi}" value="${oi}" /> <span>${esc(o)}</span></label>`)
                .join("")}
            </div>
          </div>`
          )
          .join("")}
        <div style="margin-top:16px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
          <button class="btn-amber" id="kSubmitFinalBtn">Submit Final Test</button>
          <span id="kFinalResult" class="muted-sm"></span>
        </div>
        <div id="kCertSlot" style="margin-top:18px;"></div>
      </div>`;

    $("kSubmitFinalBtn")?.addEventListener("click", async () => {
      const answers = questions.map((_, qi) => {
        const picked = main.querySelector(`input[name="kf_${qi}"]:checked`);
        return picked ? Number(picked.value) : -1;
      });
      const learner_name = $("kLearnerName")?.value.trim() || "Learner";
      const resp = await fetch(`/api/kaushal/stacks/${encodeURIComponent(kStack.slug)}/final`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ answers, learner_name }),
      });
      const res = await resp.json();
      if (!resp.ok) {
        showToast(res.detail || "Could not submit final test");
        return;
      }
      kProgress = res.progress;
      $("kFinalResult").innerHTML = `<strong style="color:${res.passed ? "var(--emerald)" : "var(--rose)"};">Score: ${res.score}% (${res.correct}/${res.total})</strong>`;
      if (res.certificate) {
        const c = res.certificate;
        $("kCertSlot").innerHTML = `
          <div class="cert-card">
            <div class="cert-eyebrow">BODHI · कौशल · CERTIFICATE OF COMPLETION</div>
            <h2>${esc(c.learner_name)}</h2>
            <p>successfully completed the basics track for</p>
            <h3>${esc(c.stack_title)}</h3>
            <div class="cert-meta">
              <span>Score: <strong>${c.score}%</strong></span>
              <span>ID: <code>${esc(c.cert_id)}</code></span>
              <span>Date: ${new Date(c.issued_at).toLocaleDateString()}</span>
            </div>
            <p class="cert-disclaimer">${esc(c.disclaimer)}</p>
            <button class="ghost-btn" onclick="window.print()" style="margin-top:10px;">Print / Save Certificate</button>
          </div>`;
        showToast("Certificate issued!");
      } else {
        showToast("Need 70% to earn the certificate. Review and retry!");
      }
    });
  }

  // =========================================================================
  // 3. GRIHA (ANY Everyday Task — Flowchart + Visual Step Cards + Safety Gate)
  // =========================================================================
  let grihaType = "general";
  let activeTimerId = null;

  const VISUAL_ICONS = {
    spice: "🫚",
    boil: "♨️",
    simmer: "🍲",
    pour: "🫗",
    serve: "☕",
    unplug: "🔌",
    clean: "🧽",
    timer: "⏱️",
    check: "✅",
    prep: "🥣",
    fold: "👕",
    organize: "🗂️",
    plant: "🌱",
    water: "💧",
    measure: "📏",
    cut: "✂️",
    mix: "🥄",
    wash: "🫧",
    dry: "🧻",
    tools: "🧰",
    desk: "🖥️",
    budget: "💰",
    note: "📝",
    brush: "🧹",
  };

  function buildStepIllustrationSvg(step, totalSteps) {
    const num = Number(step.step_number || 1);
    const pct = Math.round((num / Math.max(1, totalSteps)) * 100);
    const emoji = VISUAL_ICONS[step.visual_cue] || "✨";
    const caption = esc((step.action_caption || step.title || `Step ${num}`).slice(0, 34));
    const tags = (step.scene_tags || []).slice(0, 2).map((t) => `<span class="scene-tag">${esc(t)}</span>`).join("");
    return `
      <div class="step-illus-box" aria-label="Step ${num} visual illustration">
        <div class="step-illus-top">
          <span class="step-illus-badge">STEP ${num}</span>
          <span class="step-illus-pct">${pct}%</span>
        </div>
        <div class="step-illus-canvas">
          <div class="step-illus-ring"></div>
          <div class="step-illus-emoji">${emoji}</div>
        </div>
        <div class="step-illus-caption">${caption}</div>
        ${tags ? `<div class="step-illus-tags">${tags}</div>` : ""}
      </div>`;
  }

  function buildFlowchartHtml(guide) {
    const flow = guide.flowchart || [];
    if (!flow.length) return "";
    return `
      <div class="flowchart-wrap">
        <div class="flowchart-head">Stepwise Flowchart <span class="muted-xs">(click any step to jump)</span></div>
        <div class="flowchart-strip">
          ${flow
            .map((node, i) => {
              const cls = node.kind === "start" ? "start" : node.kind === "end" ? "end" : "step";
              const arrow = i < flow.length - 1 ? `<span class="flow-arrow" aria-hidden="true">→</span>` : "";
              const targetAttr = node.step_number ? `data-jump-step="${node.step_number}"` : "";
              return `<button type="button" class="flow-node ${cls}" ${targetAttr}>
                <strong>${esc(node.label)}</strong>
                ${node.note ? `<small>${esc(node.note)}</small>` : ""}
              </button>${arrow}`;
            })
            .join("")}
        </div>
      </div>`;
  }

  async function loadGrihaLibrary() {
    const grid = $("grihaCachedGrid");
    const countEl = $("grihaCacheCount");
    if (!grid) return;
    try {
      const resp = await fetch("/api/griha/guides", { headers: authHeaders() });
      if (!resp.ok) return;
      const data = await resp.json();
      const guides = data.guides || [];
      countEl.textContent = String(guides.length);
      grid.innerHTML = guides
        .map(
          (g) => `
        <button class="cached-card" data-slug="${esc(g.slug)}">
          <div class="cached-card-top">
            <span class="tag-pill ${g.reviewed ? "amber" : "teal"}">${g.reviewed ? "Reviewed" : "Cached"}</span>
            <span class="muted-xs">${esc(g.task_type)} · 0 tokens</span>
          </div>
          <h4>${esc(g.title)}</h4>
        </button>`
        )
        .join("");
      grid.querySelectorAll(".cached-card").forEach((b) => {
        b.addEventListener("click", async () => {
          const r2 = await fetch(`/api/griha/guides/${encodeURIComponent(b.dataset.slug)}`, { headers: authHeaders() });
          const res = await r2.json();
          if (r2.ok && res.guide) renderGrihaGuide(res.guide);
        });
      });
    } catch (_) {}
  }

  async function submitGrihaRequest() {
    const task_name = $("grihaTaskInput")?.value.trim();
    if (!task_name) {
      $("grihaTaskInput")?.focus();
      return;
    }
    const details = $("grihaDetailsInput")?.value.trim() || "";
    const hazard_flags = Array.from(document.querySelectorAll("#grihaHazardRow input:checked")).map((i) => i.value);
    const btn = $("grihaGenerateBtn");
    const box = $("grihaResultView");
    btn.disabled = true;
    btn.textContent = "Checking safety…";
    if (box) {
      box.classList.remove("hidden");
      box.innerHTML = loaderHtml("Checking safety & preparing guide…", "Running pre-flight safety check first");
    }
    try {
      const resp = await fetch("/api/griha/guides", {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          task_type: grihaType,
          task_name,
          details,
          hazard_flags,
          language: $("outputLang")?.value || "en-IN",
        }),
      });
      const res = await resp.json();
      if (!resp.ok) throw new Error(res.detail || "Could not check task");
      if (res.refused) {
        renderGrihaRefusal(res.safety);
      } else if (res.guide) {
        showToast(res.cached ? "Loaded from cache (0 tokens used)!" : "Guide generated & cached!");
        renderGrihaGuide(res.guide);
        loadGrihaLibrary();
      }
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Check & Get Guide →";
    }
  }

  function renderGrihaRefusal(safety) {
    const box = $("grihaResultView");
    box.classList.remove("hidden");
    box.innerHTML = `
      <div class="safety-stop-card">
        <div class="safety-stop-head">🛑 STOP — Call a Professional</div>
        <p>For your safety, Bodhi does <strong>not</strong> provide repair steps for electrical hazards, internal appliance repairs, or anything involving sparks, burning smells, water, or shock.</p>
        <ul>${(safety.reasons || []).map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
        <div class="safety-advice">
          <strong>What to do instead:</strong>
          <ul>${(safety.advice || []).map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
        </div>
      </div>`;
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function renderGrihaGuide(guide) {
    clearInterval(activeTimerId);
    const box = $("grihaResultView");
    box.classList.remove("hidden");
    const warnings = guide.warnings || [];
    const allergies = guide.allergy_notes || [];
    const items = guide.tools_or_ingredients || [];
    const steps = guide.steps || [];

    box.innerHTML = `
      <div class="guide-card">
        <div class="guide-head">
          <div>
            <span class="tag-pill ${guide.reviewed ? "amber" : "teal"}">${guide.reviewed ? "Reviewed Guide" : "AI Draft · Unreviewed"}</span>
            <span class="tag-pill" style="margin-left:6px;">${esc(guide.estimated_time || "15 min")}</span>
            <h2 style="margin-top:8px;">${esc(guide.title)}</h2>
            <p class="muted-sm">${esc(guide.summary || "")}</p>
          </div>
          <span class="muted-xs">${guide.cached ? "Cached · 0 tokens" : "Saved to cache"}</span>
        </div>

        ${warnings.length || allergies.length ? `
          <div class="warn-banner">
            <strong>⚠️ Read Before Step 1:</strong>
            <ul>
              ${warnings.map((w) => `<li>${esc(w)}</li>`).join("")}
              ${allergies.map((a) => `<li><em>Allergy note:</em> ${esc(a)}</li>`).join("")}
            </ul>
          </div>` : ""}

        ${items.length ? `
          <div class="guide-items">
            <h4>${guide.task_type === "repair" ? "Tools Needed" : "Ingredients & Tools"}</h4>
            <div class="items-pills">${items.map((x) => `<span class="item-pill">${esc(x)}</span>`).join("")}</div>
          </div>` : ""}

        ${buildFlowchartHtml(guide)}

        <div class="steps-list">
          ${steps
            .map(
              (st) => `
            <div class="step-row" id="gStepCard_${st.step_number}">
              ${buildStepIllustrationSvg(st, steps.length)}
              <div class="step-body">
                <div class="step-title-row">
                  <label class="step-check-lbl">
                    <input type="checkbox" class="g-step-check" data-step="${st.step_number}" />
                    <strong>Step ${st.step_number}: ${esc(st.title)}</strong>
                  </label>
                  ${st.timer_seconds > 0 ? `<button class="timer-btn" data-sec="${st.timer_seconds}">⏱ ${Math.ceil(st.timer_seconds / 60)}m</button>` : ""}
                </div>
                <p>${esc(st.instruction)}</p>
                ${st.youtube_search_url ? `<a class="yt-link" href="${esc(st.youtube_search_url)}" target="_blank" rel="noopener">▶ Watch related videos on YouTube ↗</a>` : ""}
              </div>
            </div>`
            )
            .join("")}
        </div>

        <div class="guide-save-bar">
          <input type="text" id="gFeedbackInput" class="text-input mod-grow" placeholder="Optional feedback (e.g., easy to follow, swapped milk for oat milk…)" maxlength="300" />
          <button class="btn-amber" id="gSaveProgressBtn">Save Progress</button>
        </div>
      </div>`;

    box.querySelectorAll(".flow-node[data-jump-step]").forEach((fn) => {
      fn.addEventListener("click", () => {
        const target = $(`gStepCard_${fn.dataset.jumpStep}`);
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
          target.classList.add("step-highlight");
          setTimeout(() => target.classList.remove("step-highlight"), 1200);
        }
      });
    });

    box.querySelectorAll(".timer-btn").forEach((tb) => {
      tb.addEventListener("click", () => {
        clearInterval(activeTimerId);
        let left = Number(tb.dataset.sec || 60);
        const tick = () => {
          const m = Math.floor(left / 60);
          const s = left % 60;
          tb.textContent = left > 0 ? `⏱ ${m}:${String(s).padStart(2, "0")}` : "✓ Done!";
          if (left <= 0) {
            clearInterval(activeTimerId);
            showToast("Timer complete!");
          }
          left -= 1;
        };
        tick();
        activeTimerId = setInterval(tick, 1000);
      });
    });

    $("gSaveProgressBtn")?.addEventListener("click", async () => {
      const checked_steps = Array.from(box.querySelectorAll(".g-step-check:checked")).map((c) => Number(c.dataset.step));
      const completed = checked_steps.length === steps.length && steps.length > 0;
      const feedback = $("gFeedbackInput")?.value.trim() || "";
      await fetch(`/api/griha/guides/${encodeURIComponent(guide.slug)}/progress`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ checked_steps, completed, feedback }),
      });
      showToast(completed ? "Task completed & saved!" : "Progress saved!");
    });

    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  // ---- Wire DOM on load ----
  document.addEventListener("DOMContentLoaded", () => {
    initAuth();

    $("kaushalGenerateBtn")?.addEventListener("click", generateKaushalStack);
    $("kaushalStackInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") generateKaushalStack();
    });
    document.querySelectorAll(".k-chip").forEach((c) => {
      c.addEventListener("click", () => {
        $("kaushalStackInput").value = c.dataset.stack;
        generateKaushalStack();
      });
    });
    $("kBackToLibraryBtn")?.addEventListener("click", () => {
      $("kaushalCourseView")?.classList.add("hidden");
      $("kaushalPicker")?.classList.remove("hidden");
      $("kaushalLibraryWrap")?.classList.remove("hidden");
    });

    document.querySelectorAll("#grihaTypeGroup .seg").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll("#grihaTypeGroup .seg").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        grihaType = b.dataset.val;
        $("grihaHazardRow")?.classList.toggle("hidden", grihaType !== "repair");
        $("grihaTaskInput").placeholder =
          grihaType === "repair"
            ? "Describe safe household fix (e.g., Descale electric kettle, Clean fan blades)…"
            : grihaType === "recipe"
              ? "Name a dish (e.g., Masala Chai, Poha, Dal Tadka)…"
              : "Ask for ANY task (e.g., Organize my study desk, Plant a sapling, Fold a shirt…)";
      });
    });
    $("grihaGenerateBtn")?.addEventListener("click", submitGrihaRequest);
    $("grihaTaskInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") submitGrihaRequest();
    });
    document.querySelectorAll(".g-chip").forEach((c) => {
      c.addEventListener("click", () => {
        grihaType = c.dataset.type;
        document.querySelectorAll("#grihaTypeGroup .seg").forEach((x) => x.classList.toggle("active", x.dataset.val === grihaType));
        $("grihaHazardRow")?.classList.toggle("hidden", grihaType !== "repair");
        $("grihaTaskInput").value = c.dataset.task;
        submitGrihaRequest();
      });
    });
  });
})();
