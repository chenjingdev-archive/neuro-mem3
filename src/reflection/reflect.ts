import type { RuntimeContext, StimulusResult } from '../core/types.js';

function deriveQuestion(stimuli: StimulusResult[], context: RuntimeContext): string | null {
  if (stimuli.some((item) => item.nodeId === 'random-word')) {
    return '이 단어를 현재 활성 주제와 연결할 수 있는가?';
  }

  if (stimuli.some((item) => item.nodeId === 'introspection')) {
    return '지금 루프는 설명보다 질문을 더 만들어내고 있는가?';
  }

  if (context.state.activeTopic) {
    return `현재 주제(${context.state.activeTopic})를 다음 루프까지 유지해야 하는가?`;
  }

  return null;
}

export function buildReflection(stimuli: StimulusResult[], context: RuntimeContext): {
  reflection: string;
  question: string | null;
} {
  const joined = stimuli.map((item) => item.stimulus).join(' / ');
  const reflection = stimuli.some((item) => item.nodeId === 'silence')
    ? '새로운 자극이 충분하지 않다. 억지 해석보다 상태 보존이 낫다.'
    : `현재 루프는 ${stimuli.map((item) => item.title).join(', ')} 자극을 통해 주제 ${context.state.activeTopic} 주변을 다시 비춘다. ${joined}`;

  return {
    reflection,
    question: deriveQuestion(stimuli, context),
  };
}
