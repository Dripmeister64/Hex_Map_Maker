"use strict";
// The Lancer rules in hexmap_rules.js and hexmap_core.js. Run with: node --test tests/
// The page globals (S, the screen's tokens) don't exist here, so a rule that still read them would fail.
const test = require('node:test'), assert = require('node:assert/strict');
const R = require('./load.js');

// A blank map in the saved format; tweak cells/effects/edges/floors/objects after
const blank = (cols, rows) => R.normalizeMap({ cols, rows });
// The hex at column c of row r (the map's own offset layout), in the axial coordinates the rules use
const at = (c, r = 0) => R.offToAx(c, r);
const key = (c, r = 0) => { const a = at(c, r); return R.keyOf(a.q, a.r); };
const token = (id, side, c, r = 0, extra = {}) => ({ id, side, size: 1, rot: 0, floor: 0, ...at(c, r), name: side + id, ...extra });
const move = (map, t, toC, toR = 0, tokens = [t], opts = {}) => R.findPath(map, tokens, t, t, at(toC, toR), opts);
const keys = cells => cells.map(R.hkey).sort();
// values made inside the sandbox have its own Object/Array, so compare them as plain data
const same = (actual, expected, msg) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, msg);

test('the map rules take the map they are given', () => {
  const small = blank(3, 2), big = blank(30, 30);
  assert.equal(R.inB(10, 10, small), false);
  assert.equal(R.inB(10, 10, big), true);
});

test('movement on open ground costs 1 per hex', () => {
  const m = move(blank(8, 1), token(1, 'pc', 0), 6);
  assert.equal(m.cost, 6);
  assert.equal(m.hexes, 6);
  assert.equal(m.extra, 0);
});

test('difficult terrain costs 1 extra for each hex entered', () => {
  const map = blank(8, 1);
  map.effects[key(2)] = 'difficult'; map.effects[key(3)] = 'difficult';
  const m = move(map, token(1, 'pc', 0), 6);
  assert.equal(m.cost, 8);
  assert.equal(m.steps.filter(s => s.difficult).length, 2);
});

test('a climb costs 1 extra, and does not stack with difficult terrain', () => {
  const map = blank(8, 1);
  map.edges[R.edgeKey(at(2), at(3))] = 'climb';
  assert.equal(move(map, token(1, 'pc', 0), 6).cost, 7);
  map.effects[key(3)] = 'difficult';   // the same step: still only +1
  const m = move(map, token(1, 'pc', 0), 6);
  assert.equal(m.cost, 7);
  assert.ok(m.steps.some(s => s.difficult && s.climb && s.cost === 2));
});

test('dangerous terrain costs nothing extra, but the route goes round it when that is as cheap', () => {
  const corridor = blank(8, 1);
  corridor.effects[key(3)] = 'dangerous';
  const through = move(corridor, token(1, 'pc', 0), 6);
  assert.equal(through.cost, 6);
  assert.equal(through.danger, 1);

  // two hexes off the same line have several equally short routes: dangerous terrain on one sends it another way
  const open = blank(8, 3), pc = token(1, 'pc', 1, 0);
  const first = move(open, pc, 5, 2), danger = first.path[2];
  open.effects[R.keyOf(danger.q, danger.r)] = 'dangerous';
  const around = move(open, pc, 5, 2);
  assert.equal(around.cost, first.cost);
  assert.equal(around.danger, 0);
});

test('one floor up over an open border is a ramp; two floors is a climb', () => {
  const ramp = blank(8, 1);
  ramp.floors[key(3)] = [1];
  assert.equal(move(ramp, token(1, 'pc', 0), 6).cost, 6);

  const ledge = blank(8, 1);
  ledge.floors[key(3)] = [2];
  const m = move(ledge, token(1, 'pc', 0), 6);
  assert.equal(m.cost, 8);   // up onto it and back down
  assert.equal(m.steps.filter(s => s.climb).length, 2);
});

test('hostiles of the same Size or larger block the way; allies and smaller hostiles do not', () => {
  const map = blank(8, 1), pc = token(1, 'pc', 0);
  assert.equal(move(map, pc, 6, 0, [pc, token(2, 'hostile', 3)]), null);
  assert.equal(move(map, pc, 6, 0, [pc, token(2, 'ally', 3)]).cost, 6);
  const small = token(2, 'hostile', 4, 0, { size: 0.5 });
  assert.equal(move(map, pc, 6, 0, [pc, small]).cost, 6);
});

test('moving next to a hostile stops movement there (engagement)', () => {
  const map = blank(10, 5), pc = token(1, 'pc', 0, 2), foe = token(2, 'hostile', 5, 2);
  const stop = move(map, pc, 4, 2, [pc, foe]);
  assert.equal(stop.engagedBy, foe);
  // going past means a detour that keeps out of the hostile's reach
  const past = move(map, pc, 9, 2, [pc, foe]);
  assert.ok(past.cost > 9);
  assert.ok(past.path.every(p => R.hd(p, foe) > 1));
  // without the hostile it's a straight 9
  assert.equal(move(map, pc, 9, 2).cost, 9);
});

test('only the tokens the viewer can see affect the route', () => {
  // the battlemap passes only the tokens on screen, so a hidden hostile gives nothing away
  const map = blank(8, 1), pc = token(1, 'pc', 0), hidden = token(2, 'hostile', 3, 0, { hidden: true });
  assert.equal(move(map, pc, 6, 0, [pc, hidden]), null);
  assert.equal(move(map, pc, 6, 0, [pc]).cost, 6);
});

