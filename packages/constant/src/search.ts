import type { ConstantDefinition } from "./types";

/**
 * Minimal editor shape the search module ranks. Anything with a script path and a definitions map
 * can be searched.
 */
export interface EditorSearchInput {
	readonly constant: {
		getDefinitions(): ReadonlyMap<string, ConstantDefinition>;
		getDefinitionSetRevision?(): number;
	};
	readonly id?: string;
	readonly path: string;
}

/**
 * One editor group after ranking: the editor, the definitions to render, and the score that placed
 * it.
 */
export interface EditorSearchResult<T extends EditorSearchInput> {
	readonly definitions: ReadonlyArray<[string, ConstantDefinition]>;
	readonly editor: T;
	readonly hasDefinitionMatches: boolean;
	readonly score: number;
	readonly sourceLabel?: string;
}

interface CachedDefinitionSearchData {
	readonly definition: ConstantDefinition;
	readonly foldedCodes: Array<number>;
	readonly name: string;
	readonly nameLower: string;
}

interface CachedEditorSearchData {
	readonly definitions: Array<CachedDefinitionSearchData>;
	readonly definitionSetRevision: number;
	readonly foldedLabelCodes: Array<number>;
	readonly label: string;
	readonly labelLower: string;
	readonly sortedDefinitions: Array<[string, ConstantDefinition]>;
}

export interface EditorSearchCache {
	readonly editors: Map<string, CachedEditorSearchData>;
	lastGroups?: Array<EditorSearchResult<EditorSearchInput>>;
	lastSignature?: string;
}

/*
 * Accent folding table: accented Latin letters map to their ASCII base.
 * Both cases are folded before `string.lower` because Luau only lowercases ASCII.
 */
const ACCENT_FOLD: Record<string, string> = {
	Á: "A",
	á: "a",
	À: "A",
	à: "a",
	Ă: "A",
	ă: "a",
	Â: "A",
	â: "a",
	Å: "A",
	å: "a",
	Ä: "A",
	ä: "a",
	Ã: "A",
	ã: "a",
	Ą: "A",
	ą: "a",
	Ā: "A",
	ā: "a",
	Ć: "C",
	ć: "c",
	Č: "C",
	č: "c",
	Ç: "C",
	ç: "c",
	É: "E",
	é: "e",
	È: "E",
	è: "e",
	Ĕ: "E",
	ĕ: "e",
	Ê: "E",
	ê: "e",
	Ě: "E",
	ě: "e",
	Ë: "E",
	ë: "e",
	Ė: "E",
	ė: "e",
	Ę: "E",
	ę: "e",
	Ē: "E",
	ē: "e",
	Í: "I",
	í: "i",
	Ì: "I",
	ì: "i",
	Ĭ: "I",
	ĭ: "i",
	Î: "I",
	î: "i",
	Ï: "I",
	ï: "i",
	Į: "I",
	į: "i",
	Ī: "I",
	ī: "i",
	Ń: "N",
	ń: "n",
	Ň: "N",
	ň: "n",
	Ñ: "N",
	ñ: "n",
	Ó: "O",
	ó: "o",
	Ò: "O",
	ò: "o",
	Ŏ: "O",
	ŏ: "o",
	Ô: "O",
	ô: "o",
	Ö: "O",
	ö: "o",
	Ő: "O",
	ő: "o",
	Õ: "O",
	õ: "o",
	Ø: "O",
	ø: "o",
	Ō: "O",
	ō: "o",
	Š: "S",
	š: "s",
	Ú: "U",
	ú: "u",
	Ù: "U",
	ù: "u",
	Ŭ: "U",
	ŭ: "u",
	Û: "U",
	û: "u",
	Ů: "U",
	ů: "u",
	Ü: "U",
	ü: "u",
	Ű: "U",
	ű: "u",
	Ū: "U",
	ū: "u",
	Ý: "Y",
	ý: "y",
	Ÿ: "Y",
	ÿ: "y",
	Ž: "Z",
	ž: "z",
};

/**
 * Folds a string for comparison: accent-stripped, then ASCII-lowercased.
 *
 * @param input - String to fold.
 * @returns Folded string safe for fuzzy scoring.
 */
function foldForSearch(input: string): string {
	let folded = "";
	for (const [, codepoint] of utf8.codes(input)) {
		const char = utf8.char(codepoint);
		folded += ACCENT_FOLD[char] ?? char;
	}

	return folded.lower();
}

/**
 * Converts a string into folded Unicode code points for scoring.
 *
 * @param input - String to convert.
 * @returns Array of folded code points.
 */
