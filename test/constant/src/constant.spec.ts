import {
	configureConstant,
	connectBindableTransport,
	Constant,
	createBindableEventSink,
	createConstantUpdatePayload,
	deriveConstantSourceKey,
	deserializeConstant,
	serializeConstant,
	serializedEquals,
} from "@lisachandra/constant";
import type {
	ConstantDefinition,
	ConstantUpdatePayload,
	PersistedConstantGroup,
	SupportedPrimitive,
} from "@lisachandra/constant";
import { describe, expect, it } from "@rbxts/jest-globals";
import { RunService } from "@rbxts/services";

type Equal<A, B> =
	// oxlint-disable-next-line no-unnecessary-type-parameters -- the equality trick needs the type parameter to appear once in the signature
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type ExpectType<T extends true> = T;

const activePersistPath = RunService.IsClient()
	? "src/client/constants.json"
	: "src/server/constants.json";
configureConstant(activePersistPath, {});
const _builtForTypeTest = new Constant().add("WALK_SPEED", 16).add("DEBUG_RAYCASTS", false).build();
type _BuildTypeCheck = ExpectType<Equal<typeof _builtForTypeTest.WALK_SPEED, number>>;
type _BuildTypeCheck2 = ExpectType<Equal<typeof _builtForTypeTest.DEBUG_RAYCASTS, boolean>>;
const _snapshotReadonlyCheck: ExpectType<
	Equal<
		Pick<ConstantDefinition, "currentValue" | "hasLiveOverride">,
		{
			readonly currentValue: SupportedPrimitive;
			readonly hasLiveOverride: boolean;
		}
	>
> = true;
type _NoSourcePathSetter = ExpectType<
	Equal<"setSourcePath" extends keyof Constant ? true : false, false>
>;

const CLIENT_PERSIST_PATH = "src/client/constants.json";

function createClientGroup<T extends object = object>(
	key: string,
	persisted: PersistedConstantGroup = {},
): Constant<T> {
	return new Constant<T>(key, {
		persisted,
		persistPath: CLIENT_PERSIST_PATH,
		scope: "client",
	});
}

