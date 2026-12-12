// Starting the page. Loaded last, once every other file is in. Part of Battlemap.html (see the list of files there)
"use strict";

/* =========================================================================
   BOOT  (always starts in the player view, on the running battle if there is one)
   ========================================================================= */
setX(ui.X); setMode(false);
const fromEditor = new URLSearchParams(location.search).get('from') === 'editor';
history.replaceState(null, '', location.pathname);   // so a reload doesn't repeat the hand-over
store.init().then(async () => {
  if (net.online) {
    document.body.classList.add('net'); updateWho();
    const st = await api('state').catch(() => null);
    if (!st || !st.you) { setSaveStatus("Can't reach the server – is Battlemap.py running?", 'bad'); showMenu(); return; }
    connect();
    await handleState(st);
    if (fromEditor) await returnFromEditor();
    return;
  }
  if (fromEditor) { await returnFromEditor(); return; }
  const b = await store.get('battle').catch(() => null);
  let saved = null;
  try { saved = b && b.map ? upgradeBattle(b) : null; } catch (err) { toast(err.message); }
  if (saved) setBattle(saved.map, saved.tokens, saved.nextId, saved.log); else showMenu();
});
