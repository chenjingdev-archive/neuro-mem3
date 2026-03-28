import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getRuntimePaths } from '../src/core/paths.js';
import {
  WEATHER_FAILURE_COOLDOWN_MINUTES,
  configureWeatherLocation,
  readWeather,
  resolveWeatherLocation,
  type WeatherFetch,
} from '../src/core/weather.js';
import type { WeatherConfig, WeatherStoreRecord } from '../src/core/types.js';
import { loadWeatherRecord, saveWeatherRecord } from '../src/storage/weather-store.js';

async function createTempRoot(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'neuro-mem-weather-service-'));
}

function createJsonResponse(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return payload;
    },
    async text() {
      return JSON.stringify(payload);
    },
  };
}

function createWeatherConfig(overrides: Partial<WeatherConfig> = {}): WeatherConfig {
  return {
    label: 'Seoul, South Korea',
    latitude: 37.5665,
    longitude: 126.978,
    timezone: 'Asia/Seoul',
    countryCode: 'KR',
    query: 'Seoul',
    ...overrides,
  };
}

function createWeatherRecord(overrides: Partial<WeatherStoreRecord> = {}): WeatherStoreRecord {
  return {
    config: createWeatherConfig(),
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

test('resolveWeatherLocation normalizes the first Open-Meteo geocoding hit into config shape', async () => {
  const calls: string[] = [];
  const fetch: WeatherFetch = async (input) => {
    calls.push(String(input));
    return createJsonResponse({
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
    });
  };

  const config = await resolveWeatherLocation({ query: '  Seoul ', countryCode: 'kr' }, { fetch });

  assert.equal(calls.length, 1);
  assert.match(calls[0] ?? '', /geocoding-api\.open-meteo\.com/);
  assert.match(calls[0] ?? '', /name=Seoul/);
  assert.match(calls[0] ?? '', /countryCode=KR/);
  assert.equal(config.label, 'Seoul, South Korea');
  assert.equal(config.latitude, 37.566);
  assert.equal(config.longitude, 126.9784);
  assert.equal(config.timezone, 'Asia/Seoul');
  assert.equal(config.countryCode, 'KR');
  assert.equal(config.query, 'Seoul');
});

test('configureWeatherLocation saves normalized config and clears stale state when the location changes', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('alpha', { rootDir });
  await saveWeatherRecord(paths, createWeatherRecord({
    snapshot: {
      provider: 'open-meteo',
      normalizedLocation: '37.5665,126.9780:asia/seoul',
      label: 'Old Seoul',
      latitude: 37.5665,
      longitude: 126.978,
      timezone: 'Asia/Seoul',
      observedAt: '2026-03-29T00:00:00.000Z',
      retrievedAt: '2026-03-29T00:01:00.000Z',
      isStale: false,
      summary: 'Old weather summary [open-meteo live]',
      temperatureC: 11,
      weatherCode: 3,
      windSpeedKph: 9,
    },
    metadata: {
      lastSuccessAt: '2026-03-29T00:01:00.000Z',
      lastFailureAt: '2026-03-28T23:00:00.000Z',
      failureReason: 'old failure',
      retryAfter: '2026-03-29T00:30:00.000Z',
      consecutiveFailures: 2,
    },
  }));

  const fetch: WeatherFetch = async () => createJsonResponse({
    results: [
      {
        name: 'Busan',
        latitude: 35.1796,
        longitude: 129.0756,
        timezone: 'Asia/Seoul',
        country_code: 'KR',
        country: 'South Korea',
      },
    ],
  });

  const record = await configureWeatherLocation(paths, { query: 'Busan', fetch });
  const persisted = await loadWeatherRecord(paths);

  assert.equal(record.config?.label, 'Busan, South Korea');
  assert.equal(record.snapshot, null);
  assert.equal(record.metadata.lastSuccessAt, null);
  assert.equal(record.metadata.lastFailureAt, null);
  assert.equal(record.metadata.consecutiveFailures, 0);
  assert.equal(persisted.config?.query, 'Busan');
});

test('readWeather returns invalid-config without fetching when persisted config is malformed', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('alpha', { rootDir });
  await saveWeatherRecord(paths, createWeatherRecord({
    config: {
      label: '',
      latitude: 190,
      longitude: 126.978,
      timezone: '',
    },
  }));

  let called = 0;
  const result = await readWeather(paths, {
    now: new Date('2026-03-29T00:00:00.000Z'),
    fetch: async () => {
      called += 1;
      return createJsonResponse({});
    },
  });

  assert.equal(result.status, 'invalid-config');
  assert.equal(result.snapshot, null);
  assert.equal(result.didFetch, false);
  assert.equal(called, 0);
  assert.match(result.error ?? '', /label|latitude|timezone/i);
});

