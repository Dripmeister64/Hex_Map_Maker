# CLAUDE.md

Notes for Claude when working on Hex Map Maker, a hex battlemap builder and battlemap for the Lancer TTRPG.

## Project layout

- `Map_maker.html` / `Map_maker.py`: the map builder. The `.py` file only launches the page through the server
- `Battlemap.html` / `Battlemap.py`: the battlemap used to play on the maps, with player and GM views and multi-device play
- `battlemap/`: the battlemap's code and styles, split by area. `Battlemap.html` holds only the page's layout and loads them in order:
  - `setup.js` (shared state, `net`, `api`), `rules.js` (this screen's side of the rules: who can move what, and wrappers that pass its map, visible tokens and settings to `hexmap_rules.js`), `drawing.js` (the canvas), `battle.js` (undo, Recent, starting a battle, `commit()`), `sidebar.js`, `input.js` (mouse, touch, keys), `files.js` (files, menu, Map Maker round trip), `art.js` (token art), `npc.js` (hostiles from NPC classes), `briefing.js`, `network.js` (the shared battle), `gm.js` (player view, GM mode, pattern lock), `start.js` (runs last)
  - `battlemap.css`: all of the page's styles
  - They are plain scripts sharing one global scope, not ES modules, so the page still opens straight from disk. Load order matters for code that runs while a file loads: it can only use what earlier files define (functions are not hoisted across files). Inside functions and event handlers anything goes. To hook a button to a function from a later file, wrap it: `onclick = () => laterFn()`
- `hexmap_core.js`: shared hex logic (grid maths, drawing, climbs, floors) used by both pages. Its map rules take the map as their last argument, defaulting to the page's `S`
- `hexmap_rules.js`: the battlemap's Lancer rules (token spaces, range, Line/Cone/Burst, movement, cover). Every function takes the map and the visible tokens as arguments and never reads page globals, so it runs in tests
- `tests/`: `node --test` runs `rules.test.js` (loads the two .js files in a Node sandbox, see `load.js`); `python -m unittest discover tests` runs `test_server.py` (hidden tokens and GM notes never reach players, over a real connection too) and `test_images.py` (pictures kept as files). No packages, no build step. Add a test when a rule or the server's filtering changes
- `hexmap_server.py`: small local web server. It shares saved data between the pages, keeps the running battle in `battle_state.json`, checks the GM pattern (`gm_passcode.txt`) and filters hidden tokens out of what players receive
- `Tokens/`: local token art, git-ignored apart from `.gitkeep`
- `Images/`: pictures uploaded during play (token images, map backgrounds), saved by the server under a name taken from their content. The battle holds only `Images/<name>`. Git-ignored and created on demand
- `NPCs/`: local Lancer `.lcp` files for the GM's "Hostile from NPC class" picker, git-ignored apart from `.gitkeep`. They are purchased content: never commit them or data taken from them. The server reads them (`npc_classes`) and sends the stats to the GM only
- `README.md`: the user guide. Keep it up to date when features or controls change

## Conventions

- Plain HTML/JS pages with no build step, and a Python standard-library server with no dependencies
- Lancer rules the app applies are written down in the README's "Lancer rules used" table. Update it when rule handling changes
- New rule code goes in `hexmap_rules.js` with the map and tokens passed in, not read from `S`, `B` or `ui`
- GM-only information (hidden tokens and similar) must never be sent to a screen that isn't in GM mode. The server enforces this, not the browser
- Never commit purchased Lancer material (rulebooks, .lcp data, token art) or uploaded pictures. Morten isn't sure of the rights to share them
- Pictures don't travel in the battle state: the server turns data URLs into files in `Images/` (`store_image`). Saving to a file turns them back into data URLs (`inlineImage` in `hexmap_core.js`)
- README text: short, plain sentences, written for the players and GM rather than developers

## Pre-combat briefing stage

Built on 2026-12-05: the server side is in `hexmap_server.py` (`clean_briefing`, `briefing_map`, `sees_token`, `briefing_action`, `/api/mark`), the screens in `battlemap/briefing.js`, and the objective and enemy deployment zones in `hexmap_core.js`. How it works for the table is in the README. Two rules to keep:

- A briefing layer the GM has switched off is never sent to player screens, the same rule as hidden tokens
- Style is inspired by the COMP/CON website (dark panels, monospace text, clipped corners, subtle scanlines). Take the look and feel only; don't use Massif's logos or Lancer art

Still to do:

- Sound when Initiate launch is pressed: a whirring "reactor" spin-up and some hydraulics. Off by default
- Zoom and pan in the briefing view
