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

Idea from 2026-12-05. The "Decided" part was built on 2026-12-05: the server side is in `hexmap_server.py` (`clean_briefing`, `briefing_map`, `sees_token`, `briefing_action`, `/api/mark`), the screens in `battlemap/briefing.js`, and the new zones in `hexmap_core.js`. The "Later" notes are still to do.

Add a **briefing stage before combat**: a sci-fi styled briefing shown to the players before the battle starts, where the GM runs the briefing and the table discusses tactics on a simplified map.

### Decided

**Phase on the server**
- The battle state gets a `phase`: `briefing` or `combat`, kept by the server like the rest of the battle
- The GM switches phase (e.g. **Commence operation** to start combat). Every screen follows straight away
- Joining or reloading during combat skips the briefing (at most a ~1 second boot), so a crashed phone mid-fight isn't stuck in the animation

**Boot sequence (players, when they join during the briefing)**
- The screen fills with scrolling "console commands", some with progress bars running to 100%, e.g. `Initializing nano link`, `Injecting core rods...`, `Omninet handshake`, `NHP cascade check... nominal`
- Mix fixed lines with personal ones using the player's name and claimed mech (`Pilot link: MORTEN ↔ EVEREST... OK`). Pick lines at random from a pool so it differs each time
- After about 5 seconds an **Initiate launch** button appears. Each player presses it on their own screen
- A **Skip** key, and respect `prefers-reduced-motion`
- The GM sees a ready roster (`MORTEN ▸ READY`, `ANNA ▸ BOOTING`) to know when everyone is in

**Briefing view (after Initiate launch)**
- A simplified, fixed view of the map: no zoom or pan for now (fit the map to the screen)
- Height shown by floor: each floor a step lighter or darker, with thin lines where the climbs are. Floors are discrete, so steps rather than a smooth gradient
- Layers the GM toggles on or off: terrain height, cover (as simple blocks), player deployment, enemy deployment, objectives, extraction, difficult and dangerous terrain, and enemy tokens the GM chooses to reveal
- The toggles decide what the server sends. A layer that's off is never sent to player screens, the same rule as hidden tokens
- A mission panel beside the map: mission name, objectives, and a short sitrep note. A dropdown with the Lancer core book SITREPs (Control, Escort, Extraction and so on) would fit
- Zones are saved with the map; the mission text and layer toggles with the battle, so one map can serve different missions

**GM controls**
- The GM runs the briefing from their own screen in GM mode, with the layer toggles there (not set up in advance in the Map Maker)

**Shared pointing for discussing tactics**
- During the briefing, everyone can use the measure tools (ruler, Line, Cone, Blast, Burst) to point things out, and every screen sees the lines and marked areas
- Shared marks fade away like the move trails, but slower (about 15 seconds instead of 5)
- Today measurements are local to each screen, and move trails are worked out on each screen from state changes. Shared marks need something new: the server relays them over the existing event stream, without saving them in the battle

**New zone types in the Map Maker**
- Objective zones, with labels (`OBJ-A`, `OBJ-B`, ...)
- Enemy deployment zones, in red
- Zone types live in the zone table at the top of `hexmap_core.js` (next to `deploy` and `extract`), with their symbols further down

**Style**
- Inspired by the COMP/CON website: dark panels, monospace text, clipped corners, subtle scanlines. COMP/CON is open source, so read its actual theme colours when building
- Take the look and feel only; don't use Massif's logos or Lancer art

### Later (notes, not for the first version)

- Sound when Initiate launch is pressed: a whirring "reactor" spin-up and some hydraulics. Off by default
- Zoom and pan in the briefing view
