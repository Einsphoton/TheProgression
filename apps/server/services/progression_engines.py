"""Adapters for music engines installed or hosted outside the desktop app."""
from __future__ import annotations

import json
import os
import re
import time
from email.message import Message
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Callable
from urllib.parse import urlsplit

import httpx

FLASH = "ace-music-v1-flash"
YUE2 = "yue2"
ENGINE_NAMES = {YUE2: "YuE2"}
MAX_SECONDS = {FLASH: 240, YUE2: 240}
DEFAULT_URLS = {FLASH: "http://127.0.0.1:23765", YUE2: "http://127.0.0.1:8087"}
YUE2_STUDIO_URL = "http://127.0.0.1:18087"
MAX_AUDIO_BYTES = 256 * 1024 * 1024


def normalize_url(value: str) -> str:
    value = value.strip().rstrip("/")
    if not value:
        return ""
    url = urlsplit(value)
    if (url.scheme not in ("http", "https") or not url.hostname or url.username is not None
            or url.query or url.fragment or url.port == 0 or any(c.isspace() for c in value)):
        raise ValueError("Enter an HTTP or HTTPS service URL without credentials, query, or fragment.")
    return value


def settings_path() -> Path:
    return Path(os.environ.get("AMS_HOME", Path.home() / ".the-progression")) / "engine-connections.json"


