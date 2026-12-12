"""Tiny web server shared by Map_maker.py and Battlemap.py.

Both pages are served from the same address, so the browser lets them share
saved data. That is what makes the battlemap's "Edit map" / "Back to battle"
round trip work. Keep the window open while you play; close it (or press
Ctrl+C) to stop the server.

The server also holds the battle itself, so several screens can play on it at
once: everyone on the same Wi-Fi opens the link it prints. Every change goes
through the server, which checks who is allowed to make it and sends the result
to every screen. Players only ever receive what they are allowed to see, so
hidden tokens never reach their devices. The battle is kept in
battle_state.json, so restarting the server doesn't lose it. Pictures (token
images and map backgrounds) are kept as files in the Images folder, and the
battle only holds their address, so a move doesn't resend or resave them.

Who a screen is:
  GM      unlocked with the GM pattern; can do everything
  player  joined with a name; moves the tokens they have claimed, deploys allies
  table   the computer running this server, without a name: acts for all players
  guest   another device that hasn't joined yet; can only watch

The GM unlock is a pattern drawn on a 3x3 grid of dots, numbered like a phone
keypad (1 2 3 / 4 5 6 / 7 8 9). It lives in gm_passcode.txt next to this file
as the dots in the order you draw them, e.g. 14789. The file is created with
a random pattern the first time, and you can change it to any pattern you like.
"""
import base64
import functools
import hashlib
import hmac
import http.server
import json
import math
import pathlib
import re
import secrets
import socket
import threading
import time
import urllib.parse
import webbrowser
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent
HOST, PORT = "0.0.0.0", 8765          # 0.0.0.0: other devices on the local network can connect
PASSCODE_FILE = ROOT / "gm_passcode.txt"
STATE_FILE = ROOT / "battle_state.json"
# only the pages and their assets are served, never the GM pattern, the battle state, scripts or .git
SERVED = {".html", ".js", ".css", ".png", ".jpg", ".jpeg", ".svg", ".webp", ".ico"}
# token art lives in a local folder that git ignores; the battlemap lists it through /api/tokens
TOKEN_DIRS = ("Tokens", "tokens")
ART_TYPES = {".png", ".jpg", ".jpeg", ".webp"}
# Lancer NPC data (.lcp files, as COMP/CON uses them) also stays local and git-ignored; only the GM's screen gets it
NPC_DIRS = ("NPCs", "npcs")
MAX_BODY = 60 * 1024 * 1024           # maps carry their background image, so allow big uploads
# Uploaded pictures (token images, map backgrounds) are kept here as files named after their content, and the
# battle only holds "Images/<name>". Git ignores the folder.
IMAGE_DIR = ROOT / "Images"
IMAGE_TYPES = {"png": (b"\x89PNG\r\n\x1a\n",), "jpg": (b"\xff\xd8\xff",), "webp": (b"RIFF",)}
DATA_URL_RE = re.compile(r"^data:image/(png|jpeg|jpg|webp);base64,")
IMAGE_RE = re.compile(r"^Images/[0-9a-f]{32}\.(png|jpg|webp)$")


def token_art():
    for name in TOKEN_DIRS:
        folder = ROOT / name
        if folder.is_dir():
            files = sorted(p.name for p in folder.iterdir()
                           if p.is_file() and not p.name.startswith(".") and p.suffix.lower() in ART_TYPES)
            return name, files
    return None, []


def image_kind(data):
    """png, jpg or webp from the file's first bytes, or None"""
    for kind, starts in IMAGE_TYPES.items():
        if any(data.startswith(s) for s in starts) and (kind != "webp" or data[8:12] == b"WEBP"):
            return kind
    return None


def store_image(url):
    """A picture from a browser, as the address of its file in Images/. A data URL is saved to a file (the same
    picture always gets the same name, so it's only stored once); an address of a file that's there is kept.
    Anything else that is a picture stays as it was, and the rest is dropped (None)."""
    if not isinstance(url, str):
        return None
    if IMAGE_RE.match(url):
        return url if (ROOT / url).is_file() else None
    m = DATA_URL_RE.match(url)
    if m:
        try:
            data = base64.b64decode(url[m.end():], validate=True)
        except ValueError:
            return None
        kind = image_kind(data)
        if not kind:
            return None
        name = f"{hashlib.sha256(data).hexdigest()[:32]}.{kind}"
        path = IMAGE_DIR / name
        if not path.is_file():
            IMAGE_DIR.mkdir(exist_ok=True)
            tmp = path.with_suffix(".tmp")
            tmp.write_bytes(data)
            tmp.replace(path)
        return "Images/" + name
    return url if url.startswith("data:image/") else None


def store_map_images(m):
    """The map with its background picture kept as a file"""
    if isinstance(m, dict) and m.get("bg") is not None:
        m["bg"] = store_image(m["bg"])
    return m

