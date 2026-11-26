# constant

Strongly-typed, chainable runtime constants for `roblox-ts` with Studio live editing, JSON persistence, and a plugin bridge for `io-serve`.

## Packages

- `@lisachandra/constant` — runtime constants, serialization, Iris editor, transport helpers, remote replication
- `@lisachandra/plugin` — Studio bridge, persistence coordinator, `io-serve` writers
- `@lisachandra/test-constant` — runtime test place and example wiring
- `@lisachandra/test-plugin` — plugin-side tests and bootstrap wiring

## What it does

`constant` resolves values through a priority chain:

1. live in-memory edits
2. persisted JSON values (nested by source path)
3. script defaults

It gives you:

- typed chained `.add()` inference
- client/server scope separation
- Studio-only live editing through `@rbxts/iris`
- manual preview mode or auto-persist mode
- plugin-side debounced persistence pipeline with `io-serve`
- remote replication for server-authoritative persistence

## Setup

Before creating any constants, configure the persistence file for the current scope:

```ts
import { configureConstant } from "@lisachandra/constant";

// Client scope
configureConstant("src/client/constants.json", import("./constants.json").expect() as never);

// Server scope (in a server script)
configureConstant("src/server/constants.json", import("./server/constants.json").expect() as never);
```

To bind the Iris editor hotkey (client only), pass editor options as a third argument:

```ts
configureConstant("src/client/constants.json", import("./constants.json").expect() as never, {
	keyCode: Enum.KeyCode.F8,
	title: "Client Constants",
});
```

## Runtime usage

```ts
import { Constant } from "@lisachandra/constant";

const clientConstants = new Constant()
	.add("WALK_SPEED", 16)
	.add("DEBUG_RAYCASTS", false)
	.add("THEME_COLOR", Color3.fromRGB(255, 0, 0));

const c = clientConstants.build();
print(c.WALK_SPEED);
```

## Persisted files

Expected JSON files:

- `src/client/constants.json`
- `src/server/constants.json`

Values are nested by source path so multiple scripts can contribute to the same file independently:

```json
{
	"src/client/main.client.ts": {
		"WALK_SPEED": 16,
		"_defaults": {
			"WALK_SPEED": 16
		}
	},
	"src/client/folder/second.client.ts": {
		"DEBUG_RAYCASTS": true,
		"THEME_COLOR": { "type": "Color3", "value": [0, 0.667, 1] },
		"_defaults": {
			"DEBUG_RAYCASTS": true,
			"THEME_COLOR": { "type": "Color3", "value": [0, 0.667, 1] }
		}
	}
}
```

Tagged Roblox values are stored as objects:

```json
{
	"THEME_COLOR": { "type": "Color3", "value": [1, 0, 0] },
	"SPAWN_OFFSET": { "type": "Vector3", "value": [0, 5, 0] }
}
```

### Source keys are recovered from the call stack

The key a `Constant` writes under is **not** passed by the caller. `Constant`'s constructor
asks the runtime which chunk called it:

```lua
local function getCallerSourcePath()
	return `{(debug.info(3, "s"))}`
end
```

So `src/client/main.client.ts` writes under `src/client/main.client.ts` because frame 3 of the
stack is that module's own chunk. Two consequences follow, and both matter if you post-process
the compiled output:

- **The key is a chunk identity, not a file identity.** `debug.info(n, "s")` reports the source
  of the chunk a function was compiled into. Anything that merges modules into one chunk — a
  bundler inlining `require` targets, for instance — makes every merged module report the
  _enclosing_ chunk instead of its own.
- **The frame offset `3` is fixed.** It assumes exactly `module → Constant.constructor →
getCallerSourcePath`. A wrapper that adds a call level shifts the answer.

Failure is silent rather than loud: an unrecognised key simply misses the persisted lookup and
the module falls back to its script defaults, so a post-processed build can drop every stored
override while still booting and running.

### Bundling and `debug.info`

This package is **not affected** by the bundler in its own right: it lives in `node_modules`,
which darklua configurations normally exclude, so it keeps its own chunk. The exposure is in the
modules that _call_ it. When a bundler inlines those modules into a single entry chunk, every
inlined `new Constant()` reports the entry chunk's path, so they all share one key.

Two things break at that point:

