// Mouse, touch and keyboard on the map. Part of Battlemap.html (see the list of files there)
"use strict";

/* =========================================================================
   CANVAS INPUT
   ========================================================================= */
function worldAt(e) { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left - view.ox) / view.scale, y: (e.clientY - r.top - view.oy) / view.scale }; }
function hexAt(e) { const w = worldAt(e), h = pxToAx(w.x, w.y); return inB(h.q, h.r) ? h : null; }
const startPan = e => { if (inBriefing()) return; ui.panning = true; ui.last = { x: e.clientX, y: e.clientY }; updateCursor(); };

cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });
cv.addEventListener('pointerdown', e => {
  if (!S) return;
  cv.setPointerCapture(e.pointerId);
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  if (e.button === 1 || (e.button === 0 && ui.space)) { startPan(e); return; }
  const h = hexAt(e);
  if (e.button === 2) {
    if (!h) return;
    // pressing on the big token the ruler ends on moves its end, to the exact hex; anywhere else starts a new ruler
    const R = ui.ruler, end = R && !R.active && R.to.token != null && R.to.token !== R.from.token ? originCells(R.to) : null;
    if (end && end.length > 1 && end.some(c => hkey(c) === hkey(h))) { R.active = R.held = R.exact = true; R.toHex = h; }
    else ui.ruler = { from: originAt(h), to: originAt(h), startHex: h, toHex: h, active: true, exact: e.shiftKey !== ui.exactAim };
    requestRender(); return;
  }
  if (e.button !== 0) return;
  if (ui.tool === 'move' && inBriefing()) { const t = h && tokenAt(h); ui.sel = t ? t.id : null; commitView(); return; }   // look, don't move
  if (ui.tool === 'move') {
    const t = h && tokenAt(h);
    if (!t) { if (ui.sel != null) { ui.sel = null; commitView(); } startPan(e); return; }
    if (!canMove(t)) {   // players can look at GM tokens but not move them
      ui.sel = t.id; commitView(); toast(whyLocked(t)); startPan(e); return;
    }
    // keep the token under the same part of the cursor while dragging
    ui.sel = t.id; ui.drag = { id: t.id, dq: h.q - t.q, dr: h.r - t.r, from: { q: t.q, r: t.r, floor: tokenFloor(t) }, moved: false };
    B.tokens = B.tokens.filter(x => x !== t).concat(t);   // bring to front
    commitView(); updateCursor(); return;
  }
  if (!h) return;
  const origin = originAt(h);
  if (ui.tool === 'burst' && origin.token == null) { toast('Click a token to centre the burst on it'); }
  ui.area = { kind: ui.tool, X: ui.X, origin: ui.tool === 'blast' && origin.token == null ? null : origin, P: worldAt(e), active: true };
  requestRender();
});
cv.addEventListener('pointermove', e => {
  if (!S) return;
  if (ui.panning) { view.ox += e.clientX - ui.last.x; view.oy += e.clientY - ui.last.y; ui.last = { x: e.clientX, y: e.clientY }; requestRender(); return; }
  const h = hexAt(e), prev = ui.hover; ui.hover = h;
  if (h) {
    const o = axToOff(h.q, h.r), k = keyOf(h.q, h.r), bits = [`Hex ${o.c + 1}, ${o.r + 1}`];
    if (S.cells[k]) bits.push(COVER[S.cells[k]].label);
    if (S.zones[k]) bits.push(ZONES[S.zones[k]].label);
    if (S.effects[k]) bits.push(EFFECTS[S.effects[k]].label);
    if (S.floors[k]) bits.push(S.floors[k].map(floorName).join(' + '));
    const under = tokenAt(h);
    if (under) {
      const near = coverAround(under), foes = enemiesAround(under), who = type => foes.filter(x => x.type === type).map(x => x.by.name).join(', ');
      if (near.length) bits.push(`${under.name} is next to ${near.some(c => c.type === 'hard') ? 'hard' : 'light'} cover, so it may have cover`);
      if (who('engaged')) bits.push(`Engaged by ${who('engaged')}`);
      if (who('threat')) bits.push(`Inside the Threat of ${who('threat')}`);
    }
    $('stHex').textContent = bits.join(' · ');
  } else $('stHex').textContent = 'Hex —';

  if (ui.drag && h) {
    const t = tokenById(ui.drag.id), q = h.q - ui.drag.dq, r = h.r - ui.drag.dr;
    if (t && (q !== t.q || r !== t.r) && fits(tokenCells({ ...t, q, r }))) {
      if (!ui.drag.moved) { pushUndo(); ui.drag.moved = true; }
      t.q = q; t.r = r; requestRender();
    }
  }
  if (ui.ruler && ui.ruler.active) ui.ruler.exact = ui.ruler.held || e.shiftKey !== ui.exactAim;
  if (ui.ruler && ui.ruler.active && h) { ui.ruler.to = originAt(h); ui.ruler.toHex = h; }
  if (ui.area && ui.area.active) ui.area.P = worldAt(e);
  if (ui.ruler && ui.ruler.active || ui.area && ui.area.active) sendMark();
  if (ui.ruler && ui.ruler.active || ui.area && ui.area.active || !prev || !h || prev.q !== h.q || prev.r !== h.r) { requestRender(); updateCursor(); }
});
function endPointer() {
  if (ui.drag) {
    const D = ui.drag, t = tokenById(D.id); ui.drag = null;
    if (D.moved && t) {
      const m = movePath(t, D.from, { q: t.q, r: t.r }), n = m ? m.hexes : hd(D.from, t);
      t.floor = m ? m.floor : nearestFloor(t, focusFloor);
      const left = movesLeft(t), cost = m ? m.cost : n, over = left != null ? cost - Math.max(0, left) : 0;
      if (t.turn) t.moved += cost;
      logEvent(`${t.name} moved ${n} hex${n === 1 ? '' : 'es'}` + (m && m.extra ? ` (Move ${m.cost})` : '') + (over > 0 ? `, ${over} over Speed` : '')
        + (m && m.engagedBy ? `, engaged by ${m.engagedBy.name}` : ''), t.hidden || (m && m.engagedBy && m.engagedBy.hidden));
      addTrail(t.id, m, left);
      commit();
    }
  }
  if (ui.ruler) {
    ui.ruler.active = false;
    // a right-click without dragging just clears the ruler
    const R = ui.ruler; if (R.to && JSON.stringify(R.from) === JSON.stringify(R.to)) ui.ruler = null;
  }
  if ((ui.ruler || ui.area) && inBriefing()) { sendMark(true); markSend.id++; }
  if (ui.area) ui.area.active = false;   // the template stays on the map until Esc or the next one
  ui.panning = false; updateCursor(); requestRender();
}
cv.addEventListener('pointerup', endPointer);
cv.addEventListener('pointercancel', endPointer);
cv.addEventListener('pointerleave', () => { if (!ui.drag && !ui.panning) { ui.hover = null; requestRender(); } });
cv.addEventListener('wheel', e => {
  if (!S) return; e.preventDefault();
  if (inBriefing()) return;   // the briefing's map stays fitted to the screen
  const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
  const ns = Math.min(8, Math.max(0.05, view.scale * Math.exp(-e.deltaY * 0.0015)));
  view.ox = mx - (mx - view.ox) * ns / view.scale; view.oy = my - (my - view.oy) * ns / view.scale; view.scale = ns;
  requestRender();
}, { passive: false });
window.addEventListener('resize', () => { if (inBriefing()) fitView(); else requestRender(); });

