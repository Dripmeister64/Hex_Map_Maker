"use strict";
/* The Lancer rules the battlemap applies: token spaces, range, Line/Cone/Burst shapes, movement and cover.
   Loaded by Battlemap.html after hexmap_core.js. Nothing here reads the page: every rule that depends on the map
   takes it as `map`, and every rule that depends on other characters takes the list of tokens the viewer can see
   (`tokens`), so hidden tokens give nothing away. tests/rules.test.js runs these in Node. */

// Hex footprints by Size: odd sizes centre on a hex, even sizes on the corner where three hexes meet
// Shapes match the token art frames: Size 2 is one hex above two, Size 4 is rows of 3, 4, 3 and 2
const TRI = [[0,0],[1,0],[0,1]];
const TOKEN_FP = {
  0.5: [[0,0]], 1: [[0,0]], 2: [[0,0],[-1,1],[0,1]], 3: FLOWER,
  4: [...new Set(TRI.flatMap(([q, r]) => brushCells({ q, r }, 1).map(c => c.q + ',' + c.r)))].map(k => k.split(',').map(Number)),
};

const hd = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
const hkey = c => c.q + ',' + c.r;
const cellAt = (q, r) => { const p = axToPx(q, r); return { q, r, x: p.x, y: p.y }; };
function tokenCells(t) {
  return TOKEN_FP[t.size].map(([dq, dr]) => { const [a, b] = rotAx(dq, dr, t.rot); return cellAt(t.q + a, t.r + b); });
}
const floorOf = (map, t) => nearestFloor(t, t.floor || 0, map);   // the floor it stands on, even if the map changed under it
const team = t => t.side === 'pc' || t.side === 'ally' ? 'friendly' : t.side;
const hostileTo = (a, b) => (team(a) === 'friendly' && b.side === 'hostile') || (a.side === 'hostile' && team(b) === 'friendly');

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
function stepInfo(map, cells, dq, dr, f) {
  const own = new Set(cells.map(hkey)), to = cells.map(c => ({ q: c.q + dq, r: c.r + dr }));
  const entered = to.filter(c => !own.has(hkey(c))), fx = c => map.effects[keyOf(c.q, c.r)];
  const difficult = entered.some(c => fx(c) === 'difficult'), dangerous = entered.some(c => fx(c) === 'dangerous');
  const climb = cells.some((c, i) => floorStep(c, nearestFloor(c, f, map), to[i], map).climb);
  return { cost: difficult || climb ? 2 : 1, difficult, climb, dangerous };
}
// Other characters: anyone who isn't an ally blocks the way if they are the mover's Size or larger, and moving
// next to a hostile of that Size stops movement (engagement) unless the mover started next to them.
// `tokens` is what the viewer can see. opts.hardBlocks: hard cover can't be walked through.
function moveRules(map, tokens, t, from, to, opts = {}) {
  const fp = TOKEN_FP[t.size].map(([dq, dr]) => rotAx(dq, dr, t.rot));
  const cellsAt = (q, r) => fp.map(([a, b]) => ({ q: q + a, r: r + b }));
  const start = cellsAt(from.q, from.r), end = cellsAt(to.q, to.r), startFloor = nearestFloor(from, from.floor || 0, map), at = (k, f) => k + '@' + f;
  // the start and end positions are always allowed (e.g. standing on a roof); the warnings explain the rest
  const own = new Set([...start, ...end].map(hkey));
  const others = t.id == null ? [] : tokens.filter(o => o.id !== t.id);
  const blockers = new Set(), zone = new Map();
  for (const o of others) {
    const oc = tokenCells(o);
    const oFloor = floorOf(map, o);   // only characters on the same floor get in the way
    if (team(o) !== team(t) && o.size >= t.size) oc.forEach(c => blockers.add(at(hkey(c), oFloor)));
    if (hostileTo(t, o) && o.size >= t.size && (oFloor !== startFloor || setDist(start, oc).d > 1))
      for (const c of oc) for (const [dq, dr] of DIRS) { const k = at((c.q + dq) + ',' + (c.r + dr), oFloor); if (!zone.has(k)) zone.set(k, o); }
  }
  // building roofs are hard cover but can be walked on; getting up there costs a climb at the wall
  const openMemo = new Map(), roofs = roofHexes(map);
  const open = (q, r, f) => {
    const k = at(q + ',' + r, f); let v = openMemo.get(k);
    if (v === undefined) openMemo.set(k, v = cellsAt(q, r).every(c => {
      const ck = hkey(c), mk = keyOf(c.q, c.r), overIt = f > 0 && levelsOf(c, map).length > 1;   // a bridge passes over hard cover
      return inB(c.q, c.r, map) && (own.has(ck) || ((!opts.hardBlocks || map.cells[mk] !== 'hard' || roofs.has(mk) || overIt) && !blockers.has(at(ck, f))));
    }));
    return v;
  };
  const engagedBy = (q, r, f) => { for (const c of cellsAt(q, r)) { const o = zone.get(at(hkey(c), f)); if (o) return o; } return null; };
  // the route as a list of token positions, with what each step cost and anything the table should know
  const result = path => {
    const steps = path.slice(1).map((n, i) => ({ ...stepInfo(map, cellsAt(path[i].q, path[i].r), n.q - path[i].q, n.r - path[i].r, path[i].f), q: n.q, r: n.r }));
    const cost = steps.reduce((a, st) => a + st.cost, 0), last = path[path.length - 1], endSet = new Set(cellsAt(last.q, last.r).map(hkey));
    return {
      cost, hexes: steps.length, extra: cost - steps.length, path, steps, fp, floor: last.f, id: t.id,
      danger: steps.filter(st => st.dangerous).length,
      engagedBy: steps.length ? engagedBy(last.q, last.r, last.f) : null,
      occupied: steps.length ? tokens.filter(o => o.id !== t.id && floorOf(map, o) === last.f && tokenCells(o).some(c => endSet.has(hkey(c)))) : [],
      overwatch: steps.length ? others.filter(o => hostileTo(t, o) && floorOf(map, o) === startFloor && setDist(start, tokenCells(o)).d <= (o.threat || 1)) : [],
    };
  };
  return { cellsAt, open, engagedBy, result, startFloor };
}
// The cheapest route for token t from `from` to `to`; null if there is none. opts.want: the floor to end on, if the
// end hex has several (null: whichever is cheapest to reach). opts.hardBlocks: see moveRules.
function findPath(map, tokens, t, from, to, opts = {}) {
  const want = opts.want == null ? null : opts.want;
  const { cellsAt, open, engagedBy, result, startFloor } = moveRules(map, tokens, t, from, to, opts);
  // weights are 512 × movement cost, +1 per step into dangerous terrain: the cheapest route first, then the safest
  let found = null;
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
      const n = { q: p.q + dq, r: p.r + dr }; n.f = floorStep(p, p.f, n, map).level;
      const nk = fk(n);
      if (!open(n.q, n.r, n.f)) continue;
      const st = stepInfo(map, cells, dq, dr, p.f), nd = d + st.cost*512 + (st.dangerous ? 1 : 0);
      if (dist.has(nk) && dist.get(nk) <= nd) continue;
      dist.set(nk, nd); prev.set(nk, p); (buckets[nd] = buckets[nd] || []).push(n);
    }
  }
  if (!found) return null;
  const path = [found]; for (let k = fk(found); prev.has(k); k = fk(path[0])) path.unshift(prev.get(k));
  return result(path);
}
// Moving along the measured straight line instead; null if something blocks it or engagement stops it early
function straightRoute(map, tokens, t, from, to, opts = {}) {
  const { open, engagedBy, result, startFloor } = moveRules(map, tokens, t, from, to, opts), path = hexLine(from, to).map(p => ({ ...p }));
  path.forEach((p, i) => { p.f = i ? floorStep(path[i - 1], path[i - 1].f, p, map).level : startFloor; });
  const ok = path.slice(1).every((p, i) => open(p.q, p.r, p.f) && (i === path.length - 2 || !engagedBy(p.q, p.r, p.f)));
  return ok ? result(path) : null;
}

// Lancer cover against ranged attacks. Hard cover: the target is next to hard cover and every line from the
// attacker's space to the target's passes through hard cover (otherwise the target is flanked). Soft cover: the
// line between their centres passes light cover, or hard cover the target isn't next to.
// Cover belongs to the whole token: soft cover goes by the line between the two centres, hard cover by every line
// between their spaces. A shooter's own hard cover doesn't obscure their attacks: they shoot over, through or around it. So hard cover next
// to `shooter` doesn't count, unless it's next to the target too. A blast has no shooter at its centre.
function coverBetween(map, A, T, shooter = A) {
  const skip = new Set([...A, ...T].map(hkey)), touches = (c, cells) => cells.some(x => hd(c, x) === 1);
  const cover = c => {
    if (skip.has(hkey(c))) return null;
    const v = map.cells[keyOf(c.q, c.r)];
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
