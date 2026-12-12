// The page's shared state, the $ and esc helpers, and the server link (net, api). Part of Battlemap.html (see the list of files there)
"use strict";

let S = null;            // the map being played on (same format as the Map Maker's)
let bgImg = null;        // decoded background image
let B = { tokens: [], nextId: 1, log: [] };   // everything placed on top of the map
const view = { scale: 1, ox: 0, oy: 0 };
const ui = { tool:'move', X:3, newSize:1, sel:null, hover:null, space:false, panning:false, last:null,
             drag:null, ruler:null, area:null, showNames:true, showMarks:true, exactAim:false, marks:new Map(), launched:false, hardBlocks:true, gm:false, newHidden:false, trails:[] };
let undoStack = [], redoStack = [];
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));

// Shared battles: when the page comes from Battlemap.py's server, the battle lives there and every screen plays
// on the same one. Opened straight from disk, the page works on its own like before (as the table screen).
const net = {
  online: location.protocol === 'http:' || location.protocol === 'https:',
  role: 'table', name: null, players: [], boot: null, version: 0, mapVersion: null, battle: null,
  synced: null,     // the tokens as the server last sent them (id -> JSON), to work out what this screen changed
  outLog: [], pending: 0, latest: null, applying: false, proc: null, es: null, asked: false,
  brief: null,      // the briefing: phase, mission, layers (and for the GM: who's revealed, who's ready)
  screen: Math.random().toString(36).slice(2, 10),   // this screen, so its own shared marks aren't drawn twice
  me: JSON.parse(localStorage.getItem('lhm_player') || 'null'),   // { id, name } once this device joined as a player
  gm: sessionStorage.getItem('lhm_gm'),                            // the GM session from the pattern unlock
};
async function api(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (net.me) headers['X-Player'] = net.me.id;
  if (net.gm) headers['X-GM'] = net.gm;
  const r = await fetch('api/' + path, body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, ...d };
}
