// Token art from the local Tokens folder. Part of Battlemap.html (see the list of files there)
"use strict";

/* =========================================================================
   TOKEN ART  (a local, git-ignored folder the server lists; tokens only store the path)
   ========================================================================= */
let artList = null;
async function loadArtList() {
  if (artList) return artList;
  try {
    const r = await fetch('api/tokens'); if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    artList = (d.files || []).map(f => ({ name: f.replace(/\.[^.]+$/, ''), url: d.folder + '/' + encodeURIComponent(f) }));
  } catch (e) { artList = null; }
  return artList;
}
// Work out which Size an art frame is drawn for, by checking where the red frame line actually is
const artSizes = new Map();
function detectArtSize(url) {
  if (artSizes.has(url)) return artSizes.get(url);
  const p = new Promise(res => {
    const img = new Image();
    img.onerror = () => res(null);
    img.onload = () => {
      const N = 200, c = document.createElement('canvas'); c.width = c.height = N;
      const x = c.getContext('2d'), W = img.naturalWidth, H = img.naturalHeight;
      x.drawImage(img, 0, H - W, W, W, 0, 0, N, N);
      const px = x.getImageData(0, 0, N, N).data;
      const isRed = (u, v) => {
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const X = Math.round(u) + dx, Y = Math.round(v) + dy;
          if (X < 0 || Y < 0 || X >= N || Y >= N) continue;
          const i = (Y*N + X)*4;
          if (px[i+3] > 128 && px[i] > 140 && px[i+1] < 90 && px[i+2] < 90) return true;
        }
        return false;
      };
      let best = { size: null, score: 0, runs: 0 };
      for (const size of [1, 2, 3, 4]) {
        const cells = TOKEN_FP[size].map(([q, r]) => cellAt(q, r)), b = artBox(cells), k = N / Math.max(b.w, b.h);
        let hit = 0, n = 0, runs = 0, prev = null;
        for (const [p0, p1] of outerEdges(cells, HEX)) for (let i = 0; i < 16; i++) {
          const t = (i + 0.5) / 16, on = isRed(N/2 + (p0[0] + (p1[0] - p0[0])*t - b.cx)*k, N/2 + (p0[1] + (p1[1] - p0[1])*t - b.cy)*k);
          n++; if (on) hit++; if (prev !== null && on !== prev) runs++; prev = on;
        }
        if (hit / n > best.score) best = { size, score: hit / n, runs };
      }
      // a dashed single-hex frame means Size ½
      res(best.score < 0.35 ? null : best.size === 1 && best.runs >= 14 ? 0.5 : best.size);
    };
    img.src = url;
  });
  artSizes.set(url, p);
  return p;
}
async function openArtDialog() {
  const t = selected(); if (!t || !canMove(t)) return;
  $('artDialog').hidden = false; $('artSearch').value = ''; $('artGrid').innerHTML = '';
  const list = await loadArtList();
  $('artNote').textContent = list === null ? "The art list comes from Battlemap.py's server; start the battlemap with it to use your token art."
    : !list.length ? 'No pictures found. Put PNG, JPG or WebP files in the Tokens folder next to Battlemap.html.' : '';
  renderArtGrid();
  $('artSearch').focus();
}
function renderArtGrid() {
  const t = selected(), q = $('artSearch').value.trim().toLowerCase(), grid = $('artGrid');
  grid.innerHTML = '';
  for (const a of artList || []) {
    if (q && !q.split(/\s+/).every(w => a.name.toLowerCase().includes(w))) continue;
    const b = document.createElement('button'); b.className = 'btn' + (t && t.art === a.url ? ' active' : '');
    const im = document.createElement('img'); im.loading = 'lazy'; im.src = a.url; im.alt = '';
    b.append(im, a.name); b.onclick = () => pickArt(a); grid.appendChild(b);
  }
}
async function pickArt(a) {
  const size = await detectArtSize(a.url);
  const generic = /^(blank|generic) size/i.test(a.name);
  editSelected(x => {
    x.art = a.url; x.rot = 0;
    if (size) x.size = size;
    if (!generic && /^(Player|Ally|Hostile|Neutral) \d+$/.test(x.name)) x.name = a.name;   // swap default names for the frame's
  });
  $('artDialog').hidden = true;
}
$('artSearch').oninput = renderArtGrid;
$('artClose').onclick = () => { $('artDialog').hidden = true; };
