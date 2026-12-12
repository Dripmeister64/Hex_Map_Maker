// The sidebar: token details, turns, tools. Part of Battlemap.html (see the list of files there)
"use strict";

/* =========================================================================
   SIDEBAR
   ========================================================================= */
let toastT = null;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1800); }
function setTool(t) {
  ui.tool = t;
  document.querySelectorAll('.tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  const hint = TOOL_HINTS[t === 'move' && !ui.gm ? 'movePlayer' : t];
  $('toolHint').textContent = hint; $('toolHint').hidden = !hint; noteTool(t); updateCursor(); requestRender();
}
function setX(x) {
  ui.X = Math.max(1, Math.min(15, x)); $('xVal').textContent = ui.X;
  if (ui.area) ui.area.X = ui.X;
  requestRender();
}
function updateCursor() {
  cv.style.cursor = ui.panning ? 'grabbing' : ui.drag ? 'grabbing' : ui.space ? 'grab'
    : ui.tool !== 'move' ? 'crosshair' : !ui.hover || !tokenAt(ui.hover) ? 'default' : canMove(tokenAt(ui.hover)) ? 'grab' : 'pointer';
}
function makeSeg(el, items, onPick) {
  items.forEach(([val, label]) => {
    const b = document.createElement('button'); b.className = 'btn small'; b.textContent = label; b.dataset.v = val;
    b.onclick = () => onPick(val); el.appendChild(b);
  });
}
const markSeg = (el, v) => el.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.v === String(v)));
makeSeg($('newSizeSeg'), SIZES.map(s => [s, sizeLabel(s)]), s => { ui.newSize = +s; markSeg($('newSizeSeg'), s); });
makeSeg($('tSizeSeg'), SIZES.map(s => [s, sizeLabel(s)]), s => editSelected(t => { t.size = +s; }, canRemove));
makeSeg($('tSideSeg'), Object.entries(SIDES).map(([k, v]) => [k, v.label]), s => editSelected(t => { t.side = s; }, () => ui.gm));
markSeg($('newSizeSeg'), ui.newSize);

