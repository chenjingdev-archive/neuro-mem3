import { readFile } from 'node:fs/promises';

const [plan, requirements, readme, registry] = await Promise.all([
  readFile(new URL('../.gsd/milestones/M001/slices/S04/S04-PLAN.md', import.meta.url), 'utf8'),
  readFile(new URL('../.gsd/REQUIREMENTS.md', import.meta.url), 'utf8'),
  readFile(new URL('../README.md', import.meta.url), 'utf8'),
  readFile(new URL('../src/nodes/registry.ts', import.meta.url), 'utf8'),
]);

function requirePhrases(content, checks, label) {
  for (const [description, phrase] of checks) {
    if (!content.includes(phrase)) {
      throw new Error(`${label} is missing ${description}: ${phrase}`);
    }
  }
}

requirePhrases(
  plan,
  [
    ['the external-boundary task', 'Documented deferred weather/news/web-search boundaries with candidate-specific cache, provenance, and failure-state rules.'],
    ['the daily-compression deferment task', 'Defined daily compression as a separate once-per-day summarization loop outside the MVP tick path.'],
    ['the handoff task', 'Documented the post-M001 handoff order around M002 session isolation, verifier reuse, and deferred-boundary carry-forward.'],
  ],
  'S04 plan summary',
);

requirePhrases(
  requirements,
  [
    ['the weather cache-first contract', 'cache-first per normalized location'],
    ['the weather TTL', 'TTL 30 minutes'],
    ['the weather stale window', 'stale-read up to 6 hours'],
    ['the news cache-first contract', 'cache-first per curated source set or topic'],
    ['the web-search cache-first contract', 'cache-first per normalized query'],
    ['the low-frequency guard', 'low-frequency scheduler guards'],
  ],
  'REQUIREMENTS external rollout contract',
);

requirePhrases(
  readme,
  [
    ['the shipped weather section', '## External weather pilot'],
    ['the shipped weather statement', '`weather` is now the first shipped external node.'],
    ['the deferred-news/search statement', '`news` and `web search` remain deferred'],
    ['the weather service verifier', 'node scripts/verify-weather-service.mjs'],
    ['the weather runtime verifier', 'node scripts/verify-weather-runtime.mjs'],
  ],
  'README external docs',
);

if (!registry.includes("id: 'weather'")) {
  throw new Error('Registry must contain the shipped weather node.');
}

for (const deferredCandidate of ['news', 'web search']) {
  if (registry.includes(`id: '${deferredCandidate}'`)) {
    throw new Error(`Registry unexpectedly contains still-deferred external node: ${deferredCandidate}`);
  }
}

console.log('Verified the durable external rollout contract: S04 still records the original deferment intent, REQUIREMENTS still pins cache/stale/failure rules, README now documents shipped weather, and the runtime registry ships weather while keeping `news` and `web search` deferred.');
