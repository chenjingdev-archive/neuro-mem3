import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const planPath = process.argv[2]
  ? resolve(process.cwd(), process.argv[2])
  : new URL('../.gsd/milestones/M001/slices/S02/S02-PLAN.md', import.meta.url);

const plan = await readFile(planPath, 'utf8');
const registry = await readFile(new URL('../src/nodes/registry.ts', import.meta.url), 'utf8');

const requiredHeadings = [
  '## Cadence matrix',
  '## Scheduler contract',
  '## External sensor boundary contract',
];

const expectedHeaders = [
  'Node',
  'Runtime status',
  'Source / boundary',
  'Cadence / interval',
  'Cost tier',
  'Cache / stale handling',
  'Miss / fallback',
];

const expectedRows = [
  'time',
  'recent-dialogue',
  'random-word',
  'introspection',
  'memory-fragment',
  'workspace-change',
  'weather',
  'news',
  'question-gen',
  'silence',
];

const shippedRows = new Set(['time', 'recent-dialogue', 'random-word', 'introspection', 'silence']);
const plannedRows = new Set(['memory-fragment', 'workspace-change', 'weather', 'news', 'question-gen']);

function requirePhrases(content, checks, label) {
  for (const [description, phrase] of checks) {
    if (!content.includes(phrase)) {
      throw new Error(`${label} is missing ${description}: ${phrase}`);
    }
  }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function headingIndex(content, heading) {
  const match = new RegExp(`^${escapeRegExp(heading)}\\s*$`, 'm').exec(content);
  return match ? match.index : -1;
}

function sectionBetween(content, heading, nextHeading) {
  const start = headingIndex(content, heading);
  if (start === -1) {
    throw new Error(`Missing required section heading: ${heading}`);
  }

  const after = content.slice(start);

  if (!nextHeading) {
    return after;
  }

  const relativeEnd = headingIndex(after.slice(heading.length), nextHeading);
  if (relativeEnd === -1) {
    return after;
  }

  return after.slice(0, heading.length + relativeEnd);
}

function splitRow(line) {
  return line
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim());
}

function unwrapCode(text) {
  return text.replace(/^`/, '').replace(/`$/, '');
}

for (const heading of requiredHeadings) {
  if (headingIndex(plan, heading) === -1) {
    throw new Error(`Missing required section heading: ${heading}`);
  }
}

const cadenceSection = sectionBetween(plan, '## Cadence matrix', '## Scheduler contract');
const schedulerSection = sectionBetween(plan, '## Scheduler contract', '## External sensor boundary contract');
const externalSection = sectionBetween(plan, '## External sensor boundary contract', '## Verification');

const tableLines = cadenceSection
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line.startsWith('|'));

if (tableLines.length < 3) {
  throw new Error('Cadence matrix must contain a markdown table with header, separator, and rows.');
}

const headers = splitRow(tableLines[0]);
if (headers.length !== expectedHeaders.length || headers.some((value, index) => value !== expectedHeaders[index])) {
  throw new Error(`Cadence matrix headers changed. Expected: ${expectedHeaders.join(' | ')}`);
}

const rowLines = tableLines.slice(2);
const rows = rowLines.map((line) => splitRow(line));

for (const [index, cells] of rows.entries()) {
  if (cells.length !== expectedHeaders.length) {
    throw new Error(`Cadence matrix row ${index + 1} does not have ${expectedHeaders.length} cells.`);
  }
}

const rowIds = rows.map((cells) => unwrapCode(cells[0]));
const missingRows = expectedRows.filter((row) => !rowIds.includes(row));
const extraRows = rowIds.filter((row) => !expectedRows.includes(row));
const duplicateRows = rowIds.filter((row, index) => rowIds.indexOf(row) !== index);

if (missingRows.length) {
  throw new Error(`Cadence matrix is missing required row(s): ${missingRows.join(', ')}`);
}

if (extraRows.length) {
  throw new Error(`Cadence matrix has unexpected row(s): ${extraRows.join(', ')}`);
}

if (duplicateRows.length) {
  throw new Error(`Cadence matrix has duplicate row(s): ${[...new Set(duplicateRows)].join(', ')}`);
}

