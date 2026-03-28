# Claude Code host protocol for neuro-mem

Use the existing MCP server named `neuro`.
Keep Claude Code thin over the shipped backend seam.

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

## Claude Code project MCP config

This repo ships the project-local Claude Code wrapper in `.mcp.json`:

```json
{
  "mcpServers": {
    "neuro": {
      "command": "node",
      "args": ["dist/mcp/server.js"]
    }
  }
}
```

- Keep the top-level `mcpServers` wrapper.
- Keep `args` exactly `["dist/mcp/server.js"]`.
- Do not set `NEURO_MEM_ROOT_DIR` for normal repo-local usage.
- Run `pnpm run build` after TypeScript changes so `dist/mcp/server.js` stays current.
