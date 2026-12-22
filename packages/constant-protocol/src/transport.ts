import { ReplicatedStorage } from "@rbxts/services";

import { serializeConstant } from "./serialize";
import type {
	ConstantUpdatePayload,
	ReplicatedEditorRegistrationPayload,
	SupportedPrimitive,
} from "./types";
import { parseConstantRegistrationPayload, parseConstantUpdatePayload } from "./validation";

/** Name of the BindableEvent that carries persist-intent payloads from the runtime to the plugin. */
export const CONSTANT_TRANSPORT_EVENT_NAME = "Constant";
export const CONSTANT_REPLICATION_EVENT_NAME = "ConstantReplication";
export const CONSTANT_EDITOR_EVENT_NAME = "ConstantEditor";

export interface ConstantTransport<TMessage> {
	publish(message: TMessage, recipient?: Player): void;
	subscribe(listener: (message: TMessage, sender?: Player) => void): () => void;
}

export type ConstantUpdateTransport = ConstantTransport<ConstantUpdatePayload>;
export type ConstantRegistrationTransport = ConstantTransport<ReplicatedEditorRegistrationPayload>;

export interface ConstantReplicationTransport {
	readonly registrations: ConstantRegistrationTransport;
	readonly updates: ConstantUpdateTransport;
}

export interface ReplicationTransportEventOptions {
	readonly editorEvent?: RemoteEvent;
	readonly replicationEvent?: RemoteEvent;
}

export interface ConstantUpdateSink {
	publish(payload: ConstantUpdatePayload): void;
}

export function createConstantUpdatePayload(
	scope: ConstantUpdatePayload["scope"],
	name: string,
	value: SupportedPrimitive,
	defaultValue: SupportedPrimitive,
	sourcePath: string,
	persistPath?: string,
): ConstantUpdatePayload {
	return {
		name,
		persistPath,
		scope,
		serializedDefault: serializeConstant(defaultValue),
		serializedValue: serializeConstant(value),
		sourcePath,
	};
}

export function publishConstantUpdate(
	sink: undefined | ConstantUpdateSink,
	scope: ConstantUpdatePayload["scope"],
	name: string,
	value: SupportedPrimitive,
	defaultValue: SupportedPrimitive,
	sourcePath: string,
	persistPath?: string,
): void {
	sink?.publish(
		createConstantUpdatePayload(scope, name, value, defaultValue, sourcePath, persistPath),
	);
}

/**
 * Returns the shared transport BindableEvent, creating it when missing.
 *
 * @param parent - Instance that hosts the event; defaults to ReplicatedStorage.
 * @returns The existing or newly created BindableEvent.
 */
export function getOrCreateBindableTransportEvent(
	parent: Instance = ReplicatedStorage,
): BindableEvent {
	const existing = parent.FindFirstChild(CONSTANT_TRANSPORT_EVENT_NAME);
	if (existing?.IsA("BindableEvent") === true) {
		return existing;
	}

	const event = new Instance("BindableEvent");
	event.Name = CONSTANT_TRANSPORT_EVENT_NAME;
	event.Parent = parent;
	return event;
}

export function getOrCreateReplicationEvent(parent: Instance = ReplicatedStorage): RemoteEvent {
	const existing = parent.FindFirstChild(CONSTANT_REPLICATION_EVENT_NAME);
	if (existing?.IsA("RemoteEvent") === true) {
		return existing;
	}

	const event = new Instance("RemoteEvent");
	event.Name = CONSTANT_REPLICATION_EVENT_NAME;
	event.Parent = parent;
	return event;
}

export function getOrCreateReplicatedEditorEvent(
	parent: Instance = ReplicatedStorage,
): RemoteEvent {
	const existing = parent.FindFirstChild(CONSTANT_EDITOR_EVENT_NAME);
	if (existing?.IsA("RemoteEvent") === true) {
		return existing;
	}

	const event = new Instance("RemoteEvent");
	event.Name = CONSTANT_EDITOR_EVENT_NAME;
	event.Parent = parent;
	return event;
}

export function createMemoryUpdateTransport(): ConstantUpdateTransport {
	const listeners = new Array<(message: ConstantUpdatePayload, sender?: Player) => void>();
	return {
		publish(message) {
			const parsed = parseConstantUpdatePayload(message);
			if (parsed === undefined) {
				return;
			}

			for (const listener of [...listeners]) {
				listener(parsed);
			}
		},
		subscribe(listener) {
			listeners.push(listener);
			let active = true;
			return () => {
				if (!active) {
					return;
				}

				active = false;
				const index = listeners.indexOf(listener);
				if (index !== -1) {
					listeners.remove(index);
				}
			};
		},
	};
}

function resolveBindableEvent(parent?: Instance): BindableEvent {
	if (parent?.IsA("BindableEvent") === true) {
		return parent;
	}

	return getOrCreateBindableTransportEvent(parent);
}

export function createBindableUpdateTransport(parent?: Instance): ConstantUpdateTransport {
	const event = resolveBindableEvent(parent);
	return {
		publish(message) {
			const parsed = parseConstantUpdatePayload(message);
			if (parsed === undefined) {
				return;
			}

			event.Fire(parsed);
		},
		subscribe(listener) {
			const connection = event.Event.Connect((payload) => {
				const parsed = parseConstantUpdatePayload(payload);
				if (parsed !== undefined) {
					listener(parsed);
				}
			});
			let active = true;
			return () => {
				if (!active) {
					return;
				}

				active = false;
				connection.Disconnect();
			};
		},
	};
}

