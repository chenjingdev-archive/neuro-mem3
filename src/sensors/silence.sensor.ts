import type { RuntimeContext, SensorDefinition } from '../core/types.js';

export const silenceSensor: SensorDefinition = {
  id: 'silence',
  costTier: 'instant',
  minIntervalMinutes: 1,
  cacheable: false,
  get: async (context: RuntimeContext) => ({
    sensorId: 'silence',
    value: '의미 있는 새 자극 없음',
    observedAt: context.now.toISOString(),
  }),
};
