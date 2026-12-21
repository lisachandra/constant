import { Players } from "@rbxts/services";

import { createConstantUpdatePayload } from "./bridge";
import type { ConstantUpdateSink } from "./bridge";
import type { Constant } from "./facade";
import { isConstantServerRuntime, isConstantStudioRuntime } from "./facadeGuards";
import { createEditorId } from "./registration";
import {
	admitReplicationMessage,
	getReplicationStoreKey,
	parseReplicationMessage,
} from "./replicationAdmission";
import type { ReplicationAdmission, ReplicationPolicy } from "./replicationAdmission";
import {
	createReplicationClientTransport,
	createReplicationServerTransport,
} from "./replicationTransport";
import type {
	ReplicationClientTransport,
	ReplicationServerTransport,
} from "./replicationTransport";
import { serializeConstant } from "./serialize";
import { createBindableEventSink } from "./transport";
import type {
	ReplicatedEditorDefinitionPayload,
	ReplicatedEditorRegistrationPayload,
} from "./transport";
import type { ConstantUpdatePayload } from "./types";

export interface ConstantReplicatedEditorOptions {
	keyCode?: Enum.KeyCode;
	title?: string;
}

export interface AutomaticConstantReplicationOptions {
	/** Authorization for a validated update; called once after the target facade is resolved. */
	canEdit?: (player: Player, request: ConstantReplicationRequest, constant?: Constant) => boolean;
	/** Explicit permission to accept a client-authored group; omitted means deny. */
	canRegister?: (player: Player, registration: ReplicatedEditorRegistrationPayload) => boolean;
	editor?: ConstantReplicatedEditorOptions;
}

export type ConstantReplicationRequest = ConstantUpdatePayload;
export type ConstantReplicationUpdate = ConstantUpdatePayload;

export interface ConstantReplicationServerOptions<T extends object = object> {
	canEdit?: (
		player: Player,
		request: ConstantReplicationRequest,
		constant: Constant<T>,
	) => boolean;
	editor?: ConstantReplicatedEditorOptions;
	onApprovedUpdate?: (
		player: Player,
		update: ConstantReplicationUpdate,
		constant: Constant<T>,
	) => void;
	syncOnPlayerAdded?: boolean;
}

export interface ConstantReplicationServer {
	broadcastAll(player?: Player): void;
	disconnect(): void;
}

export interface ConstantReplicationClient {
	createRequestSink(): ConstantUpdateSink;
	disconnect(): void;
	requestUpdate(request: ConstantReplicationRequest): void;
}

// Compatibility aliases during the migration.
export type ConstantReplicationServerHandle = ConstantReplicationServer;
export type ConstantReplicationClientHandle = ConstantReplicationClient;

type RegistrationAdmission = Extract<ReplicationAdmission, { allowed: true; kind: "registration" }>;

interface RequestBudget {
	count: number;
	start: number;
}

interface ServerAdapterConfig {
	readonly allowRegistration: boolean;
	readonly broadcastConstant?: Constant;
	readonly budgets?: Map<Player, RequestBudget>;
	readonly canClaimMirror?: (player: Player, storageKey: string) => boolean;
	readonly editor?: ConstantReplicatedEditorOptions;
	readonly onApprovedUpdate?: (
		player: Player,
		approved: ConstantUpdatePayload,
		constant: Constant,
	) => void;
	readonly onPlayerRemoved?: (player: Player) => void;
	readonly onRegistrationAccepted?: (player: Player, admission: RegistrationAdmission) => void;
	readonly policy: ReplicationPolicy;
	readonly publishInitialSnapshot?: boolean;
	readonly resolveTarget: (
		player: Player,
		request: ConstantUpdatePayload,
	) => Constant | undefined;
	readonly syncOnPlayerAdded?: boolean;
	readonly transport?: ReplicationServerTransport;
}