# =============================================================================
#   NPC CLASSES FROM .lcp FILES
# =============================================================================
# An .lcp is a zip of JSON files. Older ones keep every class in npc_classes.json, newer ones have a file
# per class (npcc_ace.json, with its features after it), so any JSON object with an npcc_ id and stats counts.
# A stat is either one number for every tier or a list with one per tier; Size is a list of choices.
NPC_STATS = ("hp", "armor", "evade", "edef", "heatcap", "speed", "sensor", "save",
             "hull", "agility", "systems", "engineering", "activations")
npc_cache = {}                         # file path -> (modified time, size, parsed result)


def npc_folder():
    return next((ROOT / n for n in NPC_DIRS if (ROOT / n).is_dir()), None)


def version_key(v):
    return tuple(int(x) for x in re.findall(r"\d+", str(v or "")))


def tier_value(v, tier):
    """One tier's value of a stat: the number itself, or the tier's entry in a list"""
    if isinstance(v, list):
        v = v[min(tier, len(v) - 1)] if v else None
    return v


def npc_class(raw, source):
    stats = raw.get("stats")
    name = raw.get("name")
    if not (isinstance(stats, dict) and isinstance(name, str) and name.strip()):
        return None
    name = name.strip()[:40]
    if name.isupper():
        name = name.title()           # older files shout: ACE
    tiers = []
    for tier in range(3):
        row = {}
        for k in NPC_STATS:
            v = tier_value(stats.get(k), tier)
            if is_num(v):
                row[k] = max(-99, min(999, int(round(v))))
        size = tier_value(stats.get("size"), tier)
        sizes = [x for x in (size if isinstance(size, list) else [size]) if is_num(x) and x in SIZES]
        row["size"] = sorted({0.5 if x == 0.5 else int(x) for x in sizes}) or [1]
        tiers.append(row)
    info = raw.get("info") if isinstance(raw.get("info"), dict) else {}
    about = info.get("terse") or re.split(r"(?<=\.)\s", text(info.get("tactics"), 1000))[0]   # older files: tactics' first sentence
    return {"id": str(raw.get("id"))[:60], "name": name, "role": text(raw.get("role"), 20).lower(),
            "about": text(about, 300), "source": source, "tiers": tiers}


def read_lcp(path):
    """The NPC classes in one .lcp file, and its name and version from the manifest"""
    with zipfile.ZipFile(path) as z:
        members = [i for i in z.infolist() if i.filename.lower().endswith(".json") and i.file_size < 20 * 1024 * 1024]
        manifest = {}
        for i in members:
            if i.filename.rsplit("/", 1)[-1].lower() == "lcp_manifest.json":
                try:
                    manifest = json.loads(z.read(i).decode("utf-8-sig"))
                except ValueError:
                    pass
        manifest = manifest if isinstance(manifest, dict) else {}
        source = text(manifest.get("name"), 60) or path.stem
        version = text(manifest.get("version"), 20)
        label = f"{source} {version}".strip()
        classes = []
        for i in members:
            base = i.filename.rsplit("/", 1)[-1].lower()
            if not (base == "npc_classes.json" or base.startswith("npcc_")):
                continue
            try:
                data = json.loads(z.read(i).decode("utf-8-sig"))
            except ValueError:
                continue
            for raw in data if isinstance(data, list) else [data]:
                if isinstance(raw, dict) and str(raw.get("id", "")).startswith("npcc_"):
                    c = npc_class(raw, label)
                    if c:
                        classes.append(c)
    return {"source": label, "version": version_key(manifest.get("version")), "classes": classes}


def npc_classes():
    """Every NPC class in the NPC folder. A class in several files (say an old and a new core book file)
    is listed once, from the newest version"""
    folder = npc_folder()
    if not folder:
        return {"folder": None, "files": [], "classes": []}
    files, best = [], {}
    for path in sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() == ".lcp"):
        st = path.stat()
        hit = npc_cache.get(path)
        if not hit or hit[0] != st.st_mtime or hit[1] != st.st_size:
            try:
                hit = (st.st_mtime, st.st_size, read_lcp(path))
            except (OSError, zipfile.BadZipFile, ValueError, RuntimeError) as e:
                hit = (st.st_mtime, st.st_size, {"error": "Couldn't read it as an .lcp file"})
                print(f"{path.name}: {e}")
            npc_cache[path] = hit
        got = hit[2]
        files.append({"name": path.name, "error": got.get("error"), "classes": len(got.get("classes", []))})
        for c in got.get("classes", []):
            key = c["id"] or c["name"].lower()
            if key not in best or got["version"] > best[key][0]:
                best[key] = (got["version"], c)
    classes = sorted((c for _, c in best.values()), key=lambda c: c["name"].lower())
    return {"folder": folder.name, "files": files, "classes": classes}


def gm_passcode():
    if not PASSCODE_FILE.exists():
        dots = list("123456789")
        secrets.SystemRandom().shuffle(dots)
        PASSCODE_FILE.write_text("".join(dots[:5]) + "\n")
    return PASSCODE_FILE.read_text().strip()


