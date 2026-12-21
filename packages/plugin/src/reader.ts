import { HttpService } from "@rbxts/services";

import type { PersistedConstantFile, PersistedConstantGroup } from "./persistence";
import type { ConstantPersistenceReader } from "./service";
import { buildIoServeUrl } from "./writer";

function isPersistedConstantGroup(value: unknown): value is PersistedConstantGroup {
	return typeIs(value, "table");
}

export interface ConstantIoServeReadRequest {
	path: string;
}

export interface ConstantIoServeReader {
	read(request: ConstantIoServeReadRequest): string | undefined;
}

export function createIoServeReader(
	send: (request: ConstantIoServeReadRequest) => string | undefined,
): ConstantPersistenceReader {
	return {
		read(path) {
			const body = send({ path });
			if (body === undefined) {
				return undefined;
			}

			const [decodeOk, decoded] = pcall(() => HttpService.JSONDecode(body));
			if (!decodeOk || !typeIs(decoded, "table")) {
				warn(`io-serve returned invalid constant JSON for ${path}`);
				return undefined;
			}

			const file: PersistedConstantFile = {};
			for (const [key, value] of pairs(decoded)) {
				if (!typeIs(key, "string") || !isPersistedConstantGroup(value)) {
					warn(`io-serve returned a malformed constant group for ${path}`);
					return undefined;
				}

				file[key] = value;
			}

			return file;
		},
	};
}

export function createHttpIoServeReader(
	baseUrl = "http://localhost:33333",
): ConstantPersistenceReader {
	return createIoServeReader((request) => {
		const url = buildIoServeUrl(baseUrl, request.path);
		const [success, responseOrError] = pcall(() =>
			HttpService.RequestAsync({
				Method: "GET",
				Url: url,
			}),
		);

		if (!success) {
			warn(
				`Failed to read constants through io-serve at ${url}: ${tostring(responseOrError)}`,
			);
			return undefined;
		}

		const response = responseOrError as {
			Body: string;
			StatusCode: number;
			StatusMessage: string;
			Success: boolean;
		};
		if (response.StatusCode === 404) {
			return "{}";
		}

		if (!response.Success) {
			warn(
				`io-serve rejected constant read from ${url} with status ${response.StatusCode}: ${response.StatusMessage}`,
			);
			return undefined;
		}

		return response.Body === "" ? "{}" : response.Body;
	});
}
