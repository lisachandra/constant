import type { ReplicatedEditorRegistrationPayload } from "./transport";
import type { ConstantUpdatePayload, SerializedConstant } from "./types";

const MAX_TEXT_LENGTH = 512;
export const MAX_REGISTRATION_DEFINITIONS = 128;

function hasOnlyKeys(value: object, allowed: ReadonlyArray<string>): boolean {
	for (const [key] of pairs(value)) {
		if (!typeIs(key, "string") || !allowed.includes(key)) {
			return false;
		}
	}

	return true;
}

function isValidText(value: string): boolean {
	const [length] = utf8.len(value);
	return typeIs(length, "number");
}

function isBoundedText(value: unknown): value is string {
	return (
		typeIs(value, "string") &&
		value.size() > 0 &&
		value.size() <= MAX_TEXT_LENGTH &&
		isValidText(value)
	);
}

function isDenseArray(value: object, length: number): boolean {
	let count = 0;
	for (const [key] of pairs(value)) {
		if (!typeIs(key, "number") || key < 1 || key > length || key % 1 !== 0) {
			return false;
		}

		count++;
		if (count > length) {
			return false;
		}
	}

	return count === length;
}

/** Validate the complete tagged value before constructors or JSON serialization can see it. */
export function isBoundedSerializedConstant(value: unknown): value is SerializedConstant {
	if (value === undefined || typeIs(value, "boolean")) {
		return true;
	}

	if (typeIs(value, "number")) {
		return math.abs(value) < math.huge;
	}

	if (typeIs(value, "string")) {
		return value.size() <= 4096 && isValidText(value);
	}

	if (!typeIs(value, "table")) {
		return false;
	}

	const tagged = value as { enum?: unknown; item?: unknown; type?: unknown; value?: unknown };
	if (tagged.type === "EnumItem") {
		return (
			hasOnlyKeys(value, ["type", "enum", "item"]) &&
			isBoundedText(tagged.enum) &&
			isBoundedText(tagged.item)
		);
	}

	const length =
		tagged.type === "CFrame"
			? 12
			: tagged.type === "Color3" || tagged.type === "Vector3"
				? 3
				: 0;
	if (
		length === 0 ||
		!hasOnlyKeys(value, ["type", "value"]) ||
		!typeIs(tagged.value, "table") ||
		!isDenseArray(tagged.value, length)
	) {
		return false;
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- isDenseArray above proved a dense numeric-indexed table
	for (const entry of tagged.value as Array<number>) {
		if (typeIs(entry, "number") && math.abs(entry) < math.huge) {
			continue;
		}

		return false;
	}

	return true;
}

/** Bound identity strings and values on incoming update requests. */
export function isBoundedConstantUpdate(payload: ConstantUpdatePayload): boolean {
	return (
		hasOnlyKeys(payload, [
			"name",
			"scope",
			"persistPath",
			"sourcePath",
			"serializedValue",
			"serializedDefault",
		]) &&
		isBoundedText(payload.name) &&
		isBoundedText(payload.sourcePath) &&
		(payload.persistPath === undefined || isBoundedText(payload.persistPath)) &&
		isBoundedSerializedConstant(payload.serializedValue) &&
		isBoundedSerializedConstant(payload.serializedDefault)
	);
}

/** A registration is a bounded client schema, not merely an object with action="register". */
export function isBoundedRegistration(
	value: unknown,
): value is ReplicatedEditorRegistrationPayload {
	if (!typeIs(value, "table")) {
		return false;
	}

	const payload = value as Partial<ReplicatedEditorRegistrationPayload>;
	if (
		!hasOnlyKeys(value, [
			"action",
			"scope",
			"id",
			"sourcePath",
			"persistPath",
			"title",
			"keyCodeName",
			"persistMode",
			"definitions",
		]) ||
		payload.action !== "register" ||
		payload.scope !== "client" ||
		!isBoundedText(payload.id) ||
		!isBoundedText(payload.sourcePath) ||
		!isBoundedText(payload.persistPath) ||
		(payload.title !== undefined && !isBoundedText(payload.title)) ||
		(payload.keyCodeName !== undefined && !isBoundedText(payload.keyCodeName)) ||
		(payload.persistMode !== undefined && !["auto", "manual"].includes(payload.persistMode)) ||
		!typeIs(payload.definitions, "table")
	) {
		return false;
	}

	const length = payload.definitions.size();
	if (
		length === 0 ||
		length > MAX_REGISTRATION_DEFINITIONS ||
		!isDenseArray(payload.definitions, length)
	) {
		return false;
	}

	const names = new Set<string>();
	for (const definition of payload.definitions) {
		if (
			!typeIs(definition, "table") ||
			!hasOnlyKeys(definition, ["name", "serializedCurrent", "serializedDefault"]) ||
			!isBoundedText(definition.name) ||
			names.has(definition.name) ||
			!isBoundedSerializedConstant(definition.serializedCurrent) ||
			!isBoundedSerializedConstant(definition.serializedDefault)
		) {
			return false;
		}

		names.add(definition.name);
	}

	return true;
}
