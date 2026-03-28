import type {
  QuestionGenerationInput,
  ReflectionBuildResult,
  RuntimeContext,
  SelfState,
  StimulusResult,
} from '../core/types.js';

const SILENCE_REFLECTION = '새로운 자극이 충분하지 않다. 억지 해석보다 상태 보존이 낫다.';
const LEXICAL_BRIDGE_QUESTION = '이 단어를 현재 활성 주제와 연결할 수 있는가?';
const LOOP_HEALTH_QUESTION = '지금 루프는 설명보다 질문을 더 만들어내고 있는가?';
const MAX_QUESTION_LENGTH = 90;
const DIARY_STYLE_PREFIX = /^(나는|지금은|오늘은)(?:\s|$)/u;

type QuestionTarget = 'lexical-bridge' | 'loop-health' | 'topic-retention';

type LoopHealthSnapshot = Pick<SelfState, 'verbosityTrend' | 'repetitionLevel'>;

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function hasStrongTopicSignal(activeTopic: string): boolean {
  return normalizeWhitespace(activeTopic).length >= 3;
}

function isSilenceOnly(stimuli: StimulusResult[], reflection: string): boolean {
  return stimuli.every((item) => item.nodeId === 'silence') || normalizeWhitespace(reflection) === SILENCE_REFLECTION;
}

function pickIntrospectionStimulus(stimuli: StimulusResult[]): StimulusResult | undefined {
  return stimuli.find((item) => item.nodeId === 'introspection');
}

function parseLoopHealthSnapshot(rawValue: string): Partial<LoopHealthSnapshot> {
  const segments = rawValue
    .split(';')
    .map((segment) => segment.trim())
    .filter(Boolean)
    .map((segment) => {
      const [key, ...valueParts] = segment.split('=');
      return [key?.trim(), valueParts.join('=').trim()] as const;
    });

  const parsed = Object.fromEntries(segments);
  const snapshot: Partial<LoopHealthSnapshot> = {};

  if (parsed.verbosity === 'unknown' || parsed.verbosity === 'stable' || parsed.verbosity === 'increasing' || parsed.verbosity === 'decreasing') {
    snapshot.verbosityTrend = parsed.verbosity;
  }

  if (parsed.repetition === 'unknown' || parsed.repetition === 'low' || parsed.repetition === 'medium' || parsed.repetition === 'high') {
    snapshot.repetitionLevel = parsed.repetition;
  }

  return snapshot;
}

function resolveLoopHealth(input: QuestionGenerationInput): LoopHealthSnapshot {
  const introspectionStimulus = pickIntrospectionStimulus(input.stimuli);
  const fromStimulus = introspectionStimulus ? parseLoopHealthSnapshot(introspectionStimulus.rawValue) : {};

  return {
    verbosityTrend: fromStimulus.verbosityTrend ?? input.selfState.verbosityTrend,
    repetitionLevel: fromStimulus.repetitionLevel ?? input.selfState.repetitionLevel,
  };
}

function shouldAskLoopHealthQuestion(input: QuestionGenerationInput): boolean {
  if (isSilenceOnly(input.stimuli, input.reflection)) {
    return false;
  }

  const loopHealth = resolveLoopHealth(input);
  return loopHealth.verbosityTrend === 'increasing' || loopHealth.repetitionLevel === 'medium' || loopHealth.repetitionLevel === 'high';
}

function chooseQuestionTarget(input: QuestionGenerationInput): QuestionTarget | null {
  if (isSilenceOnly(input.stimuli, input.reflection)) {
    return null;
  }

  if (input.stimuli.some((item) => item.nodeId === 'random-word')) {
    return 'lexical-bridge';
  }

  if (shouldAskLoopHealthQuestion(input)) {
    return 'loop-health';
  }

  if (hasStrongTopicSignal(input.activeTopic)) {
    return 'topic-retention';
  }

  return null;
}

function buildQuestionCandidate(target: QuestionTarget, input: QuestionGenerationInput): string {
  switch (target) {
    case 'lexical-bridge':
      return LEXICAL_BRIDGE_QUESTION;
    case 'loop-health':
      return LOOP_HEALTH_QUESTION;
    case 'topic-retention':
      return `현재 주제(${normalizeWhitespace(input.activeTopic)})를 다음 루프까지 유지해야 하는가?`;
  }
}

export function normalizeQuestionCandidate(candidate: string | null): string | null {
  if (!candidate) {
    return null;
  }

  let normalized = normalizeWhitespace(candidate)
    .replace(/^["'“”‘’]+|["'“”‘’]+$/gu, '')
    .replace(/[\r\n]+/gu, ' ');

  if (normalized.length === 0) {
    return null;
  }

  if (normalized.includes('?')) {
    normalized = `${normalized.slice(0, normalized.indexOf('?')).trim()}?`;
  } else {
    normalized = `${normalized.replace(/[.!]+$/u, '').trim()}?`;
  }

  const trimmedClause = normalized
    .replace(/\?$/u, '')
    .split(/[,:]/u)[0]
    ?.trim();

  if (trimmedClause && trimmedClause.length > 0 && `${trimmedClause}?`.length <= MAX_QUESTION_LENGTH) {
    normalized = `${trimmedClause}?`;
  }

  normalized = normalizeWhitespace(normalized);

  if (normalized.length === 0 || normalized.length > MAX_QUESTION_LENGTH) {
    return null;
  }

  if (!normalized.endsWith('?')) {
    return null;
  }

  if (DIARY_STYLE_PREFIX.test(normalized)) {
    return null;
  }

  if (/[;/]/u.test(normalized)) {
    return null;
  }

  if (/["“”‘’]/u.test(normalized)) {
    return null;
  }

  if ((normalized.match(/\?/gu) ?? []).length !== 1) {
    return null;
  }

  return normalized;
}

export function buildQuestion(input: QuestionGenerationInput): string | null {
  const target = chooseQuestionTarget(input);
  if (!target) {
    return null;
  }

  return normalizeQuestionCandidate(buildQuestionCandidate(target, input));
}

export function buildReflectionDraft(stimuli: StimulusResult[], context: RuntimeContext): string {
  if (stimuli.some((item) => item.nodeId === 'silence')) {
    return SILENCE_REFLECTION;
  }

  const titles = stimuli.map((item) => item.title).join(', ');
  const activeTopic = normalizeWhitespace(context.state.activeTopic) || '없음';
  const joined = stimuli.map((item) => item.stimulus).join(' / ');
  return `현재 루프는 ${titles} 자극을 통해 주제 ${activeTopic} 주변을 다시 비춘다. ${joined}`;
}

export function buildReflection(stimuli: StimulusResult[], context: RuntimeContext): ReflectionBuildResult {
  const reflection = buildReflectionDraft(stimuli, context);
  const question = buildQuestion({
    activeTopic: context.state.activeTopic,
    selfState: context.state.selfState,
    stimuli,
    reflection,
  });

  return {
    reflection,
    question,
  };
}
