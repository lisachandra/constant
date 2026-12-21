import {
	deserializeConstant,
	inferKind,
	serializeConstant,
	serializedEquals,
	tryReadSerializedValue,
} from "./serialize";
import type {
	AddConstant,
	ConstantDefinition,
	ConstantScope,
	PersistedConstantGroup,
	SerializedConstant,
	SupportedPrimitive,
} from "./types";

interface MutableConstantDefinition<V extends SupportedPrimitive = SupportedPrimitive> {
	currentValue: V;
	defaultDrifted: boolean;
	defaultValue: V;
	hasLiveOverride: boolean;
	hasPersistedValue: boolean;
	kind: ConstantDefinition<V>["kind"];
	name: string;
	persistedValue?: V;
	scope: ConstantScope;
}

function createSnapshot<V extends SupportedPrimitive>(
	definition: MutableConstantDefinition<V>,
): ConstantDefinition<V> {
	const snapshot: {
		currentValue: V;
		defaultDrifted: boolean;
		defaultValue: V;
		hasLiveOverride: boolean;
		hasPersistedValue: boolean;
		kind: ConstantDefinition<V>["kind"];
		name: string;
		persistedValue?: V;
		scope: ConstantScope;
	} = {
		currentValue: definition.currentValue,
		defaultDrifted: definition.defaultDrifted,
		defaultValue: definition.defaultValue,
		hasLiveOverride: definition.hasLiveOverride,
		hasPersistedValue: definition.hasPersistedValue,
		kind: definition.kind,
		name: definition.name,
		scope: definition.scope,
	};

	if (definition.persistedValue !== undefined) {
		snapshot.persistedValue = definition.persistedValue;
	}

	return table.freeze(snapshot);
}

export class ConstantStore<T extends object = object> {
	private readonly definitionNames = new Array<string>();
	private readonly definitions = new Map<string, MutableConstantDefinition>();
	private definitionSetRevision = 0;
	private readonly listeners = new Set<() => void>();
	private readonly liveOverrides = new Map<string, SupportedPrimitive>();
	private readonly revisions = new Map<string, number>();
	private readonly values: Record<string, SupportedPrimitive> = {};

	constructor(
		private readonly scope: ConstantScope,
		private readonly persisted: PersistedConstantGroup,
		private readonly persistPath: string,
		private readonly sourcePath: string,
	) {}

	public add<K extends string, V extends SupportedPrimitive>(
		name: K,
		defaultValue: V,
	): ConstantStore<AddConstant<T, K, V>> {
		if (this.definitions.has(name)) {
			error(`Duplicate constant definition in ${this.sourcePath}: ${name}`);
		}

		const definition = this.createDefinition(name, defaultValue);
		this.definitions.set(name, definition);
		this.definitionNames.push(name);
		this.definitionSetRevision += 1;
		this.revisions.set(name, 0);
		this.values[name] = definition.currentValue;
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- builder adds K to T at the type level only
		return this as unknown as ConstantStore<AddConstant<T, K, V>>;
	}

	public build(): Readonly<T> {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- values are keyed by the definitions this store owns
		return table.freeze({ ...this.values }) as unknown as Readonly<T>;
	}

	public subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	/** Live internal records for package-local consumers; never return these to public callers. */
	public getDefinitions(): ReadonlyMap<string, ConstantDefinition> {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- internal records satisfy the readonly public shape and are only read internally
		return this.definitions;
	}

	public snapshotDefinitions(): ReadonlyMap<string, ConstantDefinition> {
		const snapshots = new Map<string, ConstantDefinition>();
		for (const [name, definition] of this.definitions) {
			snapshots.set(name, createSnapshot(definition));
		}

		return snapshots;
	}

	public getDefinitionNames(): ReadonlyArray<string> {
		return this.definitionNames;
	}

	public getDefinitionSetRevision(): number {
		return this.definitionSetRevision;
	}

	public getScope(): ConstantScope {
		return this.scope;
	}

	public getPersistPath(): string {
		return this.persistPath;
	}

	public getSourcePath(): string {
		return this.sourcePath;
	}

