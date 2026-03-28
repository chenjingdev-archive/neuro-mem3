import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const builtWeatherEntrypoint = path.join(repoRoot, 'dist', 'core', 'weather.js');
const builtPathsEntrypoint = path.join(repoRoot, 'dist', 'core', 'paths.js');
const builtWeatherStoreEntrypoint = path.join(repoRoot, 'dist', 'storage', 'weather-store.js');

await Promise.all([
  access(builtWeatherEntrypoint),
  access(builtPathsEntrypoint),
  access(builtWeatherStoreEntrypoint),
]).catch((error) => {
  throw new Error(`Missing built weather entrypoint. Run pnpm run build first. ${error instanceof Error ? error.message : String(error)}`);
});

const { configureWeatherLocation, readWeather } = await import(pathToFileURL(builtWeatherEntrypoint).href);
const { getRuntimePaths } = await import(pathToFileURL(builtPathsEntrypoint).href);
const { loadWeatherRecord } = await import(pathToFileURL(builtWeatherStoreEntrypoint).href);

async function createTempRoot() {
  return mkdtemp(path.join(os.tmpdir(), 'neuro-mem-weather-service-'));
}

function createMockServer() {
  let forecastMode = 'live';

  const server = http.createServer((req, res) => {
    if (!req.url) {
      res.writeHead(500).end(JSON.stringify({ error: true, reason: 'missing url' }));
      return;
    }

    const url = new URL(req.url, 'http://127.0.0.1');
    const originalHost = url.searchParams.get('__host');

    if (originalHost === 'geocoding-api.open-meteo.com' && url.pathname === '/v1/search') {
      const query = url.searchParams.get('name');
      if (query !== 'Seoul') {
        res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ results: [] }));
        return;
      }

      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        results: [
          {
            name: 'Seoul',
            latitude: 37.566,
            longitude: 126.9784,
            timezone: 'Asia/Seoul',
            country_code: 'KR',
            country: 'South Korea',
          },
        ],
      }));
      return;
    }

    if (originalHost === 'api.open-meteo.com' && url.pathname === '/v1/forecast') {
      if (forecastMode === 'fail') {
        res.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ error: true, reason: 'forecast unavailable' }));
        return;
      }

      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        latitude: 37.55,
        longitude: 127.0,
        timezone: 'Asia/Seoul',
        current: {
          time: 1774718100,
          temperature_2m: 3.9,
          weather_code: 1,
          wind_speed_10m: 2.9,
        },
      }));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: true, reason: `unexpected route ${url.pathname}` }));
  });

  return {
    server,
    setForecastMode(mode) {
      forecastMode = mode;
    },
  };
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(undefined);
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to determine mock weather server port.');
  }

  return address.port;
}

function createFetch(port) {
  return async (input, init) => {
    const upstream = new URL(String(input));
    const localUrl = new URL(`http://127.0.0.1:${port}${upstream.pathname}`);
    localUrl.search = upstream.search;
    localUrl.searchParams.set('__host', upstream.host);
    return fetch(localUrl, init);
  };
}

const fixtureRoots = [];
let success = false;
let server;

try {
  const rootDir = await createTempRoot();
  fixtureRoots.push(rootDir);

  const mock = createMockServer();
  server = mock.server;
  const port = await listen(server);
  const fetch = createFetch(port);

  const alphaPaths = getRuntimePaths('alpha', { rootDir });
  const betaPaths = getRuntimePaths('beta', { rootDir });

  const configured = await configureWeatherLocation(alphaPaths, { query: 'Seoul', fetch });
  const first = await readWeather(alphaPaths, {
    now: new Date('2026-03-29T00:10:00.000Z'),
    fetch,
  });

  mock.setForecastMode('fail');
  const second = await readWeather(alphaPaths, {
    now: new Date('2026-03-29T01:20:00.000Z'),
    fetch,
  });

  const [persistedAlpha, betaRecord] = await Promise.all([
    loadWeatherRecord(alphaPaths),
    loadWeatherRecord(betaPaths),
  ]);

  assert.equal(configured.config?.label, 'Seoul, South Korea');
  assert.equal(configured.snapshot, null);
  assert.equal(first.status, 'live');
  assert.equal(first.snapshot?.isStale, false);
  assert.match(first.snapshot?.summary ?? '', /open-meteo live/);
  assert.ok(first.snapshot?.normalizedLocation.includes(':asia/seoul'));

  assert.equal(second.status, 'stale-fallback');
  assert.equal(second.snapshot?.isStale, true);
  assert.match(second.snapshot?.summary ?? '', /open-meteo stale/);
  assert.match(second.error ?? '', /503/);

  assert.equal(persistedAlpha.config?.query, 'Seoul');
  assert.equal(persistedAlpha.snapshot?.isStale, true);
  assert.equal(persistedAlpha.metadata.lastSuccessAt, '2026-03-29T00:10:00.000Z');
  assert.equal(persistedAlpha.metadata.lastFailureAt, '2026-03-29T01:20:00.000Z');
  assert.match(persistedAlpha.metadata.failureReason ?? '', /503/);
  assert.ok(persistedAlpha.metadata.retryAfter);
  assert.equal(persistedAlpha.metadata.consecutiveFailures, 1);

  assert.equal(betaRecord.config, null);
  assert.equal(betaRecord.snapshot, null);
  await access(alphaPaths.weatherFile);
  await assert.rejects(access(betaPaths.weatherFile));

  success = true;
  console.log('Verified built weather service code configures one session through geocoding, writes one live Open-Meteo snapshot, falls back to one stale labeled snapshot after a mocked forecast failure, and keeps persisted metadata session-local.');
} finally {
  if (server) {
    await new Promise((resolve) => server.close(() => resolve(undefined)));
  }

  if (success) {
    for (const rootDir of fixtureRoots) {
      await rm(rootDir, { recursive: true, force: true });
    }
  } else {
    for (const rootDir of fixtureRoots) {
      console.error(`Preserved failing weather-service fixtures at ${rootDir}.`);
    }
  }
}