describe("constant", () => {
	it("should build returns script defaults when no persisted data exists", () => {
		expect.hasAssertions();

		const constants = new Constant().add("WALK_SPEED", 16).add("DEBUG", false).build();

		expect(constants.WALK_SPEED).toBe(16);
		expect(constants.DEBUG).toBe(false);
	});

	it("should constant uses configured scope and persist path", () => {
		expect.hasAssertions();

		const constants = new Constant().add("WALK_SPEED", 16);

		expect(constants.getScope()).toBe(RunService.IsClient() ? "client" : "server");
		expect(constants.getPersistPath()).toBe(activePersistPath);
	});

	it("should constant keep its constructor sourcePath identity immutable", () => {
		expect.hasAssertions();

		const constants = createClientGroup("game.TestScript").add("WALK_SPEED", 16);

		expect(constants.getSourcePath()).toBe("game.TestScript");
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- probes a removed public member at runtime
		expect((constants as unknown as Record<string, unknown>).setSourcePath).toBeUndefined();
	});

	it("should group can seed persisted values and defaults through the facade", () => {
		expect.hasAssertions();

		const persisted: PersistedConstantGroup = {
			_defaults: { WALK_SPEED: 16 },
			WALK_SPEED: 24,
		};

		const constants = createClientGroup("game.TestScript", persisted).add("WALK_SPEED", 16);
		const built = constants.build();
		const definition = constants.getDefinitions().get("WALK_SPEED");

		expect(built.WALK_SPEED).toBe(24);
		expect(definition?.hasPersistedValue).toBe(true);
		expect(definition?.defaultDrifted).toBe(false);
	});

	it("should group marks changed defaults as drifted", () => {
		expect.hasAssertions();

		const persisted: PersistedConstantGroup = {
			_defaults: { WALK_SPEED: 16 },
			WALK_SPEED: 24,
		};

		const constants = createClientGroup("game.TestScript", persisted).add("WALK_SPEED", 20);
		const definition = constants.getDefinitions().get("WALK_SPEED");

		expect(definition?.currentValue).toBe(24);
		expect(definition?.defaultDrifted).toBe(true);
	});

	it("should group adopts new defaults when persisted value still matches the old default", () => {
		expect.hasAssertions();

		const persisted: PersistedConstantGroup = {
			_defaults: { WALK_SPEED: 16 },
			WALK_SPEED: 16,
		};

		const constants = createClientGroup("game.TestScript", persisted).add("WALK_SPEED", 20);
		const definition = constants.getDefinitions().get("WALK_SPEED");

		expect(constants.build().WALK_SPEED).toBe(20);
		expect(definition?.persistedValue).toBe(20);
		expect(definition?.defaultDrifted).toBe(true);
	});

	it("should reapplyDefault promotes the current script default as a live override", () => {
		expect.hasAssertions();

		const persisted: PersistedConstantGroup = {
			_defaults: { WALK_SPEED: 16 },
			WALK_SPEED: 24,
		};

		const constants = createClientGroup("game.TestScript", persisted).add("WALK_SPEED", 20);
		constants.reapplyDefault("WALK_SPEED");
		const definition = constants.getDefinitions().get("WALK_SPEED");

		expect(constants.build().WALK_SPEED).toBe(20);
		expect(definition?.hasLiveOverride).toBe(true);

		constants.resetValue("WALK_SPEED");

		expect(constants.build().WALK_SPEED).toBe(24);
	});

	it("should reapplyDriftedDefaults updates only drifted constants", () => {
		expect.hasAssertions();

		const persisted: PersistedConstantGroup = {
			_defaults: { DEBUG: false, WALK_SPEED: 16 },
			DEBUG: false,
			WALK_SPEED: 16,
		};

		const constants = createClientGroup("game.TestScript", persisted)
			.add("WALK_SPEED", 20)
			.add("DEBUG", false);

		expect(constants.reapplyDriftedDefaults()).toEqual(["WALK_SPEED"]);
		expect(constants.build().WALK_SPEED).toBe(20);
		expect(constants.build().DEBUG).toBe(false);
		expect(constants.getDefinitions().get("WALK_SPEED")?.hasLiveOverride).toBe(true);
		expect(constants.getDefinitions().get("DEBUG")?.hasLiveOverride).toBe(false);
	});

	it("should live updates override persisted values until reset and notify subscribers", () => {
		expect.hasAssertions();

		const persisted: PersistedConstantGroup = {
			_defaults: { WALK_SPEED: 16 },
			WALK_SPEED: 24,
		};

		const constants = createClientGroup("game.TestScript", persisted).add("WALK_SPEED", 16);
		const observed = new Array<number>();
		const unsubscribe = constants.subscribe((values) => {
			observed.push(values.WALK_SPEED);
		});

		constants.updateValue("WALK_SPEED", 32);

		expect(constants.build().WALK_SPEED).toBe(32);
		expect(observed).toEqual([32]);

		constants.resetValue("WALK_SPEED");

		expect(constants.build().WALK_SPEED).toBe(24);
		expect(observed).toEqual([32, 24]);

		unsubscribe();
	});

	it("should spread to a frozen definition snapshot without exposing store state", () => {
		expect.hasAssertions();

		const constants = createClientGroup("game.Snapshot").add("WALK_SPEED", 16);
		const before = constants.getDefinitions().get("WALK_SPEED");

		expect(before).toBeDefined();
		expect(table.isfrozen(before!)).toBe(true);
		expect(before?.currentValue).toBe(16);

		constants.updateValue("WALK_SPEED", 24);
		const after = constants.getDefinitions().get("WALK_SPEED");

		expect(before?.currentValue).toBe(16);
		expect(after?.currentValue).toBe(24);
		expect(table.isfrozen(after!)).toBe(true);
	});

	it("should build returns a fresh frozen snapshot, not the store's live values", () => {
		expect.hasAssertions();

		const constants = createClientGroup("game.TestScript").add("WALK_SPEED", 16);

		expect(constants.build()).never.toBe(constants.build());
		expect(table.isfrozen(constants.build())).toBe(true);
	});

	it("should return a fresh definition name list that cannot mutate the store", () => {
		expect.hasAssertions();

		const constants = createClientGroup("game.Names").add("WALK_SPEED", 16);
		const names = constants.getDefinitionNames();
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- verify callers cannot mutate internal names
		(names as Array<string>).push("INTRUDER");

		expect(constants.getDefinitionNames()).toEqual(["WALK_SPEED"]);
	});

	it("should snapshot includes current values and defaults", () => {
		expect.hasAssertions();

		const serverConstant = new Constant().add("WALK_SPEED", 16).add("DEBUG", false);

		serverConstant.updateValue("WALK_SPEED", 30);
		const snapshot = serverConstant.getPersistedSnapshot();

		expect(snapshot.WALK_SPEED).toBe(30);
		expect(snapshot._defaults?.WALK_SPEED).toBe(16);
		expect(snapshot.DEBUG).toBe(false);
		expect(snapshot._defaults?.DEBUG).toBe(false);
	});

	it("should duplicate constant definitions throw within the same source path", () => {
		expect.hasAssertions();

		const clientConstant = new Constant().add("WALK_SPEED", 16);

		expect(() => clientConstant.add("WALK_SPEED", 20)).toThrow("Duplicate constant definition");
	});
});