def valid_pattern(code):
    return len(code) >= 2 and len(set(code)) == len(code) and all(d in "123456789" for d in code)


def pattern_picture(code):
    """The pattern as a 3x3 grid, each dot showing when it's drawn: 14789 -> 1 . . / 2 . . / 3 4 5"""
    order = {int(d): str(n) for n, d in enumerate(code, 1)}
    return "\n".join("    " + " ".join(order.get(r * 3 + c + 1, ".") for c in range(3)) for r in range(3))


def lan_address():
    """This computer's address on the local network (no traffic is sent)"""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            return s.getsockname()[0]
    except OSError:
        return None


def links():
    """The addresses other screens open, for the GM's "Player links" box"""
    lan = lan_address()
    out = [{"label": "Players on the same Wi-Fi", "url": f"http://{lan}:{PORT}/Battlemap.html"}] if lan else []
    return out + [{"label": "This computer", "url": f"http://127.0.0.1:{PORT}/Battlemap.html"}]


# =============================================================================
#   THE SHARED BATTLE
# =============================================================================
SIDES = {"pc", "ally", "hostile", "neutral"}
PLAYER_SIDES = {"pc", "ally"}
SIZES = (0.5, 1, 2, 3, 4)
FIELDS = ("name", "side", "size", "q", "r", "rot", "floor", "img", "hidden", "art", "speed", "limit", "turn", "moved", "threat", "npc")
GM_FIELDS = {"npc"}                    # the NPC stat block: only the GM's screen gets it, and only the GM sets it
PLAYER_FIELDS = {"name", "size", "q", "r", "rot", "floor", "img", "art", "speed", "limit", "turn", "moved", "threat"}   # what a player may change on a token they run
ART_RE = re.compile(r"^[Tt]okens/[^/]+$")

TOKEN_DEFAULTS = {"floor": 0, "speed": None, "limit": False, "turn": False, "moved": 0, "threat": 1, "npc": None}

# The briefing before combat. Layers decide what the players' simplified map shows; a layer that's off is never sent to them.
# Enemy information starts hidden: the GM chooses what to show.
LAYERS = {"height": True, "cover": True, "deploy": True, "objectives": True, "extract": True, "hazards": True,
          "enemy": False, "enemies": False}
LAYER_ZONES = {"deploy": "deploy", "enemy": "enemy", "objective": "objectives", "extract": "extract"}   # zone type -> its layer
SITREPS = ("Basic Combat", "Control", "Escort", "Extraction", "Gauntlet", "Holdout", "Recon")   # the core book's, from lancer-data
MARK_KEEP = 40                         # shared marks are only relayed, never saved: just the last few, for screens catching up

changed = threading.Condition()        # guards everything below; notified on every change
state = {"battle": None, "players": {}, "version": 1, "mapVersion": 1}
online = {}                            # player id -> live feeds open, for the GM's ready roster
marks = []                             # recent shared marks: {"seq", ...}
mark_seq = 0
BOOT = secrets.token_hex(4)           # changes on every start, so screens know to reload everything
gm_sessions = set()
failed_unlocks = {}                    # ip -> (failures in a row, time of the last one)
unlock_lock = threading.Lock()


# battle_state.json carries the version of its format, the same number as the battle files (BATTLE_VERSION in
# hexmap_core.js). When the format changes, raise it and add a step that turns the old shape into the new one.
BATTLE_VERSION = 2


def upgrade_1_to_2(saved):
    """Version 2 added the briefing, and tokens gained floor, speed, turn, threat and so on"""
    b = saved.get("battle")
    if b:
        for t in b.get("tokens", []):
            for k, v in TOKEN_DEFAULTS.items():
                t.setdefault(k, v)
        b["briefing"] = clean_briefing(b.get("briefing"), "combat")   # a battle from before briefings is already under way
    return saved


UPGRADES = {1: upgrade_1_to_2}   # version n -> n + 1


def upgrade_state(saved):
    v = saved.get("version")
    v = v if isinstance(v, int) and v >= 1 else 1   # saved before there were versions
    if v > BATTLE_VERSION:
        raise ValueError(f"{STATE_FILE.name} was saved by a newer version of Hex Map Maker (version {v}, "
                         f"this one reads up to {BATTLE_VERSION})")
    while v < BATTLE_VERSION:
        saved = UPGRADES[v](saved)
        v += 1
    saved["version"] = v
    return saved


def load_state():
    try:
        saved = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    try:
        saved = upgrade_state(saved)
    except ValueError as e:   # keep a copy rather than saving over it
        backup = STATE_FILE.with_name(STATE_FILE.stem + ".newer-version.json")
        STATE_FILE.replace(backup)
        print(f"WARNING: {e}. Starting without the running battle; it was moved to {backup.name}.")
        return
    except (AttributeError, TypeError):
        return
    state["battle"] = saved.get("battle")
    if state["battle"]:
        state["battle"]["briefing"] = clean_briefing(state["battle"].get("briefing"), "combat")
        # pictures still inside the battle (saved before they were kept as files) move out to Images/.
        # Not a format change: a picture may be either, so this runs on every start and does nothing once done
        b = state["battle"]
        before = (b.get("map") or {}).get("bg"), [t.get("img") for t in b.get("tokens", [])]
        store_map_images(b.get("map"))
        for t in b.get("tokens", []):
            t["img"] = store_image(t.get("img"))
        if before != ((b.get("map") or {}).get("bg"), [t["img"] for t in b.get("tokens", [])]):
            save_soon()
    state["players"] = {str(k): str(v) for k, v in (saved.get("players") or {}).items()}