test('readWeather performs a live fetch, persists a bounded snapshot, and resets cooldown state on success', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('alpha', { rootDir });
  await saveWeatherRecord(paths, createWeatherRecord({
    metadata: {
      lastSuccessAt: null,
      lastFailureAt: '2026-03-28T23:00:00.000Z',
      failureReason: 'temporary outage',
      retryAfter: '2026-03-29T00:05:00.000Z',
      consecutiveFailures: 3,
    },
  }));

  const result = await readWeather(paths, {
    now: new Date('2026-03-29T00:10:00.000Z'),
    fetch: async (input) => {
      const url = String(input);
      assert.match(url, /api\.open-meteo\.com\/v1\/forecast/);
      assert.match(url, /current=temperature_2m%2Cweather_code%2Cwind_speed_10m/);
      assert.match(url, /timezone=Asia%2FSeoul/);
      assert.match(url, /timeformat=unixtime/);

      return createJsonResponse({
        latitude: 37.55,
        longitude: 127.0,
        timezone: 'Asia/Seoul',
        current: {
          time: 1774718100,
          temperature_2m: 3.9,
          weather_code: 1,
          wind_speed_10m: 2.9,
        },
      });
    },
  });
  const persisted = await loadWeatherRecord(paths);

  assert.equal(result.status, 'live');
  assert.equal(result.didFetch, true);
  assert.equal(result.snapshot?.provider, 'open-meteo');
  assert.equal(result.snapshot?.isStale, false);
  assert.equal(result.snapshot?.temperatureC, 3.9);
  assert.equal(result.snapshot?.weatherCode, 1);
  assert.equal(result.snapshot?.windSpeedKph, 2.9);
  assert.match(result.snapshot?.summary ?? '', /open-meteo live/);
  assert.ok((result.snapshot?.summary.length ?? 999) <= 140);
  assert.equal(persisted.metadata.lastSuccessAt, '2026-03-29T00:10:00.000Z');
  assert.equal(persisted.metadata.retryAfter, null);
  assert.equal(persisted.metadata.consecutiveFailures, 0);
  assert.equal(persisted.metadata.failureReason, 'temporary outage');
});

test('readWeather uses a fresh cache hit without calling the network again', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('alpha', { rootDir });
  await saveWeatherRecord(paths, createWeatherRecord({
    snapshot: {
      provider: 'open-meteo',
      normalizedLocation: '37.5665,126.9780:asia/seoul',
      label: 'Seoul, South Korea',
      latitude: 37.5665,
      longitude: 126.978,
      timezone: 'Asia/Seoul',
      observedAt: '2026-03-29T00:00:00.000Z',
      retrievedAt: '2026-03-29T00:05:00.000Z',
      isStale: false,
      summary: 'Seoul 현재 11°C, 코드 3, 바람 9km/h [open-meteo live]',
      temperatureC: 11,
      weatherCode: 3,
      windSpeedKph: 9,
    },
  }));

  let called = 0;
  const result = await readWeather(paths, {
    now: new Date('2026-03-29T00:20:00.000Z'),
    fetch: async () => {
      called += 1;
      return createJsonResponse({});
    },
  });

  assert.equal(result.status, 'cache-hit');
  assert.equal(result.didFetch, false);
  assert.equal(called, 0);
  assert.equal(result.snapshot?.isStale, false);
  assert.match(result.snapshot?.summary ?? '', /open-meteo live/);
});

test('readWeather falls back to a stale snapshot after a fetch failure and records failure metadata', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('alpha', { rootDir });
  await saveWeatherRecord(paths, createWeatherRecord({
    snapshot: {
      provider: 'open-meteo',
      normalizedLocation: '37.5665,126.9780:asia/seoul',
      label: 'Seoul, South Korea',
      latitude: 37.5665,
      longitude: 126.978,
      timezone: 'Asia/Seoul',
      observedAt: '2026-03-28T22:00:00.000Z',
      retrievedAt: '2026-03-28T22:10:00.000Z',
      isStale: false,
      summary: 'Seoul 현재 11°C, 코드 3, 바람 9km/h [open-meteo live]',
      temperatureC: 11,
      weatherCode: 3,
      windSpeedKph: 9,
    },
    metadata: {
      lastSuccessAt: '2026-03-28T22:10:00.000Z',
      lastFailureAt: null,
      failureReason: null,
      retryAfter: null,
      consecutiveFailures: 0,
    },
  }));

  const result = await readWeather(paths, {
    now: new Date('2026-03-29T00:10:00.000Z'),
    fetch: async () => createJsonResponse({ error: true, reason: 'upstream unavailable' }, 503),
  });
  const persisted = await loadWeatherRecord(paths);

  assert.equal(result.status, 'stale-fallback');
  assert.equal(result.didFetch, true);
  assert.equal(result.snapshot?.isStale, true);
  assert.match(result.snapshot?.summary ?? '', /open-meteo stale/);
  assert.match(result.error ?? '', /503/);
  assert.equal(persisted.metadata.lastFailureAt, '2026-03-29T00:10:00.000Z');
  assert.match(persisted.metadata.failureReason ?? '', /503/);
  assert.equal(persisted.metadata.consecutiveFailures, 1);
  assert.equal(
    persisted.metadata.retryAfter,
    new Date(new Date('2026-03-29T00:10:00.000Z').getTime() + WEATHER_FAILURE_COOLDOWN_MINUTES * 60_000).toISOString(),
  );
});

test('readWeather respects cooldown metadata and skips network fetches when no usable stale snapshot exists', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('alpha', { rootDir });
  await saveWeatherRecord(paths, createWeatherRecord({
    metadata: {
      lastSuccessAt: null,
      lastFailureAt: '2026-03-29T00:10:00.000Z',
      failureReason: 'HTTP 503: upstream unavailable',
      retryAfter: '2026-03-29T00:40:00.000Z',
      consecutiveFailures: 1,
    },
  }));

  let called = 0;
  const result = await readWeather(paths, {
    now: new Date('2026-03-29T00:20:00.000Z'),
    fetch: async () => {
      called += 1;
      return createJsonResponse({});
    },
  });

  assert.equal(result.status, 'cooldown-skip');
  assert.equal(result.didFetch, false);
  assert.equal(result.snapshot, null);
  assert.equal(called, 0);
  assert.match(result.error ?? '', /503/);
});
