import { createConstantPluginPersistenceService } from "@lisachandra/plugin";
import { describe, expect, it } from "@rbxts/jest-globals";

describe("plugin persistence service", () => {
	it("should stores snapshots per scope", () => {
		expect.hasAssertions();

		const writes = new Array<{ contents: unknown; path: string }>();
		const service = createConstantPluginPersistenceService({
			write(path, contents) {
				writes.push({ contents, path });
			},
		});

		service.receiveUpdate({
			name: "WALK_SPEED",
			scope: "client",
			serializedDefault: 16,
			serializedValue: 24,
			sourcePath: "src/client/main.ts",
		});

		service.receiveUpdate({
			name: "DEBUG",
			scope: "server",
			serializedDefault: false,
			serializedValue: true,
			sourcePath: "src/server/main.ts",
		});

		expect(service.getSnapshot("client")["src/client/main.ts"]!.WALK_SPEED).toBe(24);
		expect(service.getSnapshot("server")["src/server/main.ts"]!.DEBUG).toBe(true);
		expect(writes.size()).toBe(0);
	});

	it("should flushScope writes the matching constants path", () => {
		expect.hasAssertions();

		const writes = new Array<{ contents: unknown; path: string }>();
		const service = createConstantPluginPersistenceService({
			write(path, contents) {
				writes.push({ contents, path });
			},
		});

		service.receiveUpdate({
			name: "WALK_SPEED",
			scope: "client",
			serializedDefault: 16,
			serializedValue: 24,
			sourcePath: "src/client/main.ts",
		});

		service.flushScope("client");

		expect(writes.size()).toBe(1);

		const firstWrite = writes[0]!;

		expect(firstWrite.path).toBe("src/client/constants.json");
		expect(
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- writer records untyped JSON contents
			(firstWrite.contents as Record<string, { WALK_SPEED?: number }>)["src/client/main.ts"]!
				.WALK_SPEED,
		).toBe(24);
	});

	it("should writes custom persist paths from update payloads", () => {
		expect.hasAssertions();

		const writes = new Array<{ contents: unknown; path: string }>();
		const service = createConstantPluginPersistenceService({
			write(path, contents) {
				writes.push({ contents, path });
			},
		});

		service.receiveUpdate({
			name: "WALK_SPEED",
			persistPath: "custom/client/constants.json",
			scope: "client",
			serializedDefault: 16,
			serializedValue: 24,
			sourcePath: "src/client/main.ts",
		});

		service.flushAll();

		expect(writes.size()).toBe(3);
		expect(writes[0]!.path).toBe("src/client/constants.json");
		expect(writes[1]!.path).toBe("src/server/constants.json");
		expect(writes[2]!.path).toBe("custom/client/constants.json");
	});

	it("should flushAll writes both scopes", () => {
		expect.hasAssertions();

		const writes = new Array<{ contents: unknown; path: string }>();
		const service = createConstantPluginPersistenceService({
			write(path, contents) {
				writes.push({ contents, path });
			},
		});

		service.receiveUpdate({
			name: "WALK_SPEED",
			scope: "client",
			serializedDefault: 16,
			serializedValue: 24,
			sourcePath: "src/client/main.ts",
		});

		service.receiveUpdate({
			name: "DEBUG",
			scope: "server",
			serializedDefault: false,
			serializedValue: true,
			sourcePath: "src/server/main.ts",
		});

		service.flushAll();

		expect(writes.size()).toBe(2);

		const firstWrite = writes[0]!;
		const secondWrite = writes[1]!;

		expect(firstWrite.path).toBe("src/client/constants.json");
		expect(secondWrite.path).toBe("src/server/constants.json");
	});

	it("should initial snapshots are preserved and merged", () => {
		expect.hasAssertions();

		const service = createConstantPluginPersistenceService(
			{
				write() {},
			},
			{
				server: {
					"src/server/init.ts": {
						_defaults: { EXISTING: 10 },
						EXISTING: 10,
					},
				},
			},
		);

		service.receiveUpdate({
			name: "WALK_SPEED",
			scope: "server",
			serializedDefault: 16,
			serializedValue: 20,
			sourcePath: "src/server/init.ts",
		});

		const snapshot = service.getSnapshot("server");

		expect(snapshot["src/server/init.ts"]!.EXISTING).toBe(10);
		expect(snapshot["src/server/init.ts"]!.WALK_SPEED).toBe(20);
		expect(snapshot["src/server/init.ts"]!._defaults?.EXISTING).toBe(10);
		expect(snapshot["src/server/init.ts"]!._defaults?.WALK_SPEED).toBe(16);
	});

	it("should hydrate the existing file before applying updates", () => {
		expect.hasAssertions();

		const writes = new Array<{ contents: unknown; path: string }>();
		const reads = new Array<string>();
		const service = createConstantPluginPersistenceService(
			{
				write(path, contents) {
					writes.push({ contents, path });
				},
			},
			{},
			{
				read(path) {
					reads.push(path);
					return {
						"src/client/untouched.ts": { SPEED: 32 },
					};
				},
			},
		);

		service.receiveUpdate({
			name: "WALK_SPEED",
			scope: "client",
			serializedDefault: 16,
			serializedValue: 24,
			sourcePath: "src/client/main.ts",
		});
		service.flushScope("client");

		expect(reads[0]).toBe("src/client/constants.json");
		expect(writes.size()).toBe(1);
		expect(
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- writer records untyped JSON contents
			(writes[0]!.contents as Record<string, { SPEED?: number; WALK_SPEED?: number }>)[
				"src/client/untouched.ts"
			]!.SPEED,
		).toBe(32);
		expect(
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- writer records untyped JSON contents
			(writes[0]!.contents as Record<string, { SPEED?: number; WALK_SPEED?: number }>)[
				"src/client/main.ts"
			]!.WALK_SPEED,
		).toBe(24);
	});

	it("should not write when the existing file cannot be read", () => {
		expect.hasAssertions();

		const writes = new Array<{ contents: unknown; path: string }>();
		let readable = false;
		const service = createConstantPluginPersistenceService(
			{
				write(path, contents) {
					writes.push({ contents, path });
				},
			},
			{},
			{
				read() {
					return readable ? { "src/client/existing.ts": { SPEED: 8 } } : undefined;
				},
			},
		);
		const update = {
			name: "WALK_SPEED",
			scope: "client" as const,
			serializedDefault: 16,
			serializedValue: 24,
			sourcePath: "src/client/main.ts",
		};

		service.receiveUpdate(update);
		service.flushScope("client");

		expect(writes.size()).toBe(0);

		readable = true;
		service.flushScope("client");

		expect(writes.size()).toBe(1);
		expect(
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- writer records untyped JSON contents
			(writes[0]!.contents as Record<string, { SPEED?: number; WALK_SPEED?: number }>)[
				"src/client/existing.ts"
			]!.SPEED,
		).toBe(8);
		expect(
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- writer records untyped JSON contents
			(writes[0]!.contents as Record<string, { SPEED?: number; WALK_SPEED?: number }>)[
				"src/client/main.ts"
			]!.WALK_SPEED,
		).toBe(24);
	});
});
