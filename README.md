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

## Examples of nodes

- time
- recent-dialogue
- random-word
- introspection
- memory-fragment
- workspace-change
- question-gen
- silence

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

- `pnpm neuro tick` — orchestration entrypoint that runs one loop tick through core modules and prints the resulting event. It may coordinate scheduling, reflection, and persistence, but the command itself should not own those rules.
- `pnpm neuro nodes` — inspection command that lists the registered node catalogue and its sensor bindings. It should describe available runtime surfaces, not choose or execute business behavior.
- `pnpm neuro inspect state` — inspection command that reads persisted runtime state and prints it without mutating it.
- `pnpm neuro inspect events` — inspection command that reads recent persisted tick events and prints them without reinterpreting them.

### CLI boundary rules

- Keep command handlers thin: parse input, call core/storage modules, render output, and exit.
- Put scheduling, node selection, reflection, and persistence policy in reusable modules below `src/cli.ts`.
- New commands may orchestrate or inspect existing capabilities, but they should not introduce a second home for runtime rules.
- Inspection commands should be read-only unless a command is explicitly framed as a mutating runtime operation.
- If a future command needs non-trivial branching or stateful policy, extract that behavior into a core module first and let the CLI call it.

## Runtime files

- `data/state.json` — persisted runtime state
- `data/events.jsonl` — append-only event log
- `data/dialogue.jsonl` — local dialogue buffer for the `recent-dialogue` sensor
- `data/words.txt` — source list for random words
- `data/memories/*.md` — optional memory fragments for later sensors/nodes

## Core boundary map

| Runtime artifact | Owning module boundary | Why it owns it |
|---|---|---|
| Runtime path resolution | `src/core/paths.ts` | Computes the single canonical file/directory layout under `data/`. |
| Shared runtime contracts | `src/core/types.ts` | Defines `RuntimeState`, `TickEvent`, `DialogueMessage`, `WorkspaceSnapshot`, node/sensor contracts, and context shape. |
| State persistence | `src/storage/state-store.ts` | Loads and saves `RuntimeState` to `data/state.json`. |
| Event persistence | `src/storage/event-log.ts` | Appends and reads `TickEvent` entries from `data/events.jsonl`. |
| Dialogue persistence | `src/storage/dialogue-store.ts` | Loads `DialogueMessage[]` from `data/dialogue.jsonl` for dialogue-aware sensors. |
| Registered node catalogue | `src/nodes/registry.ts` | Owns the list of runnable nodes and binds each node to one sensor. |
| Sensor acquisition | `src/sensors/*.sensor.ts` | Each sensor file owns one concrete acquisition rule and returns `SensorResult`. |
| Words corpus surface | `src/core/paths.ts` → `data/words.txt`, consumed by `src/sensors/random-word.sensor.ts` | Path ownership stays central; sensor ownership stays on reading/parsing the corpus. |
| Memory fragment surface | `src/core/paths.ts` → `data/memories/` | The path is reserved now so later memory sensors land in a known place without redefining storage layout. |
| Workspace snapshot slot | `src/core/types.ts` + `src/storage/state-store.ts` | The shape lives in core types; persistence lives in the state store as part of `RuntimeState`. |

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