function toFoldedCodes(input: string): Array<number> {
	const codes = new Array<number>();
	for (const [, codepoint] of utf8.codes(foldForSearch(input))) {
		codes.push(codepoint);
	}

	return codes;
}

/**
 * Strips a leading `game.` prefix from an editor source path for display.
 *
 * @param path - Full source path, e.g. `game.ReplicatedStorage.Config`.
 * @returns Path without the `game.` prefix.
 */
export function getEditorSourceLabel(path: string): string {
	return path.gsub("^game%.", "")[0];
}

/**
 * Normalizes a search query by trimming surrounding whitespace.
 *
 * @param query - Raw query from the search input.
 * @returns Trimmed query; whitespace-only input becomes `""`.
 */
export function normalizeSearchQuery(query: string): string {
	return query.gsub("^%s+", "")[0].gsub("%s+$", "")[0];
}

export function createEditorSearchCache(): EditorSearchCache {
	return {
		editors: new Map(),
	};
}

/**
 * Scores how well pre-folded query code points match pre-folded term code points as an ordered
 * subsequence. Consecutive matches score higher; an unmatched query character returns `0`.
 */
function scoreFoldedCodes(
	termCodes: ReadonlyArray<number>,
	queryCodes: ReadonlyArray<number>,
): number {
	if (queryCodes.size() === 0) {
		return 0;
	}

	let score = 0;
	let termIndex = 0;
	let previousMatchedIndex = -2;
	for (const queryCode of queryCodes) {
		let found = false;
		while (termIndex < termCodes.size()) {
			const termCode = termCodes[termIndex];
			if (termCode === queryCode) {
				score += 1;
				if (previousMatchedIndex === termIndex - 1) {
					score += 2;
				}

				previousMatchedIndex = termIndex;
				termIndex += 1;
				found = true;
				break;
			}

			termIndex += 1;
		}

		if (!found) {
			return 0;
		}
	}

	return score;
}

/**
 * Compares two names for deterministic ordering: case-insensitive, then raw.
 *
 * @param left - First name.
 * @param right - Second name.
 * @returns `true` when `left` sorts before `right`.
 */
function compareNames(left: string, right: string): boolean {
	const leftLower = left.lower();
	const rightLower = right.lower();
	if (leftLower !== rightLower) {
		return leftLower < rightLower;
	}

	return left < right;
}

function compareCachedNames(
	left: CachedDefinitionSearchData,
	right: CachedDefinitionSearchData,
): boolean {
	if (left.nameLower !== right.nameLower) {
		return left.nameLower < right.nameLower;
	}

	return left.name < right.name;
}

function compareCachedLabels(left: CachedEditorSearchData, right: CachedEditorSearchData): boolean {
	if (left.labelLower !== right.labelLower) {
		return left.labelLower < right.labelLower;
	}

	return left.label < right.label;
}

function getEditorCacheKey(editor: EditorSearchInput): string {
	return editor.id ?? editor.path;
}

function getDefinitionSetRevision(editor: EditorSearchInput): number {
	if (editor.constant.getDefinitionSetRevision !== undefined) {
		return editor.constant.getDefinitionSetRevision();
	}

	return editor.constant.getDefinitions().size();
}

function buildEditorSearchData(
	editor: EditorSearchInput,
	definitionSetRevision: number,
): CachedEditorSearchData {
	const label = getEditorSourceLabel(editor.path);
	const definitions = new Array<CachedDefinitionSearchData>();
	const sortedDefinitions = new Array<[string, ConstantDefinition]>();
	for (const [name, definition] of editor.constant.getDefinitions()) {
		definitions.push({
			definition,
			foldedCodes: toFoldedCodes(name),
			name,
			nameLower: name.lower(),
		});
		sortedDefinitions.push([name, definition]);
	}

	sortedDefinitions.sort((left, right) => compareNames(left[0], right[0]));
	return {
		definitions,
		definitionSetRevision,
		foldedLabelCodes: toFoldedCodes(label),
		label,
		labelLower: label.lower(),
		sortedDefinitions,
	};
}

function getEditorSearchData(
	editor: EditorSearchInput,
	cache: EditorSearchCache,
): CachedEditorSearchData {
	const key = getEditorCacheKey(editor);
	const revision = getDefinitionSetRevision(editor);
	const existing = cache.editors.get(key);
	if (existing?.definitionSetRevision === revision) {
		return existing;
	}

	const data = buildEditorSearchData(editor, revision);
	cache.editors.set(key, data);
	return data;
}

