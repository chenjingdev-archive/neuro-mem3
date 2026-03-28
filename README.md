# neuro-mem

A local-first sensor-driven context runtime for context engineering.

## Product framing

`neuro-mem` is not a note app and not a memory product with sensors bolted on later.
It is a runtime that turns selected sensor inputs into short reflective context.

The project model is fixed around four concepts:

- **Node** = a stimulus category the runtime may ask for
- **Sensor** = the concrete source and acquisition rule that resolves a node into data
- **Loop** = choose nodes → run sensors → build stimulus → reflect → persist state + events
- **Silence** = an intentional outcome when no meaningful new stimulus should be emitted

This framing matters because memory is only one possible sensor input. The top-level product abstraction is the runtime loop, not a notebook.

## Examples of nodes and seams

Runnable stimulus nodes:

- time
- recent-dialogue
- random-word
- introspection
- memory-fragment
- workspace-change
- weather
- silence

Additional shipped reflection seam:

- bounded question-gen

## MVP

The first version is a local CLI runtime with:

- node registry
- sensor interface
- cost tiers (`instant`, `medium`, `external`)
- scheduler
- state file
- event log
- basic nodes: `time`, `recent-dialogue`, `random-word`, `introspection`, `silence`

Cost tiers are first-class scheduling inputs. They are not decorative metadata.

## CLI surface

The CLI is the orchestration and inspection surface for the runtime.
It should run the loop, list available node definitions, and inspect persisted runtime artifacts.
It should not become the container for business logic that belongs in core runtime modules.

### Initial command surface

- `pnpm neuro tick --session <sessionId>` — orchestration entrypoint that runs one loop tick for one session through core modules and prints the resulting event. It may coordinate scheduling, reflection, and persistence, but the command itself should not own those rules.
- `pnpm neuro turn --session <sessionId> "<content...>"` — mutating orchestration entrypoint that appends one visible `user`/`assistant` turn, delegates to `src/core/turn.ts`, and prints the bounded `ContextPacket` for that same session.
- `pnpm neuro compress --session <sessionId>` — retention-oriented orchestration entrypoint that delegates to `src/core/daily-compression.ts`, writes at most one session-scoped daily digest for the local day, and returns a bounded result describing write vs skip behavior.
- `pnpm neuro weather set --session <sessionId> "<location...>"` — mutating orchestration entrypoint that delegates location resolution and persistence into `src/core/weather.ts` and stores one session-scoped weather config without embedding geocoding policy in the CLI.
- `pnpm neuro nodes` — inspection command that lists the registered node catalogue and its sensor bindings. It should describe available runtime surfaces, not choose or execute business behavior.
- `pnpm neuro inspect state --session <sessionId>` — inspection command that reads persisted runtime state for one session and prints it without mutating it.
- `pnpm neuro inspect events --session <sessionId> -n 5` — inspection command that reads recent persisted tick events for one session and prints them without reinterpreting them.
- `pnpm neuro inspect weather --session <sessionId>` — inspection command that reads the persisted session weather config/cache record without mutating it.

### CLI boundary rules

- Keep command handlers thin: parse input, call core/storage modules, render output, and exit.
- Put scheduling, node selection, reflection, turn orchestration, and persistence policy in reusable modules below `src/cli.ts`.
- `src/core/turn.ts::runSessionTurn()` owns visible-turn ingest plus bounded packet assembly; the CLI should only pass arguments into it and render the result.
- New commands may orchestrate or inspect existing capabilities, but they should not introduce a second home for runtime rules.
- Inspection commands should be read-only unless a command is explicitly framed as a mutating runtime operation.
- If a future command needs non-trivial branching or stateful policy, extract that behavior into a core module first and let the CLI call it.

## Runtime files

Mutable runtime artifacts are session-scoped under `data/sessions/<sessionId>/`, while shared read-only assets stay global:

- `data/sessions/<sessionId>/state.json` — persisted runtime state for one session, including the `dailyCompression` ledger once retention runs
- `data/sessions/<sessionId>/events.jsonl` — append-only event log for one session
- `data/sessions/<sessionId>/dialogue.jsonl` — local dialogue buffer for the `recent-dialogue` sensor in one session
- `data/sessions/<sessionId>/external/weather.json` — persisted weather config, cached snapshot, and failure metadata for one session
- `data/sessions/<sessionId>/memories/daily/YYYY-MM-DD.md` — generated daily compression digest for one session and one local day
- `data/words.txt` — shared source list for random words
- `data/memories/*.md` — shared optional memory fragments for later sensors/nodes

## Session turn contract

