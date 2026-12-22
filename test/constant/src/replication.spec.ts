import type { ConstantUpdatePayload } from "@lisachandra/constant";
import type { ReplicatedEditorRegistrationPayload } from "@lisachandra/constant/transport";
import { typeAssertIs } from "@lisachandra/core/utils/type";
import { createMockInstance, getModuleByTree, mockOnRuntime } from "@lisachandra/test/utils";
import { afterEach, beforeEach, describe, expect, it, jest } from "@rbxts/jest-globals";

import { MockRemoteEvent } from "./mockRemoteEvent";

const servicesModule = getModuleByTree(...$getModuleTree("@rbxts/services"));
let mockServices: ReturnType<typeof mockOnRuntime<typeof import("@rbxts/services")>>;

jest.mock<typeof import("@rbxts/services")>(servicesModule, () => {
	const originalServices: typeof import("@rbxts/services") = jest.requireActual(servicesModule);
	const mockRunService = mockOnRuntime(jest, createMockInstance(originalServices.RunService));

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- jest module factory returns a typed proxy
	const mockServicesTable = setmetatable(
		{ RunService: mockRunService },
		{
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- index fallback over the services module
			__index: originalServices as never,
		},
	) as never;
	mockServices = mockServicesTable;
	return mockServicesTable;
});

const transportModule = getModuleByTree(...$getModuleTree("@lisachandra/constant/transport"));
let constantRemote = new MockRemoteEvent();
let editorRemote = new MockRemoteEvent();

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- MockRemoteEvent stands in for the real RemoteEvent
const asRemoteEvent = (event: MockRemoteEvent): RemoteEvent => event as unknown as RemoteEvent;

jest.mock<typeof import("@lisachandra/constant/transport")>(transportModule, () => {
	const originalTransport: typeof import("@lisachandra/constant/transport") =
		jest.requireActual(transportModule);

	originalTransport.getOrCreateReplicationEvent = () => asRemoteEvent(constantRemote);
	originalTransport.getOrCreateReplicatedEditorEvent = () => asRemoteEvent(editorRemote);

	return originalTransport;
});

function readPayload(payload: unknown): { name: string; serializedValue: number } {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- MockRemoteEvent delivers the payload this spec sent
	return payload as { name: string; serializedValue: number };
}

// jest-roblox does not hoist `jest.mock`: import the module under test after the factories register.
const {
	applyReplicationUpdate,
	configureAutomaticConstantReplication,
	ConstantStore,
	createConstantReplicationClient,
	createConstantReplicationServer,
	createConstantUpdatePayload,
}: typeof import("@lisachandra/constant") = import("@lisachandra/constant").expect();

