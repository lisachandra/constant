import {
	createBindableEventSink,
	createConstantUpdatePayload,
} from "@lisachandra/constant-protocol";

import { bindConstantEditorHotkey, mountConstantEditor } from "./editor";
import { registerConstantFacadeFactory, registerConstantStore } from "./facadeAccess";
import {
	isConstantClientRuntime,
	isConstantServerRuntime,
	isConstantStudioRuntime,
	matchesConstantTarget,
	resolveConstantScope,
	validateConstantPersistPath,
	validateConstantSourcePath,
} from "./facadeGuards";
import { createConstantReplicationClient, createConstantReplicationServer } from "./replication";
import type {
	ConstantReplicatedEditorOptions,
	ConstantReplicationClientHandle,
	ConstantReplicationServerHandle,
} from "./replication";
import { ConstantStore } from "./store";
import type {
	AddConstant,
	ConfiguredConstantModule,
	ConstantDefinition,
	ConstantEditorOptions,
	ConstantScope,
	ConstantUpdatePayload,
	PersistedConstantFile,
	PersistedConstantGroup,
	SupportedPrimitive,
} from "./types";

interface ConstantRuntimeConfiguration {
	claimedKeys: Set<string>;
	editorSetup?: ConstantReplicatedEditorOptions;
	persistedBySource: PersistedConstantFile;
	persistPath: string;
	requireExplicitKeys: boolean;
}

const configuredConstants = new Map<ConstantScope, ConstantRuntimeConfiguration>();

function getCallerSourcePath(): string {
	return debug.info(3, "s")[0];
}

/**
 * Derives a deterministic, noncryptographic group key from a source path and salt.
 *
 * Runtime hashing does not remove its source-path argument from the emitted bundle. To avoid
 * shipping that path, derive the key in authoring/build tooling and embed only the result. Keep
 * assigned keys and salt stable while persisted groups must match; changing either requires
 * migrating current values and defaults. Without strict configuration, an unmatched group falls
 * back to authored defaults. This helper is not a secrecy or authorization boundary.
 *
 * @param sourcePath - Source path to derive an opaque key from.
 * @param salt - Stable identity input, not a secret or a rotating release seed.
 * @returns Hex-encoded group key; callers must check for collisions.
 */
export function deriveConstantSourceKey(sourcePath: string, salt = ""): string {
	const input = `${salt}:${sourcePath}`;
	let hash = 0x811c9dc5;
	for (let index = 0; index < input.size(); index++) {
		// `index + 1` is always within the string, so the default is only for the type.
		const [code = 0] = string.byte(input, index + 1);
		hash = bit32.bxor(hash, code);
		// FNV prime 16777619, applied in 32-bit space.
		hash = bit32.band(hash * 0x01000193, 0xffffffff);
	}

	return string.format("%08x", hash);
}

function normalizeConfiguredModule(persistModule: ConfiguredConstantModule): PersistedConstantFile {
	return persistModule;
}

/**
 * Configures the shared persisted constant entrypoint for the current runtime environment.
 *
 * @param persistPath - The JSON path used by Studio persistence and replication metadata.
 * @param persistModule - The imported persisted JSON module for this environment.
 * @param editorSetup - Studio-only automatic editor presentation and hotkey options.
 * @param options - With requireExplicitKeys, constructors reject missing, unconfigured, or
 *   duplicate keys.
 * @throws If called more than once for the same environment scope.
 */
export function configureConstant(
	persistPath: string,
	persistModule: ConfiguredConstantModule,
	editorSetup?: { keyCode?: Enum.KeyCode; title?: string },
	options: { requireExplicitKeys?: boolean } = {},
): void {
	const scope = resolveConstantScope();
	if (configuredConstants.has(scope)) {
		error(`configureConstant() has already been called for ${scope} scope.`);
	}

	configuredConstants.set(scope, {
		claimedKeys: new Set<string>(),
		editorSetup,
		persistedBySource: normalizeConfiguredModule(persistModule),
		persistPath: validateConstantPersistPath(persistPath),
		requireExplicitKeys: options.requireExplicitKeys ?? false,
	});
}

function getConfiguredConstantRuntime(scope: ConstantScope): ConstantRuntimeConfiguration {
	const configured = configuredConstants.get(scope);
	if (!configured) {
		error(
			`Constant for ${scope} scope was created before configureConstant(). Call configureConstant(persistPath, persistModule) first.`,
		);
	}

	return configured;
}

export interface ConstantGroupOptions {
	readonly editorSetup?: ConstantReplicatedEditorOptions;
	readonly persisted?: PersistedConstantGroup;
	readonly persistPath: string;
	readonly scope?: ConstantScope;
}

interface InternalConstantGroupOptions extends ConstantGroupOptions {
	readonly internalStore?: ConstantStore;
}