`src/core/turn.ts::runSessionTurn()` is the reusable append → load → tick seam for visible turns.
It validates the session-scoped input, appends one dialogue message, delegates one tick to `src/core/loop.ts::runTickForSession()`, and returns a bounded `ContextPacket` for that same session.

```ts
{
  sessionId: string;
  eventAt: string;
  recentStimuli: Array<{
    nodeId: string;
    title: string;
    costTier: 'instant' | 'medium' | 'external';
    stimulus: string;
  }>;
  reflection: string;
  question: string | null;
  summary: {
    tickCount: number;
    activeTopic: string;
    recentNodeIds: string[];
    dialogueCount: number;
  };
}
```

The packet intentionally excludes full dialogue history, full event history, raw sensor values, and the entire persisted state blob.
Use `pnpm neuro inspect state --session <sessionId>` and `pnpm neuro inspect events --session <sessionId> -n 1` when you need the full persisted artifacts instead of the bounded packet.

### Local verification path

- `pnpm neuro turn --session alpha-contract "alpha visible turn"` and confirm the returned packet contains only `sessionId`, `eventAt`, `recentStimuli`, `reflection`, `question`, and `summary`
- `pnpm neuro turn --session beta-contract "beta visible turn"` and confirm neither packet includes the other session's content
- inspect `data/sessions/alpha-contract/` and `data/sessions/beta-contract/` to confirm state/event/dialogue files stay isolated per session
- run `node scripts/verify-session-turn-loop.mjs` to mechanically prove invalid-session rejection, multi-session isolation, and bounded packet output

## MCP session server contract

`src/mcp/server.ts` exposes the same session turn services through a frontend-neutral stdio MCP server.
Build the shipped entrypoint with `pnpm run build`, then spawn `node dist/mcp/server.js`.
Use `NEURO_MEM_ROOT_DIR=/absolute/path` only when tests or embeddings intentionally need the runtime rooted somewhere other than the repo.
Codex and Claude Code stay thin hosts over this existing `prepare` / `commit` / `inspect` seam; do not add frontend-specific runtime branches, tools, or storage paths.

### MCP tool semantics

- `prepare` reads the latest bounded session packet without mutating runtime files. A fresh session returns `hasContext: false` and `packet: null` without creating `data/sessions/<sessionId>/`.
- `commit` validates one visible `user` or `assistant` turn, persists the dialogue + tick update for that session, and returns the latest bounded `ContextPacket`.
- `inspect` reads persisted `state` or bounded recent `events` for one session without mutation. MCP clients should call `inspect` instead of reading `data/sessions/<sessionId>/...` directly.
- Keep `pnpm neuro inspect state --session <sessionId>` and `pnpm neuro inspect events --session <sessionId> -n 1` as the parity and drift-debug surface when MCP results need comparison against persisted artifacts.

### Host setup for Codex and Claude Code

The repo-owned host guidance lives in `AGENTS.md` for Codex and `CLAUDE.md` for Claude Code.
Both hosts must use the same session protocol over the existing backend seam:

- Use the existing MCP server named `neuro`.
- Keep one stable `sessionId` per visible multi-turn flow.
- Call `prepare` before any visible turns for that `sessionId`.
- Call `commit` for each visible `user` and `assistant` turn on that same `sessionId`.
- Reserve `inspect` for debug/parity with explicit `sessionId` plus target (`state` or `events`).
- Do not read runtime files directly from the host; use `inspect`, `pnpm neuro inspect state --session <sessionId>`, and `pnpm neuro inspect events --session <sessionId> -n 1` for parity.

#### `sessionId` validity rules

Copy the source-of-truth rules from `src/core/paths.ts::validateSessionId()` exactly:

- `sessionId` must not be blank.
- `sessionId` must not include surrounding whitespace.
- `sessionId` must not contain path separators or traversal tokens.
- `sessionId` must use only letters, numbers, hyphens, and underscores.
- Regex boundary: `/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/`

#### Codex global config

Add the server to `~/.codex/config.toml` with an absolute built entrypoint path plus repo `cwd`:

```toml
[mcp_servers.neuro]
command = "node"
args = ["/absolute/path/to/neuro-mem/dist/mcp/server.js"]
cwd = "/absolute/path/to/neuro-mem"
```

- Keep the entrypoint absolute because the global Codex config does not live in this repo.
- Run `pnpm run build` after TypeScript changes so `dist/mcp/server.js` stays current.

#### Claude Code project config

This repo ships the project-local Claude Code wrapper in `.mcp.json`:

```json
{
  "mcpServers": {
    "neuro": {
      "command": "node",
      "args": ["dist/mcp/server.js"]
    }
  }
}
```

