// Drawing the battle on the canvas. Part of Battlemap.html (see the list of files there)
"use strict";

/* =========================================================================
   RENDERING
   ========================================================================= */
const cv = $('cv'), ctx = cv.getContext('2d');
const imgCache = new Map();
function tokenImg(src) {
  if (!src) return null;
  let im = imgCache.get(src);
  if (!im) { im = new Image(); im.onload = requestRender; im.src = src; imgCache.set(src, im); }
  return im.complete && im.naturalWidth ? im : null;
}
function initials(name) {
  const w = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '?';
  if (w.length > 1 && /^\d+$/.test(w[w.length - 1])) return (w[0][0] + w[w.length - 1]).toUpperCase().slice(0, 3);
  return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase();
}
function pill(ctx, x, y, text, size, col, bg) {
  ctx.font = `600 ${size}px "Segoe UI",system-ui,sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + size*0.9, h = size*1.5;
  rr(ctx, x - w/2, y - h/2, w, h, h/2); ctx.fillStyle = bg || 'rgba(12,16,22,0.88)'; ctx.fill();
  ctx.strokeStyle = col; ctx.lineWidth = size*0.1; ctx.stroke();
  ctx.fillStyle = '#eef3f8'; ctx.fillText(text, x, y + size*0.04);
}

// Token art: the frame in the picture is the token's footprint, fitted into the bottom square of the image
// (taller pictures overflow upwards)
function artBox(cells) {
  const xs = cells.map(c => c.x), ys = cells.map(c => c.y), hw = HEX*SQRT3/2;
  const x0 = Math.min(...xs) - hw, x1 = Math.max(...xs) + hw, y0 = Math.min(...ys) - HEX, y1 = Math.max(...ys) + HEX;
  return { cx: (x0 + x1)/2, cy: (y0 + y1)/2, w: x1 - x0, h: y1 - y0 };
}
function drawArt(ctx, im, cells) {
  const b = artBox(cells), side = Math.max(b.w, b.h), h = side * im.naturalHeight / im.naturalWidth;
  ctx.drawImage(im, b.cx - side/2, b.cy + side/2 - h, side, h);
}
function drawToken(ctx, t, lw, hit) {
  const cells = tokenCells(t), col = SIDES[t.side].col, m = centroid(cells), art = tokenImg(t.art);
  const R = art ? Math.max(...cells.map(c => Math.hypot(c.x - m.x, c.y - m.y))) + HEX*0.95 : DISC[t.size]*HEX;
  const elsewhere = tokenFloor(t) !== focusFloor && !inBriefing(), veiled = inBriefing() && ui.gm && !briefShows(t);
  ctx.save(); if (t.hidden || elsewhere || veiled) ctx.globalAlpha = veiled ? 0.3 : 0.45;   // only the GM ever sees hidden tokens
  if (art) {   // a glow in the side's colour behind the art's own frame
    footprintPath(ctx, cells, HEX); ctx.fillStyle = `rgba(${col},0.14)`; ctx.fill();
    strokeEdges(ctx, outerEdges(cells, HEX), HEX*0.26, `rgba(${col},0.7)`);
    drawArt(ctx, art, cells);
  } else {
    if (cells.length > 1) {
      footprintPath(ctx, cells, HEX); ctx.fillStyle = `rgba(${col},0.16)`; ctx.fill();
      strokeEdges(ctx, outerEdges(cells, HEX), HEX*0.07, `rgba(${col},0.75)`);
    }
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3;
    circle(ctx, m.x, m.y, R); ctx.fillStyle = '#121820'; ctx.fill(); ctx.restore();
    const im = tokenImg(t.img);
    if (im) { ctx.save(); circle(ctx, m.x, m.y, R); ctx.clip(); ctx.drawImage(im, m.x - R, m.y - R, R*2, R*2); ctx.restore(); }
    else {
      const g = ctx.createRadialGradient(m.x, m.y - R*0.4, R*0.1, m.x, m.y, R);
      g.addColorStop(0, `rgba(${col},0.55)`); g.addColorStop(1, `rgba(${col},0.18)`);
      circle(ctx, m.x, m.y, R); ctx.fillStyle = g; ctx.fill();
      const txt = initials(t.name);
      ctx.font = `700 ${R*(txt.length > 2 ? 0.62 : 0.78)}px "Segoe UI",system-ui,sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#f4f8fc'; ctx.fillText(txt, m.x, m.y + R*0.04);
    }
    circle(ctx, m.x, m.y, R); ctx.strokeStyle = `rgb(${col})`; ctx.lineWidth = Math.max(R*0.12, HEX*0.07); ctx.stroke();
  }
  if (hit) { circle(ctx, m.x, m.y, R + HEX*0.12); ctx.strokeStyle = '#ff6b3d'; ctx.lineWidth = HEX*0.1; ctx.stroke(); }
  if (t.turn) {   // it's this token's turn: a glowing ring
    ctx.save(); ctx.shadowColor = TURN_GOLD; ctx.shadowBlur = 18 * view.scale * dprNow();
    circle(ctx, m.x, m.y, R + HEX*0.09); ctx.strokeStyle = TURN_GOLD; ctx.lineWidth = HEX*0.1; ctx.stroke(); ctx.restore();
  }
  if (ui.sel === t.id) {
    circle(ctx, m.x, m.y, R + HEX*(hit ? 0.27 : t.turn ? 0.24 : 0.15)); ctx.setLineDash([HEX*0.18, HEX*0.12]);
    ctx.strokeStyle = '#4fd1ff'; ctx.lineWidth = Math.max(lw*2.5, HEX*0.05); ctx.stroke(); ctx.setLineDash([]);
  }
  if (ui.showMarks) drawTokenMarks(ctx, t, m, R);
  if (ui.showNames && t.name) pill(ctx, m.x, m.y + R + HEX*0.22, t.name + (t.owner ? ` · ${t.mine ? 'you' : t.owner}` : '') + (elsewhere ? ` · ${floorName(tokenFloor(t))}` : ''), HEX*0.26, `rgba(${col},0.9)`);
  ctx.restore();
  if (t.hidden) pill(ctx, m.x, m.y - R - HEX*0.18, 'HIDDEN', HEX*0.22, '#ff6b3d', 'rgba(40,16,8,0.9)');
  if (t.turn) {
    const left = movesLeft(t), over = left != null && left < 0;
    pill(ctx, m.x, m.y - R - HEX*(t.hidden ? 0.56 : 0.24), left != null ? `Moved ${t.moved}/${t.speed}` : t.moved ? `Moved ${t.moved}` : 'Turn',
         HEX*0.24, over ? TURN_RED : TURN_GOLD, over ? 'rgba(60,14,10,0.92)' : null);
  }
}
const dprNow = () => window.devicePixelRatio || 1;