	public getRevision(name: string): number {
		return this.revisions.get(name) ?? 0;
	}

	private notifyListeners(): void {
		for (const listener of this.listeners) {
			listener();
		}
	}

	public updateValue<K extends keyof T & string>(
		name: K,
		value: SupportedPrimitive & T[K],
	): void {
		const definition = this.definitions.get(name);
		if (!definition) {
			error(`Unknown constant: ${name}`);
		}

		definition.currentValue = value;
		definition.hasLiveOverride = true;
		this.values[name] = value;
		this.liveOverrides.set(name, value);
		this.revisions.set(name, this.getRevision(name) + 1);
		this.notifyListeners();
	}

	public resetValue(name: keyof T & string): void {
		const definition = this.definitions.get(name);
		if (!definition) {
			error(`Unknown constant: ${name}`);
		}

		const nextValue = definition.persistedValue ?? definition.defaultValue;
		definition.currentValue = nextValue;
		definition.hasLiveOverride = false;
		this.values[name] = nextValue;
		this.liveOverrides.delete(name);
		this.revisions.set(name, this.getRevision(name) + 1);
		this.notifyListeners();
	}

	public reapplyDefault(name: keyof T & string): void {
		const definition = this.definitions.get(name);
		if (!definition) {
			error(`Unknown constant: ${name}`);
		}

		definition.currentValue = definition.defaultValue;
		definition.hasLiveOverride = true;
		this.values[name] = definition.defaultValue;
		this.liveOverrides.set(name, definition.defaultValue);
		this.revisions.set(name, this.getRevision(name) + 1);
		this.notifyListeners();
	}

	public reapplyDriftedDefaults(): ReadonlyArray<string> {
		const reapplied = new Array<string>();
		for (const [name, definition] of this.definitions) {
			if (!definition.defaultDrifted) {
				continue;
			}

			definition.currentValue = definition.defaultValue;
			definition.hasLiveOverride = true;
			this.values[name] = definition.defaultValue;
			this.liveOverrides.set(name, definition.defaultValue);
			this.revisions.set(name, this.getRevision(name) + 1);
			reapplied.push(name);
		}

		if (reapplied.size() > 0) {
			this.notifyListeners();
		}

		return reapplied;
	}

	public getPersistedSnapshot(): PersistedConstantGroup {
		const defaults: Record<string, SerializedConstant> = {};
		const output: PersistedConstantGroup = { _defaults: defaults };
		for (const [name, definition] of this.definitions) {
			output[name] = serializeConstant(definition.currentValue);
			defaults[name] = serializeConstant(definition.defaultValue);
		}

		return output;
	}

	private createDefinition<V extends SupportedPrimitive>(
		name: string,
		defaultValue: V,
	): MutableConstantDefinition<V> {
		const persistedValue = tryReadSerializedValue(this.persisted[name]);
		const persistedDefault = tryReadSerializedValue(this.persisted._defaults?.[name]);
		const serializedDefault = serializeConstant(defaultValue);
		const defaultDrifted =
			persistedDefault !== undefined &&
			!serializedEquals(persistedDefault, serializedDefault);
		const shouldMigratePersistedDefault =
			persistedValue !== undefined &&
			persistedDefault !== undefined &&
			serializedEquals(persistedValue, persistedDefault) &&
			defaultDrifted;
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deserialized value matches the authored V default
		const resolvedPersisted = deserializeConstant(persistedValue, defaultValue) as V;
		const effectivePersistedValue = shouldMigratePersistedDefault
			? defaultValue
			: resolvedPersisted;
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- override was written by add/updateValue with the same V
		const liveOverride = this.liveOverrides.get(name) as V | undefined;
		const currentValue =
			liveOverride ?? (persistedValue !== undefined ? effectivePersistedValue : defaultValue);

		return {
			currentValue,
			defaultDrifted,
			defaultValue,
			hasLiveOverride: liveOverride !== undefined,
			hasPersistedValue: persistedValue !== undefined,
			kind: inferKind(defaultValue),
			name,
			persistedValue: persistedValue !== undefined ? effectivePersistedValue : undefined,
			scope: this.scope,
		};
	}
}
