return {
	testMatch = { "**/*.spec" },
	testPathIgnorePatterns = { "/node_modules/", "/dist/", "/out/" },
	mockDataModel = true,
	clearMocks = true,
	testTimeout = 300000,
	displayName = "constant",
}
