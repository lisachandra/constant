import { ConstantStore, createEditorSearchCache, rankEditorGroups } from "@lisachandra/constant";
import type {
	ConstantDefinition,
	EditorSearchInput,
	EditorSearchResult,
	SupportedPrimitive,
} from "@lisachandra/constant";
import { describe, expect, it } from "@rbxts/jest-globals";

interface TestEditor {
	readonly path: string;
	readonly store: ConstantStore;
}

function makeEditor(path: string, entries: Array<[string, number]>): TestEditor {
	let store = new ConstantStore("client", {}, "src/client/constants.json", path);
	for (const [name, value] of entries) {
		store = store.add(name, value);
	}

	return { path, store };
}

function requireFirst<T>(items: ReadonlyArray<T>): T {
	const item = items[0];
	if (item === undefined) {
		error("expected at least one item");
	}

	return item;
}

function requireGroup<T extends EditorSearchInput>(
	groups: Array<EditorSearchResult<T>>,
): EditorSearchResult<T> {
	return requireFirst(groups);
}

function requireName(pair: undefined | [string, ConstantDefinition]): string {
	if (pair === undefined) {
		error("expected a definition pair");
	}

	return pair[0];
}

function updateStoreValue<T extends object>(
	store: ConstantStore<T>,
	name: string,
	value: SupportedPrimitive,
): void {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test exercises store mutations by definition kind
	store.updateValue(
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test exercises store mutations by definition kind
		name as keyof T & string,
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test value matches the added definition kind
		value as SupportedPrimitive & T[keyof T & string],
	);
}

describe("editor search cache", () => {
	it("should reuse cached ranking when the query and definition sets are unchanged", () => {
		expect.hasAssertions();

		const editors = [
			makeEditor("game.PlayerConfig", [
				["WALK_SPEED", 16],
				["MAX_HEALTH", 100],
			]),
		];
		const cache = createEditorSearchCache();
		const first = rankEditorGroups(editors, "walk", cache);
		const second = rankEditorGroups(editors, "walk", cache);

		expect(second === first).toBe(true);
		expect(requireFirst(second) === requireFirst(first)).toBe(true);

		const whitespaceQuery = rankEditorGroups(editors, " walk ", cache);

		expect(whitespaceQuery === first).toBe(true);
	});

	it("should recompute ranking when the search query changes", () => {
		expect.hasAssertions();

		const editors = [
			makeEditor("game.PlayerConfig", [
				["WALK_SPEED", 16],
				["MAX_HEALTH", 100],
			]),
		];
		const cache = createEditorSearchCache();
		const walk = rankEditorGroups(editors, "walk", cache);
		const health = rankEditorGroups(editors, "health", cache);

		expect(health === walk).toBe(false);
		expect(requireGroup(walk).definitions.size()).toBe(1);
		expect(requireName(requireGroup(walk).definitions[0])).toBe("WALK_SPEED");
		expect(requireGroup(health).definitions.size()).toBe(1);
		expect(requireName(requireGroup(health).definitions[0])).toBe("MAX_HEALTH");
	});

	it("should invalidate per-editor search data when a definition is added", () => {
		expect.hasAssertions();

		let store = new ConstantStore(
			"client",
			{},
			"src/client/constants.json",
			"game.PlayerConfig",
		).add("WALK_SPEED", 16);
		const editor: TestEditor = { path: "game.PlayerConfig", store };
		const cache = createEditorSearchCache();
		const before = rankEditorGroups([editor], "health", cache);

		expect(before.size()).toBe(0);

		store.add("MAX_HEALTH", 100);
		const after = rankEditorGroups([editor], "health", cache);

		expect(after.size()).toBe(1);
		expect(requireGroup(after).definitions.size()).toBe(1);
		expect(requireName(requireGroup(after).definitions[0])).toBe("MAX_HEALTH");
	});

	it("should not invalidate ranking when only a definition value changes", () => {
		expect.hasAssertions();

		const editor = makeEditor("game.PlayerConfig", [["WALK_SPEED", 16]]);
		const cache = createEditorSearchCache();
		const first = rankEditorGroups([editor], "walk", cache);

		expect(requireFirst(requireGroup(first).definitions)[1].currentValue).toBe(16);

		updateStoreValue(editor.store, "WALK_SPEED", 24);
		const second = rankEditorGroups([editor], "walk", cache);

		expect(second === first).toBe(true);

		const definitionAfter = requireFirst(requireGroup(second).definitions)[1];

		expect(definitionAfter.currentValue).toBe(24);
	});
});