function updateSelBox() {
  const t = selected(); $('selBox').hidden = !t; if (!t) return;
  const edit = canMove(t), rem = canRemove(t), side = SIDES[t.side];
  $('selNote').textContent = t.name;
  $('selHead').innerHTML = `<span class="dot" style="--c:${side.col}"></span><b>${esc(t.name)}</b>` +
    `<span class="muted">${side.label} · Size ${sizeLabel(t.size)}${t.hidden ? ' · hidden from players' : ''}</span>`;
  $('selReadonly').hidden = edit;
  $('selReadonly').textContent = !playerSide(t) ? 'Run by the GM. Right-drag from one of your tokens to it to measure the range.'
    : t.owner ? `Played by ${t.owner}. Only they and the GM can move it.`
    : net.role === 'player' ? 'Nobody plays this yet. Press C (or Claim) to play it.' : 'Join as a player, then press C to claim it.';
  const own = net.online && playerSide(t);
  $('ownRow').hidden = !own;
  if (own) {
    $('ownText').innerHTML = t.owner ? `Played by <b>${esc(t.owner)}</b>${t.mine ? ' (you)' : ''}` : '<span class="muted">Not claimed yet</span>';
    $('btnClaim').hidden = !!t.owner || ui.gm || t.hidden;   // screens that haven't joined get the join dialog
    $('btnRelease').hidden = !(t.owner && (t.mine || ui.gm));
    const sel = $('ownSel'), key = JSON.stringify(net.players);
    if (ui.gm && sel.dataset.key !== key) {
      sel.innerHTML = ''; sel.dataset.key = key;
      [['', 'Give to a player…'], ...net.players.map(p => [p.id, p.name])].forEach(([v, n]) => {
        const o = document.createElement('option'); o.value = v; o.textContent = n; sel.appendChild(o);
      });
    }
    if (document.activeElement !== sel) sel.value = t.ownerId || '';
  }
  $('nameRow').hidden = $('imgRow').hidden = $('speedRow').hidden = $('limitRow').hidden = !edit;
  if (document.activeElement !== $('tSpeed')) $('tSpeed').value = t.speed == null ? '' : t.speed;
  if (document.activeElement !== $('tThreat')) $('tThreat').value = t.threat;
  $('tLimit').checked = !!t.limit; $('tLimit').disabled = t.speed == null;
  const left = movesLeft(t), note = $('turnNote');
  note.hidden = !t.turn && !(t.limit && edit);
  note.className = 'readonly' + (left != null && left < 0 ? ' over' : '');
  note.textContent = !t.turn ? 'Movement is counted during a turn: press Start turn.'
    : left == null ? `Moved ${t.moved} this turn.`
    : left >= 0 ? `Moved ${t.moved} of ${t.speed} this turn, ${left} left.` : `Moved ${t.moved} of ${t.speed} this turn, ${-left} extra.`;
  $('tSizeSeg').hidden = $('btnDup').hidden = $('btnDel').hidden = !rem;
  $('btnRotate').hidden = !edit || (t.size !== 2 && t.size !== 4) || !!t.art;   // art frames only fit one way up
  $('actRow').hidden = $('btnRotate').hidden && !rem;
  if (document.activeElement !== $('tName')) $('tName').value = t.name;
  markSeg($('tSizeSeg'), t.size); markSeg($('tSideSeg'), t.side);
  $('btnImgRemove').disabled = !t.img && !t.art;
  $('tHidden').checked = !!t.hidden;
  showNpcStats(t);
}
function updateRoster() {
  const el = $('roster'), list = shown(); el.innerHTML = '';
  $('rosterEmpty').hidden = list.length > 0;
  for (const [side, sd] of Object.entries(SIDES)) {
    const group = list.filter(t => t.side === side).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!group.length) continue;
    const h = document.createElement('div'); h.className = 'rostercat'; h.textContent = sd.group; el.appendChild(h);
    group.forEach(t => {
      const b = document.createElement('button'); b.className = 'btn' + (t.id === ui.sel ? ' active' : '') + (t.hidden ? ' hid' : '');
      const dot = document.createElement('span'); dot.className = 'dot'; dot.style.setProperty('--c', sd.col);
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = t.name;
      const sz = document.createElement('span'); sz.className = 'sz';
      sz.textContent = (t.turn ? '▶ ' : '') + (t.hidden ? 'hidden · ' : '') + (t.owner ? (t.mine ? 'you' : t.owner) + ' · ' : '') + 'Size ' + sizeLabel(t.size);
      b.append(dot, nm, sz);
      b.onclick = () => { ui.sel = t.id; centerOn(t); commitView(); };
      el.appendChild(b);
    });
  }
}
function updateLog() {
  const items = (B.log || []).filter(e => ui.gm || !e.gm).slice(-5).reverse(), el = $('log');
  el.innerHTML = ''; $('feed').hidden = !items.length;
  items.forEach(e => {
    const li = document.createElement('li'); li.className = e.gm ? 'gm' : '';
    const tm = document.createElement('span'); tm.className = 'tm';
    tm.textContent = new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    li.append(tm, e.text + (e.gm ? ' (only the GM sees this)' : ''));
    el.appendChild(li);
  });
}
function commitView() {   // refresh everything shown; selection changes need nothing saved
  if (ui.sel != null && (!selected() || !seen(selected()))) ui.sel = null;
  updateRoster(); updateSelBox(); updateLog(); updateTurnBtn(); requestRender();
}
/* ---- Turns: a person's tokens are highlighted, and their movement counted, from Start turn until End turn ---- */
// A player's turn is all the tokens they have claimed. The GM and the table screen act for whoever the selected token
// belongs to; with nothing selected, End turn ends what's running.
function turnGroup() {
  if (!ui.gm && net.role === 'player') return B.tokens.filter(t => t.mine);
  const t = selected();
  if (!t) return B.tokens.filter(x => x.turn && canMove(x));
  if (!canMove(t)) return [];
  return t.owner ? B.tokens.filter(x => x.owner === t.owner && canMove(x)) : [t];
}
function updateTurnBtn() {
  const on = turnGroup().some(t => t.turn), b = $('btnTurn');
  b.textContent = on ? '■ End turn' : '▶ Start turn'; b.classList.toggle('primary', on);
}
function toggleTurn() {
  const g = turnGroup();
  if (!g.length) {
    if (net.role === 'guest') openJoin('Join as a player to take a turn.');
    else toast(net.role === 'player' && !ui.gm ? 'Claim your mech first: click it and press C' : selected() ? "That token isn't yours to run" : 'Select a token first');
    return;
  }
  const on = g.some(t => t.turn), who = !ui.gm && net.role === 'player' ? net.name : g.map(t => t.name).join(', ');
  pushUndo(); g.forEach(t => { t.turn = !on; t.moved = 0; });
  logEvent(`Turn ${on ? 'ended' : 'started'}: ${who}`, g.every(t => t.hidden)); commit();
}
// Tokens a player gets during their turn are part of it
const myTurnOn = () => !ui.gm && net.role === 'player' && B.tokens.some(t => t.mine && t.turn);