describe("constant replication", () => {
	beforeEach(() => {
		constantRemote = new MockRemoteEvent();
		editorRemote = new MockRemoteEvent();
		mockServices.RunService.IsStudio.mockReturnValue(true);
		configureAutomaticConstantReplication();
	});

	afterEach(() => {
		constantRemote.Destroy();
		editorRemote.Destroy();
		mockServices.RunService.IsStudio.mockRestore();
	});

	describe("replication server", () => {
		it("should broadcastAll sends current state to all clients", () => {
			expect.hasAssertions();

			const store = new ConstantStore("client", {}, "src/client/constants.json", "game.A")
				.add("WALK_SPEED", 16)
				.add("DEBUG", false);

			const server = createConstantReplicationServer(store, {
				syncOnPlayerAdded: false,
			});

			const received: Array<{ name: string; serializedValue: unknown }> = [];
			const connection = constantRemote.OnClientEvent.Connect((payload) => {
				typeAssertIs<ConstantUpdatePayload>(payload);
				received.push({
					name: payload.name,
					serializedValue: payload.serializedValue,
				});
			});

			server.broadcastAll();

			expect(received.size()).toBe(2);

			const walkSpeed = received.find((r) => r.name === "WALK_SPEED");
			const debug = received.find((r) => r.name === "DEBUG");

			expect(walkSpeed?.serializedValue).toBe(16);
			expect(debug?.serializedValue).toBe(false);

			server.disconnect();
			connection.Disconnect();
			constantRemote.Destroy();
			editorRemote.Destroy();
		});

		it("should server editor registration includes default hotkey", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"server",
				{},
				"src/server/constants.json",
				"game.ServerA",
			).add("PART_SIZE", 6);

			const server = createConstantReplicationServer(store, {
				syncOnPlayerAdded: false,
			});

			let receivedRegistration: undefined | { action: string; keyCodeName?: string };
			const connection = editorRemote.OnClientEvent.Connect((payload) => {
				typeAssertIs<ReplicatedEditorRegistrationPayload>(payload);
				receivedRegistration = { action: payload.action, keyCodeName: payload.keyCodeName };
			});

			server.broadcastAll();

			expect(receivedRegistration?.action).toBe("register");
			expect(receivedRegistration?.keyCodeName).toBe("F8");

			server.disconnect();
			connection.Disconnect();
			constantRemote.Destroy();
			editorRemote.Destroy();
		});

		it("should does not broadcast updates for a different scope", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const server = createConstantReplicationServer(store, {
				canEdit: () => true,
				syncOnPlayerAdded: false,
			});

			let receivedCount = 0;
			const connection = constantRemote.OnClientEvent.Connect(() => {
				receivedCount++;
			});

			// Fire an update for server scope — should be ignored by this client-scoped server
			const payload = createConstantUpdatePayload(
				"server",
				"WALK_SPEED",
				24,
				16,
				"game.A",
				"src/server/constants.json",
			);
			constantRemote.FireServer(payload);

			task.wait(0.1);

			expect(store.build().WALK_SPEED).toBe(16);
			expect(receivedCount).toBe(0);

			server.disconnect();
			connection.Disconnect();
			constantRemote.Destroy();
			editorRemote.Destroy();
		});

		it("should rejects updates when canEdit returns false", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const server = createConstantReplicationServer(store, {
				canEdit: () => false,
				syncOnPlayerAdded: false,
			});

			let receivedCount = 0;
			const connection = constantRemote.OnClientEvent.Connect(() => {
				receivedCount++;
			});

			const payload = createConstantUpdatePayload(
				"client",
				"WALK_SPEED",
				24,
				16,
				"game.A",
				"src/client/constants.json",
			);
			constantRemote.FireServer(payload);

			task.wait(0.1);

			expect(store.build().WALK_SPEED).toBe(16);
			expect(receivedCount).toBe(0);

			server.disconnect();
			connection.Disconnect();
			constantRemote.Destroy();
			editorRemote.Destroy();
		});

		it("should approves updates when canEdit returns true", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const server = createConstantReplicationServer(store, {
				canEdit: () => true,
				syncOnPlayerAdded: false,
			});

			let receivedPayload: undefined | { name: string; serializedValue: unknown };
			const connection = constantRemote.OnClientEvent.Connect((payload) => {
				typeAssertIs<ConstantUpdatePayload>(payload);
				receivedPayload = {
					name: payload.name,
					serializedValue: payload.serializedValue,
				};
			});

			const payload = createConstantUpdatePayload(
				"client",
				"WALK_SPEED",
				24,
				16,
				"game.A",
				"src/client/constants.json",
			);
			constantRemote.FireServer(payload);

			task.wait(0.1);

			expect(store.build().WALK_SPEED).toBe(24);
			expect(receivedPayload?.name).toBe("WALK_SPEED");
			expect(receivedPayload?.serializedValue).toBe(24);

			server.disconnect();
			connection.Disconnect();
			constantRemote.Destroy();
			editorRemote.Destroy();
		});

		it("should authorize explicit server updates once with the target store", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);
			let calls = 0;
			let authorizedSourcePath: string | undefined;
			const server = createConstantReplicationServer(store, {
				canEdit: (_player, _request, constant) => {
					calls++;
					authorizedSourcePath = constant.getSourcePath();
					return true;
				},
				syncOnPlayerAdded: false,
			});
			let receivedCount = 0;
			const connection = constantRemote.OnClientEvent.Connect(() => {
				receivedCount++;
			});

			constantRemote.FireServer(
				createConstantUpdatePayload(
					"client",
					"WALK_SPEED",
					24,
					16,
					"game.A",
					"src/client/constants.json",
				),
			);

			expect(calls).toBe(1);
			expect(authorizedSourcePath).toBe("game.A");
			expect(store.build().WALK_SPEED).toBe(24);
			expect(receivedCount).toBe(1);

			server.disconnect();
			connection.Disconnect();
		});

		it("should disconnect prevents further updates", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const server = createConstantReplicationServer(store, {
				canEdit: () => true,
				syncOnPlayerAdded: false,
			});

			server.disconnect();

			const payload = createConstantUpdatePayload(
				"client",
				"WALK_SPEED",
				24,
				16,
				"game.A",
				"src/client/constants.json",
			);
			constantRemote.FireServer(payload);

			task.wait(0.1);

			expect(store.build().WALK_SPEED).toBe(16);

			constantRemote.Destroy();
			editorRemote.Destroy();
		});
	});

	describe("replication client", () => {
		it("should client requestUpdate sends update to server", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const client = createConstantReplicationClient(store);

			let serverReceived: undefined | { name: string; serializedValue: number };
			const serverConnection = constantRemote.OnServerEvent.Connect(
				(_player, payload: unknown) => {
					const p = readPayload(payload);
					serverReceived = { name: p.name, serializedValue: p.serializedValue };
				},
			);

			client.requestUpdate({
				name: "WALK_SPEED",
				persistPath: "src/client/constants.json",
				scope: "client",
				serializedDefault: 16,
				serializedValue: 30,
				sourcePath: "game.A",
			});

			task.wait(0.1);

			expect(serverReceived?.name).toBe("WALK_SPEED");
			expect(serverReceived?.serializedValue).toBe(30);

			client.disconnect();
			serverConnection.Disconnect();
			constantRemote.Destroy();
			editorRemote.Destroy();
		});

		it("should client requestSink publishes payloads", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const client = createConstantReplicationClient(store);

			const sink = client.createRequestSink();

			let receivedPayload: undefined | { name: string; serializedValue: number };
			const connection = constantRemote.OnServerEvent.Connect((_player, payload: unknown) => {
				const p = readPayload(payload);
				receivedPayload = { name: p.name, serializedValue: p.serializedValue };
			});

			sink.publish(
				createConstantUpdatePayload(
					"client",
					"WALK_SPEED",
					40,
					16,
					"game.A",
					"src/client/constants.json",
				),
			);

			task.wait(0.1);

			expect(receivedPayload?.name).toBe("WALK_SPEED");
			expect(receivedPayload?.serializedValue).toBe(40);

			client.disconnect();
			connection.Disconnect();
			constantRemote.Destroy();
			editorRemote.Destroy();
		});

		it("should drop client requests rejected by shared admission before firing", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);
			const client = createConstantReplicationClient(store);
			const requests = new Array<ConstantUpdatePayload>();
			const connection = constantRemote.OnServerEvent.Connect((_player, payload) => {
				if (typeIs(payload, "table") && "serializedValue" in payload) {
					// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- MockRemoteEvent delivers the request table
					requests.push(payload as ConstantUpdatePayload);
				}
			});

			client.requestUpdate(
				createConstantUpdatePayload(
					"client",
					"UNKNOWN",
					24,
					16,
					"game.A",
					"src/client/constants.json",
				),
			);
			client.requestUpdate(
				createConstantUpdatePayload(
					"client",
					"WALK_SPEED",
					24,
					16,
					"game.B",
					"src/client/constants.json",
				),
			);

			expect(requests.size()).toBe(0);

			client.requestUpdate(
				createConstantUpdatePayload(
					"client",
					"WALK_SPEED",
					24,
					16,
					"game.A",
					"src/client/constants.json",
				),
			);

			expect(requests.size()).toBe(1);
			expect(requests[0]?.name).toBe("WALK_SPEED");

			client.disconnect();
			connection.Disconnect();
		});

		it("should use shared identity match for client bootstrap synchronization", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("SPEED", 16);
			const client = createConstantReplicationClient(store);
			let bootstraps = 0;
			const connection = constantRemote.OnServerEvent.Connect((_player, payload) => {
				if (!typeIs(payload, "table")) {
					return;
				}

				// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- MockRemoteEvent delivers the registration table
				const registration = payload as Partial<ReplicatedEditorRegistrationPayload>;
				if (registration.action === "register") {
					bootstraps++;
				}
			});

			task.wait(0.1);
			const beforeMismatchWait = bootstraps;
			constantRemote.FireAllClients(
				createConstantUpdatePayload(
					"client",
					"SPEED",
					30,
					16,
					"game.B",
					"src/client/constants.json",
				),
			);
			task.wait(0.6);

			expect(bootstraps).toBeGreaterThan(beforeMismatchWait);

			constantRemote.FireAllClients(
				createConstantUpdatePayload(
					"client",
					"SPEED",
					30,
					16,
					"game.A",
					"src/client/constants.json",
				),
			);
			const afterMatch = bootstraps;
			task.wait(0.6);

			expect(bootstraps).toBe(afterMatch);

			client.disconnect();
			connection.Disconnect();
		});
	});

	describe("applyReplicationUpdate", () => {
		it("should applies valid typed updates to the store", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const result = applyReplicationUpdate(store, {
				name: "WALK_SPEED",
				persistPath: "src/client/constants.json",
				scope: "client",
				serializedDefault: 16,
				serializedValue: 24,
				sourcePath: "game.A",
			});

			expect(result).toBe(true);
			expect(store.build().WALK_SPEED).toBe(24);
		});

		it("should rejects updates for mismatched scope", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const result = applyReplicationUpdate(store, {
				name: "WALK_SPEED",
				persistPath: "src/client/constants.json",
				scope: "server",
				serializedDefault: 16,
				serializedValue: 24,
				sourcePath: "game.A",
			});

			expect(result).toBe(false);
			expect(store.build().WALK_SPEED).toBe(16);
		});

		it("should rejects updates for mismatched sourcePath", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const result = applyReplicationUpdate(store, {
				name: "WALK_SPEED",
				persistPath: "src/client/constants.json",
				scope: "client",
				serializedDefault: 16,
				serializedValue: 24,
				sourcePath: "game.B",
			});

			expect(result).toBe(false);
		});

		it("should reject updates for mismatched persistPath through shared admission", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const result = applyReplicationUpdate(store, {
				name: "WALK_SPEED",
				persistPath: "src/client/other.json",
				scope: "client",
				serializedDefault: 16,
				serializedValue: 24,
				sourcePath: "game.A",
			});

			expect(result).toBe(false);
			expect(store.build().WALK_SPEED).toBe(16);
		});

		it("should rejects updates for unknown constant name", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const result = applyReplicationUpdate(store, {
				name: "UNKNOWN",
				persistPath: "src/client/constants.json",
				scope: "client",
				serializedDefault: 16,
				serializedValue: 24,
				sourcePath: "game.A",
			});

			expect(result).toBe(false);
		});

		it("should rejects updates where serialized value does not match the constrains kind", () => {
			expect.hasAssertions();

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const result = applyReplicationUpdate(store, {
				name: "WALK_SPEED",
				persistPath: "src/client/constants.json",
				scope: "client",
				serializedDefault: 16,
				serializedValue: "not-a-number",
				sourcePath: "game.A",
			});

			expect(result).toBe(false);
			expect(store.build().WALK_SPEED).toBe(16);
		});
	});

	function createClientRegistration(sourcePath = "owned"): ReplicatedEditorRegistrationPayload {
		return {
			action: "register",
			definitions: [{ name: "SPEED", serializedCurrent: 24, serializedDefault: 16 }],
			id: `client:src/client/constants.json:${sourcePath}`,
			persistPath: "src/client/constants.json",
			scope: "client",
			sourcePath,
		};
	}

	describe("replication relay", () => {
		it("should authorize automatic relay updates once with the resolved mirrored store", () => {
			expect.hasAssertions();

			mockServices.RunService.IsServer.mockReturnValue(true);
			let calls = 0;
			let authorizedSourcePath: string | undefined;
			const updates = new Array<ConstantUpdatePayload>();
			const connection = constantRemote.OnClientEvent.Connect((payload) => {
				typeAssertIs<ConstantUpdatePayload>(payload);
				updates.push(payload);
			});
			configureAutomaticConstantReplication({
				canEdit: (_player, _request, constant) => {
					calls++;
					authorizedSourcePath = constant?.getSourcePath();
					return constant?.getSourcePath() === "owned";
				},
				canRegister: () => true,
			});
			constantRemote.FireServer(createClientRegistration());
			constantRemote.FireServer(
				createConstantUpdatePayload(
					"client",
					"SPEED",
					30,
					999,
					"owned",
					"src/client/constants.json",
				),
			);

			expect(calls).toBe(1);
			expect(authorizedSourcePath).toBe("owned");
			expect(updates[updates.size() - 1]?.serializedValue).toBe(30);

			connection.Disconnect();
			mockServices.RunService.IsServer.mockRestore();
		});

		it("should drop unauthorized automatic relay updates without broadcasting", () => {
			expect.hasAssertions();

			mockServices.RunService.IsServer.mockReturnValue(true);
			configureAutomaticConstantReplication({
				canEdit: () => false,
				canRegister: () => true,
			});
			const updates = new Array<ConstantUpdatePayload>();
			const connection = constantRemote.OnClientEvent.Connect((payload) => {
				typeAssertIs<ConstantUpdatePayload>(payload);
				updates.push(payload);
			});
			constantRemote.FireServer(createClientRegistration());
			const updatesAfterRegistration = updates.size();
			constantRemote.FireServer(
				createConstantUpdatePayload(
					"client",
					"SPEED",
					30,
					999,
					"owned",
					"src/client/constants.json",
				),
			);

			expect(updates.size()).toBe(updatesAfterRegistration);
			expect(updates[0]?.serializedValue).toBe(24);

			connection.Disconnect();
			mockServices.RunService.IsServer.mockRestore();
		});

		it("should not let retries or another player replace an authorized group", () => {
			expect.hasAssertions();

			mockServices.RunService.IsServer.mockReturnValue(true);
			configureAutomaticConstantReplication({ canEdit: () => true, canRegister: () => true });
			let registrations = 0;
			const updates = new Array<ConstantUpdatePayload>();
			editorRemote.OnClientEvent.Connect(() => {
				registrations++;
			});
			constantRemote.OnClientEvent.Connect((payload) => {
				typeAssertIs<ConstantUpdatePayload>(payload);
				updates.push(payload);
			});
			constantRemote.FireServer(createClientRegistration());
			constantRemote.FireServer(createClientRegistration());
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- distinct stand-in sender for ownership tests
			const otherPlayer = {} as Player;
			constantRemote.FireServerFrom(otherPlayer, createClientRegistration());
			constantRemote.FireServerFrom(
				otherPlayer,
				createConstantUpdatePayload(
					"client",
					"SPEED",
					99,
					999,
					"owned",
					"src/client/constants.json",
				),
			);
			constantRemote.FireServer(
				createConstantUpdatePayload(
					"client",
					"SPEED",
					30,
					999,
					"owned",
					"src/client/constants.json",
				),
			);

			expect(registrations).toBe(1);
			expect(updates.size()).toBe(2);
			expect(updates[1]?.serializedValue).toBe(30);
			expect(updates[1]?.serializedDefault).toBe(16);

			mockServices.RunService.IsServer.mockRestore();
		});

		it("should reject malformed registration values before asking for permission", () => {
			expect.hasAssertions();

			mockServices.RunService.IsServer.mockReturnValue(true);
			let permissionCalls = 0;
			configureAutomaticConstantReplication({
				canRegister: () => {
					permissionCalls++;
					return true;
				},
			});
			constantRemote.FireServer({
				...createClientRegistration(),
				definitions: [
					{
						name: "SPEED",
						serializedCurrent: { type: "Vector3", value: [1] },
						serializedDefault: 16,
					},
				],
			});
			constantRemote.FireServer({ ...createClientRegistration(), extra: "untrusted" });
			constantRemote.FireServer({
				...createClientRegistration(),
				definitions: [
					{ name: "SPEED", serializedCurrent: math.huge, serializedDefault: 16 },
				],
			});

			expect(permissionCalls).toBe(0);

			mockServices.RunService.IsServer.mockRestore();
		});

		it("should bound a player's update burst", () => {
			expect.hasAssertions();

			mockServices.RunService.IsServer.mockReturnValue(true);
			configureAutomaticConstantReplication({ canEdit: () => true, canRegister: () => true });
			let updates = 0;
			constantRemote.OnClientEvent.Connect(() => {
				updates++;
			});
			constantRemote.FireServer(createClientRegistration());
			for (let index = 0; index < 40; index++) {
				constantRemote.FireServer(
					createConstantUpdatePayload(
						"client",
						"SPEED",
						index,
						16,
						"owned",
						"src/client/constants.json",
					),
				);
			}

			expect(updates).toBe(30);

			mockServices.RunService.IsServer.mockRestore();
		});

		it("should not send editor or replication traffic outside Studio", () => {
			expect.hasAssertions();

			mockServices.RunService.IsStudio.mockReturnValue(false);
			mockServices.RunService.IsServer.mockReturnValue(true);
			configureAutomaticConstantReplication({ canEdit: () => true, canRegister: () => true });
			let traffic = 0;
			constantRemote.OnClientEvent.Connect(() => {
				traffic++;
			});
			constantRemote.OnServerEvent.Connect(() => {
				traffic++;
			});
			editorRemote.OnClientEvent.Connect(() => {
				traffic++;
			});
			const store = new ConstantStore("client", {}, "src/client/constants.json", "owned").add(
				"SPEED",
				16,
			);
			const server = createConstantReplicationServer(store);
			const client = createConstantReplicationClient(store);
			server.broadcastAll();
			client.requestUpdate(
				createConstantUpdatePayload(
					"client",
					"SPEED",
					30,
					16,
					"owned",
					"src/client/constants.json",
				),
			);

			expect(traffic).toBe(0);

			client.disconnect();
			server.disconnect();
			mockServices.RunService.IsServer.mockRestore();
		});

		it("should reject an unauthorized registration before creating or broadcasting a store", () => {
			expect.hasAssertions();

			mockServices.RunService.IsServer.mockReturnValue(true);
			let registrations = 0;
			let updates = 0;
			const editorConnection = editorRemote.OnClientEvent.Connect(() => {
				registrations++;
			});
			const updateConnection = constantRemote.OnClientEvent.Connect(() => {
				updates++;
			});
			configureAutomaticConstantReplication({ canEdit: () => false });
			constantRemote.FireServer({
				action: "register",
				definitions: [{ name: "SPEED", serializedCurrent: 24, serializedDefault: 16 }],
				id: "client:src/client/constants.json:denied",
				persistPath: "src/client/constants.json",
				scope: "client",
				sourcePath: "denied",
			});

			expect(registrations).toBe(0);
			expect(updates).toBe(0);

			editorConnection.Disconnect();
			updateConnection.Disconnect();
			constantRemote.Destroy();
			editorRemote.Destroy();
			mockServices.RunService.IsServer.mockRestore();
		});

		it("should relay receives client bootstrap and broadcasts editor registration", () => {
			expect.hasAssertions();

			mockServices.RunService.IsServer.mockReturnValue(true);

			let receivedRegistration: undefined | { action: string; keyCodeName?: string };
			const connection = editorRemote.OnClientEvent.Connect((payload) => {
				typeAssertIs<ReplicatedEditorRegistrationPayload>(payload);
				receivedRegistration = { action: payload.action, keyCodeName: payload.keyCodeName };
			});

			configureAutomaticConstantReplication({ canEdit: () => true, canRegister: () => true });

			const store = new ConstantStore(
				"client",
				{},
				"src/client/constants.json",
				"game.A",
			).add("WALK_SPEED", 16);

			const client = createConstantReplicationClient(store);

			task.wait(1);

			expect(receivedRegistration?.action).toBe("register");
			expect(receivedRegistration?.keyCodeName).toBeUndefined();

			client.disconnect();
			connection.Disconnect();
			constantRemote.Destroy();
			editorRemote.Destroy();

			mockServices.RunService.IsServer.mockRestore();
		});
	});
});
