import { defineConfig } from "@isentinel/jest-roblox";

const isCi = process.env["CI"] !== undefined && process.env["CI"] !== "";

/*
 * Specs the emulator lane cannot run yet — r-engine parity gaps, each with a
 * captured failure signature in docs/agents/offline-runtime-spike.md.
 *
 * NOTE FOR AGENTS:
 * Implementing spec that fails on Roblox engine gap (r-engine parity)? Add the
 * spec path here with a one-line comment naming what r-engine does not do.
 */
const emulatorParityPaths: Array<string> = [
	/*
	 * r-engine does not emulate HttpService.RequestAsync, so the end-to-end
	 * persistence spec cannot install its request mock.
	 */
	"src/e2e.spec.ts",
];

export default defineConfig({
	/*
	 * Default lane: the emulator backend stages the compiled out/ tree and runs
	 * it inside r-engine — offline, no Studio roundtrip. Parity gaps are listed
	 * per package in docs/agents/offline-runtime-spike.md.
	 */
	backend: "emulator",
	emulator: {
		ignorePatterns: [...emulatorParityPaths],
		/*
		 * @isentinel/jest-roblox names this option reePath; it is the emulator
		 * executable to spawn, pinned as r-engine in mise.toml.
		 */
		reePath: "r-engine",
		reflectionPath: "../../scripts/emulator/reflection.json",
		seconds: 30,
	},
	gameOutput: "game-output.log",
	jestPath: "ReplicatedStorage/TS/rbxts_include/node_modules/@rbxts/jest/src",
	outputFile: "jest-output.log",
	placeFile: "test.rbxl",
	test: {
		clearMocks: true,
		collectCoverage: true,
		coveragePathIgnorePatterns: ["**/*.spec.ts", "**/*.spec.tsx"],
		mockDataModel: false,
		runInBand: true,
		testTimeout: isCi ? 600_000 : 300_000,
	},
	timeout: isCi ? 600_000 : 300_000,
});
