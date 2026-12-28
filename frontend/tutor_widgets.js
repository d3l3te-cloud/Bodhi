(() => {
  "use strict";

  const active = {
    host: null,
    script: null,
    root: null,
    caption: null,
    widget: null,
    physics: null,
    moleculeCanvas: null,
    graphSvg: null,
    treeSvg: null,
  };

  function safeText(value) {
    return String(value ?? "");
  }

  function escapeHtml(value) {
    return safeText(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function animateIn(element) {
    if (window.gsap) {
      window.gsap.fromTo(element, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.32, ease: "power2.out" });
    }
  }

  function setCaption(text) {
    if (!active.caption) return;
    active.caption.textContent = safeText(text);
    active.caption.classList.toggle("hidden", !text);
    animateIn(active.caption);
  }

  function renderMatrix(state) {
    const values = Array.isArray(state.values) ? state.values : [];
    const highlight = new Set(Array.isArray(state.highlight) ? state.highlight : []);
    const found = new Set(Array.isArray(state.found) ? state.found : []);
    const dim = new Set(Array.isArray(state.dim) ? state.dim : []);
    const pointers = Array.isArray(state.pointers) ? state.pointers : [];

    active.root.innerHTML = `
      <div class="tutor-widget-matrix" role="img" aria-label="${escapeHtml(state.caption || "Matrix")}">
        ${values.map((value, index) => `
          <div class="tutor-matrix-cell ${highlight.has(index) ? "is-highlight" : ""} ${found.has(index) ? "is-found" : ""} ${dim.has(index) ? "is-dim" : ""}">
            <span>${escapeHtml(value)}</span>
            <small>${index}</small>
          </div>
        `).join("")}
      </div>
      <div class="tutor-widget-pointers">
        ${pointers.map((pointer) => `
          <span style="--pointer-color:${escapeHtml(pointer.color || "#f6b25e")}">
            ${escapeHtml(pointer.label || "")} ${pointer.index ?? ""}
          </span>
        `).join("")}
      </div>
    `;
    animateIn(active.root);
    setCaption(state.caption || "");
  }

  function graphData(state) {
    const nodes = (Array.isArray(state.nodes) ? state.nodes : []).map((node, index) => ({
      id: safeText(node.id ?? `n${index + 1}`),
      label: safeText(node.label ?? node.id ?? ""),
      sublabel: safeText(node.sublabel ?? ""),
    }));
    const edges = (Array.isArray(state.edges) ? state.edges : []).map((edge) => ({
      from: safeText(edge.from),
      to: safeText(edge.to),
      label: safeText(edge.label ?? ""),
    }));
    return { nodes, edges };
  }

  function renderGraphFallback(state) {
    const data = graphData(state);
    active.root.innerHTML = `
      <div class="tutor-widget-dom-graph">
        ${data.nodes.map((node) => `
          <span class="tutor-widget-dom-node">${escapeHtml(node.label)}</span>
        `).join("")}
        ${data.edges.map((edge) => `
          <span class="tutor-widget-dom-edge">${escapeHtml(edge.from)} → ${escapeHtml(edge.to)}${edge.label ? ` · ${escapeHtml(edge.label)}` : ""}</span>
        `).join("")}
      </div>
    `;
    setCaption(state.caption || "");
  }

  function renderGraph(state) {
    if (!window.d3) {
      renderGraphFallback(state);
      return;
    }

    const data = graphData(state);
    const highlight = new Set(Array.isArray(state.highlight) ? state.highlight.map(safeText) : []);
    const activeEdge = state.active_edge || null;
    active.root.innerHTML = `<svg class="tutor-widget-svg" role="img" aria-label="${escapeHtml(state.caption || "Graph")}"></svg>`;
    const svg = window.d3.select(active.root.querySelector("svg"));
    const width = Math.max(320, active.root.clientWidth || 720);
    const height = Math.max(260, active.root.clientHeight || 420);
    svg.attr("viewBox", `0 0 ${width} ${height}`);

    const nodes = data.nodes.map((node) => ({ ...node }));
    const links = data.edges.map((edge) => ({ ...edge, source: edge.from, target: edge.to }));
    const sim = window.d3.forceSimulation(nodes)
      .force("link", window.d3.forceLink(links).id((d) => d.id).distance(150).strength(0.8))
      .force("charge", window.d3.forceManyBody().strength(-420))
      .force("center", window.d3.forceCenter(width / 2, height / 2))
      .force("collision", window.d3.forceCollide().radius(58))
      .stop();

    for (let i = 0; i < 220; i++) sim.tick();

    const link = svg.append("g").selectAll("g").data(links).join("g");
    link.append("line")
      .attr("x1", (d) => d.source.x)
      .attr("y1", (d) => d.source.y)
      .attr("x2", (d) => d.target.x)
      .attr("y2", (d) => d.target.y)
      .attr("class", (d) => {
        const matches = activeEdge && d.source.id === activeEdge.from && d.target.id === activeEdge.to;
        return `tutor-graph-link ${matches ? "is-active" : ""}`;
      });
    link.filter((d) => d.label).append("text")
      .attr("x", (d) => (d.source.x + d.target.x) / 2)
      .attr("y", (d) => (d.source.y + d.target.y) / 2)
      .attr("class", "tutor-graph-link-label")
      .text((d) => d.label);

    const node = svg.append("g").selectAll("g").data(nodes).join("g")
      .attr("transform", (d) => `translate(${d.x},${d.y})`)
      .attr("class", (d) => `tutor-graph-node ${highlight.has(d.id) ? "is-highlight" : ""}`);
    node.append("circle").attr("r", 34);
    node.append("text").attr("text-anchor", "middle").attr("dy", "-0.05em").text((d) => d.label);
    node.filter((d) => d.sublabel).append("text")
      .attr("text-anchor", "middle").attr("dy", "1.25em").attr("class", "tutor-graph-sublabel")
      .text((d) => d.sublabel);

    animateIn(active.root);
    setCaption(state.caption || "");
  }

  function renderTree(state) {
    if (!window.d3) {
      renderGraphFallback(state);
      return;
    }

    const nodes = (Array.isArray(state.nodes) ? state.nodes : []).map((node) => ({
      id: safeText(node.id),
      label: safeText(node.label ?? node.id),
      sublabel: safeText(node.sublabel ?? ""),
    }));
    const edges = (Array.isArray(state.edges) ? state.edges : []).map((edge) => ({
      from: safeText(edge.from),
      to: safeText(edge.to),
    }));
    const children = new Map();
    const incoming = new Set();
    edges.forEach((edge) => {
      incoming.add(edge.to);
      if (!children.has(edge.from)) children.set(edge.from, []);
      children.get(edge.from).push(edge.to);
    });
    const rootId = nodes.find((node) => !incoming.has(node.id))?.id || nodes[0]?.id;
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));
    const build = (id) => {
      const node = nodeMap.get(id);
      if (!node) return null;
      const childIds = children.get(id) || [];
      return { ...node, children: childIds.map(build).filter(Boolean) };
    };
    const rootData = build(rootId);
    if (!rootData) {
      renderGraphFallback(state);
      return;
    }

    active.root.innerHTML = `<svg class="tutor-widget-svg" role="img" aria-label="${escapeHtml(state.caption || "Tree")}"></svg>`;
    const svg = window.d3.select(active.root.querySelector("svg"));
    const width = Math.max(320, active.root.clientWidth || 720);
    const height = Math.max(260, active.root.clientHeight || 420);
    svg.attr("viewBox", `0 0 ${width} ${height}`);
    const root = window.d3.hierarchy(rootData);
    window.d3.tree().size([width - 80, height - 80])(root);
    const g = svg.append("g").attr("transform", "translate(40,40)");
    g.selectAll("path").data(root.links()).join("path")
      .attr("d", window.d3.linkVertical().x((d) => d.x).y((d) => d.y))
      .attr("class", "tutor-tree-link");
    const node = g.selectAll("g").data(root.descendants()).join("g")
      .attr("transform", (d) => `translate(${d.x},${d.y})`)
      .attr("class", "tutor-tree-node");
    node.append("circle").attr("r", 30);
    node.append("text").attr("text-anchor", "middle").attr("dy", "0.35em").text((d) => d.data.label);
    animateIn(active.root);
    setCaption(state.caption || "");
  }

  function stopPhysics() {
    if (active.physics?.raf) cancelAnimationFrame(active.physics.raf);
    active.physics = null;
  }

  function renderPhysics(state) {
    stopPhysics();
    active.root.innerHTML = `<canvas class="tutor-widget-canvas" aria-label="${escapeHtml(state.caption || "Physics")}"></canvas>`;
    const canvas = active.root.querySelector("canvas");
    const ctx = canvas.getContext("2d");
    const rect = active.root.getBoundingClientRect();
    const width = Math.max(320, rect.width || 720);
    const height = Math.max(260, rect.height || 420);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const box = state.box || {};
    const x = Number(box.position?.x ?? width * 0.25);
    const y = Number(box.position?.y ?? height * 0.5);
    let body = null;
    let engine = null;
    if (window.Matter) {
      engine = window.Matter.Engine.create();
      engine.gravity.y = Number(state.gravity ?? 0.9);
      body = window.Matter.Bodies.rectangle(x, y, 82, 82, {
        restitution: 0.45,
        friction: 0.08,
      });
      window.Matter.Composite.add(engine.world, body);
      const velocity = box.velocity || {};
      window.Matter.Body.setVelocity(body, { x: Number(velocity.x ?? 0), y: Number(velocity.y ?? 0) });
      const force = box.force || {};
      window.Matter.Body.applyForce(body, body.position, {
        x: Number(force.x ?? 0),
        y: Number(force.y ?? 0),
      });
    }

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = "rgba(247,245,240,0.18)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(40, height - 42);
      ctx.lineTo(width - 40, height - 42);
      ctx.stroke();

      const px = body ? body.position.x : x;
      const py = body ? body.position.y : y;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(body?.angle || 0);
      ctx.fillStyle = "#f6b25e";
      ctx.strokeStyle = "#12131a";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-41, -41, 82, 82, 14);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#12131a";
      ctx.font = "700 14px Poppins, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(safeText(box.label || "Box"), 0, 0);
      ctx.restore();

      if (engine) window.Matter.Engine.update(engine, 1000 / 60);
      active.physics.raf = requestAnimationFrame(draw);
    };

    active.physics = { raf: 0 };
    draw();
    setCaption(state.caption || "");
  }

  function renderMolecule(state) {
    active.root.innerHTML = `<canvas class="tutor-widget-canvas" aria-label="${escapeHtml(state.caption || "Molecule")}"></canvas>`;
    const canvas = active.root.querySelector("canvas");
    const ctx = canvas.getContext("2d");
    const rect = active.root.getBoundingClientRect();
    const width = Math.max(320, rect.width || 720);
    const height = Math.max(260, rect.height || 420);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const atoms = Array.isArray(state.atoms) ? state.atoms : [];
    const bonds = Array.isArray(state.bonds) ? state.bonds : [];
    const positions = new Map(atoms.map((atom, index) => [
      safeText(atom.id ?? `a${index + 1}`),
      {
        x: Number(atom.x ?? width * (0.25 + (index % 3) * 0.25)),
        y: Number(atom.y ?? height * (0.35 + (index % 2) * 0.25)),
      },
    ]));
    ctx.clearRect(0, 0, width, height);
    ctx.lineWidth = 6;
    ctx.strokeStyle = "rgba(247,245,240,0.56)";
    bonds.forEach((bond) => {
      const a = positions.get(safeText(bond.from));
      const b = positions.get(safeText(bond.to));
      if (!a || !b) return;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    });
    atoms.forEach((atom, index) => {
      const pos = positions.get(safeText(atom.id ?? `a${index + 1}`));
      if (!pos) return;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 30, 0, Math.PI * 2);
      ctx.fillStyle = safeText(atom.color || "#38bdf8");
      ctx.fill();
      ctx.strokeStyle = "#12131a";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = "#12131a";
      ctx.font = "800 16px Poppins, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(safeText(atom.label || atom.id || ""), pos.x, pos.y);
    });
    setCaption(state.caption || "");
  }

  function applyStep(step) {
    if (!step || !active.script || !active.root) return;
    const state = step.state || {};
    active.widget = active.script.widget;
    if (active.widget === "matrix") renderMatrix(state);
    if (active.widget === "graph") renderGraph(state);
    if (active.widget === "tree") renderTree(state);
    if (active.widget === "physics") renderPhysics(state);
    if (active.widget === "molecule") renderMolecule(state);
  }

  function mount(host, script) {
    if (!host || !script) return;
    stopPhysics();
    active.host = host;
    active.script = script;
    host.innerHTML = `
      <div class="tutor-widget-shell">
        <h3 class="tutor-widget-title">${escapeHtml(script.title || "Tutor visual")}</h3>
        <div class="tutor-widget-stage"></div>
        <p class="tutor-widget-caption hidden"></p>
      </div>
    `;
    active.root = host.querySelector(".tutor-widget-stage");
    active.caption = host.querySelector(".tutor-widget-caption");
    host.classList.remove("hidden");
  }

  function destroy() {
    stopPhysics();
    active.host = null;
    active.script = null;
    active.root = null;
    active.caption = null;
  }

  window.BodhiTutorWidgets = { mount, applyStep, destroy };
})();
