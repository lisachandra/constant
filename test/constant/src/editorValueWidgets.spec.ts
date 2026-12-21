import {
	Constant,
	createValueWidgetCache,
	renderValueWidget,
	syncValueWidget,
} from "@lisachandra/constant";
import type {
	ConstantDefinition,
	SupportedPrimitive,
	ValueWidgetRenderer,
} from "@lisachandra/constant";
import { describe, expect, it } from "@rbxts/jest-globals";

const DEFAULT_NUMBER_OPTIONS = {
	numberMax: 50,
	numberMin: -10,
	numberStep: 0.5,
};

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

function requireDefinition<T extends object>(
	constant: Constant<T>,
	name: string,
): ConstantDefinition {
	const definition = constant.getDefinitions().get(name);
	if (definition === undefined) {
		error(`Missing definition: ${name}`);
	}

	return definition;
}

function updateStoreValue<T extends object>(
	constant: Constant<T>,
	name: string,
	value: SupportedPrimitive,
): void {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test exercises constant mutations by definition kind
	constant.updateValue(
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test exercises constant mutations by definition kind
		name as keyof T & string,
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test value matches the added definition kind
		value as SupportedPrimitive & T[keyof T & string],
	);
}

function createStore(): Constant {
	return new Constant("game.TestScript", {
		persistPath: "src/client/constants.json",
		scope: "client",
	});
}

