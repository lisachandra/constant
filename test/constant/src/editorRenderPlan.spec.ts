import {
	Constant,
	createConstantEditorOrchestrator,
	createEditorRenderPlan,
	createMemoryUpdateSink,
} from "@lisachandra/constant";
import type {
	ConstantScope,
	ConstantUpdatePayload,
	PersistedConstantGroup,
	ReplicatedClientMirrorPort,
	SupportedPrimitive,
} from "@lisachandra/constant";
import type { ReplicatedEditorRegistrationPayload } from "@lisachandra/constant/transport";
import { describe, expect, it } from "@rbxts/jest-globals";

function createStore(
	entries: Array<[string, number | string | boolean]>,
	scope: "client" | "server" = "server",
	persisted: PersistedConstantGroup = {},
	sourcePath = `game.${scope === "client" ? "Client" : "Server"}`,
): Constant {
	let constant = new Constant(sourcePath, {
		persisted,
		persistPath: `src/${scope}/constants.json`,
		scope,
	});
	for (const [name, value] of entries) {
		constant = constant.add(name, value);
	}

	return constant;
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

function readValue(constant: Constant, name: string): undefined | SupportedPrimitive {
	return constant.getDefinitions().get(name)?.currentValue;
}

function createSink(): {
	onPersist: (payload: ConstantUpdatePayload) => void;
	updates: Array<ConstantUpdatePayload>;
} {
	const updates = new Array<ConstantUpdatePayload>();
	const sink = createMemoryUpdateSink((payload) => {
		updates.push(payload);
	});
	return {
		onPersist: (payload) => {
			sink.publish(payload);
		},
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

		const collapsedAgain = createEditorRenderPlan(orchestrator, {
			expansion: collapsedExpansion,
			searchQuery: "",
		});

		expect(requireFirst(requireFirst(collapsedAgain.scopes).groups).definitions.size()).toBe(0);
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
		let onRegistration: undefined | ((payload: ReplicatedEditorRegistrationPayload) => void);
		const updates = new Array<ConstantUpdatePayload>();
		const mirrorStore = createStore([["PART_SIZE", 6]], "server");
		const mirrorId = "server:src/server/constants.json:game.Server";
		const port: ReplicatedClientMirrorPort = {
			createMirror() {
				return {
					constant: mirrorStore,
					options: {
						onPersist: (payload) => {
							updates.push(payload);
						},
						persistMode: "manual",
					},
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
				expandedGroups: new Set([clientRegistration.editorId, mirrorId]),
				expandedScopes: new Set(["client", "server"]),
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
				expandedScopes: new Set(["client", "server"]),
			},
			searchQuery: "",
		});

		expect(requireFirst(requireFirst(mirrorCollapsed.scopes).groups).definitions.size()).toBe(
			0,
		);

		orchestrator.commitValue(mirrorId, "PART_SIZE", 8);
		orchestrator.saveAll(mirrorId);

		expect(updates.size()).toBe(1);
		expect(requireFirst(updates).serializedValue).toBe(8);

		orchestrator.dispose();
	});

	it("should cap rendered definition rows to one page in an expanded group", () => {
		expect.hasAssertions();

		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(
			createStore([
				["ALPHA", 1],
				["BRAVO", 2],
				["CHARLIE", 3],
				["DELTA", 4],
				["ECHO", 5],
			]),
		);
		const expanded = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registration.editorId]),
				expandedScopes: new Set(["server"]),
			},
			pageSize: 2,
			searchQuery: "",
		});
		const group = requireFirst(requireFirst(expanded.scopes).groups);

		expect(group.definitions.size()).toBe(2);
		expect(group.page.pageIndex).toBe(0);
		expect(group.page.pageCount).toBe(3);
		expect(group.page.totalCount).toBe(5);

		const collapsed = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set(),
				expandedScopes: new Set(["server"]),
			},
			pageSize: 2,
			searchQuery: "",
		});
		const collapsedGroup = requireFirst(requireFirst(collapsed.scopes).groups);

		expect(collapsedGroup.definitions.size()).toBe(0);
		expect(collapsedGroup.page.totalCount).toBe(5);

		orchestrator.dispose();
	});

	it("should expose every definition across pages", () => {
		expect.hasAssertions();

		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(
			createStore([
				["ALPHA", 1],
				["BRAVO", 2],
				["CHARLIE", 3],
				["DELTA", 4],
				["ECHO", 5],
			]),
		);
		const names = new Array<string>();
		for (let page = 0; page < 3; page++) {
			orchestrator.setEditorPage(registration.editorId, page);
			const plan = createEditorRenderPlan(orchestrator, {
				expansion: {
					expandedGroups: new Set([registration.editorId]),
					expandedScopes: new Set(["server"]),
				},
				pageSize: 2,
				searchQuery: "",
			});
			const group = requireFirst(requireFirst(plan.scopes).groups);

			expect(group.page.pageIndex).toBe(page);
			expect(group.definitions.size()).toBeLessThanOrEqual(2);

			for (const [name] of group.definitions) {
				names.push(name);
			}
		}

		expect(names).toEqual(["ALPHA", "BRAVO", "CHARLIE", "DELTA", "ECHO"]);

		orchestrator.setEditorPage(registration.editorId, 99);
		const clampedHigh = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registration.editorId]),
				expandedScopes: new Set(["server"]),
			},
			pageSize: 2,
			searchQuery: "",
		});

		expect(requireFirst(requireFirst(clampedHigh.scopes).groups).page.pageIndex).toBe(2);

		orchestrator.setEditorPage(registration.editorId, -5);
		const clampedLow = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registration.editorId]),
				expandedScopes: new Set(["server"]),
			},
			pageSize: 2,
			searchQuery: "",
		});

		expect(requireFirst(requireFirst(clampedLow.scopes).groups).page.pageIndex).toBe(0);

		orchestrator.dispose();
	});

	it("should keep search matches visible when filtering shrinks the page count", () => {
		expect.hasAssertions();

		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(
			createStore([
				["ALPHA", 1],
				["BRAVO", 2],
				["CHARLIE", 3],
				["DELTA", 4],
				["ECHO", 5],
			]),
		);
		orchestrator.setEditorPage(registration.editorId, 2);
		const plan = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registration.editorId]),
				expandedScopes: new Set(["server"]),
			},
			pageSize: 2,
			searchQuery: "alpha",
		});
		const group = requireFirst(requireFirst(plan.scopes).groups);

		expect(group.page.pageIndex).toBe(0);
		expect(group.page.pageCount).toBe(1);
		expect(group.page.totalCount).toBe(1);
		expect(group.definitions.size()).toBe(1);
		expect(group.definitions[0]?.[0]).toBe("ALPHA");

		orchestrator.dispose();
	});

	it("should preserve manual dirty state across page changes and expand and collapse cycles", () => {
		expect.hasAssertions();

		const orchestrator = createConstantEditorOrchestrator();
		const { onPersist, updates } = createSink();
		const registration = orchestrator.registerEditor(
			createStore([
				["ALPHA", 1],
				["BRAVO", 2],
				["CHARLIE", 3],
				["DELTA", 4],
				["ECHO", 5],
			]),
			{ onPersist, persistMode: "manual" },
		);
		orchestrator.commitValue(registration.editorId, "ALPHA", 10);

		orchestrator.setEditorPage(registration.editorId, 1);
		const pageTwo = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registration.editorId]),
				expandedScopes: new Set(["server"]),
			},
			pageSize: 2,
			searchQuery: "",
		});
		const pageTwoGroup = requireFirst(requireFirst(pageTwo.scopes).groups);

		expect(pageTwoGroup.definitions.size()).toBe(2);
		expect(pageTwoGroup.dirtyNames.has("ALPHA")).toBe(true);

		const collapsed = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set(),
				expandedScopes: new Set(["server"]),
			},
			pageSize: 2,
			searchQuery: "",
		});

		expect(requireFirst(requireFirst(collapsed.scopes).groups).definitions.size()).toBe(0);

		orchestrator.setEditorPage(registration.editorId, 0);
		const pageOne = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registration.editorId]),
				expandedScopes: new Set(["server"]),
			},
			pageSize: 2,
			searchQuery: "",
		});
		const pageOneGroup = requireFirst(requireFirst(pageOne.scopes).groups);

		expect(pageOneGroup.definitions[0]?.[0]).toBe("ALPHA");
		expect(pageOneGroup.dirtyNames.has("ALPHA")).toBe(true);

		orchestrator.saveValue(registration.editorId, "ALPHA");

		expect(updates.size()).toBe(1);
		expect(requireFirst(updates).name).toBe("ALPHA");
		expect(requireFirst(updates).serializedValue).toBe(10);
		expect(requireFirst(orchestrator.getEditors()).dirtyNames.has("ALPHA")).toBe(false);

		orchestrator.dispose();
	});

	it("should save all manual preview changes from definitions on other pages", () => {
		expect.hasAssertions();

		const orchestrator = createConstantEditorOrchestrator();
		const { onPersist, updates } = createSink();
		const registration = orchestrator.registerEditor(
			createStore([
				["ALPHA", 1],
				["BRAVO", 2],
				["CHARLIE", 3],
				["DELTA", 4],
				["ECHO", 5],
			]),
			{ onPersist, persistMode: "manual" },
		);
		orchestrator.commitValue(registration.editorId, "ALPHA", 10);
		orchestrator.commitValue(registration.editorId, "ECHO", 50);
		orchestrator.setEditorPage(registration.editorId, 1);
		const plan = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registration.editorId]),
				expandedScopes: new Set(["server"]),
			},
			pageSize: 2,
			searchQuery: "",
		});

		expect(requireFirst(requireFirst(plan.scopes).groups).definitions.size()).toBe(2);

		orchestrator.saveAll(registration.editorId);

		expect(updates.size()).toBe(2);
		expect(requireFirst(updates).name).toBe("ALPHA");
		expect(requireFirst(updates).serializedValue).toBe(10);
		expect(requireAt(updates, 1).name).toBe("ECHO");
		expect(requireAt(updates, 1).serializedValue).toBe(50);
		expect(requireFirst(orchestrator.getEditors()).dirtyNames.size()).toBe(0);

		orchestrator.dispose();
	});

	it("should invalidate search caches when editors mount or unmount", () => {
		expect.hasAssertions();

		const orchestrator = createConstantEditorOrchestrator();
		const registrationA = orchestrator.registerEditor(
			createStore([["WALK_SPEED", 16]], "server"),
		);
		const first = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registrationA.editorId]),
				expandedScopes: new Set(["server"]),
			},
			searchQuery: "server",
		});

		expect(requireFirst(first.scopes).groups.size()).toBe(1);

		const registrationB = orchestrator.registerEditor(
			createStore([["WALK_SPEED", 16]], "server", {}, "game.ServerTwo"),
		);
		const mounted = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registrationA.editorId, registrationB.editorId]),
				expandedScopes: new Set(["server"]),
			},
			searchQuery: "server",
		});

		expect(requireFirst(mounted.scopes).groups.size()).toBe(2);

		registrationB.dispose();
		const unmounted = createEditorRenderPlan(orchestrator, {
			expansion: {
				expandedGroups: new Set([registrationA.editorId]),
				expandedScopes: new Set(["server"]),
			},
			searchQuery: "server",
		});

		expect(requireFirst(unmounted.scopes).groups.size()).toBe(1);

		orchestrator.dispose();
	});

	it("should cache drifted definition scans until the definition set changes", () => {
		expect.hasAssertions();

		const orchestrator = createConstantEditorOrchestrator();
		const persisted: PersistedConstantGroup = {
			_defaults: { MAX_HEALTH: 100, NEW: 5, WALK_SPEED: 16 },
			MAX_HEALTH: 100,
			NEW: 5,
			WALK_SPEED: 24,
		};
		let store: Constant = new Constant("game.Server", {
			persisted,
			persistPath: "src/server/constants.json",
			scope: "server",
		});
		store = store.add("WALK_SPEED", 20).add("MAX_HEALTH", 100);
		const registration = orchestrator.registerEditor(store, { persistMode: "manual" });
		const expansion: {
			expandedGroups: ReadonlySet<string>;
			expandedScopes: ReadonlySet<ConstantScope>;
		} = {
			expandedGroups: new Set([registration.editorId]),
			expandedScopes: new Set(["server"]),
		};
		const first = createEditorRenderPlan(orchestrator, {
			expansion,
			searchQuery: "",
		});
		const firstGroup = requireFirst(requireFirst(first.scopes).groups);

		expect(firstGroup.driftedNames).toEqual(["WALK_SPEED"]);

		const second = createEditorRenderPlan(orchestrator, {
			expansion,
			searchQuery: "",
		});
		const secondGroup = requireFirst(requireFirst(second.scopes).groups);

		expect(secondGroup.driftedNames === firstGroup.driftedNames).toBe(true);

		orchestrator.commitValue(registration.editorId, "WALK_SPEED", 25);
		orchestrator.resetValue(registration.editorId, "WALK_SPEED");
		orchestrator.reapplyDriftedDefaults(registration.editorId);
		const afterValueChanges = createEditorRenderPlan(orchestrator, {
			expansion,
			searchQuery: "",
		});

		expect(
			requireFirst(requireFirst(afterValueChanges.scopes).groups).driftedNames ===
				firstGroup.driftedNames,
		).toBe(true);

		store = store.add("NEW", 10);
		const afterAdd = createEditorRenderPlan(orchestrator, {
			expansion,
			searchQuery: "",
		});
		const afterAddGroup = requireFirst(requireFirst(afterAdd.scopes).groups);

		expect(afterAddGroup.driftedNames === firstGroup.driftedNames).toBe(false);
		expect(afterAddGroup.driftedNames).toEqual(["WALK_SPEED", "NEW"]);

		orchestrator.dispose();
	});
});
