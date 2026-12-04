/**
 * Primitive literal inputs extracted by release tooling; authored expressions still execute
 * normally.
 */
export type TuningOperand = number | string | boolean;

let installed: undefined | ReadonlyMap<string, ReadonlyArray<TuningOperand>>;

/**
 * Install an authenticated per-VM pool before loading any protected constant declarations. The
 * caller owns decoding and scope selection. Recoverable client values are not secrets.
 *
 * @throws If a pool has already been installed in this module instance.
 */
export function installTuningOperands(
	groups: ReadonlyMap<string, ReadonlyArray<TuningOperand>>,
): void {
	assert(installed === undefined, "Tuning operands are already installed");
	installed = groups;
}

/**
 * Read one generated declaration's operands during module initialization, without per-read
 * decoding. Game and package consumers must resolve the same constant-package runtime instance.
 *
 * @throws If initialization order is wrong or a generated group is absent.
 */
export function readTuningOperands(id: string): ReadonlyArray<TuningOperand> {
	assert(
		installed !== undefined,
		"Tuning operands must be installed before constant modules load",
	);
	const values = installed.get(id);
	assert(values !== undefined, `Missing generated tuning operands: ${id}`);
	return values;
}
