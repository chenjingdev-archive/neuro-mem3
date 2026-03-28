import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runTickForSession } from '../src/core/loop.js';
import { getRuntimePaths } from '../src/core/paths.js';
import type { RuntimeState, WeatherStoreRecord } from '../src/core/types.js';
import { loadWeatherRecord, saveWeatherRecord } from '../src/storage/weather-store.js';

async function createTempRoot(): Promise<string> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'neuro-mem-weather-runtime-'));
  await mkdir(path.join(rootDir, 'data', 'memories'), { recursive: true });
  await writeFile(path.join(rootDir, 'data', 'words.txt'), 'orbit\nthread\nbridge\n', 'utf8');
  return rootDir;
}

function createState(overrides: Partial<RuntimeState> = {}): RuntimeState {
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
      externalStimulusDebt: 'medium',
    },
    ...overrides,
  };
}

function createWeatherRecord(overrides: Partial<WeatherStoreRecord> = {}): WeatherStoreRecord {
  return {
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
    ...overrides,
  };
}

function createForecastServer() {
  let mode: 'live' | 'fail' = 'live';
  let requests = 0;

  const server = http.createServer((req, res) => {
    requests += 1;
    if (!req.url) {
      res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: true, reason: 'missing url' }));
      return;
    }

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
    setMode(nextMode: 'live' | 'fail') {
      mode = nextMode;
    },
  };
}

async function listen(server: http.Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to determine forecast server port.');
  }

  return address.port;
}

async function withForecastUrl<T>(url: string, run: () => Promise<T>): Promise<T> {
  const previous = process.env.NEURO_MEM_WEATHER_FORECAST_URL;
  process.env.NEURO_MEM_WEATHER_FORECAST_URL = url;

  try {
    return await run();
  } finally {
    if (previous === undefined) {
      delete process.env.NEURO_MEM_WEATHER_FORECAST_URL;
    } else {
      process.env.NEURO_MEM_WEATHER_FORECAST_URL = previous;
    }
  }
}

test('runTickForSession can emit one bounded weather stimulus for a configured session and reset external debt', async (t) => {
  const rootDir = await createTempRoot();
  const forecast = createForecastServer();
  const port = await listen(forecast.server);

  t.after(async () => {
    await new Promise<void>((resolve) => forecast.server.close(() => resolve()));
    await rm(rootDir, { recursive: true, force: true });
  });

  const paths = getRuntimePaths('alpha', { rootDir });
  await saveWeatherRecord(paths, createWeatherRecord());

  await withForecastUrl(`http://127.0.0.1:${port}/v1/forecast`, async () => {
    const event = await runTickForSession({
      paths,
      state: createState(),
      dialogue: [],
      now: new Date('2026-03-29T00:10:00.000Z'),
    });

    const weatherStimulus = event.stimuli.find((stimulus) => stimulus.nodeId === 'weather');
    assert.ok(weatherStimulus, 'expected configured weather to emit one external stimulus');
    assert.equal(weatherStimulus?.costTier, 'external');
    assert.match(weatherStimulus?.rawValue ?? '', /open-meteo live/);
    assert.match(weatherStimulus?.stimulus ?? '', /^날씨 감지: /);
    assert.equal(forecast.requests, 1);
    assert.ok(event.state.recentSensorRuns.some((record) => record.sensorId === 'weather'));
    assert.equal(event.state.selfState.externalStimulusDebt, 'low');
  });
});

test('runTickForSession skips weather cleanly for an unconfigured session without recording a weather sensor run', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('alpha', { rootDir });
  const event = await runTickForSession({
    paths,
    state: createState({
      selfState: {
        verbosityTrend: 'stable',
        repetitionLevel: 'low',
        externalStimulusDebt: 'high',
      },
    }),
    dialogue: [],
    now: new Date('2026-03-29T00:10:00.000Z'),
  });

  assert.ok(!event.chosenNodeIds.includes('weather'));
  assert.ok(!event.stimuli.some((stimulus) => stimulus.nodeId === 'weather'));
  assert.ok(!event.state.recentSensorRuns.some((record) => record.sensorId === 'weather'));
  assert.equal(event.state.selfState.externalStimulusDebt, 'high');
});

test('runTickForSession reuses one stale weather snapshot after a failed fetch and then respects retry cooldown without a new network call', async (t) => {
  const rootDir = await createTempRoot();
  const forecast = createForecastServer();
  const port = await listen(forecast.server);

  t.after(async () => {
    await new Promise<void>((resolve) => forecast.server.close(() => resolve()));
    await rm(rootDir, { recursive: true, force: true });
  });

  const paths = getRuntimePaths('alpha', { rootDir });
  await saveWeatherRecord(paths, createWeatherRecord());

  await withForecastUrl(`http://127.0.0.1:${port}/v1/forecast`, async () => {
    const first = await runTickForSession({
      paths,
      state: createState({
        selfState: {
          verbosityTrend: 'stable',
          repetitionLevel: 'low',
          externalStimulusDebt: 'high',
        },
      }),
      dialogue: [],
      now: new Date('2026-03-29T00:10:00.000Z'),
    });

    forecast.setMode('fail');

    const second = await runTickForSession({
      paths,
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
      paths,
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

    const persisted = await loadWeatherRecord(paths);
    const secondWeather = second.stimuli.find((stimulus) => stimulus.nodeId === 'weather');
    const thirdWeather = third.stimuli.find((stimulus) => stimulus.nodeId === 'weather');

    assert.equal(forecast.requests, 2);
    assert.match(secondWeather?.rawValue ?? '', /open-meteo stale/);
    assert.match(thirdWeather?.rawValue ?? '', /open-meteo stale/);
    assert.equal(persisted.snapshot?.isStale, true);
    assert.equal(persisted.metadata.lastSuccessAt, '2026-03-29T00:10:00.000Z');
    assert.equal(persisted.metadata.lastFailureAt, '2026-03-29T03:20:00.000Z');
    assert.match(persisted.metadata.failureReason ?? '', /503/);
    assert.ok(persisted.metadata.retryAfter);
    assert.equal(persisted.metadata.consecutiveFailures, 1);
  });
});
