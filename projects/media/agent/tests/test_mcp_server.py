import json
from unittest import TestCase
from uuid import uuid4

import httpx

from agent.client import MediaClient
from agent.mcp_server import handle_message, tools

BASE = "https://media.test/api/media"
TOKEN = "dm_" + "a" * 43
ASSET_ID = str(uuid4())
EDIT_ID = str(uuid4())


def client_with(handler):
    return MediaClient(BASE, TOKEN, client=httpx.Client(transport=httpx.MockTransport(handler)))


def rpc(method, params=None, request_id=1):
    return {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}}


class InitializeTest(TestCase):
    def test_initialize_advertises_tools(self):
        client = client_with(lambda request: httpx.Response(500))
        response = handle_message(client, rpc("initialize", {"protocolVersion": "2024-11-05"}))
        self.assertEqual(response["jsonrpc"], "2.0")
        self.assertEqual(response["id"], 1)
        result = response["result"]
        self.assertEqual(result["protocolVersion"], "2024-11-05")
        self.assertEqual(result["capabilities"], {"tools": {}})
        self.assertEqual(result["serverInfo"]["name"], "media")

    def test_notification_gets_no_response(self):
        client = client_with(lambda request: httpx.Response(500))
        self.assertIsNone(
            handle_message(
                client, {"jsonrpc": "2.0", "method": "notifications/initialized"}
            )
        )


class ToolsListTest(TestCase):
    def test_lists_all_eight_tools(self):
        client = client_with(lambda request: httpx.Response(500))
        response = handle_message(client, rpc("tools/list"))
        names = [tool["name"] for tool in response["result"]["tools"]]
        self.assertEqual(
            names,
            [
                "search_media",
                "list_assets",
                "get_transcript",
                "get_captions",
                "create_edit",
                "get_edit",
                "list_edits",
                "get_edit_captions",
            ],
        )
        for tool in tools():
            self.assertIn("description", tool)
            self.assertIn("inputSchema", tool)


class ToolsCallTest(TestCase):
    def test_search_media(self):
        def handler(request):
            self.assertEqual(request.method, "GET")
            self.assertEqual(request.url.path, "/api/media/search")
            self.assertEqual(request.headers["Authorization"], f"Bearer {TOKEN}")
            self.assertEqual(request.url.params["q"], "sunset")
            self.assertEqual(request.url.params["limit"], "20")
            return httpx.Response(
                200,
                json={
                    "query": "sunset",
                    "mode": "keyword",
                    "results": [{"asset_id": ASSET_ID, "start_ms": 0, "end_ms": 1000}],
                },
            )

        client = client_with(handler)
        response = handle_message(
            client, rpc("tools/call", {"name": "search_media", "arguments": {"query": "sunset"}})
        )
        self.assertFalse(response["result"]["isError"])
        payload = json.loads(response["result"]["content"][0]["text"])
        self.assertEqual(payload["mode"], "keyword")
        self.assertEqual(payload["results"][0]["asset_id"], ASSET_ID)

    def test_get_transcript(self):
        def handler(request):
            self.assertEqual(request.method, "GET")
            self.assertEqual(request.url.path, f"/api/media/assets/{ASSET_ID}/transcript")
            self.assertEqual(request.url.params["include_background"], "false")
            return httpx.Response(
                200,
                json={"asset_id": ASSET_ID, "utterances": [{"text": "hello"}]},
            )

        response = handle_message(
            client_with(handler),
            rpc(
                "tools/call",
                {"name": "get_transcript", "arguments": {"asset_id": ASSET_ID}},
            ),
        )
        payload = json.loads(response["result"]["content"][0]["text"])
        self.assertEqual(payload["utterances"], [{"text": "hello"}])

    def test_get_captions(self):
        def handler(request):
            self.assertEqual(request.method, "GET")
            self.assertEqual(
                request.url.path, f"/api/media/assets/{ASSET_ID}/captions"
            )
            self.assertEqual(request.url.params["format"], "srt")
            self.assertEqual(request.url.params["language"], "es")
            return httpx.Response(
                200,
                json={"asset_id": ASSET_ID, "language": "es", "format": "srt", "content": "1\n..."},
            )

        response = handle_message(
            client_with(handler),
            rpc(
                "tools/call",
                {
                    "name": "get_captions",
                    "arguments": {"asset_id": ASSET_ID, "format": "srt", "language": "es"},
                },
            ),
        )
        self.assertFalse(response["result"]["isError"])
        payload = json.loads(response["result"]["content"][0]["text"])
        self.assertEqual(payload["language"], "es")

    def test_create_edit_posts_clips(self):
        def handler(request):
            self.assertEqual(request.method, "POST")
            self.assertEqual(request.url.path, "/api/media/edits")
            body = json.loads(request.content)
            self.assertEqual(body["quality"], "proxy")
            self.assertEqual(
                body["clips"],
                [{"asset_id": ASSET_ID, "start_ms": 0, "end_ms": 2000}],
            )
            self.assertEqual(body["captions"], {"enabled": True, "burn_in": True})
            return httpx.Response(
                201,
                json={
                    "id": EDIT_ID,
                    "title": "Cut",
                    "status": "queued",
                    "instructions": {"clips": body["clips"], "quality": "proxy"},
                },
            )

        response = handle_message(
            client_with(handler),
            rpc(
                "tools/call",
                {
                    "name": "create_edit",
                    "arguments": {
                        "title": "Cut",
                        "clips": [{"asset_id": ASSET_ID, "start_ms": 0, "end_ms": 2000}],
                        "captions": {"enabled": True, "burn_in": True},
                    },
                },
            ),
        )
        self.assertFalse(response["result"]["isError"])
        payload = json.loads(response["result"]["content"][0]["text"])
        self.assertEqual(payload["id"], EDIT_ID)
        self.assertEqual(payload["status"], "queued")

    def test_tools_call_unknown_tool_is_an_error(self):
        response = handle_message(
            client_with(lambda request: httpx.Response(500)),
            rpc("tools/call", {"name": "nope", "arguments": {}}),
        )
        self.assertEqual(response["error"]["code"], -32602)


class MediaClientTest(TestCase):
    def test_default_base_url_is_production(self):
        from agent.client import DEFAULT_BASE_URL

        client = MediaClient(DEFAULT_BASE_URL, TOKEN, client=httpx.Client(
            transport=httpx.MockTransport(lambda request: httpx.Response(200, json={"ok": True}))
        ))
        self.assertEqual(client.base_url, "https://api.jasonkeung.com/api/media")
