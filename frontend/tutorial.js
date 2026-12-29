/* ==========================================================================
   Bodhi Interactive Spotlight Tutorial (Live Walkthrough: 4 Pillars + Doubt)
   ========================================================================== */
(function () {
  "use strict";

  const SEEN_KEY = "bodhi_tutorial_seen_v1";

  const STEPS = [
    {
      id: "welcome",
      accent: "#F59E0B",
      accentSoft: "rgba(245, 158, 11, 0.14)",
      badge: "INTERACTIVE TOUR · 6 STEPS",
      title: "Welcome to Bodhi · बोधि",
      subtitle: "Let's walk right through the live app — each step highlights the real button on screen.",
      icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.7.6 1 1.4 1 2.3h6c0-.9.3-1.7 1-2.3A7 7 0 0 0 12 2Z"/></svg>`,
      target: "#themeToggleBtn",
      mode: "home",
      points: [
        { k: "4 Learning Pillars", v: "Kaushal (skills), Griha (daily life), Parikshan (study & exams), and Tutor (Beta)." },
        { k: "Light / Dark Toggle", v: "Switch themes anytime right here in the top-right bar." },
      ],
      tip: "Hit Next → to spotlight each feature live!",
      cta: null,
    },
    {
      id: "kaushal",
      accent: "#6366F1",
      accentSoft: "rgba(99, 102, 241, 0.16)",
      badge: "01 · कौशल · TECH & SKILLS",
      title: "Kaushal — Structured Courses",
      subtitle: "Type any skill (Python, C++, Git & GitHub) to generate a 5-module roadmap.",
      icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`,
      target: "#kaushalStackInput, #kaushalGenerateBtn, .mode-tab[data-mode='kaushal']",
      mode: "kaushal",
      points: [
        { k: "Theory & Quiz Tabs", v: "Score 70%+ per quiz to unlock the next module. Progress syncs automatically." },
        { k: "Links & Certificates", v: "Share any course URL and click Get Your Certificate for Print, PDF, or PNG!" },
      ],
      tip: "Similar courses are detected automatically so you never get duplicates.",
      cta: { label: "Start Kaushal →", action: () => { window.bodhiSwitchMode?.("kaushal"); document.getElementById("kaushalStackInput")?.focus(); } },
    },
    {
      id: "griha",
      accent: "#10B981",
      accentSoft: "rgba(16, 185, 129, 0.16)",
      badge: "02 · गृह · EVERYDAY LIVING",
      title: "Griha — Step-by-Step Guides",
      subtitle: "Cooking, organizing, and safe everyday fixes in a clean focused view.",
      icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
      target: "#grihaInput, #grihaGenerateBtn, .mode-tab[data-mode='griha']",
      mode: "griha",
      points: [
        { k: "Interactive Checklists", v: "Tap a popular guide or enter your own task — includes step checkboxes & timers." },
        { k: "Built-In Safety Checks", v: "Warns before risky steps and blocks unsafe DIY tasks automatically." },
      ],
      tip: "Each guide opens on its own clean page with ← All Guides to return.",
      cta: { label: "Explore Griha →", action: () => { window.bodhiSwitchMode?.("griha"); document.getElementById("grihaInput")?.focus(); } },
    },
    {
      id: "parikshan",
      accent: "#EC4899",
      accentSoft: "rgba(236, 72, 153, 0.16)",
      badge: "03 · परीक्षण · STUDY & EXAMS",
      title: "Parikshan — Spaces & Exam Mode",
      subtitle: "Create a Space, upload your PDFs or notes, and turn them into a full study hub.",
      icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`,
      target: "#hubNewSpaceBtn, .mode-tab[data-mode='spaces']",
      mode: "spaces",
      points: [
        { k: "Add Sources First", v: "On mobile, tap the glowing ◧ Sources button at the top inside a new Space to upload PDFs." },
        { k: "Exam Mode & Audio Studio", v: "Build custom Sample Papers (marks, time & types), math PDFs, podcasts & share links." },
      ],
      tip: "Highlight any phrase inside a Parikshan answer to tap Ask Bodhi for instant context help.",
      cta: { label: "Create a Space →", action: () => { window.bodhiSwitchMode?.("spaces"); document.getElementById("hubNewSpaceBtn")?.click(); } },
    },
    {
      id: "tutor",
      accent: "#8B5CF6",
      accentSoft: "rgba(139, 92, 246, 0.16)",
      badge: "04 · गुरु · BETA",
      title: "Tutor (Beta) — Visual Lessons",
      subtitle: "Speak or type any topic for research-backed visual lessons with MathJax & narration.",
      icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>`,
      target: "#tutorInput, #tutorMicBtn, .mode-tab[data-mode='tutor']",
      mode: "tutor",
      points: [
        { k: "Verified Visual Decks", v: "Researches trusted sources, cross-checks key facts, and builds crisp narrated slides." },
        { k: "Notes & Deck PDF", v: "Download the lesson deck or formatted study notes anytime, and test yourself with a quiz." },
      ],
      tip: "Tutor is in Beta — double-check critical exam formulas independently.",
      cta: { label: "Try Tutor (Beta) →", action: () => { window.bodhiSwitchMode?.("tutor"); document.getElementById("tutorInput")?.focus(); } },
    },
    {
      id: "doubt",
      accent: "#FBBF24",
      accentSoft: "rgba(251, 191, 36, 0.18)",
      badge: "ALWAYS AVAILABLE · ASK DOUBT",
      title: "Have Any Query? Ask Doubt!",
      subtitle: "Tap this floating ? Doubt button anytime — no need to leave your page.",
      icon: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><path d="M9.4 9.2a2.7 2.7 0 0 1 5.2.9c0 1.8-2.6 2.3-2.6 4.1"/><circle cx="12" cy="17.3" r="0.9" fill="currentColor" stroke="none"/></svg>`,
      target: "#doubtFab",
      mode: "home",
      points: [
        { k: "Voice, Text & Any Language", v: "Ask in English, Hindi, Bengali, Tamil, and more. It remembers your chat until closed." },
        { k: "Draggable Anywhere", v: "Drag the ? Doubt button to any corner — your spot is saved automatically." },
      ],
      tip: "If you ever have any query about Bodhi or a topic, just use Ask Doubt!",
      cta: { label: "Open Ask Doubt →", action: () => document.getElementById("doubtFab")?.click() },
    },
  ];

  let idx = 0;
  let spotEl = null;
  let active = false;

  const $ = (id) => document.getElementById(id);

  function ensureSpotlight() {
    if (spotEl) return spotEl;
    spotEl = document.createElement("div");
    spotEl.className = "tut-spotlight-ring hidden";
    spotEl.setAttribute("aria-hidden", "true");
    document.body.appendChild(spotEl);
    return spotEl;
  }

  function findVisibleTarget(selectorList) {
    if (!selectorList) return null;
    for (const sel of selectorList.split(",").map((s) => s.trim())) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 8 && r.height > 8) return el;
    }
    return null;
  }

  function positionSpotlightAndCard(step) {
    const ring = ensureSpotlight();
    const ov = $("tutorialOverlay");
    const card = $("tutCard");
    if (!ov || !card) return;

    const target = findVisibleTarget(step.target);
    const isMob = window.innerWidth <= 760;

    if (!target) {
      ring.classList.add("hidden");
      ov.classList.remove("is-spotlight");
      card.style.top = "";
      card.style.left = "";
      card.style.bottom = "";
      card.style.transform = "";
      return;
    }

    const r = target.getBoundingClientRect();
    const pad = 6;
    ring.classList.remove("hidden");
    ring.style.setProperty("--tut-accent", step.accent);
    ring.style.top = `${Math.max(4, r.top - pad)}px`;
    ring.style.left = `${Math.max(4, r.left - pad)}px`;
    ring.style.width = `${Math.min(window.innerWidth - 8, r.width + pad * 2)}px`;
    ring.style.height = `${Math.min(window.innerHeight - 8, r.height + pad * 2)}px`;
    ov.classList.add("is-spotlight");

    if (isMob) {
      // Clean bottom-anchored interactive card on mobile (never blocks upper spotlight)
      card.style.left = "12px";
      card.style.right = "12px";
      card.style.width = "auto";
      if (r.bottom > window.innerHeight * 0.56) {
        card.style.top = "68px";
        card.style.bottom = "auto";
      } else {
        card.style.top = "auto";
        card.style.bottom = "14px";
      }
    } else {
      card.style.right = "";
      card.style.bottom = "";
      card.style.width = "";
      const cw = Math.min(540, window.innerWidth - 32);
      const ch = card.offsetHeight || 330;
      const gap = 18;

      let left = r.left + r.width / 2 - cw / 2;
      left = Math.max(18, Math.min(left, window.innerWidth - cw - 18));

      let top;
      if (window.innerHeight - r.bottom >= ch + gap + 18) {
        top = r.bottom + gap;
      } else if (r.top >= ch + gap + 18) {
        top = r.top - ch - gap;
      } else {
        top = Math.max(20, Math.min(window.innerHeight - ch - 20, window.innerHeight / 2 - ch / 2));
      }
      card.style.left = `${Math.round(left)}px`;
      card.style.top = `${Math.round(top)}px`;
    }
  }

  function renderStep() {
    const s = STEPS[idx];
    const card = $("tutCard");
    if (!card) return;

    // Live interactive navigation to each pillar!
    if (s.mode && window.bodhiSwitchMode) {
      window.bodhiSwitchMode(s.mode);
    }

    card.style.setProperty("--tut-accent", s.accent);
    card.style.setProperty("--tut-accent-soft", s.accentSoft);

    const iconWrap = $("tutIcon");
    if (iconWrap) iconWrap.innerHTML = s.icon;
    const badge = $("tutBadge");
    if (badge) badge.textContent = s.badge;
    const title = $("tutTitle");
    if (title) title.textContent = s.title;
    const sub = $("tutSubtitle");
    if (sub) sub.textContent = s.subtitle;
    const counter = $("tutCounter");
    if (counter) counter.textContent = `${idx + 1} / ${STEPS.length}`;

    const fill = $("tutProgressFill");
    if (fill) fill.style.width = `${Math.round(((idx + 1) / STEPS.length) * 100)}%`;

    const list = $("tutPoints");
    if (list) {
      list.innerHTML = s.points
        .map(
          (p) => `
        <li class="tut-point">
          <span class="tut-bullet" aria-hidden="true"></span>
          <div><strong>${p.k}</strong><span>${p.v}</span></div>
        </li>`
        )
        .join("");
    }

    const tip = $("tutTip");
    if (tip) tip.textContent = s.tip;

    const tryBtn = $("tutTryBtn");
    if (tryBtn) {
      if (s.cta) {
        tryBtn.textContent = s.cta.label;
        tryBtn.classList.remove("hidden");
      } else {
        tryBtn.classList.add("hidden");
      }
    }

    const prevBtn = $("tutPrevBtn");
    if (prevBtn) prevBtn.disabled = idx === 0;

    const nextBtn = $("tutNextBtn");
    if (nextBtn) {
      nextBtn.textContent = idx === STEPS.length - 1 ? "Got it!" : "Next →";
    }

    const dots = $("tutDots");
    if (dots) {
      dots.innerHTML = STEPS.map(
        (st, i) =>
          `<button type="button" class="tut-dot ${i === idx ? "active" : ""}" data-tut-idx="${i}" aria-label="Go to step ${i + 1}: ${st.title}"></button>`
      ).join("");
      dots.querySelectorAll(".tut-dot").forEach((b) => {
        b.addEventListener("click", () => {
          idx = Number(b.dataset.tutIdx || 0);
          animateStep();
        });
      });
    }

    // Re-position spotlight after view switch settles
    requestAnimationFrame(() => positionSpotlightAndCard(s));
    setTimeout(() => { if (active) positionSpotlightAndCard(s); }, 180);
  }

  function animateStep() {
    const body = $("tutBody");
    if (body) {
      body.classList.remove("tut-anim-in");
      void body.offsetWidth;
      body.classList.add("tut-anim-in");
    }
    renderStep();
  }

  function openTutorial(startIdx = 0) {
    const ov = $("tutorialOverlay");
    if (!ov) return;
    active = true;
    idx = Math.max(0, Math.min(STEPS.length - 1, Number(startIdx || 0)));
    ov.classList.remove("hidden");
    try { localStorage.setItem(SEEN_KEY, "1"); } catch (_) {}
    $("tutorialBtn")?.classList.remove("needs-pulse");
    animateStep();
  }

  function closeTutorial() {
    active = false;
    $("tutorialOverlay")?.classList.add("hidden");
    $("tutorialOverlay")?.classList.remove("is-spotlight");
    spotEl?.classList.add("hidden");
  }

  function init() {
    const btn = $("tutorialBtn");
    const ov = $("tutorialOverlay");
    if (!ov) return;

    try {
      if (!localStorage.getItem(SEEN_KEY)) {
        btn?.classList.add("needs-pulse");
      }
    } catch (_) {}

    btn?.addEventListener("click", () => openTutorial(0));
    $("tutCloseBtn")?.addEventListener("click", closeTutorial);
    $("tutSkipBtn")?.addEventListener("click", closeTutorial);

    $("tutPrevBtn")?.addEventListener("click", () => {
      if (idx > 0) { idx -= 1; animateStep(); }
    });

    $("tutNextBtn")?.addEventListener("click", () => {
      if (idx < STEPS.length - 1) { idx += 1; animateStep(); }
      else closeTutorial();
    });

    $("tutTryBtn")?.addEventListener("click", () => {
      const s = STEPS[idx];
      closeTutorial();
      if (s?.cta?.action) s.cta.action();
    });

    ov.addEventListener("click", (e) => {
      if (e.target === ov) closeTutorial();
    });

    window.addEventListener("resize", () => {
      if (active) positionSpotlightAndCard(STEPS[idx]);
    });

    document.addEventListener("keydown", (e) => {
      if (!active) return;
      if (e.key === "Escape") closeTutorial();
      else if (e.key === "ArrowRight" && idx < STEPS.length - 1) { idx += 1; animateStep(); }
      else if (e.key === "ArrowLeft" && idx > 0) { idx -= 1; animateStep(); }
    });

    window.bodhiOpenTutorial = openTutorial;
    window.bodhiCloseTutorial = closeTutorial;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
