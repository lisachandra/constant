import { createConstantUpdatePayload } from "@lisachandra/constant-protocol";
import type { ReplicatedEditorRegistrationPayload } from "@lisachandra/constant-protocol";

import {
	createValueWidgetCache,
	getNumberWidgetOptions,
	getValueWidgetFormattedValue,
	renderValueWidget as renderEditorValueWidget,
	syncValueWidget,
} from "./editorValueWidgets";
import type { ValueWidgetCache, ValueWidgetRenderer } from "./editorValueWidgets";
import type { Constant } from "./facade";
import { getConstantStore } from "./facadeAccess";
import { createEditorId } from "./registration";
import { createEditorSearchCache, getEditorSourceLabel, rankEditorGroups } from "./search";
import type { EditorSearchCache, EditorSearchResult } from "./search";
import type { ConstantStore } from "./store";
import type {
	ConstantDefinition,
	ConstantEditorOptions,
	ConstantPersistMode,
	ConstantScope,
	SupportedPrimitive,
} from "./types";

export interface EditorDriftCache {
	definitionSetRevision: number;
	names: Array<string>;
}

export interface RegisteredEditorView {
	readonly constant: Constant;
	readonly dirtyNames: ReadonlySet<string>;
	readonly driftCache?: EditorDriftCache;
	readonly id: string;
	readonly options: ConstantEditorOptions;
	readonly path: string;
}

export interface EditorRenderExpansion {
	readonly expandedGroups: ReadonlySet<string>;
	readonly expandedScopes: ReadonlySet<ConstantScope>;
}

export interface EditorGroupRenderPlan {
	readonly definitions: ReadonlyArray<[string, ConstantDefinition]>;
	readonly dirtyNames: ReadonlySet<string>;
	readonly driftedNames: ReadonlyArray<string>;
	readonly editor: RegisteredEditorView;
	readonly page: EditorPageInfo;
	readonly persistMode: ConstantPersistMode;
	readonly sourceLabel: string;
}

export interface EditorPageInfo {
	readonly pageCount: number;
	readonly pageIndex: number;
	readonly totalCount: number;
}

export const EDITOR_PAGE_SIZE = 10;

export interface EditorScopeRenderPlan {
	readonly groups: ReadonlyArray<EditorGroupRenderPlan>;
	readonly scope: ConstantScope;
}

export interface EditorRenderPlan {
	readonly scopes: ReadonlyArray<EditorScopeRenderPlan>;
}

export interface EditorRenderPlanOptions {
	readonly expansion: EditorRenderExpansion;
	readonly pageSize?: number;
	readonly searchQuery: string;
}

export interface ReplicatedClientMirror {
	readonly constant: Constant;
	dispose?(): void;
	readonly options: ConstantEditorOptions;
}

export interface ReplicatedClientMirrorPort {
	createMirror(payload: ReplicatedEditorRegistrationPayload): ReplicatedClientMirror;
	subscribe(onRegistration: (payload: ReplicatedEditorRegistrationPayload) => void): () => void;
}

export interface EditorRegistration {
	dispose(): void;
	readonly editorId: string;
}

export interface ConstantEditorOrchestrator {
	commitValue(editorId: string, name: string, value: SupportedPrimitive): void;
	dispose(): void;
	getEditorPage(editorId: string): number;
	getEditors(): ReadonlyArray<RegisteredEditorView>;
	getFormattedDefinitionValue(editorId: string, name: string): string;
	getSearchCache(scope: ConstantScope): EditorSearchCache;
	hasEditors(): boolean;
	installReplicatedMirrorSync(port: ReplicatedClientMirrorPort): () => void;
	reapplyDefault(editorId: string, name: string): void;
	reapplyDriftedDefaults(editorId: string): ReadonlyArray<string>;
	registerEditor(constant: Constant, options?: ConstantEditorOptions): EditorRegistration;
	renderValueWidget(editorId: string, name: string, renderer: ValueWidgetRenderer): void;
	resetValue(editorId: string, name: string): void;
	saveAll(editorId: string): void;
	saveValue(editorId: string, name: string): void;
	setEditorPage(editorId: string, pageIndex: number): void;
}

interface EditorRecord {
	readonly dirtyNames: Set<string>;
	readonly id: string;
	readonly options: ConstantEditorOptions;
	pageIndex: number;
	readonly path: string;
	readonly store: ConstantStore;
	readonly view: RegisteredEditorView;
	readonly widgetCache: ValueWidgetCache;
}

function createEditorRecord(
	id: string,
	constant: Constant,
	store: ConstantStore,
	options: ConstantEditorOptions,
	path: string,
): EditorRecord {
	const dirtyNames = new Set<string>();
	const driftCache: EditorDriftCache = {
		definitionSetRevision: -1,
		names: [],
	};
	const record: EditorRecord = {
		dirtyNames,
		id,
		options,
		pageIndex: 0,
		path,
		store,
		view: {
			constant,
			dirtyNames,
			driftCache,
			id,
			options,
			path,
		},
		widgetCache: createValueWidgetCache(),
	};
	return record;
}

