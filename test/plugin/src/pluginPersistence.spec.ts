import {
	createBindableUpdateTransport,
	createMemoryUpdateTransport,
} from "@lisachandra/constant-protocol";
import { createConstantPluginPersistence, createIoServeWriter } from "@lisachandra/plugin";
import type {
	ConstantIoServeWriteRequest,
	ConstantPersistenceWriteResult,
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

describe("plugin persistence", () => {
	it("should debounce multiple updates into one flush after the delay and cancel on manual flush", () => {
		expect.hasAssertions();

		const writes = new Array<RecordedWrite>();
		const transport = createMemoryUpdateTransport();
		const persistence = createConstantPluginPersistence(createWriter(writes), {
			flushDelaySeconds: 0.05,
			reader: {
				read() {
					return {};
				},
			},
			transport,
		});

		transport.publish(createUpdate("client", "WALK_SPEED", 24, 16));
		transport.publish(createUpdate("client", "GRAVITY", 10, 20));

		expect(writes.size()).toBe(0);

		task.wait(0.15);

		expect(writes.size()).toBe(1);
		expect(writes[0]?.path).toBe("src/client/constants.json");
		expect(getValue(writes[0]!, "src/client/main.ts", "WALK_SPEED")).toBe(24);
		expect(getValue(writes[0]!, "src/client/main.ts", "GRAVITY")).toBe(10);

		persistence.disconnect();

		const manualWrites = new Array<RecordedWrite>();
		const manualTransport = createMemoryUpdateTransport();
		const manual = createConstantPluginPersistence(createWriter(manualWrites), {
			flushDelaySeconds: 0.05,
			reader: {
				read() {
					return {};
				},
			},
			transport: manualTransport,
		});
		manualTransport.publish(createUpdate("client", "WALK_SPEED", 30, 16));

		expect(manualWrites.size()).toBe(0);

		manual.flushScope("client");

		expect(manualWrites.size()).toBe(1);

		task.wait(0.15);

		expect(manualWrites.size()).toBe(1);

		manual.disconnect();
	});

	it("should flush immediately at zero delay and honor autoFlush false with manual scope and all flushes", () => {
		expect.hasAssertions();

		const writes = new Array<RecordedWrite>();
		const transport = createMemoryUpdateTransport();
		const immediate = createConstantPluginPersistence(createWriter(writes), {
			flushDelaySeconds: 0,
			reader: {
				read() {
					return {};
				},
			},
			transport,
		});

		transport.publish(createUpdate("client", "WALK_SPEED", 24, 16));

		expect(writes.size()).toBe(1);

		transport.publish(createUpdate("server", "PART_SIZE", 6, 6));

		expect(writes.size()).toBe(2);
		expect(writes[0]?.path).toBe("src/client/constants.json");
		expect(writes[1]?.path).toBe("src/server/constants.json");

		immediate.disconnect();

		const manualWrites = new Array<RecordedWrite>();
		const manualTransport = createMemoryUpdateTransport();
		const manual = createConstantPluginPersistence(createWriter(manualWrites), {
			autoFlush: false,
			reader: {
				read() {
					return {};
				},
			},
			transport: manualTransport,
		});
		manualTransport.publish(createUpdate("client", "WALK_SPEED", 24, 16));
		manualTransport.publish(createUpdate("server", "PART_SIZE", 6, 6));

		expect(manualWrites.size()).toBe(0);
		expect(
			getValue(
				{ contents: manual.getSnapshot("client"), path: "client" },
				"src/client/main.ts",
				"WALK_SPEED",
			),
		).toBe(24);
		expect(
			getValue(
				{ contents: manual.getSnapshot("server"), path: "server" },
				"src/server/main.ts",
				"PART_SIZE",
			),
		).toBe(6);

		manual.flushScope("client");

		expect(manualWrites.size()).toBe(1);
		expect(manualWrites[0]?.path).toBe("src/client/constants.json");

		manual.flushAll();

		expect(manualWrites.size()).toBe(3);
		expect(manualWrites[1]?.path).toBe("src/client/constants.json");
		expect(manualWrites[2]?.path).toBe("src/server/constants.json");

		manual.disconnect();
	});

	it("should cancel scheduled flushes and unsubscribe on disconnect", () => {
		expect.hasAssertions();

		const writes = new Array<RecordedWrite>();
		const transport = createMemoryUpdateTransport();
		const persistence = createConstantPluginPersistence(createWriter(writes), {
			flushDelaySeconds: 0.05,
			reader: {
				read() {
					return {};
				},
			},
			transport,
		});

		transport.publish(createUpdate("client", "WALK_SPEED", 24, 16));
		persistence.disconnect();
		task.wait(0.15);

		expect(writes.size()).toBe(0);

		transport.publish(createUpdate("client", "WALK_SPEED", 30, 16));
		task.wait(0.1);

		expect(writes.size()).toBe(0);

		const reconnected = createConstantPluginPersistence(createWriter(writes), {
			flushDelaySeconds: 0,
			reader: {
				read() {
					return {};
				},
			},
			transport,
		});
		transport.publish(createUpdate("client", "WALK_SPEED", 40, 16));

		expect(writes.size()).toBe(1);
		expect(getValue(writes[0]!, "src/client/main.ts", "WALK_SPEED")).toBe(40);

		reconnected.disconnect();
	});

	it("should retain pending updates and recover after a writer throws", () => {
		expect.hasAssertions();

		const writes = new Array<RecordedWrite>();
		const warnings = new Array<string>();
		let fail = true;
		const transport = createMemoryUpdateTransport();
		const persistence = createConstantPluginPersistence(
			{
				write(path, contents) {
					if (fail) {
						error("disk full");
					}

					writes.push({ contents, path });
				},
			},
			{
				flushDelaySeconds: 0,
				reader: {
					read() {
						return {};
					},
				},
				transport,
				warn: createRecordingWarn(warnings),
			},
		);

		transport.publish(createUpdate("client", "WALK_SPEED", 24, 16));

		expect(writes.size()).toBe(0);
		expect(warnings.size()).toBe(1);
		expect(warnings[0]).toContain("src/client/constants.json");
		expect(warnings[0]).toContain("disk full");

		fail = false;
		transport.publish(createUpdate("client", "GRAVITY", 10, 20));

		expect(writes.size()).toBe(1);
		expect(warnings.size()).toBe(1);
		expect(getValue(writes[0]!, "src/client/main.ts", "WALK_SPEED")).toBe(24);
		expect(getValue(writes[0]!, "src/client/main.ts", "GRAVITY")).toBe(10);

		persistence.disconnect();
	});

	it("should report unsuccessful io-serve write results without clearing pending updates and recover", () => {
		expect.hasAssertions();

		const warnings = new Array<string>();
		const requests = new Array<ConstantIoServeWriteRequest>();
		let failure: "throw" | "result" | undefined = "result";
		const writer = createIoServeWriter((request): void | ConstantPersistenceWriteResult => {
			requests.push(request);
			if (failure === "throw") {
				error("io-serve down");
			} else if (failure === "result") {
				return { message: "io-serve rejected", ok: false };
			}

			return { ok: true };
		});
		const transport = createMemoryUpdateTransport();
		const persistence = createConstantPluginPersistence(writer, {
			flushDelaySeconds: 0,
			reader: {
				read() {
					return {};
				},
			},
			transport,
			warn: createRecordingWarn(warnings),
		});

		transport.publish(createUpdate("client", "WALK_SPEED", 24, 16));

		expect(requests.size()).toBe(1);
		expect(warnings.size()).toBe(1);
		expect(warnings[0]).toContain("src/client/constants.json");
		expect(warnings[0]).toContain("io-serve rejected");

		failure = "throw";
		persistence.flushScope("client");

		expect(requests.size()).toBe(2);
		expect(warnings.size()).toBe(2);
		expect(warnings[1]).toContain("src/client/constants.json");
		expect(warnings[1]).toContain("io-serve down");

		failure = undefined;
		persistence.flushScope("client");

		expect(requests.size()).toBe(3);
		expect(warnings.size()).toBe(2);
		expect(requests[2]!.path).toBe("src/client/constants.json");
		expect(requests[2]!.body).toContain("WALK_SPEED");
		expect(requests[2]!.body).toContain("24");

		persistence.disconnect();
	});

	it("should preserve snapshot hydration and flushing behavior through the persistence interface", () => {
		expect.hasAssertions();

		// Per-scope snapshots accumulate without auto flush.
		const writes = new Array<RecordedWrite>();
		const persistence = createConstantPluginPersistence(createWriter(writes), {
			autoFlush: false,
			reader: {
				read() {
					return {};
				},
			},
		});
		persistence.receiveUpdate(createUpdate("client", "WALK_SPEED", 24, 16));
		persistence.receiveUpdate(createUpdate("server", "PART_SIZE", 6, 6, "src/server/main.ts"));

		expect(
			getValue(
				{ contents: persistence.getSnapshot("client"), path: "client" },
				"src/client/main.ts",
				"WALK_SPEED",
			),
		).toBe(24);
		expect(
			getValue(
				{ contents: persistence.getSnapshot("server"), path: "server" },
				"src/server/main.ts",
				"PART_SIZE",
			),
		).toBe(6);
		expect(writes.size()).toBe(0);

		persistence.flushScope("client");

		expect(writes.size()).toBe(1);
		expect(writes[0]!.path).toBe("src/client/constants.json");
		expect(getValue(writes[0]!, "src/client/main.ts", "WALK_SPEED")).toBe(24);

		persistence.disconnect();

		// Custom persist paths are tracked and flushed by flushAll.
		const customWrites = new Array<RecordedWrite>();
		const custom = createConstantPluginPersistence(createWriter(customWrites), {
			autoFlush: false,
			reader: {
				read() {
					return {};
				},
			},
			targets: [
				{ path: "src/client/constants.json", scope: "client" },
				{ path: "src/server/constants.json", scope: "server" },
				{ path: "custom/client/constants.json", scope: "client" },
			],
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
		custom.flushAll();

		expect(customWrites.size()).toBe(3);
		expect(customWrites[0]!.path).toBe("src/client/constants.json");
		expect(customWrites[1]!.path).toBe("src/server/constants.json");
		expect(customWrites[2]!.path).toBe("custom/client/constants.json");

		custom.disconnect();

		// Initial snapshots are preserved and merged.
		const initial = createConstantPluginPersistence(
			{ write() {} },
			{
				autoFlush: false,
				initialSnapshots: {
					server: {
						"src/server/init.ts": {
							_defaults: { EXISTING: 10 },
							EXISTING: 10,
						},
					},
				},
				reader: {
					read() {
						return {};
					},
				},
			},
		);
		initial.receiveUpdate(createUpdate("server", "WALK_SPEED", 20, 16, "src/server/init.ts"));
		const snapshot = initial.getSnapshot("server");

		expect(snapshot["src/server/init.ts"]!.EXISTING).toBe(10);
		expect(snapshot["src/server/init.ts"]!.WALK_SPEED).toBe(20);
		expect(snapshot["src/server/init.ts"]!._defaults?.EXISTING).toBe(10);
		expect(snapshot["src/server/init.ts"]!._defaults?.WALK_SPEED).toBe(16);

		initial.disconnect();

		// Existing files hydrate before pending updates are applied.
		const hydratedWrites = new Array<RecordedWrite>();
		const reads = new Array<string>();
		const hydrated = createConstantPluginPersistence(createWriter(hydratedWrites), {
			autoFlush: false,
			reader: {
				read(path) {
					reads.push(path);
					return { "src/client/untouched.ts": { SPEED: 32 } };
				},
			},
		});
		hydrated.receiveUpdate(createUpdate("client", "WALK_SPEED", 24, 16));
		hydrated.flushScope("client");

		expect(reads[0]).toBe("src/client/constants.json");
		expect(hydratedWrites.size()).toBe(1);
		expect(getValue(hydratedWrites[0]!, "src/client/untouched.ts", "SPEED")).toBe(32);
		expect(getValue(hydratedWrites[0]!, "src/client/main.ts", "WALK_SPEED")).toBe(24);

		hydrated.disconnect();

		// A failed read suppresses writes and later succeeds with the retained pending updates.
		const recoveryWrites = new Array<RecordedWrite>();
		let readable = false;
		const recovery = createConstantPluginPersistence(createWriter(recoveryWrites), {
			autoFlush: false,
			reader: {
				read() {
					return readable ? { "src/client/existing.ts": { SPEED: 8 } } : undefined;
				},
			},
		});
		recovery.receiveUpdate(createUpdate("client", "WALK_SPEED", 24, 16));
		recovery.flushScope("client");

		expect(recoveryWrites.size()).toBe(0);

		readable = true;
		recovery.flushScope("client");

		expect(recoveryWrites.size()).toBe(1);
		expect(getValue(recoveryWrites[0]!, "src/client/existing.ts", "SPEED")).toBe(8);
		expect(getValue(recoveryWrites[0]!, "src/client/main.ts", "WALK_SPEED")).toBe(24);

		recovery.disconnect();
	});

	it("should diagnose malformed direct updates and keep later updates working", () => {
		expect.hasAssertions();

		const writes = new Array<RecordedWrite>();
		const warnings = new Array<string>();
		const transport = createMemoryUpdateTransport();
		const persistence = createConstantPluginPersistence(createWriter(writes), {
			flushDelaySeconds: 0,
			reader: {
				read() {
					return {};
				},
			},
			transport,
			warn: createRecordingWarn(warnings),
		});

		const malformed: unknown = { name: "WALK_SPEED", scope: "client" };
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately malformed update
		persistence.receiveUpdate(malformed as ConstantPluginUpdateRequest);

		expect(warnings.size()).toBe(1);
		expect(writes.size()).toBe(0);

		transport.publish(createUpdate("client", "WALK_SPEED", 24, 16));

		expect(writes.size()).toBe(1);

		persistence.disconnect();
	});

	it("should provide a headless bindable transport option", () => {
		expect.hasAssertions();

		const writes = new Array<RecordedWrite>();
		const event = new Instance("BindableEvent");
		const persistence = createConstantPluginPersistence(createWriter(writes), {
			flushDelaySeconds: 0,
			reader: {
				read() {
					return {};
				},
			},
			transport: createBindableUpdateTransport(event),
		});

		event.Fire(createUpdate("client", "WALK_SPEED", 24, 16));
		task.wait();

		expect(writes.size()).toBe(1);
		expect(getValue(writes[0]!, "src/client/main.ts", "WALK_SPEED")).toBe(24);

		persistence.disconnect();
	});
});
