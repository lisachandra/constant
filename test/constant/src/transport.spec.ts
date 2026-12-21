import {
	CONSTANT_TRANSPORT_EVENT_NAME,
	createBindableUpdateTransport,
	createConstantUpdatePayload,
	createMemoryUpdateTransport,
	createReplicationClientTransport,
	createReplicationServerTransport,
	getOrCreateTransportEvent,
	parseConstantRegistrationPayload,
	parseConstantUpdatePayload,
} from "@lisachandra/constant-protocol";
import type {
	ConstantUpdatePayload,
	ReplicatedEditorRegistrationPayload,
} from "@lisachandra/constant-protocol";
import { describe, expect, it } from "@rbxts/jest-globals";

import { createMockPlayer, MockRemoteEvent } from "./mockRemoteEvent";

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- MockRemoteEvent stands in for the real RemoteEvent
const asRemoteEvent = (event: MockRemoteEvent): RemoteEvent => event as unknown as RemoteEvent;

function createUpdate(value: number): ConstantUpdatePayload {
	return createConstantUpdatePayload(
		"client",
		"WALK_SPEED",
		value,
		16,
		"src/test.ts",
		"src/client/constants.json",
	);
}

function createClientRegistration(
	sourcePath = "src/client/test.ts",
): ReplicatedEditorRegistrationPayload {
	return {
		action: "register",
		definitions: [{ name: "SPEED", serializedCurrent: 24, serializedDefault: 16 }],
		id: `client:src/client/constants.json:${sourcePath}`,
		persistPath: "src/client/constants.json",
		scope: "client",
		sourcePath,
	};
}

function createServerRegistration(
	sourcePath = "src/server/test.ts",
): ReplicatedEditorRegistrationPayload {
	return {
		action: "register",
		definitions: [{ name: "PART_SIZE", serializedCurrent: 6, serializedDefault: 6 }],
		id: `server:src/server/constants.json:${sourcePath}`,
		keyCodeName: "F8",
		persistMode: "auto",
		persistPath: "src/server/constants.json",
		scope: "server",
		sourcePath,
		title: "Constants",
	};
}

