/**
 * [aiti] Web launch command payload parser.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHumanLaunchPayload } from "../../src/slash/launch-command-parse.ts";

test("web-launch: empty argument names the usage", () => {
	const parsed = parseHumanLaunchPayload("   ");
	assert.equal(parsed.ok, false);
	assert.match(parsed.ok ? "" : parsed.error, /Usage: \/subagent-launch/);
});

test("web-launch: malformed JSON is refused", () => {
	const parsed = parseHumanLaunchPayload("{agent:scout}");
	assert.equal(parsed.ok, false);
	assert.match(parsed.ok ? "" : parsed.error, /Invalid JSON/);
});

test("web-launch: non-object payloads are refused", () => {
	for (const raw of ["[]", "null", "42", "\"scout\""]) {
		assert.equal(parseHumanLaunchPayload(raw).ok, false, raw);
	}
});

test("web-launch: unknown fields are refused instead of ignored", () => {
	const parsed = parseHumanLaunchPayload(JSON.stringify({ agent: "scout", task: "look", "--bg": true }));
	assert.equal(parsed.ok, false);
	assert.match(parsed.ok ? "" : parsed.error, /Unknown field/);
});

test("web-launch: agent and task are required and trimmed", () => {
	assert.equal(parseHumanLaunchPayload(JSON.stringify({ task: "look" })).ok, false);
	assert.equal(parseHumanLaunchPayload(JSON.stringify({ agent: "scout" })).ok, false);
	assert.equal(parseHumanLaunchPayload(JSON.stringify({ agent: "  ", task: "look" })).ok, false);
	const parsed = parseHumanLaunchPayload(JSON.stringify({ agent: " scout ", task: "  look  " }));
	assert.equal(parsed.ok, true);
	assert.equal(parsed.ok ? parsed.params.agent : "", "scout");
	assert.equal(parsed.ok ? parsed.params.task : "", "look");
});

test("web-launch: context defaults to fork and accepts fresh", () => {
	const base = { agent: "scout", task: "look" };
	const defaulted = parseHumanLaunchPayload(JSON.stringify(base));
	assert.equal(defaulted.ok && defaulted.params.context, "fork");
	const fresh = parseHumanLaunchPayload(JSON.stringify({ ...base, context: "fresh" }));
	assert.equal(fresh.ok && fresh.params.context, "fresh");
	const bad = parseHumanLaunchPayload(JSON.stringify({ ...base, context: "inherit" }));
	assert.equal(bad.ok, false);
});

test("web-launch: only background runs are accepted", () => {
	const base = { agent: "scout", task: "look" };
	assert.equal(parseHumanLaunchPayload(JSON.stringify({ ...base, async: false })).ok, false);
	const asyncTrue = parseHumanLaunchPayload(JSON.stringify({ ...base, async: true }));
	assert.equal(asyncTrue.ok && asyncTrue.params.async, true);
});

test("web-launch: model and label are optional and validated", () => {
	const base = { agent: "scout", task: "look" };
	const bare = parseHumanLaunchPayload(JSON.stringify(base));
	assert.equal(bare.ok && bare.params.model, undefined);
	const full = parseHumanLaunchPayload(JSON.stringify({ ...base, model: " opencode-go/subq ", label: "probe" }));
	assert.equal(full.ok && full.params.model, "opencode-go/subq");
	assert.equal(full.ok && full.params.label, "probe");
	assert.equal(parseHumanLaunchPayload(JSON.stringify({ ...base, model: "" })).ok, false);
});

test("web-launch: agent, model and label are single-line", () => {
	const base = { agent: "scout", task: "look" };
	assert.equal(parseHumanLaunchPayload(JSON.stringify({ ...base, agent: "scout\nworker" })).ok, false);
	assert.equal(parseHumanLaunchPayload(JSON.stringify({ ...base, model: "a\r\nb" })).ok, false);
	assert.equal(parseHumanLaunchPayload(JSON.stringify({ ...base, label: "a\nb" })).ok, false);
});

test("web-launch: task text keeps newlines, quotes, backslashes and CJK", () => {
	const task = "第一行\n第二行 \"quoted\" C:\\tmp\\x";
	const parsed = parseHumanLaunchPayload(JSON.stringify({ agent: "scout", task }));
	assert.equal(parsed.ok, true);
	assert.equal(parsed.ok ? parsed.params.task : "", task);
});

test("web-launch: control characters and oversized tasks are refused", () => {
	assert.equal(parseHumanLaunchPayload(JSON.stringify({ agent: "scout", task: "a\u0000b" })).ok, false);
	const huge = "x".repeat(64 * 1024 + 1);
	assert.equal(parseHumanLaunchPayload(JSON.stringify({ agent: "scout", task: huge })).ok, false);
});
