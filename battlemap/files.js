// Files, the menu and the round trip to the Map Maker. Part of Battlemap.html (see the list of files there)
"use strict";

/* =========================================================================
   FILES, MENU & THE MAP MAKER ROUND TRIP
   ========================================================================= */
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const safeName = () => (S.name || 'battle').replace(/[^\w\- ]+/g, '').trim() || 'battle';
async function saveToFile() {
  const d = battleData();
  d.map = { ...d.map, bg: await inlineImage(d.map.bg) };
  d.tokens = await Promise.all(d.tokens.map(async t => ({ ...t, img: await inlineImage(t.img) })));
  download(new Blob([JSON.stringify(d)], { type: 'application/json' }), safeName() + '.battle.json'); toast('Battle saved to file');
}

let savedBattle = null, makerMap = null, menuShown = false;
async function openFile(f) {
  try {
    const d = JSON.parse(await f.text());
    const isBattle = d && d.format === 'lancer-battle';
    const b = isBattle ? upgradeBattle(d) : { map: normalizeMap(d), tokens: [], nextId: 1, log: [], briefing: null };
    if (savedBattle && savedBattle.tokens && savedBattle.tokens.length &&
        !confirm(`This replaces your current battle on "${savedBattle.map.name}" (${savedBattle.tokens.length} tokens). Continue?`)) return;
    setBattle(b.map, b.tokens, b.nextId, b.log, b.briefing);
  } catch (err) { alert('Could not open that file: ' + err.message); }
}
function showMenu() {
  menuShown = true; $('battle').style.display = 'none'; $('menu').style.display = 'flex';
  // with the server, the running battle lives there (an older one may still be saved in this browser)
  const running = net.online && net.battle;
  Promise.all([running ? null : store.get('battle'), store.get('autosave')]).then(([b, m]) => {
    savedBattle = running ? { running: true, map: { name: net.battle.name }, tokens: new Array(net.battle.tokens) } : b && b.map ? b : null;
    makerMap = m;
    $('continueBox').hidden = !savedBattle;
    if (savedBattle) $('continueInfo').textContent = `"${savedBattle.map.name}" · ${(savedBattle.tokens || []).length} tokens` + (running ? ' · running now' : '');
    $('makerBox').hidden = !m;
    if (m) $('makerInfo').textContent = `"${m.name}" · ${m.cols}×${m.rows} hexes`;
  }).catch(e => console.warn(e));
}
$('btnContinue').onclick = () => {
  if (!savedBattle) return;
  if (savedBattle.running) { showBattleView(); setTool(ui.tool); commitView(); requestAnimationFrame(fitView); return; }
  try { const b = upgradeBattle(savedBattle); setBattle(b.map, b.tokens, b.nextId, b.log); }
  catch (err) { alert('Could not open the saved battle: ' + err.message); }
};
$('btnUseMaker').onclick = () => {
  if (!makerMap) return;
  if (savedBattle && savedBattle.tokens && savedBattle.tokens.length &&
      !confirm(`Start a new battle? Your current battle on "${savedBattle.map.name}" (${savedBattle.tokens.length} tokens) will be replaced.\n\nTip: "Save battle to file" keeps a copy.`)) return;
  try { setBattle(normalizeMap(makerMap), [], 1); } catch (err) { alert('Could not open the map: ' + err.message); }
};
$('btnLoadFile').onclick = () => $('fileMap').click();
$('fileMap').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openFile(f); };
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => {
  e.preventDefault(); const f = e.dataTransfer.files[0];
  if (ui.gm && f && /\.json$/i.test(f.name)) openFile(f);
});

// Hand the map to the Map Maker; it comes back with "Back to battle" and the tokens are kept.
// The background isn't compared: the server keeps it as a file, so the same picture can be written two ways.
const mapContent = m => m && JSON.stringify([m.cols, m.rows, m.cells, m.zones, m.objects]);
async function editMap() {
  if (!ui.gm) return;
  const current = await store.get('autosave').catch(() => null);
  if (current && mapContent(current) !== mapContent(S) &&
      !confirm(`The Map Maker has another map open ("${current.name}"). Editing this battle's map replaces it there.\n\nTip: in the Map Maker, "Save to file" keeps a copy.\n\nContinue?`)) return;
  try { await saveNow(); await store.put('autosave', JSON.parse(JSON.stringify(S))); }
  catch (e) { alert('Could not hand the map to the Map Maker: ' + e.message); return; }
  sessionStorage.setItem('gmReturn', '1');   // stay in GM mode when coming back
  location.href = 'Map_maker.html?from=battle';
}
async function returnFromEditor() {
  if (net.online) {   // only the map changes; tokens and who plays them stay as they are on the server
    const m = await store.get('autosave').catch(() => null);
    if (!m || !ui.gm) return;
    const map = normalizeMap(m), r = await api('map', { map }).catch(() => null);
    if (!r || !r.ok) { toast("Couldn't update the map: " + ((r && r.error) || 'no answer from the server')); return; }
    showMap(map); net.mapVersion = r.state.mapVersion; showBattleView(); setTool(ui.tool);
    await handleState(r.state);
  } else {
    const [saved, m] = await Promise.all([store.get('battle'), store.get('autosave')]);
    if (!saved || !m) { showMenu(); return; }
    const b = upgradeBattle(saved), map = normalizeMap(m), tokens = normalizeTokens(b.tokens);
    if (sessionStorage.getItem('gmReturn')) { sessionStorage.removeItem('gmReturn'); setMode(true); }
    setBattle(map, tokens, b.nextId, b.log);
  }
  logEvent('The GM updated the map');
  // the map may have shrunk: pull stranded tokens back to the nearest spot that fits
  let moved = 0;
  for (const t of B.tokens) {
    if (fits(tokenCells(t))) continue;
    for (let rad = 1, done = false; rad < 200 && !done; rad++)
      for (const h of brushCells(t, rad))
        if (hd(h, t) === rad && fits(tokenCells({ ...t, q: h.q, r: h.r }))) { t.q = h.q; t.r = h.r; moved++; done = true; break; }
  }
  commit();
  toast(moved ? `Map updated – ${moved} token(s) moved back onto the map` : 'Map updated');
}
