#!/usr/bin/env node
import { Command } from 'commander';
import { runTick } from './core/loop.js';
import { nodeRegistry } from './nodes/registry.js';
import { getRuntimePaths } from './core/paths.js';
import { loadState } from './storage/state-store.js';
import { readRecentEvents } from './storage/event-log.js';

const program = new Command();
program.name('neuro').description('Sensor-driven context runtime').version('0.1.0');

program
  .command('tick')
  .description('Run one stimulus-reflection loop tick')
  .action(async () => {
    const event = await runTick();
    console.log(JSON.stringify(event, null, 2));
  });

program
  .command('nodes')
  .description('List registered stimulus nodes')
  .action(() => {
    console.log(JSON.stringify(nodeRegistry, null, 2));
  });

const inspect = program.command('inspect').description('Inspect persisted runtime artifacts');

inspect
  .command('state')
  .action(async () => {
    const paths = getRuntimePaths();
    const state = await loadState(paths);
    console.log(JSON.stringify(state, null, 2));
  });

inspect
  .command('events')
  .option('-n, --limit <number>', 'Number of recent events', '5')
  .action(async (options: { limit: string }) => {
    const paths = getRuntimePaths();
    const events = await readRecentEvents(paths, Number.parseInt(options.limit, 10));
    console.log(JSON.stringify(events, null, 2));
  });

await program.parseAsync(process.argv);
