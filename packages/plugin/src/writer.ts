import { HttpService } from "@rbxts/services";

import type {
	ConstantPersistenceWriter,
	ConstantPersistenceWriteResult,
	PersistedConstantFile,
} from "./persistence";

export interface ConstantIoServeWriteRequest {
	body: string;
	path: string;
}

export function encodePersistedConstantFile(contents: PersistedConstantFile): string {
	return HttpService.JSONEncode(contents);
}

export function buildIoServeUrl(baseUrl: string, path: string): string {
	const normalizedBaseUrl = baseUrl.gsub("/+$", "")[0];
	const normalizedPath = path.gsub("^/+", "")[0];
	return `${normalizedBaseUrl}/${normalizedPath}`;
}

export function buildIoServeWriteUrl(baseUrl: string, path: string): string {
	return buildIoServeUrl(baseUrl, path);
}

export function createIoServeWriter(
	send: (request: ConstantIoServeWriteRequest) => void | ConstantPersistenceWriteResult,
): ConstantPersistenceWriter {
	return {
		write(path, contents) {
			return send({
				body: encodePersistedConstantFile(contents),
				path,
			});
		},
	};
}

export function createHttpIoServeWriter(
	baseUrl = "http://localhost:33333",
): ConstantPersistenceWriter {
	return createIoServeWriter((request): ConstantPersistenceWriteResult => {
		const url = buildIoServeWriteUrl(baseUrl, request.path);
		const [success, responseOrError] = pcall(() =>
			HttpService.RequestAsync({
				Body: request.body,
				Headers: {
					"Content-Type": "application/json",
				},
				Method: "PUT",
				Url: url,
			}),
		);

		if (!success) {
			return {
				message: `Failed to write constants through io-serve at ${url}: ${tostring(responseOrError)}`,
				ok: false,
			};
		}

		const response = responseOrError as {
			StatusCode: number;
			StatusMessage: string;
			Success: boolean;
		};
		if (!response.Success) {
			return {
				message: `io-serve rejected constant write to ${url} with status ${response.StatusCode}: ${response.StatusMessage}`,
				ok: false,
			};
		}

		return { ok: true };
	});
}