- Keep the top-level `mcpServers` wrapper.
- Keep `args` exactly `["dist/mcp/server.js"]`.
- Do not set `NEURO_MEM_ROOT_DIR` for normal repo-local usage.

#### Troubleshooting and parity

- if `neuro` does not appear, run `pnpm run build` and confirm Codex still points at an absolute `dist/mcp/server.js` path with `cwd`, or that Claude still has the repo-owned `.mcp.json`
- if a host reports invalid `inspect` arguments, rerun with an explicit `sessionId`, target `state` or `events`, and a small `limit` such as `1` for events
- do not read runtime files directly from the host; use `inspect`, `pnpm neuro inspect state --session <sessionId>`, and `pnpm neuro inspect events --session <sessionId> -n 1`
- run `node scripts/verify-frontend-setup.mjs` and `node scripts/verify-codex-visible-flow.mjs` when host setup or parity behavior drifts

### MCP local verification path

- run `pnpm run build` and then `node dist/mcp/server.js` to confirm the built stdio entrypoint starts cleanly
- run `node scripts/verify-mcp-session-tools.mjs` to mechanically prove tool discovery, invalid-input failures, prepare no-write behavior, commit/inspect parity, and cross-session isolation
- run `node scripts/verify-frontend-setup.mjs` to mechanically prove Codex/Claude host docs and `.mcp.json` stay aligned with the session protocol
- compare MCP `prepare`/`commit`/`inspect` results against `pnpm neuro turn --session <sessionId> "<content...>"` and the CLI inspect commands when investigating drift

## Instant node specification

The current instant-tier catalogue is defined in `src/nodes/registry.ts` and executed through `src/core/loop.ts`.
For every instant node, the loop persists the same event-level envelope in `TickEvent.stimuli[]`:

```ts
{
  nodeId: string;
  title: string;
  sensorId: string;
  costTier: 'instant';
  rawValue: string;
  stimulus: string;
}
```

Each sensor returns `SensorResult` from `src/core/types.ts`:

```ts
{
  sensorId: string;
  value: string;
  observedAt: string;
  cached?: boolean;
}
```

### `time`

- **Source**: `src/sensors/system-time.sensor.ts` reads `context.now` and derives weekday, `HH:MM`, and day-part (`새벽`/`오전`/`오후`/`저녁`/`밤`).
- **Cost**: `instant`
- **Raw value shape**: string formatted as `{weekday} {HH:MM}, {dayPart}`. Example: `토요일 10:40, 오전`.
- **Stimulus sentence shape**: `지금은 {rawValue}이다.`
- **Reflection interaction**: contributes concrete temporal grounding to the joined reflection body; it does not change question selection on its own.
- **Local verification path**:
  - `pnpm neuro tick --session demo-time` and inspect the latest `stimuli[]` entry where `nodeId === "time"`
  - confirm `sensorId === "system-time"`, `costTier === "instant"`, and the stimulus starts with `지금은 `

### `recent-dialogue`

- **Source**: `src/sensors/recent-dialogue.sensor.ts` reads `context.dialogue.slice(-3)` from `data/sessions/<sessionId>/dialogue.jsonl` via `src/storage/dialogue-store.ts`.
- **Cost**: `instant`
- **Raw value shape**: either `role: content | role: content | ...` for up to the last 3 messages, or the fallback string `최근 대화가 비어 있다.`
- **Stimulus sentence shape**: `직전 대화의 잔향: {rawValue}`
- **Reflection interaction**: contributes recent conversational residue to the joined reflection body; downstream state update also treats this node as a repetition signal by forcing `selfState.repetitionLevel` to `medium` in `src/core/loop.ts`.
- **Local verification path**:
  - `pnpm neuro turn --session demo-dialogue "hello recent dialogue"` to append one visible turn and emit a bounded packet for that session
  - `pnpm neuro inspect events --session demo-dialogue -n 1` and inspect the latest `stimuli[]` entry where `nodeId === "recent-dialogue"`
  - confirm `rawValue` is either the fallback string or a pipe-joined list of the latest dialogue entries from `data/sessions/demo-dialogue/dialogue.jsonl`
  - confirm the stored event state still shows `recentNodes` including `recent-dialogue`

### `random-word`

