// The pre-combat briefing: boot sequence, simplified map, mission, shared pointing. Part of Battlemap.html (see the list of files there)
"use strict";

/* =========================================================================
   BRIEFING  (before combat: a boot sequence, then a simplified map, the mission, and shared pointing)
   ========================================================================= */
// The players' screens only ever get the layers the GM has turned on: the server filters the map and the tokens
const LAYER_LABELS = { height: 'Terrain height', cover: 'Cover', deploy: 'Player deployment', enemy: 'Enemy deployment',
  objectives: 'Objectives', extract: 'Extraction', hazards: 'Difficult and dangerous terrain', enemies: 'Revealed enemies' };
const LAYER_OF_ZONE = { deploy: 'deploy', enemy: 'enemy', objective: 'objectives', extract: 'extract' };
// The core book's SITREPs (names from Massif's lancer-data); the one-line summaries are ours
const SITREP_TEXT = { 'Basic Combat': 'Two sides fight until one is broken or destroyed.', 'Control': 'Hold the control zones: points every round for each one held.',
  'Escort': 'Bring the objective safely to the extraction zone.', 'Extraction': 'Reach the objective and bring it back to extraction.',
  'Gauntlet': 'Push through dangerous ground to secure a position.', 'Holdout': 'Defend an area against waves of enemies.',
  'Recon': 'Find and hold the one true control zone.' };
const MARK_MS = 15000;   // shared marks fade out slower than move trails
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const inBriefing = () => net.online && !!S && !!net.brief && net.brief.phase === 'briefing';
// what the players see of a token during the briefing (the GM sees the rest faded)
const briefShows = t => !t.hidden && (playerSide(t) || (net.brief.layers.enemies && (net.brief.reveal || []).includes(t.id)));

