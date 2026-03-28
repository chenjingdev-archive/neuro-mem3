import type { NodeDefinition, RuntimeContext, SensorRunRecord } from './types.js';

function minutesSince(iso: string | null, now: Date): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  return (now.getTime() - new Date(iso).getTime()) / 60000;
}

function hasStrongTopicSignal(activeTopic: string): boolean {
  return activeTopic.trim().length >= 3;
}

function mediumNodeRequiresTopicSignal(nodeId: string): boolean {
  return nodeId === 'memory-fragment' || nodeId === 'question-gen';
}

function ranSensorRecently(records: SensorRunRecord[], sensorId: string, minIntervalMinutes: number, now: Date): boolean {
  const latestRun = records
    .filter((record) => record.sensorId === sensorId)
    .sort((left, right) => right.observedAt.localeCompare(left.observedAt))[0];

  if (!latestRun) {
    return false;
  }

  return minutesSince(latestRun.observedAt, now) < minIntervalMinutes;
}

function isMediumNodeEligible(node: NodeDefinition, context: RuntimeContext): boolean {
  if (mediumNodeRequiresTopicSignal(node.id) && !hasStrongTopicSignal(context.state.activeTopic)) {
    return false;
  }

  if (context.state.recentNodes.includes(node.id)) {
    return false;
  }

  if (ranSensorRecently(context.state.recentSensorRuns, node.sensor.id, node.sensor.minIntervalMinutes, context.now)) {
    return false;
  }

  return true;
}

function hasExternalBudgetPressure(context: RuntimeContext): boolean {
  return context.state.selfState.externalStimulusDebt !== 'low';
}

function isExternalNodeEligible(node: NodeDefinition, context: RuntimeContext): boolean {
  if (!hasExternalBudgetPressure(context)) {
    return false;
  }

  if (context.state.recentNodes.includes(node.id)) {
    return false;
  }

  if (ranSensorRecently(context.state.recentSensorRuns, node.sensor.id, node.sensor.minIntervalMinutes, context.now)) {
    return false;
  }

  return true;
}

function chooseInstantNodes(registry: NodeDefinition[], context: RuntimeContext): NodeDefinition[] {
  const selected: NodeDefinition[] = [];

  const timeNode = registry.find((node) => node.id === 'time');
  const dialogueNode = registry.find((node) => node.id === 'recent-dialogue');
  const introspectionNode = registry.find((node) => node.id === 'introspection');
  const randomNode = registry.find((node) => node.id === 'random-word');

  if (timeNode) selected.push(timeNode);
  if (dialogueNode) selected.push(dialogueNode);

  if (context.state.tickCount % 2 === 0 && introspectionNode) {
    selected.push(introspectionNode);
  } else if (randomNode) {
    selected.push(randomNode);
  }

  return selected;
}

function chooseEligibleMediumNodes(registry: NodeDefinition[], context: RuntimeContext): NodeDefinition[] {
  return registry.filter((node) => node.sensor.costTier === 'medium' && isMediumNodeEligible(node, context));
}

function chooseEligibleExternalNodes(registry: NodeDefinition[], context: RuntimeContext): NodeDefinition[] {
  return registry.filter((node) => node.sensor.costTier === 'external' && isExternalNodeEligible(node, context));
}

function chooseSilenceNode(registry: NodeDefinition[]): NodeDefinition[] {
  return registry.filter((node) => node.id === 'silence');
}

export function chooseNodes(registry: NodeDefinition[], context: RuntimeContext): NodeDefinition[] {
  const elapsed = minutesSince(context.state.lastTickAt, context.now);

  if (elapsed < 1) {
    return chooseSilenceNode(registry);
  }

  const selected = chooseInstantNodes(registry, context);
  selected.push(...chooseEligibleMediumNodes(registry, context));
  selected.push(...chooseEligibleExternalNodes(registry, context));

  return selected.length > 0 ? selected : chooseSilenceNode(registry);
}
