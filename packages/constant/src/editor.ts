import Iris = require("@rbxts/iris");
import { UserInputService } from "@rbxts/services";

import {
	createConstantEditorOrchestrator,
	createEditorScopeRenderPlan,
} from "./editorOrchestrator";
import type {
	EditorGroupRenderPlan,
	RegisteredEditorView,
	ReplicatedClientMirrorPort,
} from "./editorOrchestrator";
import type { ValueWidgetRenderer } from "./editorValueWidgets";
import type { Constant } from "./facade";
import { wrapConstantStore } from "./facadeAccess";
import { isConstantClientRuntime, isConstantStudioRuntime } from "./facadeGuards";
import { createStoreFromRegistration } from "./registration";
import { createConstantReplicationClient } from "./replication";
import { normalizeSearchQuery } from "./search";
import {
	getOrCreateReplicatedEditorEvent,
	isReplicatedEditorRegistrationPayload,
} from "./transport";
import type { ReplicatedEditorRegistrationPayload } from "./transport";
import type {
	ConstantDefinition,
	ConstantEditorOptions,
	ConstantPersistMode,
	ConstantScope,
} from "./types";

let irisInitialized = false;
let sharedDisconnect: undefined | (() => void);
let sharedSearchState: undefined | Iris.State<string>;
let replicatedClientListenerInstalled = false;
const sharedOrchestrator = createConstantEditorOrchestrator();
const irisRenderers = new Map<RegisteredEditorView, IrisValueWidgetRenderer>();

class IrisValueWidgetRenderer implements ValueWidgetRenderer {
	private readonly appliedGenerations = new Map<string, number>();
	private readonly booleans = new Map<string, Iris.State<boolean>>();
	private readonly numbers = new Map<string, Iris.State<number>>();
	private readonly strings = new Map<string, Iris.State<string>>();
	private readonly vectors = new Map<string, Iris.State<Vector3>>();

	private getState<T>(
		states: Map<string, Iris.State<T>>,
		key: string,
		value: T,
		generation: number,
	): Iris.State<T> {
		let state = states.get(key);
		if (state === undefined) {
			state = Iris.State(value);
			states.set(key, state);
			this.appliedGenerations.set(key, generation);
			return state;
		}

		if (this.appliedGenerations.get(key) !== generation) {
			state.set(value);
			this.appliedGenerations.set(key, generation);
		}

		return state;
	}

	public checkbox(input: {
		generation: number;
		key: string;
		label: string;
		value: boolean;
	}): boolean | undefined {
		const state = this.getState(this.booleans, input.key, input.value, input.generation);
		const checkbox = Iris.Checkbox([input.label], { isChecked: state });
		if (checkbox.checked() || checkbox.unchecked()) {
			return checkbox.state.isChecked.value;
		}

		return undefined;
	}

	public dragNumber(input: {
		generation: number;
		key: string;
		label: string;
		max: number;
		min: number;
		step: number;
		value: number;
	}): number | undefined {
		const state = this.getState(this.numbers, input.key, input.value, input.generation);
		const drag = Iris.DragNum([input.label, input.step, input.min, input.max], {
			number: state,
		});
		if (drag.numberChanged()) {
			return drag.state.number.value;
		}

		return undefined;
	}

	public dragVector3(input: {
		generation: number;
		key: string;
		label: string;
		max?: Vector3;
		min?: Vector3;
		step: Vector3;
		value: Vector3;
	}): Vector3 | undefined {
		const state = this.getState(this.vectors, input.key, input.value, input.generation);
		const drag =
			input.min !== undefined && input.max !== undefined
				? Iris.DragVector3([input.label, input.step, input.min, input.max], {
						number: state,
					})
				: Iris.DragVector3([input.label, input.step], { number: state });
		if (drag.numberChanged()) {
			return drag.state.number.value;
		}

		return undefined;
	}

	public inputText(input: {
		generation: number;
		key: string;
		label: string;
		value: string;
	}): string | undefined {
		const state = this.getState(this.strings, input.key, input.value, input.generation);
		const textInput = Iris.InputText([input.label], { text: state });
		if (textInput.textChanged()) {
			return textInput.state.text.value;
		}

		return undefined;
	}

	public text(text: string): void {
		Iris.Text([text]);
	}
}

function ensureIrisInitialized(): void {
	if (irisInitialized) {
		return;
	}

	pcall(() => {
		Iris.Init();
	});
	irisInitialized = true;
}

function getEditorTitle(editors: ReadonlyArray<RegisteredEditorView>): string {
	const explicitTitle = editors.find((editor) => editor.options.title !== undefined)?.options
		.title;
	return explicitTitle ?? "Constants";
}

function pruneIrisRenderers(editors: ReadonlyArray<RegisteredEditorView>): void {
	const active = new Set(editors);
	for (const [view] of irisRenderers) {
		if (!active.has(view)) {
			irisRenderers.delete(view);
		}
	}
}

