import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { createSessionSwitchGuard, type SessionSwitchContext } from "../../src/extension/session-switch.ts";
import { updateActiveRunIndex } from "../../src/runs/background/active-run-index.ts";
import { PI_SUBAGENTS_HOST_ENV } from "../../src/host/detect.ts";
import { PI_SUBAGENTS_LANG_ENV, PI_WEB_LOCALE_ENV, resetUiLangForTest, resolveUiLang, uiText } from "../../src/host/ui-lang.ts";
import type { AsyncJobState, SubagentState } from "../../src/shared/types.ts";

const cleanups: Array<() => void> = [];
afterEach(() => {
	resetUiLangForTest();
	delete process.env[PI_SUBAGENTS_LANG_ENV];
	delete process.env[PI_WEB_LOCALE_ENV];
	delete process.env[PI_SUBAGENTS_HOST_ENV];
	for (const cleanup of cleanups.splice(0)) cleanup();
});

function setEnv(name: string, value: string | undefined): void {
	if (value === undefined) delete process.env[name];
	else process.env[name] = value;
}

describe("[aiti] ui-lang", () => {
	it("defaults to zh on the pi-web host, en on the upstream pi host, with explicit overrides", () => {
		setEnv(PI_SUBAGENTS_LANG_ENV, undefined);
		setEnv(PI_WEB_LOCALE_ENV, undefined);
		setEnv(PI_SUBAGENTS_HOST_ENV, undefined);
		assert.equal(resolveUiLang(), "en", "upstream pi host keeps English (zero upstream impact)");
		resetUiLangForTest();
		setEnv(PI_SUBAGENTS_HOST_ENV, "pi-web");
		assert.equal(resolveUiLang(), "zh", "the pi-web host gets Chinese");
		resetUiLangForTest();
		setEnv(PI_WEB_LOCALE_ENV, "en");
		assert.equal(resolveUiLang(), "en", "PI_WEB_LOCALE follows the browser's UI language");
		resetUiLangForTest();
		setEnv(PI_WEB_LOCALE_ENV, "zh-CN");
		assert.equal(resolveUiLang(), "zh");
		resetUiLangForTest();
		setEnv(PI_WEB_LOCALE_ENV, "ko");
		assert.equal(resolveUiLang(), "zh", "unsupported web locales fall back to the host default");
		resetUiLangForTest();
		setEnv(PI_SUBAGENTS_LANG_ENV, "en");
		assert.equal(resolveUiLang(), "en", "PI_SUBAGENTS_LANG overrides PI_WEB_LOCALE");
		resetUiLangForTest();
		setEnv(PI_SUBAGENTS_LANG_ENV, "zh-TW");
		setEnv(PI_WEB_LOCALE_ENV, "en");
		assert.equal(resolveUiLang(), "zh", "the explicit zh override beats an English web locale");
		resetUiLangForTest();
		setEnv(PI_SUBAGENTS_LANG_ENV, "garbage");
		assert.equal(resolveUiLang(), "en", "garbage falls through to PI_WEB_LOCALE");
	});

	it("uiText follows the env snapshot: stable while unchanged, re-resolves on change", () => {
		setEnv(PI_SUBAGENTS_LANG_ENV, undefined);
		setEnv(PI_WEB_LOCALE_ENV, "en");
		resetUiLangForTest();
		assert.equal(uiText("Stop", "停止"), "Stop");
		// Same snapshot → cached result, even across calls.
		assert.equal(uiText("Stop", "停止"), "Stop");
		// An in-process pi reads the server's env, which pi-web updates when the operator
		// switches the web-UI language: a changed snapshot must re-resolve (the feature).
		setEnv(PI_WEB_LOCALE_ENV, "zh-CN");
		assert.equal(uiText("Stop", "停止"), "停止");
		resetUiLangForTest();
		assert.equal(uiText("Stop", "停止"), "停止");
	});
});

/** Minimal guard harness: one running async run so beforeSwitch has something to ask about. */
function switchFixture() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-ui-lang-switch-"));
	const source = path.join(root, "source.jsonl");
	const asyncDirRoot = path.join(root, "async");
	const resultsDir = path.join(root, "results");
	fs.mkdirSync(asyncDirRoot);
	fs.mkdirSync(resultsDir);
	const state: SubagentState = {
		baseCwd: root, currentSessionId: source,
		asyncJobs: new Map(), foregroundControls: new Map(), workflowControllers: new Map(),
		lastForegroundControlId: null, cleanupTimers: new Map(), lastUiContext: null,
		poller: null, completionSeen: new Map(), watcher: null, watcherRestartTimer: null,
		resultFileCoalescer: { schedule: () => false, clear() {} },
	};
	const runDir = path.join(asyncDirRoot, "run-1");
	fs.mkdirSync(runDir, { recursive: true });
	fs.writeFileSync(path.join(runDir, "status.json"), JSON.stringify({
		runId: "run-1", mode: "single", state: "running", sessionId: source, pid: process.pid,
		startedAt: Date.now(), lastUpdate: Date.now(), steps: [{ agent: "worker", status: "running" }],
	}));
	updateActiveRunIndex(runDir, "running");
	state.asyncJobs.set("run-1", { asyncId: "run-1", asyncDir: runDir, sessionId: source, status: "running" } as AsyncJobState);
	let seenTitle = "";
	let seenOptions: string[] = [];
	const ctx: SessionSwitchContext = {
		mode: "tui", hasUI: true,
		ui: {
			select: async (_text, options) => { seenTitle = _text; seenOptions = options; return options[1]; },
			notify: () => {},
		},
	};
	const guard = createSessionSwitchGuard({
		state, asyncDirRoot, resultsDir, hasPendingResults: () => false, hasPendingSupervisorRequest: () => false,
	});
	cleanups.push(() => { guard.dispose(); fs.rmSync(root, { recursive: true, force: true }); });
	return {
		guard, ctx,
		async ask() {
			await guard.beforeSwitch("new", ctx);
			return { title: seenTitle, options: seenOptions };
		},
	};
}

describe("[aiti] session-switch dialog language", () => {
	it("renders the switch dialog in Chinese on the pi-web host", async () => {
		setEnv(PI_SUBAGENTS_LANG_ENV, undefined);
		setEnv(PI_SUBAGENTS_HOST_ENV, "pi-web");
		resetUiLangForTest();
		const f = switchFixture();
		const { title, options } = await f.ask();
		assert.ok(title.includes("pi-subagents：要切换会话吗？"), title);
		assert.ok(title.includes("本会话有后台子代理工作："), title);
		assert.ok(title.includes("1 个运行排队中或进行中"), title);
		assert.deepEqual(options, ["留在这里", "切换并带走工作", "切换并把工作留在这里"]);
	});

	it("renders the switch dialog in English under PI_SUBAGENTS_LANG=en", async () => {
		setEnv(PI_SUBAGENTS_LANG_ENV, "en");
		resetUiLangForTest();
		const f = switchFixture();
		const { title, options } = await f.ask();
		assert.ok(title.includes("pi-subagents: switch sessions?"), title);
		assert.ok(title.includes("1 run queued or running"), title);
		assert.deepEqual(options, ["Stay here", "Switch and take the work", "Switch and leave the work here"]);
	});
});