_save_timer = None


def save_soon():
    """Write battle_state.json a moment after the last change (maps can be large)"""
    global _save_timer
    if _save_timer:
        _save_timer.cancel()

    def write():
        with changed:
            data = json.dumps({"version": BATTLE_VERSION, "battle": state["battle"], "players": state["players"]})
        tmp = STATE_FILE.with_suffix(".tmp")
        tmp.write_text(data, encoding="utf-8")
        tmp.replace(STATE_FILE)

    _save_timer = threading.Timer(1.0, write)
    _save_timer.daemon = True
    _save_timer.start()


def bump(map_changed=False):
    """Call with `changed` held after changing the battle"""
    touch(map_changed)
    save_soon()


def touch(map_changed=False):
    """Call with `changed` held: every screen gets a fresh view, but nothing needs saving (who's online)"""
    state["version"] += 1
    if map_changed:
        state["mapVersion"] += 1
    changed.notify_all()


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def clean_token(raw, base=None):
    """A token from a browser, checked field by field; anything odd keeps the base value"""
    t = dict(base) if base else {"id": 0, "name": "Token", "side": "neutral", "size": 1, "q": 0, "r": 0,
                                 "rot": 0, "img": None, "hidden": False, "art": None, "owner": None, **TOKEN_DEFAULTS}
    if not isinstance(raw, dict):
        return t
    if isinstance(raw.get("name"), str):
        t["name"] = raw["name"][:40]
    if raw.get("side") in SIDES:
        t["side"] = raw["side"]
    if is_num(raw.get("size")) and raw["size"] in SIZES:
        t["size"] = 0.5 if raw["size"] == 0.5 else int(raw["size"])
    for k in ("q", "r"):
        if is_num(raw.get(k)):
            t[k] = int(round(raw[k]))
    if is_num(raw.get("rot")):
        t["rot"] = int(round(raw["rot"])) % 6
    if is_num(raw.get("floor")):
        t["floor"] = max(0, min(9, int(round(raw["floor"]))))
    if is_num(raw.get("speed")):
        t["speed"] = max(0, min(99, int(round(raw["speed"]))))
    elif "speed" in raw and raw["speed"] is None:
        t["speed"] = None
    for k in ("limit", "turn"):
        if isinstance(raw.get(k), bool):
            t[k] = raw[k]
    if is_num(raw.get("threat")):
        t["threat"] = max(1, min(99, int(round(raw["threat"]))))
    if is_num(raw.get("moved")):
        t["moved"] = max(0, min(999, int(round(raw["moved"]))))
    if "img" in raw:   # a picture that can't be used keeps the one it had
        t["img"] = None if raw["img"] is None else store_image(raw["img"]) or t["img"]
    if isinstance(raw.get("hidden"), bool):
        t["hidden"] = raw["hidden"]
    if "art" in raw and (raw["art"] is None or (isinstance(raw["art"], str) and ART_RE.match(raw["art"]))):
        t["art"] = raw["art"]
    if "npc" in raw:
        t["npc"] = clean_npc(raw["npc"])
    return t


def clean_npc(raw):
    """The NPC class and tier a token was made from, with that tier's stats"""
    if not isinstance(raw, dict) or not isinstance(raw.get("cls"), str) or not raw["cls"].strip():
        return None
    stats = raw.get("stats") if isinstance(raw.get("stats"), dict) else {}
    return {"cls": raw["cls"].strip()[:40], "role": text(raw.get("role"), 20),
            "tier": max(1, min(3, int(round(raw["tier"])))) if is_num(raw.get("tier")) else 1,
            "stats": {k: max(-99, min(999, int(round(stats[k])))) for k in NPC_STATS if is_num(stats.get(k))}}


def text(v, n):
    return v.strip()[:n] if isinstance(v, str) else ""


def clean_briefing(raw, phase="briefing", map_name=""):
    """The briefing as saved with the battle: phase, mission, layers, revealed enemies and who's ready"""
    raw = raw if isinstance(raw, dict) else {}
    m = raw.get("mission") if isinstance(raw.get("mission"), dict) else {}
    layers = raw.get("layers") if isinstance(raw.get("layers"), dict) else {}
    return {
        "phase": raw["phase"] if raw.get("phase") in ("briefing", "combat") else phase,
        "mission": {"name": text(m.get("name"), 60) or text(map_name, 60), "sitrep": m.get("sitrep") if m.get("sitrep") in SITREPS else "",
                    "objectives": text(m.get("objectives"), 800), "note": text(m.get("note"), 1500)},
        "layers": {k: layers[k] if isinstance(layers.get(k), bool) else v for k, v in LAYERS.items()},
        "reveal": [i for i in raw.get("reveal") or [] if isinstance(i, int) and not isinstance(i, bool)][:200],
        "ready": [p for p in raw.get("ready") or [] if isinstance(p, str)][:100],
    }


