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

export class ConstantStore<T extends object = object> {
	private readonly definitionNames = new Array<string>();
	private readonly definitions = new Map<string, ConstantDefinition>();
	private definitionSetRevision = 0;
	private readonly listeners = new Set<() => void>();
	private readonly liveOverrides = new Map<string, SupportedPrimitive>();
	private readonly revisions = new Map<string, number>();
	private readonly values: Record<string, SupportedPrimitive> = {};

	constructor(
		private readonly scope: ConstantScope,
		private readonly persisted: PersistedConstantGroup,
		private readonly persistPath: string,
		private sourcePath: string,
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

	public getDefinitions(): ReadonlyMap<string, ConstantDefinition> {
		return this.definitions;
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

	public setSourcePath(sourcePath: string): void {
		this.sourcePath = sourcePath;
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
	): ConstantDefinition<V> {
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