let automaticPolicy: ReplicationPolicy = {};
let automaticServerAdapter: undefined | ConstantReplicationServer;
const automaticClientStores = new Map<Player, Map<string, Constant>>();
const automaticClientOwners = new Map<string, Player>();
const automaticRequestBudgets = new Map<Player, RequestBudget>();

function normalizePolicy(options: AutomaticConstantReplicationOptions): ReplicationPolicy {
	return {
		canEdit: options.canEdit,
		canRegister: options.canRegister,
		editor: options.editor,
	};
}

function admitRequest(player: Player, budgets: Map<Player, RequestBudget>): boolean {
	const now = os.clock();
	let budget = budgets.get(player);
	if (!budget || now - budget.start >= 1) {
		budget = { count: 0, start: now };
		budgets.set(player, budget);
	}

	budget.count++;
	return budget.count <= 30;
}

function publishConstantSnapshot<T extends object>(
	constant: Constant<T>,
	transport?: ReplicationServerTransport,
): void {
	const sink = createBindableEventSink();
	for (const [name, definition] of constant.getDefinitions()) {
		const payload = createConstantUpdatePayload(
			constant.getScope(),
			name,
			definition.currentValue,
			definition.defaultValue,
			constant.getSourcePath(),
			constant.getPersistPath(),
		);
		sink.publish(payload);
		transport?.sendUpdate(payload);
	}
}

function createServerAdapter(config: ServerAdapterConfig): ConstantReplicationServer {
	const transport = config.transport ?? createReplicationServerTransport();
	const budgets = config.budgets ?? new Map<Player, RequestBudget>();
	const persistSink = createBindableEventSink();
	let disconnected = false;

	const broadcastAll = (player?: Player): void => {
		const constant = config.broadcastConstant;
		if (constant === undefined) {
			return;
		}

		transport.sendRegistration(
			createReplicatedEditorRegistrationPayload(constant, config.editor),
			player,
		);
		for (const [name, definition] of constant.getDefinitions()) {
			transport.sendUpdate(
				createConstantUpdatePayload(
					constant.getScope(),
					name,
					definition.currentValue,
					definition.defaultValue,
					constant.getSourcePath(),
					constant.getPersistPath(),
				),
				player,
			);
		}

		if (player === undefined) {
			publishConstantSnapshot(constant);
		}
	};

	const unsubscribe = transport.onRequest((player, rawPayload) => {
		if (disconnected || !admitRequest(player, budgets)) {
			return;
		}

		const message = parseReplicationMessage(rawPayload);
		if (message === undefined) {
			return;
		}

		const admission = admitReplicationMessage({
			allowRegistration: config.allowRegistration,
			canClaimMirror: config.canClaimMirror,
			message,
			player,
			policy: config.policy,
			resolveTarget: (request) => config.resolveTarget(player, request),
		});
		if (!admission.allowed) {
			return;
		}

		if (admission.kind === "update") {
			admission.commit();
			persistSink.publish(admission.approved);
			config.onApprovedUpdate?.(player, admission.approved, admission.constant);
			transport.sendUpdate(admission.approved);
			return;
		}

		config.onRegistrationAccepted?.(player, admission);
		transport.sendRegistration(admission.registration);
		publishConstantSnapshot(admission.mirror, transport);
	});

	const budgetCleanup = Players.PlayerRemoving.Connect((player) => {
		budgets.delete(player);
		config.onPlayerRemoved?.(player);
	});

	const playerConnection =
		config.broadcastConstant !== undefined && (config.syncOnPlayerAdded ?? true)
			? Players.PlayerAdded.Connect((player) => {
					broadcastAll(player);
				})
			: undefined;

	if (config.broadcastConstant !== undefined && config.publishInitialSnapshot === true) {
		publishConstantSnapshot(config.broadcastConstant);
	}

	return {
		broadcastAll(player) {
			if (!disconnected) {
				broadcastAll(player);
			}
		},
		disconnect() {
			if (disconnected) {
				return;
			}

			disconnected = true;
			unsubscribe();
			budgetCleanup.Disconnect();
			playerConnection?.Disconnect();
			budgets.clear();
		},
	};
}