let lastPhase = null;
function updateBriefing() {
  const on = inBriefing(), was = document.body.classList.contains('briefing'), phase = net.brief && S ? net.brief.phase : null;
  document.body.classList.toggle('briefing', on);
  if (lastPhase === 'briefing' && phase === 'combat') phaseBanner('Operation commenced');
  if (phase === 'briefing' && lastPhase !== 'briefing') ui.launched = false;   // a new briefing: launch again
  lastPhase = phase;
  if (on !== was) { clearMeasure(); ui.marks.clear(); ui.drag = null; requestAnimationFrame(fitView); }
  $('modeBadge').textContent = on ? (ui.gm ? 'GM · BRIEFING' : 'BRIEFING') : ui.gm ? 'GM MODE' : 'PLAYER VIEW';
  if (on) fillBriefPanel();
  if (on && !ui.gm && !net.brief.ready && !ui.launched) startBoot(); else stopBoot();
}
const setIf = (id, v) => { const el = $(id); if (document.activeElement !== el && el.value !== v) el.value = v; };
function fillBriefPanel() {
  const b = net.brief, m = b.mission;
  $('bfName').textContent = m.name || 'Unnamed operation';
  $('bfSitrep').textContent = m.sitrep ? 'SITREP: ' + m.sitrep.toUpperCase() : '';
  $('bfSitrepDesc').textContent = SITREP_TEXT[m.sitrep] || '';
  const objs = m.objectives.split('\n').map(s => s.trim()).filter(Boolean);
  $('bfObj').innerHTML = objs.length ? '<ol>' + objs.map(o => `<li>${esc(o)}</li>`).join('') + '</ol>' : '<span class="cc-sub">No objectives given yet.</span>';
  $('bfNote').innerHTML = m.note ? esc(m.note).replace(/\n/g, '<br>') : '<span class="cc-sub">Awaiting sitrep.</span>';
  $('bfObjTags').innerHTML = b.layers.objectives ? objectiveAreas().map(a => `<span class="cc-tag" style="color:rgb(${ZONES.objective.col})">${a.label}</span>`).join('') : '';
  // the legend lists what the map shows
  const zoneCount = type => Object.values(S.zones).filter(v => v === type).length;
  const legend = [['height', Object.keys(S.floors).length, '255,255,255'], ['cover', Object.keys(S.cells).length, '190,196,206'],
    ['deploy', zoneCount('deploy'), ZONES.deploy.col], ['enemy', zoneCount('enemy'), ZONES.enemy.col], ['objectives', zoneCount('objective'), ZONES.objective.col],
    ['extract', zoneCount('extract'), ZONES.extract.col], ['hazards', Object.keys(S.effects).length, '221,85,98'],
    ['enemies', B.tokens.filter(t => !playerSide(t)).length, SIDES.hostile.col]];
  $('bfLegend').innerHTML = legend.filter(([k, n]) => b.layers[k] && n).map(([k, , col]) => `<span class="cc-tag" style="color:rgb(${col})">${LAYER_LABELS[k]}</span>`).join('')
    || '<span class="cc-sub">Nothing marked on the map yet.</span>';
  if (!ui.gm) return;
  // the GM's controls
  setIf('bfNameIn', m.name); setIf('bfObjIn', m.objectives); setIf('bfNoteIn', m.note);
  const sel = $('bfSitrepIn');
  if (!sel.options.length) [['', 'No SITREP'], ...b.sitreps.map(s => [s, s])].forEach(([v, n]) => sel.add(new Option(n, v)));
  setIf('bfSitrepIn', m.sitrep);
  const layers = $('bfLayers'), key = JSON.stringify(b.layers);
  if (layers.dataset.key !== key) {
    layers.dataset.key = key; layers.innerHTML = '';
    for (const [k, label] of Object.entries(LAYER_LABELS)) {
      const l = document.createElement('label'), c = document.createElement('input');
      l.className = 'chk'; c.type = 'checkbox'; c.checked = b.layers[k]; c.dataset.layer = k;
      c.onchange = () => api('briefing', { action: 'layers', layers: { [k]: c.checked } }).then(r => r.state && handleState(r.state));
      l.append(c, ' ' + label); layers.appendChild(l);
    }
  }
  // which enemy tokens to reveal; hidden tokens can't be
  const foes = B.tokens.filter(t => !playerSide(t) && !t.hidden), rk = JSON.stringify([foes.map(t => [t.id, t.name]), b.reveal, b.layers.enemies]);
  const rv = $('bfReveal');
  if (rv.dataset.key !== rk) {
    rv.dataset.key = rk; rv.innerHTML = '';
    foes.forEach(t => {
      const l = document.createElement('label'), c = document.createElement('input');
      l.className = 'chk'; c.type = 'checkbox'; c.checked = b.reveal.includes(t.id); c.disabled = !b.layers.enemies;
      c.onchange = () => api('briefing', { action: 'reveal', reveal: foes.filter(x => x === t ? c.checked : b.reveal.includes(x.id)).map(x => x.id) })
        .then(r => r.state && handleState(r.state));
      l.append(c, ' ' + t.name); rv.appendChild(l);
    });
  }
  const st = r => r.ready ? ['ready', 'READY'] : r.online ? ['booting', 'BOOTING'] : ['offline', 'OFFLINE'];
  $('bfRoster').innerHTML = (b.roster || []).map(r => { const [c, s] = st(r); return `<div class="roster-row"><b>${esc(r.name.toUpperCase())}</b><span class="${c}">▸ ${s}</span></div>`; }).join('')
    || '<span class="cc-sub">No pilots connected yet. They join from the Player links.</span>';
}
// the GM types the mission; it goes out a moment after typing stops
let missionTimer = null;
function sendMission() {
  clearTimeout(missionTimer);
  missionTimer = setTimeout(() => api('briefing', { action: 'mission', mission: { name: $('bfNameIn').value, sitrep: $('bfSitrepIn').value,
    objectives: $('bfObjIn').value, note: $('bfNoteIn').value } }).then(r => r.state && handleState(r.state)), 400);
}
['bfNameIn', 'bfObjIn', 'bfNoteIn'].forEach(id => $(id).oninput = sendMission);
$('bfSitrepIn').onchange = sendMission;
$('btnCommence').onclick = () => api('briefing', { action: 'phase', phase: 'combat' }).then(r => r.state && handleState(r.state));
$('btnBackBrief').onclick = () => {
  if (!confirm('Go back to the briefing? The players see the briefing map again, and launch again.')) return;
  api('briefing', { action: 'phase', phase: 'briefing' }).then(r => r.state && handleState(r.state));
};
function phaseBanner(text) {
  const el = $('phaseBanner'); el.textContent = text; el.hidden = false; el.style.opacity = 1;
  setTimeout(() => { el.style.opacity = 0; }, reduceMotion() ? 900 : 1400);
  setTimeout(() => { el.hidden = true; }, reduceMotion() ? 1000 : 2100);
}

