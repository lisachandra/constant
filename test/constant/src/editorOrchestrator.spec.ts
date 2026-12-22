import {
	Constant,
	createConstantEditorOrchestrator,
	createMemoryUpdateSink,
} from "@lisachandra/constant";
import type {
	ConstantUpdatePayload,
	PersistedConstantGroup,
	ReplicatedClientMirrorPort,
	SupportedPrimitive,
	ValueWidgetRenderer,
} from "@lisachandra/constant";
import type { ReplicatedEditorRegistrationPayload } from "@lisachandra/constant/transport";
import { describe, expect, it } from "@rbxts/jest-globals";

function createStore(
	entries: Array<[string, number | string | boolean]> = [["WALK_SPEED", 16]],
	persisted: PersistedConstantGroup = {},
	scope: "client" | "server" = "client",
): Constant {
	let constant = new Constant(`game.${scope === "client" ? "Client" : "Server"}`, {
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

function createNumberRenderer(value: number): ValueWidgetRenderer {
	return {
		checkbox() {
			return undefined;
		},
		dragNumber() {
			return value;
		},
		dragVector3() {
			return undefined;
		},
		inputText() {
			return undefined;
		},
		text() {},
	};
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

interface CapturedValueObservation {
	generation: number;
	label: string;
	value: number | boolean;
}

function createCapturingNumberRenderer(
	observations: Array<CapturedValueObservation>,
): ValueWidgetRenderer {
	return {
		checkbox(input) {
			observations.push({
				generation: input.generation,
				label: input.label,
				value: input.value,
			});
			return undefined;
		},
		dragNumber(input) {
			observations.push({
				generation: input.generation,
				label: input.label,
				value: input.value,
			});
			return undefined;
		},
		dragVector3() {
			return undefined;
		},
		inputText() {
			return undefined;
		},
		text() {},
	};
}

describe("constant editor orchestrator", () => {
	it("should auto-persist a widget commit after the store update", () => {
		expect.hasAssertions();

		const store = createStore();
		const { onPersist, updates } = createSink();
		const orchestrator = createConstantEditorOrchestrator();
		let storeValueDuringPersist: SupportedPrimitive = -1;
		const registration = orchestrator.registerEditor(store, {
			onPersist: (payload) => {
				storeValueDuringPersist = store.getDefinitions().get("WALK_SPEED")?.currentValue;
				onPersist(payload);
			},
			persistMode: "auto",
		});

		orchestrator.renderValueWidget(
			registration.editorId,
			"WALK_SPEED",
			createNumberRenderer(24),
		);

		expect(readValue(store, "WALK_SPEED")).toBe(24);
		expect(storeValueDuringPersist).toBe(24);
		expect(updates.size()).toBe(1);
		expect(requireFirst(updates).name).toBe("WALK_SPEED");
		expect(requireFirst(updates).serializedValue).toBe(24);
		expect(requireFirst(orchestrator.getEditors()).dirtyNames.size()).toBe(0);

		orchestrator.dispose();
	});

	it("should stage a manual-mode commit as preview-only dirty state", () => {
		expect.hasAssertions();

		const store = createStore();
		const { onPersist, updates } = createSink();
		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(store, {
			onPersist,
			persistMode: "manual",
		});

		orchestrator.renderValueWidget(
			registration.editorId,
			"WALK_SPEED",
			createNumberRenderer(24),
		);

		expect(readValue(store, "WALK_SPEED")).toBe(24);
		expect(updates.size()).toBe(0);
		expect(requireFirst(orchestrator.getEditors()).dirtyNames.has("WALK_SPEED")).toBe(true);

		orchestrator.dispose();
	});

	it("should save a staged manual value through the update sink", () => {
		expect.hasAssertions();

		const store = createStore([
			["WALK_SPEED", 16],
			["JUMP_POWER", 50],
		]);
		const { onPersist, updates } = createSink();
		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(store, {
			onPersist,
			persistMode: "manual",
		});

		orchestrator.commitValue(registration.editorId, "WALK_SPEED", 24);
		orchestrator.commitValue(registration.editorId, "JUMP_POWER", 60);
		orchestrator.saveValue(registration.editorId, "WALK_SPEED");

		expect(updates.size()).toBe(1);
		expect(requireFirst(updates).name).toBe("WALK_SPEED");
		expect(requireFirst(updates).serializedValue).toBe(24);

		const editor = requireFirst(orchestrator.getEditors());

		expect(editor.dirtyNames.has("WALK_SPEED")).toBe(false);
		expect(editor.dirtyNames.has("JUMP_POWER")).toBe(true);

		orchestrator.saveValue(registration.editorId, "JUMP_POWER");

		expect(updates.size()).toBe(2);
		expect(requireAt(updates, 1).name).toBe("JUMP_POWER");
		expect(editor.dirtyNames.size()).toBe(0);

		orchestrator.dispose();
	});

	it("should save all manual preview changes in definition order", () => {
		expect.hasAssertions();

		const store = createStore([
			["ALPHA", 1],
			["BRAVO", 2],
			["CHARLIE", 3],
		]);
		const { onPersist, updates } = createSink();
		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(store, {
			onPersist,
			persistMode: "manual",
		});

		orchestrator.commitValue(registration.editorId, "CHARLIE", 30);
		orchestrator.commitValue(registration.editorId, "ALPHA", 10);
		orchestrator.saveAll(registration.editorId);

		expect(updates.size()).toBe(2);
		expect(requireFirst(updates).name).toBe("ALPHA");
		expect(requireFirst(updates).serializedValue).toBe(10);
		expect(requireAt(updates, 1).name).toBe("CHARLIE");
		expect(requireAt(updates, 1).serializedValue).toBe(30);
		expect(requireFirst(orchestrator.getEditors()).dirtyNames.size()).toBe(0);

		orchestrator.dispose();
	});

	it("should reapply drifted defaults and persist them according to persist mode", () => {
		expect.hasAssertions();

		let store: Constant = new Constant("game.Client", {
			persisted: {
				_defaults: { DEBUG: false, WALK_SPEED: 16 },
				DEBUG: false,
				WALK_SPEED: 24,
			},
			persistPath: "src/client/constants.json",
			scope: "client",
		});
		store = store.add("WALK_SPEED", 20).add("DEBUG", false);
		const { onPersist, updates } = createSink();
		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(store, {
			onPersist,
			persistMode: "auto",
		});

		const reapplied = orchestrator.reapplyDriftedDefaults(registration.editorId);

		expect(reapplied).toEqual(["WALK_SPEED"]);
		expect(readValue(store, "WALK_SPEED")).toBe(20);
		expect(readValue(store, "DEBUG")).toBe(false);
		expect(updates.size()).toBe(1);
		expect(requireFirst(updates).name).toBe("WALK_SPEED");
		expect(requireFirst(updates).serializedValue).toBe(20);
		expect(requireFirst(orchestrator.getEditors()).dirtyNames.size()).toBe(0);

		orchestrator.dispose();
	});

	it("should register replicated client mirrors and expose them when a client editor mounts", () => {
		expect.hasAssertions();

		const orchestrator = createConstantEditorOrchestrator();
		let registrationCallback:
			| undefined
			| ((payload: ReplicatedEditorRegistrationPayload) => void);
		let unsubscribed = false;
		let createMirrorCount = 0;
		const mirrorStore = createStore([["PART_SIZE", 6]], {}, "server");
		const port: ReplicatedClientMirrorPort = {
			createMirror() {
				createMirrorCount += 1;
				return {
					constant: mirrorStore,
					options: { persistMode: "auto" },
				};
			},
			subscribe(onRegistration) {
				registrationCallback = onRegistration;
				return () => {
					unsubscribed = true;
				};
			},
		};
		const uninstall = orchestrator.installReplicatedMirrorSync(port);
		const payload: ReplicatedEditorRegistrationPayload = {
			action: "register",
			definitions: [
				{
					name: "PART_SIZE",
					serializedCurrent: 6,
					serializedDefault: 6,
				},
			],
			id: "server:src/server/constants.json:game.Server",
			persistPath: "src/server/constants.json",
			scope: "server",
			sourcePath: "game.Server",
		};
		registrationCallback?.(payload);
		registrationCallback?.(payload);

		expect(createMirrorCount).toBe(1);

		const clientStore = createStore([["WALK_SPEED", 16]], {}, "client");
		const registration = orchestrator.registerEditor(clientStore);
		const editors = orchestrator.getEditors();

		expect(editors.size()).toBe(2);
		expect(editors.some((editor) => editor.id === payload.id)).toBe(true);
		expect(registration.editorId).toBe("client:src/client/constants.json:game.Client");

		uninstall();

		expect(unsubscribed).toBe(true);

		orchestrator.dispose();
	});

	it("should resync a widget after resetValue", () => {
		expect.hasAssertions();

		const store = createStore();
		const { onPersist, updates } = createSink();
		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(store, {
			onPersist,
			persistMode: "manual",
		});
		const observations = new Array<CapturedValueObservation>();
		const renderer = createCapturingNumberRenderer(observations);
		orchestrator.renderValueWidget(registration.editorId, "WALK_SPEED", renderer);
		orchestrator.commitValue(registration.editorId, "WALK_SPEED", 24);
		orchestrator.resetValue(registration.editorId, "WALK_SPEED");
		orchestrator.renderValueWidget(registration.editorId, "WALK_SPEED", renderer);

		expect(observations.size()).toBe(2);
		expect(requireFirst(observations).value).toBe(16);
		expect(requireAt(observations, 1).value).toBe(16);
		expect(requireAt(observations, 1).generation).toBeGreaterThan(
			requireFirst(observations).generation,
		);
		expect(updates.size()).toBe(0);
		expect(requireFirst(orchestrator.getEditors()).dirtyNames.size()).toBe(0);

		orchestrator.dispose();
	});

	it("should resync a widget after reapplyDefault", () => {
		expect.hasAssertions();

		let store: Constant = new Constant("game.Client", {
			persisted: { _defaults: { WALK_SPEED: 16 }, WALK_SPEED: 24 },
			persistPath: "src/client/constants.json",
			scope: "client",
		});
		store = store.add("WALK_SPEED", 20);
		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(store, { persistMode: "manual" });
		const observations = new Array<{ generation: number; label: string; value: number }>();
		const renderer = createCapturingNumberRenderer(observations);
		orchestrator.renderValueWidget(registration.editorId, "WALK_SPEED", renderer);
		orchestrator.reapplyDefault(registration.editorId, "WALK_SPEED");
		orchestrator.renderValueWidget(registration.editorId, "WALK_SPEED", renderer);

		expect(observations.size()).toBe(2);
		expect(requireFirst(observations).value).toBe(24);
		expect(requireAt(observations, 1).value).toBe(20);
		expect(requireAt(observations, 1).generation).toBeGreaterThan(
			requireFirst(observations).generation,
		);
		expect(readValue(store, "WALK_SPEED")).toBe(20);

		orchestrator.dispose();
	});

	it("should resync widgets after reapplyDriftedDefaults", () => {
		expect.hasAssertions();

		let store: Constant = new Constant("game.Client", {
			persisted: {
				_defaults: { DEBUG: false, WALK_SPEED: 16 },
				DEBUG: false,
				WALK_SPEED: 24,
			},
			persistPath: "src/client/constants.json",
			scope: "client",
		});
		store = store.add("WALK_SPEED", 20).add("DEBUG", false);
		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(store, { persistMode: "manual" });
		const observations = new Array<{ generation: number; label: string; value: number }>();
		const renderer = createCapturingNumberRenderer(observations);
		orchestrator.renderValueWidget(registration.editorId, "WALK_SPEED", renderer);
		orchestrator.renderValueWidget(registration.editorId, "DEBUG", renderer);
		orchestrator.reapplyDriftedDefaults(registration.editorId);
		orchestrator.renderValueWidget(registration.editorId, "WALK_SPEED", renderer);
		orchestrator.renderValueWidget(registration.editorId, "DEBUG", renderer);

		expect(observations.size()).toBe(4);
		expect(requireFirst(observations).value).toBe(24);
		expect(requireAt(observations, 1).value).toBe(false);
		expect(requireAt(observations, 2).value).toBe(20);
		expect(requireAt(observations, 2).generation).toBeGreaterThan(
			requireFirst(observations).generation,
		);

		const debugGeneration = requireAt(observations, 1).generation;

		expect(requireAt(observations, 3).value).toBe(false);
		expect(requireAt(observations, 3).generation).toBe(debugGeneration);

		orchestrator.dispose();
	});

	it("should cache formatted current value labels and update immediately on store changes", () => {
		expect.hasAssertions();

		let store: Constant = new Constant("game.Client", {
			persisted: { _defaults: { WALK_SPEED: 16 }, WALK_SPEED: 24 },
			persistPath: "src/client/constants.json",
			scope: "client",
		});
		store = store.add("WALK_SPEED", 20);
		const orchestrator = createConstantEditorOrchestrator();
		const registration = orchestrator.registerEditor(store, { persistMode: "manual" });

		expect(orchestrator.getFormattedDefinitionValue(registration.editorId, "WALK_SPEED")).toBe(
			"24",
		);

		orchestrator.commitValue(registration.editorId, "WALK_SPEED", 30);

		expect(orchestrator.getFormattedDefinitionValue(registration.editorId, "WALK_SPEED")).toBe(
			"30",
		);

		orchestrator.resetValue(registration.editorId, "WALK_SPEED");

		expect(orchestrator.getFormattedDefinitionValue(registration.editorId, "WALK_SPEED")).toBe(
			"24",
		);

		orchestrator.reapplyDefault(registration.editorId, "WALK_SPEED");

		expect(orchestrator.getFormattedDefinitionValue(registration.editorId, "WALK_SPEED")).toBe(
			"20",
		);

		orchestrator.resetValue(registration.editorId, "WALK_SPEED");
		orchestrator.reapplyDriftedDefaults(registration.editorId);

		expect(orchestrator.getFormattedDefinitionValue(registration.editorId, "WALK_SPEED")).toBe(
			"20",
		);

		orchestrator.dispose();
	});
});
