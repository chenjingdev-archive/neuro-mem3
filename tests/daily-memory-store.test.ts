import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getRuntimePaths, getSessionDailyDigestFile } from '../src/core/paths.js';
import { listDailyDigests, readDailyDigest, writeDailyDigest } from '../src/storage/daily-memory-store.js';

async function createTempRoot(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'neuro-mem-daily-memory-store-'));
}

test('session daily-memory paths stay isolated per session while global memories stay shared', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const alphaPaths = getRuntimePaths('alpha', { rootDir });
  const betaPaths = getRuntimePaths('beta', { rootDir });

  assert.notEqual(alphaPaths.sessionMemoriesDir, betaPaths.sessionMemoriesDir);
  assert.notEqual(alphaPaths.sessionDailyMemoriesDir, betaPaths.sessionDailyMemoriesDir);
  assert.equal(alphaPaths.memoriesDir, betaPaths.memoriesDir);
  assert.match(getSessionDailyDigestFile(alphaPaths, '2026-03-28'), /data[\/]sessions[\/]alpha[\/]memories[\/]daily[\/]2026-03-28\.md$/);
  assert.match(getSessionDailyDigestFile(betaPaths, '2026-03-28'), /data[\/]sessions[\/]beta[\/]memories[\/]daily[\/]2026-03-28\.md$/);
});

test('daily-memory store writes and reads one session-scoped digest without creating a cross-session file', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const alphaPaths = getRuntimePaths('alpha', { rootDir });
  const betaPaths = getRuntimePaths('beta', { rootDir });
  const written = await writeDailyDigest(alphaPaths, '2026-03-28', '# alpha digest\n\n- bounded summary\n');
  const readBack = await readDailyDigest(alphaPaths, '2026-03-28');

  assert.equal(written.localDay, '2026-03-28');
  assert.ok(written.relativePath.startsWith('data/sessions/alpha/memories/daily/'));
  assert.equal(readBack?.content, '# alpha digest\n\n- bounded summary\n');
  await access(alphaPaths.sessionDailyMemoriesDir);
  await access(written.filePath);
  assert.equal(await readDailyDigest(betaPaths, '2026-03-28'), null);
  await assert.rejects(access(getSessionDailyDigestFile(betaPaths, '2026-03-28')));
});

test('listDailyDigests returns latest-first session-local digests only', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const alphaPaths = getRuntimePaths('alpha', { rootDir });
  const betaPaths = getRuntimePaths('beta', { rootDir });

  await writeDailyDigest(alphaPaths, '2026-03-27', '# older\n');
  await writeDailyDigest(alphaPaths, '2026-03-28', '# newer\n');
  await writeDailyDigest(betaPaths, '2026-03-29', '# beta only\n');

  const alphaDigests = await listDailyDigests(alphaPaths);

  assert.deepEqual(alphaDigests.map((digest) => digest.localDay), ['2026-03-28', '2026-03-27']);
  assert.ok(alphaDigests.every((digest) => digest.relativePath.startsWith('data/sessions/alpha/memories/daily/')));
  assert.ok(alphaDigests.every((digest) => !digest.relativePath.includes('/beta/')));
});

test('daily-memory store rejects invalid local-day tokens', async (t) => {
  const rootDir = await createTempRoot();
  t.after(async () => rm(rootDir, { recursive: true, force: true }));

  const paths = getRuntimePaths('alpha', { rootDir });

  await assert.rejects(writeDailyDigest(paths, '2026/03/28', '# invalid\n'), /localDay/i);
  await assert.rejects(readDailyDigest(paths, 'march-28'), /localDay/i);
});