- **Source**: `src/sensors/random-word.sensor.ts` reads `data/words.txt` through `context.paths.wordsFile`, trims blank lines, and chooses one entry with `pickRandom()`.
- **Cost**: `instant`
- **Raw value shape**: one non-empty string token selected from the local corpus. Example: `threshold`.
- **Stimulus sentence shape**: `뜬금없는 단어 하나: {rawValue}`
- **Reflection interaction**: contributes lexical disruption to the joined reflection body and takes precedence in question generation; when present, `src/reflection/reflect.ts` asks `이 단어를 현재 활성 주제와 연결할 수 있는가?`.
- **Local verification path**:
  - `pnpm neuro tick --session demo-random` until a `random-word` stimulus appears, then inspect the matching `stimuli[]` entry
  - confirm `rawValue` exists as an exact line in `data/words.txt`
  - confirm `question === "이 단어를 현재 활성 주제와 연결할 수 있는가?"` when this node is present

### `introspection`

- **Source**: `src/sensors/introspection.sensor.ts` derives a meta-summary from the last 5 dialogue contents plus `context.state.activeTopic`.
- **Cost**: `instant`
- **Raw value shape**: semicolon-delimited string `verbosity={trend}; repetition={level}; activeTopic={topic}` where `trend ∈ {increasing, stable, decreasing}` and `level ∈ {low, medium, high}`.
- **Stimulus sentence shape**: `내부 상태 점검: {rawValue}`
- **Reflection interaction**: contributes self-observation to the joined reflection body and feeds the loop-health branch only when the introspection cues themselves actually signal over-explaining (`verbosity=increasing` or `repetition=medium/high`) and no `random-word` stimulus already won lexical priority.
- **Local verification path**:
  - `pnpm neuro tick --session demo-introspection` and inspect the latest `stimuli[]` entry where `nodeId === "introspection"`
  - confirm `rawValue` includes the `verbosity=`, `repetition=`, and `activeTopic=` segments
  - confirm the emitted question matches the loop-health question when the raw introspection cue shows `verbosity=increasing` or `repetition=medium/high` and no `random-word` stimulus is present

### `silence`

- **Source**: `src/sensors/silence.sensor.ts` emits a deliberate fallback from `context.now`; the scheduler selects this node only when no other node is chosen.
- **Cost**: `instant`
- **Raw value shape**: fixed string `의미 있는 새 자극 없음`
- **Stimulus sentence shape**: identical to raw value; `src/nodes/registry.ts` returns `result.value` directly.
- **Reflection interaction**: overrides normal joined reflection composition. When `silence` is present, `src/reflection/reflect.ts` emits `새로운 자극이 충분하지 않다. 억지 해석보다 상태 보존이 낫다.` instead of concatenating stimuli.
- **Local verification path**:
  - force or simulate a scheduler path that returns only `silence` and run `pnpm neuro tick --session demo-silence`
  - confirm the sole stimulus has `nodeId === "silence"` and `stimulus === "의미 있는 새 자극 없음"`
  - confirm `reflection` equals the silence-specific fallback sentence

## Local medium node specification

The next local-first tier sits between instant sensors and future external APIs. These nodes may read more local material or do bounded retrieval work, but they still have to preserve the loop's fast-fail character.

`memory-fragment`, `workspace-change`, and bounded `question-gen` are now implemented local medium-tier paths.

### `memory-fragment`

- **Source**: local markdown files under `data/memories/*.md` via `context.paths.memoriesDir` from `src/core/paths.ts`. The current sample file is `data/memories/today.md`; future work may swap this directory read for a memory store without changing the node contract.
- **Cost**: `medium`
- **Why medium**: unlike `recent-dialogue`, this node has to scan multiple local notes, split them into candidate sentences, and rank them against the active topic and recent loop residue. It stays local-first, but it is more than a constant-time tail read.
- **Input assumptions**:
  - each memory file is plain text or markdown that can be reduced to short prose lines or sentences
  - markdown structure (`#`, `-`, emphasis) may exist, but retrieval should score text content, not headings alone
  - the node reads only local files for MVP; no network lookup or embedding service is required
- **Candidate extraction rule**:
  - normalize each file into sentence-like spans by splitting on line breaks and sentence punctuation
  - discard blank spans and spans shorter than a useful thought fragment
  - keep the original sentence text; do not paraphrase at sensor level
- **Selection rule**:
  - score candidates by a bounded local heuristic over three signals:
    1. **Recency** — prefer files modified most recently, or the latest memory-store timestamp when a store exists later
    2. **Repetition / reinforcement** — prefer fragments that echo the current `activeTopic`, recent dialogue terms, or recently repeated concerns strongly enough to be relevant
    3. **Residual topic** — prefer fragments that mention adjacent but not identical wording around the current topic, so the node can widen context slightly instead of only mirroring the same phrase
  - choose at most one top fragment for MVP; ties break toward the more recent file
  - if no candidate clears a minimal relevance threshold, treat the node as a miss rather than emitting weak filler
