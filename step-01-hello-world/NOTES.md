Live MCP URL: https://learn-mcp-step-01.ikramautomations.workers.dev/mcp

# Step 01: Hello World, notes

Done when the `greet` and `get_time` tools work on the server deployed at https://learn-mcp-step-01.ikramautomations.workers.dev/mcp, and the model calls `greet` in both Claude and ChatGPT.

## What this server is

A minimal remote MCP server on Cloudflare Workers, served over Streamable HTTP at `/mcp`, with no auth yet. It has two read-only tools:

| Tool | Input | Returns |
| --- | --- | --- |
| `greet` | `name` (required, 1 to 100 characters) | A greeting, as text and as `{ greeting }` |
| `get_time` | `timezone` (optional IANA name; default `Asia/Karachi`) | The current time, as text and as `{ timezone, iso, local }`. An unknown timezone returns a recoverable error (`isError: true`) with a hint |

## How the code is laid out

- `src/index.ts`: the Worker entry. It creates the MCP handler once with `createMcpHandler(createServer, { route: "/mcp" })` from `agents/mcp/server`, and `export default { fetch }` passes every request to it.
- `src/server.ts`: `createServer()`, the factory the handler calls on every request. It builds a new `McpServer` (MCP SDK v2, `@modelcontextprotocol/server`) and registers the tools, so nothing about a request is kept in module scope.
- `src/tools/greet.ts`, `src/tools/get-time.ts`: one tool each, with a Zod 4 input and output schema, a description written for the model, and annotations.
- `test/stateless.test.ts`: the concurrency test (see below).
- `wrangler.jsonc`: Worker name `learn-mcp-step-01`, `compatibility_date` 2026-12-09, no `nodejs_compat` flag.
- `.dev.vars.example`: empty on purpose. Step 01 has no variables or secrets.

The handler keeps the default `legacy: "stateless"` mode, so clients on the older protocol (with the `initialize` handshake, such as the MCP Inspector) still work, with a fresh server per request and no session.

## How to run it locally

From inside `step-01-hello-world/` in PowerShell:

```powershell
npm install
npm run dev
```

The server listens on http://127.0.0.1:8787/mcp. To inspect it, open a second window and run:

```powershell
npx @modelcontextprotocol/inspector
```

In the Inspector, choose **Streamable HTTP**, enter `http://127.0.0.1:8787/mcp`, click **Connect**, then **Tools** → **List Tools**.

## How to test it

```powershell
npm run typecheck
npm test
```

- `npm run typecheck` runs `wrangler types && tsc` (TypeScript 7, type-check only).
- `npm test` runs Vitest inside the Workers runtime through `@cloudflare/vitest-plugin`. It sends 20 concurrent `greet` calls, in both the 2026-07-28 protocol and the older protocol, and checks that each reply carries only its own name.
- I checked that the older-protocol test fails (17 of 20 requests returned HTTP 500) when `createServer()` returns one shared server, so the test catches that mistake.

## How to deploy it

```powershell
npx wrangler whoami
npm run deploy
```

Check with `whoami` that Wrangler uses the bootcamp Cloudflare account (sign in with `npx wrangler login` if not). The Worker publishes at `https://learn-mcp-step-01.ikramautomations.workers.dev`, and clients use that address plus `/mcp`.

## Evidence

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `npm run typecheck` | PASS |
| Tests | `npm test` | PASS (2 of 2) |
| Local tools | MCP Inspector CLI against http://127.0.0.1:8787/mcp | PASS: tools/list, greet, get_time, bad timezone, empty name |
| Live tools | MCP Inspector CLI against the live `/mcp` URL | PASS: tools/list, greet, get_time, bad timezone |
| Claude | Custom connector; the model called `greet` and `get_time` (`claude.png`) | PASS (tested by Ikram, 2026-12-10) |
| ChatGPT | Custom MCP server; the model called `greet` and listed both tools (`chatgpt.png`) | PASS (tested by Ikram, 2026-12-10) |

## Reflection

- **What I learned:** I learned how to deploy a remote server in practice, and what stack is actually needed for this step.
- **What was hard and how I got past it:** Understanding the file structure in GitHub and TypeScript grammar, because my background is in Python. I got past it by watching YouTube tutorials on Git and GitHub, from the basics to advanced topics, and a crash course on TypeScript to understand its grammar. Because I already have a programming background in Python, the concepts were easy for me to understand.
- **What I will learn next on my own:** TypeScript (beyond the basics).
