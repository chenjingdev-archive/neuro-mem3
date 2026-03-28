import type { RuntimeContext, SensorDefinition } from '../core/types.js';

export const recentDialogueSensor: SensorDefinition = {
  id: 'recent-dialogue',
  costTier: 'instant',
  minIntervalMinutes: 3,
  cacheable: false,
  get: async (context) => {
    const recent = context.dialogue.slice(-3);
    const value = recent.length
      ? recent.map((message) => `${message.role}: ${message.content}`).join(' | ')
      : '최근 대화가 비어 있다.';

    return {
      sensorId: 'recent-dialogue',
      value,
      observedAt: context.now.toISOString(),
    };
  },
};
