/**
 * [aiti] Pure parser for the web launch command payload.
 *
 * Kept free of runtime imports so node:test can load it without the Pi runtime.
 */

import type { SubagentParamsLike } from "../runs/foreground/subagent-executor.ts";

export const HUMAN_LAUNCH_COMMAND = "subagent-launch";
const MAX_TASK_BYTES = 64 * 1024;
const MAX_AGENT_LENGTH = 200;
const MAX_MODEL_LENGTH = 200;
const MAX_LABEL_LENGTH = 80;

const ALLOWED_KEYS = ["agent", "task", "context", "model", "label", "async"] as const;

export type HumanLaunchParse =
	| { ok: true; params: SubagentParamsLike }
	| { ok: false; error: string };

function nonEmptyString(value: unknown, field: string, maxLength: number): string {
	if (typeof value !== "string" || !value.trim()) throw new Error(`${field} must be a non-empty string.`);
	const trimmed = value.trim();
	if (trimmed.length > maxLength) throw new Error(`${field} is too long (max ${maxLength} characters).`);
	if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(trimmed)) throw new Error(`${field} contains control characters.`);
	return trimmed;
}

/** Names, models and labels are single-line; only the task may span lines. */
function singleLineString(value: unknown, field: string, maxLength: number): string {
	const text = nonEmptyString(value, field, maxLength);
	if (/[\r\n]/.test(text)) throw new Error(`${field} must be a single line.`);
	return text;
}

/**
 * Parse the command argument. Accepts one JSON object:
 *   { "agent": "scout", "task": "…", "context": "fork" | "fresh",
 *     "model": "…", "label": "…", "async": true }
 *
 * `async` is accepted only as true: a web command must never hold the session
 * while a foreground child runs.
 */
export function parseHumanLaunchPayload(raw: string): HumanLaunchParse {
	const text = typeof raw === "string" ? raw.trim() : "";
	if (!text) return { ok: false, error: `Usage: /${HUMAN_LAUNCH_COMMAND} {"agent":"scout","task":"…","context":"fork"}` };
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch (error) {
		return { ok: false, error: `Invalid JSON: ${error instanceof Error ? error.message : String(error)}` };
	}
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return { ok: false, error: "The payload must be a JSON object." };
	}
	const record = value as Record<string, unknown>;
	const unknown = Object.keys(record).filter((key) => !(ALLOWED_KEYS as readonly string[]).includes(key));
	if (unknown.length > 0) return { ok: false, error: `Unknown field(s): ${unknown.join(", ")}. Allowed: ${ALLOWED_KEYS.join(", ")}.` };
	if (record.async !== undefined && record.async !== true) {
		return { ok: false, error: "async must be true (or omitted): the web launch command only starts background runs." };
	}
	try {
		const agent = singleLineString(record.agent, "agent", MAX_AGENT_LENGTH);
		const task = nonEmptyString(record.task, "task", MAX_TASK_BYTES);
		if (Buffer.byteLength(task, "utf8") > MAX_TASK_BYTES) throw new Error(`task is too large (max ${MAX_TASK_BYTES} bytes).`);
		const context = record.context === undefined ? "fork" : record.context;
		if (context !== "fork" && context !== "fresh") throw new Error('context must be "fork" or "fresh".');
		const params: SubagentParamsLike = { agent, task, context, async: true };
		if (record.model !== undefined) params.model = singleLineString(record.model, "model", MAX_MODEL_LENGTH);
		if (record.label !== undefined) params.label = singleLineString(record.label, "label", MAX_LABEL_LENGTH);
		return { ok: true, params };
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
}