function createServerUpdateTransport(event: RemoteEvent): ConstantUpdateTransport {
	return {
		publish(message, recipient) {
			const parsed = parseConstantUpdatePayload(message);
			if (parsed === undefined) {
				return;
			}

			if (recipient !== undefined) {
				event.FireClient(recipient, parsed);
				return;
			}

			event.FireAllClients(parsed);
		},
		subscribe(listener) {
			const connection = event.OnServerEvent.Connect((player, payload) => {
				const parsed = parseConstantUpdatePayload(payload);
				if (parsed !== undefined) {
					listener(parsed, player);
				}
			});
			let active = true;
			return () => {
				if (!active) {
					return;
				}

				active = false;
				connection.Disconnect();
			};
		},
	};
}

function createServerRegistrationTransport(
	editorEvent: RemoteEvent,
	replicationEvent: RemoteEvent,
): ConstantRegistrationTransport {
	return {
		publish(message, recipient) {
			const parsed = parseConstantRegistrationPayload(message);
			if (parsed === undefined) {
				return;
			}

			if (recipient !== undefined) {
				editorEvent.FireClient(recipient, parsed);
				return;
			}

			editorEvent.FireAllClients(parsed);
		},
		subscribe(listener) {
			const connection = replicationEvent.OnServerEvent.Connect((player, payload) => {
				const parsed = parseConstantRegistrationPayload(payload);
				if (parsed !== undefined) {
					listener(parsed, player);
				}
			});
			let active = true;
			return () => {
				if (!active) {
					return;
				}

				active = false;
				connection.Disconnect();
			};
		},
	};
}

function createClientUpdateTransport(event: RemoteEvent): ConstantUpdateTransport {
	return {
		publish(message) {
			const parsed = parseConstantUpdatePayload(message);
			if (parsed === undefined) {
				return;
			}

			event.FireServer(parsed);
		},
		subscribe(listener) {
			const connection = event.OnClientEvent.Connect((payload) => {
				const parsed = parseConstantUpdatePayload(payload);
				if (parsed !== undefined) {
					listener(parsed);
				}
			});
			let active = true;
			return () => {
				if (!active) {
					return;
				}

				active = false;
				connection.Disconnect();
			};
		},
	};
}

function createClientRegistrationTransport(
	editorEvent: RemoteEvent,
	replicationEvent: RemoteEvent,
): ConstantRegistrationTransport {
	return {
		publish(message) {
			const parsed = parseConstantRegistrationPayload(message);
			if (parsed === undefined) {
				return;
			}

			replicationEvent.FireServer(parsed);
		},
		subscribe(listener) {
			const connection = editorEvent.OnClientEvent.Connect((payload) => {
				const parsed = parseConstantRegistrationPayload(payload);
				if (parsed !== undefined) {
					listener(parsed);
				}
			});
			let active = true;
			return () => {
				if (!active) {
					return;
				}

				active = false;
				connection.Disconnect();
			};
		},
	};
}

export function createReplicationServerTransport(
	options: ReplicationTransportEventOptions = {},
): ConstantReplicationTransport {
	const replicationEvent = options.replicationEvent ?? getOrCreateReplicationEvent();
	const editorEvent = options.editorEvent ?? getOrCreateReplicatedEditorEvent();
	return {
		registrations: createServerRegistrationTransport(editorEvent, replicationEvent),
		updates: createServerUpdateTransport(replicationEvent),
	};
}

export function createReplicationClientTransport(
	options: ReplicationTransportEventOptions = {},
): ConstantReplicationTransport {
	const replicationEvent = options.replicationEvent ?? getOrCreateReplicationEvent();
	const editorEvent = options.editorEvent ?? getOrCreateReplicatedEditorEvent();
	return {
		registrations: createClientRegistrationTransport(editorEvent, replicationEvent),
		updates: createClientUpdateTransport(replicationEvent),
	};
}

function toConnection(unsubscribe: () => void): RBXScriptConnection {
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

export function createBindableEventSink(event?: BindableEvent): ConstantUpdateSink {
	const transport = createBindableUpdateTransport(event);
	return {
		publish(payload) {
			transport.publish(payload);
		},
	};
}

export function publishBindableTransport(
	scope: ConstantUpdatePayload["scope"],
	name: string,
	value: SupportedPrimitive,
	defaultValue: SupportedPrimitive,
	sourcePath: string,
	event?: BindableEvent,
	persistPath?: string,
): void {
	createBindableUpdateTransport(event).publish(
		createConstantUpdatePayload(scope, name, value, defaultValue, sourcePath, persistPath),
	);
}

export function connectBindableTransport(
	callback: (payload: ConstantUpdatePayload) => void,
	event?: BindableEvent,
): RBXScriptConnection {
	const unsubscribe = createBindableUpdateTransport(event).subscribe((payload) => {
		callback(payload);
	});
	return toConnection(unsubscribe);
}

export function createMemoryUpdateSink(
	onPublish: (payload: ConstantUpdatePayload) => void,
): ConstantUpdateSink {
	const transport = createMemoryUpdateTransport();
	transport.subscribe((payload) => {
		onPublish(payload);
	});
	return {
		publish(payload) {
			transport.publish(payload);
		},
	};
}
