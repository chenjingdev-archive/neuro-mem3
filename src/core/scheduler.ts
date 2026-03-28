import type { NodeDefinition, RuntimeContext } from './types.js';

function minutesSince(iso: string | null, now: Date): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  return (now.getTime() - new Date(iso).getTime()) / 60000;
}

export function chooseNodes(registry: NodeDefinition[], context: RuntimeContext): NodeDefinition[] {
  const elapsed = minutesSince(context.state.lastTickAt, context.now);

  if (elapsed < 1) {
    return registry.filter((node) => node.id === 'silence');
  }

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