function requireDefinition(record: EditorRecord, name: string): ConstantDefinition {
	const definition = record.store.getDefinitions().get(name);
	if (definition === undefined) {
		error(`Missing definition: ${name}`);
	}

	return definition;
}

function updateStoreValue<T extends object>(
	store: ConstantStore<T>,
	name: string,
	value: SupportedPrimitive,
): void {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- editor operates on a non-generic store
	store.updateValue(
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- editor operates on a non-generic store
		name as keyof T & string,
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- caller validated the definition kind
		value as SupportedPrimitive & T[keyof T & string],
	);
}

function resetStoreValue<T extends object>(store: ConstantStore<T>, name: string): void {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- editor operates on a non-generic store
	store.resetValue(name as keyof T & string);
}

function reapplyStoreDefault<T extends object>(store: ConstantStore<T>, name: string): void {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- editor operates on a non-generic store
	store.reapplyDefault(name as keyof T & string);
}

function emitPersist(record: EditorRecord, name: string, definition: ConstantDefinition): void {
	record.options.onPersist?.(
		createConstantUpdatePayload(
			record.store.getScope(),
			name,
			definition.currentValue,
			definition.defaultValue,
			record.store.getSourcePath(),
			record.store.getPersistPath(),
		),
	);
}

function getPersistMode(record: EditorRecord): "auto" | "manual" {
	return record.options.persistMode ?? "manual";
}

function syncEditorWidget(
	record: EditorRecord,
	name: string,
	definition: ConstantDefinition,
): void {
	syncValueWidget(
		`${record.id}:${name}`,
		definition,
		record.store.getRevision(name),
		record.widgetCache,
	);
}

function finalizeValue(record: EditorRecord, name: string): void {
	const definition = requireDefinition(record, name);
	if (getPersistMode(record) === "auto") {
		emitPersist(record, name, definition);
		record.dirtyNames.delete(name);
	} else {
		record.dirtyNames.add(name);
	}

	syncEditorWidget(record, name, definition);
}

function getDriftedNames(editor: RegisteredEditorView): Array<string> {
	const revision = editor.constant.getDefinitionSetRevision();
	const cache = editor.driftCache;
	if (cache?.definitionSetRevision === revision) {
		return cache.names;
	}

	const driftedNames = new Array<string>();
	const definitions = editor.constant.getDefinitions();
	for (const name of editor.constant.getDefinitionNames()) {
		const definition = definitions.get(name);
		if (definition?.defaultDrifted === true) {
			driftedNames.push(name);
		}
	}

	if (cache !== undefined) {
		cache.definitionSetRevision = revision;
		cache.names = driftedNames;
	}

	return driftedNames;
}

export function createEditorGroupRenderPlan(
	group: EditorSearchResult<RegisteredEditorView>,
	expanded: boolean,
	page?: { pageIndex?: number; pageSize?: number },
): EditorGroupRenderPlan {
	const { editor } = group;
	const pageSize = math.max(1, page?.pageSize ?? EDITOR_PAGE_SIZE);
	const totalCount = group.definitions.size();
	const pageCount = math.max(1, math.ceil(totalCount / pageSize));
	const storedPageIndex = page?.pageIndex ?? 0;
	const pageIndex = math.clamp(storedPageIndex, 0, pageCount - 1);
	const definitions = new Array<[string, ConstantDefinition]>();
	if (expanded) {
		const currentDefinitions = editor.constant.getDefinitions();
		const start = pageIndex * pageSize;
		const finish = math.min(totalCount, start + pageSize);
		for (let index = start; index < finish; index++) {
			const entry = group.definitions[index];
			if (entry !== undefined) {
				const [name, definition] = entry;
				definitions.push([name, currentDefinitions.get(name) ?? definition]);
			}
		}
	}

	return {
		definitions,
		dirtyNames: editor.dirtyNames,
		driftedNames: getDriftedNames(editor),
		editor,
		page: {
			pageCount,
			pageIndex,
			totalCount,
		},
		persistMode: editor.options.persistMode ?? "manual",
		sourceLabel: group.sourceLabel ?? getEditorSourceLabel(editor.path),
	};
}

function getScopeEditors(
	orchestrator: ConstantEditorOrchestrator,
	scope: ConstantScope,
): Array<RegisteredEditorView> {
	const editors = new Array<RegisteredEditorView>();
	for (const editor of orchestrator.getEditors()) {
		if (editor.constant.getScope() === scope) {
			editors.push(editor);
		}
	}

	return editors;
}

