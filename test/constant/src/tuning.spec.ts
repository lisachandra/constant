import { installTuningOperands, readTuningOperands } from "@lisachandra/constant";
import type { TuningOperand } from "@lisachandra/constant";
import { describe, expect, it } from "@rbxts/jest-globals";

describe("release tuning operands", () => {
	it("should enforce boot order, preserve typed operands, and reject a second installation", () => {
		expect.hasAssertions();

		expect(() => readTuningOperands("fixture")).toThrow("Tuning operands must be installed");

		const values: ReadonlyArray<TuningOperand> = [892.755, false, "fixture", -0];
		installTuningOperands(new Map([["fixture", values]]));

		expect(readTuningOperands("fixture")).toBe(values);
		// oxlint-disable-next-line flawless/no-floating-point-equality -- exact authored literal round-trip
		expect(readTuningOperands("fixture")[0]).toBe(892.755);
		expect(readTuningOperands("fixture")[1]).toBe(false);
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- tuple index is a TuningOperand union
		expect(1 / (readTuningOperands("fixture")[3] as number)).toBe(-math.huge);
		expect(() => readTuningOperands("absent")).toThrow("Missing generated tuning operands");
		expect(() => {
			installTuningOperands(new Map());
		}).toThrow("Tuning operands are already installed");
	});
});
