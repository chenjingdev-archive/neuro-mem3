import type { RuntimeContext, SensorDefinition, SensorResult } from '../core/types.js';

function formatDayPart(hour: number): string {
  if (hour < 6) return '새벽';
  if (hour < 12) return '오전';
  if (hour < 18) return '오후';
  if (hour < 22) return '저녁';
  return '밤';
}

function buildValue(context: RuntimeContext): SensorResult {
  const now = context.now;
  const weekday = now.toLocaleDateString('ko-KR', { weekday: 'long' });
  const time = now.toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const part = formatDayPart(now.getHours());

  return {
    sensorId: 'system-time',
    observedAt: now.toISOString(),
    value: `${weekday} ${time}, ${part}`,
  };
}

export const systemTimeSensor: SensorDefinition = {
  id: 'system-time',
  costTier: 'instant',
  minIntervalMinutes: 3,
  cacheable: false,
  get: async (context: RuntimeContext) => buildValue(context),
};