// The briefing's map: simplified, with height as steps of light, cover as plain blocks, and only the layers that are on
function drawBriefingMap(ctx, lw) {
  const L = net.brief.layers, W = gridW(), H = gridH(), all = [];
  ctx.fillStyle = '#0c1016'; ctx.fillRect(0, 0, W, H);
  for (let r = 0; r < S.rows; r++) for (let c = 0; c < S.cols; c++) { const a = offToAx(c, r), p = axToPx(a.q, a.r); all.push({ ...a, x: p.x, y: p.y, k: c + ',' + r }); }
  // each floor a step lighter
  const steps = new Map();
  for (const h of all) {
    const f = L.height ? Math.max(...levelsOf(h)) : 0;
    if (!steps.has(f)) steps.set(f, new Path2D());
    hexSub(steps.get(f), h.x, h.y, HEX);
  }
  for (const [f, path] of steps) { const v = Math.min(5, f); ctx.fillStyle = `rgb(${27 + v*15},${34 + v*17},${47 + v*20})`; ctx.fill(path); }
  if (L.hazards) for (const h of all) {
    const e = S.effects[h.k]; if (!e) continue;
    ctx.beginPath(); hexSub(ctx, h.x, h.y, HEX*0.92); ctx.fillStyle = e === 'dangerous' ? 'rgba(221,85,98,0.26)' : 'rgba(243,222,44,0.12)'; ctx.fill();
  }
  // zones: a tint and an outline in their own colour
  for (const type in ZONES) {
    if (!L[LAYER_OF_ZONE[type]]) continue;
    const cells = all.filter(h => S.zones[h.k] === type); if (!cells.length) continue;
    const Z = ZONES[type]; footprintPath(ctx, cells, HEX); ctx.fillStyle = `rgba(${Z.col},0.22)`; ctx.fill();
    if (Z.dash) ctx.setLineDash(Z.dash.map(v => v*HEX));
    strokeEdges(ctx, outerEdges(cells, HEX), HEX*0.06, `rgb(${Z.col})`); ctx.setLineDash([]);
  }
  ctx.strokeStyle = 'rgba(201,203,163,0.1)'; ctx.lineWidth = lw; ctx.beginPath(); all.forEach(h => hexSub(ctx, h.x, h.y, HEX)); ctx.stroke();
  if (L.cover) for (const h of all) {   // cover as plain blocks: solid for hard, hollow for light
    const v = S.cells[h.k]; if (!v) continue;
    rr(ctx, h.x - HEX*0.48, h.y - HEX*0.48, HEX*0.96, HEX*0.96, HEX*0.08);
    if (v === 'hard') { ctx.fillStyle = '#5d6b82'; ctx.fill(); ctx.strokeStyle = '#8f9cb3'; } else { ctx.fillStyle = 'rgba(120,192,145,0.18)'; ctx.fill(); ctx.strokeStyle = 'rgba(120,192,145,0.85)'; }
    ctx.lineWidth = HEX*0.04; ctx.stroke();
  }
  if (L.height) {   // thin lines where the climbs are
    ctx.beginPath();
    for (const k in S.edges) { const e = edgeEnds(k); if (e) { ctx.moveTo(e[0][0], e[0][1]); ctx.lineTo(e[1][0], e[1][1]); } }
    ctx.strokeStyle = 'rgba(201,203,163,0.85)'; ctx.lineWidth = HEX*0.05; ctx.lineCap = 'round'; ctx.stroke();
  }
  if (L.objectives) drawObjectiveLabels(ctx);
  ctx.strokeStyle = 'rgba(72,166,167,0.7)'; ctx.lineWidth = lw*2; ctx.strokeRect(0, 0, W, H);
}

// The boot sequence: console lines, some with progress bars, then Initiate launch
const boot = { running: false, timers: [], lines: [], done: false, started: 0 };
const BOOT_POOL = ['Injecting core rods', 'Calibrating reactor stabilizers', 'Syncing tactical overlay', 'Spooling paracausal buffers',
  'Decrypting sitrep packet', 'Verifying licence keys', 'Aligning sensor array', 'Flushing coolant lines', 'Priming subaltern routines',
  'Loading friend/foe tags', 'Mapping comms relays', 'Arming countermeasures'];
