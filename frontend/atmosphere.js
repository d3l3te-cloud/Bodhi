/* Bodhi Living Atmosphere — Basker Brews–inspired interactive mood canvas
 * Smoothly shifts warm pastel background palettes based on active pillar or hovered card,
 * with gentle 60fps floating organic shapes that respond to mouse movement.
 * Zero external assets, zero backend/data impact, respects prefers-reduced-motion.
 */
(() => {
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const MOODS = {
    home: {
      lightBg: "#FAF9F6",
      darkBg: "#0F111A",
      lightBlobs: ["rgba(255, 200, 0, 0.14)", "rgba(112, 148, 255, 0.12)", "rgba(255, 107, 157, 0.10)"],
      darkBlobs: ["rgba(255, 200, 0, 0.08)", "rgba(112, 148, 255, 0.08)", "rgba(179, 136, 255, 0.08)"],
      accent: "#FFC800",
    },
    kaushal: {
      lightBg: "#F3F6FF",
      darkBg: "#0F1220",
      lightBlobs: ["rgba(112, 148, 255, 0.16)", "rgba(220, 230, 255, 0.28)", "rgba(112, 148, 255, 0.10)"],
      darkBlobs: ["rgba(112, 148, 255, 0.12)", "rgba(36, 71, 224, 0.10)", "rgba(112, 148, 255, 0.08)"],
      accent: "#7094FF",
    },
    griha: {
      lightBg: "#F1FCF7",
      darkBg: "#0C1514",
      lightBlobs: ["rgba(44, 229, 155, 0.16)", "rgba(204, 251, 230, 0.30)", "rgba(44, 229, 155, 0.10)"],
      darkBlobs: ["rgba(44, 229, 155, 0.12)", "rgba(3, 107, 75, 0.10)", "rgba(44, 229, 155, 0.08)"],
      accent: "#2CE59B",
    },
    spaces: {
      lightBg: "#FFF4F8",
      darkBg: "#17101B",
      lightBlobs: ["rgba(255, 107, 157, 0.16)", "rgba(255, 217, 231, 0.30)", "rgba(255, 107, 157, 0.10)"],
      darkBlobs: ["rgba(255, 107, 157, 0.12)", "rgba(190, 18, 78, 0.10)", "rgba(255, 107, 157, 0.08)"],
      accent: "#FF6B9D",
    },
    tutor: {
      lightBg: "#F6F2FF",
      darkBg: "#141021",
      lightBlobs: ["rgba(179, 136, 255, 0.16)", "rgba(234, 224, 255, 0.30)", "rgba(179, 136, 255, 0.10)"],
      darkBlobs: ["rgba(179, 136, 255, 0.12)", "rgba(109, 40, 217, 0.10)", "rgba(179, 136, 255, 0.08)"],
      accent: "#B388FF",
    },
  };

  let activeMood = "home";
  let hoverMood = null;
  let canvas = null;
  let ctx = null;
  let W = 0;
  let H = 0;
  let mx = 0.5;
  let my = 0.5;
  let tx = 0.5;
  let ty = 0.5;
  let shapes = [];

  function currentMoodKey() {
    return hoverMood || activeMood || "home";
  }

  function applyMoodAttr() {
    const key = currentMoodKey();
    const mood = MOODS[key] || MOODS.home;
    const isLight = document.documentElement.getAttribute("data-theme") !== "dark";
    document.documentElement.dataset.mood = key;
    document.documentElement.style.setProperty("--mood-bg", isLight ? mood.lightBg : mood.darkBg);
  }

  function seedShapes() {
    shapes = [
      { rx: 0.16, ry: 0.22, r: 240, speed: 0.28, phase: 0.0, px: 38, py: 28, kind: "blob" },
      { rx: 0.82, ry: 0.26, r: 260, speed: 0.22, phase: 1.9, px: -44, py: 24, kind: "blob" },
      { rx: 0.52, ry: 0.84, r: 290, speed: 0.19, phase: 3.7, px: 28, py: -34, kind: "blob" },
      // Crisp floating studio rings & dots for tactile interactive depth
      { rx: 0.28, ry: 0.68, r: 42, speed: 0.45, phase: 0.6, px: -60, py: -45, kind: "ring" },
      { rx: 0.74, ry: 0.62, r: 28, speed: 0.52, phase: 2.3, px: 70, py: -38, kind: "ring" },
      { rx: 0.62, ry: 0.18, r: 16, speed: 0.60, phase: 4.1, px: -48, py: 52, kind: "dot" },
      { rx: 0.14, ry: 0.56, r: 12, speed: 0.58, phase: 1.2, px: 54, py: 32, kind: "dot" },
      { rx: 0.88, ry: 0.78, r: 18, speed: 0.48, phase: 5.0, px: -42, py: -48, kind: "dot" },
    ];
  }

  function resize() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function draw(now) {
    if (!ctx) return;
    const t = now * 0.001;
    mx += (tx - mx) * 0.06;
    my += (ty - my) * 0.06;

    const isLight = document.documentElement.getAttribute("data-theme") !== "dark";
    const mood = MOODS[currentMoodKey()] || MOODS.home;
    const palette = isLight ? mood.lightBlobs : mood.darkBlobs;

    ctx.clearRect(0, 0, W, H);

    // 1. Soft organic pastel blobs with smooth mouse parallax
    let blobIdx = 0;
    for (const s of shapes) {
      if (s.kind !== "blob") continue;
      const driftX = Math.sin(t * s.speed + s.phase) * 32 + (mx - 0.5) * s.px;
      const driftY = Math.cos(t * s.speed * 0.85 + s.phase) * 26 + (my - 0.5) * s.py;
      const x = s.rx * W + driftX;
      const y = s.ry * H + driftY;
      const radius = Math.max(s.r, Math.min(W, H) * 0.34);

      const grad = ctx.createRadialGradient(x, y, radius * 0.08, x, y, radius);
      grad.addColorStop(0, palette[blobIdx % palette.length]);
      grad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      blobIdx++;
    }

    // 2. Subtle floating geometric sketchbook rings & dots
    for (const s of shapes) {
      if (s.kind === "blob") continue;
      const driftX = Math.sin(t * s.speed + s.phase) * 18 + (mx - 0.5) * s.px;
      const driftY = Math.cos(t * s.speed * 0.9 + s.phase) * 16 + (my - 0.5) * s.py;
      const x = s.rx * W + driftX;
      const y = s.ry * H + driftY;

      if (s.kind === "ring") {
        ctx.strokeStyle = isLight ? "rgba(50, 16, 10, 0.09)" : "rgba(250, 247, 242, 0.08)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, s.r, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = isLight ? "rgba(50, 16, 10, 0.08)" : "rgba(250, 247, 242, 0.08)";
        ctx.beginPath();
        ctx.arc(x, y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (!reduce) {
      requestAnimationFrame(draw);
    }
  }

  function bindMoodEvents() {
    // Sync mood with sidebar nav clicks & active section
    document.querySelectorAll(".mode-tab[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeMood = MOODS[btn.dataset.mode] ? btn.dataset.mode : "home";
        hoverMood = null;
        applyMoodAttr();
      });
    });

    // Live interactive hover mood preview on Home dashboard cards (like Basker Brews!)
    const hoverMap = [
      ["enterKaushalBtn", "kaushal"],
      ["enterGrihaBtn", "griha"],
      ["enterParikshanBtn", "spaces"],
      ["enterTutorBtn", "tutor"],
    ];
    hoverMap.forEach(([id, moodKey]) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("mouseenter", () => {
        hoverMood = moodKey;
        applyMoodAttr();
      });
      el.addEventListener("mouseleave", () => {
        hoverMood = null;
        applyMoodAttr();
      });
      el.addEventListener("click", () => {
        activeMood = moodKey;
        hoverMood = null;
        applyMoodAttr();
      });
    });

    document.getElementById("homeLogoBtn")?.addEventListener("click", () => {
      activeMood = "home";
      hoverMood = null;
      applyMoodAttr();
    });

    // Watch theme toggle changes so dark/light mood palettes stay synced
    const obs = new MutationObserver(() => applyMoodAttr());
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    // Smooth mouse parallax
    window.addEventListener(
      "pointermove",
      (e) => {
        if (W > 0 && H > 0) {
          tx = e.clientX / W;
          ty = e.clientY / H;
        }
      },
      { passive: true }
    );
  }

  document.addEventListener("DOMContentLoaded", () => {
    canvas = document.createElement("canvas");
    canvas.id = "bodhiBgCanvas";
    canvas.setAttribute("aria-hidden", "true");
    document.body.prepend(canvas);
    ctx = canvas.getContext("2d");

    seedShapes();
    resize();
    applyMoodAttr();
    bindMoodEvents();

    window.addEventListener("resize", resize);
    requestAnimationFrame(draw);
  });
})();