function drawArea(ctx, lw, A) {
  if (!A || !A.cells.length && !A.origin) return;
  if (A.cells.length) {
    footprintPath(ctx, A.cells, HEX); ctx.fillStyle = 'rgba(255,107,61,0.3)'; ctx.fill();
    strokeEdges(ctx, outerEdges(A.cells, HEX), HEX*0.07, '#ff6b3d');
  }
  if (A.origin) { ctx.setLineDash([HEX*0.15, HEX*0.1]); strokeEdges(ctx, outerEdges(A.origin, HEX), HEX*0.06, '#4fd1ff'); ctx.setLineDash([]); }
  if (A.kind === 'blast' && A.center) {
    const p = axToPx(A.center.q, A.center.r);
    ctx.beginPath(); ctx.moveTo(p.x - HEX*0.3, p.y); ctx.lineTo(p.x + HEX*0.3, p.y); ctx.moveTo(p.x, p.y - HEX*0.3); ctx.lineTo(p.x, p.y + HEX*0.3);
    ctx.strokeStyle = '#ffd2c2'; ctx.lineWidth = HEX*0.06; ctx.stroke();
    if (A.origin && A.range != null) {
      const c = centroid(A.origin); ctx.setLineDash([HEX*0.2, HEX*0.15]);
      ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(p.x, p.y); ctx.strokeStyle = 'rgba(255,210,194,0.7)'; ctx.lineWidth = HEX*0.04; ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

// A symbol and a short note at the end of the ruler: "-1d6" for cover or being engaged, or that the target is in Threat
function rulerTip(ctx, x, y, type, text) {
  const size = 15, look = tileLook(type), sym = new Path2D();
  ctx.font = `600 ${size}px "Segoe UI",system-ui,sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const tw = ctx.measureText(text).width, w = tw + size*2.3, h = size*1.5, left = x - w/2;
  rr(ctx, left, y - h/2, w, h, h/2); ctx.fillStyle = 'rgba(12,16,22,0.92)'; ctx.fill();
  ctx.strokeStyle = `rgb(${look.sym})`; ctx.lineWidth = size*0.1; ctx.stroke();
  TILE_SYMBOLS[type](sym, left + size*0.85, y, size*0.42); strokeSymbols(ctx, type, sym, 1.5);
  ctx.fillStyle = '#eef3f8'; ctx.fillText(text, left + size*1.5, y + size*0.04);
}
// Small symbols on the token's rim, on the side the cover tile or enemy is on
function drawTokenMarks(ctx, t, m, R) {
  for (const { angle, type } of tokenMarks(t)) {
    const x = m.x + Math.cos(angle)*R, y = m.y + Math.sin(angle)*R, s = HEX*0.1, sym = new Path2D();
    circle(ctx, x, y, s*1.55); ctx.fillStyle = 'rgba(12,15,20,0.9)'; ctx.fill();
    TILE_SYMBOLS[type](sym, x, y, s); strokeSymbols(ctx, type, sym, HEX*0.025);
  }
}
function drawRuler(ctx, lw, M, labels) {
  if (!M) return;
  const tint = c => { const v = S.cells[keyOf(c.q, c.r)]; return v === 'hard' ? 'rgba(255,90,74,0.45)' : v === 'light' ? 'rgba(120,230,130,0.4)' : 'rgba(79,209,255,0.28)'; };
  M.path.forEach(c => { ctx.beginPath(); hexSub(ctx, c.x, c.y, HEX*0.86); ctx.fillStyle = tint(c); ctx.fill(); });
  const a = axToPx(M.a.q, M.a.r), b = axToPx(M.b.q, M.b.r);
  ctx.lineCap = 'round';
  if (M.aim) {   // which hex of the big token it's aimed at: dashed when the ruler chose it, solid when you did
    ctx.beginPath(); hexSub(ctx, b.x, b.y, HEX*0.86); ctx.setLineDash(M.aim === 'closest' ? [HEX*0.16, HEX*0.11] : []);
    ctx.strokeStyle = '#4fd1ff'; ctx.lineWidth = HEX*0.07; ctx.stroke(); ctx.setLineDash([]);
  }
  if (M.centres) {   // with a big token the range line isn't the one that decides soft cover, so show that one too
    const [ca, cb] = M.centres;
    ctx.beginPath(); ctx.moveTo(ca.x, ca.y); ctx.lineTo(cb.x, cb.y); ctx.setLineDash([HEX*0.14, HEX*0.14]);
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = HEX*0.035; ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = HEX*0.16; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.strokeStyle = '#4fd1ff'; ctx.lineWidth = HEX*0.07; ctx.stroke();
  for (const p of [a, b]) { circle(ctx, p.x, p.y, HEX*0.14); ctx.fillStyle = '#4fd1ff'; ctx.fill(); }
  labels.push({ x: b.x, y: b.y, text: `Range ${M.d}`, col: '#4fd1ff' });
  // stacked above the range: what an attack along this line would run into
  const tips = [];
  if (M.tcover && M.tcover.kind) tips.push([coverSymbol(M.tcover.kind), COVER_TIP[M.tcover.kind]]);
  if (M.engaged.length) tips.push(['engaged', ENGAGED_TIP]);
  if (M.inThreat) tips.push(['threat', 'In Threat']);
  tips.forEach(([type, text], i) => labels.push({ x: b.x, y: b.y, tip: type, text, lift: 27*(i + 1) }));
}

function requestRender() { if (!renderQueued) { renderQueued = true; requestAnimationFrame(render); } }
let renderQueued = false, lastInfo = '', dragMove = null;
const TRAIL_MS = 5000;   // how long a move's trail takes to fade away
const TURN_GOLD = '#ffc94d', TURN_RED = '#ff4b3e';
// `left` is what the token had left before this move, so its extra stays red after the move is counted
function addTrail(id, m, left) { if (m) ui.trails = ui.trails.filter(tr => tr.id !== id).concat({ id, m, left, at: performance.now() }); }
// The map itself (background, cover, buildings, floors, zones) rarely changes, but the screen redraws every frame
// while move trails and shared marks fade, and on every mouse move. So the map is drawn once into a hidden canvas
// and copied onto the screen; it is only drawn again when the map, the view or a display setting changes.
const mapCache = { cv: document.createElement('canvas'), key: [] };
function drawMapCached(dpr, lw) {
  const key = [S, bgImg, S.showGrid, S.gridOpacity, S.bgOpacity, focusFloor, inBriefing() && JSON.stringify(net.brief.layers),
               view.scale, view.ox, view.oy, dpr, cv.width, cv.height];
  const c = mapCache.cv;
  if (key.length !== mapCache.key.length || key.some((v, i) => v !== mapCache.key[i])) {
    mapCache.key = key;
    if (c.width !== cv.width || c.height !== cv.height) { c.width = cv.width; c.height = cv.height; }
    const mc = c.getContext('2d');
    mc.setTransform(1, 0, 0, 1, 0, 0); mc.clearRect(0, 0, c.width, c.height);
    mc.setTransform(dpr*view.scale, 0, 0, dpr*view.scale, dpr*view.ox, dpr*view.oy);
    if (inBriefing()) drawBriefingMap(mc, lw); else drawMapLayers(mc, lw);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(c, 0, 0);
}
if (document.fonts) document.fonts.ready.then(() => { mapCache.key = []; requestRender(); });   // labels drawn before the font arrived
function render() {
  renderQueued = false;
  const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w*dpr) || cv.height !== Math.round(h*dpr)) { cv.width = Math.round(w*dpr); cv.height = Math.round(h*dpr); }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
  if (!S) return;
  const lw = 1.2 / view.scale, labels = [];
  drawMapCached(dpr, lw);
  ctx.setTransform(dpr*view.scale, 0, 0, dpr*view.scale, dpr*view.ox, dpr*view.oy);

  if (ui.hover && ui.tool !== 'move' && !ui.panning) {
    const p = axToPx(ui.hover.q, ui.hover.r); ctx.beginPath(); hexSub(ctx, p.x, p.y, HEX);
    ctx.strokeStyle = 'rgba(255,107,61,0.8)'; ctx.lineWidth = lw*2; ctx.stroke();
  }
  const A = computeArea(), M = computeRuler();
  drawArea(ctx, lw, A);

  const D = ui.drag && ui.drag.moved ? ui.drag : null;
  if (D) {   // where the dragged token started
    const t = tokenById(D.id), from = tokenCells({ ...t, q: D.from.q, r: D.from.r }), b = centroid(tokenCells(t));
    ctx.setLineDash([HEX*0.15, HEX*0.1]); strokeEdges(ctx, outerEdges(from, HEX), HEX*0.06, 'rgba(255,255,255,0.6)'); ctx.setLineDash([]);
    const m = dragMove = movePath(t, D.from, { q: t.q, r: t.r });
    drawMovePath(ctx, m, 'rgba(255,255,255,0.85)');
    labels.push({ x: b.x, y: b.y - DISC[t.size]*HEX, text: (m ? moveText(m) : `No clear path (${hd(D.from, t)} straight)`) + (moveWarnings(m).length ? ' ⚠' : ''),
                  col: m && (m.extra || moveWarnings(m).length) ? `rgb(${EFFECTS.difficult.col})` : '#ffffff' });
  }
  // recent moves fade out, so everyone sees what just happened (on every screen, whoever made the move)
  const now = performance.now();
  ui.trails = ui.trails.filter(tr => {
    const age = (now - tr.at) / TRAIL_MS, t = tokenById(tr.id);
    if (age >= 1 || !t || !seen(t) || (D && D.id === tr.id)) return false;
    ctx.save(); ctx.globalAlpha = 1 - age; drawMovePath(ctx, tr.m, 'rgba(255,255,255,0.8)', false, tr.left); ctx.restore();
    return true;
  });
  if (ui.trails.length) requestRender();
  const hit = new Set(A ? A.hits.map(t => t.id) : []);
  const onTop = t => tokenFloor(t) === focusFloor ? 1 : 0;
  for (const t of shown().sort((a, b) => onTop(a) - onTop(b))) drawToken(ctx, t, lw, hit.has(t.id));
  drawRuler(ctx, lw, M, labels);
  if (M && M.move && !inBriefing()) drawMovePath(ctx, M.move, `rgba(${EFFECTS.difficult.col},0.9)`, !M.detour);
  drawMarks(ctx, labels);

  // labels at a fixed on-screen size
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (const L of labels) {
    const x = L.x*view.scale + view.ox, y = L.y*view.scale + view.oy - 26;
    if (L.tip) rulerTip(ctx, x, y - L.lift, L.tip, L.text); else pill(ctx, x, y, L.text, 15, L.col);
  }
  updateInfo(A, M, D ? dragMove : null);
}

function updateInfo(A, M, Dm) {
  const lines = [];
  if (M) {
    let t = `<b>Range ${M.d}</b>`;
    if (M.from || M.to) t += ` · ${esc(M.from || 'hex')} → ${esc(M.to || 'hex')}`;
    lines.push(t);
    const md = moveDetail(M.move);
    if (M.showMove) {
      let mv = `${moveText(M.move)}${md ? ` <span class="warn">(${md})</span>` : ''}`;
      if (M.detour) mv += ` <span class="muted">by the dotted route; straight ${M.straight ? 'would cost ' + M.straight.cost : 'is blocked'}</span>`;
      lines.push(mv);
      moveWarnings(M.move).forEach(w => lines.push(`<span class="warn">${w}</span>`));
    }
    if (M.aim) {
      lines.push(`<span class="muted">${M.aim === 'closest' ? `Aimed at the closest hex of ${esc(M.to)}.` : `Aimed at this hex of ${esc(M.to)}${M.closest ? ` (its closest is range ${M.closest})` : ''}.`} Hold Shift, or right-drag the end, to choose.</span>`);
    }
    if (M.centres && M.tcover && M.tcover.kind === 'soft') lines.push(`<span class="muted">The thin dashed line, centre to centre, decides soft cover.</span>`);
    if (M.tcover && (M.to || M.tcover.kind)) lines.push(`${M.to ? esc(M.to) : 'A target there'} has <b>${coverText(M.tcover)}</b> against ranged attacks <span class="muted">(melee and tech ignore cover)</span>`);
    if (M.engaged.length) lines.push(`<span class="warn">${esc(M.from)} is engaged by ${names(M.engaged)}: +1 Difficulty on ranged attacks (${ENGAGED_TIP})</span>`);
    if (M.inThreat) lines.push(`<span class="warn">${esc(M.to)} is inside ${esc(M.from)}'s Threat: Overwatch if it starts moving</span>`);
    const c = [];
    if (M.cover.hard) c.push(`${M.cover.hard} hard cover hex${M.cover.hard > 1 ? 'es' : ''}`);
    if (M.cover.light) c.push(`${M.cover.light} light cover hex${M.cover.light > 1 ? 'es' : ''}`);
    if (c.length && !M.centres) lines.push(`<span class="warn">On the path: ${c.join(', ')}</span>`);
  }
  if (A) {
    const name = { line:'Line', cone:'Cone', blast:'Blast', burst:'Burst' }[A.kind];
    let t = `<b>${name} ${A.X}</b> · ${A.cells.length} hex${A.cells.length === 1 ? '' : 'es'}`;
    if (A.kind === 'blast' && A.range != null) t += ` · centre at range ${A.range}`;
    lines.push(t);
    lines.push(A.hits.length ? 'Hits: ' + A.hits.map(h => {
      const c = A.covers.get(h.id); return esc(h.name) + (c.kind ? ` <span class="muted">(${c.kind} cover, ${COVER_TIP[c.kind]})</span>` : '');
    }).join(', ') : '<span class="muted">No tokens caught</span>');
    if (A.engaged.length) lines.push(`<span class="warn">${esc(A.attacker.name)} is engaged by ${names(A.engaged)}: +1 Difficulty on ranged attacks (${ENGAGED_TIP})</span>`);
  }
  if (Dm) {
    lines.push(`<b>${moveText(Dm)}</b>${moveDetail(Dm) ? ` <span class="warn">(${moveDetail(Dm)})</span>` : ''}`);
    moveWarnings(Dm).forEach(w => lines.push(`<span class="warn">${w}</span>`));
  }
  const html = lines.join('<br>');
  if (html !== lastInfo) { lastInfo = html; $('info').innerHTML = html; $('info').hidden = !html; }
}

function fitView() {
  const w = cv.clientWidth, h = cv.clientHeight;
  view.scale = Math.min((w - 40) / gridW(), (h - 40) / gridH());
  view.ox = (w - gridW()*view.scale) / 2; view.oy = (h - gridH()*view.scale) / 2;
  requestRender();
}
function centerOn(t) {
  const m = centroid(tokenCells(t));
  view.ox = cv.clientWidth/2 - m.x*view.scale; view.oy = cv.clientHeight/2 - m.y*view.scale; requestRender();
}
