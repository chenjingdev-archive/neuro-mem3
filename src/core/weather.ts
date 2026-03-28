import type {
  RuntimePaths,
  WeatherCacheMetadata,
  WeatherConfig,
  WeatherSnapshot,
  WeatherStoreRecord,
} from './types.js';
import {
  createDefaultWeatherMetadata,
  loadWeatherRecord,
  saveWeatherRecord,
} from '../storage/weather-store.js';

export const WEATHER_TTL_MINUTES = 30;
export const WEATHER_STALE_WINDOW_MINUTES = 6 * 60;
export const WEATHER_FAILURE_COOLDOWN_MINUTES = 30;
const MAX_WEATHER_SUMMARY_LENGTH = 140;
const DEFAULT_GEOCODING_API_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const DEFAULT_FORECAST_API_URL = 'https://api.open-meteo.com/v1/forecast';

type WeatherResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
};

export type WeatherFetch = (input: string | URL, init?: { method?: string; headers?: Record<string, string> }) => Promise<WeatherResponse>;

export type ResolveWeatherLocationInput = {
  query: string;
  countryCode?: string;
  language?: string;
};

export type ReadWeatherOptions = {
  now?: Date;
  fetch?: WeatherFetch;
};

export type ConfigureWeatherLocationOptions = ResolveWeatherLocationInput & {
  fetch?: WeatherFetch;
};

export type WeatherReadStatus =
  | 'unconfigured'
  | 'invalid-config'
  | 'cache-hit'
  | 'live'
  | 'stale-fallback'
  | 'cooldown-skip'
  | 'fetch-failed';

export type WeatherReadResult = {
  status: WeatherReadStatus;
  snapshot: WeatherSnapshot | null;
  record: WeatherStoreRecord;
  didFetch: boolean;
  error: string | null;
};

type GeocodingResult = {
  name?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  timezone?: unknown;
  country_code?: unknown;
  country?: unknown;
};

type ForecastCurrent = {
  time?: unknown;
  temperature_2m?: unknown;
  weather_code?: unknown;
  wind_speed_10m?: unknown;
};

type ForecastPayload = {
  latitude?: unknown;
  longitude?: unknown;
  timezone?: unknown;
  current?: ForecastCurrent;
};

function clamp(value: string, maxLength: number): string {
  const compact = value.replace(/\s+/gu, ' ').trim();
  if (compact.length <= maxLength) {
    return compact;
  }

  return `${compact.slice(0, maxLength - 1).trimEnd()}…`;
}

