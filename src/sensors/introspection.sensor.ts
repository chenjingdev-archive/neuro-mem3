import type { RuntimeContext, SensorDefinition } from '../core/types.js';

function estimateRepetition(dialogueText: string): 'low' | 'medium' | 'high' {
  const tokens = dialogueText
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);

  const unique = new Set(tokens);
  if (tokens.length === 0) return 'low';
  const ratio = unique.size / tokens.length;
  if (ratio < 0.45) return 'high';
  if (ratio < 0.7) return 'medium';
  return 'low';
}

export const introspectionSensor: SensorDefinition = {
  id: 'introspection',
  costTier: 'instant',
  minIntervalMinutes: 5,
  cacheable: false,
  get: async (context) => {
    const recentDialogue = context.dialogue.slice(-5).map((entry) => entry.content).join(' ');
    const averageLength = context.dialogue.slice(-5).reduce((sum, entry) => sum + entry.content.length, 0) / Math.max(context.dialogue.slice(-5).length, 1);

    const verbosityTrend = averageLength > 80 ? 'increasing' : averageLength > 30 ? 'stable' : 'decreasing';
    const repetitionLevel = estimateRepetition(recentDialogue);
    const value = `verbosity=${verbosityTrend}; repetition=${repetitionLevel}; activeTopic=${context.state.activeTopic}`;

    return {
      sensorId: 'introspection',
      value,
      observedAt: context.now.toISOString(),
    };
  },
};