def in_briefing():
    b = state["battle"]
    return bool(b) and b["briefing"]["phase"] == "briefing"


def briefing_map(m, layers):
    """The simplified map the players get during the briefing: only the layers the GM has turned on"""
    keep = {k: m.get(k) for k in ("version", "name", "cols", "rows", "showGrid", "gridOpacity")}
    zones = m.get("zones") if isinstance(m.get("zones"), dict) else {}
    return dict(keep, bg=None, bgOpacity=1, objects=[], lines=[], nextId=1,
                cells=(m.get("cells") or {}) if layers["cover"] else {},
                effects=(m.get("effects") or {}) if layers["hazards"] else {},
                floors=(m.get("floors") or {}) if layers["height"] else {},
                edges=(m.get("edges") or {}) if layers["height"] else {},
                zones={k: v for k, v in zones.items() if LAYER_ZONES.get(v) and layers[LAYER_ZONES[v]]})


def sees_token(role, t, br):
    """Hidden tokens only go to the GM; during the briefing players see their side and the enemies the GM reveals"""
    if role == "gm":
        return True
    if t["hidden"]:
        return False
    if br["phase"] != "briefing" or t["side"] in PLAYER_SIDES:
        return True
    return br["layers"]["enemies"] and t["id"] in br["reveal"]


def briefing_action(role, pid, body):
    """Changes to the briefing. Only the GM runs it; players (and the table) just say they're ready"""
    b = state["battle"]
    if not b:
        return "No battle is running"
    br, action = b["briefing"], body.get("action")
    if action == "ready":
        if br["phase"] != "briefing":
            return None
        if role == "player" and pid not in br["ready"]:
            br["ready"].append(pid)
            bump()
        return None
    if role != "gm":
        return "Only the GM can do that"
    if action == "phase" and body.get("phase") in ("briefing", "combat"):
        if br["phase"] != body["phase"]:
            br["phase"] = body["phase"]
            br["ready"] = []
            b["log"] = (b["log"] + [{"at": int(time.time() * 1000), "gm": False,
                                     "text": "Operation commenced" if br["phase"] == "combat" else "Back to the briefing"}])[-40:]
            bump(map_changed=True)   # the players' map changes between the briefing's and the full one
        return None
    if action == "mission":
        br["mission"] = clean_briefing({"mission": dict(br["mission"], **(body.get("mission") or {}))})["mission"]
        bump()
        return None
    if action == "layers" and isinstance(body.get("layers"), dict):
        br["layers"] = clean_briefing({"layers": dict(br["layers"], **body["layers"])})["layers"]
        bump(map_changed=True)
        return None
    if action == "reveal":
        ok = {t["id"] for t in b["tokens"] if not t["hidden"] and t["side"] not in PLAYER_SIDES}
        br["reveal"] = [i for i in clean_briefing({"reveal": body.get("reveal")})["reveal"] if i in ok]
        bump()
        return None
    return "Unknown briefing action"


def clean_mark(role, pid, body):
    """A shared mark from the measure tools: just what to draw, checked and kept small"""
    num = lambda v, lo, hi: is_num(v) and lo <= v <= hi
    cells = [[int(c[0]), int(c[1])] for c in (body.get("cells") or [])[:400]
             if isinstance(c, list) and len(c) == 2 and num(c[0], -300, 300) and num(c[1], -300, 300)]
    line = body.get("line")
    line = [[float(p[0]), float(p[1])] for p in line] if isinstance(line, list) and len(line) == 2 and all(
        isinstance(p, list) and len(p) == 2 and num(p[0], -1e5, 1e5) and num(p[1], -1e5, 1e5) for p in line) else None
    who = "GM" if role == "gm" else state["players"].get(pid) if pid else "Table"
    return {"screen": text(body.get("screen"), 16), "id": int(body["id"]) % 1000 if num(body.get("id"), 0, 1e9) else 0,
            "kind": body.get("kind") if body.get("kind") in ("ruler", "line", "cone", "blast", "burst") else "ruler",
            "cells": cells, "line": line, "text": text(body.get("text"), 40), "from": who or "Player"}


def clean_log(entries, allow_gm):
    out = []
    for e in entries if isinstance(entries, list) else []:
        if isinstance(e, dict) and isinstance(e.get("text"), str):
            out.append({"at": int(time.time() * 1000), "text": e["text"][:120], "gm": bool(e.get("gm")) and allow_gm})
    return out[:20]


def can_edit(role, pid, t):
    if role == "gm":
        return True
    if t["hidden"] or role == "guest":
        return False
    if role == "table":
        return t["side"] in PLAYER_SIDES
    return t.get("owner") == pid


