import { configureAutomaticConstantReplication, configureConstant } from "@lisachandra/constant";
import type { PersistedConstantFile } from "@lisachandra/constant";

configureAutomaticConstantReplication({
	canEdit: () => true,
});

configureConstant(
	"src/server/constants.json",
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- imported JSON has no authored type; configureConstant validates it
	import("./constants.json").expect() as unknown as PersistedConstantFile,
);

import("./demo").expect();
