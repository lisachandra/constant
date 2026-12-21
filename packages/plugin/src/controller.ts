import type { ConstantPluginBootstrapHandle } from "./bootstrap";
import { formatConstantStudioPluginStatus } from "./studioState";

export interface ConstantPluginControllerUi {
	setActive(active: boolean): void;
	setStatus(text: string): void;
}

export interface ConstantPluginControllerDeps {
	readonly isRunning: () => boolean;
	readonly startBootstrap: () => ConstantPluginBootstrapHandle;
	readonly ui: ConstantPluginControllerUi;
	readonly warn?: (message: string) => void;
}

export interface ConstantPluginController {
	dispose(): void;
	ensureConnected(): ConstantPluginBootstrapHandle;
	flushAll(): void;
	reconnect(): void;
	updateStatus(): void;
}

const PLAY_MODE_FLUSH_WARNING =
	"Flush All is unavailable during play mode. Persist through the server runtime instead.";

export function createConstantPluginController(
	deps: ConstantPluginControllerDeps,
): ConstantPluginController {
	let bootstrapHandle: undefined | ConstantPluginBootstrapHandle;
	let connected = false;
	let disposed = false;

	const emitWarning = (message: string): void => {
		if (deps.warn !== undefined) {
			deps.warn(message);
			return;
		}

		warn(message);
	};

	const updateStatusImpl = (): void => {
		deps.ui.setStatus(
			formatConstantStudioPluginStatus({ connected, playMode: deps.isRunning() }),
		);
		deps.ui.setActive(connected);
	};

	const disconnectBootstrap = (): void => {
		bootstrapHandle?.stop();
		bootstrapHandle = undefined;
		connected = false;
		updateStatusImpl();
	};

	const ensureConnectedImpl = (): ConstantPluginBootstrapHandle => {
		bootstrapHandle ??= deps.startBootstrap();

		connected = true;
		updateStatusImpl();
		return bootstrapHandle;
	};

	const reconnectImpl = (): void => {
		disconnectBootstrap();
		ensureConnectedImpl();
	};

	const flushAllImpl = (): void => {
		if (deps.isRunning()) {
			emitWarning(PLAY_MODE_FLUSH_WARNING);
			return;
		}

		ensureConnectedImpl().persistence.flushAll();
		updateStatusImpl();
	};

	const disposeImpl = (): void => {
		if (disposed) {
			return;
		}

		disposed = true;
		bootstrapHandle?.stop();
		bootstrapHandle = undefined;
		connected = false;
		deps.ui.setActive(false);
		deps.ui.setStatus(
			formatConstantStudioPluginStatus({ connected: false, playMode: deps.isRunning() }),
		);
	};

	return {
		dispose() {
			disposeImpl();
		},
		ensureConnected() {
			return ensureConnectedImpl();
		},
		flushAll() {
			flushAllImpl();
		},
		reconnect() {
			reconnectImpl();
		},
		updateStatus() {
			updateStatusImpl();
		},
	};
}
