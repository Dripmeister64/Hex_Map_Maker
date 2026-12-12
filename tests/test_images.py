"""Pictures are kept as files in Images/, and the battle only holds their address.

Run with:  python -m unittest discover tests
Uses a throwaway folder, so it never touches your own Images folder or battle_state.json.
"""
import base64
import json
import pathlib
import struct
import sys
import tempfile
import unittest
import zlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import hexmap_server as hs  # noqa: E402


def png(rgb=(200, 50, 50), w=4, h=4):
    raw = b"".join(b"\0" + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def data_url(data, kind="png"):
    return f"data:image/{kind};base64," + base64.b64encode(data).decode()


class Images(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        folder = pathlib.Path(self.tmp.name)
        self._saved = hs.ROOT, hs.IMAGE_DIR, hs.STATE_FILE
        hs.ROOT, hs.IMAGE_DIR, hs.STATE_FILE = folder, folder / "Images", folder / "battle_state.json"

    def tearDown(self):
        if hs._save_timer:
            hs._save_timer.cancel()
        hs.ROOT, hs.IMAGE_DIR, hs.STATE_FILE = self._saved
        hs.state["battle"] = None
        self.tmp.cleanup()

    def test_a_data_url_becomes_a_file_stored_once(self):
        url = data_url(png())
        a, b = hs.store_image(url), hs.store_image(url)
        self.assertRegex(a, hs.IMAGE_RE)
        self.assertEqual(a, b)
        self.assertEqual(len(list(hs.IMAGE_DIR.iterdir())), 1)
        self.assertEqual((hs.ROOT / a).read_bytes(), png())

    def test_the_address_of_a_stored_picture_is_kept_and_a_made_up_one_is_not(self):
        path = hs.store_image(data_url(png()))
        self.assertEqual(hs.store_image(path), path)
        self.assertIsNone(hs.store_image("Images/" + "0" * 32 + ".png"))
        self.assertIsNone(hs.store_image("../gm_passcode.txt"))

    def test_a_file_that_is_not_a_picture_is_not_stored(self):
        self.assertIsNone(hs.store_image(data_url(b"<script>alert(1)</script>")))
        self.assertIsNone(hs.store_image("data:image/png;base64,!!!"))
        self.assertFalse(hs.IMAGE_DIR.exists())

    def test_a_token_keeps_its_picture_when_sent_one_that_cannot_be_used(self):
        t = hs.clean_token({"img": data_url(png())})
        kept = hs.clean_token({"img": "data:image/png;base64,!!!"}, t)
        self.assertEqual(kept["img"], t["img"])
        self.assertIsNone(hs.clean_token({"img": None}, t)["img"])

    def test_pictures_saved_inside_an_old_battle_move_out_on_start(self):
        img, bg = data_url(png()), data_url(png((40, 90, 60), 8, 6))
        token = {"id": 1, "name": "T", "side": "hostile", "size": 1, "q": 0, "r": 0, "rot": 0, "img": img,
                 "hidden": False, "art": None, "owner": None}
        hs.STATE_FILE.write_text(json.dumps({"battle": {"map": {"name": "M", "cols": 4, "rows": 4, "bg": bg},
                                                        "tokens": [token], "nextId": 2, "log": []}, "players": {}}))
        hs.load_state()
        b = hs.state["battle"]
        self.assertRegex(b["map"]["bg"], hs.IMAGE_RE)
        self.assertRegex(b["tokens"][0]["img"], hs.IMAGE_RE)
        self.assertNotIn("base64", json.dumps(b))


if __name__ == "__main__":
    unittest.main()