function ensureAutomaticReplicationServer(): void {
	if (automaticServerAdapter !== undefined) {
		return;
	}

	if (!isConstantServerRuntime() || !isConstantStudioRuntime()) {
		return;
	}

	automaticServerAdapter = createServerAdapter({
		allowRegistration: true,
		budgets: automaticRequestBudgets,
		canClaimMirror: (player, storageKey) => {
			if (automaticClientOwners.has(storageKey)) {
				return false;
			}

			return (automaticClientStores.get(player)?.size() ?? 0) < 32;
		},
		onPlayerRemoved: (player) => {
			for (const [key] of automaticClientStores.get(player) ?? new Map<string, Constant>()) {
				automaticClientOwners.delete(key);
			}

			automaticClientStores.delete(player);
		},
		onRegistrationAccepted: (player, admission) => {
			const stores = automaticClientStores.get(player) ?? new Map<string, Constant>();
			stores.set(admission.storageKey, admission.mirror);
			automaticClientStores.set(player, stores);
			automaticClientOwners.set(admission.storageKey, player);
		},
		policy: automaticPolicy,
		resolveTarget: (player, request) => {
			return automaticClientStores
				.get(player)
				?.get(getReplicationStoreKey(request.sourcePath, request.persistPath));
		},
		transport: createReplicationServerTransport(),
	});
}

export function configureAutomaticConstantReplication(
	options: AutomaticConstantReplicationOptions = {},
): void {
	automaticPolicy = normalizePolicy(options);
	automaticServerAdapter?.disconnect();
	automaticServerAdapter = undefined;
	automaticClientStores.clear();
	automaticClientOwners.clear();
	automaticRequestBudgets.clear();
	ensureAutomaticReplicationServer();
}

function applyValidatedUpdate<T extends object>(constant: Constant<T>, payload: unknown): boolean {
	const message = parseReplicationMessage(payload);
	if (message?.kind !== "update") {
		return false;
	}

	const admission = admitReplicationMessage({
		allowRegistration: false,
		message,
		policy: {},
		resolveTarget: (request) => (constant.matchesTarget(request) ? constant : undefined),
	});
	if (!admission.allowed || admission.kind !== "update") {
		return false;
	}

	admission.commit();
	return true;
}

export function applyReplicationUpdate<T extends object>(
	constant: Constant<T>,
	payload: ConstantReplicationUpdate,
): boolean {
	return applyValidatedUpdate(constant, payload);
}

function createReplicatedEditorRegistrationPayload<T extends object>(
	constant: Constant<T>,
	editor?: ConstantReplicatedEditorOptions,
): ReplicatedEditorRegistrationPayload {
	const definitions = new Array<ReplicatedEditorDefinitionPayload>();
	for (const [name, definition] of constant.getDefinitions()) {
		definitions.push({
			name,
			serializedCurrent: serializeConstant(definition.currentValue),
			serializedDefault: serializeConstant(definition.defaultValue),
		});
	}

	const keyCode =
		editor?.keyCode ?? (constant.getScope() === "server" ? Enum.KeyCode.F8 : undefined);
	return {
		action: "register",
		definitions,
		id: createEditorId(
			constant.getScope(),
			constant.getPersistPath(),
			constant.getSourcePath(),
		),
		keyCodeName: keyCode?.Name,
		persistMode: constant.getScope() === "server" ? "auto" : "manual",
		persistPath: constant.getPersistPath(),
		scope: constant.getScope(),
		sourcePath: constant.getSourcePath(),
		title: editor?.title ?? "Constants",
	};
}

