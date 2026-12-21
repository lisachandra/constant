import { getOrCreateReplicatedEditorEvent, getOrCreateReplicationEvent } from "./transport";
import type { ReplicatedEditorRegistrationPayload } from "./transport";
import type { ConstantUpdatePayload } from "./types";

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
	const requestEvent = getOrCreateReplicationEvent();
	const editorEvent = getOrCreateReplicatedEditorEvent();
	return {
		onRequest(handler) {
			const connection = requestEvent.OnServerEvent.Connect((player, payload) => {
				handler(player, payload);
			});
			return () => {
				connection.Disconnect();
			};
		},
		sendRegistration(payload, player) {
			if (player !== undefined) {
				editorEvent.FireClient(player, payload);
				return;
			}

			editorEvent.FireAllClients(payload);
		},
		sendUpdate(payload, player) {
			if (player !== undefined) {
				requestEvent.FireClient(player, payload);
				return;
			}

			requestEvent.FireAllClients(payload);
		},
	};
}

export function createReplicationClientTransport(): ReplicationClientTransport {
	const replicationEvent = getOrCreateReplicationEvent();
	return {
		onUpdate(handler) {
			const connection = replicationEvent.OnClientEvent.Connect((payload) => {
				handler(payload);
			});
			return () => {
				connection.Disconnect();
			};
		},
		sendRegistration(payload) {
			replicationEvent.FireServer(payload);
		},
		sendRequest(payload) {
			replicationEvent.FireServer(payload);
		},
	};
}