describe("editor value widgets", () => {
	it("should map every supported value kind to its widget control and commit normalized edits", () => {
		expect.hasAssertions();

		const numberStore = createStore().add("WALK_SPEED", 16);
		const numberCommits = new Array<{ value: SupportedPrimitive }>();
		const numberInputs = new Array<{
			generation: number;
			label: string;
			max: number;
			min: number;
			step: number;
			value: number;
		}>();
		const numberRenderer: ValueWidgetRenderer = {
			checkbox() {
				return undefined;
			},
			dragNumber(input) {
				numberInputs.push({
					generation: input.generation,
					label: input.label,
					max: input.max,
					min: input.min,
					step: input.step,
					value: input.value,
				});
				return 24;
			},
			dragVector3() {
				return undefined;
			},
			inputText() {
				return undefined;
			},
			text() {},
		};
		renderValueWidget(
			"editor:WALK_SPEED",
			requireDefinition(numberStore, "WALK_SPEED"),
			numberStore.getRevision("WALK_SPEED"),
			createValueWidgetCache(),
			DEFAULT_NUMBER_OPTIONS,
			numberRenderer,
			(value) => {
				numberCommits.push({ value });
			},
		);

		expect(numberInputs[0]).toEqual({
			generation: 1,
			label: "WALK_SPEED",
			max: 50,
			min: -10,
			step: 0.5,
			value: 16,
		});
		expect(numberCommits).toEqual([{ value: 24 }]);

		const booleanStore = createStore().add("DEBUG", false);
		const booleanCommits = new Array<{ value: SupportedPrimitive }>();
		const booleanRenderer: ValueWidgetRenderer = {
			checkbox(input) {
				expect(input.label).toBe("DEBUG");
				expect(input.value).toBe(false);

				return true;
			},
			dragNumber() {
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
		renderValueWidget(
			"editor:DEBUG",
			requireDefinition(booleanStore, "DEBUG"),
			booleanStore.getRevision("DEBUG"),
			createValueWidgetCache(),
			DEFAULT_NUMBER_OPTIONS,
			booleanRenderer,
			(value) => {
				booleanCommits.push({ value });
			},
		);

		expect(booleanCommits).toEqual([{ value: true }]);

		const stringStore = createStore().add("TITLE", "old");
		const stringCommits = new Array<{ value: SupportedPrimitive }>();
		const stringRenderer: ValueWidgetRenderer = {
			checkbox() {
				return undefined;
			},
			dragNumber() {
				return undefined;
			},
			dragVector3() {
				return undefined;
			},
			inputText(input) {
				expect(input.value).toBe("old");

				return "new";
			},
			text() {},
		};
		renderValueWidget(
			"editor:TITLE",
			requireDefinition(stringStore, "TITLE"),
			stringStore.getRevision("TITLE"),
			createValueWidgetCache(),
			DEFAULT_NUMBER_OPTIONS,
			stringRenderer,
			(value) => {
				stringCommits.push({ value });
			},
		);

		expect(stringCommits).toEqual([{ value: "new" }]);

		const colorStore = createStore().add("TINT", Color3.fromRGB(255, 128, 64));
		const colorCommits = new Array<{ value: SupportedPrimitive }>();
		let colorMin: Vector3 | undefined;
		let colorMax: Vector3 | undefined;
		const colorRenderer: ValueWidgetRenderer = {
			checkbox() {
				return undefined;
			},
			dragNumber() {
				return undefined;
			},
			dragVector3(input) {
				colorMin = input.min;
				colorMax = input.max;
				return new Vector3(10, 20, 30);
			},
			inputText() {
				return undefined;
			},
			text() {},
		};
		renderValueWidget(
			"editor:TINT",
			requireDefinition(colorStore, "TINT"),
			colorStore.getRevision("TINT"),
			createValueWidgetCache(),
			DEFAULT_NUMBER_OPTIONS,
			colorRenderer,
			(value) => {
				colorCommits.push({ value });
			},
		);

		expect(colorMin).toEqual(new Vector3(0, 0, 0));
		expect(colorMax).toEqual(new Vector3(255, 255, 255));
		expect(tostring(requireFirst(colorCommits).value)).toBe(
			tostring(Color3.fromRGB(10, 20, 30)),
		);

		const vectorStore = createStore().add("SIZE", new Vector3(1, 2, 3));
		const vectorCommits = new Array<{ value: SupportedPrimitive }>();
		const vectorRenderer: ValueWidgetRenderer = {
			checkbox() {
				return undefined;
			},
			dragNumber() {
				return undefined;
			},
			dragVector3(input) {
				expect(input.value).toEqual(new Vector3(1, 2, 3));

				return new Vector3(4, 5, 6);
			},
			inputText() {
				return undefined;
			},
			text() {},
		};
		renderValueWidget(
			"editor:SIZE",
			requireDefinition(vectorStore, "SIZE"),
			vectorStore.getRevision("SIZE"),
			createValueWidgetCache(),
			DEFAULT_NUMBER_OPTIONS,
			vectorRenderer,
			(value) => {
				vectorCommits.push({ value });
			},
		);

		expect(requireFirst(vectorCommits).value).toEqual(new Vector3(4, 5, 6));

		const cframeStore = createStore().add("SPOT", new CFrame(1, 2, 3));
		const cframeCommits = new Array<{ value: SupportedPrimitive }>();
		const cframeInputs = new Array<{ key: string; label: string }>();
		const cframeRenderer: ValueWidgetRenderer = {
			checkbox() {
				return undefined;
			},
			dragNumber() {
				return undefined;
			},
			dragVector3(input) {
				cframeInputs.push({ key: input.key, label: input.label });
				if (input.label === "SPOT Position") {
					return new Vector3(4, 5, 6);
				}

				return undefined;
			},
			inputText() {
				return undefined;
			},
			text() {},
		};
		renderValueWidget(
			"editor:SPOT:key",
			requireDefinition(cframeStore, "SPOT"),
			cframeStore.getRevision("SPOT"),
			createValueWidgetCache(),
			DEFAULT_NUMBER_OPTIONS,
			cframeRenderer,
			(value) => {
				cframeCommits.push({ value });
			},
		);

		expect(cframeInputs).toEqual([
			{ key: "editor:SPOT:key:position", label: "SPOT Position" },
			{ key: "editor:SPOT:key:rotation", label: "SPOT Rotation" },
		]);

		const committedCframe = requireFirst(cframeCommits).value;

		expect(typeIs(committedCframe, "CFrame")).toBe(true);

		if (typeIs(committedCframe, "CFrame")) {
			expect(committedCframe.Position).toEqual(new Vector3(4, 5, 6));
		}
	});

	it("should render fallback text for EnumItem and undefined values", () => {
		expect.hasAssertions();

		for (const [name, value, expectedText] of [
			["MATERIAL", Enum.Material.Plastic, "MATERIAL: Enum.Material.Plastic"],
			["NOTHING", undefined, "NOTHING: undefined"],
		] as Array<[string, SupportedPrimitive, string]>) {
			const store = createStore().add(name, value);
			const texts = new Array<string>();
			let controlsCalled = false;
			const renderer: ValueWidgetRenderer = {
				checkbox() {
					controlsCalled = true;
					return undefined;
				},
				dragNumber() {
					controlsCalled = true;
					return undefined;
				},
				dragVector3() {
					controlsCalled = true;
					return undefined;
				},
				inputText() {
					controlsCalled = true;
					return undefined;
				},
				text(text) {
					texts.push(text);
				},
			};
			renderValueWidget(
				`editor:${name}`,
				requireDefinition(store, name),
				store.getRevision(name),
				createValueWidgetCache(),
				DEFAULT_NUMBER_OPTIONS,
				renderer,
				() => {},
			);

			expect(texts.size()).toBe(1);
			expect(requireFirst(texts)).toBe(expectedText);
			expect(controlsCalled).toBe(false);
		}
	});

	it("should skip widget synchronization when a definition revision is unchanged", () => {
		expect.hasAssertions();

		const store = createStore().add("WALK_SPEED", 16);
		const definition = requireDefinition(store, "WALK_SPEED");
		const cache = createValueWidgetCache();
		const renderCache = createValueWidgetCache();
		const revision = store.getRevision("WALK_SPEED");

		expect(syncValueWidget("editor:WALK_SPEED", definition, revision, cache)).toBe(true);
		expect(syncValueWidget("editor:WALK_SPEED", definition, revision, cache)).toBe(false);

		const generations = new Array<number>();
		const renderer: ValueWidgetRenderer = {
			checkbox() {
				return undefined;
			},
			dragNumber(input) {
				generations.push(input.generation);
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
		renderValueWidget(
			"editor:render",
			definition,
			revision,
			renderCache,
			DEFAULT_NUMBER_OPTIONS,
			renderer,
			() => {},
		);
		renderValueWidget(
			"editor:render",
			definition,
			revision,
			renderCache,
			DEFAULT_NUMBER_OPTIONS,
			renderer,
			() => {},
		);

		expect(generations).toEqual([1, 1]);

		updateStoreValue(store, "WALK_SPEED", 24);
		const nextRevision = store.getRevision("WALK_SPEED");
		const nextDefinition = requireDefinition(store, "WALK_SPEED");

		expect(nextRevision).toBeGreaterThan(revision);

		renderValueWidget(
			"editor:render",
			nextDefinition,
			nextRevision,
			cache,
			DEFAULT_NUMBER_OPTIONS,
			renderer,
			() => {},
		);

		expect(generations).toEqual([1, 1, 2]);
	});

	it("should resync every supported value kind when a store value changes", () => {
		expect.hasAssertions();

		const cases: Array<[string, SupportedPrimitive, SupportedPrimitive, Array<string>]> = [
			["NUMBER", 16, 24, ["number:24"]],
			["STRING", "old", "new", ["string:new"]],
			["BOOLEAN", false, true, ["boolean:true"]],
			[
				"COLOR",
				Color3.fromRGB(255, 0, 0),
				Color3.fromRGB(10, 20, 30),
				[`vector:${tostring(new Vector3(10, 20, 30))}`],
			],
			[
				"VECTOR",
				new Vector3(1, 2, 3),
				new Vector3(4, 5, 6),
				[`vector:${tostring(new Vector3(4, 5, 6))}`],
			],
			[
				"CFRAME",
				new CFrame(1, 2, 3),
				new CFrame(4, 5, 6),
				[`vector:${tostring(new Vector3(4, 5, 6))}`, "vector:-180, 0, 0"],
			],
			[
				"MATERIAL",
				Enum.Material.Plastic,
				Enum.Material.Neon,
				["text:MATERIAL: Enum.Material.Neon"],
			],
			["NOTHING", undefined, undefined, ["text:NOTHING: undefined"]],
		];

		for (const [name, initial, nextValue, expectedObservations] of cases) {
			const store = createStore().add(name, initial);
			const definition = requireDefinition(store, name);
			const cache = createValueWidgetCache();
			const key = `editor:${name}`;
			const firstRevision = store.getRevision(name);

			expect(syncValueWidget(key, definition, firstRevision, cache)).toBe(true);
			expect(syncValueWidget(key, definition, firstRevision, cache)).toBe(false);

			updateStoreValue(store, name, nextValue);
			const nextRevision = store.getRevision(name);
			const nextDefinition = requireDefinition(store, name);

			expect(nextRevision).toBeGreaterThan(firstRevision);
			expect(syncValueWidget(key, nextDefinition, nextRevision, cache)).toBe(true);

			const observations = new Array<string>();
			const renderer: ValueWidgetRenderer = {
				checkbox(input) {
					observations.push(`boolean:${tostring(input.value)}`);
					return undefined;
				},
				dragNumber(input) {
					observations.push(`number:${tostring(input.value)}`);
					return undefined;
				},
				dragVector3(input) {
					observations.push(`vector:${tostring(input.value)}`);
					return undefined;
				},
				inputText(input) {
					observations.push(`string:${input.value}`);
					return undefined;
				},
				text(text) {
					observations.push(`text:${text}`);
				},
			};
			renderValueWidget(
				key,
				nextDefinition,
				nextRevision,
				cache,
				DEFAULT_NUMBER_OPTIONS,
				renderer,
				() => {},
			);

			expect(observations.size()).toBe(expectedObservations.size());

			for (let index = 0; index < expectedObservations.size(); index++) {
				expect(`${name}:${requireAt(observations, index)}`).toBe(
					`${name}:${requireAt(expectedObservations, index)}`,
				);
			}
		}
	});
});
