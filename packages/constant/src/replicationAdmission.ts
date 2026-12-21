import {
	deserializeConstant,
	inferKind,
	serializeConstant,
	serializedEquals,
	tryReadSerializedValue,
} from "./serialize";
import type { ConstantStore } from "./store";
import type {
	ConstantDefinition,
	ConstantReplicationUpdate,
	SerializedConstant,
	SupportedPrimitive,
} from "./types";

export type ReplicationUpdateAdmission =
	| {
			readonly allowed: false;
			readonly identityMatches: boolean;
	  }
	| {
			readonly allowed: true;
			readonly commit: () => void;
			readonly definition: ConstantDefinition;
			readonly identityMatches: true;
	  };

function canApplySerializedValue(
	definition: ConstantDefinition,
	serializedValue: unknown,
): serializedValue is SerializedConstant {
	if (serializedValue === undefined) {
		return definition.kind === "undefined";
	}

	const normalized = tryReadSerializedValue(serializedValue);
	if (normalized === undefined) {
		return false;
	}

	const nextValue = deserializeConstant(normalized, definition.defaultValue);
	return (
		inferKind(nextValue) === definition.kind &&
		serializedEquals(serializeConstant(nextValue), normalized)
	);
}

/**
 * Decides whether an update belongs to a store and may be applied. Identity is matched before
 * authorization; authorization runs once with the resolved store; definition and serialized value
 * validation follow. Wire bounds and request budgets are validated by the caller.
 */
export function admitReplicationUpdate<T extends object>(
	constant: ConstantStore<T>,
	payload: ConstantReplicationUpdate,
	authorize?: (constant: ConstantStore<T>) => boolean,
): ReplicationUpdateAdmission {
	if (payload.scope !== constant.getScope()) {
		return { allowed: false, identityMatches: false };
	}

	if (payload.sourcePath !== constant.getSourcePath()) {
		return { allowed: false, identityMatches: false };
	}

	if (payload.persistPath !== constant.getPersistPath()) {
		return { allowed: false, identityMatches: false };
	}

	if (authorize && !authorize(constant)) {
		return { allowed: false, identityMatches: true };
	}

	const definition = constant.getDefinitions().get(payload.name);
	if (!definition || !canApplySerializedValue(definition, payload.serializedValue)) {
		return { allowed: false, identityMatches: true };
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated against definition.defaultValue above
	const value = deserializeConstant(
		payload.serializedValue,
		definition.defaultValue,
	) as SupportedPrimitive & T[keyof T & string];
	return {
		allowed: true,
		commit: () => {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- definition came from this store, so the name is a key of T
			const name = payload.name as keyof T & string;
			constant.updateValue(name, value);
		},
		definition,
		identityMatches: true,
	};
}
