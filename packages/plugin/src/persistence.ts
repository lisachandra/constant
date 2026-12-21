import {
	createBindableUpdateTransport,
	parseConstantUpdatePayload,
} from "@lisachandra/constant-protocol";
import type {
	ConstantScope,
	ConstantUpdatePayload,
	ConstantUpdateTransport,
	PersistedConstantFile,
	PersistedConstantGroup,
} from "@lisachandra/constant-protocol";

export type {
	ConstantScope,
	PersistedConstantFile,
	PersistedConstantGroup,
	SerializedConstant,
} from "@lisachandra/constant-protocol";

export type ConstantPluginUpdateRequest = ConstantUpdatePayload;

export type ConstantPersistenceWriteResult =
	| { readonly ok: true }
	| { readonly message: string; readonly ok: false };

export interface ConstantPersistenceWriter {
	write(path: string, contents: PersistedConstantFile): void | ConstantPersistenceWriteResult;
}

/** Loads the persisted file before the plugin applies pending updates. */
export interface ConstantPersistenceReader {
	/**
	 * Reads one persisted registry.
	 *
	 * @param path - Registry path relative to the io-serve root.
	 * @returns The existing JSON object, `{}` for a missing file, or `undefined` when it could not
	 *   be read. A failed read suppresses writes so the plugin never replaces a registry with a
	 *   partial snapshot.
	 */
	read(path: string): undefined | PersistedConstantFile;
}

export interface ConstantPluginPersistenceOptions {
	autoFlush?: boolean;
	flushDelaySeconds?: number;
	initialSnapshots?: Partial<Record<ConstantScope, PersistedConstantFile>>;
	reader?: ConstantPersistenceReader;
	transport?: ConstantUpdateTransport;
	warn?: (message: string) => void;
}

export interface ConstantPluginPersistence {
	disconnect(): void;
	flushAll(): void;
	flushScope(scope: ConstantScope): void;
	getSnapshot(scope: ConstantScope): PersistedConstantFile;
	receiveUpdate(request: ConstantPluginUpdateRequest): PersistedConstantFile;
}

export function resolveConstantsFilePath(request: ConstantPluginUpdateRequest): string {
	return request.persistPath ?? getConstantsFilePath(request.scope);
}

export function getConstantsFilePath(scope: ConstantScope): string {
	return scope === "client" ? "src/client/constants.json" : "src/server/constants.json";
}

export function applyConstantUpdate(
	current: PersistedConstantFile,
	request: ConstantPluginUpdateRequest,
): PersistedConstantFile {
	const currentGroup = current[request.sourcePath] ?? {};
	const defaults = { ...(currentGroup._defaults ?? {}) };
	const nextGroup: PersistedConstantGroup = { ...currentGroup, _defaults: defaults };
	nextGroup[request.name] = request.serializedValue;
	defaults[request.name] = request.serializedDefault;
	return {
		...current,
		[request.sourcePath]: nextGroup,
	};
}

interface ReceiveResult {
	readonly accepted: boolean;
	readonly scope?: ConstantScope;
	readonly snapshot: PersistedConstantFile;
}

