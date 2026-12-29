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

  window.bodhiOpenKaushalStack = openKaushalStack;

  // Attach credentials to API fetches without exposing tokens in URLs.
  const _origFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const requestUrl = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    const url = new URL(requestUrl, window.location.href);
    if (url.origin === window.location.origin && url.pathname.startsWith("/api/") && authToken) {
      const sourceHeaders = init.headers || (input instanceof Request ? input.headers : undefined);
      const headers = new Headers(sourceHeaders);
      if (!headers.has("Authorization")) headers.set("Authorization", `Bearer ${authToken}`);
      const response = await _origFetch(input, { ...init, headers });
      const warning = response.headers.get("X-Bodhi-Safety-Warning");
      if (warning) {
        window.dispatchEvent(new CustomEvent("bodhi:safety-warning", {
          detail: decodeURIComponent(warning),
        }));
      }
      return response;
    }
    return _origFetch(input, init);
  };

  window.bodhiAuthToken = () => authToken || "";
  let _resolveAuthReady = () => {};
  window.bodhiAuthReady = new Promise((res) => { _resolveAuthReady = res; });

  function showToast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(window.__bodhiToastTimer);
    window.__bodhiToastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
  }
  window.addEventListener("bodhi:safety-warning", (event) => {
    showToast(event.detail || "Please follow the safety guidance carefully.");
  });

  function renderMd(raw) {
    return window.bodhiRenderMarkdown(raw);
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
        if (status.guest_allowed || window.location.pathname.startsWith("/share/")) {
          gateOverlay?.classList.add("hidden");
          msgEl.innerHTML =
            "Currently running in <strong>Guest Mode</strong>. Add <code>SUPABASE_URL</code>, <code>SUPABASE_ANON_KEY</code> &amp; <code>SUPABASE_SERVICE_ROLE_KEY</code> to <code>.env</code> and enable Google Auth in Supabase.";
          signInBtn.disabled = true;
          signInBtn.textContent = "Google OAuth (Add Supabase keys)";
          loadKaushalLibrary();
          loadGrihaLibrary();
        } else {
          gateOverlay?.classList.remove("hidden");
          if (gateNote) gateNote.textContent = "Authentication is not configured. Contact the Bodhi administrator.";
          signInBtn.disabled = true;
          signInBtn.textContent = "Google sign-in unavailable";
        }
        _resolveAuthReady();
        return;
      }

      supabaseClient = window.supabase.createClient(status.supabase.url, status.supabase.anon_key);

      const triggerGoogleLogin = async () => {
        try {
          if (window.location.pathname !== "/" && !window.location.pathname.startsWith("/share/")) {
            sessionStorage.setItem("bodhi_post_auth_path", window.location.pathname + window.location.search);
          }
        } catch (_) {}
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
        const modalEmailWrap = $("modalEmailWrap");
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
          if ($("homeGreetingName")) $("homeGreetingName").textContent = currentUser.name.split(" ")[0];
          msgEl.innerHTML = `Signed in as <strong>${esc(currentUser.name)}</strong> (${esc(currentUser.email)}). Progress &amp; certificates sync to Supabase.`;
          signInBtn.classList.add("hidden");
          modalEmailWrap?.classList.add("hidden");
          signOutBtn?.classList.remove("hidden");
          gateOverlay?.classList.add("hidden");
          await fetch("/api/auth/sync-profile", { method: "POST", headers: authHeaders() }).catch(() => {});
          loadKaushalLibrary();
          loadGrihaLibrary();
          try {
            const savedPath = sessionStorage.getItem("bodhi_post_auth_path");
            if (savedPath && window.location.pathname === "/") {
              sessionStorage.removeItem("bodhi_post_auth_path");
              window.history.replaceState({}, "", savedPath);
            }
          } catch (_) {}
        } else {
          authToken = "";
          currentUser = { id: "guest", name: "Guest Learner", email: "", avatar_url: "" };
          authBtn.querySelector(".avatar-dot").textContent = "G";
          authBtn.querySelector("span:last-child").textContent = "Sign in";
          if ($("homeGreetingName")) $("homeGreetingName").textContent = "Learner";
          msgEl.textContent = "Sign in with email & password or Google to access Bodhi and save your progress.";
          signInBtn.classList.remove("hidden");
          signInBtn.disabled = false;
          signInBtn.textContent = "Continue with Google";
          modalEmailWrap?.classList.remove("hidden");
          signOutBtn?.classList.add("hidden");
          if (window.location.pathname.startsWith("/share/")) {
            gateOverlay?.classList.add("hidden");
          } else {
            gateOverlay?.classList.remove("hidden");
          }
        }
      };

      const wireEmailAuth = (prefix) => {
        let mode = "signin";
        const tabIn = $(`${prefix}TabSignIn`);
        const tabUp = $(`${prefix}TabSignUp`);
        const form = $(`${prefix}EmailForm`);
        const nameEl = $(`${prefix}NameInput`);
        const emailEl = $(`${prefix}EmailInput`);
        const passEl = $(`${prefix}PasswordInput`);
        const submitBtn = $(`${prefix}EmailSubmitBtn`);
        const fbEl = $(`${prefix}Feedback`);
        if (!form || !emailEl || !passEl || !submitBtn) return;

        const showFb = (msg, isOk = false) => {
          if (!fbEl) return;
          fbEl.textContent = msg;
          fbEl.classList.remove("hidden", "ok", "err");
          fbEl.classList.add(isOk ? "ok" : "err");
        };
        const setMode = (next) => {
          mode = next;
          tabIn?.classList.toggle("active", mode === "signin");
          tabUp?.classList.toggle("active", mode === "signup");
          nameEl?.classList.toggle("hidden", mode !== "signup");
          submitBtn.textContent = mode === "signup" ? "Create Account" : "Sign in with Email";
          passEl.setAttribute("autocomplete", mode === "signup" ? "new-password" : "current-password");
          fbEl?.classList.add("hidden");
        };
        tabIn?.addEventListener("click", () => setMode("signin"));
        tabUp?.addEventListener("click", () => setMode("signup"));

        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          fbEl?.classList.add("hidden");
          const email = emailEl.value.trim();
          const password = passEl.value;
          const fullName = (nameEl?.value || "").trim();
          if (!email || !email.includes("@")) { showFb("Please enter a valid email address."); return; }
          if (!password || password.length < 6) { showFb("Password must be at least 6 characters."); return; }

          const orig = submitBtn.textContent;
          submitBtn.disabled = true;
          submitBtn.textContent = mode === "signup" ? "Creating account…" : "Signing in…";
          try {
            if (mode === "signup") {
              const { data, error } = await supabaseClient.auth.signUp({
                email,
                password,
                options: {
                  data: fullName ? { full_name: fullName } : {},
                  emailRedirectTo: window.location.origin,
                },
              });
              if (error) throw error;
              if (data?.session) {
                $("authModal")?.classList.add("hidden");
                showToast("Account created & signed in!");
              } else {
                showFb("Account created! Check your email to confirm, then sign in.", true);
              }
            } else {
              const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
              if (error) throw error;
              $("authModal")?.classList.add("hidden");
              showToast("Signed in!");
            }
          } catch (err) {
            showFb(err?.message || "Authentication failed. Please try again.");
          } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = orig;
          }
        });
      };

      wireEmailAuth("gate");
      wireEmailAuth("modal");
      document.querySelectorAll("[data-toggle-pass]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const inp = $(btn.dataset.togglePass);
          if (!inp) return;
          const showing = inp.type === "text";
          inp.type = showing ? "password" : "text";
          btn.textContent = showing ? "Show" : "Hide";
        });
      });

      const { data } = await supabaseClient.auth.getSession();
      await applySession(data?.session || null);
      _resolveAuthReady();
      supabaseClient.auth.onAuthStateChange((_ev, session) => applySession(session));

      signInBtn.addEventListener("click", triggerGoogleLogin);
      gateBtn?.addEventListener("click", triggerGoogleLogin);

      signOutBtn?.addEventListener("click", async () => {
        await supabaseClient.auth.signOut();
        $("authModal")?.classList.add("hidden");
        showToast("Signed out");
      });
    } catch (_) {
      _resolveAuthReady();
    }
  }

  // =========================================================================
  // 2. KAUSHAL (Technology & Skills — Caching + 70% Lock + Certificate)
  // =========================================================================
  let kStack = null;
  let kProgress = { passed_modules: [], quiz_scores: {}, final_test_score: null };
  let kActiveIdx = 0; // 0..N-1 for modules, "final" for final test

  function rememberKaushalActivity() {
    if (!kStack) return;
    const total = Math.max(1, Number(kStack.module_count || kStack.modules?.length || 5));
    const done = Array.isArray(kProgress.passed_modules) ? kProgress.passed_modules.length : 0;
    const pct = Math.min(100, Math.round((done / total) * 100));
    window.bodhiRememberActivity?.({
      mode: "kaushal",
      id: kStack.slug,
      title: kStack.title || "Skill Stack",
      meta: `${done} of ${total} modules completed`,
      pct,
      module: kActiveIdx,
    });
  }

  function shortStackDesc(desc) {
    let s = String(desc || "").trim();
    s = s.replace(/^this course (?:introduces|equips|teaches|helps|covers|guides)\s+(?:beginners|learners|students|you)\s+(?:to|with)?\s*/i, "");
    if (!s) return "Hands-on modules, practice tasks & certificate.";
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function updateResumeStrip(stacks) {
    const titleEl = $("resumeTitle");
    const barWrap = $("resumeBarWrap");
    const barFill = $("resumeBarFill");
    const metaEl = $("resumeMeta");
    const btnEl = $("resumeBtn");
    const pctEl = $("resumeRingPct");
    const arcEl = $("resumeRingArc");
    if ($("homeCountKaushal")) $("homeCountKaushal").textContent = String((stacks || []).length);
    if (!titleEl || !btnEl) return;

    const applyActivity = (activity) => {
      if (!activity) return false;
      titleEl.textContent = activity.title || "Continue learning";
      barWrap?.classList.remove("hidden");
      const pct = Math.max(0, Math.min(100, Number(activity.pct || 0)));
      if (barFill) barFill.style.width = `${pct}%`;
      if (metaEl) metaEl.textContent = activity.meta || "Last visited";
      if (pctEl) pctEl.textContent = `${pct}%`;
      if (arcEl) arcEl.setAttribute("stroke-dashoffset", String((113.1 - (113.1 * pct) / 100).toFixed(1)));
      btnEl.textContent = "Resume →";
      btnEl.onclick = () => window.bodhiResumeLastActivity?.();
      return true;
    };

    const remembered = window.bodhiGetLastActivity?.();
    if (applyActivity(remembered)) return;
    if (!stacks || !stacks.length) return;
    let lastSlug = "";
    try { lastSlug = localStorage.getItem("bodhi_last_kaushal_slug") || ""; } catch (_) {}
    let top = (lastSlug && stacks.find((s) => s.slug === lastSlug)) || null;
    if (!top) {
      top = stacks.reduce((best, cur) => {
        let curDone = 0, bestDone = 0;
        try {
          const cs = JSON.parse(localStorage.getItem(`bodhi_k_prog_${cur.slug}`) || "null");
          if (cs && Array.isArray(cs.passed_modules)) curDone = cs.passed_modules.length;
          const bs = JSON.parse(localStorage.getItem(`bodhi_k_prog_${best.slug}`) || "null");
          if (bs && Array.isArray(bs.passed_modules)) bestDone = bs.passed_modules.length;
        } catch (_) {}
        return curDone > bestDone ? cur : best;
      }, stacks[0]);
    }
    const total = Number(top.module_count || 5);
    let doneCount = 0;
    try {
      const saved = JSON.parse(localStorage.getItem(`bodhi_k_prog_${top.slug}`) || "null");
      if (saved && Array.isArray(saved.passed_modules)) doneCount = saved.passed_modules.length;
    } catch (_) {}
    const pct = Math.min(100, Math.round((doneCount / Math.max(1, total)) * 100));
    titleEl.textContent = `${top.title} (${top.level || "Beginner"})`;
    barWrap?.classList.remove("hidden");
    if (barFill) barFill.style.width = `${pct}%`;
    if (metaEl) metaEl.textContent = `${doneCount} of ${total} modules completed`;
    if (pctEl) pctEl.textContent = `${doneCount}/${total}`;
    if (arcEl) arcEl.setAttribute("stroke-dashoffset", String((113.1 - (113.1 * pct) / 100).toFixed(1)));
    btnEl.textContent = doneCount > 0 ? "Resume →" : "Start →";
    btnEl.onclick = () => {
      window.bodhiSwitchMode?.("kaushal");
      openKaushalStack(top.slug);
    };
  }

  window.addEventListener("bodhi:last-activity", (e) => {
    const titleEl = $("resumeTitle");
    const barWrap = $("resumeBarWrap");
    const barFill = $("resumeBarFill");
    const metaEl = $("resumeMeta");
    const btnEl = $("resumeBtn");
    const pctEl = $("resumeRingPct");
    const arcEl = $("resumeRingArc");
    if (!titleEl || !btnEl || !e.detail) return;
    titleEl.textContent = e.detail.title || "Continue learning";
    barWrap?.classList.remove("hidden");
    const pct = Math.max(0, Math.min(100, Number(e.detail.pct || 0)));
    if (barFill) barFill.style.width = `${pct}%`;
    if (metaEl) metaEl.textContent = e.detail.meta || "Last visited";
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (arcEl) arcEl.setAttribute("stroke-dashoffset", String((113.1 - (113.1 * pct) / 100).toFixed(1)));
    btnEl.textContent = "Resume →";
    btnEl.onclick = () => window.bodhiResumeLastActivity?.();
  });

  async function loadKaushalLibrary() {
    const grid = $("kaushalCachedGrid");
    const countEl = $("kaushalCacheCount");
    if (!grid) return;
    try {
      const data = await (await fetch("/api/kaushal/stacks", { headers: authHeaders() })).json();
      const stacks = data.stacks || [];
      countEl.textContent = String(stacks.length);
      updateResumeStrip(stacks);
      if (!stacks.length) {
        grid.innerHTML = `<div class="muted-sm">No saved stacks yet. Pick one above to build your first course.</div>`;
        return;
      }
      grid.innerHTML = stacks
        .map((s) => {
          const total = Number(s.module_count || 5);
          const mins = total * 8;
          let doneCount = 0;
          try {
            const saved = JSON.parse(localStorage.getItem(`bodhi_k_prog_${s.slug}`) || "null");
            if (saved && Array.isArray(saved.passed_modules)) doneCount = saved.passed_modules.length;
          } catch (_) {}
          const pct = Math.min(100, Math.round((doneCount / Math.max(1, total)) * 100));
          const href = `/kaushal/${encodeURIComponent(s.slug)}`;
          return `
        <a href="${href}" class="cached-card k-stack-card" data-slug="${esc(s.slug)}">
          <div class="cached-card-top">
            <span class="tag-pill indigo">${esc(s.level)}</span>
            <span class="muted-xs">${total} modules · ~${mins} min</span>
          </div>
          <h4>${esc(s.title)}</h4>
          <p class="k-card-desc">${esc(shortStackDesc(s.description))}</p>
          <div class="k-card-prog-wrap">
            <div class="k-card-prog-bar"><div class="k-card-prog-fill" style="width:${pct}%"></div></div>
            <div class="k-card-foot">
              <span class="muted-xs">${doneCount} of ${total} modules completed</span>
              <span class="k-card-cta">${doneCount > 0 ? "Continue →" : "Start →"}</span>
            </div>
          </div>
        </a>`;
        })
        .join("");
      grid.querySelectorAll(".cached-card").forEach((link) => {
        link.addEventListener("click", (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button === 1) return;
          e.preventDefault();
          openKaushalStack(link.dataset.slug);
        });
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
    const grid = $("kaushalCachedGrid");
    const origGridHtml = grid ? grid.innerHTML : "";
    const msgs = [
      `Mapping your ${name} learning path…`,
      "Breaking topics into crisp bite-sized modules…",
      "Designing hands-on practice tasks…",
      "Setting up quiz checkpoints…",
      "Almost ready — polishing your course!",
    ];
    let mi = 0;
    btn.disabled = true;
    btn.textContent = "Building course…";
    if (grid) {
      grid.innerHTML = `<div style="grid-column:1/-1;">${loaderHtml(msgs[0], "Your personalized roadmap is being prepared.")}</div>`;
    }
    const ticker = setInterval(() => {
      mi = (mi + 1) % msgs.length;
      const tEl = grid?.querySelector(".bodhi-loader-title");
      if (tEl) tEl.textContent = msgs[mi];
    }, 2100);
    try {
      const resp = await fetch("/api/kaushal/stacks", {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ stack_name: name, level, language: $("outputLang")?.value || "en-IN" }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Could not load skill stack");
      kStack = data.stack;
      kProgress = data.progress || { passed_modules: [], quiz_scores: {}, quiz_answers: {}, final_test_score: null };
      kActiveIdx = 0;
      if (kStack.reused_similar) {
        showToast(`Opened existing similar course: "${kStack.title}"`);
      } else {
        showToast(kStack.cached ? "Course ready!" : "Course created!");
      }
      if (kStack.slug && window.history?.pushState) {
        window.history.pushState({ view: "kaushal", slug: kStack.slug }, "", `/kaushal/${encodeURIComponent(kStack.slug)}`);
      }
      renderKaushalCourse();
      rememberKaushalActivity();
      loadKaushalLibrary();
    } catch (err) {
      if (grid) grid.innerHTML = origGridHtml;
      showToast(err.message);
    } finally {
      clearInterval(ticker);
      btn.disabled = false;
      btn.textContent = "Start Learning →";
    }
  }

  async function openKaushalStack(slug, targetModule = 0, opts = {}) {
    try {
      if (slug) localStorage.setItem("bodhi_last_kaushal_slug", slug);
      const resp = await fetch(`/api/kaushal/stacks/${encodeURIComponent(slug)}`, { headers: authHeaders() });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Not found");
      kStack = data.stack;
      kProgress = {
        passed_modules: [],
        quiz_scores: {},
        quiz_answers: {},
        final_answers: [],
        final_test_score: null,
        ...(data.progress || {}),
      };
      kActiveIdx = targetModule === "final" ? "final" : Number(targetModule || 0);
      if (!opts.skipUrl && slug && window.history?.pushState) {
        const targetPath = `/kaushal/${encodeURIComponent(slug)}`;
        if (window.location.pathname !== targetPath) {
          window.history.pushState({ view: "kaushal", slug }, "", targetPath);
        }
      }
      renderKaushalCourse();
      rememberKaushalActivity();
    } catch (err) {
      showToast(err.message);
      if (!opts.skipUrl && window.location.pathname.startsWith("/kaushal/")) {
        window.history.replaceState({ view: "kaushal" }, "", "/kaushal");
      }
    }
  }

  function closeKaushalCourse(opts = {}) {
    $("kaushalCourseView")?.classList.add("hidden");
    $("view-kaushal")?.classList.remove("in-course");
    $("kaushalPicker")?.classList.remove("hidden");
    $("kaushalLibraryWrap")?.classList.remove("hidden");
    if (!opts.skipUrl && window.location.pathname !== "/kaushal" && window.history?.pushState) {
      window.history.pushState({ view: "kaushal" }, "", "/kaushal");
    }
  }

  window.bodhiOpenKaushalStack = openKaushalStack;
  window.bodhiCloseKaushalCourse = closeKaushalCourse;

  function buildKaushalRailHtml() {
    const mods = kStack.modules || [];
    const passedSet = new Set((kProgress.passed_modules || []).map(Number));
    const allPassed = mods.length > 0 && mods.every((_, i) => passedSet.has(i));
    return (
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
        <span class="k-mod-meta"><strong>Final Test &amp; Certificate</strong><small>${kProgress.final_test_score != null ? `Best: ${kProgress.final_test_score}%` : allPassed ? "Pass: 70%" : "Finish all modules"}</small></span>
      </button>`
    );
  }

  function refreshKaushalRail() {
    const rail = $("kModuleRail");
    if (!rail || !kStack) return;
    rail.innerHTML = buildKaushalRailHtml();
    rail.querySelectorAll(".k-mod-btn:not(:disabled)").forEach((b) => {
      b.addEventListener("click", () => {
        kActiveIdx = b.dataset.idx === "final" ? "final" : Number(b.dataset.idx);
        renderKaushalCourse();
        rememberKaushalActivity();
      });
    });
  }

  function renderKaushalCourse() {
    if (!kStack) return;
    $("kaushalPicker")?.classList.add("hidden");
    $("kaushalLibraryWrap")?.classList.add("hidden");
    $("kaushalCourseView")?.classList.remove("hidden");
    $("view-kaushal")?.classList.add("in-course");

    $("kCourseTitle").textContent = kStack.title;
    $("kCourseDesc").textContent = kStack.description || "";
    $("kCacheBadge").textContent = kStack.cached ? "Saved Course" : "New Course";

    refreshKaushalRail();

    const mods = kStack.modules || [];
    if (kActiveIdx === "final") renderKaushalFinal();
    else renderKaushalModule(mods[kActiveIdx], kActiveIdx);
  }

  function scoreQuestionsClient(questions, answers) {
    let correct = 0;
    const results = questions.map((q, i) => {
      const chosen = i < answers.length ? Number(answers[i]) : -1;
      const correctIdx = Number(q.answer_index ?? 0);
      const isRight = chosen === correctIdx;
      if (isRight) correct += 1;
      return { question_index: i, chosen, correct_index: correctIdx, is_correct: isRight, explanation: q.explanation || "" };
    });
    const pct = questions.length ? Math.round((correct / questions.length) * 100) : 0;
    return { correct, total: questions.length, score: pct, passed: pct >= 70, results };
  }

  function buildQuizReviewHtml(questions, prefix, savedAnswers, isReview) {
    return questions
      .map((q, qi) => {
        const chosen = isReview && qi < savedAnswers.length ? Number(savedAnswers[qi]) : -1;
        const correctIdx = Number(q.answer_index ?? 0);
        const isCorrect = isReview && chosen === correctIdx;
        return `
          <div class="q-card ${isReview ? (isCorrect ? "q-card-correct" : "q-card-wrong") : ""}" id="${prefix}Card_${qi}" style="margin-top:12px;">
            <div class="q-title-row">
              <div class="q-title">${qi + 1}. ${esc(q.question)}</div>
              ${isReview ? `<span class="q-status-tag ${isCorrect ? "ok" : "bad"}">${isCorrect ? "✓ Correct" : "✗ Incorrect"}</span>` : ""}
            </div>
            <div class="q-opts">
              ${(q.options || [])
                .map((o, oi) => {
                  const isPicked = chosen === oi;
                  const isRightOpt = oi === correctIdx;
                  let cls = "q-radio";
                  let badge = "";
                  if (isReview) {
                    if (isPicked && isRightOpt) {
                      cls += " q-opt-correct";
                      badge = `<span class="q-opt-tag ok">Your answer · Correct</span>`;
                    } else if (isPicked && !isRightOpt) {
                      cls += " q-opt-wrong";
                      badge = `<span class="q-opt-tag bad">Your answer</span>`;
                    } else if (isRightOpt) {
                      cls += " q-opt-answer";
                      badge = `<span class="q-opt-tag ok">Correct answer</span>`;
                    }
                  }
                  return `<label class="${cls}">
                    <input type="radio" name="${prefix}_${qi}" value="${oi}" ${isPicked ? "checked" : ""} ${isReview ? "disabled" : ""} />
                    <span class="q-opt-text">${esc(o)}</span>
                    ${badge}
                  </label>`;
                })
                .join("")}
            </div>
            <div class="q-exp ${isReview ? "" : "hidden"}" id="${prefix}Exp_${qi}">
              ${isReview ? `<strong style="color:${isCorrect ? "var(--emerald)" : "var(--rose)"};">${isCorrect ? "Correct!" : "Review:"}</strong> ${esc(q.explanation || "")}` : ""}
            </div>
          </div>`;
      })
      .join("");
  }

  function renderKaushalModule(mod, idx, forceFreshAttempt = false, activePane = "theory") {
    const main = $("kModuleContent");
    if (!mod || !main) return;

    // Lazy-load full lesson & quiz on demand if only the outline is stored
    if (!mod.loaded || !mod.theory || !Array.isArray(mod.quiz) || !mod.quiz.length) {
      main.innerHTML = loaderHtml(
        `Preparing Module ${idx + 1}: ${mod.title}`,
        "Writing lesson, worked example & quiz…"
      );
      fetch(`/api/kaushal/stacks/${encodeURIComponent(kStack.slug)}/modules/${idx}/generate`, {
        method: "POST",
        headers: authHeaders(),
      })
        .then(async (resp) => {
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.detail || "Could not load module");
          kStack.modules[idx] = data.module;
          if (kActiveIdx === idx) renderKaushalModule(data.module, idx, false, activePane);
        })
        .catch((err) => {
          main.innerHTML = `<div class="safety-stop-card"><div class="safety-stop-head">Could not load module</div><p>${esc(err.message)}</p><button class="btn-amber" id="kRetryModBtn">Retry</button></div>`;
          $("kRetryModBtn")?.addEventListener("click", () => renderKaushalModule(mod, idx, false, activePane));
        });
      return;
    }

    const quiz = mod.quiz || [];
    const savedAnswers = (kProgress.quiz_answers && kProgress.quiz_answers[String(idx)]) || [];
    const hasSavedAttempt = !forceFreshAttempt && savedAnswers.length === quiz.length && savedAnswers.some((a) => Number(a) >= 0);
    const reviewSummary = hasSavedAttempt ? scoreQuestionsClient(quiz, savedAnswers) : null;
    const mods = kStack.modules || [];
    const passedSet = new Set((kProgress.passed_modules || []).map(Number));
    const canGoNext = passedSet.has(idx);
    const nextIsFinal = idx === mods.length - 1;
    const bestScore = kProgress.quiz_scores?.[String(idx)];
    const quizBadge = bestScore != null ? ` (${bestScore}%)` : "";
    const isQuizPane = activePane === "quiz";

    main.innerHTML = `
      <div class="k-pane-tabs" role="tablist" aria-label="Module sections">
        <button type="button" role="tab" aria-selected="${!isQuizPane}" class="k-pane-tab ${!isQuizPane ? "active" : ""}" id="kTabTheoryBtn">
          📖 Theory &amp; Example
        </button>
        <button type="button" role="tab" aria-selected="${isQuizPane}" class="k-pane-tab ${isQuizPane ? "active" : ""}" id="kTabQuizBtn">
          📝 Quiz${esc(quizBadge)}${canGoNext ? " ✓" : ""}
        </button>
      </div>

      <div class="k-lesson-card ${isQuizPane ? "hidden" : ""}">
        <span class="tag-pill teal">Module ${idx + 1} of ${mods.length}</span>
        <h2>${esc(mod.title)}</h2>
        ${mod.objective ? `<p class="k-objective"><strong>Objective:</strong> ${esc(mod.objective)}</p>` : ""}
        <div class="k-theory md-content">${renderMd(mod.theory)}</div>
        ${mod.example ? `<div class="k-example"><h4>Example</h4><pre><code>${esc(mod.example)}</code></pre></div>` : ""}
        ${mod.practice_task ? `<div class="k-practice"><h4>Practice Task</h4><p>${esc(mod.practice_task)}</p></div>` : ""}
        <div class="k-pane-footer">
          <button type="button" class="btn-amber" id="kGoQuizBtn">Take Module Quiz →</button>
          ${canGoNext ? `<button type="button" class="ghost-btn" id="kTheoryNextBtn">${nextIsFinal ? "Final Test →" : `Next: Module ${idx + 2} →`}</button>` : ""}
        </div>
      </div>

      <div class="k-quiz-card ${isQuizPane ? "" : "hidden"}">
        <div class="k-quiz-head">
          <h3>Module ${idx + 1} Quiz (Score 70%+ to unlock next)</h3>
          ${reviewSummary ? `<span class="tag-pill ${reviewSummary.passed ? "emerald" : "rose"}">Last attempt: ${reviewSummary.score}% (${reviewSummary.correct}/${reviewSummary.total})</span>` : ""}
        </div>
        <div id="kQuizQuestions">
          ${buildQuizReviewHtml(quiz, "kq", savedAnswers, hasSavedAttempt)}
        </div>
        <div class="k-quiz-actions">
          <button type="button" class="ghost-btn" id="kBackTheoryBtn">← Theory</button>
          ${hasSavedAttempt
            ? `<button type="button" class="ghost-btn" id="kReattemptQuizBtn">↻ Reattempt Quiz</button>`
            : `<button type="button" class="btn-amber" id="kSubmitQuizBtn">Submit Quiz</button>`}
          ${canGoNext
            ? `<button type="button" class="btn-amber" id="kNextModBtn">${nextIsFinal ? "Take Final Test →" : `Next: Module ${idx + 2} →`}</button>`
            : ""}
          <span id="kQuizResult" class="muted-sm">${reviewSummary ? `<strong style="color:${reviewSummary.passed ? "var(--emerald)" : "var(--rose)"};">${reviewSummary.passed ? "Passed! Next module unlocked." : "Need 70% to pass. Reattempt to unlock the next module."}</strong>` : ""}</span>
        </div>
      </div>`;

    $("kTabTheoryBtn")?.addEventListener("click", () => renderKaushalModule(mod, idx, forceFreshAttempt, "theory"));
    $("kTabQuizBtn")?.addEventListener("click", () => renderKaushalModule(mod, idx, forceFreshAttempt, "quiz"));
    $("kGoQuizBtn")?.addEventListener("click", () => {
      renderKaushalModule(mod, idx, forceFreshAttempt, "quiz");
      main.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    $("kBackTheoryBtn")?.addEventListener("click", () => {
      renderKaushalModule(mod, idx, forceFreshAttempt, "theory");
      main.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    $("kTheoryNextBtn")?.addEventListener("click", () => {
      kActiveIdx = nextIsFinal ? "final" : idx + 1;
      renderKaushalCourse();
      $("kaushalCourseView")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    $("kReattemptQuizBtn")?.addEventListener("click", () => {
      renderKaushalModule(mod, idx, true, "quiz");
      main.querySelector(".k-quiz-card")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });

    $("kNextModBtn")?.addEventListener("click", () => {
      kActiveIdx = nextIsFinal ? "final" : idx + 1;
      renderKaushalCourse();
      $("kaushalCourseView")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    $("kSubmitQuizBtn")?.addEventListener("click", async () => {
      const subBtn = $("kSubmitQuizBtn");
      const resEl = $("kQuizResult");
      const answers = quiz.map((_, qi) => {
        const picked = main.querySelector(`input[name="kq_${qi}"]:checked`);
        return picked ? Number(picked.value) : -1;
      });
      const unanswered = answers.map((a, i) => (a < 0 ? i : -1)).filter((i) => i >= 0);
      if (unanswered.length) {
        unanswered.forEach((i) => $(`kqCard_${i}`)?.classList.add("q-unanswered"));
        if (resEl) resEl.innerHTML = `<strong style="color:var(--amber);">Please answer all questions before submitting.</strong>`;
        $(`kqCard_${unanswered[0]}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      subBtn.disabled = true;
      subBtn.textContent = "Calculating results…";
      if (resEl) resEl.innerHTML = `<span class="muted-xs">Calculating results…</span>`;
      try {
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
        kProgress = res.progress || kProgress;
        kProgress.quiz_answers = kProgress.quiz_answers || {};
        kProgress.quiz_answers[String(idx)] = answers;
        rememberKaushalActivity();
        refreshKaushalRail();
        if (res.passed) {
          showToast(`Passed Module ${idx + 1} (${res.score}%)! Next module unlocked.`);
        }
        renderKaushalModule(mod, idx, false, "quiz");
        main.querySelector(".k-quiz-card")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } finally {
        if (subBtn) {
          subBtn.disabled = false;
          subBtn.textContent = "Submit Quiz";
        }
      }
    });
  }

  function renderKaushalFinal(forceFreshAttempt = false) {
    const main = $("kModuleContent");
    const questions = kStack.final_test || [];
    if (!questions.length) {
      main.innerHTML = loaderHtml(
        "Preparing Final Assessment…",
        "Building 6 questions across all modules."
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
          $("kRetryFinalBtn")?.addEventListener("click", () => renderKaushalFinal());
        });
      return;
    }

    const savedFinal = kProgress.final_answers || [];
    const hasSavedAttempt = !forceFreshAttempt && savedFinal.length === questions.length && savedFinal.some((a) => Number(a) >= 0);
    const reviewSummary = hasSavedAttempt ? scoreQuestionsClient(questions, savedFinal) : null;
    const isFinalPassed = Boolean(
      (reviewSummary && reviewSummary.passed) ||
      Number(kProgress.final_test_score || 0) >= 70
    );

    const openPrintCert = (cert) => {
      if (!cert || !cert.cert_id) {
        showToast("Certificate is not ready yet.");
        return;
      }
      const viewUrl = `/api/kaushal/certificates/${encodeURIComponent(cert.cert_id)}/view?autoprint=1`;
      const win = window.open(viewUrl, "_blank", "noopener");
      if (!win) {
        showToast("Pop-up blocked. Please allow pop-ups or use Download PDF.");
      }
    };

    const renderCertCard = (c) => {
      const slot = $("kCertSlot");
      if (!slot || !c) return;
      const dateText = new Date(c.issued_at || Date.now()).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
      slot.innerHTML = `
        <div class="cert-card cert-framed">
          <div class="cert-inner-frame">
            <div class="cert-brand">Bodhi · <span class="deva-accent">कौशल</span></div>
            <div class="cert-eyebrow">CERTIFICATE OF COMPLETION</div>
            <p class="cert-sub">This certifies that</p>
            <h2 class="cert-name">${esc(c.learner_name)}</h2>
            <p class="cert-sub">has successfully completed the fundamentals track for</p>
            <h3 class="cert-course">${esc(c.stack_title)}</h3>
            <div class="cert-score-pill">★ Final Assessment Score: ${c.score}%</div>
            <div class="cert-meta">
              <span>Date: <strong>${esc(dateText)}</strong></span>
              <span>ID: <code>${esc(c.cert_id)}</code></span>
              <span>Issued by: <strong>Bodhi Learning</strong></span>
            </div>
            <p class="cert-disclaimer">${esc(c.disclaimer || "Certificate of completion for basics only. This is not an accredited qualification.")}</p>
            <div class="cert-actions">
              <button type="button" class="btn-amber" id="kCertPrintBtn">Print Certificate</button>
              <button type="button" class="ghost-btn" id="kCertDlPdfBtn">Download PDF</button>
              <button type="button" class="ghost-btn" id="kCertDlPngBtn">Download PNG</button>
            </div>
          </div>
        </div>`;

      $("kCertPrintBtn")?.addEventListener("click", () => openPrintCert(c));

      $("kCertDlPdfBtn")?.addEventListener("click", async () => {
        const b = $("kCertDlPdfBtn");
        if (b) { b.disabled = true; b.textContent = "Preparing PDF…"; }
        try {
          const url = `/api/kaushal/certificates/${encodeURIComponent(c.cert_id)}/pdf`;
          const fname = `${String(c.learner_name || "learner").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${c.cert_id}.pdf`;
          if (window.bodhiDownloadFile) {
            await window.bodhiDownloadFile(url, fname);
          } else {
            const r = await fetch(url);
            if (!r.ok) throw new Error("PDF unavailable");
            const blob = await r.blob();
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = fname;
            document.body.appendChild(a);
            a.click();
            a.remove();
          }
          showToast("Certificate PDF downloaded!");
        } catch (err) {
          showToast(err.message || "Could not download PDF.");
        } finally {
          if (b) { b.disabled = false; b.textContent = "Download PDF"; }
        }
      });

      $("kCertDlPngBtn")?.addEventListener("click", () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = 1920;
          canvas.height = 1358;
          const ctx = canvas.getContext("2d");
          const grad = ctx.createRadialGradient(960, 120, 40, 960, 680, 1100);
          grad.addColorStop(0, "#FFFBEB");
          grad.addColorStop(0.65, "#FAF5EB");
          grad.addColorStop(1, "#F3E9D2");
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.strokeStyle = "#1C1917";
          ctx.lineWidth = 8;
          ctx.strokeRect(56, 56, 1808, 1246);
          ctx.strokeStyle = "#D97706";
          ctx.lineWidth = 4;
          ctx.strokeRect(84, 84, 1752, 1190);
          const corners = [[112,112,1,1],[1808,112,-1,1],[112,1246,1,-1],[1808,1246,-1,-1]];
          ctx.strokeStyle = "#B45309";
          ctx.lineWidth = 6;
          corners.forEach(([cx,cy,dx,dy]) => {
            ctx.beginPath();
            ctx.moveTo(cx, cy + dy * 48);
            ctx.lineTo(cx, cy);
            ctx.lineTo(cx + dx * 48, cy);
            ctx.stroke();
          });
          ctx.textAlign = "center";
          ctx.fillStyle = "#1C1917";
          ctx.font = "bold 46px Georgia, serif";
          ctx.fillText("Bodhi  ·  कौशल", 960, 220);
          ctx.fillStyle = "#B45309";
          ctx.font = "bold 26px system-ui, sans-serif";
          ctx.fillText("CERTIFICATE OF COMPLETION", 960, 282);
          ctx.fillStyle = "#57534E";
          ctx.font = "28px system-ui, sans-serif";
          ctx.fillText("THIS CERTIFIES THAT", 960, 420);
          ctx.fillStyle = "#1C1917";
          ctx.font = "bold 92px Georgia, serif";
          ctx.fillText(String(c.learner_name || "Learner"), 960, 540);
          ctx.strokeStyle = "#D97706";
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(520, 578);
          ctx.lineTo(1400, 578);
          ctx.stroke();
          ctx.fillStyle = "#57534E";
          ctx.font = "30px system-ui, sans-serif";
          ctx.fillText("has successfully completed the fundamentals track for", 960, 665);
          ctx.fillStyle = "#1C1917";
          ctx.font = "bold 56px Georgia, serif";
          ctx.fillText(String(c.stack_title || "Course"), 960, 755);
          ctx.fillStyle = "#FEF3C7";
          ctx.strokeStyle = "#D97706";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.roundRect(720, 815, 480, 66, 33);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = "#92400E";
          ctx.font = "bold 28px system-ui, sans-serif";
          ctx.fillText(`★  Final Score: ${c.score}%`, 960, 858);
          ctx.strokeStyle = "#E5D9C3";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(180, 1020);
          ctx.lineTo(1740, 1020);
          ctx.stroke();
          ctx.textAlign = "left";
          ctx.fillStyle = "#57534E";
          ctx.font = "22px system-ui, sans-serif";
          ctx.fillText("DATE ISSUED", 180, 1075);
          ctx.fillStyle = "#1C1917";
          ctx.font = "bold 28px system-ui, sans-serif";
          ctx.fillText(dateText, 180, 1118);
          ctx.textAlign = "center";
          ctx.fillStyle = "#57534E";
          ctx.font = "22px system-ui, sans-serif";
          ctx.fillText("CERTIFICATE ID", 960, 1075);
          ctx.fillStyle = "#1C1917";
          ctx.font = "bold 28px monospace";
          ctx.fillText(String(c.cert_id || ""), 960, 1118);
          ctx.textAlign = "right";
          ctx.fillStyle = "#57534E";
          ctx.font = "22px system-ui, sans-serif";
          ctx.fillText("ISSUED BY", 1740, 1075);
          ctx.fillStyle = "#1C1917";
          ctx.font = "bold 28px system-ui, sans-serif";
          ctx.fillText("Bodhi Learning", 1740, 1118);
          ctx.textAlign = "center";
          ctx.fillStyle = "#78716C";
          ctx.font = "20px system-ui, sans-serif";
          ctx.fillText(String(c.disclaimer || ""), 960, 1200);
          const fname = `${String(c.learner_name || "learner").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${c.cert_id}.png`;
          canvas.toBlob((blob) => {
            if (!blob) return;
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = fname;
            document.body.appendChild(a);
            a.click();
            a.remove();
            showToast("Certificate PNG downloaded!");
          }, "image/png");
        } catch (_) {
          showToast("Could not generate PNG certificate.");
        }
      });
    };

    const resolveSavedCert = async () => {
      if (kProgress.cert_id) {
        try {
          const r = await fetch(`/api/kaushal/verify/${encodeURIComponent(kProgress.cert_id)}`);
          if (r.ok) return await r.json();
        } catch (_) {}
      }
      return null;
    };

    main.innerHTML = `
      <div class="k-quiz-card">
        <div class="k-quiz-head">
          <div>
            <span class="tag-pill amber">Final Assessment</span>
            <h2 style="margin-top:6px;">${esc(kStack.title)} — Final Test</h2>
          </div>
          ${reviewSummary ? `<span class="tag-pill ${reviewSummary.passed ? "emerald" : "rose"}">Last attempt: ${reviewSummary.score}% (${reviewSummary.correct}/${reviewSummary.total})</span>` : ""}
        </div>
        <p class="muted-sm">Score 70% or higher to receive your verifiable basics certificate.</p>
        <div class="field-stack" style="margin-top:12px;max-width:340px;">
          <label class="field-lbl">Name on certificate</label>
          <input type="text" id="kLearnerName" class="text-input" value="${esc(kProgress.cert_learner_name || currentUser.name || "Learner")}" maxlength="80" />
        </div>
        ${buildQuizReviewHtml(questions, "kf", savedFinal, hasSavedAttempt)}
        <div class="k-quiz-actions">
          ${hasSavedAttempt
            ? `<button class="ghost-btn" id="kReattemptFinalBtn">↻ Reattempt Final Test</button>`
            : `<button class="btn-amber" id="kSubmitFinalBtn">Submit Final Test</button>`}
          ${isFinalPassed
            ? `<button type="button" class="btn-amber" id="kGetCertBtn">Get Your Certificate</button>`
            : ""}
          <span id="kFinalResult" class="muted-sm">${reviewSummary ? `<strong style="color:${reviewSummary.passed ? "var(--emerald)" : "var(--rose)"};">Score: ${reviewSummary.score}% (${reviewSummary.correct}/${reviewSummary.total})</strong>` : ""}</span>
        </div>
        <div id="kCertSlot" style="margin-top:18px;"></div>
      </div>`;

    $("kReattemptFinalBtn")?.addEventListener("click", () => {
      renderKaushalFinal(true);
    });

    $("kGetCertBtn")?.addEventListener("click", async () => {
      const btn = $("kGetCertBtn");
      if (btn) { btn.disabled = true; btn.textContent = "Opening…"; }
      try {
        const cert = await resolveSavedCert();
        if (cert) {
          renderCertCard(cert);
          $("kCertSlot")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
          openPrintCert(cert);
        } else {
          // Fallback for completions made before cert_id was stored in progress
          const learner_name = $("kLearnerName")?.value.trim() || currentUser.name || "Learner";
          const fallbackAnswers = hasSavedAttempt ? savedFinal : questions.map((q) => q.answer_index ?? 0);
          const resp = await fetch(`/api/kaushal/stacks/${encodeURIComponent(kStack.slug)}/final`, {
            method: "POST",
            headers: authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ answers: fallbackAnswers, learner_name }),
          });
          const res = await resp.json();
          if (resp.ok && res.certificate) {
            kProgress = res.progress || kProgress;
            renderCertCard(res.certificate);
            $("kCertSlot")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
            openPrintCert(res.certificate);
          } else {
            showToast(res.detail || "Could not load your certificate. Please re-submit the Final Test.");
          }
        }
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "Get Your Certificate"; }
      }
    });

    // Auto-show existing framed certificate if already earned
    if (isFinalPassed && kProgress.cert_id) {
      resolveSavedCert().then((cert) => {
        if (cert && $("kCertSlot")) renderCertCard(cert);
      });
    }

    $("kSubmitFinalBtn")?.addEventListener("click", async () => {
      const fBtn = $("kSubmitFinalBtn");
      const fRes = $("kFinalResult");
      const answers = questions.map((_, qi) => {
        const picked = main.querySelector(`input[name="kf_${qi}"]:checked`);
        return picked ? Number(picked.value) : -1;
      });
      const unanswered = answers.map((a, i) => (a < 0 ? i : -1)).filter((i) => i >= 0);
      if (unanswered.length) {
        unanswered.forEach((i) => $(`kfCard_${i}`)?.classList.add("q-unanswered"));
        if (fRes) fRes.innerHTML = `<strong style="color:var(--amber);">Please answer all questions before submitting.</strong>`;
        $(`kfCard_${unanswered[0]}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      const learner_name = $("kLearnerName")?.value.trim() || "Learner";
      fBtn.disabled = true;
      fBtn.textContent = "Calculating results…";
      if (fRes) fRes.innerHTML = `<span class="muted-xs">Calculating results…</span>`;
      try {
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
        kProgress = res.progress || kProgress;
        kProgress.final_answers = answers;
        rememberKaushalActivity();
        refreshKaushalRail();
        renderKaushalFinal(false);
        if (res.certificate) {
          renderCertCard(res.certificate);
          $("kCertSlot")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
          showToast("Certificate issued! Click Get Your Certificate to print or download.");
        } else {
          showToast("Need 70% to earn the certificate. Review and retry!");
        }
      } finally {
        if (fBtn) {
          fBtn.disabled = false;
          fBtn.textContent = "Submit Final Test";
        }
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
    const flow = (guide.flowchart || []).filter((n) => n.kind === "step");
    if (!flow.length) return "";
    return `
      <aside class="flowchart-wrap" aria-label="Step checklist">
        <div class="flowchart-head">Steps Checklist</div>
        <div class="flowchart-strip">
          ${flow
            .map(
              (node) => `
            <div class="flow-node" data-jump-step="${node.step_number}">
              <input type="checkbox" class="flow-check" data-flow-step="${node.step_number}" aria-label="Mark step ${node.step_number} complete" />
              <span class="flow-num">${node.step_number}</span>
              <span class="flow-lbl">${esc(node.label)}</span>
            </div>`
            )
            .join("")}
        </div>
      </aside>`;
  }

  function grihaCategoryTag(g) {
    if (g.task_type === "recipe") return "Kitchen";
    if (g.task_type === "repair") return "Appliances";
    const t = String(g.title || "").toLowerCase();
    if (t.includes("desk") || t.includes("fold") || t.includes("clean")) return "Home & Desk";
    return "Everyday Skill";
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
      if ($("homeCountGriha")) $("homeCountGriha").textContent = String(guides.length);
      grid.innerHTML = guides
        .map(
          (g) => `
        <button class="cached-card" data-slug="${esc(g.slug)}">
          <div class="cached-card-top">
            <span class="tag-pill sage">${esc(grihaCategoryTag(g))}</span>
          </div>
          <h4>${esc(g.title)}</h4>
        </button>`
        )
        .join("");
      grid.querySelectorAll(".cached-card").forEach((b) => {
        b.addEventListener("click", () => openGrihaGuide(b.dataset.slug));
      });
    } catch (_) {}
  }

  async function openGrihaGuide(slug) {
    if (!slug) return;
    try {
      const resp = await fetch(`/api/griha/guides/${encodeURIComponent(slug)}`, { headers: authHeaders() });
      const data = await resp.json();
      if (!resp.ok || !data.guide) throw new Error(data.detail || "Guide not found");
      window.bodhiSwitchMode?.("griha");
      renderGrihaGuide(data.guide);
    } catch (err) {
      showToast(err.message);
    }
  }

  window.bodhiOpenGrihaGuide = openGrihaGuide;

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
      if (!resp.ok) {
        const detail = res.detail;
        const message = typeof detail === "string"
          ? detail
          : Array.isArray(detail)
            ? detail.map((item) => item?.msg).filter(Boolean).join(" ")
            : "Could not check task. Please try again.";
        throw new Error(message);
      }
      if (res.refused) {
        renderGrihaRefusal(res.safety);
      } else if (res.guide) {
        showToast("Guide ready!");
        renderGrihaGuide(res.guide);
        loadGrihaLibrary();
      } else {
        throw new Error("The guide service returned no guide. Please try again.");
      }
    } catch (err) {
      const message = err?.message || "Could not prepare this guide. Please try again.";
      if (box) {
        box.innerHTML = `
          <div class="safety-stop-card" role="alert">
            <div class="safety-stop-head">Could not prepare this guide</div>
            <p>${esc(message)}</p>
            <p>Edit the task or details, then try again.</p>
          </div>`;
      }
      showToast(message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Check & Get Guide →";
    }
  }

  function showGrihaList() {
    clearInterval(activeTimerId);
    $("grihaResultView")?.classList.add("hidden");
    $("grihaFormCard")?.classList.remove("hidden");
    $("grihaLibraryWrap")?.classList.remove("hidden");
    $("view-griha")?.querySelector(".section-hero")?.classList.remove("hidden");
    $("view-griha")?.querySelector(".section-hub")?.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderGrihaRefusal(safety) {
    const box = $("grihaResultView");
    $("grihaFormCard")?.classList.add("hidden");
    $("grihaLibraryWrap")?.classList.add("hidden");
    $("view-griha")?.querySelector(".section-hero")?.classList.add("hidden");
    box.classList.remove("hidden");
    box.innerHTML = `
      <div class="griha-page-bar">
        <button type="button" class="ghost-btn" id="grihaBackToListBtn">← All Guides</button>
      </div>
      <div class="safety-stop-card">
        <div class="safety-stop-head">🛑 STOP — Call a Professional</div>
        <p>For your safety, Bodhi does <strong>not</strong> provide repair steps for electrical hazards, internal appliance repairs, or anything involving sparks, burning smells, water, or shock.</p>
        <ul>${(safety.reasons || []).map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
        <div class="safety-advice">
          <strong>What to do instead:</strong>
          <ul>${(safety.advice || []).map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
        </div>
      </div>`;
    $("grihaBackToListBtn")?.addEventListener("click", showGrihaList);
    $("view-griha")?.querySelector(".section-hub")?.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderGrihaGuide(guide) {
    clearInterval(activeTimerId);
    const box = $("grihaResultView");
    // Open guide as its own dedicated page (hide hero title, form & library list!)
    $("grihaFormCard")?.classList.add("hidden");
    $("grihaLibraryWrap")?.classList.add("hidden");
    $("view-griha")?.querySelector(".section-hero")?.classList.add("hidden");
    box.classList.remove("hidden");
    const warnings = guide.warnings || [];
    const allergies = guide.allergy_notes || [];
    const items = guide.tools_or_ingredients || [];
    const steps = guide.steps || [];
    window.bodhiRememberActivity?.({
      mode: "griha",
      id: guide.slug || "",
      title: guide.title || "Griha Guide",
      meta: "Last opened guide",
      pct: 0,
    });

    box.innerHTML = `
      <div class="griha-page-bar">
        <button type="button" class="ghost-btn" id="grihaBackToListBtn">← All Guides</button>
        <span class="muted-xs">${guide.cached ? "Saved Guide" : "New Guide"}</span>
      </div>
      <div class="guide-card">
        <div class="guide-head">
          <div>
            <span class="tag-pill ${guide.reviewed ? "amber" : "teal"}">${guide.reviewed ? "Reviewed Guide" : "AI Draft · Unreviewed"}</span>
            <span class="tag-pill" style="margin-left:6px;">${esc(guide.estimated_time || "15 min")}</span>
            <h2 style="margin-top:8px;">${esc(guide.title)}</h2>
            <p class="muted-sm">${esc(guide.summary || "")}</p>
          </div>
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

        <div class="griha-guide-layout">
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
        </div>

        <div class="guide-save-bar">
          <input type="text" id="gFeedbackInput" class="text-input mod-grow" placeholder="Optional feedback (e.g., easy to follow, swapped milk for oat milk…)" maxlength="300" />
          <button class="btn-amber" id="gSaveProgressBtn">Save Progress</button>
        </div>
      </div>`;

    box.querySelector("#grihaBackToListBtn")?.addEventListener("click", showGrihaList);
    box.querySelectorAll(".flow-node[data-jump-step]").forEach((fn) => {
      fn.addEventListener("click", (e) => {
        if (e.target.classList.contains("flow-check")) return;
        box.querySelectorAll(".flow-node").forEach((n) => n.classList.remove("active"));
        fn.classList.add("active");
        const target = $(`gStepCard_${fn.dataset.jumpStep}`);
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
          target.classList.add("step-highlight");
          setTimeout(() => target.classList.remove("step-highlight"), 1200);
        }
      });
    });

    box.querySelectorAll(".flow-check").forEach((fc) => {
      fc.addEventListener("change", () => {
        const cardCb = box.querySelector(`.g-step-check[data-step="${fc.dataset.flowStep}"]`);
        if (cardCb) cardCb.checked = fc.checked;
        fc.closest(".flow-node")?.classList.toggle("done", fc.checked);
      });
    });
    box.querySelectorAll(".g-step-check").forEach((sc) => {
      sc.addEventListener("change", () => {
        const flowCb = box.querySelector(`.flow-check[data-flow-step="${sc.dataset.step}"]`);
        if (flowCb) {
          flowCb.checked = sc.checked;
          flowCb.closest(".flow-node")?.classList.toggle("done", sc.checked);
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
    updateResumeStrip([]);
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
    $("kCopyLinkBtn")?.addEventListener("click", async () => {
      if (!kStack?.slug) return;
      const url = `${window.location.origin}/kaushal/${encodeURIComponent(kStack.slug)}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast("Course link copied!");
      } catch (_) {
        showToast(url);
      }
    });
    $("kBackToLibraryBtn")?.addEventListener("click", () => closeKaushalCourse());

    // Global "← Home" back buttons across Kaushal, Griha, Parikshan & Tutor
    document.querySelectorAll("[data-go-home]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (window.bodhiSwitchMode) window.bodhiSwitchMode("home");
      });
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
