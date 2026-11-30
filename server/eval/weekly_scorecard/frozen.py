"""
Frozen world for the weekly scorecard's side sidecars: a shifted wall clock and recorded outside network.

Both are installed in-process by frozen_side.py before the tested ref's modules load, so no live code changes:

  shift_clock(epoch)   time.time / time_ns / localtime / gmtime / ctime / strftime and datetime.now / utcnow /
                       today / date.today read as `epoch` + real seconds elapsed since the call. Monotonic clocks
                       (asyncio timers, timeouts) are untouched. isinstance() with the patched classes still
                       accepts real datetimes/dates (the freezegun trick), so code that got a datetime from C
                       (sqlite3, zoneinfo) keeps working.
  NetTape(path, mode)  every httpx request to a non-local host (Supabase, ESPN, ...) is served from a tape:
                       mode "record" sends it for real and stores the response; "replay" answers from the tape
                       and sends a miss for real (counted in tape.misses, never added to the tape, so the
                       snapshot never drifts). Local hosts (Ollama, the sidecar itself) always go through.
"""
from __future__ import annotations

import base64
import datetime as _dt
import hashlib
import ipaddress
import json
import os
import threading
import time as _time
from pathlib import Path

_REAL = {"time": _time.time, "time_ns": _time.time_ns, "localtime": _time.localtime, "gmtime": _time.gmtime,
         "ctime": _time.ctime, "strftime": _time.strftime, "datetime": _dt.datetime, "date": _dt.date}


PREIMPORT = ("pydantic", "pydantic.v1", "fastapi", "fastapi.responses", "fastapi.middleware.cors", "starlette",
             "starlette.requests", "uvicorn", "httpx", "anyio", "sqlite3", "email.utils", "zoneinfo", "PIL.Image")


def shift_clock(epoch: float) -> float:
    """Make the wall clock start at `epoch` now and tick in real time. Returns the offset in seconds."""
    off = float(epoch) - _REAL["time"]()
    real_dt, real_date = _REAL["datetime"], _REAL["date"]

    def now_s() -> float:
        return _REAL["time"]() + off

    _time.time = now_s
    _time.time_ns = lambda: _REAL["time_ns"]() + int(off * 1e9)
    _time.localtime = lambda s=None: _REAL["localtime"](now_s() if s is None else s)
    _time.gmtime = lambda s=None: _REAL["gmtime"](now_s() if s is None else s)
    _time.ctime = lambda s=None: _REAL["ctime"](now_s() if s is None else s)
    _time.strftime = lambda fmt, t=None: _REAL["strftime"](fmt, _REAL["localtime"](now_s()) if t is None else t)

    class _DateMeta(type):
        def __instancecheck__(cls, obj):
            return isinstance(obj, real_date)

        def __subclasscheck__(cls, sub):
            return issubclass(sub, real_date)

    class _DatetimeMeta(_DateMeta):
        def __instancecheck__(cls, obj):
            return isinstance(obj, real_dt)

        def __subclasscheck__(cls, sub):
            return issubclass(sub, real_dt)

    class FrozenDate(real_date, metaclass=_DateMeta):
        @classmethod
        def today(cls):
            return real_date.fromtimestamp(now_s())

    class FrozenDatetime(real_dt, metaclass=_DatetimeMeta):
        @classmethod
        def now(cls, tz=None):
            return real_dt.fromtimestamp(now_s(), tz)

        @classmethod
        def utcnow(cls):
            return real_dt.fromtimestamp(now_s(), _dt.timezone.utc).replace(tzinfo=None)

        @classmethod
        def today(cls):
            return real_dt.fromtimestamp(now_s())

    _dt.datetime, _dt.date = FrozenDatetime, FrozenDate
    return off


def _local(host: str) -> bool:
    if host in ("localhost", ""):
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return host.endswith(".local")
    return ip.is_loopback or ip.is_private


class NetTape:
    """httpx record/replay keyed by method + full URL + body hash. Thread-safe; saved after every new record."""

    def __init__(self, path: Path, mode: str, miss_log: Path | None = None):
        assert mode in ("record", "replay"), mode
        self.path, self.mode, self.miss_log = Path(path), mode, miss_log
        self.tape: dict[str, dict] = json.loads(self.path.read_text()) if self.path.exists() else {}
        self.hits, self.misses, self.recorded = 0, [], 0
        self._lock = threading.Lock()

    @staticmethod
    def key(req) -> str:
        body = req.content or b""
        h = hashlib.sha1(body).hexdigest()[:12] if body else "-"
        return f"{req.method} {req.url} {h}"

    def _response(self, httpx, req, rec: dict):
        content = base64.b64decode(rec["b64"]) if "b64" in rec else rec.get("text", "").encode()
        headers = {"content-type": rec.get("ctype") or "application/json"}
        return httpx.Response(rec["status"], headers=headers, content=content, request=req)

    def _store(self, k: str, resp) -> None:
        ctype = resp.headers.get("content-type", "")
        body = resp.content
        if len(body) > 8_000_000:
            return
        rec = {"status": resp.status_code, "ctype": ctype}
        if "json" in ctype or ctype.startswith("text/"):
            rec["text"] = body.decode(errors="replace")
        else:
            rec["b64"] = base64.b64encode(body).decode()
        with self._lock:
            self.tape[k] = rec
            self.recorded += 1
            self.save()

    def save(self) -> None:
        tmp = self.path.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(self.tape, f)
        os.replace(tmp, self.path)

    def _lookup(self, req):
        if _local(req.url.host):
            return None, None
        k = self.key(req)
        with self._lock:
            rec = self.tape.get(k)
        if rec is not None and self.mode == "replay":
            self.hits += 1
            return k, rec
        if self.mode == "replay":
            line = f"{req.method} {str(req.url)[:200]}"
            self.misses.append(line)
            if self.miss_log:
                with self._lock, open(self.miss_log, "a") as f:
                    f.write(line + "\n")
        return k, None

    def install(self) -> None:
        import httpx
        tape = self
        a_send, s_send = httpx.AsyncClient.send, httpx.Client.send

        async def asend(client, request, *a, **kw):
            k, rec = tape._lookup(request)
            if rec is not None:
                return tape._response(httpx, request, rec)
            resp = await a_send(client, request, *a, **kw)
            if k is not None and tape.mode == "record":
                await resp.aread()
                tape._store(k, resp)
            return resp

        def ssend(client, request, *a, **kw):
            k, rec = tape._lookup(request)
            if rec is not None:
                return tape._response(httpx, request, rec)
            resp = s_send(client, request, *a, **kw)
            if k is not None and tape.mode == "record":
                resp.read()
                tape._store(k, resp)
            return resp

        httpx.AsyncClient.send, httpx.Client.send = asend, ssend

    def stats(self) -> dict:
        return {"mode": self.mode, "hits": self.hits, "misses": len(self.misses), "recorded": self.recorded,
                "miss_sample": sorted(set(self.misses))[:20]}