def can_remove(role, pid, t):
    if role == "gm":
        return True
    return not t["hidden"] and t["side"] == "ally" and (role == "table" or (role == "player" and t.get("owner") == pid))


def view_for(role, pid):
    """What one screen gets to see: hidden tokens and GM notes only go to the GM"""
    b = state["battle"]
    out = {"boot": BOOT, "version": state["version"], "mapVersion": state["mapVersion"], "battle": bool(b),
           "you": {"role": role, "name": state["players"].get(pid) if pid else None}}
    if role == "gm":
        out["players"] = [{"id": k, "name": v} for k, v in sorted(state["players"].items(), key=lambda kv: kv[1].lower())]
        out["links"] = links()
    if b:
        gm, br = role == "gm", b["briefing"]
        out["mapName"] = (b.get("map") or {}).get("name")
        out["nextId"] = b["nextId"]
        out["briefing"] = {"phase": br["phase"], "mission": br["mission"], "layers": br["layers"], "sitreps": SITREPS,
                           "ready": bool(pid) and pid in br["ready"]}
        if gm:   # who has launched, who is still booting
            out["briefing"]["reveal"] = br["reveal"]
            out["briefing"]["roster"] = [{"name": state["players"][p], "ready": p in br["ready"], "online": online.get(p, 0) > 0}
                                         for p in sorted(state["players"], key=lambda p: state["players"][p].lower())
                                         if online.get(p, 0) > 0 or p in br["ready"]]
        out["tokens"] = [dict({k: t[k] for k in ("id",) + FIELDS if gm or k not in GM_FIELDS},
                              owner=state["players"].get(t["owner"]) if t.get("owner") else None,
                              mine=bool(pid) and t.get("owner") == pid, **({"ownerId": t.get("owner")} if gm else {}))
                         for t in b["tokens"] if sees_token(role, t, br)]
        out["log"] = [e for e in b["log"] if gm or not e.get("gm")]
    return out


def apply_changes(role, pid, body):
    """Token changes from one screen. Each one is checked on its own; the ones that aren't allowed are skipped"""
    b = state["battle"]
    if not b:
        return {"rejected": 1, "idMap": {}}
    tokens = {t["id"]: t for t in b["tokens"]}
    rejected, done, id_map = 0, False, {}
    def own_fields(raw):   # only the GM sets GM-only fields; other screens never even have them
        return raw if role == "gm" or not isinstance(raw, dict) else {k: v for k, v in raw.items() if k not in GM_FIELDS}
    for raw in body.get("update") or []:
        raw = own_fields(raw)
        tid = raw.get("id") if isinstance(raw, dict) else None
        t = tokens.get(tid) if isinstance(tid, int) else None
        if not t or (t["hidden"] and role != "gm"):
            rejected += 1
            continue
        new = clean_token(raw, t)
        diff = {k for k in FIELDS if new[k] != t[k]}
        if not diff:
            continue
        if not can_edit(role, pid, t) or (role != "gm" and not diff <= PLAYER_FIELDS):
            rejected += 1
            continue
        if new["side"] not in PLAYER_SIDES:
            new["owner"] = None          # the GM turned it into a hostile or neutral
        t.update(new)
        done = True
    for tid in body.get("remove") or []:
        t = tokens.get(tid) if isinstance(tid, int) else None
        if not t or not can_remove(role, pid, t):
            rejected += 1
            continue
        b["tokens"].remove(t)
        tokens.pop(tid)
        done = True
    for raw in body.get("add") or []:
        raw = own_fields(raw)
        new = clean_token(raw)
        if role == "guest" or (role != "gm" and new["side"] != "ally"):
            rejected += 1
            continue
        if role != "gm":
            new["hidden"] = False
        new["owner"] = pid if role == "player" else None    # players run what they deploy
        new["id"] = b["nextId"]
        b["nextId"] += 1
        if isinstance(raw, dict) and is_num(raw.get("id")):
            id_map[str(raw["id"])] = new["id"]
        b["tokens"].append(new)
        done = True
    log = clean_log(body.get("log"), role == "gm") if role != "guest" else []
    if log:
        b["log"] = (b["log"] + log)[-40:]
        done = True
    if done:
        bump()
    return {"rejected": rejected, "idMap": id_map}


