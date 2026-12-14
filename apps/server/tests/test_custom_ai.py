import os
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routes import ai_chat


class CustomProviderTest(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(ai_chat.router)
        self.client = TestClient(app)
        self.body = {
            "provider": "custom", "apiKey": "demo-key", "model": "example/chat",
            "baseUrl": "https://provider.example/custom/v1",
            "messages": [{"role": "user", "content": "Write a chorus"}],
        }

    def test_arbitrary_provider_requires_the_desktop_token(self):
        with patch.dict(os.environ, {"AMS_CUSTOM_AI_TOKEN": "desktop-secret"}), patch.object(
            ai_chat, "_openai_chat", new_callable=AsyncMock,
        ) as chat:
            response = self.client.post("/chat", json=self.body)
        self.assertEqual(response.status_code, 403)
        chat.assert_not_awaited()

    def test_desktop_chat_uses_the_configured_provider_and_selected_model(self):
        with patch.dict(os.environ, {"AMS_CUSTOM_AI_TOKEN": "desktop-secret"}), patch.object(
            ai_chat, "_openai_chat", new_callable=AsyncMock, return_value="A chorus",
        ) as chat:
            response = self.client.post("/chat", json=self.body, headers={"X-AMS-Custom-AI": "desktop-secret"})
        self.assertEqual(response.json(), {"reply": "A chorus", "jobs": []})
        self.assertEqual(chat.await_args.args[:2], ("demo-key", "example/chat"))
        self.assertEqual(chat.await_args.kwargs["base_url"], self.body["baseUrl"])
        self.assertTrue(chat.await_args.kwargs["custom"])

    def test_custom_chat_can_retry_without_tools_and_does_not_echo_provider_errors(self):
        class ToolError(Exception):
            status_code = 400

        class AuthError(Exception):
            status_code = 401

        with patch.dict(os.environ, {"AMS_CUSTOM_AI_TOKEN": "desktop-secret"}), patch.object(
            ai_chat, "_openai_chat", new_callable=AsyncMock,
            side_effect=[ToolError("Tools not supported"), "A chorus", AuthError("demo-key")],
        ) as chat:
            headers = {"X-AMS-Custom-AI": "desktop-secret"}
            response = self.client.post("/chat", json=self.body, headers=headers)
            self.assertEqual(response.json(), {"reply": "A chorus", "jobs": []})
            self.assertIsNone(chat.await_args_list[1].kwargs["ctx"])
            response = self.client.post("/chat", json={**self.body, "tools": False}, headers=headers)
            self.assertEqual(response.status_code, 500)
            self.assertEqual(response.json()["detail"], "The provider rejected this API key.")
