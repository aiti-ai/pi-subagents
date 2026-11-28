/**
 * [aiti] User-attached image forwarding to subagent children.
 *
 * Covers the three pieces the executor relies on: picking the image blocks
 * from the session's latest genuine user message, materializing them as files
 * beside the parent session, and the leading task note the child receives.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildUserImagesInstruction, latestUserImageBlocks, materializeUserImages } from "../../src/runs/shared/user-attached-images.ts";

const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const GIF_BASE64 = "R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";

function sessionManagerOf(messages: unknown[]) {
	return {
		buildSessionContext: () => ({ messages, thinkingLevel: "off", model: null }),
		getSessionFile: () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pst-img-")), "parent-session.jsonl"),
	};
}

test("latestUserImageBlocks: images come from the latest genuine user message only", () => {
	const manager = sessionManagerOf([
		{ role: "user", content: [{ type: "text", text: "earlier" }, { type: "image", data: "old-data", mimeType: "image/png" }], timestamp: 1 },
		{ role: "assistant", content: [{ type: "text", text: "ok" }] },
		{ role: "toolResult", toolCallId: "t1", toolName: "read", content: [{ type: "image", data: "tool-data", mimeType: "image/png" }], isError: false },
		{ role: "user", content: [{ type: "text", text: "look at this" }, { type: "image", data: PNG_BASE64, mimeType: "image/png" }], timestamp: 2 },
	]);
	const { images, messageTimestamp } = latestUserImageBlocks(manager);
	assert.deepEqual(images, [{ data: PNG_BASE64, mimeType: "image/png" }]);
	assert.equal(messageTimestamp, 2);
});

test("latestUserImageBlocks: a text-only latest message means no images (no stale carry-over)", () => {
	const manager = sessionManagerOf([
		{ role: "user", content: [{ type: "image", data: PNG_BASE64, mimeType: "image/png" }], timestamp: 1 },
		{ role: "assistant", content: [{ type: "text", text: "seen" }] },
		{ role: "user", content: "plain follow-up text", timestamp: 3 },
	]);
	const { images } = latestUserImageBlocks(manager);
	assert.deepEqual(images, []);
});

test("latestUserImageBlocks: degrades to empty on a throwing session manager", () => {
	const { images } = latestUserImageBlocks({ buildSessionContext: () => { throw new Error("boom"); } });
	assert.deepEqual(images, []);
});

test("materializeUserImages: writes each image beside the session and reuses existing files", async () => {
	const sessionFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pst-img-")), "parent-session.jsonl");
	const paths = await materializeUserImages(sessionFile, [
		{ data: PNG_BASE64, mimeType: "image/png" },
		{ data: GIF_BASE64, mimeType: "image/gif" },
	], 1234);
	assert.equal(paths.length, 2);
	assert.match(paths[0]!, /attachments[/\\]msg-1234[/\\]img-1\.png$/);
	assert.match(paths[1]!, /attachments[/\\]msg-1234[/\\]img-2\.gif$/);
	assert.equal(fs.readFileSync(paths[0]!, "base64"), PNG_BASE64);
	const secondWrite = await materializeUserImages(sessionFile, [{ data: PNG_BASE64, mimeType: "image/png" }], 1234);
	assert.equal(secondWrite[0], paths[0]);
	// A different user message timestamp gets its own directory.
	const other = await materializeUserImages(sessionFile, [{ data: PNG_BASE64, mimeType: "image/png" }], 5678);
	assert.notEqual(other[0], paths[0]);
});

test("materializeUserImages: no session file or no images yields no paths", async () => {
	assert.deepEqual(await materializeUserImages(undefined, [{ data: PNG_BASE64, mimeType: "image/png" }], 1), []);
	assert.deepEqual(await materializeUserImages("/x/y.jsonl", [], 1), []);
});

test("buildUserImagesInstruction: empty when the latest user message has no images", async () => {
	const instruction = await buildUserImagesInstruction({ sessionManager: sessionManagerOf([{ role: "user", content: "hello", timestamp: 1 }]) });
	assert.equal(instruction, "");
});

test("buildUserImagesInstruction: note lists the saved paths and is appended after the authored task", async () => {
	const instruction = await buildUserImagesInstruction({
		sessionManager: sessionManagerOf([{ role: "user", content: [{ type: "text", text: "fix this" }, { type: "image", data: PNG_BASE64, mimeType: "image/png" }], timestamp: 9 }]),
	});
	assert.match(instruction, /^\[Image\(s\) the user attached to their request:\n- .+\nRead them with the read tool when this task depends on them\.\]$/);
	assert.match(instruction, /img-1\.png$/m);
	// The executor appends the note after the authored task, so the session-name excerpt stays the user's request.
	const task = "Describe the screenshot";
	const combined = `${task}\n\n${instruction}`;
	assert.match(combined, /^Describe the screenshot\n\n\[Image\(s\)/);
});

test("buildUserImagesInstruction: degrades to empty when materialization fails", async () => {
	// The session file's parent is a regular file, so mkdir fails fast with ENOTDIR.
	const parentFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pst-img-")), "blocked");
	fs.writeFileSync(parentFile, "not a directory");
	const failing = { buildSessionContext: () => ({ messages: [{ role: "user", content: [{ type: "image", data: PNG_BASE64, mimeType: "image/png" }], timestamp: 1 }] }) };
	const instruction = await buildUserImagesInstruction({ sessionManager: { ...failing, getSessionFile: () => path.join(parentFile, "x.jsonl") } });
	assert.equal(instruction, "");
});
