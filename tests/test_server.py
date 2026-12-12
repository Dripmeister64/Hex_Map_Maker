"""The server's promise that GM-only information never reaches a screen that isn't in GM mode.

Run with:  python -m unittest discover tests
Standard library only. The tests use a throwaway folder for the battle state and the GM pattern,
so they never touch your own battle_state.json or gm_passcode.txt.
"""
import functools
import http.client
import http.server
import json
import pathlib
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import hexmap_server as hs  # noqa: E402

SECRET = "SECRET-AMBUSH"          # the hidden token's name: it must never show up in a player's data
GM_NOTE = "GM-ONLY-NOTE"          # a GM-only log entry
PATTERN = "14789"


def sample_battle(phase="combat"):
    """A pilot, an ally, a hostile the players can see, and one the GM keeps hidden"""
    with hs.changed:   # the server changes the battle with this held, as here
        _sample_battle(phase)


def _sample_battle(phase):
    m = {"version": 1, "name": "Test map", "cols": 10, "rows": 10, "cells": {"3,3": "hard"}, "effects": {"4,4": "difficult"},
         "zones": {"0,0": "deploy", "9,9": "enemy", "5,5": "objective"}, "edges": {}, "floors": {"2,2": [1]}, "objects": [], "lines": []}
    hs.new_battle({"map": m, "tokens": [
        {"id": 1, "name": "Everest", "side": "pc"},
        {"id": 2, "name": "Drone", "side": "ally"},
        {"id": 3, "name": "Visible Assault", "side": "hostile"},
        {"id": 4, "name": SECRET, "side": "hostile", "hidden": True},
    ], "log": [{"text": GM_NOTE, "gm": True}, {"text": "Round 1", "gm": False}]})
    hs.state["battle"]["briefing"]["phase"] = phase


class ServerCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        folder = pathlib.Path(self.tmp.name)
        self._saved = (hs.STATE_FILE, hs.PASSCODE_FILE)
        hs.STATE_FILE, hs.PASSCODE_FILE = folder / "battle_state.json", folder / "gm_passcode.txt"
        hs.PASSCODE_FILE.write_text(PATTERN + "\n")
        hs.state.update({"battle": None, "players": {"p1": "Morten"}, "version": 1, "mapVersion": 1})
        hs.gm_sessions.clear()
        hs.failed_unlocks.clear()
        hs.online.clear()
        del hs.marks[:]

    def tearDown(self):
        if hs._save_timer:
            hs._save_timer.cancel()
        hs.STATE_FILE, hs.PASSCODE_FILE = self._saved
        self.tmp.cleanup()

    def assertNoSecrets(self, data):
        raw = json.dumps(data) if not isinstance(data, (bytes, str)) else data
        raw = raw.decode() if isinstance(raw, bytes) else raw
        self.assertNotIn(SECRET, raw)
        self.assertNotIn(GM_NOTE, raw)


class LockedCase(ServerCase):
    """Calls the server's functions directly, holding its lock the way its request handlers do"""

    def setUp(self):
        super().setUp()
        hs.changed.acquire()

    def tearDown(self):
        hs.changed.release()
        super().tearDown()


class ViewTests(LockedCase):
    """What view_for builds for each kind of screen"""

    def test_hidden_tokens_and_gm_notes_reach_no_one_but_the_gm(self):
        sample_battle()
        for role, pid in (("player", "p1"), ("table", None), ("guest", None)):
            with self.subTest(role=role):
                view = hs.view_for(role, pid)
                self.assertNoSecrets(view)
                self.assertEqual({t["id"] for t in view["tokens"]}, {1, 2, 3})
                self.assertNotIn("ownerId", json.dumps(view))
        gm = hs.view_for("gm", None)
        self.assertEqual({t["id"] for t in gm["tokens"]}, {1, 2, 3, 4})
        self.assertIn(GM_NOTE, json.dumps(gm))

    def test_during_the_briefing_players_only_see_enemies_the_gm_reveals(self):
        sample_battle("briefing")
        ids = lambda: {t["id"] for t in hs.view_for("player", "p1")["tokens"]}
        self.assertEqual(ids(), {1, 2})
        self.assertIsNone(hs.briefing_action("gm", None, {"action": "reveal", "reveal": [3, 4]}))
        self.assertEqual(hs.state["battle"]["briefing"]["reveal"], [3], "a hidden token can't be revealed")
        self.assertEqual(ids(), {1, 2}, "revealed enemies stay off while the enemies layer is off")
        hs.briefing_action("gm", None, {"action": "layers", "layers": {"enemies": True}})
        self.assertEqual(ids(), {1, 2, 3})
        self.assertNoSecrets(hs.view_for("player", "p1"))

    def test_players_cannot_run_the_briefing(self):
        sample_battle("briefing")
        for action in ({"action": "reveal", "reveal": [4]}, {"action": "layers", "layers": {"enemies": True}},
                       {"action": "phase", "phase": "combat"}):
            self.assertEqual(hs.briefing_action("player", "p1", action), "Only the GM can do that")
        self.assertEqual(hs.state["battle"]["briefing"]["phase"], "briefing")

    def test_the_briefing_map_leaves_out_layers_that_are_off(self):
        sample_battle("briefing")
        m = hs.state["battle"]["map"]
        layers = dict(hs.LAYERS, cover=False, hazards=False, height=False, enemy=False)
        out = hs.briefing_map(m, layers)
        self.assertEqual((out["cells"], out["effects"], out["floors"], out["edges"]), ({}, {}, {}, {}))
        self.assertNotIn("enemy", out["zones"].values())
        self.assertIn("deploy", out["zones"].values())
        self.assertIsNone(out["bg"])
        on = hs.briefing_map(m, dict(hs.LAYERS, enemy=True))
        self.assertEqual(on["cells"], m["cells"])
        self.assertIn("enemy", on["zones"].values())