function getIrisRenderer(editor: RegisteredEditorView): IrisValueWidgetRenderer {
	let renderer = irisRenderers.get(editor);
	if (renderer === undefined) {
		renderer = new IrisValueWidgetRenderer();
		irisRenderers.set(editor, renderer);
	}

	return renderer;
}

function ensureSharedEditorMounted(): void {
	if (sharedDisconnect) {
		return;
	}

	ensureIrisInitialized();
	const windowSize = Iris.State(new Vector2(420, 520));
	sharedDisconnect = Iris.Connect(() => {
		const editors = sharedOrchestrator.getEditors();
		if (editors.size() === 0) {
			return;
		}

		pruneIrisRenderers(editors);
		const serverEditors = new Array<RegisteredEditorView>();
		const clientEditors = new Array<RegisteredEditorView>();
		for (const editor of editors) {
			if (editor.constant.getScope() === "server") {
				serverEditors.push(editor);
			} else {
				clientEditors.push(editor);
			}
		}

		Iris.Window([getEditorTitle([...serverEditors, ...clientEditors])], { size: windowSize });
		sharedSearchState ??= Iris.State("");
		const searchInput = Iris.InputText(["Search constants/scripts"], {
			text: sharedSearchState,
		});
		const searchQuery = normalizeSearchQuery(searchInput.state.text.value);
		if (serverEditors.size() > 0) {
			renderEditorScope("server", "server", searchQuery);
		}

		if (clientEditors.size() > 0) {
			renderEditorScope("client", "client", searchQuery);
		}

		Iris.End();
	});
}

function teardownSharedEditorIfEmpty(): void {
	if (sharedOrchestrator.hasEditors()) {
		return;
	}

	sharedDisconnect?.();
	sharedDisconnect = undefined;
	sharedSearchState = undefined;
	irisRenderers.clear();
}

function renderEditorScope(scopeLabel: string, scope: ConstantScope, searchQuery: string): void {
	const scopeTree = Iris.Tree([scopeLabel]);
	if (scopeTree.state.isUncollapsed.value) {
		const scopePlan = createEditorScopeRenderPlan(sharedOrchestrator, scope, searchQuery);
		if (searchQuery !== "" && scopePlan.groups.size() === 0) {
			Iris.Text([`No ${scopeLabel} constants/scripts match "${searchQuery}"`]);
		}

		for (const group of scopePlan.groups) {
			renderEditorGroup(group);
		}
	}

	Iris.End();
}

function renderEditorGroup(group: EditorGroupRenderPlan): void {
	const { editor } = group;

	Iris.PushId(editor.id);
	Iris.Separator();
	const groupTree = Iris.Tree([group.sourceLabel]);
	if (groupTree.state.isUncollapsed.value) {
		const persistMode = group.persistMode;
		Iris.Text([`Persist mode: ${persistMode}`]);

		if (
			persistMode === "manual" &&
			group.dirtyNames.size() > 0 &&
			Iris.Button(["Save All Preview Changes"]).clicked()
		) {
			sharedOrchestrator.saveAll(editor.id);
		}

		if (
			group.driftedNames.size() > 0 &&
			Iris.Button(["Reapply All Drifted Defaults"]).clicked()
		) {
			sharedOrchestrator.reapplyDriftedDefaults(editor.id);
		}

		for (const [name, definition] of group.definitions) {
			renderEditorDefinition(editor, name, definition, persistMode);
		}

		if (group.page.pageCount > 1) {
			Iris.Text([`Page ${group.page.pageIndex + 1} of ${group.page.pageCount}`]);
			if (group.page.pageIndex > 0 && Iris.Button(["Previous Page"]).clicked()) {
				sharedOrchestrator.setEditorPage(editor.id, group.page.pageIndex - 1);
			}

			if (
				group.page.pageIndex + 1 < group.page.pageCount &&
				Iris.Button(["Next Page"]).clicked()
			) {
				sharedOrchestrator.setEditorPage(editor.id, group.page.pageIndex + 1);
			}
		}
	}

	Iris.End();
	Iris.PopId(editor.id);
}

function renderEditorDefinition(
	editor: RegisteredEditorView,
	name: string,
	definition: ConstantDefinition,
	persistMode: ConstantPersistMode,
): void {
	Iris.PushId(`${editor.id}:${name}`);
	Iris.Text([`${name} (${definition.kind})`]);
	if (definition.defaultDrifted) {
		Iris.Text(["default changed since last persisted save"]);
	}

	if (persistMode === "manual" && editor.dirtyNames.has(name)) {
		Iris.Text(["preview only"]);
	}

	if (editor.options.allowEditing ?? isConstantStudioRuntime()) {
		sharedOrchestrator.renderValueWidget(editor.id, name, getIrisRenderer(editor));
	} else {
		Iris.Text(["editing disabled"]);
	}

	if (definition.defaultDrifted && Iris.Button([`Reapply Default ${name}`]).clicked()) {
		sharedOrchestrator.reapplyDefault(editor.id, name);
	}

	if (
		persistMode === "manual" &&
		editor.dirtyNames.has(name) &&
		Iris.Button([`Save ${name}`]).clicked()
	) {
		sharedOrchestrator.saveValue(editor.id, name);
	}

	if (Iris.Button([`Reset ${name}`]).clicked()) {
		sharedOrchestrator.resetValue(editor.id, name);
	}

	Iris.Text([`Current: ${sharedOrchestrator.getFormattedDefinitionValue(editor.id, name)}`]);
	Iris.Separator();
	Iris.PopId(`${editor.id}:${name}`);
}

