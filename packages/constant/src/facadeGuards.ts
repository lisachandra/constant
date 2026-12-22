import { RunService } from "@rbxts/services";

import type { ConstantScope, ConstantUpdatePayload } from "./types";

export const MAX_CONSTANT_PATH_LENGTH = 512;

function isBoundedUtf8Text(value: unknown): value is string {
	if (!typeIs(value, "string")) {
		return false;
	}

	const [length] = utf8.len(value);
	return typeIs(length, "number") && value.size() > 0 && value.size() <= MAX_CONSTANT_PATH_LENGTH;
}

/**
 * Resolves the active runtime scope, validating an explicit override when supplied.
 *
 * @param explicit - Optional explicit scope for isolated/advanced construction.
 * @returns The validated scope.
 */
export function resolveConstantScope(explicit?: string): ConstantScope {
	if (explicit !== undefined) {
		if (explicit === "client" || explicit === "server") {
			return explicit;
		}

		error(`Invalid constant scope: ${tostring(explicit)}`);
	}

	return RunService.IsClient() ? "client" : "server";
}

/**
 * Validates a persisted registry path at the runtime boundary.
 *
 * @param path - Persisted JSON path.
 * @returns The validated path.
 */
export function validateConstantPersistPath(path: string): string {
	if (!isBoundedUtf8Text(path)) {
		error(
			`Constant persistPath must be a non-empty UTF-8 string of at most ${MAX_CONSTANT_PATH_LENGTH} characters.`,
		);
	}

	return path;
}

/**
 * Validates a constant group's source key at the runtime boundary.
 *
 * @param sourcePath - Source path or stable opaque group key.
 * @returns The validated source path.
 */
export function validateConstantSourcePath(sourcePath: string): string {
	if (!isBoundedUtf8Text(sourcePath)) {
		error(
			`Constant sourcePath must be a non-empty UTF-8 string of at most ${MAX_CONSTANT_PATH_LENGTH} characters.`,
		);
	}

	return sourcePath;
}

export function isConstantClientRuntime(): boolean {
	return RunService.IsClient();
}

export function isConstantServerRuntime(): boolean {
	return RunService.IsServer();
}

export function isConstantStudioRuntime(): boolean {
	return RunService.IsStudio();
}

export type ConstantTarget = Pick<ConstantUpdatePayload, "scope" | "sourcePath" | "persistPath">;

export function matchesConstantTarget(
	scope: ConstantScope,
	sourcePath: string,
	persistPath: string,
	target: ConstantTarget,
): boolean {
	return (
		target.scope === scope &&
		target.sourcePath === sourcePath &&
		target.persistPath === persistPath
	);
}
