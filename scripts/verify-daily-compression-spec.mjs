import { readFile } from 'node:fs/promises';

const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
const registry = await readFile(new URL('../src/nodes/registry.ts', import.meta.url), 'utf8');
const cli = await readFile(new URL('../src/cli.ts', import.meta.url), 'utf8');

function sectionBetween(content, heading, nextHeading) {
  const start = content.indexOf(heading);
  if (start === -1) {
    throw new Error(`Missing section heading: ${heading}`);
  }

  const after = content.slice(start);
  const end = nextHeading ? after.indexOf(nextHeading) : -1;
  return end === -1 ? after : after.slice(0, end);
}

function requirePhrases(section, checks, label) {
  for (const [description, phrase] of checks) {
    if (!section.includes(phrase)) {
      throw new Error(`${label} is missing ${description}: ${phrase}`);
    }
  }
}

const dailySection = sectionBetween(readme, '## Session-scoped daily compression loop', '## Core boundary map');

requirePhrases(
  dailySection,
  [
    ['shipped command surface', 'pnpm neuro compress --session <sessionId>'],
    ['service ownership', 'src/core/daily-compression.ts'],
    ['separate cadence', 'separate cadence: run at most once per local day'],
    ['tick exclusion', 'must not run inside `pnpm neuro tick`'],
    ['runTick separation', 'not a prerequisite for `runTick()`'],
    ['non-blocking rule', 'must never block the realtime loop'],
    ['event-log input', 'data/sessions/<sessionId>/events.jsonl'],
    ['state input', 'data/sessions/<sessionId>/state.json'],
    ['dialogue input', 'data/sessions/<sessionId>/dialogue.jsonl'],
    ['generated digest path', 'data/sessions/<sessionId>/memories/daily/YYYY-MM-DD.md'],
    ['bounded digest shape', 'carried question'],
    ['bounded digest shape', 'dialogue residue'],
    ['bounded digest shape', 'notable stimuli'],
    ['retention purpose', 'reduce medium-term retrieval cost'],
    ['same-session reuse rule', 'memory-fragment` reuse the current session\'s daily digests'],
    ['no-events skip', 'skippedReason: "no-events"'],
    ['already-compressed skip', 'skippedReason: "already-compressed"'],
    ['ledger visibility', 'state.dailyCompression'],
    ['service verifier command', 'node scripts/verify-daily-compression-service.mjs'],
    ['runtime verifier command', 'node scripts/verify-daily-compression-runtime.mjs'],
    ['spec verifier command', 'node scripts/verify-daily-compression-spec.mjs'],
  ],
  'session-scoped daily compression README section',
);

if (!cli.includes("command('compress')") || !cli.includes('runDailyCompression')) {
  throw new Error('CLI no longer exposes the shipped compress command through the daily-compression service seam.');
}

for (const candidate of ['daily-compression', 'daily compression']) {
  if (registry.includes(`id: '${candidate}'`) || registry.includes(`id: "${candidate}"`)) {
    throw new Error(`Registry unexpectedly contains a dedicated daily-compression node: ${candidate}`);
  }
}

console.log(
  'Verified shipped daily compression docs cover the session-scoped command, once-per-local-day cadence, persisted inputs, bounded digest path/shape, same-session reuse rule, skip behavior, and verifier commands while the runtime registry still excludes a dedicated daily-compression node.',
);
