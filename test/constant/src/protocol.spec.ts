import {
	CONSTANT_TRANSPORT_EVENT_NAME,
	createConstantUpdatePayload,
	deserializeConstant,
	getOrCreateTransportEvent,
	inferKind,
	isBoundedConstantUpdate,
	isBoundedRegistration,
	isConstantUpdatePayload,
	parseConstantRegistrationPayload,
	parseConstantUpdatePayload,
	serializeConstant,
	serializedEquals,
} from "@lisachandra/constant-protocol";
import type {
	ConstantUpdatePayload,
	ReplicatedEditorRegistrationPayload,
	SupportedPrimitive,
} from "@lisachandra/constant-protocol";
import { describe, expect, it } from "@rbxts/jest-globals";

function createValidRegistration(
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

describe("constant protocol", () => {
	it("should event name matches the runtime bridge contract", () => {
		expect.hasAssertions();

		expect(CONSTANT_TRANSPORT_EVENT_NAME).toBe("Constant");
	});

	it("should get-or-create returns the same BindableEvent on repeat calls", () => {
		expect.hasAssertions();

		const parent = new Instance("Folder");

		expect(getOrCreateTransportEvent(parent)).toBe(getOrCreateTransportEvent(parent));
		expect(parent.FindFirstChild(CONSTANT_TRANSPORT_EVENT_NAME)?.IsA("BindableEvent")).toBe(
			true,
		);
	});

	it("should guard accepts valid payloads and rejects malformed ones", () => {
		expect.hasAssertions();

		const valid: ConstantUpdatePayload = {
			name: "WALK_SPEED",
			persistPath: "src/client/constants.json",
			scope: "client",
			serializedDefault: 16,
			serializedValue: 16,
			sourcePath: "game.TestScript",
		};

		expect(isConstantUpdatePayload(valid)).toBe(true);
		expect(
			isConstantUpdatePayload({
				name: "WALK_SPEED",
				scope: "client",
				sourcePath: "game.TestScript",
			}),
		).toBe(false);
		expect(isConstantUpdatePayload(undefined)).toBe(false);
		expect(isConstantUpdatePayload("nope")).toBe(false);
	});

	it("should construct and round-trip wire payloads for every supported kind", () => {
		expect.hasAssertions();

		const values: Array<SupportedPrimitive> = [
			16,
			true,
			"fast",
			new Color3(1, 2, 3),
			new Vector3(1, 2, 3),
			new CFrame(1, 2, 3),
			Enum.KeyCode.F8,
		];
		for (const value of values) {
			const payload = createConstantUpdatePayload(
				"server",
				"VALUE",
				value,
				value,
				"src/test.ts",
				"src/server/constants.json",
			);

			expect(payload.scope).toBe("server");
			expect(payload.persistPath).toBe("src/server/constants.json");
			expect(parseConstantUpdatePayload(payload)).toBeDefined();
			expect(serializedEquals(payload.serializedValue, serializeConstant(value))).toBe(true);
			expect(serializedEquals(payload.serializedDefault, serializeConstant(value))).toBe(
				true,
			);
			expect(inferKind(deserializeConstant(payload.serializedValue, value))).toBe(
				inferKind(value),
			);
		}

		const undefinedPayload = createConstantUpdatePayload(
			"client",
			"VALUE",
			undefined,
			undefined,
			"src/test.ts",
		);

		expect(undefinedPayload.serializedValue).toBeUndefined();
		expect(undefinedPayload.serializedDefault).toBeUndefined();
		expect(inferKind(undefined)).toBe("undefined");
	});

	it("should reject malformed, out-of-bounds, and inconsistent update payloads", () => {
		expect.hasAssertions();

		const valid = createConstantUpdatePayload(
			"client",
			"WALK_SPEED",
			24,
			16,
			"src/client/test.ts",
			"src/client/constants.json",
		);

		expect(parseConstantUpdatePayload(valid)).toBeDefined();
		expect(parseConstantUpdatePayload({ ...valid, extra: "untrusted" })).toBeUndefined();
		expect(parseConstantUpdatePayload({ name: "WALK_SPEED", scope: "client" })).toBeUndefined();
		expect(
			parseConstantUpdatePayload({
				...valid,
				serializedValue: { type: "Vector3", value: [1] },
			}),
		).toBeUndefined();
		expect(
			parseConstantUpdatePayload({ ...valid, serializedValue: math.huge }),
		).toBeUndefined();
		expect(parseConstantUpdatePayload({ ...valid, name: "x".rep(513) })).toBeUndefined();
		expect(
			parseConstantUpdatePayload({ ...valid, serializedValue: "x".rep(4097) }),
		).toBeUndefined();
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately invalid scope
		expect(parseConstantUpdatePayload({ ...valid, scope: "invalid" as never })).toBeUndefined();
		expect(isBoundedConstantUpdate(valid)).toBe(true);
	});

	it("should reject malformed, over-limit, and inconsistent registration payloads", () => {
		expect.hasAssertions();

		const valid = createValidRegistration();

		expect(parseConstantRegistrationPayload(valid)).toBeDefined();
		expect(parseConstantRegistrationPayload({ ...valid, extra: "untrusted" })).toBeUndefined();
		expect(
			parseConstantRegistrationPayload({
				...valid,
				id: "server:src/client/constants.json:src/client/test.ts",
				scope: "server",
			}),
		).toBeDefined();
		expect(
			parseConstantRegistrationPayload({
				...valid,
				definitions: [
					{ name: "SPEED", serializedCurrent: 24, serializedDefault: 16 },
					{ name: "SPEED", serializedCurrent: 25, serializedDefault: 16 },
				],
			}),
		).toBeUndefined();
		expect(
			parseConstantRegistrationPayload({
				...valid,
				definitions: [{ name: "SPEED", serializedCurrent: 24, serializedDefault: "16" }],
			}),
		).toBeUndefined();
		expect(
			parseConstantRegistrationPayload({
				...valid,
				definitions: [
					{
						name: "SPEED",
						serializedCurrent: { type: "Vector3", value: [1] },
						serializedDefault: 16,
					},
				],
			}),
		).toBeUndefined();
		expect(
			parseConstantRegistrationPayload({ ...valid, persistMode: "invalid" }),
		).toBeUndefined();
		expect(parseConstantRegistrationPayload({ ...valid, title: "x".rep(513) })).toBeUndefined();
		expect(
			parseConstantRegistrationPayload({
				...valid,
				definitions: new Array<{
					name: string;
					serializedCurrent: number;
					serializedDefault: number;
				}>(),
			}),
		).toBeUndefined();

		const manyDefinitions = new Array<{
			name: string;
			serializedCurrent: number;
			serializedDefault: number;
		}>();
		for (let index = 0; index <= 128; index++) {
			manyDefinitions.push({
				name: `VALUE_${index}`,
				serializedCurrent: index,
				serializedDefault: index,
			});
		}

		expect(
			parseConstantRegistrationPayload({ ...valid, definitions: manyDefinitions }),
		).toBeUndefined();
		expect(isBoundedRegistration(valid)).toBe(true);
	});
});
