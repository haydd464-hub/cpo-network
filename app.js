/* CPO 指数网络结构 · 交互与可视化 */
(function () {
  "use strict";

  const DATA = window.CPO_DATA;
  if (!DATA || !DATA.dates || !DATA.dates.length) {
    document.body.insertAdjacentHTML(
      "afterbegin",
      '<p style="padding:24px;font-family:sans-serif">数据未加载：请先运行 scripts/build_data.py 生成 data.js。</p>'
    );
    return;
  }

  const NS = "http://www.w3.org/2000/svg";
  const W = 1200;
  const H = 660;
  const dates = DATA.dates.slice().sort();
  const names = DATA.names || {};
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const el = {
    dateSelect: document.getElementById("dateSelect"),
    dateMeta: document.getElementById("dateMeta"),
    dateHint: document.getElementById("dateHint"),
    prev: document.getElementById("prevDate"),
    next: document.getElementById("nextDate"),
    mastCount: document.getElementById("mastCount"),
    mastLatest: document.getElementById("mastLatest"),
    mNodes: document.getElementById("mNodes"),
    mEdges: document.getElementById("mEdges"),
    mTree: document.getElementById("mTree"),
    mWeight: document.getElementById("mWeight"),
    mNodesNote: document.getElementById("mNodesNote"),
    mEdgesNote: document.getElementById("mEdgesNote"),
    mTreeNote: document.getElementById("mTreeNote"),
    mWeightNote: document.getElementById("mWeightNote"),
    graphContext: document.getElementById("graphContext"),
    graphFootStats: document.getElementById("graphFootStats"),
    graphDesc: document.getElementById("graphDesc"),
    stampDate: document.getElementById("stampDate"),
    svg: document.getElementById("network"),
    edgeLayer: document.getElementById("edgeLayer"),
    weightLayer: document.getElementById("weightLayer"),
    nodeLayer: document.getElementById("nodeLayer"),
    canvas: document.getElementById("graphCanvas"),
    tip: document.getElementById("graphTip"),
    weightToggle: document.getElementById("weightToggle"),
    treeOnly: document.getElementById("treeOnly"),
    relayout: document.getElementById("relayout"),
    top5Body: document.getElementById("top5Body"),
    tableNote: document.getElementById("tableNote"),
    sideTitle: document.getElementById("sideTitle"),
    sideKicker: document.getElementById("sideKicker"),
    sideKatzSum: document.getElementById("sideKatzSum"),
    sideNeighborAvg: document.getElementById("sideNeighborAvg"),
    sideStreak: document.getElementById("sideStreak"),
    sideFoot: document.getElementById("sideFoot"),
  };

  const state = {
    date: dates[dates.length - 1],
    nonce: 0,
    showWeights: true,
    treeOnly: false,
    pinnedNode: null,
    pinnedEdge: null,
    snapshot: null,
    pos: new Map(),
    edges: [],
    adjacency: new Map(),
    edgeEls: [],
    nodeEls: new Map(),
    edgeHits: [],
    topNodes: [],
  };

  try {
    const stored = localStorage.getItem("cpo.weights");
    if (stored === "0") state.showWeights = false;
    if (localStorage.getItem("cpo.treeOnly") === "1") state.treeOnly = true;
  } catch (_) { /* ignore */ }
  el.weightToggle.checked = state.showWeights;
  el.treeOnly.checked = state.treeOnly;

  /* ── 小工具 ───────────────────────────────────── */
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }
  function nameOf(code) {
    return names[code] || code;
  }
  function fmtDot(d) {
    return d.replace(/-/g, ".");
  }
  function fmtCN(d) {
    const [y, m, day] = d.split("-");
    return `${y} 年 ${Number(m)} 月 ${day} 日`;
  }
  function fmtNum(v, digits) {
    return Number(v).toFixed(digits);
  }
  function signed(v, digits) {
    return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(digits);
  }
  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function svgEl(tag, attrs, text) {
    const node = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) node.setAttribute(k, attrs[k]);
    if (text != null) node.textContent = text;
    return node;
  }
  function requestAnim(fn) {
    if (reduceMotion) fn();
    else requestAnimationFrame(fn);
  }

  /* ── 初始化日期选择 ───────────────────────────── */
  dates.forEach((d) => {
    const opt = document.createElement("option");
    opt.value = d;
    opt.textContent = fmtDot(d);
    opt.title = fmtCN(d);
    el.dateSelect.appendChild(opt);
  });
  el.mastCount.textContent = dates.length;
  el.mastLatest.textContent = fmtDot(dates[dates.length - 1]);
  el.dateHint.textContent = `月度截面 · 共 ${dates.length} 期`;

  function dateFromLocation() {
    let fromHash = "";
    try {
      fromHash = decodeURIComponent(location.hash.replace(/^#/, ""));
    } catch (_) { /* ignore malformed hash */ }
    const fromQuery = new URLSearchParams(location.search).get("date");
    const candidate = fromHash || fromQuery;
    return dates.includes(candidate) ? candidate : dates[dates.length - 1];
  }

  /* ── 指标 ─────────────────────────────────────── */
  function deltaText(cur, prev, digits, unit) {
    if (prev == null) return "首期截面";
    const d = cur - prev;
    if (Math.abs(d) < 1e-9) return "与上期持平";
    return `较上期 ${signed(d, digits)}${unit || ""}`;
  }

  function renderMetrics(snap, prevSnap) {
    const n = snap.nodes.length;
    const e = snap.edges.length;
    const t = snap.edges.filter((x) => x.tree).length;
    const avg = e ? snap.edges.reduce((s, x) => s + x.w, 0) / e : 0;
    const pn = prevSnap ? prevSnap.nodes.length : null;
    const pe = prevSnap ? prevSnap.edges.length : null;
    const pt = prevSnap ? prevSnap.edges.filter((x) => x.tree).length : null;
    const pavg = prevSnap && prevSnap.edges.length
      ? prevSnap.edges.reduce((s, x) => s + x.w, 0) / prevSnap.edges.length
      : null;

    const pairs = [
      [el.mNodes, n],
      [el.mEdges, e],
      [el.mTree, t],
      [el.mWeight, avg.toFixed(3)],
    ];
    pairs.forEach(([node, val]) => {
      if (node.textContent !== String(val)) {
        node.textContent = val;
        node.classList.remove("bump");
        void node.offsetWidth;
        node.classList.add("bump");
      }
    });

    el.mNodesNote.textContent = pn == null ? "当期网络中的节点" : deltaText(n, pn, 0, " 只");
    el.mEdgesNote.textContent = pe == null ? "近邻关系保留的连线" : deltaText(e, pe, 0, " 条");
    el.mTreeNote.textContent = t === n - 1 ? "单连通骨架 · 无环" : `骨架覆盖 ${n} 个节点`;
    el.mWeightNote.textContent = pavg == null ? "当期保留边的平均权重" : deltaText(avg, pavg, 3);
    if (pt != null && t === pt && t !== n - 1) el.mTreeNote.textContent = "与上期持平 · 骨架完整";
  }

  /* ── 前五明细 ─────────────────────────────────── */
  function renderTop5(snap) {
    const top = snap.top5.slice().sort((a, b) => a.rank - b.rank);
    const maxKatz = top.length ? top[0].katz : 1;
    const sum = top.reduce((s, x) => s + x.katz, 0);
    const avgNb = top.length ? top.reduce((s, x) => s + x.neighbors, 0) / top.length : 0;

    el.top5Body.innerHTML = top.map((x) => {
      const pct = Math.max(4, (x.katz / maxKatz) * 100);
      return `<tr>
        <td><span class="rank-badge r${x.rank}">${x.rank}</span></td>
        <td class="name-cell"><span class="name">${escapeHtml(x.name)}</span><span class="code">${escapeHtml(x.code)}</span></td>
        <td class="katz-cell"><div class="katz-value">${fmtNum(x.katz, 3)}</div><div class="katz-bar"><i style="width:${pct.toFixed(2)}%"></i></div></td>
        <td class="num-cell"><span class="num">${x.neighbors}</span><small>位</small></td>
      </tr>`;
    }).join("");

    el.tableNote.textContent =
      `前五 Katz 合计 ${sum.toFixed(3)}，平均直接邻居 ${avgNb.toFixed(1)} 位。` +
      `Katz 中心性越高，说明该股票在当期相关性网络中越靠近结构中心。`;

    const info = topInfo(snap);
    el.sideTitle.textContent = top[0] ? top[0].name : "—";
    el.sideKicker.textContent = top[0]
      ? `Katz ${fmtNum(top[0].katz, 3)} · 直接邻居 ${top[0].neighbors} 位`
      : "—";
    el.sideKatzSum.innerHTML = `${sum.toFixed(3)}`;
    el.sideNeighborAvg.innerHTML = `${avgNb.toFixed(1)}<small>位</small>`;
    el.sideStreak.innerHTML = `${info.streak}<small>期</small>`;

    const maxEdge = snap.edges.reduce((best, x) => (!best || x.w > best.w ? x : best), null);
    let sentence = "";
    if (maxEdge) {
      const a = snap.top5.find((x) => x.code === maxEdge.s)?.name || nameOf(maxEdge.s);
      const b = snap.top5.find((x) => x.code === maxEdge.t)?.name || nameOf(maxEdge.t);
      sentence = `本期最强连接为 ${a} 与 ${b}，边权 ${maxEdge.w.toFixed(3)}。`;
    }
    if (info.streak > 1) {
      sentence += ` ${top[0].name} 已连续 ${info.streak} 期位居榜首。`;
    } else if (info.prevTop) {
      sentence += ` 榜首由 ${info.prevTop.name} 易主为 ${top[0].name}。`;
    } else {
      sentence += " 这是档案中的第一期截面。";
    }
    el.sideFoot.textContent = sentence;
  }

  function topInfo(snap) {
    const idx = dates.indexOf(state.date);
    const top1 = snap.top5.find((x) => x.rank === 1);
    let streak = 0;
    if (top1) {
      for (let i = idx; i >= 0; i--) {
        const s = DATA.snapshots[dates[i]];
        const t = s && s.top5.find((x) => x.rank === 1);
        if (t && t.code === top1.code) streak++;
        else break;
      }
    }
    let prevTop = null;
    if (idx > 0) {
      const ps = DATA.snapshots[dates[idx - 1]];
      prevTop = ps ? ps.top5.find((x) => x.rank === 1) : null;
    }
    return { streak, prevTop };
  }

  /* ── 力导向布局 ───────────────────────────────── */
  function computeLayout(snap, seed) {
    const nodes = snap.nodes;
    const edges = snap.edges;
    const n = nodes.length;
    const rng = mulberry32(hashString(seed));
    const pos = new Map();

    nodes.forEach((node, i) => {
      const angle = (i / n) * Math.PI * 2 + (rng() - 0.5) * 0.55;
      const radius = 120 + rng() * 150;
      pos.set(node.id, {
        x: W / 2 + Math.cos(angle) * radius * 1.5,
        y: H / 2 + Math.sin(angle) * radius,
        vx: 0, vy: 0,
      });
    });

    const list = nodes.map((x) => pos.get(x.id));
    const idx = new Map(nodes.map((x, i) => [x.id, i]));
    const iters = 520;

    for (let it = 0; it < iters; it++) {
      const alpha = 1 - it / iters;

      // 斥力
      for (let i = 0; i < n; i++) {
        const a = list[i];
        for (let j = i + 1; j < n; j++) {
          const b = list[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 1) {
            dx = rng() - 0.5;
            dy = rng() - 0.5;
            d2 = 1;
          }
          if (d2 > 640000) continue;
          const d = Math.sqrt(d2);
          const f = Math.min(5.5, (7600 * alpha) / d2);
          const ux = dx / d;
          const uy = dy / d;
          a.vx += ux * f; a.vy += uy * f;
          b.vx -= ux * f; b.vy -= uy * f;
        }
      }

      // 边上的引力，边权越大，理想长度越短
      for (let k = 0; k < edges.length; k++) {
        const edge = edges[k];
        const a = list[idx.get(edge.s)];
        const b = list[idx.get(edge.t)];
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const rest = 118 + (1 - edge.w) * 55;
        const f = (d - rest) * 0.0036 * alpha;
        const ux = dx / d;
        const uy = dy / d;
        a.vx += ux * f; a.vy += uy * f;
        b.vx -= ux * f; b.vy -= uy * f;
      }

      // 向心引力
      for (let i = 0; i < n; i++) {
        const p = list[i];
        p.vx += (W / 2 - p.x) * 0.0017 * alpha;
        p.vy += (H / 2 - p.y) * 0.0019 * alpha;
      }

      // 积分
      for (let i = 0; i < n; i++) {
        const p = list[i];
        p.vx *= 0.84;
        p.vy *= 0.84;
        const speed = Math.hypot(p.vx, p.vy);
        if (speed > 7) {
          p.vx = (p.vx / speed) * 7;
          p.vy = (p.vy / speed) * 7;
        }
        p.x += p.vx;
        p.y += p.vy;
      }
    }

    // 横向舒展，让网络更接近参考图的宽幅构图
    const stretch = 1.95;
    for (const p of list) p.x = W / 2 + (p.x - W / 2) * stretch;

    // 缩放并居中，留出节点标签的呼吸空间
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of list) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    const padX = 105, padY = 58;
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const scale = Math.min((W - padX * 2) / spanX, (H - padY * 2) / spanY, 1.45);
    const ox = W / 2 - ((minX + maxX) / 2) * scale;
    const oy = H / 2 - ((minY + maxY) / 2) * scale;

    nodes.forEach((node, i) => {
      const p = list[i];
      p.x = p.x * scale + ox;
      p.y = p.y * scale + oy;
    });

    return pos;
  }

  /* ── 节点标签避让 ─────────────────────────────── */
  function placeTopLabels(topNodes) {
    const boxes = [];
    const all = [...state.pos.entries()].map(([id, p]) => ({ id, x: p.x, y: p.y }));
    const placed = new Map();

    topNodes.forEach((node) => {
      const p = state.pos.get(node.code);
      if (!p) return;
      const text = `${node.rank} ${node.name}`;
      const width = Math.min(150, 26 + node.name.length * 13.5 + 14);
      const height = 17;
      const preferRight = p.x < W * 0.7;
      const candidates = [];

      for (const right of [preferRight, !preferRight]) {
        for (const dy of [0, -19, 19, -38, 38, -57, 57]) {
          const dx = right ? 13 : -13;
          const x0 = right ? p.x + dx : p.x + dx - width;
          const y0 = p.y + dy - height / 2;
          let score = Math.abs(dy) * 0.6;
          if (x0 < 5 || x0 + width > W - 5) score += 10000;
          if (y0 < 4 || y0 + height > H - 4) score += 10000;
          for (const b of boxes) {
            const ox = Math.max(0, Math.min(x0 + width, b.x + b.w) - Math.max(x0, b.x));
            const oy = Math.max(0, Math.min(y0 + height, b.y + b.h) - Math.max(y0, b.y));
            if (ox > 0 && oy > 0) score += 120 + ox * oy * 0.02;
          }
          for (const o of all) {
            if (o.id === node.code) continue;
            const near = o.x > x0 - 7 && o.x < x0 + width + 7 && o.y > y0 - 7 && o.y < y0 + height + 7;
            if (near) score += 55;
          }
          candidates.push({ right, dy, x0, y0, score });
        }
      }
      candidates.sort((a, b) => a.score - b.score);
      const best = candidates[0];
      boxes.push({ x: best.x0, y: best.y0, w: width, h: height });
      placed.set(node.code, {
        dx: best.right ? 13 : -13,
        dy: best.dy,
        anchor: best.right ? "start" : "end",
        text,
        box: { x: best.x0, y: best.y0, w: width, h: height },
      });
    });

    return placed;
  }

  function overlapArea(a, b) {
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return ox > 0 && oy > 0 ? ox * oy : 0;
  }

  function placeWeightLabels(items, obstacles) {
    const boxes = obstacles.slice();
    const nodePoints = [...state.pos.values()];
    const width = 27;
    const height = 11;

    // 长边有更多空间，优先安置；短边后放并尽量让开
    const sorted = items.slice().sort((p, q) => q.len - p.len);
    sorted.forEach((item) => {
      const { a, b, edge, index } = item;
      const len = Math.max(1, item.len);
      const nx = -(b.y - a.y) / len;
      const ny = (b.x - a.x) / len;
      let best = null;

      for (const t of [0.5, 0.43, 0.57, 0.36, 0.64, 0.29, 0.71, 0.22, 0.78]) {
        const cx = a.x + (b.x - a.x) * t;
        const cy = a.y + (b.y - a.y) * t;
        for (const off of [6, -6, 11, -11, 0, 16, -16]) {
          const x0 = cx + nx * off - width / 2;
          const y0 = cy + ny * off - height / 2;
          const box = { x: x0, y: y0, w: width, h: height };
          let score = Math.abs(t - 0.5) * 9 + Math.abs(off) * 0.4;
          if (x0 < 4 || x0 + width > W - 4 || y0 < 4 || y0 + height > H - 4) score += 500;
          for (const b2 of boxes) {
            const ov = overlapArea(box, b2);
            if (ov > 0) score += 90 + ov * 2;
          }
          for (const p of nodePoints) {
            if (p.x > x0 - 5 && p.x < x0 + width + 5 && p.y > y0 - 5 && p.y < y0 + height + 5) {
              score += 38;
            }
          }
          if (!best || score < best.score) {
            best = { x: cx + nx * off, y: cy + ny * off + 3, score, box };
          }
        }
      }

      const label = svgEl("text", {
        x: best.x.toFixed(2),
        y: best.y.toFixed(2),
        class: `weight-label${state.showWeights ? "" : " is-hidden"}`,
      }, edge.w.toFixed(3));
      label.dataset.index = index;
      el.weightLayer.appendChild(label);
      boxes.push(best.box);
    });
  }

  function applyTreeFilter() {
    state.edges.forEach((edge, i) => {
      const hide = state.treeOnly && !edge.tree;
      const line = state.edgeEls[i];
      const hit = state.edgeHits[i];
      if (line) line.classList.toggle("is-hidden", hide);
      if (hit) hit.classList.toggle("is-hidden", hide);
    });
  }

  function updateGraphFoot() {
    const snap = state.snapshot;
    if (!snap) return;
    const t = snap.edges.filter((x) => x.tree).length;
    const density = snap.nodes.length > 1
      ? (2 * snap.edges.length) / (snap.nodes.length * (snap.nodes.length - 1))
      : 0;
    el.graphFootStats.textContent = state.treeOnly
      ? `仅显示生成树边 ${t} 条 · 节点 ${snap.nodes.length} · 无环骨架`
      : `节点 ${snap.nodes.length} · 保留边 ${snap.edges.length} · 生成树边 ${t} · 密度 ${density.toFixed(3)}`;
  }

  /* ── 绘制网络 ─────────────────────────────────── */
  function drawGraph(snap, animate) {
    state.snapshot = snap;
    state.pinnedNode = null;
    state.pinnedEdge = null;
    state.edges = snap.edges;
    state.pos = computeLayout(snap, `${state.date}|${state.nonce}`);
    state.adjacency = new Map();
    state.edgeEls = [];
    state.nodeEls = new Map();
    state.edgeHits = [];

    el.edgeLayer.replaceChildren();
    el.weightLayer.replaceChildren();
    el.nodeLayer.replaceChildren();

    const weights = snap.edges.map((x) => x.w);
    const minW = Math.min(...weights);
    const maxW = Math.max(...weights);
    const spanW = Math.max(1e-6, maxW - minW);

    const topNodes = snap.top5.slice().sort((a, b) => a.rank - b.rank);
    state.topNodes = topNodes;
    const labels = placeTopLabels(topNodes);
    const labelObstacles = [...labels.values()].map((v) => v.box).filter(Boolean);
    const treeLabelQueue = [];

    snap.edges.forEach((edge, i) => {
      const a = state.pos.get(edge.s);
      const b = state.pos.get(edge.t);
      if (!a || !b) return;
      const norm = (edge.w - minW) / spanW;
      const width = edge.tree ? 1.05 + norm * 1.55 : 0.55 + norm * 1.2;

      const line = svgEl("line", {
        x1: a.x.toFixed(2), y1: a.y.toFixed(2),
        x2: b.x.toFixed(2), y2: b.y.toFixed(2),
        "stroke-width": width.toFixed(2),
        class: `edge ${edge.tree ? "edge-tree" : "edge-plain"}`,
      });
      line.dataset.index = i;
      el.edgeLayer.appendChild(line);
      state.edgeEls[i] = line;

      // 更宽的透明命中区，方便悬停
      const hit = svgEl("line", {
        x1: a.x.toFixed(2), y1: a.y.toFixed(2),
        x2: b.x.toFixed(2), y2: b.y.toFixed(2),
        stroke: "transparent", "stroke-width": 10,
        class: "edge-hit",
      });
      hit.dataset.index = i;
      el.edgeLayer.appendChild(hit);
      state.edgeHits[i] = hit;

      if (!state.adjacency.has(edge.s)) state.adjacency.set(edge.s, new Set());
      if (!state.adjacency.has(edge.t)) state.adjacency.set(edge.t, new Set());
      state.adjacency.get(edge.s).add(edge.t);
      state.adjacency.get(edge.t).add(edge.s);

      if (edge.tree) {
        treeLabelQueue.push({
          a, b, edge, index: i,
          len: Math.hypot(b.x - a.x, b.y - a.y),
        });
      }

      bindEdge(i, line, hit);
    });

    placeWeightLabels(treeLabelQueue, labelObstacles);
    applyTreeFilter();

    // 先画普通节点，再画前五，保证红色节点在上层
    const topIds = new Set(topNodes.map((x) => x.code));
    const ordered = [...snap.nodes].sort((a, b) => Number(topIds.has(a.id)) - Number(topIds.has(b.id)));

    ordered.forEach((node) => {
      const p = state.pos.get(node.id);
      if (!p) return;
      const isTop = topIds.has(node.id);
      const g = svgEl("g", {
        class: "node",
        transform: `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)})`,
      });
      g.dataset.id = node.id;

      g.appendChild(svgEl("circle", { class: "node-hit", r: 15 }));
      if (isTop) {
        g.appendChild(svgEl("circle", { class: "node-halo", r: 11.5 }));
      }
      g.appendChild(svgEl("circle", {
        class: isTop ? "node-top" : "node-other",
        r: isTop ? 7.2 : 5.2,
      }));

      if (isTop && labels.has(node.id)) {
        const lab = labels.get(node.id);
        const text = svgEl("text", {
          class: "node-label",
          x: lab.dx,
          y: lab.dy,
          "text-anchor": lab.anchor,
          "dominant-baseline": "middle",
        });
        text.appendChild(svgEl("tspan", { class: "rank" }, `${node.rank}`));
        const nameSpan = svgEl("tspan", { class: "name", dx: 4 }, node.name);
        text.appendChild(nameSpan);
        g.appendChild(text);
      }

      el.nodeLayer.appendChild(g);
      state.nodeEls.set(node.id, g);
      bindNode(node, g);
    });

    const desc = `${fmtDot(state.date)} CPO 网络：${snap.nodes.length} 个节点，${snap.edges.length} 条保留边，其中 ${snap.edges.filter((x) => x.tree).length} 条生成树边。前五为 ${topNodes.map((x) => x.name).join("、")}。`;
    el.graphDesc.textContent = desc;
    el.graphContext.textContent = `${fmtDot(state.date)} · ${snap.nodes.length} 节点 / ${snap.edges.length} 条边`;
    el.stampDate.textContent = fmtDot(state.date);

    updateGraphFoot();

    if (animate && el.svg.animate && !reduceMotion) {
      el.svg.animate(
        [{ opacity: 0.15, transform: "scale(.992)" }, { opacity: 1, transform: "scale(1)" }],
        { duration: 340, easing: "cubic-bezier(.2,.7,.3,1)" }
      );
    }

    requestAnim(() => {
      if (el.canvas.scrollWidth > el.canvas.clientWidth + 4) {
        el.canvas.scrollLeft = Math.round((el.canvas.scrollWidth - el.canvas.clientWidth) / 2);
      }
    });
  }

  /* ── 悬停与提示 ───────────────────────────────── */
  function showTip(html, clientX, clientY) {
    el.tip.innerHTML = html;
    el.tip.hidden = false;
    placeTip(clientX, clientY);
  }

  function placeTip(clientX, clientY) {
    const rect = el.canvas.getBoundingClientRect();
    const x = clientX - rect.left + el.canvas.scrollLeft;
    const y = clientY - rect.top + el.canvas.scrollTop;
    const tw = el.tip.offsetWidth;
    const th = el.tip.offsetHeight;
    const minX = el.canvas.scrollLeft + tw / 2 + 9;
    const maxX = el.canvas.scrollLeft + el.canvas.clientWidth - tw / 2 - 9;
    const clampedX = Math.max(minX, Math.min(x, maxX));
    el.tip.style.left = `${clampedX}px`;
    if (y < th + 34) {
      el.tip.style.top = `${y + 58}px`;
      el.tip.classList.add("below");
    } else {
      el.tip.style.top = `${y}px`;
      el.tip.classList.remove("below");
    }
  }

  function hideTip() {
    el.tip.hidden = true;
  }

  function nodeTip(node) {
    let deg = 0;
    state.edges.forEach((edge) => {
      if (state.treeOnly && !edge.tree) return;
      if (edge.s === node.id || edge.t === node.id) deg++;
    });
    const isTop = node.rank != null;
    const subtitle = isTop
      ? `Katz 名次 ${String(node.rank).padStart(2, "0")} · ${escapeHtml(node.id)}`
      : `其他 CPO 成分股 · ${escapeHtml(node.id)}`;
    const rows = [];
    if (isTop) {
      rows.push(`<div class="tip-row"><span>Katz</span><b>${fmtNum(node.katz, 3)}</b></div>`);
      rows.push(`<div class="tip-row"><span>直接邻居数</span><b>${node.neighbors} 位</b></div>`);
    }
    rows.push(`<div class="tip-row"><span>${state.treeOnly ? "生成树中的连线" : "本期图中连线"}</span><b>${deg} 条</b></div>`);
    return `<h4>${escapeHtml(node.name || nameOf(node.id))}</h4>
      <div class="tip-sub">${subtitle}</div>
      ${rows.join("")}
      <span class="tip-tag">${isTop ? "Katz 前五" : "CPO 成分股"}</span>`;
  }

  function edgeTip(edge) {
    const a = state.snapshot.top5.find((x) => x.code === edge.s)?.name || nameOf(edge.s);
    const b = state.snapshot.top5.find((x) => x.code === edge.t)?.name || nameOf(edge.t);
    return `<h4>${escapeHtml(a)} — ${escapeHtml(b)}</h4>
      <div class="tip-sub">${escapeHtml(edge.s)} × ${escapeHtml(edge.t)}</div>
      <div class="tip-row"><span>边权</span><b>${edge.w.toFixed(4)}</b></div>
      <div class="tip-row"><span>收益相关系数</span><b>${edge.c.toFixed(4)}</b></div>
      <div class="tip-row"><span>是否近邻边</span><b>${edge.near ? "是" : "否"}</b></div>
      <span class="tip-tag">${edge.tree ? "生成树边" : "保留边"}</span>`;
  }

  function clearFocus() {
    el.svg.classList.remove("has-focus");
    for (const g of state.nodeEls.values()) g.classList.remove("is-active");
    for (const e of state.edgeEls) e.classList.remove("is-active");
  }

  function focusNode(id) {
    clearFocus();
    el.svg.classList.add("has-focus");
    const neighbors = state.adjacency.get(id) || new Set();
    for (const [nid, g] of state.nodeEls) {
      if (nid === id || neighbors.has(nid)) g.classList.add("is-active");
    }
    state.edgeEls.forEach((line) => {
      const edge = state.edges[Number(line.dataset.index)];
      if (edge && (edge.s === id || edge.t === id)) line.classList.add("is-active");
    });
  }

  function focusEdge(index) {
    clearFocus();
    el.svg.classList.add("has-focus");
    const edge = state.edges[index];
    if (!edge) return;
    const line = state.edgeEls[index];
    if (line) line.classList.add("is-active");
    const a = state.nodeEls.get(edge.s);
    const b = state.nodeEls.get(edge.t);
    if (a) a.classList.add("is-active");
    if (b) b.classList.add("is-active");
  }

  function bindNode(node, g) {
    g.addEventListener("mouseenter", () => {
      if (state.pinnedNode || state.pinnedEdge != null) return;
      focusNode(node.id);
    });
    g.addEventListener("mousemove", (evt) => {
      if (state.pinnedNode || state.pinnedEdge != null) return;
      showTip(nodeTip(node), evt.clientX, evt.clientY);
    });
    g.addEventListener("mouseleave", () => {
      if (state.pinnedNode || state.pinnedEdge != null) return;
      clearFocus();
      hideTip();
    });
    g.addEventListener("click", (evt) => {
      evt.stopPropagation();
      if (state.pinnedNode === node.id) {
        state.pinnedNode = null;
        clearFocus();
        hideTip();
        return;
      }
      state.pinnedNode = node.id;
      state.pinnedEdge = null;
      focusNode(node.id);
      const p = state.pos.get(node.id);
      let cx = evt.clientX, cy = evt.clientY;
      if (p) {
        const pt = el.svg.createSVGPoint();
        pt.x = p.x; pt.y = p.y;
        const screen = pt.matrixTransform(el.svg.getScreenCTM());
        cx = screen.x; cy = screen.y;
      }
      showTip(nodeTip(node), cx, cy);
    });
  }

  function bindEdge(index, line, hit) {
    const edge = state.edges[index];
    [line, hit].forEach((target) => {
      target.addEventListener("mouseenter", (evt) => {
        if (state.pinnedNode || state.pinnedEdge != null) return;
        focusEdge(index);
        showTip(edgeTip(edge), evt.clientX, evt.clientY);
      });
      target.addEventListener("mousemove", (evt) => {
        if (state.pinnedNode || state.pinnedEdge != null) return;
        placeTip(evt.clientX, evt.clientY);
      });
      target.addEventListener("mouseleave", () => {
        if (state.pinnedNode || state.pinnedEdge != null) return;
        clearFocus();
        hideTip();
      });
    });
    hit.addEventListener("click", (evt) => {
      evt.stopPropagation();
      if (state.pinnedEdge === index) {
        state.pinnedEdge = null;
        clearFocus();
        hideTip();
        return;
      }
      state.pinnedNode = null;
      state.pinnedEdge = index;
      focusEdge(index);
      showTip(edgeTip(edge), evt.clientX, evt.clientY);
    });
  }

  el.svg.addEventListener("click", (evt) => {
    if (evt.target.closest(".node") || evt.target.classList.contains("edge-hit")) return;
    state.pinnedNode = null;
    state.pinnedEdge = null;
    clearFocus();
    hideTip();
  });
  document.addEventListener("keydown", (evt) => {
    if (evt.key === "Escape") {
      state.pinnedNode = null;
      state.pinnedEdge = null;
      clearFocus();
      hideTip();
    }
  });
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    if (!el.tip.hidden) hideTip();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (el.canvas.scrollWidth > el.canvas.clientWidth + 4) {
        el.canvas.scrollLeft = Math.round((el.canvas.scrollWidth - el.canvas.clientWidth) / 2);
      }
    }, 160);
  });

  /* ── 总渲染 ───────────────────────────────────── */
  function render(date, opts) {
    const options = opts || {};
    if (!DATA.snapshots[date]) return;
    state.date = date;
    state.pinnedNode = null;
    state.pinnedEdge = null;
    state.nonce = options.keepLayout ? state.nonce : state.nonce + 1;

    const snap = DATA.snapshots[date];
    const idx = dates.indexOf(date);
    const prevSnap = idx > 0 ? DATA.snapshots[dates[idx - 1]] : null;

    el.dateSelect.value = date;
    el.dateMeta.textContent = `${fmtCN(date)} · 第 ${idx + 1} / ${dates.length} 期`;
    el.prev.disabled = idx <= 0;
    el.next.disabled = idx >= dates.length - 1;

    renderMetrics(snap, prevSnap);
    renderTop5(snap);
    drawGraph(snap, Boolean(options.animate));
    hideTip();

    if (options.updateUrl !== false) {
      try {
        history.replaceState(null, "", `#${date}`);
      } catch (_) { /* ignore */ }
    }
  }

  function goTo(date, animate) {
    if (date === state.date) return;
    render(date, { animate: animate !== false });
  }

  el.dateSelect.addEventListener("change", () => {
    goTo(el.dateSelect.value, true);
  });
  el.prev.addEventListener("click", () => {
    const i = dates.indexOf(state.date);
    if (i > 0) goTo(dates[i - 1], true);
  });
  el.next.addEventListener("click", () => {
    const i = dates.indexOf(state.date);
    if (i < dates.length - 1) goTo(dates[i + 1], true);
  });
  el.treeOnly.addEventListener("change", () => {
    state.treeOnly = el.treeOnly.checked;
    state.pinnedNode = null;
    state.pinnedEdge = null;
    clearFocus();
    hideTip();
    applyTreeFilter();
    updateGraphFoot();
    try {
      localStorage.setItem("cpo.treeOnly", state.treeOnly ? "1" : "0");
    } catch (_) { /* ignore */ }
  });
  el.weightToggle.addEventListener("change", () => {
    state.showWeights = el.weightToggle.checked;
    document.querySelectorAll(".weight-label").forEach((n) => {
      n.classList.toggle("is-hidden", !state.showWeights);
    });
    try {
      localStorage.setItem("cpo.weights", state.showWeights ? "1" : "0");
    } catch (_) { /* ignore */ }
  });
  el.relayout.addEventListener("click", () => {
    state.nonce += 1;
    state.pinnedNode = null;
    state.pinnedEdge = null;
    drawGraph(state.snapshot, true);
    hideTip();
  });

  window.addEventListener("hashchange", () => {
    const d = dateFromLocation();
    if (d !== state.date) render(d, { animate: true, updateUrl: false });
  });

  state.date = dateFromLocation();
  render(state.date, { animate: false, updateUrl: false });

  if (location.hash !== `#${state.date}`) {
    try {
      history.replaceState(null, "", `#${state.date}`);
    } catch (_) { /* ignore */ }
  }
})();