def claim(role, pid, body):
    b = state["battle"]
    t = next((x for x in (b or {}).get("tokens", []) if x["id"] == body.get("id")), None)
    if not t or (t["hidden"] and role != "gm"):
        return "That token isn't on the map"
    action = body.get("action")
    if action == "claim":
        if role != "player":
            return "Join as a player to claim tokens"
        if t["side"] not in PLAYER_SIDES:
            return "Only player and ally tokens can be claimed"
        if t.get("owner") and t["owner"] != pid:
            return f"{t['name']} is already played by {state['players'].get(t['owner'], 'someone')}"
        t["owner"] = pid
        who = state["players"].get(pid)
    elif action == "release":
        if role != "gm" and t.get("owner") != pid:
            return "Only the token's player or the GM can release it"
        t["owner"], who, t["turn"] = None, None, False
    elif action == "assign" and role == "gm":
        who = body.get("player")
        if who is not None and who not in state["players"]:
            return "No player by that name"
        if who is not None and t["side"] not in PLAYER_SIDES:
            return "Only player and ally tokens can be given to a player"
        t["owner"], who, t["turn"] = who, state["players"].get(who) if who else None, False
    else:
        return "Not allowed"
    entry = f"{t['name']} is now played by {who}" if who else f"{t['name']} is free to claim"
    b["log"] = (b["log"] + [{"at": int(time.time() * 1000), "text": entry, "gm": t["hidden"]}])[-40:]
    bump()
    return None


def new_battle(body):
    """A fresh battle from the GM (a new map, or a battle file); nobody has claimed anything yet"""
    tokens, ids = [], set()
    for raw in body.get("tokens") or []:
        t = clean_token(raw)
        tid = int(raw["id"]) if isinstance(raw, dict) and is_num(raw.get("id")) else 0
        t["id"] = tid if tid >= 1 and tid not in ids else max(ids | {0}) + 1
        ids.add(t["id"])
        tokens.append(t)
    next_id = int(body["nextId"]) if is_num(body.get("nextId")) else 1
    state["battle"] = {"map": store_map_images(body["map"]), "tokens": tokens, "nextId": max([next_id, 1] + [i + 1 for i in ids]),
                       "log": clean_log(body.get("log"), True),
                       "briefing": clean_briefing(body.get("briefing"), "briefing", (body["map"] or {}).get("name"))}
    bump(map_changed=True)


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # always serve the latest version of the pages
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def identity(self, query=None):
        """(role, player id). Headers for normal requests; the live feed passes them in the address"""
        q = query or {}
        gm = self.headers.get("X-GM") or (q.get("gm") or [""])[0]
        pid = self.headers.get("X-Player") or (q.get("player") or [""])[0]
        pid = pid if pid in state["players"] else None
        if gm and gm in gm_sessions:
            return "gm", pid
        if pid:
            return "player", pid
        return ("table" if self.client_address[0] in ("127.0.0.1", "::1") else "guest"), None

    def read_body(self):
        n = int(self.headers.get("Content-Length", 0) or 0)
        if n > MAX_BODY:
            raise ValueError("too big")
        body = json.loads(self.rfile.read(n) or b"{}")
        if not isinstance(body, dict):
            raise ValueError("not an object")
        return body

    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        if url.path == "/api/tokens":
            folder, files = token_art()
            self.send_json(200, {"folder": folder, "files": files})
        elif url.path == "/api/npcs":
            # purchased stat blocks: only for the GM
            if self.identity()[0] != "gm":
                self.send_json(403, {"ok": False, "error": "Only the GM can do that"})
            else:
                self.send_json(200, dict(npc_classes(), ok=True))
        elif url.path == "/api/state":
            with changed:
                self.send_json(200, view_for(*self.identity()))
        elif url.path == "/api/map":
            with changed:
                b, (role, _) = state["battle"], self.identity()
                m = b and b["map"]
                if m and in_briefing() and role != "gm":
                    m = briefing_map(m, b["briefing"]["layers"])
                self.send_json(200, {"mapVersion": state["mapVersion"], "map": m, "briefing": in_briefing() and role != "gm"})
        elif url.path == "/api/events":
            self.event_stream(urllib.parse.parse_qs(url.query))
        else:
            super().do_GET()

    def event_stream(self, query):
        """Server-sent events: the screen's view of the battle, every time it changes, and the briefing's shared marks"""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        last = None
        with changed:
            _, pid = self.identity(query)
            last_mark = mark_seq
            if pid:   # the GM's roster shows who is connected
                online[pid] = online.get(pid, 0) + 1
                touch()
        try:
            while True:
                with changed:
                    if state["version"] == last and mark_seq == last_mark:
                        changed.wait(timeout=15)
                    out = ""
                    if state["version"] != last:
                        last = state["version"]
                        out += f"data: {json.dumps(view_for(*self.identity(query)))}\n\n"
                    for mk in marks:
                        if mk["seq"] > last_mark:
                            out += f"event: mark\ndata: {json.dumps(mk)}\n\n"
                    last_mark = mark_seq
                try:
                    self.wfile.write((out or ": ping\n\n").encode())
                    self.wfile.flush()
                except OSError:
                    return
        finally:
            if pid:
                with changed:
                    online[pid] = online.get(pid, 1) - 1
                    touch()

    def send_head(self):
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        parts = [p for p in path.split("/") if p]
        if path == "/":
            self.send_response(302)
            self.send_header("Location", "/Battlemap.html")
            self.end_headers()
            return None
        if any(p.startswith(".") for p in parts) or pathlib.PurePosixPath(path).suffix.lower() not in SERVED:
            self.send_error(404)
            return None
        return super().send_head()

    def do_POST(self):
        path = urllib.parse.urlsplit(self.path).path
        try:
            body = self.read_body()
        except ValueError:
            self.send_json(400, {"ok": False, "error": "Bad request"})
            return
        if path == "/api/gm-unlock":
            self.unlock(body)
            return
        if path == "/api/mark":   # relayed to every screen straight away, never saved, so it answers without the state
            global mark_seq
            with changed:
                role, pid = self.identity()
                if not in_briefing() or role == "guest":
                    self.send_json(403, {"ok": False})
                    return
                mark_seq += 1
                marks.append(dict(clean_mark(role, pid, body), seq=mark_seq))
                del marks[:-MARK_KEEP]
                changed.notify_all()
            self.send_json(200, {"ok": True})
            return
        if path == "/api/join":
            name = str(body.get("name") or "").strip()[:24]
            if not name:
                self.send_json(400, {"ok": False, "error": "Type a name"})
                return
            with changed:
                pid = body.get("id") if body.get("id") in state["players"] else secrets.token_urlsafe(12)
                state["players"][pid] = name
                bump()
            self.send_json(200, {"ok": True, "id": pid, "name": name})
            return
        with changed:
            role, pid = self.identity()
            if path == "/api/gm-lock":
                gm_sessions.discard(self.headers.get("X-GM"))
                bump()          # so that screen's live feed drops the hidden tokens straight away
                result = {"ok": True}
            elif path == "/api/changes":
                result = dict(apply_changes(role, pid, body), ok=True)
            elif path == "/api/claim":
                err = claim(role, pid, body)
                result = {"ok": not err, "error": err}
            elif path == "/api/briefing":
                err = briefing_action(role, pid, body)
                result = {"ok": not err, "error": err}
            elif path in ("/api/battle", "/api/map") and role != "gm":
                result = {"ok": False, "error": "Only the GM can do that"}
            elif path == "/api/battle":
                if not isinstance(body.get("map"), dict):
                    result = {"ok": False, "error": "No map"}
                else:
                    new_battle(body)
                    result = {"ok": True}
            elif path == "/api/map":
                if not isinstance(body.get("map"), dict):
                    result = {"ok": False, "error": "No map"}
                elif state["battle"]:
                    state["battle"]["map"] = store_map_images(body["map"])
                    bump(map_changed=True)
                    result = {"ok": True}
                else:
                    new_battle({"map": body["map"]})
                    result = {"ok": True}
            else:
                self.send_error(404)
                return
            result["state"] = view_for(*self.identity())
        self.send_json(200 if result.get("ok") else 403, result)

    def unlock(self, body):
        ip = self.client_address[0]
        with unlock_lock:   # one guess at a time, so guessing in parallel doesn't help
            fails, last = failed_unlocks.get(ip, (0, 0))
            wait = 30 - (time.time() - last)
            if fails >= 5 and wait > 0:
                self.send_json(429, {"ok": False, "wait": math.ceil(wait)})
                return
            ok = hmac.compare_digest(str(body.get("passcode", "")).encode(), gm_passcode().encode())
            if ok:
                failed_unlocks.pop(ip, None)
                token = secrets.token_urlsafe(24)
                with changed:
                    gm_sessions.add(token)
                self.send_json(200, {"ok": True, "token": token})
                return
            failed_unlocks[ip] = (fails + 1 if fails < 5 else 1, time.time())
            time.sleep(0.6)  # slow down guessing
        self.send_json(403, {"ok": False})

    def log_message(self, *args):
        pass


