# Codex host protocol for neuro-mem

Use the existing MCP server named `neuro`.
Keep Codex thin over the shipped backend seam.

## Stable session protocol

- Use the existing MCP server named `neuro`.
- Keep one stable `sessionId` per visible multi-turn flow.
- Call `prepare` before any visible turns for that `sessionId`.
- Call `commit` for each visible `user` and `assistant` turn on that same `sessionId`.
- Reserve `inspect` for debug/parity with explicit `sessionId` plus target (`state` or `events`).
- Do not read runtime files directly from the host; use `inspect`, `pnpm neuro inspect state --session <sessionId>`, and `pnpm neuro inspect events --session <sessionId> -n 1` for parity.

## `sessionId` validity rules

Copy the source-of-truth rules from `src/core/paths.ts::validateSessionId()` exactly:

- `sessionId` must not be blank.
- `sessionId` must not include surrounding whitespace.
- `sessionId` must not contain path separators or traversal tokens.
- `sessionId` must use only letters, numbers, hyphens, and underscores.
- Regex boundary: `/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/`

## Codex global MCP config

Add the server to `~/.codex/config.toml` with an absolute built entrypoint path plus repo `cwd`:

```toml
[mcp_servers.neuro]
command = "node"
args = ["/absolute/path/to/neuro-mem/dist/mcp/server.js"]
cwd = "/absolute/path/to/neuro-mem"
```

- Keep the entrypoint absolute because the global Codex config does not live in this repo.
- Run `pnpm run build` after TypeScript changes so `dist/mcp/server.js` stays current.
- When parity drifts, compare host results against `pnpm neuro inspect state --session <sessionId>` and `pnpm neuro inspect events --session <sessionId> -n 1`.
