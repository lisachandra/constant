import { createMemoryUpdateTransport } from "@lisachandra/constant-protocol";
import { startConstantPluginBootstrap } from "@lisachandra/plugin";
import { describe, expect, it } from "@rbxts/jest-globals";

describe("plugin bootstrap shape", () => {
	it("should wrap persistence with a start and stop lifecycle", () => {
		expect.hasAssertions();

		const transport = createMemoryUpdateTransport();
		let reads = 0;
		const handle = startConstantPluginBootstrap({
			autoFlush: false,
			reader: {
				read() {
					reads++;
					return {};
				},
			},
			transport,
		});
		const update = {
			name: "WALK_SPEED",
			scope: "client" as const,
			serializedDefault: 16,
			serializedValue: 24,
			sourcePath: "src/client/main.client.ts",
		};

		handle.persistence.receiveUpdate(update);
		const snapshot = handle.persistence.getSnapshot("client");

		expect(reads).toBe(1);
		expect(snapshot["src/client/main.client.ts"]!.WALK_SPEED).toBe(24);

		handle.stop();
		handle.stop();
		transport.publish({ ...update, serializedValue: 30 });

		expect(
			handle.persistence.getSnapshot("client")["src/client/main.client.ts"]!.WALK_SPEED,
		).toBe(24);
	});
});