function roundCoordinate(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function roundWeatherNumber(value: number): number {
  return Math.round(value * 10) / 10;
}

function normalizeCountryCode(countryCode?: string): string | undefined {
  if (!countryCode) {
    return undefined;
  }

  const normalized = countryCode.trim().toUpperCase();
  return normalized.length > 0 ? normalized : undefined;
}

function resolveGeocodingApiUrl(): string {
  return process.env.NEURO_MEM_WEATHER_GEOCODING_URL?.trim() || DEFAULT_GEOCODING_API_URL;
}

function resolveForecastApiUrl(): string {
  return process.env.NEURO_MEM_WEATHER_FORECAST_URL?.trim() || DEFAULT_FORECAST_API_URL;
}

function normalizeFetch(fetchImpl?: WeatherFetch): WeatherFetch {
  if (fetchImpl) {
    return fetchImpl;
  }

  const globalFetch = (globalThis as typeof globalThis & { fetch?: WeatherFetch }).fetch;
  if (!globalFetch) {
    throw new Error('No fetch implementation available for weather service.');
  }

  return globalFetch;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function minutesSince(iso: string, now: Date): number {
  return (now.getTime() - new Date(iso).getTime()) / 60_000;
}

function buildFailureMetadata(previous: WeatherCacheMetadata, now: Date, reason: string): WeatherCacheMetadata {
  return {
    lastSuccessAt: previous.lastSuccessAt,
    lastFailureAt: now.toISOString(),
    failureReason: clamp(reason, 200),
    retryAfter: new Date(now.getTime() + WEATHER_FAILURE_COOLDOWN_MINUTES * 60_000).toISOString(),
    consecutiveFailures: previous.consecutiveFailures + 1,
  };
}

function buildSuccessMetadata(previous: WeatherCacheMetadata, now: Date): WeatherCacheMetadata {
  return {
    lastSuccessAt: now.toISOString(),
    lastFailureAt: previous.lastFailureAt,
    failureReason: previous.failureReason,
    retryAfter: null,
    consecutiveFailures: 0,
  };
}

function buildNormalizedLocation(config: WeatherConfig): string {
  return `${roundCoordinate(config.latitude).toFixed(4)},${roundCoordinate(config.longitude).toFixed(4)}:${config.timezone.trim().toLowerCase()}`;
}

export function validateWeatherConfig(config: WeatherConfig): WeatherConfig {
  const label = config.label.trim();
  if (!label) {
    throw new Error('Weather config label must not be blank.');
  }

  if (!isFiniteNumber(config.latitude) || config.latitude < -90 || config.latitude > 90) {
    throw new Error('Weather config latitude must be between -90 and 90.');
  }

  if (!isFiniteNumber(config.longitude) || config.longitude < -180 || config.longitude > 180) {
    throw new Error('Weather config longitude must be between -180 and 180.');
  }

  const timezone = config.timezone.trim();
  if (!timezone) {
    throw new Error('Weather config timezone must not be blank.');
  }

  const query = config.query?.trim();

  return {
    label,
    latitude: roundCoordinate(config.latitude),
    longitude: roundCoordinate(config.longitude),
    timezone,
    countryCode: normalizeCountryCode(config.countryCode),
    query: query && query.length > 0 ? query : undefined,
  };
}

function buildWeatherSummary(
  config: WeatherConfig,
  current: {
    temperatureC: number;
    weatherCode: number | null;
    windSpeedKph: number;
  },
  isStale: boolean,
): string {
  const temperatureText = `${roundWeatherNumber(current.temperatureC)}°C`;
  const weatherCodeText = current.weatherCode === null ? '코드 미상' : `코드 ${current.weatherCode}`;
  const windText = `바람 ${roundWeatherNumber(current.windSpeedKph)}km/h`;
  return clamp(`${config.label} 현재 ${temperatureText}, ${weatherCodeText}, ${windText} [open-meteo ${isStale ? 'stale' : 'live'}]`, MAX_WEATHER_SUMMARY_LENGTH);
}

function isSnapshotFresh(snapshot: WeatherSnapshot, now: Date): boolean {
  return minutesSince(snapshot.retrievedAt, now) <= WEATHER_TTL_MINUTES;
}

function isSnapshotUsable(snapshot: WeatherSnapshot, now: Date): boolean {
  return minutesSince(snapshot.retrievedAt, now) <= WEATHER_STALE_WINDOW_MINUTES;
}

function selectCompatibleSnapshot(snapshot: WeatherSnapshot | null, config: WeatherConfig): WeatherSnapshot | null {
  if (!snapshot) {
    return null;
  }

  if (snapshot.provider !== 'open-meteo') {
    return null;
  }

  if (snapshot.normalizedLocation !== buildNormalizedLocation(config)) {
    return null;
  }

  if (!snapshot.retrievedAt || Number.isNaN(new Date(snapshot.retrievedAt).getTime())) {
    return null;
  }

  return snapshot;
}

function withSnapshotStaleness(snapshot: WeatherSnapshot, isStale: boolean): WeatherSnapshot {
  if (snapshot.isStale === isStale) {
    return snapshot;
  }

  return {
    ...snapshot,
    isStale,
    summary: clamp(snapshot.summary.replace(/\[(?:open-meteo )?(?:live|stale)\]$/u, '').trim() + ` [open-meteo ${isStale ? 'stale' : 'live'}]`, MAX_WEATHER_SUMMARY_LENGTH),
  };
}

async function readJson(fetchImpl: WeatherFetch, url: URL): Promise<unknown> {
  const response = await fetchImpl(url);
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`HTTP ${response.status}: ${clamp(body, 160) || 'weather API request failed'}`);
  }

  return response.json();
}

