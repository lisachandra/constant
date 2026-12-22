import { formatValue } from "./serialize";
import type { ConstantDefinition, PrimitiveKind, SupportedPrimitive } from "./types";

export interface NumberWidgetOptions {
	numberMax: number;
	numberMin: number;
	numberStep: number;
}

export interface NumberWidgetInput {
	generation: number;
	key: string;
	label: string;
	max: number;
	min: number;
	step: number;
	value: number;
}

export interface BooleanWidgetInput {
	generation: number;
	key: string;
	label: string;
	value: boolean;
}

export interface TextWidgetInput {
	generation: number;
	key: string;
	label: string;
	value: string;
}

export interface Vector3WidgetInput {
	generation: number;
	key: string;
	label: string;
	max?: Vector3;
	min?: Vector3;
	step: Vector3;
	value: Vector3;
}

export interface ValueWidgetRenderer {
	checkbox(input: BooleanWidgetInput): boolean | undefined;
	dragNumber(input: NumberWidgetInput): number | undefined;
	dragVector3(input: Vector3WidgetInput): Vector3 | undefined;
	inputText(input: TextWidgetInput): string | undefined;
	text(text: string): void;
}

interface ValueWidgetValues {
	booleanValue?: boolean;
	cframePosition?: Vector3;
	cframeRotation?: Vector3;
	color?: Color3;
	colorVector?: Vector3;
	fallbackText?: string;
	kind: PrimitiveKind;
	numberValue?: number;
	stringValue?: string;
	vectorValue?: Vector3;
}

interface ValueWidgetCacheEntry {
	formattedValue: string;
	generation: number;
	revision: number;
	values: ValueWidgetValues;
}

export interface ValueWidgetCache {
	entries: Map<string, ValueWidgetCacheEntry>;
	nextGeneration: number;
}

const DEFAULT_NUMBER_MAX = 1_000_000;
const DEFAULT_NUMBER_MIN = -1_000_000;
const DEFAULT_NUMBER_STEP = 0.1;

export function getNumberWidgetOptions(options: {
	numberMax?: number;
	numberMin?: number;
	numberStep?: number;
}): NumberWidgetOptions {
	return {
		numberMax: options.numberMax ?? DEFAULT_NUMBER_MAX,
		numberMin: options.numberMin ?? DEFAULT_NUMBER_MIN,
		numberStep: options.numberStep ?? DEFAULT_NUMBER_STEP,
	};
}

export function createValueWidgetCache(): ValueWidgetCache {
	return {
		entries: new Map(),
		nextGeneration: 0,
	};
}

function readDefinitionValue(definition: ConstantDefinition, kind: "number"): number;
function readDefinitionValue(definition: ConstantDefinition, kind: "boolean"): boolean;
function readDefinitionValue(definition: ConstantDefinition, kind: "string"): string;
function readDefinitionValue(definition: ConstantDefinition, kind: "Color3"): Color3;
function readDefinitionValue(definition: ConstantDefinition, kind: "Vector3"): Vector3;
function readDefinitionValue(definition: ConstantDefinition, kind: "CFrame"): CFrame;
function readDefinitionValue(
	definition: ConstantDefinition,
	_kind: PrimitiveKind,
): SupportedPrimitive {
	return definition.currentValue;
}

function normalizeValueWidget(
	definition: ConstantDefinition,
	formattedValue: string,
): ValueWidgetValues {
	if (definition.kind === "number") {
		return {
			kind: "number",
			numberValue: readDefinitionValue(definition, "number"),
		};
	}

	if (definition.kind === "boolean") {
		return {
			booleanValue: readDefinitionValue(definition, "boolean"),
			kind: "boolean",
		};
	}

	if (definition.kind === "string") {
		return {
			kind: "string",
			stringValue: readDefinitionValue(definition, "string"),
		};
	}

	if (definition.kind === "Color3") {
		const color = readDefinitionValue(definition, "Color3");
		return {
			color,
			colorVector: new Vector3(color.R * 255, color.G * 255, color.B * 255),
			kind: "Color3",
		};
	}

	if (definition.kind === "Vector3") {
		return {
			kind: "Vector3",
			vectorValue: readDefinitionValue(definition, "Vector3"),
		};
	}

	if (definition.kind === "CFrame") {
		const cf = readDefinitionValue(definition, "CFrame");
		const [x, y, z] = [cf.Position.X, cf.Position.Y, cf.Position.Z];
		const rx = math.atan2(cf.LookVector.Y, cf.LookVector.Z);
		const ry = math.atan2(
			-cf.LookVector.X,
			math.sqrt(cf.LookVector.Y * cf.LookVector.Y + cf.LookVector.Z * cf.LookVector.Z),
		);
		const rz = math.atan2(cf.RightVector.Y, cf.UpVector.Y);
		return {
			cframePosition: new Vector3(x, y, z),
			cframeRotation: new Vector3(math.deg(rx), math.deg(ry), math.deg(rz)),
			kind: "CFrame",
		};
	}

	return {
		fallbackText: `${definition.name}: ${formattedValue}`,
		kind: definition.kind,
	};
}

