import { configureConstant } from "@lisachandra/constant";
import type { PersistedConstantFile } from "@lisachandra/constant";

configureConstant(
	"src/client/constants.json",
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- imported JSON has no authored type; configureConstant validates it
	import("./constants.json").expect() as unknown as PersistedConstantFile,
	{
		keyCode: Enum.KeyCode.F8,
		title: "Client Constants",
	},
);

import("./demo").expect();
