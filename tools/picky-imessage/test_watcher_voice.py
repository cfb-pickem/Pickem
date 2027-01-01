"""Watcher: a group post carrying a voice note sends the texts, then the .m4a through the file send; a voice
note that fails to attach is only logged (the texts already went, the ack stays ok). No chat.db, Messages or sidecar.
Run:  /usr/bin/python3 -I tools/picky-imessage/test_watcher_voice.py
"""
import base64
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import watcher as w  # noqa: E402

TMP = Path(tempfile.mkdtemp())
w.OUT_DIR = TMP / "out"
w.STATE_DIR = TMP
GROUP = "any;+;league"
CLIP = base64.b64encode(b"\x00\x00\x00\x1cftypM4A " + b"\0" * 32).decode()


def db():
    c = sqlite3.connect(":memory:")
    c.execute("CREATE TABLE chat (guid TEXT, style INTEGER)")
    c.execute("INSERT INTO chat VALUES (?, ?)", (GROUP, w.GROUP_STYLE))
    return c


def harness(item, file_ok=True):
    sent, acks, polls = [], [], []

    def post(url, payload, secret, timeout=10):
        if url.endswith("/ack"):
            acks.append(payload)
            return {"ok": True}
        polls.append(payload)
        return {"item": item}

    def send(chat, text, script=None):
        sent.append((chat, text, script is w.SEND_FILE_SCRIPT))
        return file_ok if script is w.SEND_FILE_SCRIPT else True

    w._post, w.send = post, send
    return sent, acks, polls


def test_voice_note_goes_after_the_text_as_m4a():
    sent, acks, polls = harness({"id": "v1", "chat": GROUP, "texts": ["Saturday, baby."], "kind": "saturday",
                                 "audio": CLIP})
    w.drain_outbox(db(), "s", w.RateLimit(gap=0), None)
    assert polls[0]["audio_ok"] is True
    assert sent[0] == (GROUP, "Saturday, baby.", False), sent
    assert sent[1][2] and sent[1][1].endswith("picky-voice-v1.m4a"), sent
    assert Path(sent[1][1]).read_bytes() == base64.b64decode(CLIP)
    assert acks[-1]["ok"] is True and acks[-1]["sent"] == 1


def test_failed_voice_note_keeps_the_post_ok():
    sent, acks, _ = harness({"id": "v2", "chat": GROUP, "texts": ["Oh for five."], "kind": "recap", "audio": CLIP},
                            file_ok=False)
    w.drain_outbox(db(), "s", w.RateLimit(gap=0), None)
    assert len(sent) == 2 and acks[-1]["ok"] is True, (sent, acks)


VID = base64.b64encode(b"\x00\x00\x00\x18ftypmp42" + b"\0" * 32).decode()


def test_video_goes_instead_of_the_m4a():
    sent, acks, polls = harness({"id": "v4", "chat": GROUP, "texts": ["Picks are locked."], "kind": "saturday",
                                 "audio": CLIP, "video": VID})
    w.drain_outbox(db(), "s", w.RateLimit(gap=0), None)
    assert polls[0]["video_ok"] is True and polls[0]["audio_ok"] is True
    assert len(sent) == 2 and sent[1][2] and sent[1][1].endswith("picky-voice-v4.mp4"), sent
    assert Path(sent[1][1]).read_bytes() == base64.b64decode(VID)
    assert acks[-1]["ok"] is True


def test_failed_video_falls_back_to_the_m4a():
    sent, acks, _ = harness({"id": "v5", "chat": GROUP, "texts": ["Oh for five."], "kind": "recap", "audio": CLIP,
                             "video": VID}, file_ok=False)
    w.drain_outbox(db(), "s", w.RateLimit(gap=0), None)
    assert [s[1].rsplit(".", 1)[-1] for s in sent[1:]] == ["mp4", "m4a"], sent
    assert acks[-1]["ok"] is True


def test_dm_video_goes_to_the_dm_chat():
    """A bit preview (server/auto_bits.py): Picky's DM to Charlie, the text then the .mp4 in the same 1-on-1 chat."""
    sent, acks, polls = harness({"id": "b1", "to": "+15551234567", "texts": ["Bit preview: the wig."], "kind": "dm",
                                 "video": VID})
    w.drain_outbox(db(), "s", w.RateLimit(gap=0), None)
    assert polls[0]["dm_ok"] is True
    assert sent[0] == ("any;-;+15551234567", "Bit preview: the wig.", False), sent
    assert sent[1][0] == "any;-;+15551234567" and sent[1][2] and sent[1][1].endswith("picky-voice-b1.mp4"), sent
    assert acks[-1]["ok"] is True and acks[-1]["sent"] == 1


def test_odd_extension_is_written_as_m4a():
    harness({})
    w.send = lambda chat, text, script=None: True
    assert w.send_audio("v6", GROUP, CLIP, "exe") and (w.OUT_DIR / "picky-voice-v6.m4a").exists()


def test_no_audio_no_file_send():
    sent, _, _ = harness({"id": "v3", "chat": GROUP, "texts": ["preview"], "kind": "preview"})
    w.drain_outbox(db(), "s", w.RateLimit(gap=0), None)
    assert sent == [(GROUP, "preview", False)], sent


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
