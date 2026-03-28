import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { getRuntimePaths } from '../src/core/paths.js';

const repoRoot = path.resolve(import.meta.dirname, '..');

async function createTempRoot(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'neuro-mem-weather-cli-'));
}

async function runCli(rootDir: string, args: string[], envOverrides: Record<string, string> = {}) {
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn('pnpm', ['exec', 'tsx', 'src/cli.ts', ...args], {
      cwd: repoRoot,
      env: {
        ...process.env,
        NEURO_MEM_ROOT_DIR: rootDir,
        TZ: 'Asia/Seoul',
        ...envOverrides,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', reject);
    child.on('close', (status) => {
      resolve({ status, stdout, stderr });
    });
  });
}

function parseJson(stdout: string) {
  return JSON.parse(stdout);
}

function createGeocodingServer() {
  const requests: string[] = [];

  const server = http.createServer((req, res) => {
    if (!req.url) {
      res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: true, reason: 'missing url' }));
      return;
    }

    requests.push(req.url);
    const url = new URL(req.url, 'http://127.0.0.1');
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
  });

  return { server, requests };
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
    throw new Error('Failed to determine mock geocoding server port.');
  }

  return address.port;
}

test('weather set CLI rejects malformed session IDs', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const result = await runCli(rootDir, ['weather', 'set', '--session', '../escape', 'Seoul']);
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /sessionId|session path/i);
});

test('weather set stores one session config and inspect weather returns the same persisted record', async (t) => {
  const rootDir = await createTempRoot();
  const { server, requests } = createGeocodingServer();
  const port = await listen(server);

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(rootDir, { recursive: true, force: true });
  });

  const env = {
    NEURO_MEM_WEATHER_GEOCODING_URL: `http://127.0.0.1:${port}/v1/search`,
  };

  const setResult = await runCli(rootDir, ['weather', 'set', '--session', 'alpha', '--country', 'kr', 'Seoul'], env);
  assert.equal(setResult.status, 0, setResult.stderr);

  const setParsed = parseJson(setResult.stdout);
  assert.equal(setParsed.config.label, 'Seoul, South Korea');
  assert.equal(setParsed.config.countryCode, 'KR');
  assert.equal(setParsed.config.query, 'Seoul');
  assert.equal(setParsed.snapshot, null);
  assert.equal(setParsed.metadata.consecutiveFailures, 0);
  assert.equal(requests.length, 1);
  assert.match(requests[0] ?? '', /name=Seoul/);
  assert.match(requests[0] ?? '', /countryCode=KR/);

  const inspectAlpha = await runCli(rootDir, ['inspect', 'weather', '--session', 'alpha'], env);
  assert.equal(inspectAlpha.status, 0, inspectAlpha.stderr);
  const inspectAlphaParsed = parseJson(inspectAlpha.stdout);
  assert.equal(inspectAlphaParsed.config.label, 'Seoul, South Korea');
  assert.equal(inspectAlphaParsed.snapshot, null);
  assert.equal(inspectAlphaParsed.metadata.lastSuccessAt, null);

  const inspectBeta = await runCli(rootDir, ['inspect', 'weather', '--session', 'beta'], env);
  assert.equal(inspectBeta.status, 0, inspectBeta.stderr);
  const inspectBetaParsed = parseJson(inspectBeta.stdout);
  assert.equal(inspectBetaParsed.config, null);
  assert.equal(inspectBetaParsed.snapshot, null);
  assert.equal(inspectBetaParsed.metadata.lastSuccessAt, null);

  await access(getRuntimePaths('alpha', { rootDir }).weatherFile);
  await assert.rejects(access(getRuntimePaths('beta', { rootDir }).weatherFile));
});

test('inspect weather stays read-only for an unconfigured session', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const result = await runCli(rootDir, ['inspect', 'weather', '--session', 'alpha']);
  assert.equal(result.status, 0, result.stderr);

  const parsed = parseJson(result.stdout);
  assert.equal(parsed.config, null);
  assert.equal(parsed.snapshot, null);
  assert.equal(parsed.metadata.consecutiveFailures, 0);
  await assert.rejects(access(getRuntimePaths('alpha', { rootDir }).weatherFile));
});