function parseResolvedLocation(payload: unknown, input: ResolveWeatherLocationInput): WeatherConfig {
  const result = ((payload as { results?: unknown })?.results as unknown[] | undefined)?.[0] as GeocodingResult | undefined;
  if (!result) {
    throw new Error(`No weather location matched query: ${input.query.trim()}`);
  }

  if (!isFiniteNumber(result.latitude) || !isFiniteNumber(result.longitude)) {
    throw new Error('Weather geocoding response did not include usable coordinates.');
  }

  if (typeof result.name !== 'string' || typeof result.timezone !== 'string') {
    throw new Error('Weather geocoding response did not include a usable name/timezone.');
  }

  const country = typeof result.country === 'string' && result.country.trim().length > 0 ? result.country.trim() : null;
  const label = country ? `${result.name.trim()}, ${country}` : result.name.trim();

  return validateWeatherConfig({
    label,
    latitude: result.latitude,
    longitude: result.longitude,
    timezone: result.timezone,
    countryCode: typeof result.country_code === 'string' ? result.country_code : input.countryCode,
    query: input.query,
  });
}

function parseForecastSnapshot(payload: unknown, config: WeatherConfig, now: Date): WeatherSnapshot {
  const data = payload as ForecastPayload;
  const current = data.current;
  if (!current) {
    throw new Error('Weather forecast response did not include current conditions.');
  }

  if (!isFiniteNumber(current.time) || !isFiniteNumber(current.temperature_2m) || !isFiniteNumber(current.wind_speed_10m)) {
    throw new Error('Weather forecast response did not include current time/temperature/wind values.');
  }

  const weatherCode = isFiniteNumber(current.weather_code) ? current.weather_code : null;
  const timezone = typeof data.timezone === 'string' && data.timezone.trim().length > 0 ? data.timezone.trim() : config.timezone;
  const latitude = isFiniteNumber(data.latitude) ? roundCoordinate(data.latitude) : config.latitude;
  const longitude = isFiniteNumber(data.longitude) ? roundCoordinate(data.longitude) : config.longitude;
  const observedAt = new Date(current.time * 1000).toISOString();

  return {
    provider: 'open-meteo',
    normalizedLocation: buildNormalizedLocation(config),
    label: config.label,
    latitude,
    longitude,
    timezone,
    observedAt,
    retrievedAt: now.toISOString(),
    isStale: false,
    summary: buildWeatherSummary(
      config,
      {
        temperatureC: current.temperature_2m,
        weatherCode,
        windSpeedKph: current.wind_speed_10m,
      },
      false,
    ),
    temperatureC: roundWeatherNumber(current.temperature_2m),
    weatherCode,
    windSpeedKph: roundWeatherNumber(current.wind_speed_10m),
  };
}

function cooldownActive(metadata: WeatherCacheMetadata, now: Date): boolean {
  if (!metadata.retryAfter) {
    return false;
  }

  const retryAt = new Date(metadata.retryAfter);
  if (Number.isNaN(retryAt.getTime())) {
    return false;
  }

  return retryAt.getTime() > now.getTime();
}

export async function resolveWeatherLocation(input: ResolveWeatherLocationInput, options: { fetch?: WeatherFetch } = {}): Promise<WeatherConfig> {
  const query = input.query.trim();
  if (query.length < 2) {
    throw new Error('Weather query must contain at least 2 non-space characters.');
  }

  const url = new URL(resolveGeocodingApiUrl());
  url.searchParams.set('name', query);
  url.searchParams.set('count', '1');
  url.searchParams.set('language', input.language?.trim() || 'en');
  url.searchParams.set('format', 'json');

  const countryCode = normalizeCountryCode(input.countryCode);
  if (countryCode) {
    url.searchParams.set('countryCode', countryCode);
  }

  const payload = await readJson(normalizeFetch(options.fetch), url);
  return parseResolvedLocation(payload, { ...input, query, countryCode });
}

export async function configureWeatherLocation(paths: RuntimePaths, options: ConfigureWeatherLocationOptions): Promise<WeatherStoreRecord> {
  const config = await resolveWeatherLocation(options, { fetch: options.fetch });
  const current = await loadWeatherRecord(paths);
  let currentLocation: string | null = null;

  if (current.config) {
    try {
      currentLocation = buildNormalizedLocation(validateWeatherConfig(current.config));
    } catch {
      currentLocation = null;
    }
  }

  const nextLocation = buildNormalizedLocation(config);
  const record: WeatherStoreRecord = {
    config,
    snapshot: currentLocation === nextLocation ? selectCompatibleSnapshot(current.snapshot, config) : null,
    metadata: currentLocation === nextLocation ? current.metadata : createDefaultWeatherMetadata(),
  };

  await saveWeatherRecord(paths, record);
  return record;
}