- **Raw value shape**: one exact sentence or short phrase excerpted from memory, with optional lightweight provenance such as the source filename handled outside the user-facing stimulus if needed later. The raw memory text itself should remain short enough to inspect directly in `TickEvent.stimuli[]`.
- **Output bound**:
  - emit exactly one fragment
  - target a single sentence
  - hard cap at roughly 140 characters or two short clauses; trim rather than spill multiple sentences
  - never dump an entire markdown note or list block into one stimulus
- **Stimulus sentence shape**: `기억의 파편: {rawValue}`
- **Reflection interaction**:
  - acts as a medium-cost topical nudge, not as the dominant product abstraction
  - should help the reflection reconnect the active topic to older local residue without turning the loop into journaling
  - if a stronger instant stimulus already carries the same wording, the scheduler may skip `memory-fragment` to avoid repetition debt
- **Sparse / absence behavior**:
  - if `data/memories/` is missing, empty, or only contains unusable fragments, the node returns no result and the scheduler continues with instant nodes or `silence`
  - absence is normal and should not be logged as a hard failure for MVP
  - malformed individual files should be skipped locally while leaving the rest of the directory readable
- **Graceful degradation contract**:
  - on sparse memory, the runtime should degrade to `recent-dialogue`, `random-word`, `introspection`, or `silence` without blocking the tick
  - on overly long memory text, truncate to the output cap instead of leaking large note bodies into reflection
  - on ambiguous matches, prefer no fragment over a low-confidence fragment
- **Local verification path**:
  - run `pnpm run test -- tests/memory-fragment.sensor.test.ts` to prove sparse-memory fallback, bounded output, and a positive medium-tier selection case
  - run `node scripts/verify-memory-fragment-runtime.mjs` to prove one temp-root session emits a bounded `memory-fragment` stimulus while a weak-topic session still falls back to the existing instant branch
  - inspect `src/sensors/memory-fragment.sensor.ts` and confirm the node stays local-first, clamps raw output to 140 characters, and prefers `null` over low-confidence filler

### `workspace-change`

- **Source**: local workspace scan that combines the persisted `workspaceSnapshot` slot in `RuntimeState` (`src/core/types.ts`, saved by `src/storage/state-store.ts`) with a fresh read of `git status --short --untracked-files=normal` and file metadata (`mtimeMs`, existence) under the repo root. It stays local-first and does not depend on GitHub/GitLab APIs or a long-lived file watcher.
- **Cost**: `medium`
- **Why medium**: unlike instant sensors, this node may ask Git for working-tree status and stat multiple candidate paths before deduping against the last snapshot. That is still local and bounded, but it is not a constant-time tail read.
- **Meaningful change promotion rule**:
  - promote tracked modifications, adds, deletes, or renames in meaning-bearing paths such as `src/`, `scripts/`, `README.md`, `data/memories/`, and `data/words.txt`
  - promote a newly seen untracked file when it lands in a meaning-bearing path and is not hidden/generated noise
  - promote a path whose `mtimeMs` advanced after `workspaceSnapshot.lastObservedAt` even before it becomes a committed Git delta, so purely local edits can surface in the loop
  - collapse multiple eligible paths into one workspace digest instead of emitting one stimulus per file
- **Noise suppression**:
  - ignore the runtime's own persistence churn in `data/sessions/<sessionId>/state.json` and `data/sessions/<sessionId>/events.jsonl`
  - ignore `data/sessions/<sessionId>/dialogue.jsonl` for this node because `recent-dialogue` already turns dialogue edits into a dedicated stimulus
  - ignore generated or editor-only noise such as `.gsd/`, `dist/`, `node_modules/`, `.DS_Store`, swap files, logs, and temp/cache directories
  - if only ignored paths changed, treat the scan as no meaningful workspace change
- **No-change / silence behavior**:
  - if the normalized `changedFiles` + `untrackedFiles` set is empty after filtering, return no result
  - if the current normalized snapshot matches the previous snapshot exactly, return no result rather than repeating the same stimulus every tick
  - still advance `lastObservedAt` when a scan finishes so future `mtime` comparisons stay anchored locally
  - the scheduler should fall back to other instant nodes or `silence`; a clean repo is normal, not an error
- **Raw value shape**: one short digest string summarizing the meaningful delta, for example `tracked=2; untracked=1; paths=README.md, src/core/loop.ts, scripts/verify-workspace-change-spec.mjs`. Keep paths relative to repo root and cap the list to the first few representative entries.
- **Output bound**:
  - emit one workspace digest per tick at most
  - keep the summary short enough to inspect directly inside `TickEvent.stimuli[]`
  - prefer counts plus 1-3 representative relative paths over a full file listing