if (rowIds.length !== expectedRows.length) {
  throw new Error(`Cadence matrix must contain exactly ${expectedRows.length} rows; found ${rowIds.length}.`);
}

if (rowIds.includes('web search')) {
  throw new Error('Cadence matrix must not include a `web search` row.');
}

for (const cells of rows) {
  const rowId = unwrapCode(cells[0]);
  const runtimeStatus = cells[1];

  if (shippedRows.has(rowId) && !runtimeStatus.includes('Shipped now in `src/nodes/registry.ts`')) {
    throw new Error(`Cadence row ${rowId} must stay marked as shipped in src/nodes/registry.ts.`);
  }

  if (plannedRows.has(rowId) && !runtimeStatus.includes('Planned only — not shipped in `src/nodes/registry.ts`')) {
    throw new Error(`Cadence row ${rowId} must stay marked as planned-only, not shipped in src/nodes/registry.ts.`);
  }
}

requirePhrases(
  cadenceSection,
  [
    ['the shipped-vs-planned note', 'planning policy, not runnable registry entries'],
    ['the current registry boundary', '`src/nodes/registry.ts` currently ships only `time`, `recent-dialogue`, `random-word`, `introspection`, and `silence`'],
    ['the excluded web-search note', '`web search` stays deferred to S04 and is intentionally excluded from this 10-row matrix'],
  ],
  'Cadence matrix section',
);

requirePhrases(
  schedulerSection,
  [
    ['the `lastTickAt` state rule', '`lastTickAt` keeps the one-minute minimum gap and anchors every future cadence comparison'],
    ['the `recentSensorRuns` state rule', '`recentSensorRuns` is the place to enforce future medium/external minimum intervals and low-frequency guards instead of re-adding ad-hoc counters elsewhere'],
    ['the `recentNodes` state rule', '`recentNodes` is the repetition guard: planned nodes should not repeat the same medium/external stimulus when the last few ticks already carried it'],
    ['the `activeTopic` state rule', '`activeTopic` is the main eligibility signal for `memory-fragment` and `question-gen`; if the topic is empty or weak, those nodes should usually skip'],
    ['the `selfState.externalStimulusDebt` state rule', '`selfState.externalStimulusDebt` is the future budget-pressure signal for external sensors; low debt means stay local, higher debt may later justify checking cache-first external inputs'],
    ['the one-minute silence rule', 'If less than one minute has elapsed since `lastTickAt`, choose only `silence`'],
    ['the shipped baseline cadence', 'the shipped baseline emits `time` + `recent-dialogue` + (`introspection` on even ticks, else `random-word`)'],
    ['deliberate silence language', 'Deliberate `silence` is valid emitted state, not a sensor failure'],
    ['on-purpose silence fallback language', 'emit `silence` on purpose'],
    ['the explicit external skip note', 'must stay skipped in M001'],
  ],
  'Scheduler contract',
);

requirePhrases(
  externalSection,
  [
    ['the local-only registry note', 'M001 still ships a local-only registry in `src/nodes/registry.ts`'],
    ['the explicit external skip phrase', 'explicit external skip behavior'],
    ['the cache-first deferment note', 'cache-first and low-frequency per `DFR001`'],
    ['the web-search exclusion note', '`web search` belongs in the S04 deferred external-sensor research notes, not in this 10-row cadence matrix'],
    ['the silence fallback note', 'fall back to deliberate `silence`'],
  ],
  'External sensor boundary contract',
);

for (const nodeId of shippedRows) {
  if (!registry.includes(`id: '${nodeId}'`)) {
    throw new Error(`Registry is missing shipped node required by the S02 cadence contract: ${nodeId}`);
  }
}

for (const nodeId of plannedRows) {
  if (registry.includes(`id: '${nodeId}'`)) {
    throw new Error(`Registry unexpectedly contains planned-only node from the S02 cadence contract: ${nodeId}`);
  }
}

console.log(
  'Verified S02 cadence plan headings, exact 10-row matrix, scheduler state references, deliberate silence language, shipped-vs-planned registry boundary, and explicit exclusion of `web search` from the S02 matrix.',
);
