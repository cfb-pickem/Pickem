"""casino_db.py: programs follow the casino to its own database and back, without a restart."""
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import casino_db as D  # noqa: E402


def test_follows_the_file():
    os.environ["SUPABASE_SERVICE_KEY"] = "football-key"
    D.FILE = Path(tempfile.mkdtemp()) / "casino_home.json"
    assert D.rest() == "https://vopdioszofwdkwnujtiq.supabase.co/rest/v1" and D.key() == "football-key"
    D.FILE.write_text(json.dumps({"url": "https://own.example", "ref": "own", "key": "K__OWN", "anon": "pub"}))
    D._keys["K__OWN"] = "own-key"
    assert (D.rest(), D.key(), D.anon()) == ("https://own.example/rest/v1", "own-key", "pub"), "football's key never goes to the other database"
    D.FILE.write_text("{half a fi")
    assert D.home() is None
    D.FILE.unlink()
    assert D.key() == "football-key"


if __name__ == "__main__":
    test_follows_the_file()
    print("1 test ok")
