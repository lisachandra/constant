import { createConstantPluginPersistence } from "./persistence";
import type {
	ConstantPersistenceReader,
	ConstantPluginPersistence,
	ConstantPluginPersistenceOptions,
} from "./persistence";
import { createHttpIoServeReader } from "./reader";
import { createHttpIoServeWriter } from "./writer";

export interface ConstantPluginBootstrapOptions extends Omit<
	ConstantPluginPersistenceOptions,
	"reader"
> {
	baseUrl?: string;
	reader?: ConstantPersistenceReader;
}

export interface ConstantPluginBootstrapHandle {
	readonly persistence: ConstantPluginPersistence;
	stop(): void;
}

export function startConstantPluginBootstrap(
	options: ConstantPluginBootstrapOptions = {},
): ConstantPluginBootstrapHandle {
	const { baseUrl, reader, ...persistenceOptions } = options;
	const writer = createHttpIoServeWriter(baseUrl);
	const persistence = createConstantPluginPersistence(writer, {
		...persistenceOptions,
		reader: reader ?? createHttpIoServeReader(baseUrl),
	});

	return {
		persistence,
		stop() {
			persistence.disconnect();
		},
	};
}
