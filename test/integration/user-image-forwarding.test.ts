/**
 * [aiti] User-attached image forwarding through the real launch path.
 *
 * Runs the mock-pi single-execution fixture with a parent ctx whose latest
 * user message carries image blocks, and asserts the child receives the task
 * with the leading image note while the authored task and its echoes stay
 * clean.
 */
import { describe, it } from "node:test";
import {
	tempDir, mockPi, createSubagentExecutor, readCall, makeExecutor,
	installSingleExecutionHooks,
} from "../support/single-execution-fixture.ts";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { makeAgent, makeMinimalCtx } from "../support/helpers.ts";

const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("user-attached image forwarding", () => {
	installSingleExecutionHooks();

	it("appends the image note to a fresh child's task and saves the image beside the parent session", async () => {
		mockPi.onCall({ output: "It is a single red pixel." });
		const executor = makeExecutor([makeAgent("echo")]);
		const parentSessionFile = path.join(tempDir, "parent-session.jsonl");
		fs.writeFileSync(parentSessionFile, "{}\n", "utf-8");
		const base = makeMinimalCtx(tempDir);
		const ctx = {
			...base,
			sessionManager: {
				...base.sessionManager,
				getSessionFile: () => parentSessionFile,
				buildSessionContext: () => ({
					messages: [
						{ role: "user", content: [{ type: "text", text: "Fix the UI in this screenshot." }, { type: "image", data: PNG_BASE64, mimeType: "image/png" }], timestamp: 1234 },
					],
					thinkingLevel: "off",
					model: null,
				}),
			},
		};

		const result = await executor.execute("img-forward", { agent: "echo", task: "Describe the screenshot" }, new AbortController().signal, undefined, ctx as never);

		assert.equal(result.isError, undefined, `launch failed: ${JSON.stringify(result.content)}`);
		const recorded = JSON.stringify(readCall());
		assert.match(recorded, /\\n\\n\[Image\(s\) the user attached to their request:/);
		const savedPath = recorded.match(/- ([^\n"\\]+img-1\.png)/)?.[1];
		assert.ok(savedPath, "the note should list the saved image path");
		assert.ok(fs.existsSync(savedPath), "the image file must exist on disk");
		assert.equal(fs.readFileSync(savedPath!, "base64"), PNG_BASE64);
		// The attachments dir sits beside the parent session file.
		assert.ok(savedPath!.startsWith(path.dirname(parentSessionFile)));
		// The child session name keeps excerpting the authored task, not the appended note.
		const sessionName = (result.details as { results?: Array<{ sessionName?: string }> }).results?.[0]?.sessionName;
		assert.equal(sessionName, "echo: Describe the screenshot");
	});

	it("skips the note when the latest user message has no images", async () => {
		mockPi.onCall({ output: "hello" });
		const executor = makeExecutor([makeAgent("echo")]);
		const parentSessionFile = path.join(tempDir, "parent-session.jsonl");
		fs.writeFileSync(parentSessionFile, "{}\n", "utf-8");
		const base = makeMinimalCtx(tempDir);
		const ctx = {
			...base,
			sessionManager: {
				...base.sessionManager,
				getSessionFile: () => parentSessionFile,
				buildSessionContext: () => ({
					messages: [{ role: "user", content: "plain text request", timestamp: 5 }],
					thinkingLevel: "off",
					model: null,
				}),
			},
		};

		const result = await executor.execute("no-images", { agent: "echo", task: "Say hello" }, new AbortController().signal, undefined, ctx as never);
		assert.equal(result.isError, undefined, `launch failed: ${JSON.stringify(result.content)}`);
		assert.doesNotMatch(JSON.stringify(readCall()), /Image\(s\) the user attached/);
	});

	it("keeps launching when the parent session cannot be read", async () => {
		mockPi.onCall({ output: "hello" });
		const executor = makeExecutor([makeAgent("echo")]);
		const base = makeMinimalCtx(tempDir);
		const ctx = {
			...base,
			sessionManager: {
				...base.sessionManager,
				buildSessionContext: () => { throw new Error("unreadable transcript"); },
			},
		};

		const result = await executor.execute("broken-transcript", { agent: "echo", task: "Say hello" }, new AbortController().signal, undefined, ctx as never);
		assert.equal(result.isError, undefined, `launch failed: ${JSON.stringify(result.content)}`);
	});
});
