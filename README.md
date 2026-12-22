# constant

Strongly-typed, chainable runtime constants for `roblox-ts` with Studio live editing, JSON persistence, and a plugin bridge for `io-serve`.

## Packages

- `@lisachandra/constant` — runtime constants, Iris editor, remote replication, compatibility re-exports
- `@lisachandra/constant-protocol` — shared wire types, serialization, validation, and transport adapters
- `@lisachandra/plugin` — Studio bridge, persistence pipeline, `io-serve` adapters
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

### Stable opaque keys and strict configuration

To avoid embedding module paths in bundled callers, author a stable opaque literal and use the
same key in the persisted JSON. Assign each group its own key, even when several groups are
declared in one file. Keep the path-to-key map in authoring tooling, outside shipped code.

```ts
configureConstant("src/client/constants.json", constants, undefined, {
	requireExplicitKeys: true,
});

const c = new Constant("g_09c8c0e6d696ec89850d3f6c").add("BALL_RADIUS", 3.26).build();
```

With `requireExplicitKeys`, construction rejects missing/empty keys, keys absent from the
configured registry, and duplicate claims within that runtime scope. Include empty groups for
callers without saved overrides. Client and server configuration are independent; a shared
module needs an entry in both registries. Without this opt-in, missing groups retain the legacy
default-value fallback.

Migrate each old group's current values **and** `_defaults` to its new key before enabling strict
configuration. Split groups by their declared constant names when a legacy chunk contains several
groups; reject ambiguous or unclaimed overrides rather than discarding them. The persistence file
paths stay unchanged. Keep assigned IDs stable across file moves and releases; rotating them is a
data migration, not a release-hardening step.

`deriveConstantSourceKey(sourcePath, salt?)` remains a deterministic, noncryptographic helper.
Calling it at runtime does **not** remove the source-path argument from the bundle. If using it to
assign an authored key, perform the derivation in build/authoring tooling and embed only the result.
Neither the hash nor an opaque ID is a secrecy or authorization boundary.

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

Editor replication is Studio-only. Outside Studio, editor mounting/hotkeys and replication handles
are inert; importing the editor does not install its client listener. This is authoring transport,
not a production configuration channel.

Both client-authored group registration and edits deny by default. Explicitly authorize each:

```ts
import { configureAutomaticConstantReplication } from "@lisachandra/constant";
import { RunService } from "@rbxts/services";

configureAutomaticConstantReplication({
	canRegister: (player) => RunService.IsStudio() && player.UserId === AUTHOR_USER_ID,
	canEdit: (player) => RunService.IsStudio() && player.UserId === AUTHOR_USER_ID,
});
```

The relay validates bounded payloads before permission callbacks, store creation, or broadcast.
Each update is then admitted by matching its scope, source path, and persist path to a resolved
store; `canEdit` runs once with that store before the constant name and value are validated.
Requests with no matching store or mismatched identity do not invoke `canEdit`.
Each automatic client group belongs to its registering player; duplicate bootstrap requests do not
replace it, and another player cannot claim or update it. Registrations allow at most 128
definitions, each player may own at most 32 groups, and the automatic relay accepts at most 30
requests per player per second. Player removal clears ownership and budgets. Reconfiguring the
automatic relay clears its mirrored stores and request state.

Approved updates persist and broadcast the server store's current/default values rather than
trusting a request's proposed default. Direct server replication handles also validate and bound
requests, with a separate budget per handle. Keep authorization narrow even in Studio.

For each authorized automatic update, `canEdit` is called once after the target group is resolved,
with the resolved `Constant` facade as its third argument. Client bootstrap retries up to 10 times
at 0.5-second intervals; a matching-identity update from the server acknowledges the handshake and
stops retries even when its value fails validation, while that invalid value is still not applied.
`createConstantReplicationServer` and `createConstantReplicationClient` return
`ConstantReplicationServer` and `ConstantReplicationClient` adapters; the `...Handle` names remain
type aliases.

`@lisachandra/constant-protocol` owns the wire payload types, serialization, bounded validation,
event discovery, and the `ConstantTransport` publish/subscribe seam. Use
`createMemoryUpdateTransport()` for headless in-process traffic, `createBindableUpdateTransport()`
for the shared `ReplicatedStorage/Constant` persist channel, or
`createReplicationServerTransport()`/`createReplicationClientTransport()` for Studio update and
registration traffic. Compatibility helpers such as `createBindableEventSink`,
`connectBindableTransport`, `createConstantUpdatePayload`, and the plugin transport exports remain
available over those adapters.

## Plugin pipeline

The plugin package provides these layers:

- `@lisachandra/constant-protocol` bindable transport — receive validated runtime payloads
- `persistence.ts` — own snapshots, the closed writable target set, fresh disk re-reads before flush, debounce scheduling, scope flushing and localized read/write diagnostics
- `studioUi.ts` — Studio widget and toolbar construction behind a UI seam
- `controller.ts` — headless plugin lifecycle, status formatting, reconnect, play-mode flush refusal and teardown
- `writer.ts` / `reader.ts` — encode JSON and send or read through `io-serve`
- `bootstrap.ts` — create the HTTP writer/reader and start persistence with a `{ persistence, stop }` handle

Persistence requires a reader so every flush can re-read the current file before merging pending
updates and preserving unobserved groups. Only declared targets are writable: pass `targets` to
replace the standard `src/client/constants.json` and `src/server/constants.json` set with explicit
path/scope pairs.

Bootstrap example:

```ts
import { startConstantPluginBootstrap } from "@lisachandra/plugin";

const pluginBootstrap = startConstantPluginBootstrap({
	flushDelaySeconds: 0.25,
	autoFlush: true,
});
```
