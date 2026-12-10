(function () {
  const LAYOUT = {
    rows: { start: 0.055, plan: 0.215, detail: 0.375, confirm: 0.535, row4: 0.695, end: 0.855 },
    cols: { main: 0.5, dev: 0.165, test: 0.835 },
  };
  const NODE_W = 132;

  const NODES = [
    { id: 'start', kind: 'start', title: '开始', row: 'start', col: 'main' },
    { id: 'plan', kind: 'agent', title: '任务规划', sub: '角色 1 · 任务规划', row: 'plan', col: 'main' },
    { id: 'detail', kind: 'agent', title: '方案细化', sub: '角色 1 · 方案细化', row: 'detail', col: 'main' },
    { id: 'confirm', kind: 'decision', title: '方案确认', sub: 'Lead 选择分支', row: 'confirm', col: 'main' },
    { id: 'dev', kind: 'agent', title: '代码开发', sub: '角色 2 · 开发、审查', row: 'row4', col: 'dev' },
    { id: 'review', kind: 'agent', title: '代码审查', sub: '角色 1 · 审查', row: 'row4', col: 'main' },
    { id: 'test', kind: 'agent', title: '独立测试', sub: '角色 1 · 测试', row: 'row4', col: 'test' },
    { id: 'end', kind: 'end', title: '结束', row: 'end', col: 'test' },
  ];

  const EDGES = [
    { id: 'start-plan', from: 'start', to: 'plan', route: 'v', def: true },
    { id: 'plan-detail', from: 'plan', to: 'detail', route: 'v', def: true },
    { id: 'detail-confirm', from: 'detail', to: 'confirm', route: 'v', def: true },
    { id: 'confirm-dev', from: 'confirm', to: 'dev', route: 'pass', label: 'pass' },
    { id: 'confirm-detail', from: 'confirm', to: 'detail', route: 'fail', label: 'fail' },
    { id: 'dev-review', from: 'dev', to: 'review', route: 'h', def: true },
    { id: 'review-test', from: 'review', to: 'test', route: 'h', label: 'pass' },
    { id: 'test-end', from: 'test', to: 'end', route: 'v', def: true },
    { id: 'review-dev', from: 'review', to: 'dev', route: 'rework', label: 'rework' },
    { id: 'test-dev', from: 'test', to: 'dev', route: 'bug', label: 'bug' },
  ];

  const MODES = {
    ok: { badNodes: [], badEdges: [], overrides: {}, selNode: 'dev', selEdge: null },
    err: {
      badNodes: ['confirm', 'review'],
      badEdges: ['confirm-dev', 'review-test'],
      overrides: { 'confirm-dev': 'pass · 重复', 'review-test': 'pass · 未设默认' },
      selNode: null,
      selEdge: 'review-test',
    },
    // S7：从「代码审查」右侧锚点拖向「结束」（入边可多条；松手前目标绿色高亮）
    connect: {
      badNodes: [],
      badEdges: [],
      overrides: {},
      selNode: null,
      selEdge: null,
      src: 'review',
      drop: 'end',
      ghost: { from: 'review', to: 'end' },
      overrides: { 'review-test': '默认', 'review-dev': 'rework' },
      defaultEdges: ['review-test'],
    },
    // S8：选中「代码审查 —fail→ 代码开发」这条分支边；同节点的 pass 边是默认出口
    edge: {
      badNodes: [],
      badEdges: [],
      overrides: { 'review-dev': '未通过', 'review-test': '默认' },
      selNode: null,
      selEdge: 'review-dev',
      defaultEdges: ['review-test'],
    },
  };

  function poly(points, r) {
    const p = points.filter(
      (pt, i) =>
        i === 0 ||
        Math.abs(pt[0] - points[i - 1][0]) > 0.5 ||
        Math.abs(pt[1] - points[i - 1][1]) > 0.5,
    );
    if (p.length < 2) return '';
    let d = 'M' + p[0][0] + ',' + p[0][1];
    for (let i = 1; i < p.length - 1; i++) {
      const a = p[i - 1];
      const b = p[i];
      const c = p[i + 1];
      const d1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const d2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
      const rr = Math.min(r, d1 / 2, d2 / 2);
      const ax = b[0] + ((a[0] - b[0]) / d1) * rr;
      const ay = b[1] + ((a[1] - b[1]) / d1) * rr;
      const cx = b[0] + ((c[0] - b[0]) / d2) * rr;
      const cy = b[1] + ((c[1] - b[1]) / d2) * rr;
      d += ' L' + ax + ',' + ay + ' Q' + b[0] + ',' + b[1] + ' ' + cx + ',' + cy;
    }
    const last = p[p.length - 1];
    d += ' L' + last[0] + ',' + last[1];
    return d;
  }

  function build(canvas) {
    const opt = MODES[canvas.dataset.graph] || MODES.ok;
    const W = canvas.clientWidth;
    const H = canvas.clientHeight;

    const geo = {};
    for (const n of NODES) {
      const el = document.createElement('div');
      el.className = 'node';
      if (n.kind !== 'agent') el.dataset.kind = n.kind;
      el.style.left = Math.round(LAYOUT.cols[n.col] * W - NODE_W / 2) + 'px';
      el.style.top = Math.round(LAYOUT.rows[n.row] * H) + 'px';
      el.style.width = NODE_W + 'px';
      el.innerHTML =
        (n.kind === 'decision' ? '<span class="kbadge">判断</span>' : '') +
        (opt.badNodes.indexOf(n.id) >= 0 ? '<div class="errdot">!</div>' : '') +
        '<div class="nt">' + n.title + '</div>' +
        (n.sub ? '<div class="ns">' + n.sub + '</div>' : '') +
        '<div class="anchor"></div>';
      if (opt.badNodes.indexOf(n.id) >= 0) el.dataset.bad = 'true';
      if (opt.selNode === n.id) el.dataset.sel = 'true';
      if (opt.src === n.id) el.dataset.src = 'true';
      if (opt.drop === n.id) el.dataset.drop = 'ok';
      canvas.appendChild(el);
      geo[n.id] = {
        el,
        x: el.offsetLeft,
        y: el.offsetTop,
        w: el.offsetWidth,
        h: el.offsetHeight,
      };
    }

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    const defs = document.createElementNS(svgNS, 'defs');
    // 颜色只从 DSH token 读（亮/暗由 body[data-ds-dark-theme] 决定），不在组件里写死主题色
    const cssTokens = getComputedStyle(document.body);
    const token = (name, fallback) => cssTokens.getPropertyValue(name).trim() || fallback;
    const colors = {
      gray: token('--dsw-alias-label-tertiary', '#81858c'),
      brand: token('--dsw-alias-state-business-primary', '#4176e6'),
      red: token('--dsw-alias-state-error-primary', '#ec1313'),
    };
    for (const k of Object.keys(colors)) {
      const m = document.createElementNS(svgNS, 'marker');
      m.setAttribute('id', 'ux-ar-' + k + '-' + canvas.dataset.graph);
      m.setAttribute('viewBox', '0 0 10 10');
      m.setAttribute('refX', '9');
      m.setAttribute('refY', '5');
      m.setAttribute('markerWidth', '7');
      m.setAttribute('markerHeight', '7');
      m.setAttribute('orient', 'auto-start-reverse');
      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', 'M0,0 L10,5 L0,10 z');
      path.setAttribute('fill', colors[k]);
      m.appendChild(path);
      defs.appendChild(m);
    }
    svg.appendChild(defs);
    canvas.insertBefore(svg, canvas.firstChild);

    const labels = [];
    for (const e of EDGES) {
      const s = geo[e.from];
      const t = geo[e.to];
      const sL = s.x;
      const sR = s.x + s.w;
      const sT = s.y;
      const sB = s.y + s.h;
      const sCx = s.x + s.w / 2;
      const sCy = s.y + s.h / 2;
      const tL = t.x;
      const tR = t.x + t.w;
      const tT = t.y;
      const tB = t.y + t.h;
      const tCx = t.x + t.w / 2;
      const tCy = t.y + t.h / 2;
      let pts;
      let lab;
      if (e.route === 'v') {
        pts = [
          [sCx, sB],
          [tCx, tT],
        ];
        lab = { x: Math.max(sCx, tCx) + 16, y: (sB + tT) / 2 };
      } else if (e.route === 'h') {
        pts = [
          [sR, sCy],
          [tL, tCy],
        ];
        lab = { x: (sR + tL) / 2, y: sCy - 14 };
      } else if (e.route === 'pass') {
        const y = sB + 26;
        pts = [
          [sCx, sB],
          [sCx, y],
          [tCx, y],
          [tCx, tT],
        ];
        lab = { x: (sCx + tCx) / 2, y: y - 14 };
      } else if (e.route === 'fail') {
        const x = sL - 48;
        pts = [
          [sL, sCy],
          [x, sCy],
          [x, tCy],
          [tL, tCy],
        ];
        lab = { x: x - 30, y: (sCy + tCy) / 2 };
      } else if (e.route === 'rework') {
        const y = sB + 30;
        pts = [
          [sCx, sB],
          [sCx, y],
          [tCx, y],
          [tCx, tB],
        ];
        lab = { x: (sCx + tCx) / 2, y: y + 15 };
      } else {
        const y = sT - 34;
        const x = tL - 48;
        pts = [
          [sCx, sT],
          [sCx, y],
          [x, y],
          [x, tCy],
          [tL, tCy],
        ];
        lab = { x: (sCx + x) / 2, y: y - 14 };
      }
      const bad = opt.badEdges.indexOf(e.id) >= 0;
      const sel = opt.selEdge === e.id;
      const isDefault = e.def === true || (opt.defaultEdges || []).indexOf(e.id) >= 0;
      const color = bad ? 'red' : sel || isDefault ? 'brand' : 'gray';
      const p = document.createElementNS(svgNS, 'path');
      p.setAttribute('d', poly(pts, 10));
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', colors[color]);
      p.setAttribute('stroke-width', bad ? 1.9 : sel ? 2.6 : isDefault ? 1.6 : 1.4);
      if (isDefault) p.setAttribute('stroke-dasharray', '5 4');
      p.setAttribute('marker-end', 'url(#ux-ar-' + color + '-' + canvas.dataset.graph + ')');
      svg.appendChild(p);
      if (sel) {
        // 选中边：两端画可拖拽的端点（重新连接用）
        for (const [hx, hy] of [pts[0], pts[pts.length - 1]]) {
          const dot = document.createElementNS(svgNS, 'circle');
          dot.setAttribute('cx', hx);
          dot.setAttribute('cy', hy);
          dot.setAttribute('r', '4.5');
          dot.setAttribute('fill', token('--dsw-alias-bg-base', '#fff'));
          dot.setAttribute('stroke', colors.brand);
          dot.setAttribute('stroke-width', '2');
          svg.appendChild(dot);
        }
      }

      if (e.label || isDefault || opt.overrides[e.id]) {
        const el = document.createElement('div');
        el.className = 'elabel';
        if (isDefault) el.dataset.default = 'true';
        if (bad) el.dataset.bad = 'true';
        if (sel) el.dataset.sel = 'true';
        el.style.left = Math.round(lab.x) + 'px';
        el.style.top = Math.round(lab.y) + 'px';
        el.textContent = opt.overrides[e.id] || (isDefault ? '默认' : e.label);
        labels.push(el);
      }
    }

    if (opt.ghost) {
      const s = geo[opt.ghost.from];
      const t = geo[opt.ghost.to];
      const x1 = s.x + s.w;
      const y1 = s.y + s.h / 2;
      const x2 = t.x - 4;
      const y2 = t.y + t.h / 2;
      const ghost = document.createElementNS(svgNS, 'path');
      ghost.setAttribute('d', 'M' + x1 + ',' + y1 + ' C' + (x1 + 70) + ',' + y1 + ' ' + (x2 - 60) + ',' + y2 + ' ' + x2 + ',' + y2);
      ghost.setAttribute('fill', 'none');
      ghost.setAttribute('stroke', colors.brand);
      ghost.setAttribute('stroke-width', '2');
      ghost.setAttribute('stroke-dasharray', '6 5');
      ghost.setAttribute('marker-end', 'url(#ux-ar-brand-' + canvas.dataset.graph + ')');
      svg.appendChild(ghost);
      const cursor = document.createElement('circle');
      cursor.setAttribute('cx', x2);
      cursor.setAttribute('cy', y2);
      cursor.setAttribute('r', '5');
      cursor.setAttribute('fill', colors.brand);
      cursor.setAttribute('stroke', token('--dsw-alias-bg-base', '#fff'));
      cursor.setAttribute('stroke-width', '2');
      svg.appendChild(cursor);
      const tip = document.createElement('div');
      tip.className = 'connect-tip';
      tip.style.left = Math.round((x1 + x2) / 2) + 'px';
      tip.style.top = Math.round((y1 + y2) / 2 - 16) + 'px';
      tip.textContent = '松开完成连线';
      canvas.appendChild(tip);
    }

    for (const el of labels) canvas.appendChild(el);

    const legend = document.createElement('div');
    legend.className = 'legend';
    legend.innerHTML =
      opt.badEdges.length > 0
        ? '<span><i></i>分支</span><span><i class="dash"></i>默认出口</span><span data-bad="true">红＝校验问题</span>'
        : '<span><i></i>分支</span><span><i class="dash"></i>默认出口</span><span>拖右侧圆点连线 · 空格拖拽平移 · 滚轮缩放</span>';
    canvas.appendChild(legend);
  }

  const run = () => document.querySelectorAll('.canvas[data-graph]').forEach(build);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();
