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
const DISC = { 0.5: 0.5, 1: 0.8, 2: 1.2, 3: 1.7, 4: 2.15 };   // token disc radius, in hex radii
const TOOL_HINTS = {
  move:  'Drag tokens to move them; they snap to the hexes. The cheapest route and its movement cost are shown. Drag empty space to pan.',
  movePlayer: '',   // the "What you can do" card already says it
  line:  'Line X: press on a token (or hex) and drag to aim. X hexes long, 1 wide.',
  cone:  'Cone X: press on a token and drag to aim. X hexes long, X wide at the far end.',
  blast: 'Blast X: press on the attacker and drag to the target hex. Shows the range to the centre.',
  burst: 'Burst X: click a token. Every hex within X of its space, including its own; the user isn\'t hit.',
};

const tokenById = id => B.tokens.find(t => t.id === id) || null;
const tokenFloor = t => floorOf(S, t);   // the floor it stands on, even if the map changed under it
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

// The movement rules are in hexmap_rules.js; these use this screen's map, the tokens it can see and its settings
const othersSig = t => t.id == null ? '' : shown().filter(o => o.id !== t.id).map(o => [o.id, o.q, o.r, o.size, o.rot, o.side, o.floor]).join(';');
let pathMemo = { key: null, val: null };
// `to.floor` says which of the end hex's floors to end on. Without it: the floor in focus, if that's above the main
// floor and the hex has it; otherwise whichever floor is cheapest to reach.
function movePath(t, from, to) {
  const want = to.floor != null ? nearestFloor(to, to.floor) : focusFloor > 0 && onFloor(to, focusFloor) ? focusFloor : null;
  const key = [t.id, t.size, t.rot, from.q, from.r, from.floor, to.q, to.r, want, ui.hardBlocks, othersSig(t)].join();
  if (pathMemo.key !== key) pathMemo = { key, val: findPath(S, shown(), t, from, to, { want, hardBlocks: ui.hardBlocks }) };
  return pathMemo.val;
}
const straightPath = (t, from, to) => straightRoute(S, shown(), t, from, to, { hardBlocks: ui.hardBlocks });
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
  const covers = new Map(hits.map(t => [t.id, coverBetween(S, from, tokenCells(t), A.kind === 'blast' ? [] : from)]));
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
  const tcover = d > 0 ? coverBetween(S, Fa, whole) : null;
  return { d, a, b, path, cover, move: detour ? best : straight, detour, straight, from: originName(R.from), to: originName(R.to),
           tcover, engaged: tcover && tA && tB ? engagedWith(tA) : [], showMove: !toOther,
           // further off than adjacent (that's engaged) but inside the measuring token's reach
           inThreat: !!tA && !!tB && hostileTo(tA, tB) && tokenFloor(tA) === tokenFloor(tB) && near.d > 1 && near.d <= (tA.threat || 1), aim, closest,
           centres: Fa.length > 1 || whole.length > 1 ? [centroid(Fa), centroid(whole)] : null };
}
