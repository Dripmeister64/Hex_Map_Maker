// Battle state: undo, the Recent list, starting a battle, changing tokens (every change goes through commit()). Part of Battlemap.html (see the list of files there)
"use strict";

/* =========================================================================
   BATTLE STATE  (every token change goes through commit())
   ========================================================================= */
// Undo only takes back this screen's own changes, never another screen's: each step keeps the tokens it changed,
// as they were before and after. pushUndo() marks the start of a change, commit() its end.
const tokenJson = () => new Map(B.tokens.map(t => [t.id, JSON.stringify(t)]));
let undoBase = null;
function pushUndo() { undoBase = tokenJson(); }
function recordUndo() {
  if (!undoBase) return;
  const now = tokenJson(), before = {}, after = {}; let any = false;
  for (const id of new Set([...undoBase.keys(), ...now.keys()])) {
    const a = undoBase.get(id) || null, b = now.get(id) || null;
    if (a !== b) { before[id] = a; after[id] = b; any = true; }
  }
  undoBase = null;
  if (!any) return;
  undoStack.push({ before, after }); if (undoStack.length > 200) undoStack.shift(); redoStack = []; updateUndoBtns();
}
function applyStep(vals) {
  for (const [id, json] of Object.entries(vals)) {
    const i = B.tokens.findIndex(t => t.id === +id);
    if (json == null) { if (i >= 0) B.tokens.splice(i, 1); }
    else if (i >= 0) B.tokens[i] = JSON.parse(json); else B.tokens.push(JSON.parse(json));
  }
}
function undo() { const s = undoStack.pop(); if (!s) return; applyStep(s.before); redoStack.push(s); commit(true); updateUndoBtns(); }
function redo() { const s = redoStack.pop(); if (!s) return; applyStep(s.after); undoStack.push(s); commit(true); updateUndoBtns(); }
function updateUndoBtns() { $('btnUndo').disabled = !undoStack.length; $('btnRedo').disabled = !redoStack.length; }
function commit(fromUndo) { if (!fromUndo) recordUndo(); commitView(); scheduleSave(true); }
// The "Recent" list. GM-only entries (anything about hidden tokens) never show in the player view.
function logEvent(text, gmOnly) {
  B.log = (B.log || []).concat({ at: Date.now(), text, gm: !!gmOnly }).slice(-40);
  if (net.online) net.outLog.push({ text, gm: !!gmOnly });
}

let saveTimer = null, dirty = false;
function setSaveStatus(t, cls) { const el = $('stSave'); el.textContent = t; el.className = cls || ''; }
function scheduleSave(now) {
  clearTimeout(saveTimer);
  if (net.online) { if (now) pushChanges(); else saveTimer = setTimeout(pushChanges, 400); return; }
  dirty = true; setSaveStatus('Unsaved changes…'); saveTimer = setTimeout(saveNow, 600);
}
// the briefing travels with the battle (mission text, layers, revealed enemies), but not who has launched
const briefingData = () => net.online && net.brief ? { phase: net.brief.phase, mission: net.brief.mission, layers: net.brief.layers, reveal: net.brief.reveal || [] } : null;
const battleData = () => ({ format: 'lancer-battle', version: BATTLE_VERSION, map: S, tokens: B.tokens, nextId: B.nextId, log: B.log, briefing: briefingData() });
async function saveNow() {
  clearTimeout(saveTimer); if (!S) return;
  if (net.online) return pushChanges();
  try { await store.put('battle', battleData()); dirty = false; setSaveStatus('Autosaved ✓', 'ok'); }
  catch (e) { console.error(e); setSaveStatus('Autosave failed – use "Save battle to file"', 'bad'); }
}
window.addEventListener('beforeunload', () => { if (S && dirty) saveNow(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && S && dirty) saveNow(); });

function normalizeTokens(list) {
  return (Array.isArray(list) ? list : []).filter(t => t && Number.isFinite(t.q) && Number.isFinite(t.r)).map((t, i) => ({
    id: Number.isFinite(t.id) ? t.id : i + 1, name: String(t.name || 'Token').slice(0, 40),
    side: SIDES[t.side] ? t.side : 'neutral', size: SIZES.includes(t.size) ? t.size : 1,
    q: Math.round(t.q), r: Math.round(t.r), rot: ((Math.round(t.rot) || 0) % 6 + 6) % 6, floor: Math.max(0, Math.min(MAX_FLOOR, Math.round(t.floor) || 0)),
    img: typeof t.img === 'string' ? t.img : null, hidden: !!t.hidden,
    art: typeof t.art === 'string' && /^[Tt]okens\/[^/]+$/.test(t.art) ? t.art : null,
    // who plays it: their name, whether it's this screen's player, and (for the GM) their id
    owner: typeof t.owner === 'string' ? t.owner : null, mine: !!t.mine, ownerId: typeof t.ownerId === 'string' ? t.ownerId : null,
    speed: Number.isFinite(t.speed) ? Math.max(0, Math.min(99, Math.round(t.speed))) : null, limit: !!t.limit, turn: !!t.turn, moved: Math.max(0, Math.round(t.moved) || 0),
    threat: Number.isFinite(t.threat) ? Math.max(1, Math.min(99, Math.round(t.threat))) : 1,
    npc: cleanNpc(t.npc),   // only on the GM's screen: the server keeps it from everyone else
  }));
}
const normalizeLog = list => (Array.isArray(list) ? list : []).filter(e => e && typeof e.text === 'string')
  .map(e => ({ at: +e.at || Date.now(), text: e.text.slice(0, 120), gm: !!e.gm })).slice(-40);
