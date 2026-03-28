import { readWeather, type WeatherReadResult } from '../core/weather.js';
import type { RuntimeContext, SensorDefinition } from '../core/types.js';

export async function observeWeather(context: RuntimeContext): Promise<WeatherReadResult> {
  return readWeather(context.paths, { now: context.now });
}

export const weatherSensor: SensorDefinition = {
  id: 'weather',
  costTier: 'external',
  minIntervalMinutes: 120,
  cacheable: true,
  get: async (context: RuntimeContext) => {
    const observation = await observeWeather(context);
    if (!observation.snapshot) {
      return null;
    }

    return {
      sensorId: 'weather',
      observedAt: context.now.toISOString(),
      value: observation.snapshot.summary,
      cached: observation.status !== 'live',
    };
  },
};
