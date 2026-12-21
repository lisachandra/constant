import { isConstantUpdatePayload } from "@lisachandra/constant-protocol";

import { createConstantUpdatePayload } from "./bridge";
import type { Constant } from "./facade";
import { getConstantStore, wrapConstantStore } from "./facadeAccess";
import { createEditorId, createStoreFromRegistration } from "./registration";
import type { ConstantReplicatedEditorOptions } from "./replication";
import { isBoundedConstantUpdate, isBoundedRegistration } from "./replicationValidation";
import {
	deserializeConstant,
	inferKind,
	serializeConstant,
	serializedEquals,
	tryReadSerializedValue,
} from "./serialize";
import type { ReplicatedEditorRegistrationPayload } from "./transport";
import type {
	ConstantDefinition,
	ConstantUpdatePayload,
	SerializedConstant,
} from "./types";

export interface ReplicationPolicy {
	readonly canEdit?: (
		player: Player,
		request: ConstantUpdatePayload,
		constant: Constant,
	) => boolean;
	readonly canRegister?: (
		player: Player,
		registration: ReplicatedEditorRegistrationPayload,
	) => boolean;
	readonly editor?: ConstantReplicatedEditorOptions;
}

export type ReplicationMessage =
	| { readonly kind: "update"; readonly payload: ConstantUpdatePayload }
	| { readonly kind: "registration"; readonly payload: ReplicatedEditorRegistrationPayload };

export type ReplicationAdmission =
	| { readonly allowed: false; readonly identityMatches: boolean }
	| {
			readonly allowed: true;
			readonly kind: "registration";
			readonly mirror: Constant;
			readonly registration: ReplicatedEditorRegistrationPayload;
			readonly storageKey: string;
	  }
	| {
			readonly allowed: true;
			readonly approved: ConstantUpdatePayload;
			readonly commit: () => void;
			readonly constant: Constant;
			readonly kind: "update";
			readonly request: ConstantUpdatePayload;
	  };

export function getReplicationStoreKey(sourcePath: string, persistPath?: string): string {
	return `${(persistPath ?? "").size()}:${persistPath ?? ""}${sourcePath}`;
}

export function parseReplicationMessage(value: unknown): undefined | ReplicationMessage {
	if (isBoundedRegistration(value)) {
		for (const definition of value.definitions) {
			if (!hasConsistentRegistrationDefinition(definition)) {
				return undefined;
			}
		}

		return { kind: "registration", payload: value };
	}

	if (isConstantUpdatePayload(value) && isBoundedConstantUpdate(value)) {
		return { kind: "update", payload: value };
	}

	return undefined;
}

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

function hasConsistentRegistrationDefinition(
	definition: ReplicatedEditorRegistrationPayload["definitions"][number],
): boolean {
	const current = deserializeConstant(definition.serializedCurrent, undefined);
	const fallback = deserializeConstant(definition.serializedDefault, undefined);
	return (
		inferKind(current) === inferKind(fallback) &&
		(current !== undefined || definition.serializedCurrent === undefined) &&
		(fallback !== undefined || definition.serializedDefault === undefined)
	);
}

export interface ReplicationAdmissionInput {
	readonly allowRegistration: boolean;
	readonly canClaimMirror?: (player: Player, storageKey: string) => boolean;
	readonly message: ReplicationMessage;
	readonly player?: Player;
	readonly policy: ReplicationPolicy;
	readonly resolveTarget: (request: ConstantUpdatePayload) => Constant | undefined;
}

/**
 * Single admission decision path behind replication: resolves identity, authorizes once with the
 * resolved facade, validates the definition/value, and returns the commit or mirror needed by the
 * adapter. Parsing/bounds and registration definition-kind validation happen in
 * `parseReplicationMessage` before this is called.
 */
export function admitReplicationMessage(input: ReplicationAdmissionInput): ReplicationAdmission {
	const message = input.message;
	if (message.kind === "update") {
		const request = message.payload;
		const target = input.resolveTarget(request);
		if (target === undefined || !target.matchesTarget(request)) {
			return { allowed: false, identityMatches: false };
		}

		if (
			input.player !== undefined &&
			input.policy.canEdit !== undefined &&
			!input.policy.canEdit(input.player, request, target)
		) {
			return { allowed: false, identityMatches: true };
		}

		const store = getConstantStore(target);
		const definition = store.getDefinitions().get(request.name);
		if (
			definition === undefined ||
			!canApplySerializedValue(definition, request.serializedValue)
		) {
			return { allowed: false, identityMatches: true };
		}

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated against definition.defaultValue above
		const nextValue = deserializeConstant(request.serializedValue, definition.defaultValue);
		const approved = createConstantUpdatePayload(
			target.getScope(),
			request.name,
			nextValue,
			definition.defaultValue,
			target.getSourcePath(),
			target.getPersistPath(),
		);

		return {
			allowed: true,
			approved,
			commit: () => {
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- definition came from this store, so the name is a key of its generic
				store.updateValue(request.name as never, nextValue as never);
			},
			constant: target,
			kind: "update",
			request,
		};
	}

	if (!input.allowRegistration || input.player === undefined) {
		return { allowed: false, identityMatches: false };
	}

	const registration = message.payload;
	if (
		registration.id !==
		createEditorId(registration.scope, registration.persistPath, registration.sourcePath)
	) {
		return { allowed: false, identityMatches: true };
	}

	if (!(input.policy.canRegister?.(input.player, registration) ?? false)) {
		return { allowed: false, identityMatches: true };
	}

	const storageKey = getReplicationStoreKey(registration.sourcePath, registration.persistPath);
	if (input.canClaimMirror !== undefined && !input.canClaimMirror(input.player, storageKey)) {
		return { allowed: false, identityMatches: true };
	}

	const mirror = wrapConstantStore(createStoreFromRegistration(registration));
	return {
		allowed: true,
		kind: "registration",
		mirror,
		registration,
		storageKey,
	};
}
