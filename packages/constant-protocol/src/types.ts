export type ConstantScope = "client" | "server";

export type SupportedPrimitive =
	| number
	| string
	| Color3
	| CFrame
	| boolean
	| Vector3
	| EnumItem
	| undefined;

export type PrimitiveKind =
	| "number"
	| "string"
	| "Color3"
	| "CFrame"
	| "boolean"
	| "Vector3"
	| "EnumItem"
	| "undefined";

export type SerializedConstant =
	| number
	| string
	| boolean
	| undefined
	| { enum: string; item: string; type: "EnumItem" }
	| { type: "Color3"; value: [number, number, number] }
	| { type: "Vector3"; value: [number, number, number] }
	| {
			type: "CFrame";
			value: [
				number,
				number,
				number,
				number,
				number,
				number,
				number,
				number,
				number,
				number,
				number,
				number,
			];
	  };

export interface PersistedConstantGroup {
	[name: string]: undefined | SerializedConstant | Record<string, SerializedConstant>;
	_defaults?: Record<string, SerializedConstant>;
}

export type PersistedConstantFile = Record<string, undefined | PersistedConstantGroup>;

export interface ConstantUpdatePayload {
	name: string;
	persistPath?: string;
	scope: ConstantScope;
	serializedDefault: SerializedConstant;
	serializedValue: SerializedConstant;
	sourcePath: string;
}

export type ConstantPersistMode = "auto" | "manual";

export interface ReplicatedEditorDefinitionPayload {
	readonly name: string;
	readonly serializedCurrent: SerializedConstant;
	readonly serializedDefault: SerializedConstant;
}

export interface ReplicatedEditorRegistrationPayload {
	readonly action: "register";
	readonly definitions: ReadonlyArray<ReplicatedEditorDefinitionPayload>;
	readonly id: string;
	readonly keyCodeName?: string;
	readonly persistMode?: ConstantPersistMode;
	readonly persistPath: string;
	readonly scope: ConstantScope;
	readonly sourcePath: string;
	readonly title?: string;
}
