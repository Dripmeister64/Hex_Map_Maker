// Tokens and the Lancer rules: footprints, range, areas, movement, cover, Threat. Part of Battlemap.html (see the list of files there)
"use strict";

/* =========================================================================
   TOKENS & LANCER RULES
   ========================================================================= */
const SIDES = {
  pc:      { label:'Player',  group:'Players',  col:'79,209,255'  },
  ally:    { label:'Ally',    group:'Allies',   col:'111,209,138' },
  hostile: { label:'Hostile', group:'Hostiles', col:'255,90,74'   },
  neutral: { label:'Neutral', group:'Neutral',  col:'214,190,92'  },
};
const SIZES = [0.5, 1, 2, 3, 4];
const sizeLabel = s => s === 0.5 ? '½' : String(s);
// Hex footprints by Size: odd sizes centre on a hex, even sizes on the corner where three hexes meet
// Shapes match the token art frames: Size 2 is one hex above two, Size 4 is rows of 3, 4, 3 and 2
const TRI = [[0,0],[1,0],[0,1]];
const TOKEN_FP = {
  0.5: [[0,0]], 1: [[0,0]], 2: [[0,0],[-1,1],[0,1]], 3: FLOWER,
  4: [...new Set(TRI.flatMap(([q, r]) => brushCells({ q, r }, 1).map(c => c.q + ',' + c.r)))].map(k => k.split(',').map(Number)),
};
const DISC = { 0.5: 0.5, 1: 0.8, 2: 1.2, 3: 1.7, 4: 2.15 };   // token disc radius, in hex radii
const TOOL_HINTS = {
  move:  'Drag tokens to move them; they snap to the hexes. The cheapest route and its movement cost are shown. Drag empty space to pan.',
  movePlayer: '',   // the "What you can do" card already says it
  line:  'Line X: press on a token (or hex) and drag to aim. X hexes long, 1 wide.',
  cone:  'Cone X: press on a token and drag to aim. X hexes long, X wide at the far end.',
  blast: 'Blast X: press on the attacker and drag to the target hex. Shows the range to the centre.',
  burst: 'Burst X: click a token. Every hex within X of its space, including its own; the user isn\'t hit.',
};

const hd = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
const hkey = c => c.q + ',' + c.r;
const cellAt = (q, r) => { const p = axToPx(q, r); return { q, r, x: p.x, y: p.y }; };
function tokenCells(t) {
  return TOKEN_FP[t.size].map(([dq, dr]) => { const [a, b] = rotAx(dq, dr, t.rot); return cellAt(t.q + a, t.r + b); });
}
const tokenById = id => B.tokens.find(t => t.id === id) || null;
const tokenFloor = t => nearestFloor(t, t.floor || 0);   // the floor it stands on, even if the map changed under it
// Player view: the table screen moves and edits every player and ally token; a player who joined by name only
// the ones they have claimed (allies they deploy are theirs straight away). Only allies can be deployed or
// removed. Everything else needs GM mode, and hidden tokens don't exist for players at all.
// The server checks all of this again.
const playerSide = t => t.side === 'pc' || t.side === 'ally';
const seen = t => ui.gm || !t.hidden;
const canMove = t => ui.gm || (net.role === 'player' ? !!t.mine : net.role === 'table' && playerSide(t));
const canRemove = t => ui.gm || (t.side === 'ally' && canMove(t));
const whyLocked = t => !playerSide(t) ? `${t.name} is run by the GM`
  : t.owner ? `${t.name} is played by ${t.owner}` : net.role === 'player' ? `Press C to claim ${t.name}, then move it` : `Join as a player, then press C to claim ${t.name}`;
const shown = () => B.tokens.filter(seen);
function tokenAt(h) {   // the floor in focus goes first, so you can pick a token on a bridge or the one under it
  let other = null;
  for (let i = B.tokens.length - 1; i >= 0; i--) {
    const t = B.tokens[i];
    if (!seen(t) || !tokenCells(t).some(c => c.q === h.q && c.r === h.r)) continue;
    if (tokenFloor(t) === focusFloor) return t;
    other = other || t;
  }
  return other;
}
const fits = cells => cells.every(c => inB(c.q, c.r));
// What's left of a token's Speed this turn; null when its movement isn't being limited. Going over is allowed
// (some effects boost Speed for a turn), it's just marked.
const movesLeft = t => t && t.turn && t.limit && t.speed != null ? t.speed - t.moved : null;

