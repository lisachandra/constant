import {
	ConstantStore,
	createConstantEditorOrchestrator,
	createEditorRenderPlan,
	createMemoryUpdateSink,
} from "@lisachandra/constant";
import type {
	ConstantUpdatePayload,
	EditorRenderPlan,
	PersistedConstantGroup,
	ReplicatedClientMirrorPort,
	SupportedPrimitive,
} from "@lisachandra/constant";
import type { ReplicatedEditorRegistrationPayload } from "@lisachandra/constant/transport";
import { describe, expect, it } from "@rbxts/jest-globals";

function createStore(
	entries: Array<[string, number | boolean | string]>,
	scope: "client" | "server" = "server",
	persisted: PersistedConstantGroup = {},
): ConstantStore {
	let store = new ConstantStore(
		scope,
		persisted,
		`src/${scope}/constants.json`,
		`game.${scope === "client" ? "Client" : "Server"}`,
	);
	for (const [name, value] of entries) {
		store = store.add(name, value);
	}

	return store;
}

function requireAt<T>(items: ReadonlyArray<T>, index: number): T {
	const item = items[index];
	if (item === undefined) {
		error(`expected item at ${index}`);
	}

	return item;
}

function requireFirst<T>(items: ReadonlyArray<T>): T {
	return requireAt(items, 0);
}

function readValue(store: ConstantStore, name: string): undefined | SupportedPrimitive {
	return store.getDefinitions().get(name)?.currentValue;
}

function createSink(): {
	onPersist: (payload: ConstantUpdatePayload) => void;
	updates: Array<ConstantUpdatePayload>;
} {
	const updates = new Array<ConstantUpdatePayload>();
	const sink = createMemoryUpdateSink((payload) => updates.push(payload));
	return {
		onPersist: (payload) => sink.publish(payload),
		updates,
	};
}

