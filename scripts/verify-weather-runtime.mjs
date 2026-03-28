import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const builtLoopEntrypoint = path.join(repoRoot, 'dist', 'core', 'loop.js');
const builtPathsEntrypoint = path.join(repoRoot, 'dist', 'core', 'paths.js');
const builtStateStoreEntrypoint = path.join(repoRoot, 'dist', 'storage', 'state-store.js');
const builtWeatherStoreEntrypoint = path.join(repoRoot, 'dist', 'storage', 'weather-store.js');

await Promise.all([
  access(builtLoopEntrypoint),
  access(builtPathsEntrypoint),
  access(builtStateStoreEntrypoint),
  access(builtWeatherStoreEntrypoint),
]).catch((error) => {
  throw new Error(`Missing built weather-runtime entrypoint. Run pnpm run build first. ${error instanceof Error ? error.message : String(error)}`);
});

const { runTickForSession } = await import(pathToFileURL(builtLoopEntrypoint).href);
const { getRuntimePaths } = await import(pathToFileURL(builtPathsEntrypoint).href);
const { saveState } = await import(pathToFileURL(builtStateStoreEntrypoint).href);
const { saveWeatherRecord, loadWeatherRecord } = await import(pathToFileURL(builtWeatherStoreEntrypoint).href);

async function createTempRoot() {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-weather-runtime-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');
  return rootDir;
}

function createState(overrides = {}) {
  return {
    lastTickAt: '2026-03-28T00:00:00.000Z',
    tickCount: 0,
    activeTopic: '  ',
    recentNodes: [],
    recentSensorRuns: [],
    workspaceSnapshot: {
      changedFiles: [],
      untrackedFiles: [],
      lastObservedAt: null,
    },
    dailyCompression: {
      lastCompressedLocalDay: null,
      lastCompressedAt: null,
      lastDigestRelativePath: null,
    },
    selfState: {
      verbosityTrend: 'stable',
      repetitionLevel: 'low',
      externalStimulusDebt: 'high',
    },
    ...overrides,
  };
}

function createForecastServer() {
  let mode = 'live';
  let requests = 0;

  const server = http.createServer((req, res) => {
    requests += 1;

    if (mode === 'fail') {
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
  });

  return {
    server,
    get requests() {
      return requests;
    },
    setMode(nextMode) {
      mode = nextMode;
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
    throw new Error('Failed to determine forecast server port.');
  }

  return address.port;
}

const fixtureRoots = [];
let success = false;
let previousForecastUrl;
let forecastServer;

try {
  const rootDir = await createTempRoot();
  fixtureRoots.push(rootDir);

  const forecast = createForecastServer();
  forecastServer = forecast.server;
  const port = await listen(forecast.server);
  previousForecastUrl = process.env.NEURO_MEM_WEATHER_FORECAST_URL;
  process.env.NEURO_MEM_WEATHER_FORECAST_URL = `http://127.0.0.1:${port}/v1/forecast`;

  const alphaPaths = getRuntimePaths('alpha', { rootDir });
  const betaPaths = getRuntimePaths('beta', { rootDir });

  await saveState(alphaPaths, createState());
  await saveWeatherRecord(alphaPaths, {
    config: {
      label: 'Seoul, South Korea',
      latitude: 37.5665,
      longitude: 126.978,
      timezone: 'Asia/Seoul',
      countryCode: 'KR',
      query: 'Seoul',
    },
    snapshot: null,
    metadata: {
      lastSuccessAt: null,
      lastFailureAt: null,
      failureReason: null,
      retryAfter: null,
      consecutiveFailures: 0,
    },
  });
  await saveState(betaPaths, createState());

  const first = await runTickForSession({
    paths: alphaPaths,
    state: createState(),
    dialogue: [],
    now: new Date('2026-03-29T00:10:00.000Z'),
  });

  forecast.setMode('fail');
  const second = await runTickForSession({
    paths: alphaPaths,
    state: {
      ...first.state,
      recentNodes: [],
      recentSensorRuns: [],
      selfState: {
        ...first.state.selfState,
        externalStimulusDebt: 'high',
      },
    },
    dialogue: [],
    now: new Date('2026-03-29T03:20:00.000Z'),
  });

  const third = await runTickForSession({
    paths: alphaPaths,
    state: {
      ...second.state,
      recentNodes: [],
      recentSensorRuns: [],
      selfState: {
        ...second.state.selfState,
        externalStimulusDebt: 'high',
      },
    },
    dialogue: [],
    now: new Date('2026-03-29T03:25:00.000Z'),
  });

  const beta = await runTickForSession({
    paths: betaPaths,
    state: createState(),
    dialogue: [],
    now: new Date('2026-03-29T00:10:00.000Z'),
  });

  const persistedAlpha = await loadWeatherRecord(alphaPaths);

  assert.ok(first.stimuli.some((stimulus) => stimulus.nodeId === 'weather' && stimulus.costTier === 'external'));
  assert.match(first.stimuli.find((stimulus) => stimulus.nodeId === 'weather')?.rawValue ?? '', /open-meteo live/);
  assert.equal(first.state.selfState.externalStimulusDebt, 'low');

  assert.ok(second.stimuli.some((stimulus) => stimulus.nodeId === 'weather'));
  assert.match(second.stimuli.find((stimulus) => stimulus.nodeId === 'weather')?.rawValue ?? '', /open-meteo stale/);
  assert.ok(third.stimuli.some((stimulus) => stimulus.nodeId === 'weather'));
  assert.match(third.stimuli.find((stimulus) => stimulus.nodeId === 'weather')?.rawValue ?? '', /open-meteo stale/);
  assert.equal(forecast.requests, 2);

  assert.ok(!beta.stimuli.some((stimulus) => stimulus.nodeId === 'weather'));
  assert.ok(!beta.state.recentSensorRuns.some((record) => record.sensorId === 'weather'));

  assert.equal(persistedAlpha.snapshot?.isStale, true);
  assert.equal(persistedAlpha.metadata.lastSuccessAt, '2026-03-29T00:10:00.000Z');
  assert.equal(persistedAlpha.metadata.lastFailureAt, '2026-03-29T03:20:00.000Z');
  assert.match(persistedAlpha.metadata.failureReason ?? '', /503/);
  assert.ok(persistedAlpha.metadata.retryAfter);

  success = true;
  console.log('Verified built weather runtime code emits one bounded configured weather stimulus, reuses one stale snapshot after a failed fetch, respects retry cooldown without another network call, and skips unconfigured sessions cleanly.');
} finally {
  if (forecastServer) {
    await new Promise((resolve) => forecastServer.close(() => resolve(undefined)));
  }

  if (previousForecastUrl === undefined) {
    delete process.env.NEURO_MEM_WEATHER_FORECAST_URL;
  } else if (previousForecastUrl !== undefined) {
    process.env.NEURO_MEM_WEATHER_FORECAST_URL = previousForecastUrl;
  }

  if (success) {
    for (const rootDir of fixtureRoots) {
      await rm(rootDir, { recursive: true, force: true });
    }
  } else {
    for (const rootDir of fixtureRoots) {
      console.error(`Preserved failing weather-runtime fixtures at ${rootDir}.`);
    }
  }
}
