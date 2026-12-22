/**
 * A mock RemoteEvent for use in jest-roblox tests.
 *
 * Provides bidirectional event routing within a single process: - FireServer(...) → triggers all
 * OnServerEvent.Connect callbacks - FireAllClients(...) / FireClient(...) → triggers all
 * OnClientEvent.Connect callbacks - Connect returns a connection handle whose Disconnect()
 * unsubscribes the callback.
 */
export class MockRemoteEvent {
	public readonly allClientFires = new Array<Array<unknown>>();
	public readonly targetedClientFires = new Array<{ args: Array<unknown>; player: Player }>();
	private readonly clientConnections: Array<(...args: Array<unknown>) => void> = [];
	private readonly serverConnections: Array<(player: Player, ...args: Array<unknown>) => void> =
		[];

	public Name = "";
	public Parent: Instance | undefined;

	public readonly OnServerEvent = {
		Connect(callback: (player: Player, ...args: Array<unknown>) => void) {
			const { serverConnections } = this;
			serverConnections.push(callback);
			return {
				Disconnect() {
					const idx = serverConnections.indexOf(callback);
					if (idx !== -1) {
						serverConnections.remove(idx);
					}
				},
			};
		},
		serverConnections: this.serverConnections,
	};

	public readonly OnClientEvent = {
		clientConnections: this.clientConnections,
		Connect(callback: (...args: Array<unknown>) => void) {
			const { clientConnections } = this;
			clientConnections.push(callback);
			return {
				Disconnect() {
					const idx = clientConnections.indexOf(callback);
					if (idx !== -1) {
						clientConnections.remove(idx);
					}
				},
			};
		},
	};

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- default sender stand-in for unit tests
	public player = {} as Player;

	public FireServer(...args: Array<unknown>): void {
		this.FireServerFrom(this.player, ...args);
	}

	public FireServerFrom(player: Player, ...args: Array<unknown>): void {
		for (const cb of this.serverConnections) {
			cb(player, ...args);
		}
	}

	private dispatchClients(args: Array<unknown>): void {
		for (const cb of this.clientConnections) {
			cb(...args);
		}
	}

	public FireClient(player: Player, ...args: Array<unknown>): void {
		this.targetedClientFires.push({ args, player });
		this.dispatchClients(args);
	}

	public FireAllClients(...args: Array<unknown>): void {
		this.allClientFires.push(args);
		this.dispatchClients(args);
	}

	public Destroy(): void {
		this.allClientFires.clear();
		this.targetedClientFires.clear();
		const sc = this.serverConnections;
		while (sc.size() > 0) {
			sc.pop();
		}

		const cc = this.clientConnections;
		while (cc.size() > 0) {
			cc.pop();
		}
	}

	public IsA(className: string): boolean {
		return className === "RemoteEvent";
	}
}

export function createMockPlayer(): Player {
	return new MockRemoteEvent().player;
}