function getKeyCodeByName(name: string): undefined | Enum.KeyCode {
	return Enum.KeyCode.GetEnumItems().find((item) => item.Name === name);
}

function createReplicatedEditorOptions(
	payload: ReplicatedEditorRegistrationPayload,
	replication: ReturnType<typeof createConstantReplicationClient>,
): ConstantEditorOptions {
	return {
		onPersist: (update) => {
			replication.requestUpdate(update);
		},
		persistMode: payload.persistMode,
		title: payload.title,
	};
}

function createMirrorPort(): ReplicatedClientMirrorPort {
	return {
		createMirror(payload) {
			const mirrorStore = createStoreFromRegistration(payload);
			const mirrorConstant = wrapConstantStore(mirrorStore);
			const replication = createConstantReplicationClient(mirrorConstant);
			const options = createReplicatedEditorOptions(payload, replication);
			const keyCode = getKeyCodeByName(payload.keyCodeName ?? "");
			const disconnectHotkey = keyCode
				? // oxlint-disable-next-line small-rules/no-recursive -- registers the hotkey lazily, not synchronously
					bindConstantEditorHotkey(mirrorConstant, keyCode, options)
				: () => undefined;

			return {
				constant: mirrorConstant,
				dispose() {
					disconnectHotkey();
					replication.disconnect();
				},
				options,
			};
		},
		subscribe(onRegistration) {
			const connection = getOrCreateReplicatedEditorEvent().OnClientEvent.Connect(
				(payload) => {
					if (!isReplicatedEditorRegistrationPayload(payload)) {
						return;
					}

					onRegistration(payload);
				},
			);

			return () => {
				connection.Disconnect();
			};
		},
	};
}

function ensureReplicatedClientEditorListenerInstalled(): void {
	if (replicatedClientListenerInstalled || !isConstantClientRuntime()) {
		return;
	}

	replicatedClientListenerInstalled = true;
	// oxlint-disable-next-line small-rules/no-recursive -- mirror port registers hotkeys lazily, not synchronously
	sharedOrchestrator.installReplicatedMirrorSync(createMirrorPort());
}

export function mountConstantEditor<T extends object>(
	constant: Constant<T>,
	options: ConstantEditorOptions = {},
): () => void {
	if (!isConstantStudioRuntime()) {
		return () => {};
	}

	// oxlint-disable-next-line small-rules/no-recursive -- one-time lazy listener registration, not unbounded recursion
	ensureReplicatedClientEditorListenerInstalled();

	const registration = sharedOrchestrator.registerEditor(constant, options);
	ensureSharedEditorMounted();

	return () => {
		registration.dispose();
		teardownSharedEditorIfEmpty();
	};
}

/**
 * Binds a hotkey that toggles a mounted constant editor connection.
 *
 * @example
 * 	```ts
 * 	const cleanup = bindConstantEditorHotkey(constants, Enum.KeyCode.F8, {
 * 		title: "Client Constants",
 * 	});
 * 	```;
 *
 * @param constant - Constant facade backing the editor.
 * @param keyCode - Keyboard key that toggles the editor.
 * @param options - Editor options passed through when mounting.
 * @returns Cleanup function that disconnects the hotkey and closes the editor.
 */
export function bindConstantEditorHotkey<T extends object>(
	constant: Constant<T>,
	keyCode: Enum.KeyCode,
	options: ConstantEditorOptions = {},
): () => void {
	if (!isConstantStudioRuntime()) {
		return () => {};
	}

	// oxlint-disable-next-line small-rules/no-recursive -- one-time lazy listener registration, not unbounded recursion
	ensureReplicatedClientEditorListenerInstalled();
	let disconnectEditor: undefined | (() => void);
	const inputConnection = UserInputService.InputBegan.Connect((input, processed) => {
		if (processed || input.KeyCode !== keyCode) {
			return;
		}

		if (disconnectEditor) {
			disconnectEditor();
			disconnectEditor = undefined;
			return;
		}

		// oxlint-disable-next-line small-rules/no-recursive -- hotkey callback mounts lazily, not synchronously
		disconnectEditor = mountConstantEditor(constant, options);
	});

	return () => {
		inputConnection.Disconnect();
		disconnectEditor?.();
		disconnectEditor = undefined;
	};
}

if (isConstantStudioRuntime() && isConstantClientRuntime()) {
	// oxlint-disable-next-line small-rules/no-recursive -- one-time lazy listener registration at module load
	ensureReplicatedClientEditorListenerInstalled();
}
