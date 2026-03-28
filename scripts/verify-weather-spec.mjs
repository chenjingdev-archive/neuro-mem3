import { readFile } from 'node:fs/promises';

const read = (relativePath) => readFile(new URL(`../${relativePath}`, import.meta.url), 'utf8');

function sectionBetween(content, heading, nextHeading) {
  const start = content.indexOf(heading);
  if (start === -1) {
    throw new Error(`Missing section heading: ${heading}`);
  }

  const after = content.slice(start);
  const end = nextHeading ? after.indexOf(nextHeading) : -1;
  return end === -1 ? after : after.slice(0, end);
}

function requirePhrases(content, checks, label) {
  for (const [description, phrase] of checks) {
    if (!content.includes(phrase)) {
      throw new Error(`${label} is missing ${description}: ${phrase}`);
    }
  }
}

const [readme, registry, weatherCore] = await Promise.all([
  read('README.md'),
  read('src/nodes/registry.ts'),
  read('src/core/weather.ts'),
]);

const weatherSection = sectionBetween(readme, '## External weather pilot', '## Session-scoped daily compression loop');

requirePhrases(
  weatherSection,
  [
    ['the shipped-weather statement', '`weather` is now the first shipped external node.' ],
    ['the deferred-news/search statement', '`news` and `web search` remain deferred until the shared external rollout contract is proven further.' ],
    ['the weather subsection heading', '### `weather`'],
    ['the configure command', 'pnpm neuro weather set --session <sessionId> "<location...>"'],
    ['the inspect command', 'pnpm neuro inspect weather --session <sessionId>'],
    ['the persisted weather path', 'data/sessions/<sessionId>/external/weather.json'],
    ['the fresh TTL', 'fresh TTL: 30 minutes'],
    ['the stale-read window', 'stale-read window: up to 6 hours'],
    ['the failure cooldown', 'failure cooldown: 30 minutes'],
    ['the persisted failure metadata', 'lastSuccessAt`, `lastFailureAt`, `failureReason`, `retryAfter`, `consecutiveFailures`'],
    ['the scheduler debt gate', 'selfState.externalStimulusDebt'],
    ['the one-expensive-stimulus rule', 'the loop emits at most one non-instant stimulus across medium/external tiers per tick'],
    ['the service verifier', 'node scripts/verify-weather-service.mjs'],
    ['the runtime verifier', 'node scripts/verify-weather-runtime.mjs'],
    ['the spec verifier', 'node scripts/verify-weather-spec.mjs'],
  ],
  'README weather section',
);

requirePhrases(
  registry,
  [
    ['the weather sensor import', 'weatherSensor'],
    ['the weather node id', "id: 'weather'"],
    ['the weather stimulus prefix', '날씨 감지:'],
  ],
  'node registry',
);

requirePhrases(
  weatherCore,
  [
    ['the fresh TTL constant', 'export const WEATHER_TTL_MINUTES = 30;'],
    ['the stale window constant', 'export const WEATHER_STALE_WINDOW_MINUTES = 6 * 60;'],
    ['the cooldown constant', 'export const WEATHER_FAILURE_COOLDOWN_MINUTES = 30;'],
    ['the geocoding override hook', 'NEURO_MEM_WEATHER_GEOCODING_URL'],
    ['the forecast override hook', 'NEURO_MEM_WEATHER_FORECAST_URL'],
    ['the configure helper', 'export async function configureWeatherLocation'],
    ['the read helper', 'export async function readWeather'],
  ],
  'weather core service',
);

console.log('Verified README weather docs, runtime registry, and weather core constants all match the shipped cache-first weather pilot while `news` and `web search` stay deferred.');
