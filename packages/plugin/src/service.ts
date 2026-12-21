import { applyConstantUpdate, getConstantsFilePath, resolveConstantsFilePath } from "./persistence";
import type {
	ConstantPluginUpdateRequest,
	ConstantScope,
	PersistedConstantFile,
} from "./persistence";

export interface ConstantPersistenceWriter {
	write(path: string, contents: PersistedConstantFile): void;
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

export interface ConstantPluginPersistenceService {
	flushAll(): void;
	flushScope(scope: ConstantScope): void;
	getSnapshot(scope: ConstantScope): PersistedConstantFile;
	receiveUpdate(request: ConstantPluginUpdateRequest): PersistedConstantFile;
}

export function createConstantPluginPersistenceService(
	writer: ConstantPersistenceWriter,
	initialSnapshots: Partial<Record<ConstantScope, PersistedConstantFile>> = {},
	reader?: ConstantPersistenceReader,
): ConstantPluginPersistenceService {
	const snapshots = new Map<string, PersistedConstantFile>();
	const hydrated = new Set<string>();
	const pending = new Map<string, Array<ConstantPluginUpdateRequest>>();
	const paths = new Array<string>();

	const addPath = (path: string): void => {
		if (!paths.includes(path)) {
			paths.push(path);
		}
	};

	for (const scope of ["client", "server"] as const) {
		const path = getConstantsFilePath(scope);
		addPath(path);
		const initial = initialSnapshots[scope];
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

		const loaded = reader.read(path);
		if (loaded === undefined) {
			return false;
		}

		snapshots.set(path, loaded);
		hydrated.add(path);
		return true;
	};

	const materialize = (path: string): undefined | PersistedConstantFile => {
		if (!ensureHydrated(path)) {
			return undefined;
		}

		const queued = pending.get(path);
		if (queued === undefined) {
			return snapshots.get(path) ?? {};
		}

		let nextFile = snapshots.get(path) ?? {};
		for (const request of queued) {
			nextFile = applyConstantUpdate(nextFile, request);
		}

		pending.delete(path);
		snapshots.set(path, nextFile);
		return nextFile;
	};

	return {
		getSnapshot(scope: ConstantScope): PersistedConstantFile {
			return materialize(getConstantsFilePath(scope)) ?? {};
		},

		receiveUpdate(request: ConstantPluginUpdateRequest): PersistedConstantFile {
			const path = resolveConstantsFilePath(request);
			addPath(path);
			const queued = pending.get(path);
			if (queued === undefined) {
				pending.set(path, [request]);
			} else {
				queued.push(request);
			}

			if (hydrated.has(path)) {
				return materialize(path) ?? {};
			}

			return snapshots.get(path) ?? {};
		},

		flushScope(scope: ConstantScope): void {
			const path = getConstantsFilePath(scope);
			addPath(path);
			const snapshot = materialize(path);
			if (snapshot !== undefined) {
				writer.write(path, snapshot);
			}
		},

		flushAll(): void {
			for (const path of paths) {
				const snapshot = materialize(path);
				if (snapshot !== undefined) {
					writer.write(path, snapshot);
				}
			}
		},
	};
}
