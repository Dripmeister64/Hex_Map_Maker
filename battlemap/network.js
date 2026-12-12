// The shared battle: every screen plays on the same battle through the server. Part of Battlemap.html (see the list of files there)
"use strict";

/* =========================================================================
   SHARED BATTLE  (with Battlemap.py's server: every screen plays on the same battle)
   ========================================================================= */
function connect() {   // the live feed: the server sends this screen's view whenever anything changes
  if (net.es) net.es.close();
  const q = new URLSearchParams();
  if (net.me) q.set('player', net.me.id);
  if (net.gm) q.set('gm', net.gm);
  const es = net.es = new EventSource('api/events?' + q);
  es.onmessage = e => { setSaveStatus('Live ✓', 'ok'); handleState(JSON.parse(e.data)); };
  es.addEventListener('mark', e => {   // someone pointing something out during the briefing
    const m = JSON.parse(e.data); if (m.screen === net.screen) return;
    ui.marks.set(m.screen + '/' + m.id, { ...m, at: performance.now() }); requestRender();
  });
  es.onerror = () => setSaveStatus('Reconnecting to the server…', 'bad');
}
const refreshState = () => api('state').then(handleState).catch(() => {});
// States are applied one at a time, newest first, and never while this screen's own changes are on their way
function handleState(st) {
  if (st && st.you && (!net.latest || st.boot !== net.latest.boot || st.version >= net.latest.version)) net.latest = st;
  if (!net.applying && !net.pending) net.proc = processStates();
  return net.proc || Promise.resolve();
}
async function processStates() {
  net.applying = true;
  try { while (net.latest && !net.pending) { const st = net.latest; net.latest = null; await applyState(st); } }
  catch (e) { console.error(e); }
  finally { net.applying = false; }
}
async function applyState(st) {
  if (st.boot !== net.boot) { net.boot = st.boot; net.version = 0; net.mapVersion = null; }   // the server restarted
  if (st.version < net.version) return;
  const prevRole = net.role;
  net.version = st.version; net.role = st.you.role; net.name = st.you.name; net.players = st.players || [];
  net.brief = st.briefing || null;
  showLinks(st.links || []);
  if (net.gm && net.role !== 'gm') { net.gm = null; sessionStorage.removeItem('lhm_gm'); }       // unlock no longer valid
  if (net.me && !st.you.name) { net.me = null; localStorage.removeItem('lhm_player'); }        // player no longer known
  if ((net.role === 'gm') !== ui.gm) setMode(net.role === 'gm');
  else if (net.role !== prevRole) { undoStack = []; redoStack = []; updateUndoBtns(); }
  updateWho();
  if (net.role === 'guest' && !net.asked) { net.asked = true; openJoin(); }
  net.battle = st.battle ? { name: st.mapName, tokens: st.tokens.length } : null;
  if (!st.battle) { S = null; net.synced = null; B = { tokens: [], nextId: 1, log: [] }; net.mapVersion = st.mapVersion; showMenu(); return; }
  if (st.mapVersion !== net.mapVersion || !S) {
    const m = await api('map').catch(() => null);
    if (!m || !m.map) return;
    showMap(normalizeMap(m.map)); net.mapVersion = m.mapVersion;
  }
  // the server's tokens win, except for what this screen is in the middle of (a drag, or typing a name)
  const dragging = ui.drag && tokenById(ui.drag.id), dragAt = dragging && { q: dragging.q, r: dragging.r };
  const typed = document.activeElement === $('tName') && selected() ? $('tName').value : null, typedId = ui.sel;
  const before = net.synced;   // where the tokens were, to draw a trail for moves made on other screens
  const order = new Map(B.tokens.map((t, i) => [t.id, i])), rank = t => order.has(t.id) ? order.get(t.id) : 1e9;
  B = { tokens: normalizeTokens(st.tokens).sort((a, b) => rank(a) - rank(b)), nextId: st.nextId, log: normalizeLog(st.log) };
  net.synced = tokenJson();
  const active = new Set();
  if (dragAt) { const t = tokenById(ui.drag.id); if (t) { Object.assign(t, dragAt); active.add(t.id); } else ui.drag = null; }
  if (typed != null) { const t = tokenById(typedId); if (t && canMove(t)) { t.name = typed; active.add(t.id); } }
  if (before) for (const t of B.tokens) {
    const was = before.get(t.id) && JSON.parse(before.get(t.id));
    if (was && !active.has(t.id) && (was.q !== t.q || was.r !== t.r) && was.size === t.size && was.rot === t.rot)
      addTrail(t.id, movePath(t, { q: was.q, r: was.r, floor: was.floor }, t), movesLeft(was));
  }
  if (undoBase) {   // other screens' changes are not part of this screen's undo step
    for (const t of B.tokens) if (!active.has(t.id)) undoBase.set(t.id, net.synced.get(t.id));
    for (const id of [...undoBase.keys()]) if (!tokenById(id)) undoBase.delete(id);
  }
  if (ui.atMenu) showMenu();
  else if (menuShown || $('battle').style.display !== 'grid') { showBattleView(); setTool(ui.tool); }
  updateBriefing();
  commitView();
}
// Send what this screen changed since the server's last state; the server checks each change
async function pushChanges() {
  clearTimeout(saveTimer);
  if (!net.online || !net.synced || !S) return;
  const add = [], update = [], here = new Set();
  for (const t of B.tokens) {
    here.add(t.id); const was = net.synced.get(t.id);
    if (was == null) add.push(t); else if (was !== JSON.stringify(t)) update.push(t);
  }
  const remove = [...net.synced.keys()].filter(id => !here.has(id)), log = net.outLog.splice(0);
  if (!add.length && !update.length && !remove.length && !log.length) return;
  add.concat(update).forEach(t => net.synced.set(t.id, JSON.stringify(t))); remove.forEach(id => net.synced.delete(id));
  net.pending++;
  const r = await api('changes', { add, update, remove, log }).catch(() => null);
  net.pending--;
  if (!r || !r.state) { setSaveStatus("Couldn't reach the server – that change may be lost", 'bad'); refreshState(); return; }
  if (r.idMap && Object.keys(r.idMap).length) remapIds(r.idMap);
  if (r.rejected) toast(r.rejected === 1 ? "That change isn't allowed" : `${r.rejected} changes weren't allowed`);
  await handleState(r.state);
}
// New tokens get their id from the server
function remapIds(map) {
  const fix = s => { if (s == null) return s; const t = JSON.parse(s); if (map[t.id]) t.id = map[t.id]; return JSON.stringify(t); };
  for (const step of [...undoStack, ...redoStack]) for (const k of ['before', 'after']) {
    const n = {}; for (const [id, v] of Object.entries(step[k])) n[map[id] || id] = fix(v); step[k] = n;
  }
  B.tokens.forEach(t => { if (map[t.id]) t.id = map[t.id]; });
  if (map[ui.sel]) ui.sel = map[ui.sel];
  if (ui.drag && map[ui.drag.id]) ui.drag.id = map[ui.drag.id];
  ui.trails.forEach(tr => { if (map[tr.id]) tr.id = map[tr.id]; });
}
// C, or the Claim / Release buttons: claim the selected token, or let go of your own
function claimKey() {
  const t = selected(); if (!t || !net.online) return;
  if (!playerSide(t)) { toast('Only player and ally tokens can be claimed'); return; }
  if (t.owner && (t.mine || ui.gm)) { claimAction('release'); return; }
  if (t.owner) { toast(`${t.name} is played by ${t.owner}`); return; }
  if (ui.gm) { toast('In GM mode, give it to a player with the dropdown'); return; }
  claimAction('claim');
}
async function claimAction(action, player) {
  const t = selected(); if (!t) return;
  if (action === 'claim' && net.role !== 'player') { openJoin(`Join as a player to claim ${t.name}.`); return; }
  await pushChanges();   // anything still on its way goes first
  const r = await api('claim', { id: t.id, action, player }).catch(() => null);
  if (!r) { toast("Can't reach the server"); return; }
  if (!r.ok) toast(r.error || "That isn't allowed");
  await handleState(r.state);
  const n = r.ok && action === 'claim' ? tokenById(t.id) : null;
  if (n && myTurnOn() && !n.turn) { pushUndo(); n.turn = true; n.moved = 0; commit(); }
}