export class Constant<T extends object = object> {
	private readonly autoReplicate: boolean;
	private clientSnapshotQueued = false;
	private clientSnapshotSeeded = false;
	private readonly editorSetup: undefined | ConstantReplicatedEditorOptions;
	private replicationClientHandle: undefined | ConstantReplicationClientHandle;
	private replicationServerHandle: undefined | ConstantReplicationServerHandle;
	private readonly store: ConstantStore<T>;

	/**
	 * Creates a constant group bound to this module's persisted entry.
	 *
	 * @param sourceKey - Explicit key for this module's persisted group. When omitted, the key is
	 *   recovered from the call stack (`debug.info(3, "s")`), which requires this module to remain
	 *   its own chunk. Build tooling that merges modules — a bundler inlining `require` targets —
	 *   must inject a key, because every merged module would otherwise report the enclosing chunk
	 *   and share a single group.
	 *
	 *   The value is used verbatim as the persisted key, so it need not be a source path: opaque or
	 *   hashed keys work as well, provided the persisted file uses the same key.
	 * @param options - Explicit isolated group options for advanced callers/tests; when omitted,
	 *   the configured runtime entrypoint for the current scope is used.
	 */
	constructor(sourceKey?: string, options?: ConstantGroupOptions);
	constructor(sourceKey?: string, options?: ConstantGroupOptions | InternalConstantGroupOptions) {
		const internalStore =
			options !== undefined && "internalStore" in options ? options.internalStore : undefined;
		if (internalStore !== undefined) {
			this.autoReplicate = false;
			this.editorSetup = undefined;
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- internal wrapper preserves the wrapped store's generic parameter
			this.store = internalStore as ConstantStore<T>;
			registerConstantStore(this, this.store);
			return;
		}

		let scope: ConstantScope;
		let sourcePath: string;
		let persistPath: string;
		let persisted: PersistedConstantGroup;
		let editorSetup: undefined | ConstantReplicatedEditorOptions;
		const autoReplicate = options === undefined;

		if (options !== undefined) {
			scope = resolveConstantScope(options.scope);
			sourcePath = validateConstantSourcePath(sourceKey ?? getCallerSourcePath());
			persistPath = validateConstantPersistPath(options.persistPath);
			persisted = options.persisted ?? {};
			editorSetup = options.editorSetup;
		} else {
			scope = resolveConstantScope();
			const configured = getConfiguredConstantRuntime(scope);
			if (
				configured.requireExplicitKeys &&
				(sourceKey === undefined || sourceKey.size() === 0)
			) {
				error("Constant requires an explicit group key.");
			}

			sourcePath = validateConstantSourcePath(sourceKey ?? getCallerSourcePath());
			const persistedGroup = configured.persistedBySource[sourcePath];
			if (configured.requireExplicitKeys) {
				if (!persistedGroup) {
					error(`Missing configured constant group: ${sourcePath}`);
				}

				if (configured.claimedKeys.has(sourcePath)) {
					error(`Duplicate constant group key: ${sourcePath}`);
				}

				configured.claimedKeys.add(sourcePath);
			}

			persisted = persistedGroup ?? {};
			persistPath = configured.persistPath;
			editorSetup = configured.editorSetup;
		}

		this.autoReplicate = autoReplicate;
		this.editorSetup = editorSetup;
		this.store = new ConstantStore(scope, persisted, persistPath, sourcePath);
		registerConstantStore(this, this.store);

		if (
			scope === "client" &&
			editorSetup !== undefined &&
			autoReplicate &&
			isConstantStudioRuntime()
		) {
			const { keyCode = Enum.KeyCode.F8, title } = editorSetup;
			task.defer(() => {
				this.bindEditorHotkey(keyCode, { title });
			});
		}
	}

	private ensureAutomaticServerReplication(): void {
		if (!isConstantServerRuntime()) {
			return;
		}

		if (this.store.getScope() !== "server") {
			return;
		}

		if (!this.replicationServerHandle) {
			this.replicationServerHandle = createConstantReplicationServer(this, {
				editor: this.editorSetup,
			});
			return;
		}

		this.replicationServerHandle.broadcastAll();
	}

	private getOrCreateClientReplicationHandle(): undefined | ConstantReplicationClientHandle {
		if (!isConstantClientRuntime()) {
			return undefined;
		}

		if (this.store.getScope() !== "client") {
			return undefined;
		}

		this.replicationClientHandle ??= createConstantReplicationClient(this);
		return this.replicationClientHandle;
	}

	private seedClientReplicationSnapshot(): void {
		if (this.clientSnapshotSeeded) {
			return;
		}

		const replication = this.getOrCreateClientReplicationHandle();
		if (!replication) {
			return;
		}

		for (const [name, definition] of this.getDefinitions()) {
			replication.requestUpdate(
				createConstantUpdatePayload(
					this.getScope(),
					name,
					definition.currentValue,
					definition.defaultValue,
					this.getSourcePath(),
					this.getPersistPath(),
				),
			);
		}

		this.clientSnapshotSeeded = true;
	}