1. **Overrides are dropped.** The shared key is not a persisted key (entry points are not
   modules that declare constants), so every inlined module reads an empty group and uses its
   defaults.
2. **Names can collide.** Modules that were separate stores now contribute to what looks like the
   same source. If they declare a name twice — a common case, since unrelated modules may both
   want `MS_PER_SECOND` — the duplicate-definition `error` can fire at boot.

If you bundle, the calling modules must not be inlined. Keeping them as separate ModuleScripts
preserves the chunk boundary the key depends on. Alternatively, pass an explicit key to the
constructor, which a bundler integration can inject at build time:

```ts
const c = new Constant("ReplicatedStorage.TS.shared.constants.arena")
	.add("BALL_RADIUS", 3.26)
	.build();
```

The argument is used verbatim as the persisted key, so it can also be opaque — see below.

### Hiding the key with `deriveConstantSourceKey`

A source path embedded as a string literal is readable in a decompiled bundle: it hands a reader
a module map even when the code itself is minified. `deriveConstantSourceKey` derives a short
opaque key from the path instead:

```ts
import { Constant, deriveConstantSourceKey } from "@lisachandra/constant";

const key = deriveConstantSourceKey("ReplicatedStorage.TS.shared.constants.arena", BUILD_SALT);
const c = new Constant(key).add("BALL_RADIUS", 3.26).build();
```

The persisted file must be written with the same keys, so the derivation has to run in both the
build and the runtime — regenerate the JSON whenever the salt changes.

Three properties are deliberate, and worth knowing before relying on them:

- **It hashes, it does not encrypt.** FNV-1a is used because it is cheap, deterministic and
  needs no host API. An attacker can brute-force a known module name against the salt, and can
  already recover module structure by decompiling everything else. This removes the _free_
  module map; it is not a secrecy boundary.
- **The salt is a release input, not a secret.** It ships in the bundle by construction. Treat
  it the way the mangler's seed is treated: rotate it with releases, never depend on it being
  unknown.
- **A hash change fails closed.** Change the salt and every key changes, so a stale persisted
  file stops matching instead of binding to a wrong group. That is the reason to hash the path
  rather than truncate or renumber it.

## Iris editor

The runtime package uses the actual `@rbxts/iris` APIs:

- `Iris.DragNum` / `Iris.SliderNum`
- `Iris.InputNum`
- `Iris.Checkbox`
- `Iris.InputText`
- `Iris.DragVector3`
- `Iris.ColorEdit3`

Editor modes:

- `manual` — edits are preview-only until saved
- `auto` — edits emit persist-intent payloads immediately

```ts
import { Constant, createBindableEventSink } from "@lisachandra/constant";

const constants = new Constant().add("WALK_SPEED", 16).add("DEBUG_RAYCASTS", false);

constants.mountEditor({
	title: "Server Constants",
	persistMode: "manual",
});
```

## Transport

Persist-intent updates are sent through a shared `BindableEvent`:

- folder: `ReplicatedStorage/constant`
- event: `constant`

Runtime helpers:

```ts
import {
	createBindableEventSink,
	connectBindableTransport,
	publishBindableTransport,
} from "@lisachandra/constant";
```

Plugin helpers:

```ts
import { connectPluginTransport, getOrCreatePluginTransportEvent } from "@lisachandra/plugin";
```

## Remote replication

Server-authoritative update pipeline — client editors send update requests to the server, which validates, applies, and broadcasts the approved state back to all clients.

```ts
import { configureAutomaticConstantReplication } from "@lisachandra/constant";

configureAutomaticConstantReplication({
	canEdit: (player, request) => {
		// Only allow edits from specific players
		return true;
	},
});
```

## Plugin pipeline

The plugin package provides these layers:

- `transport.ts` — receive runtime payloads
- `persistence.ts` — apply sourcePath-nested updates and map scope to JSON path
- `service.ts` — keep per-scope snapshots in memory
- `coordinator.ts` — subscribe, accumulate, debounce, flush
- `writer.ts` — encode JSON and send through `io-serve`
- `bootstrap.ts` — create the HTTP writer and start the coordinator

Bootstrap example:

```ts
import { startConstantPluginBootstrap } from "@lisachandra/plugin";

const pluginBootstrap = startConstantPluginBootstrap({
	flushDelaySeconds: 0.25,
	autoFlush: true,
});
```