const typing = e => ['INPUT', 'TEXTAREA'].includes(e.target.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'range';
window.addEventListener('keydown', e => {
  if (!$('gmDialog').hidden) { padKey(e); return; }
  if (!$('joinDialog').hidden) { if (e.key === 'Escape') closeJoin(); return; }
  if (!$('artDialog').hidden) { if (e.key === 'Escape') $('artDialog').hidden = true; return; }
  if (!$('npcDialog').hidden) { if (e.key === 'Escape') $('npcDialog').hidden = true; return; }
  if (!S || $('battle').style.display !== 'grid') return;
  if (typing(e)) { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); return; }
  const k = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (inBriefing() && k !== 's') { e.preventDefault(); return; }
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
    else if (k === 's') { e.preventDefault(); if (ui.gm) saveToFile(); }
    else if (k === 'd') { e.preventDefault(); duplicateSelected(); }
    return;
  }
  if (k === ' ') { e.preventDefault(); if (!ui.space) { ui.space = true; updateCursor(); } return; }
  if (inBriefing() && ['delete', 'backspace', 'r', 'h', 't', 'pageup', 'pagedown'].includes(k)) return;   // tokens stay put in the briefing
  const tools = { 1:'move', 2:'line', 3:'cone', 4:'blast', 5:'burst' };
  if (tools[k]) setTool(tools[k]);
  else if (k === '[' || k === '-') setX(ui.X - 1);
  else if (k === ']' || k === '=' || k === '+') setX(ui.X + 1);
  else if (k === 'delete' || k === 'backspace') { e.preventDefault(); deleteSelected(); }
  else if (k === 'r') { const t = selected(); if (t && !t.art && (t.size === 2 || t.size === 4)) editSelected(x => { x.rot = (x.rot + (e.shiftKey ? 5 : 1)) % 6; }); }
  else if (k === 'f') fitView();
  else if (k === 'h') { const t = selected(); if (t) setHidden(t, !t.hidden); }
  else if (k === 'c') claimKey();
  else if (k === 't') toggleTurn();
  else if (k === 'pageup') { e.preventDefault(); stepFocus(1); }
  else if (k === 'pagedown') { e.preventDefault(); stepFocus(-1); }
  else if (k === 'escape') { if (ui.ruler || ui.area) clearMeasure(); else if (ui.sel != null) { ui.sel = null; commitView(); } }
});
window.addEventListener('keyup', e => { if (e.key === ' ') { if (!typing(e)) e.preventDefault(); ui.space = false; updateCursor(); } });
// Shift swaps how the ruler aims while it's being dragged, without having to move the mouse
for (const type of ['keydown', 'keyup']) window.addEventListener(type, e => {
  const R = ui.ruler; if (e.key !== 'Shift' || !R || !R.active) return;
  R.exact = R.held || e.shiftKey !== ui.exactAim; requestRender();
});
