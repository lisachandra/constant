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

export interface ConstantPersistenceTarget {
	readonly path: string;
	readonly scope: ConstantScope;
}

export interface ConstantPluginPersistenceOptions {
	autoFlush?: boolean;
	flushDelaySeconds?: number;
	initialSnapshots?: Partial<Record<ConstantScope, PersistedConstantFile>>;
	reader: ConstantPersistenceReader;
	/** Closed writable target set; omitted means the two standard scope paths. */
	targets?: ReadonlyArray<ConstantPersistenceTarget>;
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

const MAX_PERSIST_PATH_LENGTH = 512;
const RESERVED_PERSISTED_KEY = "_defaults";

export function getConstantsFilePath(scope: ConstantScope): string {
	return scope === "client" ? "src/client/constants.json" : "src/server/constants.json";
}

const DEFAULT_TARGETS: ReadonlyArray<ConstantPersistenceTarget> = [
	{ path: getConstantsFilePath("client"), scope: "client" },
	{ path: getConstantsFilePath("server"), scope: "server" },
];

export function resolveConstantsFilePath(request: ConstantPluginUpdateRequest): string {
	return request.persistPath ?? getConstantsFilePath(request.scope);
}

function isConstantScope(value: unknown): value is ConstantScope {
	return value === "client" || value === "server";
}

function isValidPersistPath(value: unknown): value is string {
	if (!typeIs(value, "string") || value.size() === 0 || value.size() > MAX_PERSIST_PATH_LENGTH) {
		return false;
	}

	const [length] = utf8.len(value);
	return typeIs(length, "number");
}

function isReservedPersistedKey(key: string): boolean {
	return key === RESERVED_PERSISTED_KEY;
}

function parseValidatedUpdate(
	request: ConstantPluginUpdateRequest,
): undefined | ConstantUpdatePayload {
	const parsed = parseConstantUpdatePayload(request);
	if (parsed === undefined) {
		return undefined;
	}

	if (isReservedPersistedKey(parsed.name) || isReservedPersistedKey(parsed.sourcePath)) {
		return undefined;
	}

	return parsed;
}

export function applyConstantUpdate(
	current: PersistedConstantFile,
	request: ConstantPluginUpdateRequest,
): PersistedConstantFile {
	const parsed = parseValidatedUpdate(request);
	if (parsed === undefined) {
		return current;
	}

	const currentGroup = current[parsed.sourcePath] ?? {};
	const defaults = { ...(currentGroup._defaults ?? {}) };
	const nextGroup: PersistedConstantGroup = { ...currentGroup, _defaults: defaults };
	nextGroup[parsed.name] = parsed.serializedValue;
	defaults[parsed.name] = parsed.serializedDefault;
	return {
		...current,
		[parsed.sourcePath]: nextGroup,
	};
}

function normalizeTargets(
	targets?: ReadonlyArray<ConstantPersistenceTarget>,
): Array<ConstantPersistenceTarget> {
	const source = targets ?? DEFAULT_TARGETS;
	if (source.size() === 0) {
		error("Constant persistence requires at least one declared target.");
	}

	const seenPaths = new Set<string>();
	const normalized = new Array<ConstantPersistenceTarget>();
	for (const target of source) {
		if (!isConstantScope(target.scope)) {
			error(`Invalid constant persistence target scope "${tostring(target.scope)}".`);
		}

		if (!isValidPersistPath(target.path)) {
			error(`Invalid constant persistence target path "${tostring(target.path)}".`);
		}

		if (seenPaths.has(target.path)) {
			error(`Duplicate constant persistence target path "${target.path}".`);
		}

		seenPaths.add(target.path);
		normalized.push({ path: target.path, scope: target.scope });
	}

	return normalized;
}

interface ReceiveResult {
	readonly accepted: boolean;
	readonly scope?: ConstantScope;
	readonly snapshot: PersistedConstantFile;
}

type ReadFileResult =
	| { readonly message: string; readonly ok: false }
	| { readonly file: PersistedConstantFile; readonly ok: true };

export function createConstantPluginPersistence(
	writer: ConstantPersistenceWriter,
	options: ConstantPluginPersistenceOptions,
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

	const declaredTargets = normalizeTargets(options.targets);
	const targetsByPath = new Map<string, ConstantPersistenceTarget>();
	const pathsByScope = new Map<ConstantScope, Array<string>>();
	for (const target of declaredTargets) {
		targetsByPath.set(target.path, target);
		const scopePaths = pathsByScope.get(target.scope);
		if (scopePaths === undefined) {
			pathsByScope.set(target.scope, [target.path]);
		} else {
			scopePaths.push(target.path);
		}
	}

	const snapshots = new Map<string, PersistedConstantFile>();
	const hydrated = new Set<string>();
	const pending = new Map<string, Array<ConstantPluginUpdateRequest>>();
	const versions = new Map<ConstantScope, number>();
	let disconnected = false;

	const emitWarning = (message: string): void => {
		pcall(() => {
			warnTarget(message);
		});
	};

	const resolveScopePath = (scope: ConstantScope): string | undefined => {
		const standardPath = getConstantsFilePath(scope);
		const standardTarget = targetsByPath.get(standardPath);
		if (standardTarget?.scope === scope) {
			return standardTarget.path;
		}

		const scopePaths = pathsByScope.get(scope);
		if (scopePaths?.size() !== 1) {
			return undefined;
		}

		return scopePaths[0];
	};

	for (const scope of ["client", "server"] as const) {
		const initial = options.initialSnapshots?.[scope];
		if (initial !== undefined) {
			const path = resolveScopePath(scope);
			if (path !== undefined) {
				snapshots.set(path, initial);
				hydrated.add(path);
			}
		}
	}

	const tryReadFile = (path: string): ReadFileResult => {
		const [readOk, loaded] = pcall(() => reader.read(path));
		if (!readOk) {
			return { message: tostring(loaded), ok: false };
		}

		if (loaded === undefined) {
			return { message: "file is unavailable", ok: false };
		}

		if (!typeIs(loaded, "table")) {
			return { message: "read returned an invalid constant file", ok: false };
		}

		return { file: loaded, ok: true };
	};

	const resolveRequestPath = (request: ConstantUpdatePayload): string | undefined => {
		if (request.persistPath !== undefined) {
			const requestPath = request.persistPath;
			const target = targetsByPath.get(requestPath);
			if (target === undefined) {
				emitWarning(
					`Ignoring constant update request for undeclared persist path "${requestPath}".`,
				);
				return undefined;
			}

			if (target.scope !== request.scope) {
				emitWarning(
					`Ignoring constant update request for persist path "${requestPath}": declared scope "${target.scope}" does not match request scope "${request.scope}".`,
				);
				return undefined;
			}

			return target.path;
		}

		const scopePath = resolveScopePath(request.scope);
		if (scopePath !== undefined) {
			return scopePath;
		}

		const scopePaths = pathsByScope.get(request.scope);
		if ((scopePaths?.size() ?? 0) === 0) {
			emitWarning(
				`Ignoring constant update request for scope "${request.scope}": no declared target path.`,
			);
			return undefined;
		}

		emitWarning(
			`Ignoring constant update request for scope "${request.scope}": multiple declared targets and no standard path; specify persistPath.`,
		);
		return undefined;
	};

	const ensureHydrated = (path: string): boolean => {
		if (hydrated.has(path)) {
			return true;
		}

		const read = tryReadFile(path);
		if (!read.ok) {
			return false;
		}

		snapshots.set(path, read.file);
		hydrated.add(path);
		return true;
	};

	const buildPreview = (path: string): undefined | PersistedConstantFile => {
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

	const writeDeclaredTarget = (
		path: string,
		contents: PersistedConstantFile,
	): ConstantPersistenceWriteResult => {
		if (!targetsByPath.has(path)) {
			return { message: `undeclared target path "${path}"`, ok: false };
		}

		const [writeOk, result] = pcall(() => writer.write(path, contents));
		if (!writeOk) {
			return { message: tostring(result), ok: false };
		}

		if (typeIs(result, "table")) {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- writer result is the declared write-result union
			const writeResult = result;
			if (!writeResult.ok) {
				return { message: writeResult.message, ok: false };
			}
		}

		return { ok: true };
	};

	const flushPath = (path: string): void => {
		if (disconnected) {
			return;
		}

		if (!targetsByPath.has(path)) {
			emitWarning(`Refusing to write undeclared constant persistence target "${path}".`);
			return;
		}

		const read = tryReadFile(path);
		if (!read.ok) {
			emitWarning(`Failed to read constants from ${path}: ${read.message}`);
			return;
		}

		let candidate = read.file;
		const queued = pending.get(path);
		if (queued !== undefined) {
			for (const request of queued) {
				candidate = applyConstantUpdate(candidate, request);
			}
		}

		const write = writeDeclaredTarget(path, candidate);
		if (!write.ok) {
			emitWarning(`Failed to write constants to ${path}: ${write.message}`);
			return;
		}

		snapshots.set(path, candidate);
		hydrated.add(path);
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

		if (isReservedPersistedKey(parsed.name)) {
			emitWarning(
				`Ignoring constant update request with reserved constant name "${parsed.name}".`,
			);
			return { accepted: false, snapshot: {} };
		}

		if (isReservedPersistedKey(parsed.sourcePath)) {
			emitWarning(
				`Ignoring constant update request with reserved source path "${parsed.sourcePath}".`,
			);
			return { accepted: false, snapshot: {} };
		}

		const path = resolveRequestPath(parsed);
		if (path === undefined) {
			return { accepted: false, snapshot: {} };
		}

		const normalized: ConstantUpdatePayload = {
			name: parsed.name,
			persistPath: parsed.persistPath,
			scope: parsed.scope,
			serializedDefault: parsed.serializedDefault,
			serializedValue: parsed.serializedValue,
			sourcePath: parsed.sourcePath,
		};
		const queued = pending.get(path);
		if (queued === undefined) {
			pending.set(path, [normalized]);
		} else {
			queued.push(normalized);
		}

		const snapshot = hydrated.has(path)
			? (buildPreview(path) ?? snapshots.get(path) ?? {})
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

		const scopePaths = pathsByScope.get(scope);
		if (scopePaths === undefined) {
			return;
		}

		for (const path of scopePaths) {
			flushPath(path);
		}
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

			for (const target of declaredTargets) {
				flushPath(target.path);
			}
		},
		flushScope(scope) {
			flushScopeInternal(scope);
		},
		getSnapshot(scope: ConstantScope): PersistedConstantFile {
			const path = resolveScopePath(scope);
			if (path === undefined) {
				return {};
			}

			return buildPreview(path) ?? snapshots.get(path) ?? {};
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