class ChangeTests(LockedCase):
    """Players can't reach hidden tokens by changing things either"""

    def test_players_cannot_touch_or_unhide_hidden_tokens(self):
        sample_battle()
        for role, pid in (("player", "p1"), ("table", None)):
            with self.subTest(role=role):
                res = hs.apply_changes(role, pid, {"update": [{"id": 4, "hidden": False, "q": 5}], "remove": [4]})
                self.assertEqual(res["rejected"], 2)
                secret = next(t for t in hs.state["battle"]["tokens"] if t["id"] == 4)
                self.assertTrue(secret["hidden"])
                self.assertEqual(secret["q"], 0)

    def test_players_cannot_hide_tokens_or_add_hidden_ones(self):
        sample_battle()
        hs.claim("player", "p1", {"id": 1, "action": "claim"})
        res = hs.apply_changes("player", "p1", {"update": [{"id": 1, "hidden": True}],
                                                "add": [{"id": 99, "name": "Sneaky", "side": "ally", "hidden": True}]})
        self.assertEqual(res["rejected"], 1)
        tokens = {t["name"]: t for t in hs.state["battle"]["tokens"]}
        self.assertFalse(tokens["Everest"]["hidden"])
        self.assertFalse(tokens["Sneaky"]["hidden"])

    def test_claiming_a_hidden_token_looks_like_it_is_not_there(self):
        sample_battle()
        self.assertEqual(hs.claim("player", "p1", {"id": 4, "action": "claim"}), "That token isn't on the map")

    def test_gm_only_log_entries_from_players_are_made_public(self):
        sample_battle()
        hs.apply_changes("player", "p1", {"log": [{"text": "I hide this", "gm": True}]})
        self.assertFalse(hs.state["battle"]["log"][-1]["gm"])


class HttpTests(ServerCase):
    """The same over a real connection: the raw bytes a player's screen receives"""

    def setUp(self):
        super().setUp()
        handler = functools.partial(hs.Handler, directory=str(hs.ROOT))
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.port = self.server.server_address[1]

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        super().tearDown()

    def request(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request(method, path, json.dumps(body) if body is not None else None,
                     {"Content-Type": "application/json", **(headers or {})})
        res = conn.getresponse()
        data = res.read()
        conn.close()
        return res.status, data

    def first_event(self, query):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request("GET", "/api/events?" + query)
        res = conn.getresponse()
        line = b""
        while not line.startswith(b"data:"):
            line = res.fp.readline()
        conn.close()
        return line

    def test_player_and_table_screens_never_receive_hidden_tokens(self):
        sample_battle()
        status, data = self.request("GET", "/api/state", headers={"X-Player": "p1"})
        self.assertEqual(status, 200)
        self.assertNoSecrets(data)
        self.assertIn(b"Visible Assault", data)
        self.assertNoSecrets(self.request("GET", "/api/state")[1])          # the table screen
        self.assertNoSecrets(self.first_event("player=p1"))                 # the live feed
        self.assertNoSecrets(self.request("POST", "/api/changes", {"update": [{"id": 4, "hidden": False}]},
                                          {"X-Player": "p1"})[1])

    def test_gm_mode_needs_the_pattern_and_then_sees_everything(self):
        sample_battle()
        status, data = self.request("POST", "/api/gm-unlock", {"passcode": "123"})
        self.assertEqual(status, 403)
        self.assertNoSecrets(self.request("GET", "/api/state", headers={"X-GM": "made-up"})[1])
        status, data = self.request("POST", "/api/gm-unlock", {"passcode": PATTERN})
        token = json.loads(data)["token"]
        self.assertIn(SECRET.encode(), self.request("GET", "/api/state", headers={"X-GM": token})[1])
        self.assertIn(SECRET.encode(), self.first_event("gm=" + token))
        # locking GM mode again takes the hidden tokens away from that screen
        self.request("POST", "/api/gm-lock", {}, {"X-GM": token})
        self.assertNoSecrets(self.request("GET", "/api/state", headers={"X-GM": token})[1])

    def test_briefing_map_over_the_wire_follows_the_layers(self):
        sample_battle("briefing")
        with hs.changed:
            hs.state["battle"]["briefing"]["layers"]["cover"] = False
        m = json.loads(self.request("GET", "/api/map", headers={"X-Player": "p1"})[1])
        self.assertTrue(m["briefing"])
        self.assertEqual(m["map"]["cells"], {})
        self.assertNotIn("enemy", m["map"]["zones"].values())

    def test_private_files_are_not_served(self):
        sample_battle()
        for path in ("/gm_passcode.txt", "/battle_state.json", "/hexmap_server.py", "/.git/config"):
            with self.subTest(path=path):
                self.assertEqual(self.request("GET", path)[0], 404)


if __name__ == "__main__":
    unittest.main()
