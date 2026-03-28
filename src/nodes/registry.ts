import type { NodeDefinition } from '../core/types.js';
import { systemTimeSensor } from '../sensors/system-time.sensor.js';
import { recentDialogueSensor } from '../sensors/recent-dialogue.sensor.js';
import { randomWordSensor } from '../sensors/random-word.sensor.js';
import { introspectionSensor } from '../sensors/introspection.sensor.js';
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
    id: 'silence',
    title: '침묵',
    description: '새 자극이 없음을 하나의 의미 있는 상태로 취급한다.',
    sensor: silenceSensor,
    buildStimulus: (result) => result.value,
  },
];