- **Stimulus sentence shape**: `작업공간 변화 감지: {rawValue}`
- **Reflection interaction**:
  - gives the loop local situational awareness about in-progress implementation work without redefining the product around Git
  - should pair well with `time`, `introspection`, or `memory-fragment`, but repeated identical workspace deltas should not accumulate reflection debt
  - a large but low-signal churn burst should still collapse to one bounded stimulus or no stimulus after filtering
- **Graceful degradation contract**:
  - if Git is unavailable, the directory is not a repo, or `git status` fails, degrade to filesystem-only detection using `mtimeMs` and new-file existence in the meaning-bearing paths
  - if `stat` fails for one candidate path, skip that path and continue scanning the rest
  - if the scan finds no meaningful delta, return no result and let the loop continue without blocking
- **Local verification path**:
  - run `pnpm run test -- tests/workspace-change.sensor.test.ts tests/workspace-change.runtime.test.ts` to prove meaningful change promotion, unchanged-snapshot silence, Git fallback, and ignored `data/sessions/` churn suppression
  - run `node scripts/verify-workspace-change-spec.mjs` and confirm this section still mentions Git status, file timestamps, new-file promotion, noise suppression, graceful degradation, and no-change behavior
  - use an ignored path like `data/sessions/demo-workspace/events.jsonl` as the negative control when checking that runtime self-writes stay silent
  - run `node scripts/verify-workspace-change-runtime.mjs` to prove a temp git repo emits a bounded workspace digest for one meaningful path while ignored/runtime-generated churn stays silent

### `question-gen`

- **Source**: implemented in-process question builder that reads `context.state.activeTopic`, `context.state.selfState`, the current tick's chosen stimuli, and the short reflection draft produced in `src/reflection/reflect.ts`. It stays in-process and does not call an LLM, network API, or a second retrieval pipeline.
- **Cost**: `medium`
- **Why medium**: the node does not fetch external data, but it still has to synthesize several local signals into one bounded question candidate and should not run on every tick just because the runtime has a `question` slot.
- **Input boundary**:
  - use `context.state.activeTopic` as the primary anchor for topical continuity
  - use `context.state.selfState.verbosityTrend` and `context.state.selfState.repetitionLevel` as loop-health signals
  - use the already selected stimuli plus the short reflection draft from `src/reflection/reflect.ts` instead of rereading full dialogue or memory sources directly
  - inherit the shortness rule already recorded in `.gsd/KNOWLEDGE.md`: `Reflection outputs should stay short; this is a loop engine, not a journaling system.`
- **Generation rule**:
  - choose exactly one question target for the tick: lexical-bridge when a `random-word`-style disruption is present, loop-health challenge when verbosity/repetition suggest over-explaining, topic-retention check when an `activeTopic` exists but no stronger cue wins, otherwise no question
  - treat the current `buildQuestion()` targets in `src/reflection/reflect.ts` as the baseline examples to preserve: `이 단어를 현재 활성 주제와 연결할 수 있는가?`, `지금 루프는 설명보다 질문을 더 만들어내고 있는가?`, `현재 주제({activeTopic})를 다음 루프까지 유지해야 하는가?`
  - normalize the winning candidate once; do not emit multiple alternatives or a question-plus-explanation bundle
- **Raw value shape**: one short Korean interrogative string with no newline and no surrounding narrative.
- **Output constraints**:
  - emit exactly one question or `null`
  - keep it to a single sentence that ends with `?`
  - hard-cap it to one short clause or roughly 90 characters after interpolation
  - forbid lists, slashes, semicolon chains, quoted monologue, or multi-question bundles
  - forbid diary-style lead-ins such as `나는`, `지금은`, `오늘은`, or any first-person self-talk before the question
- **Stimulus / event contract**:
  - the primary consumer is the existing `TickEvent.question` field; `question-gen` should not invent a second long-form journal surface or a duplicate `question-gen` entry inside `TickEvent.stimuli[]`
  - if future observability needs a diagnostic label, keep it shorter than the question itself and avoid duplicating the reflection body inside `TickEvent.stimuli[]`
- **Reflection interaction**:
  - run after the short reflection body is composed so the loop stays `reflection + one question`, not `reflection + second paragraph`
  - use the question to sharpen or redirect the next loop, not to append more autobiographical prose
  - when reflection is already at risk of over-explaining, prefer the shortest viable interrogative over a richer summary
