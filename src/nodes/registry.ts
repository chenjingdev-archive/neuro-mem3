import type { NodeDefinition } from '../core/types.js';
import { systemTimeSensor } from '../sensors/system-time.sensor.js';
import { recentDialogueSensor } from '../sensors/recent-dialogue.sensor.js';
import { randomWordSensor } from '../sensors/random-word.sensor.js';
import { introspectionSensor } from '../sensors/introspection.sensor.js';
import { workspaceChangeSensor } from '../sensors/workspace-change.sensor.js';
import { memoryFragmentSensor } from '../sensors/memory-fragment.sensor.js';
import { weatherSensor } from '../sensors/weather.sensor.js';
import { silenceSensor } from '../sensors/silence.sensor.js';

export const nodeRegistry: NodeDefinition[] = [
  {
    id: 'time',
    title: '시간',
    description: '현재 시각과 하루 흐름을 자극으로 만든다.',
    sensor: systemTimeSensor,
    buildStimulus: (result) => `지금은 ${result.value}이다.`,
  },
  {
    id: 'recent-dialogue',
    title: '방금대화',
    description: '최근 세션의 발화를 짧은 자극으로 꺼낸다.',
    sensor: recentDialogueSensor,
    buildStimulus: (result) => `직전 대화의 잔향: ${result.value}`,
  },
  {
    id: 'random-word',
    title: '아무단어하나',
    description: '로컬 단어 목록에서 하나를 랜덤 추출한다.',
    sensor: randomWordSensor,
    buildStimulus: (result) => `뜬금없는 단어 하나: ${result.value}`,
  },
  {
    id: 'introspection',
    title: '내부명상',
    description: '최근 상태와 발화 경향을 메타적으로 본다.',
    sensor: introspectionSensor,
    buildStimulus: (result) => `내부 상태 점검: ${result.value}`,
  },
  {
    id: 'workspace-change',
    title: '작업공간변화',
    description: '로컬 작업공간의 의미 있는 변화를 한 줄로 요약한다.',
    sensor: workspaceChangeSensor,
    buildStimulus: (result) => `작업공간 변화 감지: ${result.value}`,
  },
  {
    id: 'memory-fragment',
    title: '기억파편',
    description: '로컬 메모리 조각 중 현재 주제와 닿는 한 조각을 꺼낸다.',
    sensor: memoryFragmentSensor,
    buildStimulus: (result) => `기억의 파편: ${result.value}`,
  },
  {
    id: 'weather',
    title: '날씨',
    description: '구성된 세션 위치의 날씨를 캐시 우선으로 한 줄 요약한다.',
    sensor: weatherSensor,
    buildStimulus: (result) => `날씨 감지: ${result.value}`,
  },
  {
    id: 'silence',
    title: '침묵',
    description: '새 자극이 없음을 하나의 의미 있는 상태로 취급한다.',
    sensor: silenceSensor,
    buildStimulus: (result) => result.value,
  },
];