// An "origin" is a token (follows it if it moves) or a single hex
function originAt(h) { const t = tokenAt(h); return t ? { token: t.id } : { q: h.q, r: h.r }; }
function originCells(o) {
  if (!o) return null;
  if (o.token != null) { const t = tokenById(o.token); return t ? tokenCells(t) : null; }
  return [cellAt(o.q, o.r)];
}
const originName = o => o && o.token != null ? (tokenById(o.token) || {}).name : null;

// Range in Lancer is counted from the edge of one space to the edge of the other
function setDist(A, Bc) {
  let best = { d: Infinity, a: null, b: null };
  for (const a of A) for (const b of Bc) { const d = hd(a, b); if (d < best.d) best = { d, a, b }; }
  return best;
}
function hexLine(a, b) {
  const n = hd(a, b), out = [];
  for (let i = 0; i <= n; i++) {
    const t = n ? i / n : 0;
    out.push(axRound(a.q + (b.q - a.q)*t + 1e-6, a.r + (b.r - a.r)*t + 1e-6));
  }
  return out;
}
function pxFrac(x, y) { const px = x - HEX*SQRT3/2, py = y - HEX; return { q: (px/SQRT3 - py/3) / HEX, r: (2/3 * py) / HEX }; }

// Line X: X hexes in a straight line, leaving from the side of the space facing the target
function lineArea(F, P, X) {
  const c = centroid(F); let dx = P.x - c.x, dy = P.y - c.y; const L = Math.hypot(dx, dy);
  if (L < HEX*0.3) return [];
  dx /= L; dy /= L;
  let s = F[0], best = -Infinity;
  for (const h of F) { const v = (h.x - c.x)*dx + (h.y - c.y)*dy; if (v > best + 1e-6) { best = v; s = h; } }
  const f0 = pxFrac(s.x, s.y), f1 = pxFrac(s.x + dx, s.y + dy), dq = f1.q - f0.q, dr = f1.r - f0.r;
  const k = (X + 1) / ((Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2);
  const inF = new Set(F.map(hkey)), out = [];
  for (const h of hexLine(s, axRound(s.q + dq*k, s.r + dr*k))) {
    if (inF.has(hkey(h))) continue;
    out.push(cellAt(h.q, h.r)); if (out.length === X) break;
  }
  return out;
}
// Cone X: a triangle of hexes, 1 wide next to the space and X wide X hexes out: row k holds k hexes, all
// k away from the space. Of the triangles that fit that, the one pointing closest to the cursor wins.
function coneArea(F, P, X) {
  const c = centroid(F), want = Math.atan2(P.y - c.y, P.x - c.x);
  if (Math.hypot(P.x - c.x, P.y - c.y) < HEX*0.3) return [];
  const inF = new Set(F.map(hkey)), apexes = new Map();
  for (const h of F) for (const [dq, dr] of DIRS) { const n = { q: h.q + dq, r: h.r + dr }; if (!inF.has(hkey(n))) apexes.set(hkey(n), n); }
  let best = [], bestDiff = Infinity;
  for (const A of apexes.values()) for (let d = 0; d < 6; d++) {
    const D1 = DIRS[d], D2 = DIRS[(d + 1) % 6], cells = []; let ok = true;
    for (let a = 0; a < X && ok; a++) for (let b = 0; a + b < X; b++) {
      const q = A.q + a*D1[0] + b*D2[0], r = A.r + a*D1[1] + b*D2[1];
      if (inF.has(q + ',' + r)) { ok = false; break; }
      cells.push(cellAt(q, r));
    }
    if (!ok || !cells.every(h => { const k = h.q - A.q, l = h.r - A.r; return setDist(F, [h]).d === 1 + hd({ q: 0, r: 0 }, { q: k, r: l }); })) continue;
    const m = centroid(cells); let diff = Math.abs(Math.atan2(m.y - c.y, m.x - c.x) - want);
    if (diff > Math.PI) diff = TAU - diff;
    if (diff < bestDiff - 1e-9) { bestDiff = diff; best = cells; }
  }
  return best;
}
// Burst X: every hex within X of the space, including the space itself (the user isn't hit by their own burst)
function burstArea(F, X) {
  const out = new Map();
  for (const h of F) for (const c of brushCells(h, X)) out.set(hkey(c), cellAt(c.q, c.r));
  return [...out.values()];
}

// Movement (Lancer): a step costs 1, or 2 if any hex the token steps into is difficult terrain or any part of
// it crosses a climb (they don't stack). Floors: see floorStep. Dangerous terrain costs nothing extra, but routes
// avoid it if they can. f is the floor the token is on.
function stepInfo(cells, dq, dr, f) {
  const own = new Set(cells.map(hkey)), to = cells.map(c => ({ q: c.q + dq, r: c.r + dr }));
  const entered = to.filter(c => !own.has(hkey(c))), fx = c => S.effects[keyOf(c.q, c.r)];
  const difficult = entered.some(c => fx(c) === 'difficult'), dangerous = entered.some(c => fx(c) === 'dangerous');
  const climb = cells.some((c, i) => floorStep(c, nearestFloor(c, f), to[i]).climb);
  return { cost: difficult || climb ? 2 : 1, difficult, climb, dangerous };
}
// Other characters: anyone who isn't an ally blocks the way if they are the mover's Size or larger, and moving
// next to a hostile of that Size stops movement (engagement) unless the mover started next to them.
// Only characters the viewer can see count, so hidden tokens give nothing away.
const team = t => t.side === 'pc' || t.side === 'ally' ? 'friendly' : t.side;
const hostileTo = (a, b) => (team(a) === 'friendly' && b.side === 'hostile') || (a.side === 'hostile' && team(b) === 'friendly');
const othersSig = t => t.id == null ? '' : shown().filter(o => o.id !== t.id).map(o => [o.id, o.q, o.r, o.size, o.rot, o.side, o.floor]).join(';');
let pathMemo = { key: null, val: null };
function moveRules(t, from, to) {
  const fp = TOKEN_FP[t.size].map(([dq, dr]) => rotAx(dq, dr, t.rot));
  const cellsAt = (q, r) => fp.map(([a, b]) => ({ q: q + a, r: r + b }));
  const start = cellsAt(from.q, from.r), end = cellsAt(to.q, to.r), startFloor = nearestFloor(from, from.floor || 0), at = (k, f) => k + '@' + f;
  // the start and end positions are always allowed (e.g. standing on a roof); the warnings explain the rest
  const own = new Set([...start, ...end].map(hkey));
  const others = t.id == null ? [] : shown().filter(o => o.id !== t.id);
  const blockers = new Set(), zone = new Map();
  for (const o of others) {
    const oc = tokenCells(o);
    const oFloor = tokenFloor(o);   // only characters on the same floor get in the way
    if (team(o) !== team(t) && o.size >= t.size) oc.forEach(c => blockers.add(at(hkey(c), oFloor)));
    if (hostileTo(t, o) && o.size >= t.size && (oFloor !== startFloor || setDist(start, oc).d > 1))
      for (const c of oc) for (const [dq, dr] of DIRS) { const k = at((c.q + dq) + ',' + (c.r + dr), oFloor); if (!zone.has(k)) zone.set(k, o); }
  }
  // building roofs are hard cover but can be walked on; getting up there costs a climb at the wall
  const openMemo = new Map(), roofs = roofHexes();
  const open = (q, r, f) => {
    const k = at(q + ',' + r, f); let v = openMemo.get(k);
    if (v === undefined) openMemo.set(k, v = cellsAt(q, r).every(c => {
      const ck = hkey(c), mk = keyOf(c.q, c.r), overIt = f > 0 && levelsOf(c).length > 1;   // a bridge passes over hard cover
      return inB(c.q, c.r) && (own.has(ck) || ((!ui.hardBlocks || S.cells[mk] !== 'hard' || roofs.has(mk) || overIt) && !blockers.has(at(ck, f))));
    }));
    return v;
  };
  const engagedBy = (q, r, f) => { for (const c of cellsAt(q, r)) { const o = zone.get(at(hkey(c), f)); if (o) return o; } return null; };
  // the route as a list of token positions, with what each step cost and anything the table should know
  const result = path => {
    const steps = path.slice(1).map((n, i) => ({ ...stepInfo(cellsAt(path[i].q, path[i].r), n.q - path[i].q, n.r - path[i].r, path[i].f), q: n.q, r: n.r }));
    const cost = steps.reduce((a, st) => a + st.cost, 0), last = path[path.length - 1], endSet = new Set(cellsAt(last.q, last.r).map(hkey));
    return {
      cost, hexes: steps.length, extra: cost - steps.length, path, steps, fp, floor: last.f, id: t.id,
      danger: steps.filter(st => st.dangerous).length,
      engagedBy: steps.length ? engagedBy(last.q, last.r, last.f) : null,
      occupied: steps.length ? shown().filter(o => o.id !== t.id && tokenFloor(o) === last.f && tokenCells(o).some(c => endSet.has(hkey(c)))) : [],
      overwatch: steps.length ? others.filter(o => hostileTo(t, o) && tokenFloor(o) === startFloor && setDist(start, tokenCells(o)).d <= (o.threat || 1)) : [],
    };
  };
  return { cellsAt, open, engagedBy, result, startFloor };
}
// `to.floor` says which of the end hex's floors to end on. Without it: the floor in focus, if that's above the main
// floor and the hex has it; otherwise whichever floor is cheapest to reach.
function movePath(t, from, to) {
  const want = to.floor != null ? nearestFloor(to, to.floor) : focusFloor > 0 && onFloor(to, focusFloor) ? focusFloor : null;
  const key = [t.id, t.size, t.rot, from.q, from.r, from.floor, to.q, to.r, want, ui.hardBlocks, othersSig(t)].join();
  if (pathMemo.key === key) return pathMemo.val;
  const { cellsAt, open, engagedBy, result, startFloor } = moveRules(t, from, to);
  // weights are 512 × movement cost, +1 per step into dangerous terrain: the cheapest route first, then the safest
  let val = null, found = null;
  const fk = p => hkey(p) + '@' + p.f, begin = { q: from.q, r: from.r, f: startFloor };
  const dist = new Map([[fk(begin), 0]]), prev = new Map(), buckets = [[begin]];
  search: for (let d = 0; d < buckets.length; d++) for (const p of buckets[d] || []) {
    if (dist.get(fk(p)) !== d) continue;
    if (p.q === to.q && p.r === to.r) {
      if (want == null || p.f === want) { found = p; break search; }
      found = found || p;                              // in case the floor it should end on can't be reached
    }
    if (p !== begin && engagedBy(p.q, p.r, p.f)) continue;   // engagement stops movement here
    const cells = cellsAt(p.q, p.r);
    for (const [dq, dr] of DIRS) {
      const n = { q: p.q + dq, r: p.r + dr }; n.f = floorStep(p, p.f, n).level;
      const nk = fk(n);
      if (!open(n.q, n.r, n.f)) continue;
      const st = stepInfo(cells, dq, dr, p.f), nd = d + st.cost*512 + (st.dangerous ? 1 : 0);
      if (dist.has(nk) && dist.get(nk) <= nd) continue;
      dist.set(nk, nd); prev.set(nk, p); (buckets[nd] = buckets[nd] || []).push(n);
    }
  }
  if (found) {
    const path = [found]; for (let k = fk(found); prev.has(k); k = fk(path[0])) path.unshift(prev.get(k));
    val = result(path);
  }
  pathMemo = { key, val };
  return val;
}
// Moving along the measured straight line instead; null if something blocks it or engagement stops it early
function straightPath(t, from, to) {
  const { open, engagedBy, result, startFloor } = moveRules(t, from, to), path = hexLine(from, to).map(p => ({ ...p }));
  path.forEach((p, i) => { p.f = i ? floorStep(path[i - 1], path[i - 1].f, p).level : startFloor; });
  const ok = path.slice(1).every((p, i) => open(p.q, p.r, p.f) && (i === path.length - 2 || !engagedBy(p.q, p.r, p.f)));
  return ok ? result(path) : null;
}
const moveText = m => m ? `Move ${m.cost}` + (m.extra ? ` (${m.hexes} + ${m.extra} extra)` : '') : 'No clear path';
function moveDetail(m) {
  if (!m || !m.extra) return '';
  const d = m.steps.filter(s => s.difficult).length, c = m.steps.filter(s => s.climb).length;
  return [d && `${d} into difficult terrain`, c && `${c} climb${c > 1 ? 's' : ''}`].filter(Boolean).join(', ');
}
const names = list => list.map(o => esc(o.name)).join(', ');
function moveWarnings(m) {
  if (!m) return [];
  const w = [];
  if (m.engagedBy) w.push(`Engaged by ${esc(m.engagedBy.name)}: movement stops here`);
  if (m.occupied.length) w.push(`Can't end a move in ${names(m.occupied)}'s space`);
  if (m.danger) w.push(`Enters dangerous terrain: Engineering check or take 5 damage`);
  if (m.overwatch.length) w.push(`Starts inside the Threat of ${names(m.overwatch)}: may provoke Overwatch`);
  const left = movesLeft(tokenById(m.id));
  if (left != null && m.cost > left) w.push(`Not enough movement: this costs ${m.cost}, ${Math.max(0, left)} left this turn. The extra ${m.cost - Math.max(0, left)} shows in red`);
  return w;
}

// Lancer cover against ranged attacks. Hard cover: the target is next to hard cover and every line from the
// attacker's space to the target's passes through hard cover (otherwise the target is flanked). Soft cover: the
// line between their centres passes light cover, or hard cover the target isn't next to.
// Cover belongs to the whole token: soft cover goes by the line between the two centres, hard cover by every line
// between their spaces. A shooter's own hard cover doesn't obscure their attacks: they shoot over, through or around it. So hard cover next
// to `shooter` doesn't count, unless it's next to the target too. A blast has no shooter at its centre.
function coverBetween(A, T, shooter = A) {
  const skip = new Set([...A, ...T].map(hkey)), touches = (c, cells) => cells.some(x => hd(c, x) === 1);
  const cover = c => {
    if (skip.has(hkey(c))) return null;
    const v = S.cells[keyOf(c.q, c.r)];
    return v === 'hard' && touches(c, shooter) && !touches(c, T) ? null : v;
  };
  const blocked = (a, b, e) => {
    const n = hd(a, b);
    for (let i = 1; i < n; i++) { const h = axRound(a.q + (b.q - a.q)*i/n + e, a.r + (b.r - a.r)*i/n + e); if (cover(h) === 'hard') return true; }
    return false;
  };
  const nextToHard = T.some(c => DIRS.some(([dq, dr]) => cover({ q: c.q + dq, r: c.r + dr }) === 'hard'));
  const clear = A.some(a => T.some(b => !blocked(a, b, 1e-6) || !blocked(a, b, -1e-6)));
  if (nextToHard && !clear) return { kind: 'hard', flanked: false };
  const ca = centroid(A), cb = centroid(T), n = Math.ceil(Math.hypot(cb.x - ca.x, cb.y - ca.y) / (HEX*0.2));
  for (let i = 1; i < n; i++) {
    const h = pxToAx(ca.x + (cb.x - ca.x)*i/n, ca.y + (cb.y - ca.y)*i/n);
    if (cover(h)) return { kind: 'soft', flanked: nextToHard };
  }
  return { kind: null, flanked: nextToHard };
}
// Each point of Difficulty takes 1d6 off the attack roll
const COVER_TIP = { soft: '-1d6', hard: '-2d6' }, ENGAGED_TIP = '-1d6', coverSymbol = kind => kind === 'hard' ? 'hard' : 'light';
const coverText = c => c.kind === 'hard' ? 'hard cover (+2 Difficulty, -2d6)' : c.kind === 'soft' ? 'soft cover (+1 Difficulty, -1d6)'
  : c.flanked ? 'no cover (flanked)' : 'no cover';
// The cover tiles right next to a token, one for each of the six directions (hard cover counts over light)
function coverAround(t) {
  const cells = tokenCells(t), own = new Set(cells.map(hkey)), m = centroid(cells), sides = new Map();
  for (const c of cells) for (const [dq, dr] of DIRS) {
    const n = cellAt(c.q + dq, c.r + dr), type = inB(n.q, n.r) && !own.has(hkey(n)) ? S.cells[keyOf(n.q, n.r)] : null;
    if (!COVER[type]) continue;
    const side = ((Math.round(Math.atan2(n.y - m.y, n.x - m.x) / (Math.PI/3)) % 6) + 6) % 6;
    if (sides.get(side) !== 'hard') sides.set(side, type);
  }
  return [...sides].map(([side, type]) => ({ side, type }));
}
// Enemies on the same floor: next to one is engaged, which already means being inside its Threat, so the Threat mark is
// for an enemy further off with a longer reach. Only characters the viewer can see count, so hidden tokens give nothing away.
function enemiesAround(t) {
  const cells = tokenCells(t), m = centroid(cells), f = tokenFloor(t), out = [];
  for (const o of shown()) {
    if (o.id === t.id || !hostileTo(t, o) || tokenFloor(o) !== f) continue;
    const oc = tokenCells(o), d = setDist(cells, oc).d, type = d === 1 ? 'engaged' : d <= (o.threat || 1) ? 'threat' : null;
    if (!type) continue;
    const c = centroid(oc);
    out.push({ side: ((Math.round(Math.atan2(c.y - m.y, c.x - m.x) / (Math.PI/3)) % 6) + 6) % 6, type, by: o });
  }
  return out;
}
// Everything to mark on a token's rim, one of each kind per side, spread out if a side has several
function tokenMarks(t) {
  const seen2 = new Set(), bySide = new Map();
  for (const k of [...coverAround(t), ...enemiesAround(t)]) {
    const id = k.side + '/' + k.type; if (seen2.has(id)) continue; seen2.add(id);
    if (!bySide.has(k.side)) bySide.set(k.side, []);
    bySide.get(k.side).push(k.type);
  }
  return [...bySide].flatMap(([side, types]) => types.map((type, i) => ({ type, angle: side * Math.PI/3 + (i - (types.length - 1) / 2) * 0.42 })));
}
// The hex of a big target in range soonest; of several equally close ones, the one nearest the cursor
function closestCell(A, cells, cursor) {
  const score = c => setDist(A, [c]).d * 1000 + hd(c, cursor);
  return cells.reduce((best, c) => score(c) < score(best) ? c : best);
}
// Characters next to a hostile are engaged: +1 Difficulty on their ranged attacks
const engagedWith = t => t && t.id != null ? shown().filter(o => hostileTo(t, o) && tokenFloor(o) === tokenFloor(t) && setDist(tokenCells(t), tokenCells(o)).d === 1) : [];

// The route, dotted; the part beyond what the token has left this turn is solid red. `left` defaults to what it has now
function drawMovePath(ctx, m, col, marksOnly, left = m && movesLeft(tokenById(m.id))) {
  if (!m || m.path.length < 2) return;
  const mid = p => centroid(m.fp.map(([a, b]) => cellAt(p.q + a, p.r + b)));
  const trace = pts => { ctx.beginPath(); pts.forEach((p, i) => { const c = mid(p); i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y); }); };
  let split = m.path.length - 1;   // the last position still within what's left
  if (left != null) { let spent = 0; split = m.steps.findIndex(s => (spent += s.cost) > left); if (split < 0) split = m.path.length - 1; }
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (!marksOnly && split > 0) {
    trace(m.path.slice(0, split + 1)); ctx.setLineDash([HEX*0.06, HEX*0.16]);
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = HEX*0.14; ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = HEX*0.08; ctx.stroke(); ctx.setLineDash([]);
  }
  if (split < m.path.length - 1) {
    trace(m.path.slice(split));
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = HEX*0.16; ctx.stroke();
    ctx.strokeStyle = TURN_RED; ctx.lineWidth = HEX*0.1; ctx.stroke();
  }
  m.steps.forEach(s => { if (s.cost > 1) { const c = mid(s); pill(ctx, c.x, c.y, '+1', HEX*0.28, `rgb(${EFFECTS.difficult.col})`, 'rgba(60,38,12,0.9)'); } });
}

