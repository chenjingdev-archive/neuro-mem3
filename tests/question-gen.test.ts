import assert from 'node:assert/strict';
import test from 'node:test';
import { getRuntimePaths } from '../src/core/paths.js';
import { buildQuestion, buildReflection, normalizeQuestionCandidate } from '../src/reflection/reflect.js';
import type { CostTier, QuestionGenerationInput, RuntimeContext, RuntimeState, StimulusResult } from '../src/core/types.js';

function createStimulus(
  nodeId: string,
  rawValue: string,
  options: Partial<Pick<StimulusResult, 'title' | 'costTier' | 'stimulus'>> = {},
): StimulusResult {
  const costTier: CostTier = options.costTier ?? (nodeId === 'memory-fragment' || nodeId === 'workspace-change' ? 'medium' : 'instant');
  const title = options.title ?? nodeId;
  const stimulus = options.stimulus ?? `${nodeId}: ${rawValue}`;

  return {
    nodeId,
    title,
    sensorId: `${nodeId}-sensor`,
    costTier,
    rawValue,
    stimulus,
  };
}

function createQuestionInput(overrides: Partial<QuestionGenerationInput> = {}): QuestionGenerationInput {
  return {
    activeTopic: 'sensor-driven context runtime',
    selfState: {
      verbosityTrend: 'stable',
      repetitionLevel: 'low',
      externalStimulusDebt: 'low',
    },
    stimuli: [createStimulus('time', '토요일 10:00, 오전')],
    reflection: '현재 루프는 짧은 자극을 유지한다.',
    ...overrides,
  };
}

function createContext(stimuli: StimulusResult[], stateOverrides: Partial<RuntimeState> = {}): RuntimeContext {
  return {
    now: new Date('2026-03-28T10:00:00.000Z'),
    paths: getRuntimePaths('question-gen-test', { rootDir: '/tmp/neuro-mem-question-gen' }),
    dialogue: [],
    state: {
      lastTickAt: '2026-03-28T09:58:00.000Z',
      tickCount: 2,
      activeTopic: 'durable topic',
      recentNodes: [],
      recentSensorRuns: [],
      workspaceSnapshot: {
        changedFiles: [],
        untrackedFiles: [],
        lastObservedAt: null,
      },
      selfState: {
        verbosityTrend: 'stable',
        repetitionLevel: 'low',
        externalStimulusDebt: 'low',
      },
      ...stateOverrides,
    },
  };
}

test('buildQuestion keeps the random-word lexical bridge as the highest-priority question target', () => {
  const question = buildQuestion(
    createQuestionInput({
      stimuli: [
        createStimulus('time', '토요일 10:00, 오전'),
        createStimulus('random-word', 'orbit', { stimulus: '뜬금없는 단어 하나: orbit' }),
        createStimulus('memory-fragment', 'sensor-driven context runtime keeps one bounded fragment in play.', {
          stimulus: '기억의 파편: sensor-driven context runtime keeps one bounded fragment in play.',
        }),
      ],
    }),
  );

  assert.equal(question, '이 단어를 현재 활성 주제와 연결할 수 있는가?');
});

test('buildQuestion uses loop-health challenge only when verbosity or repetition cues signal over-explaining', () => {
  const question = buildQuestion(
    createQuestionInput({
      stimuli: [
        createStimulus('time', '토요일 10:00, 오전'),
        createStimulus('introspection', 'verbosity=increasing; repetition=high; activeTopic=sensor-driven context runtime', {
          stimulus: '내부 상태 점검: verbosity=increasing; repetition=high; activeTopic=sensor-driven context runtime',
        }),
      ],
    }),
  );

  assert.equal(question, '지금 루프는 설명보다 질문을 더 만들어내고 있는가?');
});

test('buildReflection falls back to topic retention when medium context exists but no stronger question target wins', () => {
  const stimuli = [
    createStimulus('time', '토요일 10:00, 오전', { title: '시간', stimulus: '지금은 토요일 10:00, 오전이다.' }),
    createStimulus('workspace-change', 'tracked=1; untracked=0; paths=README.md', {
      title: '작업공간변화',
      stimulus: '작업공간 변화 감지: tracked=1; untracked=0; paths=README.md',
    }),
  ];

  const result = buildReflection(stimuli, createContext(stimuli));

  assert.ok(result.reflection.includes('작업공간 변화 감지: tracked=1; untracked=0; paths=README.md'));
  assert.equal(result.question, '현재 주제(durable topic)를 다음 루프까지 유지해야 하는가?');
});

test('buildQuestion returns null for silence-only reflections instead of forcing filler', () => {
  const question = buildQuestion(
    createQuestionInput({
      stimuli: [createStimulus('silence', '의미 있는 새 자극 없음', { stimulus: '의미 있는 새 자극 없음' })],
      reflection: '새로운 자극이 충분하지 않다. 억지 해석보다 상태 보존이 낫다.',
      selfState: {
        verbosityTrend: 'increasing',
        repetitionLevel: 'high',
        externalStimulusDebt: 'low',
      },
    }),
  );

  assert.equal(question, null);
});

test('normalizeQuestionCandidate trims one overlong candidate down to a single short interrogative', () => {
  const normalized = normalizeQuestionCandidate(
    '현재 주제(sensor-driven context runtime)를 다음 루프까지 유지해야 하는가, 아니면 이 기억과 작업공간 변화를 한 번에 모두 설명해야 하는가?',
  );

  assert.equal(normalized, '현재 주제(sensor-driven context runtime)를 다음 루프까지 유지해야 하는가?');
  assert.ok((normalized?.length ?? 0) <= 90);
});

test('normalizeQuestionCandidate drops diary-style or list-like candidates that still read like journaling', () => {
  assert.equal(normalizeQuestionCandidate('나는 지금은 이 흐름을 더 오래 설명해야 할까?'), null);
  assert.equal(normalizeQuestionCandidate('무엇을 유지해야 하는가/무엇을 버려야 하는가?'), null);
});