// GM mode's "Player links": the addresses other screens open, ready to copy
let shownLinks = '';
function showLinks(links) {
  const key = JSON.stringify(links); if (key === shownLinks) return; shownLinks = key;
  const list = $('linkList'); list.innerHTML = '';
  for (const l of links) {
    const lab = document.createElement('label'), row = document.createElement('div'), url = document.createElement('code'), b = document.createElement('button');
    lab.textContent = l.label; row.className = 'linkrow'; url.textContent = l.url;
    b.className = 'btn small'; b.textContent = 'Copy'; b.onclick = () => copyText(url);
    row.append(url, b); list.append(lab, row);
  }
}
async function copyText(el) {
  try { await navigator.clipboard.writeText(el.textContent); }
  catch (e) {   // pages opened over Wi-Fi have no clipboard API: select the address and copy that
    const range = document.createRange(), sel = getSelection(); range.selectNodeContents(el); sel.removeAllRanges(); sel.addRange(range);
    if (!document.execCommand('copy')) { toast('Copy the selected address'); return; }
  }
  toast('Copied ' + el.textContent);
}

// Joining as a player: the name is kept on this device, so a reload or a new tab is still you
function updateWho() {
  const b = $('btnWho'); b.hidden = !net.online;
  b.textContent = net.me && net.name ? `👤 ${net.name}` : net.role === 'table' ? '👤 Table screen' : '👤 Join';
}
function openJoin(why) {
  $('joinErr').textContent = typeof why === 'string' ? why : ''; $('joinName').value = net.me ? net.name || '' : '';
  $('joinLeave').hidden = !net.me; $('joinLeave').textContent = `Stop playing as ${net.name || 'this player'}`;
  $('joinCancel').textContent = net.role === 'guest' ? 'Just watch' : 'Cancel';
  $('joinNote').innerHTML = (net.role === 'table' && !net.me
    ? 'This is the table screen: it moves every player and ally token. Only join with a name if this screen is one player\'s. '
    : '') + 'Type your name, then click your mech and press <b>C</b> to claim it: only you and the GM can move it. Allies you deploy are yours straight away.';
  $('joinDialog').hidden = false; $('joinName').focus();
}
function closeJoin() { $('joinDialog').hidden = true; }
$('btnWho').onclick = () => openJoin();
initFolds('battle');
$('joinCancel').onclick = closeJoin;
$('joinForm').onsubmit = async e => {
  e.preventDefault();
  const name = $('joinName').value.trim(); if (!name) { $('joinErr').textContent = 'Type a name'; return; }
  const r = await api('join', { name, id: net.me && net.me.id }).catch(() => null);
  if (!r || !r.ok) { $('joinErr').textContent = (r && r.error) || "Can't reach the server"; return; }
  net.me = { id: r.id, name: r.name }; localStorage.setItem('lhm_player', JSON.stringify(net.me));
  closeJoin(); connect(); refreshState(); toast(`Joined as ${r.name}`);
};
$('joinLeave').onclick = () => { net.me = null; localStorage.removeItem('lhm_player'); closeJoin(); connect(); refreshState(); };