const BOOT_CHECKS = ['NHP cascade check', 'Hull integrity', 'Weapon locks', 'Heat sinks', 'Targeting suite'];
function bootScript() {
  const pick = (list, n) => list.map(v => [Math.random(), v]).sort((a, b) => a[0] - b[0]).slice(0, n).map(x => x[1]);
  const pilot = () => (net.name || (net.me && net.me.name) || 'Unregistered pilot').toUpperCase();
  const frame = () => { const t = B.tokens.find(x => x.mine && x.side === 'pc') || B.tokens.find(x => x.mine); return t ? t.name.toUpperCase() : null; };
  return [
    { text: () => 'Initializing nano link', bar: 600 },
    { text: () => 'Omninet handshake', bar: 450 },
    { text: () => `Pilot link: ${pilot()} ↔ ${frame() || 'NO FRAME CLAIMED'}`, status: () => frame() ? 'OK' : 'STANDBY' },
    ...pick(BOOT_POOL, 4).map((t, i) => ({ text: () => t + (i % 2 ? '...' : ''), bar: i % 2 ? 0 : 350 + Math.random()*200, status: () => 'DONE' })),
    ...pick(BOOT_CHECKS, 2).map(t => ({ text: () => t + '...', status: () => 'NOMINAL' })),
    { text: () => `Theatre map ▸ ${(S && S.name || 'unknown').toUpperCase()}`, status: () => 'LOADED' },
    { text: () => `Biometrics: ${pilot()}`, status: () => 'ACCEPTED' },
    { text: () => 'All systems nominal. Awaiting launch order.', final: true },
  ];
}
const barText = pct => { const n = Math.round(pct / 100 * 20); return '[' + '█'.repeat(n) + '░'.repeat(20 - n) + '] ' + String(Math.round(pct)).padStart(3) + '%'; };
function drawBoot() {
  $('bootLog').innerHTML = boot.lines.map(l => {
    if (l.final) return `<span class="final">&gt; ${esc(l.text)}</span>`;
    const tail = l.pct != null ? ` <span class="bar">${barText(l.pct)}</span>` + (l.pct >= 100 ? ' <span class="ok">DONE</span>' : '')
      : l.status ? ` <span class="${l.status === 'STANDBY' ? 'warn' : 'ok'}">${esc(l.status)}</span>` : '';
    return `&gt; ${esc(l.text)}${tail}`;
  }).join('\n');
}
function startBoot() {
  if (boot.running) return;
  const el = $('boot'); el.hidden = false; el.classList.remove('leaving');
  Object.assign(boot, { running: true, done: false, lines: [], timers: [], started: performance.now() });
  $('bootLaunch').hidden = true; $('bootSkip').hidden = false;
  $('bootClock').textContent = 'T-' + new Date().toISOString().slice(11, 19);
  const script = bootScript(), later = (ms, fn) => boot.timers.push(setTimeout(fn, ms));
  if (reduceMotion()) { skipBoot(script); return; }
  boot.script = script;
  let i = 0;
  const next = () => {
    if (i >= script.length) { boot.done = true; return showLaunch(); }
    const s = script[i++], line = { text: s.text(), final: s.final };
    boot.lines.push(line);
    if (s.bar) {   // a progress bar running to 100%
      const t0 = performance.now(), dur = s.bar;
      line.pct = 0;
      const tick = () => { line.pct = Math.min(100, (performance.now() - t0) / dur * 100); drawBoot(); if (line.pct < 100) later(40, tick); else later(100, next); };
      tick();
    } else {
      drawBoot();
      later(80 + Math.random()*60, () => { if (s.status) line.status = s.status(); drawBoot(); later(60 + Math.random()*70, next); });
    }
  };
  next();
  later(5000, showLaunch);
}
// Initiate launch shows after about five seconds, once the lines are through
function showLaunch() {
  if (!boot.running || !boot.done || performance.now() - boot.started < 4900) return;
  $('bootLaunch').hidden = false; $('bootSkip').hidden = true; $('bootLaunch').focus();
}
function skipBoot(script = boot.script) {
  boot.timers.forEach(clearTimeout); boot.timers = [];
  boot.lines = script.map(s => ({ text: s.text(), final: s.final, pct: s.bar ? 100 : null, status: s.status && s.status() }));
  boot.done = true; boot.started = -1e9; drawBoot(); showLaunch();
}
function stopBoot() {
  if (!boot.running && $('boot').hidden) return;
  boot.timers.forEach(clearTimeout); boot.running = false; $('boot').hidden = true;
}
function launch() {
  ui.launched = true; boot.timers.forEach(clearTimeout); boot.running = false;
  const el = $('boot');
  if (reduceMotion()) el.hidden = true; else { el.classList.add('leaving'); setTimeout(() => { el.hidden = true; el.classList.remove('leaving'); }, 460); }
  if (net.role === 'player') api('briefing', { action: 'ready' }).then(r => r.state && handleState(r.state));
  requestAnimationFrame(fitView);
}
$('bootSkip').onclick = () => skipBoot();
$('bootLaunch').onclick = launch;
window.addEventListener('keydown', e => {   // while the boot sequence shows: Esc skips it, Enter launches
  if ($('boot').hidden || !$('joinDialog').hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); skipBoot(); }
  else if (e.key === 'Enter' && !$('bootLaunch').hidden) { e.preventDefault(); e.stopImmediatePropagation(); launch(); }
  else e.stopImmediatePropagation();
}, true);