	private scheduleClientSnapshotSeed(): void {
		if (!isConstantClientRuntime()) {
			return;
		}

		if (this.store.getScope() !== "client") {
			return;
		}

		if (this.clientSnapshotSeeded || this.clientSnapshotQueued) {
			return;
		}

		this.clientSnapshotQueued = true;
		task.defer(() => {
			this.clientSnapshotQueued = false;
			this.seedClientReplicationSnapshot();
		});
	}

	private resolvePersistHandler(
		options: ConstantEditorOptions,
	): undefined | ((payload: ConstantUpdatePayload) => void) {
		if (options.onPersist) {
			return options.onPersist;
		}

		if (isConstantClientRuntime()) {
			const replication = this.getOrCreateClientReplicationHandle();
			if (replication) {
				this.seedClientReplicationSnapshot();
				return (payload) => {
					replication.requestUpdate(payload);
				};
			}
		}

		if (isConstantServerRuntime()) {
			const sink = createBindableEventSink();
			return (payload) => {
				sink.publish(payload);
			};
		}

		return undefined;
	}

	public add<K extends string, V extends SupportedPrimitive>(
		name: K,
		defaultValue: V,
	): Constant<AddConstant<T, K, V>> {
		this.store.add(name, defaultValue);
		if (this.autoReplicate && isConstantStudioRuntime()) {
			this.ensureAutomaticServerReplication();
			this.scheduleClientSnapshotSeed();
		}

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- builder adds K to T at the type level only
		return this as unknown as Constant<AddConstant<T, K, V>>;
	}

	public build(): Readonly<T> {
		return this.store.build();
	}

	public getDefinitions(): ReadonlyMap<string, ConstantDefinition> {
		return this.store.snapshotDefinitions();
	}

	public getDefinitionNames(): ReadonlyArray<string> {
		return [...this.store.getDefinitionNames()];
	}

	public getDefinitionSetRevision(): number {
		return this.store.getDefinitionSetRevision();
	}

	public getRevision(name: string): number {
		return this.store.getRevision(name);
	}

	public subscribe(listener: (values: Readonly<T>) => void): () => void {
		return this.store.subscribe(() => {
			listener(this.store.build());
		});
	}

	public getScope(): ConstantScope {
		return this.store.getScope();
	}

	public getSourcePath(): string {
		return this.store.getSourcePath();
	}

	public getPersistPath(): string {
		return this.store.getPersistPath();
	}

	public matchesTarget(
		target: Pick<ConstantUpdatePayload, "scope" | "sourcePath" | "persistPath">,
	): boolean {
		return matchesConstantTarget(
			this.getScope(),
			this.getSourcePath(),
			this.getPersistPath(),
			target,
		);
	}

	public updateValue<K extends keyof T & string>(
		name: K,
		value: SupportedPrimitive & T[K],
	): void {
		this.store.updateValue(name, value);
	}

	public resetValue(name: keyof T & string): void {
		this.store.resetValue(name);
	}

	/**
	 * Reapplies the current script default for a single constant as a live override.
	 *
	 * @param name - Constant name to reapply.
	 */
	public reapplyDefault(name: keyof T & string): void {
		this.store.reapplyDefault(name);
	}

	/**
	 * Reapplies the current script defaults for all drifted constants as live overrides.
	 *
	 * @returns Names of constants that were reapplied.
	 */
	public reapplyDriftedDefaults(): ReadonlyArray<string> {
		return this.store.reapplyDriftedDefaults();
	}

	public getPersistedSnapshot(): PersistedConstantGroup {
		return this.store.getPersistedSnapshot();
	}

	public mountEditor(options: ConstantEditorOptions = {}): () => void {
		if (!isConstantStudioRuntime()) {
			return () => {};
		}

		return mountConstantEditor(this, {
			...options,
			onPersist: this.resolvePersistHandler(options),
		});
	}

	/**
	 * Binds a hotkey that toggles this constant editor open and closed.
	 *
	 * @example
	 * 	```ts
	 * 	const cleanup = constants.bindEditorHotkey(Enum.KeyCode.F8, {
	 * 		title: "Client Constants",
	 * 	});
	 * 	const disconnect = constants.subscribe((values) => print(values));
	 * 	```;
	 *
	 * @param keyCode - Keyboard key that toggles the editor.
	 * @param options - Editor options passed through when mounting.
	 * @returns Cleanup function that disconnects the hotkey and closes the editor.
	 */
	public bindEditorHotkey(
		keyCode: Enum.KeyCode,
		options: ConstantEditorOptions = {},
	): () => void {
		if (!isConstantStudioRuntime()) {
			return () => {};
		}

		return bindConstantEditorHotkey(this, keyCode, {
			...options,
			onPersist: this.resolvePersistHandler(options),
		});
	}
}

registerConstantFacadeFactory((store) => {
	const options = {
		internalStore: store,
		persistPath: store.getPersistPath(),
		scope: store.getScope(),
	} as InternalConstantGroupOptions;
	return new Constant(store.getSourcePath(), options);
});
