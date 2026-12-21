import {
	createBindableUpdateTransport,
	createConstantUpdatePayload,
} from "@lisachandra/constant-protocol";
import type { PersistedConstantFile } from "@lisachandra/constant-protocol";
import {
	applyConstantUpdate,
	buildIoServeWriteUrl,
	CONSTANT_TRANSPORT_EVENT_NAME,
	createIoServeReader,
	createIoServeWriter,
	createPluginBridge,
	encodePersistedConstantFile,
	getConstantsFilePath,
	getOrCreatePluginTransportEvent,
	isConstantPluginUpdateRequest,
	resolveConstantsFilePath,
} from "@lisachandra/plugin";
import { describe, expect, it } from "@rbxts/jest-globals";

describe("plugin bridge", () => {
	it("should validates bridge payload shape", () => {
		expect.hasAssertions();

		expect(
			isConstantPluginUpdateRequest({
				name: "WALK_SPEED",
				scope: "client",
				serializedDefault: 12,
				serializedValue: 16,
				sourcePath: "src/test/config.ts",
			}),
		).toBe(true);

		expect(
			isConstantPluginUpdateRequest({
				name: "WALK_SPEED",
				scope: "invalid",
				serializedDefault: 12,
				serializedValue: 16,
				sourcePath: "src/test/config.ts",
			}),
		).toBe(false);
		expect(
			isConstantPluginUpdateRequest({
				extra: "untrusted",
				name: "WALK_SPEED",
				scope: "client",
				serializedDefault: 12,
				serializedValue: 16,
				sourcePath: "src/test/config.ts",
			}),
		).toBe(false);
	});

	it("should maps scopes to constants.json paths", () => {
		expect.hasAssertions();

		expect(getConstantsFilePath("client")).toBe("src/client/constants.json");
		expect(getConstantsFilePath("server")).toBe("src/server/constants.json");
	});

	it("should builds io-serve write urls with a single slash", () => {
		expect.hasAssertions();

		expect(buildIoServeWriteUrl("http://localhost:33333", "src/client/constants.json")).toBe(
			"http://localhost:33333/src/client/constants.json",
		);
		expect(buildIoServeWriteUrl("http://localhost:33333/", "/src/server/constants.json")).toBe(
			"http://localhost:33333/src/server/constants.json",
		);
	});

	it("should prefers explicit persist paths when present", () => {
		expect.hasAssertions();

		expect(
			resolveConstantsFilePath({
				name: "WALK_SPEED",
				persistPath: "custom/client/constants.json",
				scope: "client",
				serializedDefault: 16,
				serializedValue: 24,
				sourcePath: "src/client/main.ts",
			}),
		).toBe("custom/client/constants.json");
	});

	it("should applies updates into flat persisted files", () => {
		expect.hasAssertions();

		const sourcePath = "src/server/game.ts";
		const nextFile = applyConstantUpdate(
			{
				[sourcePath]: {
					_defaults: { DEBUG: false },
					DEBUG: false,
				},
			},
			{
				name: "WALK_SPEED",
				scope: "server",
				serializedDefault: 16,
				serializedValue: 24,
				sourcePath,
			},
		);

		expect(nextFile[sourcePath]!.DEBUG).toBe(false);
		expect(nextFile[sourcePath]!.WALK_SPEED).toBe(24);
		expect(nextFile[sourcePath]!._defaults?.WALK_SPEED).toBe(16);
	});

	it("should forwards valid requests", () => {
		expect.hasAssertions();

		let receivedName = "";
		const bridge = createPluginBridge((request: { name: string }) => {
			receivedName = request.name;
		});

		bridge.forwardUpdate({
			name: "DEBUG",
			scope: "server",
			serializedDefault: false,
			serializedValue: true,
			sourcePath: "src/server/game.ts",
		});

		expect(receivedName).toBe("DEBUG");
	});

	it("should bindable transport forwards valid payloads and rejects malformed ones", () => {
		expect.hasAssertions();

		const transport = createBindableUpdateTransport();
		let receivedCount = 0;
		const unsubscribe = transport.subscribe(() => {
			receivedCount++;
		});
		const valid = createConstantUpdatePayload(
			"server",
			"WALK_SPEED",
			20,
			16,
			"src/server/game.ts",
		);

		transport.publish(valid);
		// BindableEvent handlers are deferred to the next resumption point.
		task.wait();

		expect(receivedCount).toBe(1);

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately malformed payload
		transport.publish({ ...valid, extra: "untrusted" } as never);
		task.wait();

		expect(receivedCount).toBe(1);

		unsubscribe();
		transport.publish(valid);
		task.wait();

		expect(receivedCount).toBe(1);
	});

	it("should creates transport event in a container", () => {
		expect.hasAssertions();

		const folder = new Instance("Folder");
		const event = getOrCreatePluginTransportEvent(folder);

		expect(event.Name).toBe(CONSTANT_TRANSPORT_EVENT_NAME);
		expect(event.Parent).toBe(folder);
	});

	it("should throws on invalid requests", () => {
		expect.hasAssertions();

		const bridge = createPluginBridge(() => undefined);

		expect(() => {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately malformed payload for validation
			bridge.forwardUpdate({ scope: "broken" } as never);
		}).toThrow("Invalid constant plugin update request");
	});
});