test('hard cover blocks movement only when that option is on, and roofs can be walked on', () => {
  const map = blank(8, 1), pc = token(1, 'pc', 0);
  map.cells[key(3)] = 'hard';
  assert.equal(move(map, pc, 6).cost, 6);
  assert.equal(move(map, pc, 6, 0, [pc], { hardBlocks: true }), null);
  map.objects.push({ id: 1, type: 'bunker', ...at(3), rot: 0 });
  assert.ok(move(map, pc, 6, 0, [pc], { hardBlocks: true }));
});

test('straight-line movement fails when something stands in the way', () => {
  const map = blank(8, 3), pc = token(1, 'pc', 0, 1), wall = token(2, 'hostile', 3, 1, { size: 1 });
  assert.equal(R.straightRoute(map, [pc, wall], pc, pc, at(6, 1)), null);
  assert.equal(R.straightRoute(map, [pc], pc, pc, at(6, 1)).cost, 6);
});

// Cover. Row 10 of a 20 x 20 map; the shooter at column 5 and the target 6 hexes to the right
const coverMap = () => blank(20, 20);
const one = (c, r = 10) => [R.cellAt(at(c, r).q, at(c, r).r)];
const cover = map => R.coverBetween(map, one(5), one(11));

test('cover: nothing in the way', () => {
  same(cover(coverMap()), { kind: null, flanked: false });
});

test('cover: light cover on the line gives soft cover', () => {
  const map = coverMap(); map.cells[key(8, 10)] = 'light';
  assert.equal(cover(map).kind, 'soft');
});

test('cover: hard cover next to the target, blocking every line, gives hard cover', () => {
  const map = coverMap(); map.cells[key(10, 10)] = 'hard';
  same(cover(map), { kind: 'hard', flanked: false });
});

test('cover: hard cover next to the target but not in the way means flanked', () => {
  const map = coverMap(); map.cells[key(11, 9)] = 'hard';
  same(cover(map), { kind: null, flanked: true });
});

test('cover: hard cover away from the target only gives soft cover', () => {
  const map = coverMap(); map.cells[key(8, 10)] = 'hard';
  assert.equal(cover(map).kind, 'soft');
});

test("cover: the shooter's own hard cover does not obscure their shot", () => {
  const map = coverMap(); map.cells[key(6, 10)] = 'hard';
  assert.equal(cover(map).kind, null);
  // a blast has no shooter at its centre, so the same hex does count there
  assert.equal(R.coverBetween(map, one(5), one(11), []).kind, 'soft');
});

// Shapes. A Size 1 token in the middle of the map, aiming at a point well to its right
const mid = R.cellAt(at(10, 10).q, at(10, 10).r);
const right = { x: mid.x + R.HEX * 8, y: mid.y };

test('cone X: X rows, row k holds k hexes, all k away from the user', () => {
  for (const X of [1, 2, 3, 5]) {
    const cells = R.coneArea([mid], right, X);
    assert.equal(cells.length, X * (X + 1) / 2, `Cone ${X}`);
    for (let k = 1; k <= X; k++) assert.equal(cells.filter(c => R.hd(c, mid) === k).length, k, `Cone ${X}, row ${k}`);
    assert.ok(cells.every(c => c.x > mid.x), `Cone ${X} points at the cursor`);
  }
});

test("cone and line leave the user's own space out, also for big tokens", () => {
  const big = R.tokenCells({ size: 3, rot: 0, ...at(10, 10) });
  const own = new Set(big.map(R.hkey));
  const cone = R.coneArea(big, right, 3), line = R.lineArea(big, right, 4);
  assert.equal(cone.length, 6);
  assert.equal(line.length, 4);
  assert.ok([...cone, ...line].every(c => !own.has(R.hkey(c))));
  for (let k = 1; k <= 3; k++) assert.equal(cone.filter(c => R.setDist(big, [c]).d === k).length, k);
});

test('line X: X hexes in a row, 1 to X away', () => {
  const cells = R.lineArea([mid], right, 5);
  same(cells.map(c => R.hd(c, mid)), [1, 2, 3, 4, 5]);
});

test('burst X: every hex within X, including the space itself', () => {
  assert.equal(R.burstArea([mid], 2).length, 19);
  const big = R.tokenCells({ size: 2, rot: 0, ...at(10, 10) });
  const burst = R.burstArea(big, 1);
  assert.ok(big.every(c => burst.some(b => R.hkey(b) === R.hkey(c))));
  assert.ok(burst.every(c => R.setDist(big, [c]).d <= 1));
});

test('range is measured from the edge of one space to the edge of the other', () => {
  const big = R.tokenCells({ size: 3, rot: 0, ...at(10, 10) });
  assert.equal(R.setDist(big, one(14)).d, 3);
  assert.equal(R.setDist([mid], one(14)).d, 4);
});

test('token footprints have the right number of hexes for each Size', () => {
  same([0.5, 1, 2, 3, 4].map(s => R.TOKEN_FP[s].length), [1, 1, 3, 7, 12]);
  same(keys(R.tokenCells({ size: 1, rot: 0, q: 2, r: 3 })), ['2,3']);
});