describe("explicit source key", () => {
	it("should use the explicit key instead of the call-stack source", () => {
		expect.hasAssertions();

		const explicit = new Constant("ReplicatedStorage.TS.shared.constants.arena").add(
			"BALL_RADIUS",
			3.25,
		);
		const implicit = new Constant().add("BALL_RADIUS", 3.25);

		expect(explicit.getDefinitions().size()).toBe(1);
		expect(implicit.getDefinitions().size()).toBe(1);
	});

	it("should keep two explicitly keyed groups independent even when the stack collapses", () => {
		expect.hasAssertions();

		/*
		 * This is the bundled case: caller identity is gone, so only the explicit key separates
		 * the groups. Both declare the same name; neither group may see the other's definition.
		 */
		const arena = new Constant("key.arena").add("MS_PER_SECOND", 1000);
		const codec = new Constant("key.codec").add("MS_PER_SECOND", 1000);

		expect(arena.getDefinitions().size()).toBe(1);
		expect(codec.getDefinitions().size()).toBe(1);
		expect(arena.getDefinitions().has("MS_PER_SECOND")).toBe(true);
		expect(codec.getDefinitions().has("MS_PER_SECOND")).toBe(true);
	});

	it("should still reject a duplicate name within one explicitly keyed group", () => {
		expect.hasAssertions();

		const group = new Constant("key.single").add("MS_PER_SECOND", 1000);

		expect(() => group.add("MS_PER_SECOND", 2000)).toThrow("Duplicate constant definition");
	});
});