export function createConstantPluginPersistence(
	writer: ConstantPersistenceWriter,
	options: ConstantPluginPersistenceOptions = {},
): ConstantPluginPersistence {
	const autoFlush = options.autoFlush ?? true;
	const flushDelaySeconds = options.flushDelaySeconds ?? 0.25;
	const reader = options.reader;
	const transport = options.transport ?? createBindableUpdateTransport();
	const warnTarget =
		options.warn ??
		((message: string) => {
			warn(message);
		});

	const snapshots = new Map<string, PersistedConstantFile>();
	const hydrated = new Set<string>();
	const pending = new Map<string, Array<ConstantPluginUpdateRequest>>();
	const paths = new Array<string>();
	const versions = new Map<ConstantScope, number>();
	let disconnected = false;

	const emitWarning = (message: string): void => {
		pcall(() => {
			warnTarget(message);
		});
	};

	const addPath = (path: string): void => {
		if (!paths.includes(path)) {
			paths.push(path);
		}
	};

	for (const scope of ["client", "server"] as const) {
		const path = getConstantsFilePath(scope);
		addPath(path);
		const initial = options.initialSnapshots?.[scope];
		if (initial !== undefined) {
			snapshots.set(path, initial);
			hydrated.add(path);
		}
	}

	const ensureHydrated = (path: string): boolean => {
		if (hydrated.has(path)) {
			return true;
		}

		if (reader === undefined) {
			snapshots.set(path, {});
			hydrated.add(path);
			return true;
		}

		const [readOk, loaded] = pcall(() => reader.read(path));
		if (!readOk) {
			emitWarning(`Failed to read constants from ${path}: ${tostring(loaded)}`);
			return false;
		}

		if (loaded === undefined) {
			return false;
		}

		snapshots.set(path, loaded);
		hydrated.add(path);
		return true;
	};

	const buildCandidate = (path: string): undefined | PersistedConstantFile => {
		if (!ensureHydrated(path)) {
			return undefined;
		}

		let nextFile = snapshots.get(path) ?? {};
		const queued = pending.get(path);
		if (queued !== undefined) {
			for (const request of queued) {
				nextFile = applyConstantUpdate(nextFile, request);
			}
		}

		return nextFile;
	};

	const invalidateTimers = (scope?: ConstantScope): void => {
		if (scope !== undefined) {
			versions.set(scope, (versions.get(scope) ?? 0) + 1);
			return;
		}

		for (const targetScope of ["client", "server"] as const) {
			versions.set(targetScope, (versions.get(targetScope) ?? 0) + 1);
		}
	};

	const flushPath = (path: string): void => {
		if (disconnected) {
			return;
		}

		const candidate = buildCandidate(path);
		if (candidate === undefined) {
			return;
		}

		const [writeOk, result] = pcall(() => writer.write(path, candidate));
		if (!writeOk) {
			emitWarning(`Failed to write constants to ${path}: ${tostring(result)}`);
			return;
		}

		if (typeIs(result, "table")) {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- writer result is the declared write-result union
			const writeResult = result;
			if (!writeResult.ok) {
				emitWarning(`Failed to write constants to ${path}: ${writeResult.message}`);
				return;
			}
		}

		snapshots.set(path, candidate);
		pending.delete(path);
	};

	const scheduleFlush = (scope: ConstantScope): void => {
		if (disconnected || !autoFlush) {
			return;
		}

		if (flushDelaySeconds <= 0) {
			flushScopeInternal(scope);
			return;
		}

		const version = (versions.get(scope) ?? 0) + 1;
		versions.set(scope, version);
		task.delay(flushDelaySeconds, () => {
			if (disconnected || versions.get(scope) !== version) {
				return;
			}

			flushScopeInternal(scope);
		});
	};

	const receiveUpdateInternal = (request: ConstantPluginUpdateRequest): ReceiveResult => {
		const parsed = parseConstantUpdatePayload(request);
		if (parsed === undefined) {
			emitWarning("Ignoring invalid constant update request.");
			return { accepted: false, snapshot: {} };
		}

		const path = resolveConstantsFilePath(parsed);
		addPath(path);
		const queued = pending.get(path);
		if (queued === undefined) {
			pending.set(path, [parsed]);
		} else {
			queued.push(parsed);
		}

		const snapshot = hydrated.has(path)
			? (buildCandidate(path) ?? snapshots.get(path) ?? {})
			: (snapshots.get(path) ?? {});
		return { accepted: true, scope: parsed.scope, snapshot };
	};

	const unsubscribe = transport.subscribe((request) => {
		const [applyOk, result] = pcall(() => receiveUpdateInternal(request));
		if (!applyOk) {
			emitWarning(`Failed to apply constant update: ${tostring(result)}`);
			return;
		}

		if (autoFlush && result.accepted && result.scope !== undefined) {
			scheduleFlush(result.scope);
		}
	});

	function flushScopeInternal(scope: ConstantScope): void {
		invalidateTimers(scope);
		if (disconnected) {
			return;
		}

		const path = getConstantsFilePath(scope);
		addPath(path);
		flushPath(path);
	}

	return {
		disconnect() {
			if (disconnected) {
				return;
			}

			disconnected = true;
			unsubscribe();
			invalidateTimers();
		},
		flushAll() {
			invalidateTimers();
			if (disconnected) {
				return;
			}

			for (const path of [...paths]) {
				flushPath(path);
			}
		},
		flushScope(scope) {
			flushScopeInternal(scope);
		},
		getSnapshot(scope: ConstantScope): PersistedConstantFile {
			const path = getConstantsFilePath(scope);
			return buildCandidate(path) ?? {};
		},
		receiveUpdate(request: ConstantPluginUpdateRequest): PersistedConstantFile {
			const [applyOk, result] = pcall(() => receiveUpdateInternal(request));
			if (!applyOk) {
				emitWarning(`Failed to apply constant update: ${tostring(result)}`);
				return {};
			}

			return result.snapshot;
		},
	};
}