export function createConstantReplicationServer<T extends object>(
	constant: Constant<T>,
	options: ConstantReplicationServerOptions<T> = {},
): ConstantReplicationServer {
	if (!isConstantStudioRuntime()) {
		return { broadcastAll() {}, disconnect() {} };
	}

	ensureAutomaticReplicationServer();
	const explicitCanEdit = options.canEdit;
	const explicitOnApprovedUpdate = options.onApprovedUpdate;
	const policy: ReplicationPolicy = {
		...automaticPolicy,
		canEdit:
			explicitCanEdit !== undefined
				? (player, request, target) => {
						// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- adapter targets its own Constant<T> facade
						return explicitCanEdit(player, request, target as Constant<T>);
					}
				: automaticPolicy.canEdit,
		editor: options.editor ?? automaticPolicy.editor,
	};

	return createServerAdapter({
		allowRegistration: false,
		broadcastConstant: constant,
		canClaimMirror: undefined,
		editor: options.editor ?? automaticPolicy.editor,
		onApprovedUpdate:
			explicitOnApprovedUpdate !== undefined
				? (player, approved, target) => {
						// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- adapter targets its own Constant<T> facade
						explicitOnApprovedUpdate(player, approved, target as Constant<T>);
					}
				: undefined,
		policy,
		publishInitialSnapshot: true,
		resolveTarget: (_player, request) =>
			constant.matchesTarget(request) ? constant : undefined,
		syncOnPlayerAdded: options.syncOnPlayerAdded ?? true,
		transport: createReplicationServerTransport(),
	});
}

function createClientAdapter<T extends object>(constant: Constant<T>): ConstantReplicationClient {
	const transport: ReplicationClientTransport = createReplicationClientTransport();
	const bootstrapPayload = createReplicatedEditorRegistrationPayload(
		constant,
		automaticPolicy.editor,
	);
	let disconnected = false;
	let bootstrapSynchronized = false;
	const shouldStopBootstrap = (): boolean => disconnected || bootstrapSynchronized;

	const sendBootstrap = (): void => {
		if (shouldStopBootstrap()) {
			return;
		}

		transport.sendRegistration(bootstrapPayload);
	};

	const publishRequest = (request: ConstantReplicationUpdate): void => {
		if (disconnected) {
			return;
		}

		const message = parseReplicationMessage(request);
		if (message?.kind !== "update") {
			return;
		}

		const admission = admitReplicationMessage({
			allowRegistration: false,
			message,
			policy: {},
			resolveTarget: (candidate) =>
				constant.matchesTarget(candidate) ? constant : undefined,
		});
		if (!admission.allowed || admission.kind !== "update") {
			return;
		}

		transport.sendRequest(admission.request);
	};

	const unsubscribe = transport.onUpdate((rawPayload) => {
		if (disconnected) {
			return;
		}

		const message = parseReplicationMessage(rawPayload);
		if (message?.kind !== "update") {
			return;
		}

		// A matching-identity update acknowledges the handshake; value validation stays separate.
		if (constant.matchesTarget(message.payload)) {
			bootstrapSynchronized = true;
		}

		const admission = admitReplicationMessage({
			allowRegistration: false,
			message,
			policy: {},
			resolveTarget: (candidate) =>
				constant.matchesTarget(candidate) ? constant : undefined,
		});

		if (admission.allowed && admission.kind === "update") {
			admission.commit();
		}
	});

	sendBootstrap();
	task.spawn(() => {
		for (let attempt = 1; attempt < 10; attempt++) {
			if (shouldStopBootstrap()) {
				return;
			}

			task.wait(0.5);
			sendBootstrap();
		}
	});

	return {
		createRequestSink() {
			return {
				publish(payload) {
					publishRequest(payload);
				},
			};
		},
		disconnect() {
			if (disconnected) {
				return;
			}

			disconnected = true;
			unsubscribe();
		},
		requestUpdate(request) {
			publishRequest(request);
		},
	};
}

export function createConstantReplicationClient<T extends object>(
	constant: Constant<T>,
): ConstantReplicationClient {
	if (!isConstantStudioRuntime()) {
		return {
			createRequestSink() {
				return { publish() {} };
			},
			disconnect() {},
			requestUpdate() {},
		};
	}

	return createClientAdapter(constant);
}
