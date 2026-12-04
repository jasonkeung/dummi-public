# Media agent MCP server

A dependency-light bridge so external agents (Claude Code, Cursor, T3 Code, …)
can search the Media catalog, read transcripts and captions, and create
multi-clip cuts through the Media API — using a scoped `dm_` bearer token
instead of a service-role credential.

Only the Python standard library plus `httpx` are required.

## Installation

```sh
pip install httpx
```

No other packages are needed.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `MEDIA_API_BASE` | `https://api.jasonkeung.com/api/media` | Base URL of the Media API. |
| `MEDIA_API_TOKEN` | _(none — required)_ | Scoped `dm_` token from the Media catalog. |

Create the token under the owner login (the `/api/media/tokens` endpoint) with
the scopes your agent actually needs. For full read + edit access:

- `catalog:read` — search, list assets, transcripts, captions, edit listings
- `edits:write` — create edits
- `media:presign` — receive signed proxy/edit URLs in responses

## Running over stdio

```sh
MEDIA_API_TOKEN=dm_... python -m agent.mcp_server
```

The server speaks JSON-RPC 2.0 over stdio. It answers `initialize`,
`tools/list`, and `tools/call` and ignores `notifications/initialized` (and any
other notification) without replying.

Example MCP client config (Claude Desktop / Cursor / T3 Code):

```json
{
  "mcpServers": {
    "media": {
      "command": "python",
      "args": ["-m", "agent.mcp_server"],
      "env": {
        "MEDIA_API_BASE": "https://api.jasonkeung.com/api/media",
        "MEDIA_API_TOKEN": "dm_..."
      }
    }
  }
}
```

For a host that runs the server from a checkout, point `args` at
`projects/media/agent/mcp_server.py` rather than using `python -m`.

## Tools

| Tool | Endpoint |
| --- | --- |
| `search_media` | `GET /search` |
| `list_assets` | `GET /assets` |
| `get_transcript` | `GET /assets/{id}/transcript` |
| `get_captions` | `GET /assets/{id}/captions` |
| `create_edit` | `POST /edits` |
| `get_edit` | `GET /edits/{id}` |
| `list_edits` | `GET /edits` |
| `get_edit_captions` | `GET /edits/{id}/captions` |

`MediaClient` in `client.py` wraps the same eight calls and can be used
directly from Python when an MCP transport is unnecessary.

## Testing

```sh
cd projects/media
/tmp/media-venv/bin/python -m unittest discover -s agent/tests -v
```