describe("writer", () => {
	it("should createIoServeWriter builds correct write request shape", () => {
		expect.hasAssertions();

		const requests = new Array<{ body: string; path: string }>();
		const writer = createIoServeWriter((req) => {
			requests.push(req);
		});
		writer.write("custom/path.json", { "src/test.ts": { _defaults: { FOO: 0 }, FOO: 1 } });

		expect(requests.size()).toBe(1);
		expect(requests[0]!.path).toBe("custom/path.json");
		expect(requests[0]!.body).toContain("FOO");
		expect(requests[0]!.body).toContain("_defaults");
		expect(requests[0]!.body).toContain("src/test.ts");
	});

	it("should createIoServeWriter forwards send results", () => {
		expect.hasAssertions();

		const rejected = createIoServeWriter(() => ({ message: "io-serve rejected", ok: false }));

		expect(
			rejected.write("custom/path.json", {
				"src/test.ts": { _defaults: { FOO: 0 }, FOO: 1 },
			}),
		).toEqual({ message: "io-serve rejected", ok: false });

		const accepted = createIoServeWriter(() => ({ ok: true }));

		expect(
			accepted.write("custom/path.json", {
				"src/test.ts": { _defaults: { FOO: 0 }, FOO: 1 },
			}),
		).toEqual({ ok: true });
	});

	it("should encodePersistedConstantFile produces valid JSON", () => {
		expect.hasAssertions();

		const json = encodePersistedConstantFile({
			"src/test.ts": { _defaults: { FOO: 0 }, FOO: 1 },
		});

		expect(json).toContain("FOO");
		expect(json).toContain("_defaults");
		expect(json).toContain("src/test.ts");
	});
});

describe("reader", () => {
	it("should parse persisted JSON returned by io-serve", () => {
		expect.hasAssertions();

		const reads = new Array<string>();
		const reader = createIoServeReader((request) => {
			reads.push(request.path);
			return '{"src/client/main.ts":{"SPEED":24}}';
		});
		const file = reader.read("src/client/constants.json");

		expect(reads[0]).toBe("src/client/constants.json");

		const group = file?.["src/client/main.ts"];

		expect(
			group !== undefined
				? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- nested persisted group is untyped at this boundary
					(group as Record<string, unknown>).SPEED
				: undefined,
		).toBe(24);
	});

	it("should reject malformed persisted JSON", () => {
		expect.hasAssertions();

		const reader = createIoServeReader(() => "not json");

		expect(reader.read("src/client/constants.json")).toBeUndefined();
	});
});

describe("persistence internals", () => {
	it("should applyConstantUpdate merges multiple source paths", () => {
		expect.hasAssertions();

		const file: PersistedConstantFile = {};
		const r1 = {
			name: "FOO",
			scope: "client" as const,
			serializedDefault: 0,
			serializedValue: 10,
			sourcePath: "a.ts",
		};
		const r2 = {
			name: "BAR",
			scope: "client" as const,
			serializedDefault: 5,
			serializedValue: 20,
			sourcePath: "b.ts",
		};
		const updated = applyConstantUpdate(applyConstantUpdate(file, r1), r2);

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- nested persisted group is untyped at this boundary
		expect((updated["a.ts"] as Record<string, unknown>).FOO).toBe(10);
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- nested persisted group is untyped at this boundary
		expect((updated["b.ts"] as Record<string, unknown>).BAR).toBe(20);
	});

	it("should isConstantPluginUpdateRequest rejects payloads missing sourcePath", () => {
		expect.hasAssertions();

		expect(
			isConstantPluginUpdateRequest({
				name: "WALK_SPEED",
				scope: "client",
				serializedDefault: 12,
				serializedValue: 16,
			}),
		).toBe(false);
	});

	it("should cONSTANT_TRANSPORT_EVENT_NAME matches getOrCreatePluginTransportEvent name", () => {
		expect.hasAssertions();

		const folder = new Instance("Folder");
		const event = getOrCreatePluginTransportEvent(folder);

		expect(event.Name).toBe(CONSTANT_TRANSPORT_EVENT_NAME);
	});

	it("should getOrCreatePluginTransportEvent reuses existing event", () => {
		expect.hasAssertions();

		const folder = new Instance("Folder");
		const first = getOrCreatePluginTransportEvent(folder);
		const second = getOrCreatePluginTransportEvent(folder);

		expect(first).toBe(second);
	});
});
