import { applyConstantUpdate, createConstantPluginPersistence } from "@lisachandra/plugin";
import type {
	ConstantPluginUpdateRequest,
	ConstantScope,
	PersistedConstantFile,
} from "@lisachandra/plugin";
import { describe, expect, it } from "@rbxts/jest-globals";

interface RecordedWrite {
	contents: PersistedConstantFile;
	path: string;
}

function createUpdate(
	scope: ConstantScope,
	name: string,
	serializedValue: number,
	serializedDefault: number,
	sourcePath?: string,
	persistPath?: string,
): ConstantPluginUpdateRequest {
	return {
		name,
		persistPath,
		scope,
		serializedDefault,
		serializedValue,
		sourcePath:
			sourcePath ?? (scope === "client" ? "src/client/main.ts" : "src/server/main.ts"),
	};
}

function createWriter(writes: Array<RecordedWrite>) {
	return {
		write(path: string, contents: PersistedConstantFile) {
			writes.push({ contents, path });
		},
	};
}

function createRecordingWarn(warnings: Array<string>) {
	return (message: string) => {
		warnings.push(message);
	};
}

function getValue(write: RecordedWrite, sourcePath: string, name: string): unknown {
	return write.contents[sourcePath]?.[name];
}

describe("plugin persistence safety", () => {
	it("should reject undeclared and scope-mismatched persist paths without writing", () => {
		expect.hasAssertions();

		const writes = new Array<RecordedWrite>();
		const warnings = new Array<string>();
		const persistence = createConstantPluginPersistence(createWriter(writes), {
			autoFlush: false,
			reader: {
				read() {
					return {};
				},
			},
			targets: [
				{ path: "custom/client/constants.json", scope: "client" },
				{ path: "src/server/constants.json", scope: "server" },
			],
			warn: createRecordingWarn(warnings),
		});

		persistence.receiveUpdate(
			createUpdate(
				"client",
				"WALK_SPEED",
				24,
				16,
				"src/client/main.ts",
				"../outside/constants.json",
			),
		);

		expect(warnings.size()).toBe(1);
		expect(warnings[0]).toContain("../outside/constants.json");
		expect(writes.size()).toBe(0);
		expect(persistence.getSnapshot("client")).toEqual({});

		persistence.receiveUpdate(
			createUpdate(
				"client",
				"GRAVITY",
				10,
				20,
				"src/client/main.ts",
				"src/server/constants.json",
			),
		);

		expect(warnings.size()).toBe(2);
		expect(warnings[1]).toContain("src/server/constants.json");
		expect(writes.size()).toBe(0);
		expect(persistence.getSnapshot("client")).toEqual({});

		const preview = persistence.receiveUpdate(
			createUpdate(
				"client",
				"WALK_SPEED",
				24,
				16,
				"src/client/main.ts",
				"custom/client/constants.json",
			),
		);

		expect(warnings.size()).toBe(2);
		expect(
			getValue(
				{ contents: preview, path: "custom/client/constants.json" },
				"src/client/main.ts",
				"WALK_SPEED",
			),
		).toBe(24);

		persistence.flushScope("client");

		expect(writes.size()).toBe(1);
		expect(writes[0]!.path).toBe("custom/client/constants.json");
		expect(getValue(writes[0]!, "src/client/main.ts", "WALK_SPEED")).toBe(24);

		persistence.disconnect();
	});

	it("should reject ambiguous omitted persist paths when a scope has multiple targets", () => {
		expect.hasAssertions();

		const writes = new Array<RecordedWrite>();
		const warnings = new Array<string>();
		const persistence = createConstantPluginPersistence(createWriter(writes), {
			autoFlush: false,
			reader: {
				read() {
					return {};
				},
			},
			targets: [
				{ path: "custom/client/a.json", scope: "client" },
				{ path: "custom/client/b.json", scope: "client" },
			],
			warn: createRecordingWarn(warnings),
		});

		expect(persistence.receiveUpdate(createUpdate("client", "WALK_SPEED", 24, 16))).toEqual({});
		expect(warnings.size()).toBe(1);
		expect(warnings[0]).toContain("specify persistPath");
		expect(writes.size()).toBe(0);

		persistence.receiveUpdate(
			createUpdate(
				"client",
				"WALK_SPEED",
				24,
				16,
				"src/client/main.ts",
				"custom/client/b.json",
			),
		);

		expect(warnings.size()).toBe(1);

		persistence.flushScope("client");

		expect(writes.size()).toBe(2);
		expect(writes[0]!.path).toBe("custom/client/a.json");
		expect(writes[1]!.path).toBe("custom/client/b.json");
		expect(getValue(writes[1]!, "src/client/main.ts", "WALK_SPEED")).toBe(24);

		persistence.disconnect();
	});

	it("should flush custom declared persist paths under their own key", () => {
		expect.hasAssertions();

		const disk = new Map<string, PersistedConstantFile>();
		const writes = new Array<RecordedWrite>();
		const reader = {
			read(path: string) {
				return disk.get(path) ?? {};
			},
		};
		const writer = {
			write(path: string, contents: PersistedConstantFile) {
				disk.set(path, contents);
				writes.push({ contents, path });
			},
		};
		const persistence = createConstantPluginPersistence(writer, {
			autoFlush: false,
			reader,
			targets: [
				{ path: "custom/client/constants.json", scope: "client" },
				{ path: "src/server/constants.json", scope: "server" },
			],
		});

		persistence.receiveUpdate(
			createUpdate(
				"client",
				"WALK_SPEED",
				24,
				16,
				"src/client/main.ts",
				"custom/client/constants.json",
			),
		);
		persistence.receiveUpdate(createUpdate("server", "PART_SIZE", 6, 6, "src/server/main.ts"));

		expect(
			getValue(
				{
					contents: persistence.getSnapshot("client"),
					path: "custom/client/constants.json",
				},
				"src/client/main.ts",
				"WALK_SPEED",
			),
		).toBe(24);
		expect(
			getValue(
				{ contents: persistence.getSnapshot("server"), path: "src/server/constants.json" },
				"src/server/main.ts",
				"PART_SIZE",
			),
		).toBe(6);

		persistence.flushScope("client");

		expect(writes.size()).toBe(1);
		expect(writes[0]!.path).toBe("custom/client/constants.json");
		expect(getValue(writes[0]!, "src/client/main.ts", "WALK_SPEED")).toBe(24);
		expect(disk.has("src/client/constants.json")).toBe(false);

		persistence.flushAll();

		expect(writes.size()).toBe(3);
		expect(writes[1]!.path).toBe("custom/client/constants.json");
		expect(getValue(writes[1]!, "src/client/main.ts", "WALK_SPEED")).toBe(24);
		expect(writes[2]!.path).toBe("src/server/constants.json");
		expect(getValue(writes[2]!, "src/server/main.ts", "PART_SIZE")).toBe(6);

		persistence.disconnect();
	});

	it("should prevent runtime payload fields from becoming top-level persisted keys", () => {
		expect.hasAssertions();

		const writes = new Array<RecordedWrite>();
		const warnings = new Array<string>();
		const persistence = createConstantPluginPersistence(createWriter(writes), {
			autoFlush: false,
			reader: {
				read() {
					return {};
				},
			},
			warn: createRecordingWarn(warnings),
		});
		const withExtra: unknown = {
			...createUpdate("client", "WALK_SPEED", 24, 16),
			extra: "untrusted",
		};

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately extra payload field
		persistence.receiveUpdate(withExtra as ConstantPluginUpdateRequest);

		expect(warnings.size()).toBe(1);
		expect(writes.size()).toBe(0);

		persistence.receiveUpdate(createUpdate("client", "_defaults", 24, 16));
		persistence.receiveUpdate(createUpdate("client", "WALK_SPEED", 24, 16, "_defaults"));

		expect(warnings.size()).toBe(3);
		expect(writes.size()).toBe(0);

		const accepted = createUpdate(
			"client",
			"WALK_SPEED",
			24,
			16,
			"src/client/main.ts",
			"src/client/constants.json",
		);
		persistence.receiveUpdate(accepted);

		expect(warnings.size()).toBe(3);
		expect(
			getValue(
				{ contents: persistence.getSnapshot("client"), path: "src/client/constants.json" },
				"src/client/main.ts",
				"WALK_SPEED",
			),
		).toBe(24);

		persistence.flushScope("client");

		expect(writes.size()).toBe(1);

		const written = writes[0]!.contents;

		expect(written.persistPath).toBeUndefined();
		expect(written.extra).toBeUndefined();
		expect(written["src/client/main.ts"]!.WALK_SPEED).toBe(24);
		expect(written["src/client/main.ts"]!._defaults?.WALK_SPEED).toBe(16);
		expect(written["src/client/main.ts"]!.persistPath).toBeUndefined();
		expect(written["src/client/main.ts"]!.scope).toBeUndefined();

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately extra payload field
		const rejectedDirect = applyConstantUpdate({}, withExtra as ConstantPluginUpdateRequest);

		expect(rejectedDirect["src/client/main.ts"]).toBeUndefined();

		const rejectedReserved = applyConstantUpdate(
			{},
			createUpdate("client", "_defaults", 24, 16),
		);

		expect(rejectedReserved["src/client/main.ts"]).toBeUndefined();

		const applied = applyConstantUpdate({}, accepted);

		expect(applied.persistPath).toBeUndefined();
		expect(applied.extra).toBeUndefined();
		expect(applied["src/client/main.ts"]!.persistPath).toBeUndefined();
		expect(applied["src/client/main.ts"]!.WALK_SPEED).toBe(24);
		expect(applied["src/client/main.ts"]!._defaults?.WALK_SPEED).toBe(16);

		persistence.disconnect();
	});

	it("should preserve unobserved on-disk groups when flushing", () => {
		expect.hasAssertions();

		const writes = new Array<RecordedWrite>();
		const firstDisk: PersistedConstantFile = {
			"src/client/untouched.ts": { SPEED: 32 },
		};
		const secondDisk: PersistedConstantFile = {
			"src/client/late.ts": { LATE: true },
			"src/client/untouched.ts": { SPEED: 32 },
		};
		let readCount = 0;
		const persistence = createConstantPluginPersistence(createWriter(writes), {
			autoFlush: false,
			reader: {
				read() {
					readCount++;
					return readCount === 1 ? firstDisk : secondDisk;
				},
			},
		});

		persistence.receiveUpdate(createUpdate("client", "WALK_SPEED", 24, 16));

		const preview = persistence.getSnapshot("client");

		expect(preview["src/client/untouched.ts"]!.SPEED).toBe(32);
		expect(readCount).toBe(1);

		persistence.flushScope("client");

		expect(readCount).toBe(2);
		expect(writes.size()).toBe(1);

		const written = writes[0]!.contents;

		expect(written["src/client/untouched.ts"]!.SPEED).toBe(32);
		expect(written["src/client/late.ts"]!.LATE).toBe(true);
		expect(written["src/client/main.ts"]!.WALK_SPEED).toBe(24);

		persistence.disconnect();

		const customWrites = new Array<RecordedWrite>();
		const customFirst: PersistedConstantFile = {
			"custom/untouched.ts": { SPEED: 12 },
		};
		const customSecond: PersistedConstantFile = {
			"custom/late.ts": { LATE: false },
			"custom/untouched.ts": { SPEED: 12 },
		};
		let customReads = 0;
		const custom = createConstantPluginPersistence(createWriter(customWrites), {
			autoFlush: false,
			reader: {
				read() {
					customReads++;
					return customReads === 1 ? customFirst : customSecond;
				},
			},
			targets: [{ path: "custom/client/constants.json", scope: "client" }],
		});

		custom.receiveUpdate(
			createUpdate(
				"client",
				"WALK_SPEED",
				24,
				16,
				"src/client/main.ts",
				"custom/client/constants.json",
			),
		);
		custom.getSnapshot("client");
		custom.flushScope("client");

		expect(customReads).toBe(2);
		expect(customWrites.size()).toBe(1);
		expect(customWrites[0]!.path).toBe("custom/client/constants.json");

		const customWritten = customWrites[0]!.contents;

		expect(customWritten["custom/untouched.ts"]!.SPEED).toBe(12);
		expect(customWritten["custom/late.ts"]!.LATE).toBe(false);
		expect(customWritten["src/client/main.ts"]!.WALK_SPEED).toBe(24);

		custom.disconnect();
	});

	it("should refuse to write and retain pending updates when the disk file cannot be read", () => {
		expect.hasAssertions();

		const writes = new Array<RecordedWrite>();
		const warnings = new Array<string>();
		let mode: "ok" | "throw" | "missing" = "missing";
		const persistence = createConstantPluginPersistence(createWriter(writes), {
			autoFlush: false,
			reader: {
				read() {
					if (mode === "throw") {
						error("read exploded");
					} else if (mode === "missing") {
						return undefined;
					}

					return { "src/client/existing.ts": { SPEED: 8 } };
				},
			},
			warn: createRecordingWarn(warnings),
		});

		persistence.receiveUpdate(createUpdate("client", "WALK_SPEED", 24, 16));
		persistence.flushScope("client");

		expect(writes.size()).toBe(0);
		expect(warnings.size()).toBe(1);
		expect(warnings[0]).toContain("src/client/constants.json");
		expect(warnings[0]).toContain("read");

		mode = "throw";
		persistence.flushScope("client");

		expect(writes.size()).toBe(0);
		expect(warnings.size()).toBe(2);
		expect(warnings[1]).toContain("src/client/constants.json");
		expect(warnings[1]).toContain("read exploded");

		mode = "ok";
		persistence.flushScope("client");

		expect(writes.size()).toBe(1);
		expect(warnings.size()).toBe(2);
		expect(getValue(writes[0]!, "src/client/existing.ts", "SPEED")).toBe(8);
		expect(getValue(writes[0]!, "src/client/main.ts", "WALK_SPEED")).toBe(24);

		persistence.disconnect();
	});
});
