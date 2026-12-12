// Player view and GM mode, the pattern lock. Part of Battlemap.html (see the list of files there)
"use strict";

/* =========================================================================
   PLAYER VIEW / GM MODE
   ========================================================================= */
function setMode(gm) {
  ui.gm = gm; document.body.classList.toggle('gm', gm);
  $('modeBadge').textContent = gm ? 'GM MODE' : 'PLAYER VIEW';
  $('btnGm').textContent = gm ? '🔓 Lock to player view' : '🔒 GM';
  // each side only undoes its own changes, and no measurement from a hidden token survives locking
  undoStack = []; redoStack = []; updateUndoBtns();
  if (!gm) { clearMeasure(); ui.trails = []; }
  setTool(ui.tool);
  if (S) { updateBriefing(); commitView(); } else if (menuShown) showMenu();
}
async function checkPasscode(code) {
  try {
    const r = await fetch('api/gm-unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passcode: code }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { net.gm = d.token || null; if (net.gm) sessionStorage.setItem('lhm_gm', net.gm); return true; }
    return r.status === 403 ? 'Wrong pattern' : r.status === 429 ? `Too many wrong tries – wait ${d.wait || 30} seconds`
      : `The server couldn't check the pattern (error ${r.status}). Restart Battlemap.py.`;
  } catch (e) { return "Can't reach the server. Is Battlemap.py still running?"; }
}

// Pattern lock: 3×3 dots numbered 1 2 3 / 4 5 6 / 7 8 9. Drag through them like on a phone (sent as soon as
// you let go), or tap them one at a time and press Unlock. The pattern goes to the server as its dot numbers.
const pad = { seq: [], down: false, pt: null, gesture: 0, busy: false };
const padXY = i => [50 + (i % 3) * 100, 50 + Math.floor(i / 3) * 100];
(function buildPad() {
  const svg = $('gmPad'), NS = 'http://www.w3.org/2000/svg';
  svg.appendChild(document.createElementNS(NS, 'polyline'));
  for (let i = 0; i < 9; i++) {
    const c = document.createElementNS(NS, 'circle'), [x, y] = padXY(i);
    c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', 15); c.setAttribute('class', 'dot'); c.dataset.i = i;
    svg.appendChild(c);
  }
})();
function drawPad() {
  const pts = pad.seq.map(padXY);
  if (pad.down && pad.pt && pad.seq.length) pts.push(pad.pt);
  $('gmPad').querySelector('polyline').setAttribute('points', pts.map(p => p.join(',')).join(' '));
  $('gmPad').querySelectorAll('.dot').forEach(c => c.classList.toggle('on', pad.seq.includes(+c.dataset.i)));
}
function padReset() { pad.seq = []; pad.pt = null; $('gmPad').classList.remove('bad'); $('gmErr').textContent = ''; drawPad(); }
function padAdd(i, dragging) {
  if (pad.busy || pad.seq.includes(i)) return;
  if ($('gmPad').classList.contains('bad')) padReset();
  const last = pad.seq[pad.seq.length - 1];
  if (dragging && last != null) {   // like a phone: dragging straight over a dot picks it up too
    const r = Math.floor(last / 3) + Math.floor(i / 3), c = last % 3 + i % 3;
    if (r % 2 === 0 && c % 2 === 0 && !pad.seq.includes(r / 2 * 3 + c / 2)) pad.seq.push(r / 2 * 3 + c / 2);
  }
  pad.seq.push(i); $('gmErr').textContent = ''; drawPad();
}
function padPoint(e) { const b = $('gmPad').getBoundingClientRect(); return [(e.clientX - b.left) / b.width * 300, (e.clientY - b.top) / b.height * 300]; }
function padHit([x, y]) { for (let i = 0; i < 9; i++) { const [cx, cy] = padXY(i); if (Math.hypot(x - cx, y - cy) < 36) return i; } return null; }
$('gmPad').addEventListener('pointerdown', e => {
  e.preventDefault(); try { $('gmPad').setPointerCapture(e.pointerId); } catch (err) {}
  pad.down = true; pad.gesture = 0; pad.pt = padPoint(e);
  const i = padHit(pad.pt); if (i != null && !pad.seq.includes(i)) { padAdd(i, false); pad.gesture++; }
});
$('gmPad').addEventListener('pointermove', e => {
  if (!pad.down) return;
  pad.pt = padPoint(e);
  const i = padHit(pad.pt);
  if (i != null && !pad.seq.includes(i)) { padAdd(i, true); pad.gesture++; } else drawPad();
});
function padUp() {
  if (!pad.down) return;
  pad.down = false; pad.pt = null; drawPad();
  if (pad.gesture >= 2) submitPattern();   // a drawn pattern unlocks on release; taps wait for Unlock
}
$('gmPad').addEventListener('pointerup', padUp);
$('gmPad').addEventListener('pointercancel', padUp);
function padKey(e) {
  if (e.key === 'Escape') closeGmDialog();
  else if (/^[1-9]$/.test(e.key)) padAdd(+e.key - 1, false);
  else if (e.key === 'Backspace') { e.preventDefault(); pad.seq.pop(); $('gmPad').classList.remove('bad'); drawPad(); }
  else if (e.key === 'Enter') { e.preventDefault(); submitPattern(); }
}
async function submitPattern() {
  if (pad.busy) return;
  if (pad.seq.length < 2) { $('gmErr').textContent = 'Draw the pattern, or tap its dots in order'; return; }
  pad.busy = true;
  const res = await checkPasscode(pad.seq.map(i => i + 1).join(''));
  pad.busy = false;
  if (res === true) {
    closeGmDialog(); setMode(true); toast('GM mode – lock the screen before handing it back');
    if (net.online) { connect(); refreshState(); }   // now with the hidden tokens
    return;
  }
  $('gmErr').textContent = res; $('gmPad').classList.add('bad');
  setTimeout(() => { if ($('gmPad').classList.contains('bad')) { pad.seq = []; $('gmPad').classList.remove('bad'); drawPad(); } }, 900);
}

function openGmDialog() {
  if (ui.gm) { lockGm(); return; }
  if (location.protocol === 'file:') { setMode(true); toast('Opened without Battlemap.py, so there is no GM pattern check'); return; }
  padReset(); $('gmDialog').hidden = false;
}
function closeGmDialog() { $('gmDialog').hidden = true; pad.down = false; }
async function lockGm() {
  if (net.online && net.gm) { await api('gm-lock', {}).catch(() => null); net.gm = null; sessionStorage.removeItem('lhm_gm'); }
  setMode(false); toast('Locked – player view');
  if (net.online) { connect(); refreshState(); }
}
$('btnGm').onclick = openGmDialog;
$('btnMenuGm').onclick = openGmDialog;
$('gmCancel').onclick = closeGmDialog;
$('gmClear').onclick = padReset;
$('gmForm').onsubmit = e => { e.preventDefault(); submitPattern(); };