// The current area template: which hexes it covers and who it hits
function computeArea() {
  const A = ui.area; if (!A) return null;
  const F = originCells(A.origin);
  let cells = [], range = null, center = null;
  if (A.kind === 'blast') {
    center = pxToAx(A.P.x, A.P.y);
    cells = brushCells(center, A.X).map(c => cellAt(c.q, c.r));
    if (F && A.origin.token != null) range = setDist(F, [center]).d;
  } else {
    if (!F) return null;
    cells = A.kind === 'line' ? lineArea(F, A.P, A.X) : A.kind === 'cone' ? coneArea(F, A.P, A.X) : burstArea(F, A.X);
  }
  cells = cells.filter(c => inB(c.q, c.r));
  const set = new Set(cells.map(hkey)), self = A.kind !== 'blast' && A.origin ? A.origin.token : null;
  const hits = shown().filter(t => t.id !== self && tokenCells(t).some(c => set.has(hkey(c))));
  // cover is worked out from the blast's centre, or from the attacker for the other patterns
  const from = A.kind === 'blast' ? [cellAt(center.q, center.r)] : F;
  const covers = new Map(hits.map(t => [t.id, coverBetween(from, tokenCells(t), A.kind === 'blast' ? [] : from)]));
  const attacker = A.origin && A.origin.token != null ? tokenById(A.origin.token) : null;
  return { kind: A.kind, X: A.X, cells, set, hits, covers, range, center, origin: F, engaged: engagedWith(attacker), attacker };
}
function computeRuler() {
  const R = ui.ruler; if (!R || !R.to) return null;
  const Fa = originCells(R.from), whole = originCells(R.to); if (!Fa || !whole) return null;
  // measuring to a big token: to its closest hex, or to the exact one if asked and the cursor is on it. That only
  // changes the range; cover is the whole token's
  let Fb = whole, aim = null, closest = null;
  const near = setDist(Fa, whole);
  if (R.to.token != null && R.to.token !== R.from.token && whole.length > 1) {
    const picked = R.exact ? whole.find(c => hkey(c) === hkey(R.toHex)) : null;
    Fb = [picked || closestCell(Fa, whole, R.toHex)]; aim = picked ? 'exact' : 'closest';
    if (setDist(Fa, Fb).d > near.d) closest = near.d;
  }
  const { d, a, b } = setDist(Fa, Fb);
  const skip = new Set([...Fa, ...whole].map(hkey));
  const path = hexLine(a, b).slice(1).map(h => cellAt(h.q, h.r));
  const cover = { light: 0, hard: 0 };
  path.forEach(c => { if (skip.has(hkey(c))) return; const v = S.cells[keyOf(c.q, c.r)]; if (v) cover[v]++; });
  // movement: the token (or a Size 1 mover) shifted so the hex the ruler started on lands on its end
  const t = R.from.token != null ? tokenById(R.from.token) : { size: 1, rot: 0, q: R.startHex.q, r: R.startHex.r, floor: focusFloor };
  const end = { q: t.q + R.toHex.q - R.startHex.q, r: t.r + R.toHex.r - R.startHex.r };
  // measuring to another character is about range, not moving into their space
  const toOther = R.to.token != null && R.to.token !== R.from.token;
  const straight = toOther ? null : straightPath(t, t, end), best = toOther ? null : movePath(t, t, end);
  // only offer another route when it is actually cheaper than going straight
  const detour = !!best && (!straight || best.cost < straight.cost);
  const tA = R.from.token != null ? tokenById(R.from.token) : null, tB = R.to.token != null ? tokenById(R.to.token) : null;
  // what an attack along this line would run into, also when the far end is just a hex
  const tcover = d > 0 ? coverBetween(Fa, whole) : null;
  return { d, a, b, path, cover, move: detour ? best : straight, detour, straight, from: originName(R.from), to: originName(R.to),
           tcover, engaged: tcover && tA && tB ? engagedWith(tA) : [], showMove: !toOther,
           // further off than adjacent (that's engaged) but inside the measuring token's reach
           inThreat: !!tA && !!tB && hostileTo(tA, tB) && tokenFloor(tA) === tokenFloor(tB) && near.d > 1 && near.d <= (tA.threat || 1), aim, closest,
           centres: Fa.length > 1 || whole.length > 1 ? [centroid(Fa), centroid(whole)] : null };
}