def connections() -> dict[str, str]:
    try:
        stored = json.loads(settings_path().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return DEFAULT_URLS.copy()
    if not isinstance(stored, dict):
        raise ValueError("Invalid engine-connections.json")
    return {engine: normalize_url(str(stored.get(engine, url))) for engine, url in DEFAULT_URLS.items()}


def store_connections(values: dict[str, str]) -> None:
    path = settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    validated = {engine: normalize_url(values[engine]) for engine in DEFAULT_URLS}
    with NamedTemporaryFile(mode="w", dir=path.parent, encoding="utf-8", delete=False) as temp:
        pending = Path(temp.name)
        try:
            json.dump(validated, temp, indent=2)
            temp.close()
            pending.replace(path)
        finally:
            temp.close()
            pending.unlink(missing_ok=True)


def _client(url: str) -> httpx.Client:
    return httpx.Client(base_url=url, timeout=5, trust_env=False)


def _object(response: httpx.Response) -> dict:
    response.raise_for_status()
    value = response.json()
    if not isinstance(value, dict):
        raise ValueError("Expected an object from the engine service.")
    return value


def _protocol(client: httpx.Client, engine: str) -> str | None:
    if engine == FLASH:
        return FLASH if _object(client.get("api/identity")).get("service") == "acemusic" else None
    health = _object(client.get("health"))
    if health.get("model") == YUE2 and health.get("ready") is True:
        return "yue2-bridge"
    if health.get("status") == "ok":
        props = _object(client.get("props"))
        defaults = props.get("defaults")
        if (props.get("sample_rate") == 48000 and props.get("frame_rate") == 25
                and props.get("model") and props.get("vae") and isinstance(defaults, dict)
                and {"cot", "lm_seed", "output_format", "semantic_sampling"} <= defaults.keys()):
            return "yue2.cpp"
    return None

def readiness(engine: str, url: str) -> tuple[bool, str]:
    if not url:
        return False, "Set a service URL in Settings → AI Engines."
    try:
        with _client(url) as client:
            if _protocol(client, engine):
                return True, "Connected to the engine service."
    except (httpx.HTTPError, ValueError):
        pass
    return False, "Check the service and its URL in Settings → AI Engines."


def resolve_connection(engine: str, configured_url: str) -> tuple[str | None, str]:
    """Use the configured service first, then try the YuE2 Studio port for the default local setup."""
    ready, reason = readiness(engine, configured_url)
    if ready:
        return configured_url, reason
    if engine == YUE2 and configured_url == DEFAULT_URLS[YUE2]:
        studio_ready, _ = readiness(engine, YUE2_STUDIO_URL)
        if studio_ready:
            return YUE2_STUDIO_URL, f"Connected to YuE2 Studio at {YUE2_STUDIO_URL}."
    return None, reason


def catalog() -> list[dict]:
    urls = connections()
    entries = []
    for engine, name in ENGINE_NAMES.items():
        url, reason = resolve_connection(engine, urls[engine])
        ready = url is not None
        entries.append({
            "id": engine, "name": name, "kind": "external", "status": "ready" if ready else "unavailable",
            "description": ("Generate on a running ACE Music V1 Flash service." if engine == FLASH
                            else "Generate on a running yue2.cpp server or compatible YuE2 bridge."),
            "reason": reason, "usable": ready, "installed": ready, "vocals": True,
            "max_seconds": MAX_SECONDS[engine], "license": "", "note": "", "min_ram": 0, "vram": 0,
        })
    return entries


def _save_audio(client: httpx.Client, path: str, target: Path, check_cancel: Callable[[], None]) -> None:
    try:
        with client.stream("GET", path) as response:
            response.raise_for_status()
            total = 0
            with target.open("wb") as output:
                for chunk in response.iter_bytes(chunk_size=256 * 1024):
                    check_cancel()
                    total += len(chunk)
                    if total > MAX_AUDIO_BYTES:
                        raise RuntimeError("Engine audio exceeded the download limit.")
                    output.write(chunk)
    except BaseException:
        target.unlink(missing_ok=True)
        raise


def _job_id(created: dict) -> str:
    job_id = str(created.get("id") or "")
    if not re.fullmatch(r"[\w-]{1,128}", job_id, re.ASCII):
        raise RuntimeError("Engine service returned an invalid job ID.")
    return job_id


def _save_yue2_audio(client: httpx.Client, job_id: str, target: Path,
                     check_cancel: Callable[[], None]) -> None:
    with client.stream("GET", "job", params={"id": job_id, "result": 1},
                       timeout=httpx.Timeout(30)) as response:
        response.raise_for_status()
        header = Message()
        header["Content-Type"] = response.headers.get("content-type", "")
        boundary = header.get_boundary()
        if header.get_content_type() != "multipart/mixed" or not boundary or not boundary.isascii():
            raise RuntimeError("YuE2 returned an invalid audio response.")
        body = bytearray()
        for chunk in response.iter_bytes(chunk_size=256 * 1024):
            check_cancel()
            if len(body) + len(chunk) > MAX_AUDIO_BYTES:
                raise RuntimeError("Engine audio exceeded the download limit.")
            body.extend(chunk)

    # Scan each part without copying the WAV or the latent data.
    delimiter = b"--" + boundary.encode("ascii")
    parts = re.finditer(rb"(?:^|\r\n)" + re.escape(delimiter) + rb"(?:\r\n|--(?:\r\n|$))", body)
    previous = next(parts, None)
    for part in parts:
        split = body.find(b"\r\n\r\n", previous.end(), part.start())
        if split != -1:
            headers = body[previous.end():split].lower().split(b"\r\n")
            if b"content-type: audio/wav" in headers:
                check_cancel()
                with target.open("wb") as output:
                    output.write(memoryview(body)[split + 4:part.start()])
                return
        previous = part
    raise RuntimeError("YuE2 did not return WAV audio.")


def _render_yue2_cpp(client: httpx.Client, payload: dict, target: Path,
                     check_cancel: Callable[[], None]) -> int:
    style = payload["prompt"]
    if payload.get("instrumental"):
        style = ", ".join(part for part in (style, "instrumental") if part)
    seed = payload["seed"]
    request = {"style": style, "lyrics": payload["lyrics"], "duration": payload["duration"],
               "seed": seed, "lm_seed": seed, "output_format": "wav24"}
    job_id = _job_id(_object(client.post("synth", json=request, timeout=30)))
    query = {"id": job_id}
    complete = False
    deadline = time.monotonic() + 3600
    try:
        while time.monotonic() < deadline:
            check_cancel()
            response = client.get("job", params=query)
            if response.is_error:
                try:
                    error = response.json().get("error")
                except (ValueError, AttributeError):
                    error = None
                if error:
                    raise RuntimeError(str(error)[:300])
            status = _object(response)
            if status.get("status") == "done":
                complete = True
                _save_yue2_audio(client, job_id, target, check_cancel)
                return seed
            if status.get("status") in ("failed", "cancelled"):
                raise RuntimeError(str(status.get("error") or f"YuE2 job {status['status']}.")[:300])
            time.sleep(0.5)
        raise RuntimeError("The external music job did not finish within one hour.")
    finally:
        if not complete:
            try:
                client.post("job", params={**query, "cancel": 1}, timeout=3)
            except httpx.HTTPError:
                pass


def render(engine: str, url: str, payload: dict, target: Path,
           progress: Callable[[int | None], None], check_cancel: Callable[[], None]) -> int:
    if not url:
        raise RuntimeError(f"Set the {ENGINE_NAMES[engine]} service URL in Settings → AI Engines.")
    flash = engine == FLASH
    with _client(url) as client:
        check_cancel()
        protocol = _protocol(client, engine)
        if not protocol:
            raise RuntimeError(f"{ENGINE_NAMES[engine]} service is not ready.")
        if protocol == "yue2.cpp":
            return _render_yue2_cpp(client, payload, target, check_cancel)
        collection = "api/sessions" if flash else "jobs"
        created = _object(client.post(collection, json=payload, timeout=httpx.Timeout(30, read=90)))
        job_id = _job_id(created)
        job_path = f"{collection}/{job_id}"
        sequence = 0
        complete = False
        deadline = time.monotonic() + 3600
        try:
            while time.monotonic() < deadline:
                check_cancel()
                status_path = f"{job_path}/events" if flash else job_path
                page = _object(client.get(status_path, params={"since": sequence} if flash else None))
                if flash:
                    for event in page.get("events", []):
                        sequence = max(sequence, int(event.get("seq") or 0))
                        if event.get("event") == "error":
                            raise RuntimeError(str(event.get("message") or "ACE Music generation failed.")[:300])
                        if event.get("event") == "audio":
                            percent = int(100 * float(event.get("end") or 0) / (48000 * payload["duration"]))
                            progress(max(0, min(99, percent)))
                elif isinstance(page.get("progress"), int):
                    progress(max(0, min(99, page["progress"])))
                status = page.get("status")
                if status == ("complete" if flash else "done"):
                    complete = True
                    check_cancel()
                    _save_audio(client, f"{job_path}/{'flac' if flash else 'audio'}", target, check_cancel)
                    options = created.get("options") or {}
                    return int(options.get("seed", page.get("seed", payload["seed"])))
                if status in ("failed", "error", "stopped", "cancelled", "paused"):
                    raise RuntimeError(str(page.get("error") or f"Engine ended with status {status}.")[:300])
                time.sleep(0.5)
            raise RuntimeError("The external music job did not finish within one hour.")
        finally:
            if not complete:
                try:
                    client.post(f"{job_path}/{'stop' if flash else 'cancel'}", json={}, timeout=3)
                except httpx.HTTPError:
                    pass