describe("editor render plan", () => {
	it("should plan only scope headers before any scope is expanded", () => {
		expect.hasAssertions();

		const orchestrator = createConstantEditorOrchestrator();
		orchestrator.registerEditor(createStore([["PART_SIZE", 6]], "server"));
		orchestrator.registerEditor(createStore([["WALK_SPEED", 16]], "client"));

		const collapsed = createEditorRenderPlan(orchestrator, {
			expansion: { expandedGroups: new Set(), expandedScopes: new Set() },
			searchQuery: "",
		});
		expect(collapsed.scopes.size()).toBe(2);
		expect(requireAt(collapsed.scopes, 0).scope).toBe("server");
		expect(requireAt(collapsed.scopes, 0).groups.size()).toBe(0);
		expect(requireAt(collapsed.scopes, 1).scope).toBe("client");
		expect(requireAt(collapsed.scopes, 1).groups.size()).toBe(0);

		const serverExpanded = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set(),
				expandedScopes: new Set(["server"]),
			},
			searchQuery: "",
		});
		const serverScope = requireAt(serverExpanded.scopes, 0);
		expect(serverScope.scope).toBe("server");
		const serverGroup = requireFirst(serverScope.groups);
		expect(serverGroup.definitions.size()).toBe(0);
		orchestrator.dispose();
	});

	it("should emit no definition rows for collapsed groups and emit them when expanded", () => {
		expect.hasAssertions();

		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(
			createStore([
				["ALPHA", 1],
				["BRAVO", 2],
			]),
		);

		const collapsed = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set(),
				expandedScopes: new Set(["server"]),
			},
			searchQuery: "",
		});
		expect(requireFirst(requireFirst(collapsed.scopes).groups).definitions.size()).toBe(0);

		const expanded = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registration.editorId]),
				expandedScopes: new Set(["server"]),
			},
			searchQuery: "",
		});
		const definitions = requireFirst(requireFirst(expanded.scopes).groups).definitions;
		expect(definitions.size()).toBe(2);
		expect(definitions[0]?.[0]).toBe("ALPHA");
		expect(definitions[1]?.[0]).toBe("BRAVO");
		orchestrator.dispose();
	});

	it("should preserve dirty preview state and editor actions across expand and collapse", () => {
		expect.hasAssertions();

		const store = createStore([["WALK_SPEED", 16]]);
		const { onPersist, updates } = createSink();
		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(store, {
			onPersist,
			persistMode: "manual",
		});
		orchestrator.commitValue(registration.editorId, "WALK_SPEED", 24);

		const collapsedExpansion = {
			expandedGroups: new Set<string>(),
			expandedScopes: new Set(["server"] as Array<"server" | "client">),
		};
		const collapsed = createEditorRenderPlan(orchestrator, {
			expansion: collapsedExpansion,
			searchQuery: "",
		});
		expect(requireFirst(requireFirst(collapsed.scopes).groups).definitions.size()).toBe(0);

		const expandedExpansion = {
			expandedGroups: new Set([registration.editorId]),
			expandedScopes: new Set(["server"] as Array<"server" | "client">),
		};
		const expanded = createEditorRenderPlan(orchestrator, {
			expansion: expandedExpansion,
			searchQuery: "",
		});
		const expandedGroup = requireFirst(requireFirst(expanded.scopes).groups);
		expect(expandedGroup.definitions.size()).toBe(1);
		expect(expandedGroup.dirtyNames.has("WALK_SPEED")).toBe(true);

		const recollapsed = createEditorRenderPlan(orchestrator, {
			expansion: collapsedExpansion,
			searchQuery: "",
		});
		expect(requireFirst(requireFirst(recollapsed.scopes).groups).definitions.size()).toBe(0);
		expect(requireFirst(orchestrator.getEditors()).dirtyNames.has("WALK_SPEED")).toBe(true);

		orchestrator.saveAll(registration.editorId);
		expect(updates.size()).toBe(1);
		expect(requireFirst(updates).serializedValue).toBe(24);
		expect(requireFirst(orchestrator.getEditors()).dirtyNames.size()).toBe(0);

		orchestrator.commitValue(registration.editorId, "WALK_SPEED", 30);
		orchestrator.resetValue(registration.editorId, "WALK_SPEED");
		expect(readValue(store, "WALK_SPEED")).toBe(16);
		expect(requireFirst(orchestrator.getEditors()).dirtyNames.size()).toBe(0);
		orchestrator.dispose();
	});

	it("should keep search filtering working for expanded groups", () => {
		expect.hasAssertions();

		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(
			createStore([
				["MAX_HEALTH", 100],
				["WALK_SPEED", 16],
			]),
		);
		const collapsed = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set(),
				expandedScopes: new Set(["server"]),
			},
			searchQuery: "walk",
		});
		expect(requireFirst(requireFirst(collapsed.scopes).groups).definitions.size()).toBe(0);

		const expanded = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registration.editorId]),
				expandedScopes: new Set(["server"]),
			},
			searchQuery: "walk",
		});
		const matchingDefinitions = requireFirst(requireFirst(expanded.scopes).groups).definitions;
		expect(matchingDefinitions.size()).toBe(1);
		expect(matchingDefinitions[0]?.[0]).toBe("WALK_SPEED");

		const labelOnly = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registration.editorId]),
				expandedScopes: new Set(["server"]),
			},
			searchQuery: "Server",
		});
		expect(requireFirst(requireFirst(labelOnly.scopes).groups).definitions.size()).toBe(2);
		orchestrator.dispose();
	});

	it("should keep replicated client mirrors visible through expand and collapse cycles", () => {
		expect.hasAssertions();

		const orchestrator = createConstantEditorOrchestrator();
		let onRegistration:
			| undefined
			| ((payload: ReplicatedEditorRegistrationPayload) => void);
		const updates = new Array<ConstantUpdatePayload>();
		const mirrorStore = createStore([["PART_SIZE", 6]], "server");
		const mirrorId = "server:src/server/constants.json:game.Server";
		const port: ReplicatedClientMirrorPort = {
			createMirror() {
				return {
					options: {
						onPersist: (payload) => updates.push(payload),
						persistMode: "manual",
					},
					store: mirrorStore,
				};
			},
			subscribe(callback) {
				onRegistration = callback;
				return () => {};
			},
		};
		orchestrator.installReplicatedMirrorSync(port);
		onRegistration?.({
			action: "register",
			definitions: [
				{
					name: "PART_SIZE",
					serializedCurrent: 6,
					serializedDefault: 6,
				},
			],
			id: mirrorId,
			persistPath: "src/server/constants.json",
			scope: "server",
			sourcePath: "game.Server",
		});
		const clientRegistration = orchestrator.registerEditor(
			createStore([["WALK_SPEED", 16]], "client"),
		);

		const allExpanded = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([mirrorId, clientRegistration.editorId]),
				expandedScopes: new Set(["server", "client"]),
			},
			searchQuery: "",
		});
		const serverGroups = requireFirst(allExpanded.scopes).groups;
		const mirrorGroup = requireFirst(serverGroups);
		expect(mirrorGroup.editor.id).toBe(mirrorId);
		expect(mirrorGroup.definitions.size()).toBe(1);

		const mirrorCollapsed = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([clientRegistration.editorId]),
				expandedScopes: new Set(["server", "client"]),
			},
			searchQuery: "",
		});
		expect(requireFirst(requireFirst(mirrorCollapsed.scopes).groups).definitions.size()).toBe(0);

		orchestrator.commitValue(mirrorId, "PART_SIZE", 8);
		orchestrator.saveAll(mirrorId);
		expect(updates.size()).toBe(1);
		expect(requireFirst(updates).serializedValue).toBe(8);
		orchestrator.dispose();
	});
});
