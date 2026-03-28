import { readFile } from 'node:fs/promises';
import type { RuntimeContext, SensorDefinition } from '../core/types.js';
import { pickRandom } from '../utils/random.js';

export const randomWordSensor: SensorDefinition = {
  id: 'random-word',
  costTier: 'instant',
  minIntervalMinutes: 3,
  cacheable: false,
  get: async (context: RuntimeContext) => {
    const raw = await readFile(context.paths.wordsFile, 'utf8');
    const words = raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    return {
      sensorId: 'random-word',
      value: pickRandom(words),
      observedAt: context.now.toISOString(),
    };
  },
};