// Shared pointing: during the briefing, the ruler and the area tools show on every screen, fading out after 15 seconds.
// The server only relays them; nothing is saved.
const markSend = { id: 0, at: 0, timer: null };
function markData() {
  const A = ui.area && computeArea();
  if (A && A.cells.length) return { kind: A.kind, cells: A.cells.map(c => [c.q, c.r]), line: null, text: `${A.kind[0].toUpperCase() + A.kind.slice(1)} ${A.X}` };
  const M = ui.ruler && computeRuler();
  if (M) { const a = axToPx(M.a.q, M.a.r), b = axToPx(M.b.q, M.b.r); return { kind: 'ruler', cells: M.path.map(c => [c.q, c.r]), line: [[a.x, a.y], [b.x, b.y]], text: `Range ${M.d}` }; }
  return null;
}
function sendMark(final) {
  if (!inBriefing() || net.role === 'guest') return;
  const now = performance.now();
  if (!final && now - markSend.at < 120) { if (!markSend.timer) markSend.timer = setTimeout(() => { markSend.timer = null; sendMark(); }, 120); return; }
  markSend.at = now; clearTimeout(markSend.timer); markSend.timer = null;
  const d = markData(); if (d) api('mark', { ...d, screen: net.screen, id: markSend.id }).catch(() => {});
}
const MARK_COLS = ['72,166,167', '221,85,98', '243,222,44', '120,192,145', '130,177,255', '255,112,67'];
const markCol = name => MARK_COLS[[...String(name)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % MARK_COLS.length];
function drawMarks(ctx, labels) {
  const now = performance.now();
  for (const [k, m] of ui.marks) {
    const age = (now - m.at) / MARK_MS; if (age >= 1) { ui.marks.delete(k); continue; }
    const col = markCol(m.from), a = 1 - age, cells = m.cells.map(([q, r]) => cellAt(q, r));
    ctx.save(); ctx.globalAlpha = a;
    if (cells.length) { footprintPath(ctx, cells, HEX*0.9); ctx.fillStyle = `rgba(${col},0.3)`; ctx.fill(); ctx.strokeStyle = `rgba(${col},0.9)`; ctx.lineWidth = HEX*0.04; ctx.stroke(); }
    if (m.line) {
      ctx.beginPath(); ctx.moveTo(...m.line[0]); ctx.lineTo(...m.line[1]); ctx.strokeStyle = `rgb(${col})`; ctx.lineWidth = HEX*0.07; ctx.lineCap = 'round'; ctx.stroke();
    }
    ctx.restore();
    const at = m.line ? { x: m.line[1][0], y: m.line[1][1] } : cells.length ? centroid(cells) : null;
    if (at && a > 0.15) labels.push({ x: at.x, y: at.y, text: `${m.from}: ${m.text}`, col: `rgba(${col},${a})` });
  }
  if (ui.marks.size) requestRender();
}
