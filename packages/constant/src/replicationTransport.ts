import {
	createReplicationClientTransport as createProtocolClientTransport,
	createReplicationServerTransport as createProtocolServerTransport,
} from "@lisachandra/constant-protocol";
import type {
	ConstantUpdatePayload,
	ReplicatedEditorRegistrationPayload,
} from "@lisachandra/constant-protocol";

export interface ReplicationServerTransport {
	onRequest(handler: (player: Player, payload: unknown) => void): () => void;
	sendRegistration(payload: ReplicatedEditorRegistrationPayload, player?: Player): void;
	sendUpdate(payload: ConstantUpdatePayload, player?: Player): void;
}

export interface ReplicationClientTransport {
	onUpdate(handler: (payload: unknown) => void): () => void;
	sendRegistration(payload: ReplicatedEditorRegistrationPayload): void;
	sendRequest(payload: ConstantUpdatePayload): void;
}

export function createReplicationServerTransport(): ReplicationServerTransport {
	const transport = createProtocolServerTransport();
	return {
		onRequest(handler) {
			const unsubscribeUpdates = transport.updates.subscribe((message, sender) => {
				if (sender !== undefined) {
					handler(sender, message);
				}
			});
			const unsubscribeRegistrations = transport.registrations.subscribe(
				(message, sender) => {
					if (sender !== undefined) {
						handler(sender, message);
					}
				},
			);
			let active = true;
			return () => {
				if (!active) {
					return;
				}

				active = false;
				unsubscribeUpdates();
				unsubscribeRegistrations();
			};
		},
		sendRegistration(payload, player) {
			transport.registrations.publish(payload, player);
		},
		sendUpdate(payload, player) {
			transport.updates.publish(payload, player);
		},
	};
}

export function createReplicationClientTransport(): ReplicationClientTransport {
	const transport = createProtocolClientTransport();
	return {
		onUpdate(handler) {
			return transport.updates.subscribe((message) => {
				handler(message);
			});
		},
		sendRegistration(payload) {
			transport.registrations.publish(payload);
		},
		sendRequest(payload) {
			transport.updates.publish(payload);
		},
	};
}