// Show a map on this screen; the view is only refitted when the map's size changes
function showMap(map) {
  const refit = !S || S.cols !== map.cols || S.rows !== map.rows, sameBg = S && S.bg === map.bg;
  S = map; pathMemo = { key: null, val: null }; updateFloorBar();
  $('bName').textContent = S.name; $('showGrid').checked = S.showGrid; $('gridOp').value = S.gridOpacity;
  if (!sameBg) { bgImg = null; if (S.bg) { const img = new Image(); img.onload = () => { bgImg = img; requestRender(); }; img.src = S.bg; } }
  if (refit) requestAnimationFrame(fitView);
}
function showBattleView() { menuShown = false; ui.atMenu = false; $('menu').style.display = 'none'; $('battle').style.display = 'grid'; }
// Start a battle. With the server this replaces the battle for every screen, so only the GM can.
function setBattle(map, tokens, nextId, log, briefing) {
  undoStack = []; redoStack = []; updateUndoBtns();
  ui.sel = null; ui.ruler = null; ui.area = null; ui.drag = null; ui.trails = [];
  if (net.online) { startBattle(map, tokens, nextId, log, briefing); return; }
  S = null; showMap(map); B = { tokens: normalizeTokens(tokens), nextId: 1, log: normalizeLog(log) };
  B.nextId = Math.max(nextId || 1, ...B.tokens.map(t => t.id + 1));
  showBattleView(); setTool(ui.tool); commit();
  saveNow();
}
async function startBattle(map, tokens, nextId, log, briefing) {
  const r = await api('battle', { map, tokens: normalizeTokens(tokens), nextId, log: normalizeLog(log), briefing: briefing || null }).catch(() => null);
  if (!r || !r.ok) { alert("Couldn't start the battle: " + ((r && r.error) || "the server didn't answer")); return; }
  S = null; showMap(map); net.mapVersion = r.state.mapVersion; showBattleView(); setTool(ui.tool);
  await handleState(r.state);
}

function freeSpotFor(t) {
  const c = pxToAx((cv.clientWidth/2 - view.ox) / view.scale, (cv.clientHeight/2 - view.oy) / view.scale);
  const taken = new Set(shown().flatMap(o => tokenCells(o).map(hkey)));
  for (let rad = 0; rad < 60; rad++)
    for (const h of brushCells(c, rad)) {
      if (hd(h, c) !== rad) continue;
      const cells = tokenCells({ ...t, q: h.q, r: h.r });
      if (fits(cells) && !cells.some(x => taken.has(hkey(x)))) return h;
    }
  return null;
}
function addToken(side) {
  if (!ui.gm && side !== 'ally') return;
  if (net.role === 'guest') { openJoin(); return; }
  const n = B.tokens.filter(t => t.side === side).length + 1;
  const t = { id: B.nextId, name: `${SIDES[side].label} ${n}`, side, size: ui.newSize, q: 0, r: 0, rot: 0, floor: focusFloor, img: null, hidden: ui.gm && ui.newHidden, speed: null, limit: false, turn: myTurnOn(), moved: 0, threat: 1 };
  const h = freeSpotFor(t); if (!h) { toast('No free space for a token that size'); return; }
  pushUndo(); t.q = h.q; t.r = h.r; t.floor = nearestFloor(h, focusFloor); B.nextId++; B.tokens.push(t); ui.sel = t.id;
  logEvent(ui.gm ? `${t.name} placed${t.hidden ? ' (hidden)' : ''}` : `${t.name} deployed`, t.hidden); commit();
}
function selected() { return ui.sel != null ? tokenById(ui.sel) : null; }
// change the selected token, if allowed, and only keep the change if it still fits on the map
function editSelected(fn, allowed = canMove) {
  const t = selected(); if (!t || !allowed(t)) return;
  const before = JSON.stringify(t), probe = JSON.parse(before); fn(probe);
  if (!fits(tokenCells(probe))) { toast("That doesn't fit here – move the token first"); return; }
  pushUndo(); Object.assign(t, probe); commit();
}
function deleteSelected() {
  const t = selected(); if (!t || !canRemove(t)) return;
  pushUndo(); B.tokens = B.tokens.filter(x => x !== t); logEvent(`${t.name} removed`, t.hidden); commit();
}
function duplicateSelected() {
  const t = selected(); if (!t || !canRemove(t)) return;
  const base = t.name.replace(/\s*\d+$/, '') || 'Token';
  const copy = { ...t, id: B.nextId, name: `${base} ${B.tokens.filter(x => x.name.startsWith(base)).length + 1}` };
  const h = freeSpotFor(copy); if (!h) { toast('No free space for a copy'); return; }
  pushUndo(); copy.q = h.q; copy.r = h.r; copy.floor = nearestFloor(h, focusFloor); copy.turn = myTurnOn(); copy.moved = 0; B.nextId++; B.tokens.push(copy); ui.sel = copy.id;
  logEvent(`${copy.name} ${ui.gm ? 'placed' : 'deployed'}${copy.hidden ? ' (hidden)' : ''}`, copy.hidden); commit();
}
function setHidden(t, hidden) {
  if (!ui.gm || !t || !!t.hidden === hidden) return;
  pushUndo(); t.hidden = hidden; logEvent(`${t.name} ${hidden ? 'hidden from players' : 'revealed'}`, hidden); commit();
}
