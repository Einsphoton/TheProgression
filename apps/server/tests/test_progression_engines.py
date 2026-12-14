import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

from services import progression_engines as engines


class Cancelled(Exception):
    pass


class EngineConnectionsTest(unittest.TestCase):
    def test_catalog_only_exposes_yue2_external_adapter(self):
        with patch.object(engines, "readiness", return_value=(True, "ready")):
            self.assertEqual([entry["id"] for entry in engines.catalog()], [engines.YUE2])

    def test_yue2_discovers_studio_on_its_local_port_and_respects_a_custom_address(self):
        with patch.object(engines, "readiness", side_effect=lambda engine, url: (url == engines.YUE2_STUDIO_URL, "status")) as probe:
            url, _ = engines.resolve_connection(engines.YUE2, engines.DEFAULT_URLS[engines.YUE2])
            self.assertEqual(url, engines.YUE2_STUDIO_URL)
            probe.reset_mock()
            custom = "http://localhost:8092"
            url, _ = engines.resolve_connection(engines.YUE2, custom)
            self.assertIsNone(url)
            probe.assert_called_once_with(engines.YUE2, custom)

    def test_settings_reject_invalid_url_without_overwriting_saved_settings(self):
        with tempfile.TemporaryDirectory() as root, patch.dict("os.environ", {"AMS_HOME": root}):
            urls = {engines.FLASH: "http://127.0.0.1:23765", engines.YUE2: "http://localhost:8092/bridge"}
            engines.store_connections(urls)
            self.assertEqual(engines.connections(), urls)
            with self.assertRaises(ValueError):
                engines.store_connections({**urls, engines.YUE2: "https://user:password@music.example"})
            self.assertEqual(engines.connections(), urls)

    def test_flash_polls_events_fetches_audio_and_keeps_the_service_seed(self):
        def handle(request):
            responses = {
                "/api/identity": {"service": "acemusic"},
                "/api/sessions": {"id": "song-1", "options": {"seed": 19}},
                "/api/sessions/song-1/events": {
                    "status": "complete", "events": [{"seq": 1, "event": "audio", "end": 48000}],
                },
            }
            if request.url.path.endswith("/flac"):
                return httpx.Response(200, content=b"fLaC test audio")
            return httpx.Response(200, json=responses[request.url.path])

        with tempfile.TemporaryDirectory() as root, \
                patch.object(engines, "_client", return_value=self.client(handle)):
            audio = Path(root) / "take.flac"
            progress = []
            seed = engines.render(engines.FLASH, "http://engine.local", {"seed": 1, "duration": 5},
                                  audio, progress.append, lambda: None)
            self.assertEqual(seed, 19)
            self.assertEqual(audio.read_bytes(), b"fLaC test audio")
            self.assertEqual(progress, [20])

    def test_yue2_bridge_checks_model_identity_and_cancels_remote_job(self):
        paths = []

        def handle(request):
            paths.append(request.url.path)
            return httpx.Response(200, json={
                "/bridge/health": {"model": "yue2", "ready": True},
                "/bridge/jobs": {"id": "song-2"},
                "/bridge/jobs/song-2/cancel": {},
            }[request.url.path])

        def check_cancel():
            if "/bridge/jobs" in paths:
                raise Cancelled()

        with tempfile.TemporaryDirectory() as root, \
                patch.object(engines, "_client", return_value=self.client(handle, "/bridge")):
            audio = Path(root) / "take.wav"
            with self.assertRaises(Cancelled):
                engines.render(engines.YUE2, "http://engine.local/bridge", {"seed": 1, "duration": 5},
                               audio, lambda _: None, check_cancel)
            self.assertFalse(audio.exists())
            self.assertEqual(paths, ["/bridge/health", "/bridge/jobs", "/bridge/jobs/song-2/cancel"])

        transport = lambda _: httpx.Response(200, json={"model": "yue", "ready": True})
        with patch.object(engines, "_client", return_value=self.client(transport)):
            self.assertFalse(engines.readiness(engines.YUE2, "http://engine.local")[0])

    def test_yue2_cpp_submits_prompt_and_extracts_only_the_wav_part(self):
        audio_bytes = b"RIFF\x00\x01WAVE\r\n"
        requests = []

        def handle(request):
            requests.append((request.method, request.url.path))
            if request.url.path == "/health":
                return httpx.Response(200, json={"status": "ok"})
            if request.url.path == "/props":
                return httpx.Response(200, json={
                    "model": "YuE2-3B-Q5_K_M.gguf", "vae": "YuE2-Vae-F32.gguf",
                    "sample_rate": 48000, "frame_rate": 25,
                    "defaults": {"cot": "full", "lm_seed": -1, "output_format": "mp3", "semantic_sampling": {}},
                })
            if request.url.path == "/synth":
                self.assertEqual(json.loads(request.content), {
                    "style": "ambient piano, instrumental", "lyrics": "", "duration": 12,
                    "seed": 7, "lm_seed": 7, "output_format": "wav24",
                })
                return httpx.Response(200, json={"id": "song-3"})
            self.assertEqual(request.url.params["id"], "song-3")
            if "result" not in request.url.params:
                return httpx.Response(200, json={"status": "done"})
            return httpx.Response(200, headers={"content-type": 'multipart/mixed; boundary="test"'}, content=(
                b"--test\r\nContent-Type: application/json\r\n\r\n{}\r\n"
                b"--test\r\nContent-Type: audio/wav\r\n\r\n" + audio_bytes + b"\r\n"
                b"--test\r\nContent-Type: application/octet-stream\r\n\r\nlatent\r\n"
                b"--test--\r\n"
            ))

        with tempfile.TemporaryDirectory() as root, \
                patch.object(engines, "_client", return_value=self.client(handle)):
            audio = Path(root) / "take.wav"
            seed = engines.render(engines.YUE2, "http://engine.local", {
                "seed": 7, "duration": 12, "prompt": "ambient piano", "lyrics": "", "instrumental": True,
            }, audio, lambda _: None, lambda: None)
            self.assertEqual(seed, 7)
            self.assertEqual(audio.read_bytes(), audio_bytes)
            self.assertEqual(requests, [
                ("GET", "/health"), ("GET", "/props"), ("POST", "/synth"), ("GET", "/job"), ("GET", "/job"),
            ])

    @staticmethod
    def client(handle, path=""):
        return httpx.Client(base_url="http://engine.local" + path, transport=httpx.MockTransport(handle))


if __name__ == "__main__":
    unittest.main()
