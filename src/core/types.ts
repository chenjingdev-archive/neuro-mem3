export type CostTier = 'instant' | 'medium' | 'external';

export type SessionId = string;

export type RuntimePaths = {
  rootDir: string;
  dataDir: string;
  sessionsDir: string;
  sessionId: SessionId;
  sessionDir: string;
  stateFile: string;
  eventsFile: string;
  dialogueFile: string;
  wordsFile: string;
  memoriesDir: string;
  sessionMemoriesDir: string;
  sessionDailyMemoriesDir: string;
  sessionExternalDir: string;
  weatherFile: string;
};

export type WeatherConfig = {
  label: string;
  latitude: number;
  longitude: number;
  timezone: string;
  countryCode?: string;
  query?: string;
};

export type WeatherSnapshot = {
  provider: 'open-meteo';
  normalizedLocation: string;
  label: string;
  latitude: number;
  longitude: number;
  timezone: string;
  observedAt: string;
  retrievedAt: string;
  isStale: boolean;
  summary: string;
  temperatureC: number | null;
  weatherCode: number | null;
  windSpeedKph: number | null;
};

export type WeatherCacheMetadata = {
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  failureReason: string | null;
  retryAfter: string | null;
  consecutiveFailures: number;
};

export type WeatherStoreRecord = {
  config: WeatherConfig | null;
  snapshot: WeatherSnapshot | null;
  metadata: WeatherCacheMetadata;
};

export type DailyCompressionState = {
  lastCompressedLocalDay: string | null;
  lastCompressedAt: string | null;
  lastDigestRelativePath: string | null;
};

export type DailyDigestRecord = {
  localDay: string;
  filePath: string;
  relativePath: string;
  content: string;
  updatedAt: string;
};

export type DailyCompressionResult = {
  sessionId: SessionId;
  localDay: string;
  written: boolean;
  skippedReason: 'already-compressed' | 'no-events' | null;
  digestPath: string | null;
  sourceEventCount: number;
  dialogueCount: number;
  lastCompressedAt: string | null;
};

export type SelfState = {
  verbosityTrend: 'unknown' | 'stable' | 'increasing' | 'decreasing';
  repetitionLevel: 'unknown' | 'low' | 'medium' | 'high';
  externalStimulusDebt: 'low' | 'medium' | 'high';
};

export type SensorRunRecord = {
  sensorId: string;
  observedAt: string;
};

export type WorkspaceSnapshot = {
  changedFiles: string[];
  untrackedFiles: string[];
  lastObservedAt: string | null;
};

export type RuntimeState = {
  lastTickAt: string | null;
  tickCount: number;
  activeTopic: string;
  recentNodes: string[];
  recentSensorRuns: SensorRunRecord[];
  workspaceSnapshot?: WorkspaceSnapshot;
  dailyCompression?: DailyCompressionState;
  selfState: SelfState;
};

export type DialogueMessage = {
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
};

export type VisibleTurnRole = Extract<DialogueMessage['role'], 'user' | 'assistant'>;

export type VisibleTurnInput = {
  sessionId: SessionId;
  role: VisibleTurnRole;
  content: string;
  createdAt?: string;
};

export type SensorResult = {
  sensorId: string;
  value: string;
  observedAt: string;
  cached?: boolean;
};

export type SensorDefinition = {
  id: string;
  costTier: CostTier;
  minIntervalMinutes: number;
  cacheable: boolean;
  get: (context: RuntimeContext) => Promise<SensorResult | null>;
};

export type StimulusResult = {
  nodeId: string;
  title: string;
  sensorId: string;
  costTier: CostTier;
  stimulus: string;
  rawValue: string;
};

export type QuestionGenerationInput = {
  activeTopic: string;
  selfState: SelfState;
  stimuli: StimulusResult[];
  reflection: string;
};

export type ReflectionBuildResult = {
  reflection: string;
  question: string | null;
};

export type NodeDefinition = {
  id: string;
  title: string;
  description: string;
  sensor: SensorDefinition;
  buildStimulus: (result: SensorResult, context: RuntimeContext) => string;
};

export type TickEvent = {
  type: 'tick';
  at: string;
  chosenNodeIds: string[];
  stimuli: StimulusResult[];
  reflection: string;
  question: string | null;
  state: RuntimeState;
};

export type ContextPacketStimulus = {
  nodeId: string;
  title: string;
  costTier: CostTier;
  stimulus: string;
};

export type ContextPacketSummary = {
  tickCount: number;
  activeTopic: string;
  recentNodeIds: string[];
  dialogueCount: number;
};

export type ContextPacket = {
  sessionId: SessionId;
  eventAt: string;
  recentStimuli: ContextPacketStimulus[];
  reflection: string;
  question: string | null;
  summary: ContextPacketSummary;
};

export type RuntimeContext = {
  now: Date;
  paths: RuntimePaths;
  state: RuntimeState;
  dialogue: DialogueMessage[];
};
