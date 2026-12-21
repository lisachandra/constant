import type { ConstantPluginBootstrapHandle, ConstantPluginPersistence } from "@lisachandra/plugin";
import { createConstantPluginController } from "@lisachandra/plugin";
import { describe, expect, it } from "@rbxts/jest-globals";

function createPersistence(counter: { flushes: number }): ConstantPluginPersistence {
	return {
		disconnect() {},
		flushAll() {
			counter.flushes++;
		},
		flushScope() {},
		getSnapshot() {
			return {};
		},
		receiveUpdate() {
			return {};
		},
	};
}

describe("plugin controller", () => {
	it("should run lifecycle and status through injected ports without Studio widgets", () => {
		expect.hasAssertions();

		const statuses = new Array<string>();
		const actives = new Array<boolean>();
		const warnings = new Array<string>();
		const counts = { flushes: 0, starts: 0, stops: 0 };
		let running = false;
		const persistence = createPersistence(counts);
		const handle: ConstantPluginBootstrapHandle = {
			persistence,
			stop() {
				counts.stops++;
			},
		};
		const controller = createConstantPluginController({
			isRunning: () => running,
			startBootstrap: () => {
				counts.starts++;
				return handle;
			},
			ui: {
				setActive(active) {
					actives.push(active);
				},
				setStatus(text) {
					statuses.push(text);
				},
			},
			warn: (message) => {
				warnings.push(message);
			},
		});

		const firstHandle = controller.ensureConnected();
		const secondHandle = controller.ensureConnected();

		expect(firstHandle).toBe(handle);
		expect(secondHandle).toBe(handle);
		expect(counts.starts).toBe(1);
		expect(actives[actives.size() - 1]).toBe(true);
		expect(statuses[statuses.size() - 1]).toBe("Listening (Edit mode)");

		running = true;
		controller.updateStatus();

		expect(statuses[statuses.size() - 1]).toBe("Listening (Play mode)");
		expect(actives[actives.size() - 1]).toBe(true);

		controller.flushAll();

		expect(counts.flushes).toBe(0);
		expect(warnings.size()).toBe(1);
		expect(warnings[0]).toContain("Flush All is unavailable during play mode");

		running = false;
		controller.flushAll();

		expect(counts.flushes).toBe(1);
		expect(warnings.size()).toBe(1);
		expect(counts.starts).toBe(1);

		controller.reconnect();

		expect(counts.stops).toBe(1);
		expect(counts.starts).toBe(2);
		expect(actives[actives.size() - 1]).toBe(true);
		expect(statuses[statuses.size() - 1]).toBe("Listening (Edit mode)");

		controller.dispose();

		expect(counts.stops).toBe(2);
		expect(actives[actives.size() - 1]).toBe(false);
		expect(statuses[statuses.size() - 1]).toBe("Disconnected (Edit mode)");

		controller.dispose();

		expect(counts.stops).toBe(2);
	});
});