export function createEditorScopeRenderPlan(
	orchestrator: ConstantEditorOrchestrator,
	scope: ConstantScope,
	searchQuery: string,
	pageSize = EDITOR_PAGE_SIZE,
): EditorScopeRenderPlan {
	const groups = rankEditorGroups(
		getScopeEditors(orchestrator, scope),
		searchQuery,
		orchestrator.getSearchCache(scope),
	);
	const groupPlans = new Array<EditorGroupRenderPlan>();
	for (const group of groups) {
		groupPlans.push(
			createEditorGroupRenderPlan(group, true, {
				pageIndex: orchestrator.getEditorPage(group.editor.id),
				pageSize,
			}),
		);
	}

	return {
		groups: groupPlans,
		scope,
	};
}

export function createEditorRenderPlan(
	orchestrator: ConstantEditorOrchestrator,
	options: EditorRenderPlanOptions,
): EditorRenderPlan {
	const pageSize = options.pageSize ?? EDITOR_PAGE_SIZE;
	const scopes = new Array<EditorScopeRenderPlan>();
	for (const scope of ["server", "client"] as ReadonlyArray<ConstantScope>) {
		const scopeEditors = getScopeEditors(orchestrator, scope);
		if (scopeEditors.size() === 0) {
			continue;
		}

		if (!options.expansion.expandedScopes.has(scope)) {
			scopes.push({ groups: [], scope });
			continue;
		}

		const groups = rankEditorGroups(
			scopeEditors,
			options.searchQuery,
			orchestrator.getSearchCache(scope),
		);
		const groupPlans = new Array<EditorGroupRenderPlan>();
		for (const group of groups) {
			groupPlans.push(
				createEditorGroupRenderPlan(
					group,
					options.expansion.expandedGroups.has(group.editor.id),
					{
						pageIndex: orchestrator.getEditorPage(group.editor.id),
						pageSize,
					},
				),
			);
		}

		scopes.push({ groups: groupPlans, scope });
	}

	return { scopes };
}

