import { readFile } from 'node:fs/promises';

const plan = await readFile(new URL('../.gsd/milestones/M001/slices/S04/S04-PLAN.md', import.meta.url), 'utf8');
const registry = await readFile(new URL('../src/nodes/registry.ts', import.meta.url), 'utf8');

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

const dailySection = sectionBetween(plan, '## Deferred daily compression loop');

requirePhrases(
  dailySection,
  [
    ['daily summarization framing', 'future daily summarization loop'],
    ['separate cadence', 'separate cadence: run at most once per local day'],
    ['once-per-day rule', 'once per local day'],
    ['event-log input', 'data/events.jsonl'],
    ['state snapshot input', 'data/state.json'],
    ['dialogue carry-forward input', 'data/dialogue.jsonl'],
    ['generated digest path', 'data/memories/daily/YYYY-MM-DD.md'],
    ['retention purpose heading', '### Retention purpose'],
    ['retention purpose statement', 'retention purpose: reduce medium-term retrieval cost'],
    ['tick exclusion', 'must not run inside `pnpm neuro tick`'],
    ['runTick separation', 'not a prerequisite for `runTick()`'],
    ['non-blocking rule', 'must never block the realtime loop'],
    ['verification command', 'node scripts/verify-daily-compression-spec.mjs'],
  ],
  'daily compression section',
);

for (const candidate of ['daily-compression', 'daily compression']) {
  if (registry.includes(`id: '${candidate}'`) || registry.includes(`id: "${candidate}"`)) {
    throw new Error(`Registry unexpectedly contains deferred daily compression node: ${candidate}`);
  }
}

console.log(
  'Verified S04 daily compression notes keep summarization on a separate once-per-day cadence with concrete inputs, bounded daily output, retention purpose, explicit hot-loop separation, and no shipped daily-compression node in the runtime registry.',
);
