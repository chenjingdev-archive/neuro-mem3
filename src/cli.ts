#!/usr/bin/env node
import { Command } from 'commander';
import { runTick } from './core/loop.js';
import { runDailyCompression } from './core/daily-compression.js';
import { DEFAULT_SESSION_ID, getRuntimePaths } from './core/paths.js';
import { configureWeatherLocation } from './core/weather.js';
import { runSessionTurn } from './core/turn.js';
import type { VisibleTurnRole } from './core/types.js';
import { nodeRegistry } from './nodes/registry.js';
import { readRecentEvents } from './storage/event-log.js';
import { loadState } from './storage/state-store.js';
import { loadWeatherRecord } from './storage/weather-store.js';

type SessionOptions = {
  session: string;
};

type EventInspectOptions = SessionOptions & {
  limit: string;
};

type TurnOptions = SessionOptions & {
  role: VisibleTurnRole;
};

type WeatherSetOptions = SessionOptions & {
  country?: string;
};

function resolveNowOverride(): Date | undefined {
  const raw = process.env.NEURO_MEM_NOW;
  if (!raw) {
    return undefined;
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('NEURO_MEM_NOW must be a valid ISO timestamp.');
  }

  return parsed;
}

function withSessionOption<T extends Command>(command: T): T {
  return command.option('-s, --session <sessionId>', 'Session ID', DEFAULT_SESSION_ID) as T;
}

const program = new Command();
program.name('neuro').description('Sensor-driven context runtime').version('0.1.0');

withSessionOption(
  program
    .command('tick')
    .description('Run one stimulus-reflection loop tick for a session'),
).action(async (options: SessionOptions) => {
  const event = await runTick(options.session, { now: resolveNowOverride() });
  console.log(JSON.stringify(event, null, 2));
});

withSessionOption(
  program
    .command('compress')
    .description('Run one daily compression pass for a session and return a bounded result'),
).action(async (options: SessionOptions) => {
  const result = await runDailyCompression(options.session, { now: resolveNowOverride() });
  console.log(JSON.stringify(result, null, 2));
});

const weather = program
  .command('weather')
  .description('Configure session weather input for the external weather pilot');

weather
  .command('set')
  .description('Resolve and store one weather location for a session')
  .argument('<query...>', 'Location query to resolve through weather geocoding')
  .option('-s, --session <sessionId>', 'Session ID', DEFAULT_SESSION_ID)
  .option('-c, --country <countryCode>', 'Optional ISO-3166-1 alpha-2 country code filter')
  .action(async (queryParts: string[], options: WeatherSetOptions) => {
    const record = await configureWeatherLocation(getRuntimePaths(options.session), {
      query: queryParts.join(' '),
      countryCode: options.country,
    });
    console.log(JSON.stringify(record, null, 2));
  });

program
  .command('turn')
  .description('Ingest one visible turn and return a bounded context packet for a session')
  .argument('<content...>', 'Visible turn content')
  .option('-s, --session <sessionId>', 'Session ID', DEFAULT_SESSION_ID)
  .option('-r, --role <role>', 'Visible turn role (user or assistant)', 'user')
  .action(async (contentParts: string[], options: TurnOptions) => {
    const packet = await runSessionTurn({
      sessionId: options.session,
      role: options.role,
      content: contentParts.join(' '),
    }, {
      now: resolveNowOverride(),
    });
    console.log(JSON.stringify(packet, null, 2));
  });

program
  .command('nodes')
  .description('List registered stimulus nodes')
  .action(() => {
    console.log(JSON.stringify(nodeRegistry, null, 2));
  });

const inspect = program.command('inspect').description('Inspect persisted runtime artifacts');

withSessionOption(inspect.command('state').description('Inspect persisted state for a session')).action(async (options: SessionOptions) => {
  const state = await loadState(getRuntimePaths(options.session));
  console.log(JSON.stringify(state, null, 2));
});

withSessionOption(
  inspect
    .command('events')
    .description('Inspect recent persisted events for a session')
    .option('-n, --limit <number>', 'Number of recent events', '5'),
).action(async (options: EventInspectOptions) => {
  const events = await readRecentEvents(getRuntimePaths(options.session), Number.parseInt(options.limit, 10));
  console.log(JSON.stringify(events, null, 2));
});

withSessionOption(inspect.command('weather').description('Inspect persisted weather config/cache state for a session')).action(async (options: SessionOptions) => {
  const record = await loadWeatherRecord(getRuntimePaths(options.session));
  console.log(JSON.stringify(record, null, 2));
});

async function main(): Promise<void> {
  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

await main();
