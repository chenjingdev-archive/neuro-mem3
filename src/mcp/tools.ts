import { getRuntimePaths, validateSessionId } from '../core/paths.js';
import { prepareSessionTurn, runSessionTurn } from '../core/turn.js';
import type { RunSessionTurnOptions } from '../core/turn.js';
import { readRecentEvents } from '../storage/event-log.js';
import { loadState } from '../storage/state-store.js';
import {
  DEFAULT_INSPECT_EVENTS_LIMIT,
  commitToolInputSchema,
  commitToolOutputSchema,
  inspectToolInputSchema,
  inspectToolOutputSchema,
  prepareToolInputSchema,
  prepareToolOutputSchema,
  type CommitToolInput,
  type CommitToolOutput,
  type InspectToolInput,
  type InspectToolOutput,
  type PrepareToolInput,
  type PrepareToolOutput,
} from './schemas.js';

export type SessionToolHandlerOptions = RunSessionTurnOptions;

type SchemaIssue = {
  path: Array<string | number>;
  message: string;
};

function formatSchemaIssues(issues: SchemaIssue[]): string {
  return issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : '<root>';
      return `${path}: ${issue.message}`;
    })
    .join('; ');
}

function toolError(toolName: string, phase: 'input invalid' | 'output invalid' | 'failed', error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(`${toolName} ${phase}: ${message}`);
}

function parseToolInput<T>(toolName: string, schema: { safeParse: (input: unknown) => unknown }, input: unknown): T {
  const result = schema.safeParse(input) as
    | { success: true; data: T }
    | { success: false; error: { issues: SchemaIssue[] } };

  if (!result.success) {
    throw toolError(toolName, 'input invalid', formatSchemaIssues(result.error.issues));
  }

  return result.data;
}

function parseToolOutput<T>(toolName: string, schema: { safeParse: (input: unknown) => unknown }, output: unknown): T {
  const result = schema.safeParse(output) as
    | { success: true; data: T }
    | { success: false; error: { issues: SchemaIssue[] } };

  if (!result.success) {
    throw toolError(toolName, 'output invalid', formatSchemaIssues(result.error.issues));
  }

  return result.data;
}

function normalizeToolSessionId(toolName: string, sessionId: string): string {
  try {
    return validateSessionId(sessionId);
  } catch (error) {
    throw toolError(toolName, 'input invalid', error);
  }
}

export async function handlePrepareTool(
  input: unknown,
  options: SessionToolHandlerOptions = {},
): Promise<PrepareToolOutput> {
  const parsed = parseToolInput<PrepareToolInput>('prepare', prepareToolInputSchema, input);
  const sessionId = normalizeToolSessionId('prepare', parsed.sessionId);

  try {
    const prepared = await prepareSessionTurn(sessionId, options);
    return parseToolOutput<PrepareToolOutput>('prepare', prepareToolOutputSchema, prepared);
  } catch (error) {
    throw toolError('prepare', 'failed', error);
  }
}

export async function handleCommitTool(
  input: unknown,
  options: SessionToolHandlerOptions = {},
): Promise<CommitToolOutput> {
  const parsed = parseToolInput<CommitToolInput>('commit', commitToolInputSchema, input);
  const sessionId = normalizeToolSessionId('commit', parsed.sessionId);

  try {
    const packet = await runSessionTurn(
      {
        sessionId,
        role: parsed.role,
        content: parsed.content,
        createdAt: parsed.createdAt,
      },
      options,
    );
    return parseToolOutput<CommitToolOutput>('commit', commitToolOutputSchema, packet);
  } catch (error) {
    throw toolError('commit', 'failed', error);
  }
}

export async function handleInspectTool(
  input: unknown,
  options: SessionToolHandlerOptions = {},
): Promise<InspectToolOutput> {
  const parsed = parseToolInput<InspectToolInput>('inspect', inspectToolInputSchema, input);
  const sessionId = normalizeToolSessionId('inspect', parsed.sessionId);

  try {
    const paths = getRuntimePaths(sessionId, { rootDir: options.rootDir });

    if (parsed.target === 'state') {
      const state = await loadState(paths);
      return parseToolOutput<InspectToolOutput>('inspect', inspectToolOutputSchema, {
        sessionId: paths.sessionId,
        target: 'state',
        state,
      });
    }

    const limit = parsed.limit ?? DEFAULT_INSPECT_EVENTS_LIMIT;
    const events = await readRecentEvents(paths, limit);
    return parseToolOutput<InspectToolOutput>('inspect', inspectToolOutputSchema, {
      sessionId: paths.sessionId,
      target: 'events',
      limit,
      events,
    });
  } catch (error) {
    throw toolError('inspect', 'failed', error);
  }
}

export const sessionToolDefinitions = {
  prepare: {
    name: 'prepare',
    title: 'Prepare Session Context',
    description: 'Read the latest bounded session packet without mutating runtime files.',
    inputSchema: prepareToolInputSchema,
    outputSchema: prepareToolOutputSchema,
    handler: handlePrepareTool,
  },
  commit: {
    name: 'commit',
    title: 'Commit Visible Turn',
    description: 'Persist one visible turn, run the session loop, and return the latest bounded packet.',
    inputSchema: commitToolInputSchema,
    outputSchema: commitToolOutputSchema,
    handler: handleCommitTool,
  },
  inspect: {
    name: 'inspect',
    title: 'Inspect Session Artifacts',
    description: 'Read persisted state or recent events for one session without mutating runtime files.',
    inputSchema: inspectToolInputSchema,
    outputSchema: inspectToolOutputSchema,
    handler: handleInspectTool,
  },
} as const;