document.querySelectorAll('.tool').forEach(b => b.onclick = () => setTool(b.dataset.tool));
document.querySelectorAll('[data-add]').forEach(b => b.onclick = () => addToken(b.dataset.add));
$('xDown').onclick = () => setX(ui.X - 1);
$('xUp').onclick = () => setX(ui.X + 1);
$('tName').onfocus = () => pushUndo();
$('tName').oninput = e => { const t = selected(); if (!t || !canMove(t)) return; t.name = e.target.value; updateRoster(); requestRender(); if (!net.online) scheduleSave(); };
$('tName').onchange = () => commit();
$('tSpeed').onchange = e => {
  const v = e.target.value.trim(), n = Math.round(+v);
  editSelected(t => { t.speed = v === '' || !Number.isFinite(n) ? null : Math.max(0, Math.min(99, n)); if (t.speed == null) t.limit = false; });
};
$('tLimit').onchange = e => editSelected(t => { t.limit = e.target.checked; });
$('tThreat').onchange = e => {
  const n = Math.round(+e.target.value);
  editSelected(t => { t.threat = Number.isFinite(n) && n >= 1 ? Math.min(99, n) : 1; });
};
$('btnTurn').onclick = toggleTurn;
// claimKey, openArtDialog, saveToFile and editMap are in files loaded after this one, so they're looked up on click
$('btnClaim').onclick = () => claimKey();
$('btnRelease').onclick = () => claimKey();
$('ownSel').onchange = e => claimAction('assign', e.target.value || null);
$('tHidden').onchange = e => setHidden(selected(), e.target.checked);
$('newHidden').onchange = e => { ui.newHidden = e.target.checked; };
$('btnRotate').onclick = () => editSelected(t => { t.rot = (t.rot + 1) % 6; });
$('btnDup').onclick = duplicateSelected;
$('btnDel').onclick = deleteSelected;
$('btnImg').onclick = () => $('fileImg').click();
$('btnImgRemove').onclick = () => editSelected(t => { t.img = null; t.art = null; });
$('btnArt').onclick = () => openArtDialog();
$('fileImg').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const r = await readImageFile(f), img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = r.url; });
    const c = document.createElement('canvas'), N = 256, k = Math.min(img.width, img.height);   // square centre crop
    c.width = c.height = N;
    c.getContext('2d').drawImage(img, (img.width - k)/2, (img.height - k)/2, k, k, 0, 0, N, N);
    const url = c.toDataURL('image/png');
    editSelected(t => { t.img = url; });
  } catch (err) { alert(err.message || 'Could not read that image'); }
};
$('showNames').onchange = e => { ui.showNames = e.target.checked; requestRender(); };
$('showMarks').onchange = e => { ui.showMarks = e.target.checked; requestRender(); };
$('exactAim').onchange = e => { ui.exactAim = e.target.checked; requestRender(); };
$('hardBlocks').onchange = e => { ui.hardBlocks = e.target.checked; requestRender(); };
$('showGrid').onchange = e => { S.showGrid = e.target.checked; requestRender(); scheduleSave(); };
$('gridOp').oninput = e => { S.gridOpacity = +e.target.value; requestRender(); scheduleSave(); };
$('btnUndo').onclick = undo;
$('btnRedo').onclick = redo;
$('btnFit').onclick = fitView;
$('btnClearMeasure').onclick = clearMeasure;
$('btnSaveFile').onclick = () => saveToFile();
$('btnMenu').onclick = async () => {
  await saveNow();
  if (net.online) { ui.atMenu = true; showMenu(); return; }   // the battle keeps running for everyone else
  S = null; bgImg = null; showMenu();
};
$('btnEditMap').onclick = () => editMap();
function clearMeasure() { ui.ruler = null; ui.area = null; requestRender(); }
