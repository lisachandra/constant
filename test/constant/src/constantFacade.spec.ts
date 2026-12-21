import { createMockInstance, getModuleByTree, mockOnRuntime } from "@lisachandra/test/utils";
import { describe, expect, it, jest } from "@rbxts/jest-globals";

const servicesModule = getModuleByTree(...$getModuleTree("@rbxts/services"));
let mockServices!: ReturnType<typeof mockOnRuntime<typeof import("@rbxts/services")>>;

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

// jest-roblox does not hoist `jest.mock`: import the module under test after the factories register.
const constantApi: typeof import("@lisachandra/constant") =
	import("@lisachandra/constant").expect();
const { configureConstant, Constant } = constantApi;
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- inspect the public module namespace table
const constantNamespace = constantApi as unknown as Record<string, unknown>;

mockServices.RunService.IsClient.mockReturnValue(true);
configureConstant("src/client/constants.json", {});
mockServices.RunService.IsClient.mockReturnValue(false);
configureConstant("src/server/constants.json", {});

describe("constant facade", () => {
	it("should resolve configured scope and persist path from the runtime", () => {
		expect.hasAssertions();

		mockServices.RunService.IsClient.mockReturnValue(true);
		const client = new Constant().add("WALK_SPEED", 16);

		expect(client.getScope()).toBe("client");
		expect(client.getPersistPath()).toBe("src/client/constants.json");

		mockServices.RunService.IsClient.mockReturnValue(false);
		const server = new Constant().add("PART_SIZE", 6);

		expect(server.getScope()).toBe("server");
		expect(server.getPersistPath()).toBe("src/server/constants.json");
	});

	it("should reject invalid scope, persist path, and source path at the facade", () => {
		expect.hasAssertions();

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deliberately invalid scope for validation
		const invalidScope = "invalid" as never;

		expect(() =>
			new Constant("game.BadScope", {
				persistPath: "src/client/constants.json",
				scope: invalidScope,
			}).getScope(),
		).toThrow("Invalid constant scope");

		expect(() =>
			new Constant("game.BadPath", { persistPath: "", scope: "client" }).getScope(),
		).toThrow("persistPath");

		expect(() =>
			new Constant("game.BadPath", {
				persistPath: "x".rep(513),
				scope: "client",
			}).getScope(),
		).toThrow("persistPath");

		expect(() =>
			new Constant("", {
				persistPath: "src/client/constants.json",
				scope: "client",
			}).getScope(),
		).toThrow("sourcePath");

		expect(() =>
			new Constant(string.char(255), {
				persistPath: "src/client/constants.json",
				scope: "client",
			}).getScope(),
		).toThrow("sourcePath");
	});

	it("should match replication targets only when scope, source, and persist path agree", () => {
		expect.hasAssertions();

		const client = new Constant("game.Target", {
			persistPath: "src/client/constants.json",
			scope: "client",
		}).add("WALK_SPEED", 16);

		expect(
			client.matchesTarget({
				persistPath: "src/client/constants.json",
				scope: "client",
				sourcePath: "game.Target",
			}),
		).toBe(true);

		expect(
			client.matchesTarget({
				persistPath: "src/client/constants.json",
				scope: "server",
				sourcePath: "game.Target",
			}),
		).toBe(false);
		expect(
			client.matchesTarget({
				persistPath: "src/client/constants.json",
				scope: "client",
				sourcePath: "game.Other",
			}),
		).toBe(false);
		expect(
			client.matchesTarget({
				persistPath: "src/other/constants.json",
				scope: "client",
				sourcePath: "game.Target",
			}),
		).toBe(false);
	});

	it("should not expose ConstantStore from the public package entry", () => {
		expect.hasAssertions();

		expect(constantNamespace.ConstantStore).toBeUndefined();
		expect(constantNamespace.Constant).toBeDefined();
		expect(constantNamespace.configureConstant).toBeDefined();
	});
});
