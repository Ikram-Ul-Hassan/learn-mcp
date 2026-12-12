Live MCP URL: https://learn-mcp-step-02.ikramautomations.workers.dev/mcp

# Step 02: Designing Good Tools, notes

Done when the four notes tools (`list_notes`, `get_note`, `create_note`, `delete_note`) work on the server deployed at https://learn-mcp-step-02.ikramautomations.workers.dev/mcp, store their notes in Workers KV, and the model picks the right notes tool in both Claude and ChatGPT.

## What this server is

A remote MCP server on Cloudflare Workers, served over Streamable HTTP at `/mcp`, with no auth yet. It keeps Stockroom's account notes for sales reps in Workers KV. Every caller shares one notebook in this step; notes become per-user in step 4.

| Tool | Input | Returns | Annotations |
| --- | --- | --- | --- |
| `list_notes` | `limit` (1 to 50, default 20), `cursor` (optional) | Note summaries, newest first, without the body, plus `nextCursor` | read-only, idempotent |
| `get_note` | `id` (required, `n_` + 13 characters) | The full note | read-only, idempotent |
| `create_note` | `title` (1 to 120), `body` (1 to 4,000), `kind` (`call`, `meeting`, `email`, `follow_up`, `general`; default `general`), `account` (optional, up to 100) | The new note, with its id | not read-only, not destructive, not idempotent |
| `delete_note` | `id` (required) | `{ deletedId }` | **destructive**, idempotent |

All four set `openWorldHint: false`, because they touch only this server's own KV. Every tool returns a short text summary plus `structuredContent` that matches its `outputSchema`.

## How the code is laid out

- `src/index.ts`: the Worker entry. It creates the MCP handler once with `createMcpHandler(createServer, { route: "/mcp" })`.
- `src/server.ts`: `createServer()`, called on every request. It builds a new `McpServer`, reads the `NOTES` KV binding through `env` from `cloudflare:workers`, and registers the four tools.
- `src/notes/schema.ts`: the Zod 4 schemas for a note, its summary, the note id and the `kind` enum. One schema gives the TypeScript type, the runtime check and the JSON Schema the model reads.
- `src/notes/store.ts`: the only file that reads or writes KV. Each note is stored under `note:<id>`; the summary rides along as KV metadata, so `list_notes` never reads the bodies. Ids count time backwards (`n_` + 9 characters of reversed time + 4 random), so KV's alphabetical order is newest first and `list_notes` can page with KV's own cursor.
- `src/tools/*.ts`: one file per tool. `src/tools/errors.ts` builds error results (`isError: true`) with a next step, and logs storage failures without the note's text.
- `src/bad/bad-delete-note.ts`: a deliberately bad version of `delete_note`, never registered. `TOOL-DESIGN.md` compares it with the real one.
- `test/`: `notes.test.ts` (tools, ids, paging, annotations, results), `errors.test.ts` (invalid input, not found, a simulated KV outage), `stateless.test.ts` (20 concurrent calls in both protocol versions), and `mcp-client.ts` (shared request helpers).
- `wrangler.jsonc`: Worker name `learn-mcp-step-02`, `compatibility_date` 2026-12-12, KV binding `NOTES` on the namespace `learn-mcp-step-02-notes`. The namespace id is not a secret.
- `.dev.vars.example`: empty on purpose. Step 02 has no variables or secrets.

## Why the notes are in KV, not in memory

Cloudflare runs many copies of the Worker, in many places, and starts or stops them at any time. A note kept in one copy's memory is missing when another copy answers the next call, and gone when that copy stops. KV is shared by every copy. It is eventually consistent: a change can take up to about a minute to reach other locations. I saw this in the live check: right after a delete, `get_note` already said "not found", but `list_notes` still showed the note for a short time.

## How to run it locally

From inside `step-02-tool-design/` in PowerShell:

```powershell
npm install
npm run dev
```

The server listens on http://127.0.0.1:8787/mcp, with a local copy of KV. To inspect it, open a second window and run:

```powershell
npx @modelcontextprotocol/inspector
```

In the Inspector, choose **Streamable HTTP**, enter `http://127.0.0.1:8787/mcp`, click **Connect**, then **Tools** → **List Tools**.

## How to test it

```powershell
npm run typecheck
npm test
```

- `npm run typecheck` runs `wrangler types && tsc`.
- `npm test` runs 22 Vitest tests inside the Workers runtime through `@cloudflare/vitest-plugin`.

## How to deploy it

The KV namespace was created once with:

```powershell
npx wrangler kv namespace create learn-mcp-step-02-notes --binding NOTES
```

Then:

```powershell
npx wrangler whoami
npm run deploy
```

## Evidence

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `npm run typecheck` | PASS |
| Tests | `npm test` | PASS (22 of 22, 3 files) |
| Local tools | MCP Inspector CLI against http://127.0.0.1:8787/mcp | PASS: tools/list with annotations, create, list, get, delete, not found after delete |
| Live tools | MCP Inspector CLI against the live `/mcp` URL (2026-12-12) | PASS: tools/list with annotations, create, list, get, delete, not found after delete, bad id refused |
| Claude | Custom connector; the model chose `create_note` and `list_notes` correctly (`claude.png`); the other tools reported working | PASS (tested by Ikram, 2026-12-12) |
| ChatGPT | Custom MCP server; the model chose `create_note` correctly (`chatgpt.png`); the other tools reported working | PASS (tested by Ikram, 2026-12-12) |
| Delete confirmation | Prompt asking to remove a note | ChatGPT asked for permission before `delete_note`. Claude did not ask, although the server sends `destructiveHint: true`; Claude follows its own connector permission settings |

## Known limits

- No auth: anyone with the URL can read, create and delete notes, and all callers share one notebook. Step 4 adds sign-in and per-user notes.
- Annotations are hints, not security: a client may not ask before `delete_note` (Claude didn't here). Step 16 adds a confirmation the server enforces.
- The MCP Inspector's `--strict` check gives 4 portability warnings for the nullable output fields (`type: ["string","null"]`). This is valid JSON Schema, and Claude and ChatGPT accept it.

## Reflection

- **What I learned:** The mindset that directs us to solve real problems with modern technologies.
- **What was hard and how I got past it:** Understanding the code structure. I got past it by discussing each unclear step with Claude.
- **What I will learn next on my own:** Repository structure for real, production-level apps.