export function syncValueWidget(
	key: string,
	definition: ConstantDefinition,
	revision: number,
	cache: ValueWidgetCache,
): boolean {
	const existing = cache.entries.get(key);
	if (existing?.revision === revision) {
		return false;
	}

	const formattedValue = formatValue(definition.currentValue);
	cache.nextGeneration += 1;
	cache.entries.set(key, {
		formattedValue,
		generation: cache.nextGeneration,
		revision,
		values: normalizeValueWidget(definition, formattedValue),
	});
	return true;
}

export function getValueWidgetFormattedValue(
	key: string,
	definition: ConstantDefinition,
	revision: number,
	cache: ValueWidgetCache,
): string {
	syncValueWidget(key, definition, revision, cache);
	const entry = cache.entries.get(key);
	if (entry !== undefined) {
		return entry.formattedValue;
	}

	return formatValue(definition.currentValue);
}

export function renderValueWidget(
	key: string,
	definition: ConstantDefinition,
	revision: number,
	cache: ValueWidgetCache,
	numberOptions: NumberWidgetOptions,
	renderer: ValueWidgetRenderer,
	onValueChange: (value: SupportedPrimitive) => void,
): void {
	syncValueWidget(key, definition, revision, cache);
	const entry = cache.entries.get(key);
	if (entry === undefined) {
		return;
	}

	const { formattedValue, generation, values } = entry;
	const stepVector = new Vector3(
		numberOptions.numberStep,
		numberOptions.numberStep,
		numberOptions.numberStep,
	);

	if (values.kind === "number") {
		const nextValue = renderer.dragNumber({
			generation,
			key,
			label: definition.name,
			max: numberOptions.numberMax,
			min: numberOptions.numberMin,
			step: numberOptions.numberStep,
			value: values.numberValue ?? 0,
		});
		if (nextValue !== undefined) {
			onValueChange(nextValue);
		}

		return;
	}

	if (values.kind === "boolean") {
		const nextValue = renderer.checkbox({
			generation,
			key,
			label: definition.name,
			value: values.booleanValue ?? false,
		});
		if (nextValue !== undefined) {
			onValueChange(nextValue);
		}

		return;
	}

	if (values.kind === "string") {
		const nextValue = renderer.inputText({
			generation,
			key,
			label: definition.name,
			value: values.stringValue ?? "",
		});
		if (nextValue !== undefined) {
			onValueChange(nextValue);
		}

		return;
	}

	if (values.kind === "Color3") {
		const nextValue = renderer.dragVector3({
			generation,
			key,
			label: definition.name,
			max: new Vector3(255, 255, 255),
			min: new Vector3(0, 0, 0),
			step: stepVector,
			value: values.colorVector ?? new Vector3(),
		});
		if (nextValue !== undefined) {
			onValueChange(
				Color3.fromRGB(
					math.round(nextValue.X),
					math.round(nextValue.Y),
					math.round(nextValue.Z),
				),
			);
		}

		return;
	}

	if (values.kind === "Vector3") {
		const nextValue = renderer.dragVector3({
			generation,
			key,
			label: definition.name,
			step: stepVector,
			value: values.vectorValue ?? new Vector3(),
		});
		if (nextValue !== undefined) {
			onValueChange(nextValue);
		}

		return;
	}

	if (values.kind === "CFrame") {
		const position = renderer.dragVector3({
			generation,
			key: `${key}:position`,
			label: `${definition.name} Position`,
			step: stepVector,
			value: values.cframePosition ?? new Vector3(),
		});
		const rotation = renderer.dragVector3({
			generation,
			key: `${key}:rotation`,
			label: `${definition.name} Rotation`,
			step: stepVector,
			value: values.cframeRotation ?? new Vector3(),
		});
		if (position !== undefined || rotation !== undefined) {
			const nextPosition = position ?? values.cframePosition ?? new Vector3();
			const nextRotation = rotation ?? values.cframeRotation ?? new Vector3();
			const nextCframe = new CFrame(nextPosition).mul(
				CFrame.Angles(
					math.rad(nextRotation.X),
					math.rad(nextRotation.Y),
					math.rad(nextRotation.Z),
				),
			);
			onValueChange(nextCframe);
		}

		return;
	}

	renderer.text(values.fallbackText ?? `${definition.name}: ${formattedValue}`);
}