- **Graceful degradation contract**:
  - if there is no `activeTopic` and no meaningful local cue, return `null` instead of generic filler
  - if a generated candidate violates the constraints above, normalize it once and drop it if it still reads like journaling
  - if the upstream reflection is silence-only, either reuse the concise topic-retention form or emit `null`; never add a diary-style recovery paragraph
- **Local verification path**:
  - run `pnpm run test -- tests/question-gen.test.ts tests/session-turn-service.test.ts tests/mcp-session-tools.test.ts` to prove target selection, bounded normalization, packet/event separation, and medium-context packet parity
  - run `node scripts/verify-question-gen-spec.mjs` and confirm this section still mentions `activeTopic`, `selfState`, the knowledge shortness rule, `TickEvent.question`, one-question constraints, anti-journaling rules, and `null` fallback behavior
  - run `node scripts/verify-question-gen-runtime.mjs` to prove built runtime code emits one bounded topic-retention or random-word question when warranted and `null` on the sub-minute silence path
  - use `pnpm neuro inspect events --session demo-question -n 1` only as the read-only drift-debug surface when a live packet/question mismatch needs inspection

## External weather pilot

`weather` is now the first shipped external node. `news` and `web search` remain deferred until the shared external rollout contract is proven further.

### `weather`

- **Source**: `src/sensors/weather.sensor.ts` delegates to `src/core/weather.ts`, which resolves one session weather config through Open-Meteo geocoding and reads one current weather snapshot through Open-Meteo forecast/current APIs.
- **Cost**: `external`
- **Why external**: unlike local medium nodes, this path depends on cache-first live network reads and must therefore prove provenance, stale-read reuse, persisted failure state, and low-frequency scheduling before broader external breadth lands.
- **Configuration surface**:
  - configure one session with `pnpm neuro weather set --session <sessionId> "<location...>"`
  - inspect the persisted record with `pnpm neuro inspect weather --session <sessionId>`
  - the persisted artifact is `data/sessions/<sessionId>/external/weather.json`
- **Cache / failure contract**:
  - fresh TTL: 30 minutes
  - stale-read window: up to 6 hours after `retrievedAt`
  - failure cooldown: 30 minutes via persisted `retryAfter`
  - persisted metadata: `lastSuccessAt`, `lastFailureAt`, `failureReason`, `retryAfter`, `consecutiveFailures`
- **Provenance labels**:
  - provider: `open-meteo`
  - normalized location: stable lat/lon + timezone key in the persisted snapshot
  - human label: resolved place label from geocoding (for example `Seoul, South Korea`)
  - timing: `observedAt` from the upstream weather payload plus local `retrievedAt`
  - freshness: `live` vs `stale`
- **Raw value shape**: one bounded summary string such as `Seoul, South Korea 현재 3.9°C, 코드 1, 바람 2.9km/h [open-meteo live]`.
- **Stimulus sentence shape**: `날씨 감지: {rawValue}`
- **Scheduler / loop interaction**:
  - `weather` only becomes scheduler-eligible once `selfState.externalStimulusDebt` rises above `low`
  - local medium nodes still outrank external nodes in the same tick
  - the loop emits at most one non-instant stimulus across medium/external tiers per tick
  - successful medium or external stimuli reset `externalStimulusDebt` back to `low`
- **Graceful degradation contract**:
  - if the session is unconfigured or the stored config is invalid, return no weather stimulus and keep the loop on the existing local branch
  - if a fresh cache entry exists, reuse it without a network call
  - if a live fetch fails but a stale snapshot is still inside the 6-hour window, emit the stale labeled snapshot
  - if retry cooldown is active and no usable stale snapshot exists, skip the node cleanly instead of hammering the upstream API
- **Local verification path**:
  - run `pnpm run test -- tests/weather-store.test.ts tests/weather.service.test.ts tests/weather.cli.test.ts tests/weather.runtime.test.ts tests/session-turn-service.test.ts`
  - run `node scripts/verify-weather-spec.mjs` to confirm this section still pins cache-first weather behavior while keeping `news` and `web search` deferred
  - run `node scripts/verify-weather-service.mjs` to prove built service code resolves one configured session, writes one live weather snapshot, and later falls back to one stale labeled snapshot after a mocked upstream failure
  - run `node scripts/verify-weather-runtime.mjs` to prove built loop code emits one bounded configured weather stimulus, reuses stale cache through retry cooldown, and skips an unconfigured control session cleanly

## Session-scoped daily compression loop

Daily compression is now a shipped retention loop, but it remains a separate cadence from realtime ticking.