def launch(page):
    url = f"http://127.0.0.1:{PORT}/{page}"
    try:
        server = http.server.ThreadingHTTPServer((HOST, PORT), functools.partial(Handler, directory=str(ROOT)))
    except OSError:
        # already running (e.g. the other launcher started it): just open the page
        print(f"Hex Map Maker is already running in another window, so this only opens {page}.")
        webbrowser.open(url)
        time.sleep(3)  # long enough to read before a double-clicked window closes
        return
    load_state()
    print(f"Hex Map Maker is running at http://127.0.0.1:{PORT}/")
    lan = lan_address()
    if lan:
        print(f"Players on the same Wi-Fi open:  http://{lan}:{PORT}/Battlemap.html  (also under Player links in GM mode)")
    code = gm_passcode()
    if valid_pattern(code):
        print("GM pattern (numbers show the order to draw the dots):")
        print(pattern_picture(code))
        print(f"Change it in {PASSCODE_FILE.name}: the dots in order, numbered 1 2 3 / 4 5 6 / 7 8 9.")
    else:
        print(f"WARNING: {PASSCODE_FILE.name} doesn't hold a pattern, so GM mode can't be unlocked.")
        print("Put the pattern's dots in it in the order you draw them, numbered 1 2 3 / 4 5 6 / 7 8 9 (e.g. 14789).")
    print("Keep this window open while you use it. Press Ctrl+C to stop.")
    threading.Timer(0.5, webbrowser.open, [url]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
