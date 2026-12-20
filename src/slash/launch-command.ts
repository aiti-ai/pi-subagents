/**
 * [aiti] Human-launched subagent command.
 *
 * The web UI cannot call the `subagent` tool directly, and the TUI slash surface is
 * switched off under the pi-web host. This registers one narrow extension command,
 * `subagent-launch`, that the pi-web client invokes through the ordinary prompt route:
 *
 *   POST /api/agent/<sessionId> { type: "prompt", message: "/subagent-launch <json>" }
 *
 * The command reuses the existing slash run path, so the child is a normal
 * pi-subagents run: the parent owns it and the five subagent_* tools work natively.
 * The payload is JSON (never flag parsing) so task text cannot be mistaken for options.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HUMAN_LAUNCH_COMMAND, parseHumanLaunchPayload } from "./launch-command-parse.ts";
import { runSlashSubagent } from "./slash-commands.ts";

export { HUMAN_LAUNCH_COMMAND, parseHumanLaunchPayload } from "./launch-command-parse.ts";

/** Register `subagent-launch`; the pi-web host calls it because its slash surface is off. */
export function registerHumanLaunchCommand(pi: ExtensionAPI): { dispose: () => void } {
	const pending = new Set<AbortController>();
	let disposed = false;

	pi.registerCommand(HUMAN_LAUNCH_COMMAND, {
		description: "Launch a subagent from the pi-web UI (internal).",
		handler: async (args, ctx) => {
			if (disposed) return;
			const parsed = parseHumanLaunchPayload(args);
			if (!parsed.ok) {
				try {
					ctx.ui.notify(parsed.error, "error");
				} catch {
					// A stale context must not turn a bad payload into a session error.
				}
				return;
			}
			const controller = new AbortController();
			pending.add(controller);
			try {
				await runSlashSubagent(pi, ctx, parsed.params, controller.signal, {
					notice: "The user launched this subagent from the pi-web UI; you did not call it. It is yours to manage with subagent_status, subagent_steer, subagent_stop, subagent_wait and subagent_reply.",
				});
			} finally {
				pending.delete(controller);
			}
		},
	});

	return {
		dispose: () => {
			disposed = true;
			for (const controller of pending) controller.abort();
			pending.clear();
		},
	};
}
