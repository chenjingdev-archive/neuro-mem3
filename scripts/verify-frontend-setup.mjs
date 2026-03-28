import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const cache = new Map();

async function read(relativePath) {
  if (!cache.has(relativePath)) {
    cache.set(relativePath, readFile(new URL(`../${relativePath}`, import.meta.url), 'utf8'));
  }

  return cache.get(relativePath);
}

async function expectContains(relativePath, label, tokens) {
  const content = await read(relativePath);

  for (const token of tokens) {
    if (!content.includes(token)) {
      throw new Error(`${relativePath} is missing ${label}: ${token}`);
    }
  }
}

async function expectAbsent(relativePath, label, tokens) {
  const content = await read(relativePath);

  for (const token of tokens) {
    if (content.includes(token)) {
      throw new Error(`${relativePath} still contains ${label}: ${token}`);
    }
  }
}

async function parseJson(relativePath) {
  const raw = await read(relativePath);

  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${relativePath} is not valid JSON.`);
  }
}

const sharedProtocolTokens = [
  'Use the existing MCP server named `neuro`.',
  'Keep one stable `sessionId` per visible multi-turn flow.',
  'Call `prepare` before any visible turns for that `sessionId`.',
  'Call `commit` for each visible `user` and `assistant` turn on that same `sessionId`.',
  'Reserve `inspect` for debug/parity with explicit `sessionId` plus target (`state` or `events`).',
  'Do not read runtime files directly from the host; use `inspect`, `pnpm neuro inspect state --session <sessionId>`, and `pnpm neuro inspect events --session <sessionId> -n 1` for parity.',
  '`sessionId` must not be blank.',
  '`sessionId` must not include surrounding whitespace.',
  '`sessionId` must not contain path separators or traversal tokens.',
  '`sessionId` must use only letters, numbers, hyphens, and underscores.',
  'Regex boundary: `/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/`',
];

for (const relativePath of ['AGENTS.md', 'CLAUDE.md', 'README.md']) {
  await expectContains(relativePath, 'shared session protocol tokens', sharedProtocolTokens);
}

await expectContains('AGENTS.md', 'Codex global config guidance', [
  '~/.codex/config.toml',
  '[mcp_servers.neuro]',
  'command = "node"',
  'args = ["/absolute/path/to/neuro-mem/dist/mcp/server.js"]',
  'cwd = "/absolute/path/to/neuro-mem"',
]);

await expectContains('README.md', 'Codex global config guidance', [
  '#### Codex global config',
  '~/.codex/config.toml',
  '[mcp_servers.neuro]',
  'command = "node"',
  'args = ["/absolute/path/to/neuro-mem/dist/mcp/server.js"]',
  'cwd = "/absolute/path/to/neuro-mem"',
]);

const claudeConfigTokens = [
  '"mcpServers": {',
  '"neuro": {',
  '"command": "node"',
  '"args": ["dist/mcp/server.js"]',
];

await expectContains('CLAUDE.md', 'Claude project config guidance', ['.mcp.json', ...claudeConfigTokens]);
await expectContains('README.md', 'Claude project config guidance', ['#### Claude Code project config', '.mcp.json', ...claudeConfigTokens]);

await expectContains('README.md', 'parity and troubleshooting guidance', [
  '#### Troubleshooting and parity',
  'node scripts/verify-frontend-setup.mjs',
  'node scripts/verify-codex-visible-flow.mjs',
  'Codex and Claude Code stay thin hosts over this existing `prepare` / `commit` / `inspect` seam; do not add frontend-specific runtime branches, tools, or storage paths.',
]);

await expectAbsent('AGENTS.md', 'direct runtime file guidance', ['state.json', 'events.jsonl', 'dialogue.jsonl', 'data/sessions/']);
await expectAbsent('CLAUDE.md', 'direct runtime file guidance', ['state.json', 'events.jsonl', 'dialogue.jsonl', 'data/sessions/']);

const claudeProjectConfig = await parseJson('.mcp.json');
assert.deepEqual(Object.keys(claudeProjectConfig).sort(), ['mcpServers']);
assert.equal(typeof claudeProjectConfig.mcpServers, 'object');
assert.ok(claudeProjectConfig.mcpServers && !Array.isArray(claudeProjectConfig.mcpServers), '.mcp.json mcpServers must be an object.');
assert.deepEqual(Object.keys(claudeProjectConfig.mcpServers).sort(), ['neuro']);
assert.deepEqual(Object.keys(claudeProjectConfig.mcpServers.neuro).sort(), ['args', 'command']);
assert.equal(claudeProjectConfig.mcpServers.neuro.command, 'node');
assert.deepEqual(claudeProjectConfig.mcpServers.neuro.args, ['dist/mcp/server.js']);

console.log(
  'Verified Codex and Claude host setup surfaces: shared session protocol docs, exact sessionId rules, Codex absolute-path+cwd guidance, Claude mcpServers wrapper shape, and no direct runtime-file host guidance.',
);