describe("deriveConstantSourceKey", () => {
	it("should be deterministic for the same input and salt", () => {
		expect.hasAssertions();

		const first = deriveConstantSourceKey("ReplicatedStorage.TS.shared.constants.arena");
		const second = deriveConstantSourceKey("ReplicatedStorage.TS.shared.constants.arena");

		expect(first).toBe(second);
		expect(first.size()).toBe(8);
	});

	it("should give different keys to different modules", () => {
		expect.hasAssertions();

		const arena = deriveConstantSourceKey("ReplicatedStorage.TS.shared.constants.arena");
		const audio = deriveConstantSourceKey(
			"ReplicatedStorage.TS.client.systems.audio.vehicleAudio",
		);

		expect(arena).never.toBe(audio);
	});

	it("should change every key when the salt changes", () => {
		expect.hasAssertions();

		const unsalted = deriveConstantSourceKey("ReplicatedStorage.TS.shared.constants.arena");
		const salted = deriveConstantSourceKey("ReplicatedStorage.TS.shared.constants.arena", "v1");

		expect(unsalted).never.toBe(salted);
	});

	it("should not contain the readable path", () => {
		expect.hasAssertions();

		const key = deriveConstantSourceKey("ReplicatedStorage.TS.shared.constants.arena");

		expect(key.find("constants")[0]).toBeUndefined();
		expect(key.find("arena")[0]).toBeUndefined();
	});

	it("should produce a usable persisted key that resolves to its own group", () => {
		expect.hasAssertions();

		const key = deriveConstantSourceKey("ReplicatedStorage.TS.shared.constants.arena");
		const group = new Constant(key).add("BALL_RADIUS", 3.25);

		expect(group.getPersistPath()).toBe(activePersistPath);
		expect(group.getDefinitions().has("BALL_RADIUS")).toBe(true);
	});
});

describe("serialization", () => {
	it("should round-trips Color3 values", () => {
		expect.hasAssertions();

		const value = Color3.fromRGB(255, 128, 64);
		const serialized = serializeConstant(value);
		const restored = deserializeConstant(serialized, Color3.fromRGB(0, 0, 0));

		expect(typeIs(restored, "Color3")).toBe(true);

		if (typeIs(restored, "Color3")) {
			expect(restored.R).toBe(value.R);
			expect(restored.G).toBe(value.G);
			expect(restored.B).toBe(value.B);
		}
	});

	it("should round-trips Vector3 values", () => {
		expect.hasAssertions();

		const value = new Vector3(1, 2, 3);
		const serialized = serializeConstant(value);
		const restored = deserializeConstant(serialized, new Vector3());

		expect(restored).toEqual(value);
	});

	it("should round-trips CFrame values", () => {
		expect.hasAssertions();

		const value = new CFrame(1, 2, 3).mul(CFrame.Angles(0.1, 0.2, 0.3));
		const serialized = serializeConstant(value);
		const restored = deserializeConstant(serialized, new CFrame());

		expect(typeIs(restored, "CFrame")).toBe(true);

		if (typeIs(restored, "CFrame")) {
			expect(serializedEquals(serializeConstant(restored), serialized)).toBe(true);
		}
	});

	it("should round-trips EnumItem values", () => {
		expect.hasAssertions();

		const value = Enum.Material.Neon;
		const serialized = serializeConstant(value);
		const restored = deserializeConstant(serialized, Enum.Material.Plastic);

		expect(restored).toBe(Enum.Material.Neon);
	});

	it("should creates bridge payloads from runtime values", () => {
		expect.hasAssertions();

		const payload = createConstantUpdatePayload(
			"client",
			"WALK_SPEED",
			16,
			12,
			"game.TestScript",
			"src/client/constants.json",
		);

		expect(payload.scope).toBe("client");
		expect(payload.name).toBe("WALK_SPEED");
		expect(payload.serializedValue).toBe(16);
		expect(payload.serializedDefault).toBe(12);
		expect(payload.sourcePath).toBe("game.TestScript");
		expect(payload.persistPath).toBe("src/client/constants.json");
	});

	it("should bindable event sinks publish payloads", () => {
		expect.hasAssertions();

		const event = new Instance("BindableEvent");
		let receivedName = "";
		let receivedValue = -1;
		const connection = connectBindableTransport((payload: ConstantUpdatePayload) => {
			receivedName = payload.name;
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- this spec publishes a numeric serialized value
			receivedValue = payload.serializedValue as number;
		}, event);

		createBindableEventSink(event).publish(
			createConstantUpdatePayload("client", "WALK_SPEED", 16, 12, "game.TestScript"),
		);

		// BindableEvent handlers are deferred to the next resumption point.
		task.wait();

		expect(receivedName).toBe("WALK_SPEED");
		expect(receivedValue).toBe(16);

		connection.Disconnect();
	});
});
