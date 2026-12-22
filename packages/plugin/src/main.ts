import { RunService } from "@rbxts/services";

import { startConstantPluginBootstrap } from "./bootstrap";
import { createConstantPluginController } from "./controller";
import type { ConstantPluginController } from "./controller";
import { createConstantStudioUi } from "./studioUi";

function main(plugin: Plugin): void {
	let controller: undefined | ConstantPluginController;
	const ui = createConstantStudioUi(plugin, {
		onFlush() {
			controller?.flushAll();
		},
		onReconnect() {
			controller?.reconnect();
		},
	});
	controller = createConstantPluginController({
		isRunning: () => RunService.IsRunning(),
		startBootstrap: () =>
			startConstantPluginBootstrap({
				autoFlush: true,
				flushDelaySeconds: 0.25,
			}),
		ui,
	});
	controller.ensureConnected();
	controller.updateStatus();

	let wasRunning = RunService.IsRunning();
	const heartbeatConnection = RunService.Heartbeat.Connect(() => {
		const isRunning = RunService.IsRunning();
		if (isRunning && !wasRunning) {
			controller.ensureConnected();
		}

		wasRunning = isRunning;
		controller.updateStatus();
	});

	script.Destroying.Connect(() => {
		heartbeatConnection.Disconnect();
		controller.dispose();
		ui.dispose();
	});
}

export = main;