- **Command surface**: `pnpm neuro compress --session <sessionId>` delegates to `src/core/daily-compression.ts` and returns a bounded JSON result with `written`, `skippedReason`, `digestPath`, `sourceEventCount`, `dialogueCount`, and `lastCompressedAt`.
- **Cadence**: separate cadence: run at most once per local day for one session. It must not run inside `pnpm neuro tick`, is not a prerequisite for `runTick()`, and must never block the realtime loop.
- **Inputs**: one local day of persisted session artifacts from `data/sessions/<sessionId>/events.jsonl`, `data/sessions/<sessionId>/state.json`, and `data/sessions/<sessionId>/dialogue.jsonl`.
- **Generated digest path**: `data/sessions/<sessionId>/memories/daily/YYYY-MM-DD.md`.
- **Digest shape**: one bounded markdown digest containing a header plus short lines for `active topic`, `recurring nodes`, `carried question`, `dialogue residue`, and `notable stimuli`.
- **Retention purpose**: reduce medium-term retrieval cost without replaying the whole day as journal text.
- **Runtime interaction**: the digest is a session-scoped retention artifact, not a new node. Later ticks may let `memory-fragment` reuse the current session's daily digests alongside the shared global memory tree, but never another session's retained output.
- **Graceful degradation**:
  - if the session has no events for the local day, return `written: false` with `skippedReason: "no-events"`
  - if that session already compressed the same local day, return `written: false` with `skippedReason: "already-compressed"`
  - keep the once-per-day ledger in `state.dailyCompression` so the behavior is inspectable and survives process restarts
- **Local verification path**:
  - run `pnpm run test -- tests/daily-memory-store.test.ts tests/daily-compression.service.test.ts tests/daily-compression.cli.test.ts tests/daily-compression.integration.test.ts`
  - run `node scripts/verify-daily-compression-service.mjs` to prove built service code writes one bounded per-session digest and skips repeated same-local-day runs
  - run `node scripts/verify-daily-compression-runtime.mjs` to prove the built runtime path covers `compress` → retained digest → later `memory-fragment` reuse without cross-session leakage
  - run `node scripts/verify-daily-compression-spec.mjs` to confirm this section still pins the shipped session-scoped retention contract

## Core boundary map

| Runtime artifact | Owning module boundary | Why it owns it |
|---|---|---|
| Runtime path resolution | `src/core/paths.ts` | Computes the single canonical file/directory layout under `data/`, including `data/sessions/<sessionId>/` for mutable artifacts. |
| Shared runtime contracts | `src/core/types.ts` | Defines `RuntimeState`, `TickEvent`, `DialogueMessage`, `WorkspaceSnapshot`, `ContextPacket`, node/sensor contracts, and context shape. |
| State persistence | `src/storage/state-store.ts` | Loads and saves `RuntimeState` to `data/sessions/<sessionId>/state.json`. |
| Event persistence | `src/storage/event-log.ts` | Appends and reads `TickEvent` entries from `data/sessions/<sessionId>/events.jsonl`. |
| Dialogue persistence | `src/storage/dialogue-store.ts` | Loads `DialogueMessage[]` from `data/sessions/<sessionId>/dialogue.jsonl` for dialogue-aware sensors. |
| Registered node catalogue | `src/nodes/registry.ts` | Owns the list of runnable nodes and binds each node to one sensor. |
| Sensor acquisition | `src/sensors/*.sensor.ts` | Each sensor file owns one concrete acquisition rule and returns `SensorResult`. |
| Words corpus surface | `src/core/paths.ts` → `data/words.txt`, consumed by `src/sensors/random-word.sensor.ts` | Path ownership stays central; sensor ownership stays on reading/parsing the corpus. |
| Memory fragment surface | `src/core/paths.ts` → `data/memories/` | The path is reserved now so later memory sensors land in a known place without redefining storage layout. |
| Workspace snapshot slot | `src/core/types.ts` + `src/storage/state-store.ts` | The shape lives in core types; persistence lives in the state store as part of `RuntimeState`; future `workspace-change` sensing should diff against this slot instead of inventing a second cache. |

This leaves one owner per runtime artifact. When a new sensor or store is added, it should extend one of these boundaries rather than invent a second source of truth.

## Architecture

```txt
src/
  cli/
  core/
  nodes/
  sensors/
  reflection/
  storage/
  utils/
```

## Loop shape

```txt
tick
→ choose nodes
→ run sensors
→ build stimulus text
→ create short reflection
→ persist updated state
→ append event log
```

## Boundary rules

- Nodes and sensors are separate concepts and should stay separate in code and docs.
- Silence is a valid node result, not an error case or missing data.
- Reflection stays short; this is a loop engine, not a journaling system.
- Memory is one possible input source, not the product definition.
