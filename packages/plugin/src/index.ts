import {
	createBindableUpdateTransport,
	getOrCreateBindableTransportEvent,
	parseConstantUpdatePayload,
} from "@lisachandra/constant-protocol";
import type { ConstantUpdatePayload } from "@lisachandra/constant-protocol";

export {
	type ConstantPluginBootstrapHandle,
	type ConstantPluginBootstrapOptions,
	startConstantPluginBootstrap,
} from "./bootstrap";
export {
	type ConstantPluginController,
	type ConstantPluginControllerDeps,
	type ConstantPluginControllerUi,
	createConstantPluginController,
} from "./controller";
export {
	applyConstantUpdate,
	type ConstantPersistenceReader,
	type ConstantPersistenceTarget,
	type ConstantPersistenceWriter,
	type ConstantPersistenceWriteResult,
	type ConstantPluginPersistence,
	type ConstantPluginPersistenceOptions,
	type ConstantScope,
	createConstantPluginPersistence,
	getConstantsFilePath,
	type PersistedConstantFile,
	type PersistedConstantGroup,
	resolveConstantsFilePath,
	type SerializedConstant,
} from "./persistence";
export {
	type ConstantIoServeReader,
	type ConstantIoServeReadRequest,
	createHttpIoServeReader,
	createIoServeReader,
} from "./reader";
export {
	buildIoServeUrl,
	buildIoServeWriteUrl,
	type ConstantIoServeWriteRequest,
	createHttpIoServeWriter,
	createIoServeWriter,
	encodePersistedConstantFile,
} from "./writer";
export { CONSTANT_TRANSPORT_EVENT_NAME } from "@lisachandra/constant-protocol";

export type ConstantPluginUpdateRequest = ConstantUpdatePayload;

export interface ConstantPluginBridge {
	forwardUpdate(request: ConstantPluginUpdateRequest): void;
}

export function isConstantPluginUpdateRequest(
	value: unknown,
): value is ConstantPluginUpdateRequest {
	return parseConstantUpdatePayload(value) !== undefined;
}

export function getOrCreatePluginTransportEvent(parent?: Instance): BindableEvent {
	return getOrCreateBindableTransportEvent(parent);
}

export function connectPluginTransport(
	callback: (request: ConstantPluginUpdateRequest) => void,
	event?: BindableEvent,
): RBXScriptConnection {
	const unsubscribe = createBindableUpdateTransport(event).subscribe((request) => {
		callback(request);
	});
	const connection: RBXScriptConnection = {
		Connected: true,
		Disconnect() {
			if (!connection.Connected) {
				return;
			}

			connection.Connected = false;
			unsubscribe();
		},
	};
	return connection;
}

export function createPluginBridge(
	forwardUpdate: (request: ConstantPluginUpdateRequest) => void,
): ConstantPluginBridge {
	return {
		forwardUpdate(request) {
			if (!isConstantPluginUpdateRequest(request)) {
				error("Invalid constant plugin update request");
			}

			forwardUpdate(request);
		},
	};
}
