import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getRuntimePaths } from '../src/core/paths.js';
import type { WeatherStoreRecord } from '../src/core/types.js';
import { loadWeatherRecord, saveWeatherRecord } from '../src/storage/weather-store.js';

async function createTempRoot(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'neuro-mem-weather-store-'));
}

function createWeatherRecord(overrides: Partial<WeatherStoreRecord> = {}): WeatherStoreRecord {
  return {
    config: {
      label: 'Seoul',
      latitude: 37.5665,
      longitude: 126.978,
      timezone: 'Asia/Seoul',
      countryCode: 'KR',
      query: 'Seoul',
    },
    snapshot: {
      provider: 'open-meteo',
      normalizedLocation: 'seoul:37.5665,126.978:asia/seoul',
      label: 'Seoul',
      latitude: 37.5665,
      longitude: 126.978,
      timezone: 'Asia/Seoul',
      observedAt: '2026-03-29T09:00:00.000Z',
      retrievedAt: '2026-03-29T09:01:00.000Z',
      isStale: false,
      summary: '서울 현재 11°C, 흐림, 북동풍 9km/h',
      temperatureC: 11,
      weatherCode: 3,
      windSpeedKph: 9,
    },
    metadata: {
      lastSuccessAt: '2026-03-29T09:01:00.000Z',
      lastFailureAt: null,
      failureReason: null,
      retryAfter: null,
      consecutiveFailures: 0,
    },
    ...overrides,
  };
}

test('session weather paths stay isolated per session', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const alphaPaths = getRuntimePaths('alpha', { rootDir });
  const betaPaths = getRuntimePaths('beta', { rootDir });

  assert.notEqual(alphaPaths.sessionExternalDir, betaPaths.sessionExternalDir);
  assert.notEqual(alphaPaths.weatherFile, betaPaths.weatherFile);
  assert.match(alphaPaths.weatherFile, /data[\/]sessions[\/]alpha[\/]external[\/]weather\.json$/);
  assert.match(betaPaths.weatherFile, /data[\/]sessions[\/]beta[\/]external[\/]weather\.json$/);
});

test('weather store persists one session\'s config, snapshot, and failure metadata without leaking to another session', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const alphaPaths = getRuntimePaths('alpha', { rootDir });
  const betaPaths = getRuntimePaths('beta', { rootDir });
  const record = createWeatherRecord();

  await saveWeatherRecord(alphaPaths, record);
  const alphaLoaded = await loadWeatherRecord(alphaPaths);
  const betaLoaded = await loadWeatherRecord(betaPaths);

  assert.equal(alphaLoaded.config?.label, 'Seoul');
  assert.equal(alphaLoaded.snapshot?.provider, 'open-meteo');
  assert.equal(alphaLoaded.metadata.consecutiveFailures, 0);
  assert.equal(betaLoaded.config, null);
  assert.equal(betaLoaded.snapshot, null);
  assert.equal(betaLoaded.metadata.lastSuccessAt, null);
  await access(alphaPaths.weatherFile);
  await assert.rejects(access(betaPaths.weatherFile));
});

test('weather store can persist failure metadata without a snapshot', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('alpha', { rootDir });
  await saveWeatherRecord(paths, createWeatherRecord({
    snapshot: null,
    metadata: {
      lastSuccessAt: null,
      lastFailureAt: '2026-03-29T09:02:00.000Z',
      failureReason: 'fetch failed: ECONNRESET',
      retryAfter: '2026-03-29T09:32:00.000Z',
      consecutiveFailures: 2,
    },
  }));

  const loaded = await loadWeatherRecord(paths);
  assert.equal(loaded.snapshot, null);
  assert.equal(loaded.metadata.failureReason, 'fetch failed: ECONNRESET');
  assert.equal(loaded.metadata.retryAfter, '2026-03-29T09:32:00.000Z');
  assert.equal(loaded.metadata.consecutiveFailures, 2);
});