describe("constant transport", () => {
	it("should publish and subscribe update payloads through the memory transport", () => {
		expect.hasAssertions();

		const transport = createMemoryUpdateTransport();
		const first = new Array<ConstantUpdatePayload>();
		const second = new Array<ConstantUpdatePayload>();
		const unsubscribeFirst = transport.subscribe((message) => {
			first.push(message);
		});
		const unsubscribeSecond = transport.subscribe((message) => {
			second.push(message);
		});

		transport.publish(createUpdate(24));

		expect(first.size()).toBe(1);
		expect(second.size()).toBe(1);
		expect(first[0]?.name).toBe("WALK_SPEED");
		expect(first[0]?.serializedValue).toBe(24);

		unsubscribeFirst();
		unsubscribeFirst();
		transport.publish(createUpdate(30));

		expect(first.size()).toBe(1);
		expect(second.size()).toBe(2);
		expect(second[1]?.serializedValue).toBe(30);

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately malformed payload
		transport.publish({ ...createUpdate(40), extra: "untrusted" } as never);
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately malformed payload
		transport.publish({ name: "SPEED", scope: "client" } as never);

		expect(second.size()).toBe(2);

		unsubscribeSecond();
		transport.publish(createUpdate(50));

		expect(second.size()).toBe(2);
	});

	it("should round-trip update payloads through a BindableEvent transport", () => {
		expect.hasAssertions();

		const parent = new Instance("Folder");
		const publisher = createBindableUpdateTransport(parent);
		const subscriber = createBindableUpdateTransport(parent);
		const event = getOrCreateTransportEvent(parent);

		expect(event.Name).toBe(CONSTANT_TRANSPORT_EVENT_NAME);
		expect(event.Parent).toBe(parent);
		expect(parent.FindFirstChild(CONSTANT_TRANSPORT_EVENT_NAME)).toBe(event);

		const received = new Array<ConstantUpdatePayload>();
		const unsubscribe = subscriber.subscribe((message) => {
			received.push(message);
		});

		publisher.publish(createUpdate(24));
		task.wait();

		expect(received.size()).toBe(1);
		expect(received[0]?.serializedValue).toBe(24);

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately malformed payload
		publisher.publish({ ...createUpdate(30), extra: "untrusted" } as never);
		task.wait();

		expect(received.size()).toBe(1);

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- raw malformed event payload
		event.Fire({ ...createUpdate(30), extra: "untrusted" });
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- raw malformed event payload
		event.Fire({ name: "SPEED", scope: "client" });
		task.wait();

		expect(received.size()).toBe(1);

		event.Fire(createUpdate(40));
		task.wait();

		expect(received.size()).toBe(2);
		expect(received[1]?.serializedValue).toBe(40);

		unsubscribe();
		publisher.publish(createUpdate(50));
		task.wait();

		expect(received.size()).toBe(2);
	});

	it("should round-trip updates and registrations through client/server replication transports", () => {
		expect.hasAssertions();

		const replicationEvent = new MockRemoteEvent();
		const editorEvent = new MockRemoteEvent();
		const options = {
			editorEvent: asRemoteEvent(editorEvent),
			replicationEvent: asRemoteEvent(replicationEvent),
		};
		const server = createReplicationServerTransport(options);
		const client = createReplicationClientTransport(options);
		const targetPlayer = createMockPlayer();
		const serverUpdates = new Array<{ message: ConstantUpdatePayload; sender?: Player }>();
		const clientUpdates = new Array<ConstantUpdatePayload>();
		const serverRegistrations = new Array<{
			message: ReplicatedEditorRegistrationPayload;
			sender?: Player;
		}>();
		const clientRegistrations = new Array<ReplicatedEditorRegistrationPayload>();
		const unsubscribeServerUpdates = server.updates.subscribe((message, sender) => {
			serverUpdates.push({ message, sender });
		});
		const unsubscribeClientUpdates = client.updates.subscribe((message) => {
			clientUpdates.push(message);
		});
		const unsubscribeServerRegistrations = server.registrations.subscribe((message, sender) => {
			serverRegistrations.push({ message, sender });
		});
		const unsubscribeClientRegistrations = client.registrations.subscribe((message) => {
			clientRegistrations.push(message);
		});

		client.updates.publish(createUpdate(24));

		expect(serverUpdates.size()).toBe(1);
		expect(serverUpdates[0]?.message.serializedValue).toBe(24);
		expect(serverUpdates[0]?.sender).toBe(replicationEvent.player);

		server.updates.publish(createUpdate(25), targetPlayer);

		expect(replicationEvent.targetedClientFires.size()).toBe(1);
		expect(replicationEvent.targetedClientFires[0]?.player).toBe(targetPlayer);
		expect(replicationEvent.allClientFires.size()).toBe(0);
		expect(clientUpdates.size()).toBe(1);
		expect(clientUpdates[0]?.serializedValue).toBe(25);

		server.updates.publish(createUpdate(26));

		expect(replicationEvent.allClientFires.size()).toBe(1);
		expect(clientUpdates.size()).toBe(2);
		expect(clientUpdates[1]?.serializedValue).toBe(26);

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately malformed payload
		server.updates.publish({ ...createUpdate(27), extra: "untrusted" } as never);

		expect(replicationEvent.allClientFires.size()).toBe(1);

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- raw malformed incoming payload
		replicationEvent.FireAllClients({ name: "SPEED", scope: "client" });

		expect(clientUpdates.size()).toBe(2);
		expect(replicationEvent.allClientFires.size()).toBe(2);

		const clientRegistration = createClientRegistration();

		expect(parseConstantRegistrationPayload(clientRegistration)).toBeDefined();

		client.registrations.publish(clientRegistration);

		expect(serverRegistrations.size()).toBe(1);
		expect(serverRegistrations[0]?.message.action).toBe("register");
		expect(serverRegistrations[0]?.sender).toBe(replicationEvent.player);

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- raw malformed registration
		replicationEvent.FireServer({ action: "register", scope: "client" });

		expect(serverRegistrations.size()).toBe(1);

		const serverRegistration = createServerRegistration();

		expect(parseConstantRegistrationPayload(serverRegistration)).toBeDefined();

		server.registrations.publish(serverRegistration, targetPlayer);

		expect(editorEvent.targetedClientFires.size()).toBe(1);
		expect(editorEvent.targetedClientFires[0]?.player).toBe(targetPlayer);
		expect(clientRegistrations.size()).toBe(1);
		expect(clientRegistrations[0]?.sourcePath).toBe("src/server/test.ts");

		server.registrations.publish(serverRegistration);

		expect(editorEvent.allClientFires.size()).toBe(1);
		expect(clientRegistrations.size()).toBe(2);

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately malformed registration
		server.registrations.publish({ ...serverRegistration, extra: "untrusted" } as never);

		expect(editorEvent.allClientFires.size()).toBe(1);

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- raw malformed registration
		editorEvent.FireAllClients({ action: "register", scope: "client" });

		expect(clientRegistrations.size()).toBe(2);
		expect(editorEvent.allClientFires.size()).toBe(2);

		expect(parseConstantUpdatePayload(createUpdate(30))).toBeDefined();

		unsubscribeServerUpdates();
		unsubscribeClientUpdates();
		unsubscribeServerRegistrations();
		unsubscribeClientRegistrations();
		client.updates.publish(createUpdate(50));
		server.registrations.publish(serverRegistration);

		expect(serverUpdates.size()).toBe(1);
		expect(clientRegistrations.size()).toBe(2);
	});
});
