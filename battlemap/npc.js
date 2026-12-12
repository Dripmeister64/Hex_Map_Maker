// Hostiles from Lancer NPC classes (GM only). Part of Battlemap.html (see the list of files there)
"use strict";

/* =========================================================================
   NPC CLASSES  (from Lancer .lcp files in a local, git-ignored folder; the server sends them to the GM only)
   ========================================================================= */
const NPC_STATS = [['hp','HP'], ['armor','Armor'], ['evade','Evade'], ['edef','E-Def'], ['heatcap','Heat'], ['speed','Speed'],
  ['sensor','Sensor'], ['save','Save'], ['hull','Hull'], ['agility','Agi'], ['systems','Sys'], ['engineering','Eng'], ['activations','Act']];
// undefined, not null, when a token has none: then it's left out of what this screen sends back
function cleanNpc(n) {
  if (!n || typeof n !== 'object' || typeof n.cls !== 'string' || !n.cls.trim()) return undefined;
  const st = n.stats && typeof n.stats === 'object' ? n.stats : {}, stats = {};
  for (const [k] of NPC_STATS) if (Number.isFinite(st[k])) stats[k] = Math.max(-99, Math.min(999, Math.round(st[k])));
  return { cls: n.cls.trim().slice(0, 40), role: typeof n.role === 'string' ? n.role.slice(0, 20) : '',
           tier: Math.max(1, Math.min(3, Math.round(n.tier) || 1)), stats };
}
const signed = v => v > 0 ? '+' + v : String(v);
const npcLine = st => `HP ${st.hp ?? '–'} · Armor ${st.armor ?? 0} · Evade ${st.evade ?? '–'} · E-Def ${st.edef ?? '–'} · Speed ${st.speed ?? '–'}`;
let npcData = null, npcTier = 1;
async function openNpcDialog() {
  if (!ui.gm || !B) return;
  $('npcDialog').hidden = false; $('npcSearch').value = ''; $('npcList').innerHTML = ''; $('npcNote').textContent = 'Loading…';
  const r = net.online ? await api('npcs').catch(() => null) : null;
  npcData = r && r.ok ? r : null;
  const bad = npcData ? npcData.files.filter(f => f.error).map(f => f.name) : [];
  $('npcNote').textContent = !net.online || !r ? "NPC classes come from Battlemap.py's server; start the battlemap with it to use them."
    : !npcData ? (r.error || "Couldn't load the NPC classes")
    : !npcData.folder ? 'Make a folder called NPCs next to Battlemap.html and put your Lancer .lcp files in it (the ones you load into COMP/CON).'
    : !npcData.classes.length ? `No NPC classes found. Put Lancer .lcp files in the ${npcData.folder} folder.` + (bad.length ? ` Couldn't read: ${bad.join(', ')}.` : '')
    : `${npcData.classes.length} classes from ${npcData.files.filter(f => f.classes).map(f => f.name).join(', ')}.` + (bad.length ? ` Couldn't read: ${bad.join(', ')}.` : '');
  renderNpcList();
  $('npcSearch').focus();
}
function renderNpcList() {
  const q = $('npcSearch').value.trim().toLowerCase(), list = $('npcList');
  list.innerHTML = '';
  for (const c of (npcData && npcData.classes) || []) {
    const hay = `${c.name} ${c.role}`.toLowerCase();
    if (q && !q.split(/\s+/).every(w => hay.includes(w))) continue;
    const st = c.tiers[npcTier - 1] || {}, b = document.createElement('button');
    b.className = 'btn';
    b.innerHTML = `<b>${esc(c.name)}</b><span class="role">${esc(c.role)}</span>` +
      `<span class="st">Size ${st.size.map(sizeLabel).join(' or ')} · ${npcLine(st)}</span>` +
      (c.about ? `<span class="about">${esc(c.about)}</span>` : '');
    b.title = c.source; b.onclick = () => addNpcToken(c); list.appendChild(b);
  }
}
function addNpcToken(c) {
  if (!ui.gm || !B) return;
  const st = c.tiers[npcTier - 1], { size: sizes, ...stats } = st;
  const size = sizes.includes(1) ? 1 : sizes[0];   // where the class has a choice, Size 1 if it's one of them
  const n = B.tokens.filter(t => t.npc && t.npc.cls === c.name).length + 1;
  const t = { id: B.nextId, name: `${c.name} ${n}`.slice(0, 40), side: 'hostile', size, q: 0, r: 0, rot: 0, floor: focusFloor, img: null,
              hidden: ui.newHidden, speed: Number.isFinite(stats.speed) ? stats.speed : null, limit: false, turn: myTurnOn(), moved: 0, threat: 1,
              npc: cleanNpc({ cls: c.name, role: c.role, tier: npcTier, stats }) };
  const h = freeSpotFor(t); if (!h) { toast('No free space for a token that size'); return; }
  pushUndo(); t.q = h.q; t.r = h.r; t.floor = nearestFloor(h, focusFloor); B.nextId++; B.tokens.push(t); ui.sel = t.id;
  logEvent(`${t.name} placed${t.hidden ? ' (hidden)' : ''}`, t.hidden); commit();
  $('npcDialog').hidden = true;
  if (sizes.length > 1) toast(`${c.name} can be Size ${sizes.map(sizeLabel).join(' or ')}: change it under Selected token`);
}
function showNpcStats(t) {
  const box = $('npcStats'), n = ui.gm && t.npc;
  box.hidden = !n; if (!n) return;
  box.innerHTML = `<div class="nh">${esc(n.cls)} · Tier ${n.tier}${n.role ? ' · ' + esc(n.role) : ''}</div><div class="grid">` +
    NPC_STATS.filter(([k]) => n.stats[k] != null)
      .map(([k, l]) => `<span><i>${l}</i> ${['hull','agility','systems','engineering'].includes(k) ? signed(n.stats[k]) : n.stats[k]}</span>`).join('') + '</div>';
}
makeSeg($('npcTierSeg'), [[1, 'Tier 1'], [2, 'Tier 2'], [3, 'Tier 3']], v => { npcTier = +v; markSeg($('npcTierSeg'), v); renderNpcList(); });
markSeg($('npcTierSeg'), npcTier);
$('btnNpc').onclick = openNpcDialog;
$('npcSearch').oninput = renderNpcList;
$('npcClose').onclick = () => { $('npcDialog').hidden = true; };