export async function readWeather(paths: RuntimePaths, options: ReadWeatherOptions = {}): Promise<WeatherReadResult> {
  const now = options.now ?? new Date();
  const fetchImpl = normalizeFetch(options.fetch);
  const record = await loadWeatherRecord(paths);

  if (!record.config) {
    return {
      status: 'unconfigured',
      snapshot: null,
      record,
      didFetch: false,
      error: null,
    };
  }

  let config: WeatherConfig;
  try {
    config = validateWeatherConfig(record.config);
  } catch (error) {
    return {
      status: 'invalid-config',
      snapshot: null,
      record,
      didFetch: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  const compatibleSnapshot = selectCompatibleSnapshot(record.snapshot, config);
  if (compatibleSnapshot && isSnapshotFresh(compatibleSnapshot, now)) {
    const freshSnapshot = withSnapshotStaleness(compatibleSnapshot, false);
    if (freshSnapshot !== compatibleSnapshot) {
      const nextRecord = { ...record, snapshot: freshSnapshot, config };
      await saveWeatherRecord(paths, nextRecord);
      return {
        status: 'cache-hit',
        snapshot: freshSnapshot,
        record: nextRecord,
        didFetch: false,
        error: null,
      };
    }

    return {
      status: 'cache-hit',
      snapshot: freshSnapshot,
      record: { ...record, config },
      didFetch: false,
      error: null,
    };
  }

  if (cooldownActive(record.metadata, now)) {
    if (compatibleSnapshot && isSnapshotUsable(compatibleSnapshot, now)) {
      const staleSnapshot = withSnapshotStaleness(compatibleSnapshot, true);
      const nextRecord = {
        ...record,
        config,
        snapshot: staleSnapshot,
      };
      await saveWeatherRecord(paths, nextRecord);
      return {
        status: 'stale-fallback',
        snapshot: staleSnapshot,
        record: nextRecord,
        didFetch: false,
        error: record.metadata.failureReason,
      };
    }

    return {
      status: 'cooldown-skip',
      snapshot: null,
      record: { ...record, config },
      didFetch: false,
      error: record.metadata.failureReason,
    };
  }

  try {
    const url = new URL(resolveForecastApiUrl());
    url.searchParams.set('latitude', String(config.latitude));
    url.searchParams.set('longitude', String(config.longitude));
    url.searchParams.set('current', 'temperature_2m,weather_code,wind_speed_10m');
    url.searchParams.set('timezone', config.timezone);
    url.searchParams.set('timeformat', 'unixtime');

    const payload = await readJson(fetchImpl, url);
    const snapshot = parseForecastSnapshot(payload, config, now);
    const nextRecord: WeatherStoreRecord = {
      config,
      snapshot,
      metadata: buildSuccessMetadata(record.metadata, now),
    };
    await saveWeatherRecord(paths, nextRecord);

    return {
      status: 'live',
      snapshot,
      record: nextRecord,
      didFetch: true,
      error: null,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const metadata = buildFailureMetadata(record.metadata, now, reason);
    const staleSnapshot = compatibleSnapshot && isSnapshotUsable(compatibleSnapshot, now)
      ? withSnapshotStaleness(compatibleSnapshot, true)
      : compatibleSnapshot
        ? withSnapshotStaleness(compatibleSnapshot, true)
        : null;

    const nextRecord: WeatherStoreRecord = {
      config,
      snapshot: staleSnapshot,
      metadata,
    };
    await saveWeatherRecord(paths, nextRecord);

    if (staleSnapshot && isSnapshotUsable(staleSnapshot, now)) {
      return {
        status: 'stale-fallback',
        snapshot: staleSnapshot,
        record: nextRecord,
        didFetch: true,
        error: reason,
      };
    }

    return {
      status: 'fetch-failed',
      snapshot: null,
      record: nextRecord,
      didFetch: true,
      error: reason,
    };
  }
}