function buildRankingSignature(
	editors: ReadonlyArray<EditorSearchInput>,
	normalizedQuery: string,
): string {
	let signature = `${normalizedQuery}|`;
	for (const editor of editors) {
		signature += `${getEditorCacheKey(editor)}:${getDefinitionSetRevision(editor)};`;
	}

	return signature;
}

/**
 * Ranks editors and their definitions for a search query. Whitespace-only queries behave like an
 * empty query (everything shows). Groups with definition matches rank above script-label-only
 * matches; ties are broken by score, then by script label, so ordering never flickers.
 *
 * When a cache is supplied, per-editor folded data and the active ranking are reused until the
 * normalized query, editor list, or definition-set revisions change.
 *
 * @template T - Concrete editor type; must satisfy {@link EditorSearchInput}.
 * @param editors - Editors to search across.
 * @param query - Raw query; trimmed before use.
 * @param cache - Optional cache for reuse between frames.
 * @returns Renderable editor groups in display order.
 */
export function rankEditorGroups<T extends EditorSearchInput>(
	editors: ReadonlyArray<T>,
	query: string,
	cache?: EditorSearchCache,
): Array<EditorSearchResult<T>> {
	const activeCache = cache ?? createEditorSearchCache();
	const normalizedQuery = normalizeSearchQuery(query);
	const signature = buildRankingSignature(editors, normalizedQuery);
	if (activeCache.lastSignature === signature && activeCache.lastGroups !== undefined) {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- cache was built from the same editor keys and definition-set revisions
		return activeCache.lastGroups as Array<EditorSearchResult<T>>;
	}

	const editorData = new Array<[T, CachedEditorSearchData]>();
	for (const editor of editors) {
		editorData.push([editor, getEditorSearchData(editor, activeCache)]);
	}

	const entries = new Array<{
		data: CachedEditorSearchData;
		result: EditorSearchResult<T>;
	}>();

	if (normalizedQuery === "") {
		for (const [editor, data] of editorData) {
			entries.push({
				data,
				result: {
					definitions: data.sortedDefinitions,
					editor,
					hasDefinitionMatches: false,
					score: 0,
					sourceLabel: data.label,
				},
			});
		}

		entries.sort((left, right) => compareCachedLabels(left.data, right.data));
	} else {
		const queryCodes = toFoldedCodes(normalizedQuery);
		for (const [editor, data] of editorData) {
			const editorScore = scoreFoldedCodes(data.foldedLabelCodes, queryCodes);
			const ranked = new Array<[number, CachedDefinitionSearchData]>();
			for (const definitionData of data.definitions) {
				const score = scoreFoldedCodes(definitionData.foldedCodes, queryCodes);
				if (score <= 0) {
					continue;
				}

				ranked.push([score, definitionData]);
			}

			ranked.sort((left, right) => {
				if (left[0] !== right[0]) {
					return left[0] > right[0];
				}

				return compareCachedNames(left[1], right[1]);
			});

			const hasDefinitionMatches = ranked.size() > 0;
			const firstRanked = ranked[0];
			const bestDefinitionScore = firstRanked !== undefined ? firstRanked[0] : 0;
			const score = math.max(editorScore, bestDefinitionScore);
			if (score <= 0) {
				continue;
			}

			let definitions: ReadonlyArray<[string, ConstantDefinition]>;
			if (hasDefinitionMatches) {
				const rankedDefinitions = new Array<[string, ConstantDefinition]>();
				for (const [, definitionData] of ranked) {
					rankedDefinitions.push([definitionData.name, definitionData.definition]);
				}

				definitions = rankedDefinitions;
			} else {
				definitions = data.sortedDefinitions;
			}

			entries.push({
				data,
				result: {
					definitions,
					editor,
					hasDefinitionMatches,
					score,
					sourceLabel: data.label,
				},
			});
		}

		entries.sort((left, right) => {
			if (left.result.hasDefinitionMatches !== right.result.hasDefinitionMatches) {
				return left.result.hasDefinitionMatches;
			}

			if (left.result.score !== right.result.score) {
				return left.result.score > right.result.score;
			}

			return compareCachedLabels(left.data, right.data);
		});
	}

	const groups = new Array<EditorSearchResult<T>>();
	for (const entry of entries) {
		groups.push(entry.result);
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- cached results preserve the concrete editor type per call site
	activeCache.lastGroups = groups;
	activeCache.lastSignature = signature;
	return groups;
}
