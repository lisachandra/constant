import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import test from "node:test";

const root = resolve(import.meta.dirname, "..");
const workflowPath = join(root, ".github", "workflows", "ci.yaml");
const workflow = readFileSync(workflowPath, "utf8");
const packageVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;

function leadingSpaces(line) {
	return line.length - line.trimStart().length;
}

function parseBadgeInfoStep(yaml) {
	const lines = yaml.split(/\r?\n/);
	const start = lines.findIndex((line) => /^\s*- id: badge_info\s*$/.test(line));
	assert.notEqual(start, -1, "badge_info step not found");

	const stepIndent = leadingSpaces(lines[start]);
	let end = lines.length;
	for (let index = start + 1; index < lines.length; index++) {
		const line = lines[index];
		if (line.trim() === "") {
			continue;
		}

		const indent = leadingSpaces(line);
		if (indent < stepIndent || (indent === stepIndent && line.trimStart().startsWith("- "))) {
			end = index;
			break;
		}
	}

	const stepLines = lines.slice(start, end);
	const propertyIndent = stepIndent + 2;
	const env = {};
	let run = "";

	for (let index = 0; index < stepLines.length; index++) {
		const line = stepLines[index];
		const indent = leadingSpaces(line);
		if (indent !== propertyIndent) {
			continue;
		}

		const property = line.slice(indent);
		if (property === "env:") {
			let next = index + 1;
			while (next < stepLines.length) {
				const envLine = stepLines[next];
				if (envLine.trim() === "") {
					next++;
					continue;
				}

				const envIndent = leadingSpaces(envLine);
				if (envIndent <= propertyIndent) {
					break;
				}

				const match = envLine.slice(envIndent).match(/^([A-Z_][A-Z0-9_]*):\s*(.*)$/);
				if (match) {
					env[match[1]] = match[2].trim();
				}
				next++;
			}
		}

		if (property === "run: |") {
			const body = [];
			let blockIndent = null;
			let next = index + 1;
			while (next < stepLines.length) {
				const runLine = stepLines[next];
				if (runLine.trim() === "") {
					body.push("");
					next++;
					continue;
				}

				const runIndent = leadingSpaces(runLine);
				if (runIndent <= propertyIndent) {
					break;
				}

				blockIndent ??= runIndent;
				body.push(runLine.slice(blockIndent));
				next++;
			}

			while (body.length > 0 && body.at(-1) === "") {
				body.pop();
			}
			run = body.join("\n");
		}
	}

	return { env, run };
}

function collectRunBlocks(yaml) {
	const lines = yaml.split(/\r?\n/);
	const blocks = [];
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index];
		const match = line.match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
		if (!match) {
			continue;
		}

		const indent = match[1].length + (line.slice(match[1].length).startsWith("- ") ? 2 : 0);
		const value = match[2].trim();
		if (value !== "|" && value !== ">") {
			blocks.push(value);
			continue;
		}

		const body = [];
		let next = index + 1;
		while (next < lines.length) {
			const runLine = lines[next];
			if (runLine.trim() === "") {
				body.push("");
				next++;
				continue;
			}

			if (leadingSpaces(runLine) <= indent) {
				break;
			}

			body.push(runLine.trimStart());
			next++;
		}
		blocks.push(body.join("\n"));
		index = next - 1;
	}
	return blocks;
}

function parseOutputs(text) {
	const outputs = {};
	for (const line of text.split(/\r?\n/)) {
		if (line === "") {
			continue;
		}

		const separator = line.indexOf("=");
		assert.notEqual(separator, -1, `Malformed output line: ${line}`);
		outputs[line.slice(0, separator)] = line.slice(separator + 1);
	}
	return outputs;
}

function runBadgeInfo(env) {
	const step = parseBadgeInfoStep(workflow);
	const tempRoot = join(root, ".tmp");
	mkdirSync(tempRoot, { recursive: true });
	const tempDir = mkdtempSync(join(tempRoot, "ci-badge-"));
	try {
		const outputPath = join(tempDir, "github-output.txt");
		writeFileSync(outputPath, "");
		const result = spawnSync("bash", ["-c", step.run], {
			cwd: root,
			env: { ...process.env, ...env, GITHUB_OUTPUT: outputPath },
			encoding: "utf8",
		});
		assert.equal(result.status, 0, `badge_info failed: ${result.stderr}`);
		return parseOutputs(readFileSync(outputPath, "utf8"));
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
}

test("ci badge info passes test result and coverage through step env", () => {
	const step = parseBadgeInfoStep(workflow);
	assert.deepEqual(step.env, {
		COVERAGE: "${{ needs.test.outputs.coverage }}",
		TEST_RESULTS: "${{ needs.test.result }}",
	});
	for (const block of collectRunBlocks(workflow)) {
		assert.doesNotMatch(block, /needs\.test\b/);
	}

	const outputs = runBadgeInfo({ TEST_RESULTS: "success", COVERAGE: "87.5" });
	assert.equal(outputs.test_results, "success");
	assert.equal(outputs.test_color, "hsl(120, 100%, 40%)");
	assert.equal(outputs.coverage, "87.5");
	assert.equal(outputs.version, packageVersion);
});

test("ci badge info marks failing tests red", () => {
	const outputs = runBadgeInfo({ TEST_RESULTS: "failure", COVERAGE: "42.5" });
	assert.equal(outputs.test_results, "failure");
	assert.equal(outputs.test_color, "hsl(0, 100%, 40%)");
	assert.equal(outputs.coverage, "42.5");
	assert.equal(outputs.version, packageVersion);
});

test("ci badge info reports unavailable coverage as n/a", () => {
	for (const value of ["", "null"]) {
		const outputs = runBadgeInfo({ TEST_RESULTS: "success", COVERAGE: value });
		assert.equal(outputs.coverage, "n/a");
		assert.equal(outputs.test_color, "hsl(120, 100%, 40%)");
	}
	assert.match(workflow, /steps\.badge_info\.outputs\.coverage == 'n\/a'/);
});

test("ci badge info preserves metacharacters in test-derived values without executing them", () => {
	const tempRoot = join(root, ".tmp");
	mkdirSync(tempRoot, { recursive: true });
	const markerDir = mkdtempSync(join(tempRoot, "ci-badge-injection-"));
	try {
		const testMarker = join(markerDir, "test-results-marker");
		const coverageMarker = join(markerDir, "coverage-marker");
		const shellTestMarker = testMarker.replaceAll("\\", "/");
		const shellCoverageMarker = coverageMarker.replaceAll("\\", "/");
		const testPayload = `failure"; touch ${shellTestMarker}; echo $(touch ${shellTestMarker}); #`;
		const coveragePayload = "`touch " + shellCoverageMarker + "`";
		const outputs = runBadgeInfo({
			TEST_RESULTS: testPayload,
			COVERAGE: coveragePayload,
		});
		assert.equal(existsSync(testMarker), false);
		assert.equal(existsSync(coverageMarker), false);
		assert.equal(outputs.test_results, testPayload);
		assert.equal(outputs.coverage, coveragePayload);
		assert.equal(outputs.test_color, "hsl(0, 100%, 40%)");
	} finally {
		rmSync(markerDir, { recursive: true, force: true });
	}
});
