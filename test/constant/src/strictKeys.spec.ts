import { configureConstant, Constant } from "@lisachandra/constant";
import { describe, expect, it } from "@rbxts/jest-globals";
import { RunService } from "@rbxts/services";

const scope = RunService.IsClient() ? "client" : "server";
configureConstant(
	`${scope}.json`,
	{
		opaque: { _defaults: { SPEED: 16 }, SPEED: 24 },
	},
	undefined,
	{ requireExplicitKeys: true },
);

describe("strict constant group keys", () => {
	it("should reject a missing explicit key", () => {
		expect.hasAssertions();

		expect(() => {
			const constants = new Constant("");
			return constants;
		}).toThrow("Constant requires an explicit group key.");
	});

	it("should reject an unconfigured group rather than using defaults", () => {
		expect.hasAssertions();

		expect(() => new Constant("absent")).toThrow("Missing configured constant group: absent");
	});

	it("should preserve the opaque group's override and reject a duplicate claimant", () => {
		expect.hasAssertions();

		const constants = new Constant("opaque").add("SPEED", 16);

		expect(constants.build().SPEED).toBe(24);
		expect(() => new Constant("opaque")).toThrow("Duplicate constant group key: opaque");
	});
});