export function createConstantEditorOrchestrator(): ConstantEditorOrchestrator {
	const registeredEditors = new Map<string, EditorRecord>();
	const replicatedClientEditors = new Map<string, ReplicatedClientMirror>();
	const mirrorUnsubscribes = new Set<() => void>();
	const searchCaches = new Map<ConstantScope, EditorSearchCache>();

	function getSearchCache(scope: ConstantScope): EditorSearchCache {
		let cache = searchCaches.get(scope);
		if (cache === undefined) {
			cache = createEditorSearchCache();
			searchCaches.set(scope, cache);
		}

		return cache;
	}

	function invalidateSearchCaches(): void {
		searchCaches.clear();
	}

	function requireRecord(editorId: string): EditorRecord {
		const record = registeredEditors.get(editorId);
		if (record === undefined) {
			error(`Unknown editor: ${editorId}`);
		}

		return record;
	}

	function registerEditorRecord(record: EditorRecord): void {
		registeredEditors.set(record.id, record);
	}

	function getEditorPage(editorId: string): number {
		return requireRecord(editorId).pageIndex;
	}

	function setEditorPage(editorId: string, pageIndex: number): void {
		requireRecord(editorId).pageIndex = math.max(0, math.floor(pageIndex));
	}

	function getFormattedDefinitionValue(editorId: string, name: string): string {
		const record = requireRecord(editorId);
		const definition = requireDefinition(record, name);
		return getValueWidgetFormattedValue(
			`${record.id}:${name}`,
			definition,
			record.store.getRevision(name),
			record.widgetCache,
		);
	}

	function commitValue(editorId: string, name: string, value: SupportedPrimitive): void {
		const record = requireRecord(editorId);
		updateStoreValue(record.store, name, value);
		finalizeValue(record, name);
	}

	function resetValue(editorId: string, name: string): void {
		const record = requireRecord(editorId);
		resetStoreValue(record.store, name);
		record.dirtyNames.delete(name);
		const definition = requireDefinition(record, name);
		syncEditorWidget(record, name, definition);
		if (getPersistMode(record) === "auto") {
			emitPersist(record, name, definition);
		}
	}

	function reapplyDefault(editorId: string, name: string): void {
		const record = requireRecord(editorId);
		reapplyStoreDefault(record.store, name);
		finalizeValue(record, name);
	}

	function reapplyDriftedDefaults(editorId: string): ReadonlyArray<string> {
		const record = requireRecord(editorId);
		const reapplied = record.store.reapplyDriftedDefaults();
		for (const name of reapplied) {
			finalizeValue(record, name);
		}

		return reapplied;
	}

	function saveValue(editorId: string, name: string): void {
		const record = requireRecord(editorId);
		if (!record.dirtyNames.has(name)) {
			return;
		}

		const definition = requireDefinition(record, name);
		emitPersist(record, name, definition);
		record.dirtyNames.delete(name);
	}

	function saveAll(editorId: string): void {
		const record = requireRecord(editorId);
		if (getPersistMode(record) !== "manual") {
			return;
		}

		for (const name of record.store.getDefinitionNames()) {
			if (!record.dirtyNames.has(name)) {
				continue;
			}

			const definition = requireDefinition(record, name);
			emitPersist(record, name, definition);
			record.dirtyNames.delete(name);
		}
	}

	function renderValueWidget(
		editorId: string,
		name: string,
		renderer: ValueWidgetRenderer,
	): void {
		const record = requireRecord(editorId);
		const definition = requireDefinition(record, name);
		renderEditorValueWidget(
			`${record.id}:${name}`,
			definition,
			record.store.getRevision(name),
			record.widgetCache,
			getNumberWidgetOptions(record.options),
			renderer,
			(value) => {
				commitValue(editorId, name, value);
			},
		);
	}

	function registerEditor(
		constant: Constant,
		options: ConstantEditorOptions = {},
	): EditorRegistration {
		const editorId = createEditorId(
			constant.getScope(),
			constant.getPersistPath(),
			constant.getSourcePath(),
		);
		const resolvedConstant = replicatedClientEditors.get(editorId)?.constant ?? constant;
		const resolvedStore = getConstantStore(resolvedConstant);
		const record = createEditorRecord(
			editorId,
			resolvedConstant,
			resolvedStore,
			options,
			constant.getSourcePath(),
		);
		registerEditorRecord(record);
		const mountedEditorIds = [editorId];

		if (constant.getScope() === "client") {
			for (const [replicatedEditorId, replicatedEditor] of replicatedClientEditors) {
				if (
					replicatedEditor.constant.getScope() !== "server" ||
					registeredEditors.has(replicatedEditorId)
				) {
					continue;
				}

				const mirrorRecord = createEditorRecord(
					replicatedEditorId,
					replicatedEditor.constant,
					getConstantStore(replicatedEditor.constant),
					replicatedEditor.options,
					replicatedEditor.constant.getSourcePath(),
				);
				registerEditorRecord(mirrorRecord);
				mountedEditorIds.push(replicatedEditorId);
			}
		}

		invalidateSearchCaches();

		return {
			dispose() {
				for (const mountedEditorId of mountedEditorIds) {
					registeredEditors.delete(mountedEditorId);
				}

				invalidateSearchCaches();
			},
			editorId,
		};
	}

	function installReplicatedMirrorSync(port: ReplicatedClientMirrorPort): () => void {
		const unsubscribe = port.subscribe((payload) => {
			if (replicatedClientEditors.has(payload.id)) {
				return;
			}

			const mirror = port.createMirror(payload);
			replicatedClientEditors.set(payload.id, mirror);
		});
		mirrorUnsubscribes.add(unsubscribe);

		return () => {
			mirrorUnsubscribes.delete(unsubscribe);
			unsubscribe();
		};
	}

	function dispose(): void {
		for (const unsubscribe of mirrorUnsubscribes) {
			unsubscribe();
		}

		mirrorUnsubscribes.clear();
		for (const [, mirror] of replicatedClientEditors) {
			mirror.dispose?.();
		}

		replicatedClientEditors.clear();
		registeredEditors.clear();
		invalidateSearchCaches();
	}

	return {
		commitValue(editorId, name, value) {
			commitValue(editorId, name, value);
		},
		dispose() {
			dispose();
		},
		getEditorPage(editorId) {
			return getEditorPage(editorId);
		},
		getEditors() {
			const editors = new Array<RegisteredEditorView>();
			for (const [, record] of registeredEditors) {
				editors.push(record.view);
			}

			return editors;
		},
		getFormattedDefinitionValue(editorId, name) {
			return getFormattedDefinitionValue(editorId, name);
		},
		getSearchCache(scope) {
			return getSearchCache(scope);
		},
		hasEditors() {
			return registeredEditors.size() > 0;
		},
		installReplicatedMirrorSync(port) {
			return installReplicatedMirrorSync(port);
		},
		reapplyDefault(editorId, name) {
			reapplyDefault(editorId, name);
		},
		reapplyDriftedDefaults(editorId) {
			return reapplyDriftedDefaults(editorId);
		},
		registerEditor(constant, options) {
			return registerEditor(constant, options);
		},
		renderValueWidget(editorId, name, renderer) {
			renderValueWidget(editorId, name, renderer);
		},
		resetValue(editorId, name) {
			resetValue(editorId, name);
		},
		saveAll(editorId) {
			saveAll(editorId);
		},
		saveValue(editorId, name) {
			saveValue(editorId, name);
		},
		setEditorPage(editorId, pageIndex) {
			setEditorPage(editorId, pageIndex);
		},
	};
}
