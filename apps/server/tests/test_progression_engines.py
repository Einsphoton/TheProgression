import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

from services import progression_engines as engines


class Cancelled(Exception):
    pass


class EngineConnectionsTest(unittest.TestCase):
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

    @staticmethod
    def client(handle, path=""):
        return httpx.Client(base_url="http://engine.local" + path, transport=httpx.MockTransport(handle))


if __name__ == "__main__":
    unittest.main()
