/**
 * [aiti] UI language for user-facing chrome strings (dialogs, ui.notify prompts).
 *
 * Scope: only surfaces that never enter model history (ui.select/ui.notify and the like).
 * Model-facing copy (tool descriptions, control/steering chat messages) stays English so
 * the prompts upstream curates keep their behavior.
 *
 * Default follows the host (same convention as detect.ts): the pi-web host — where these
 * strings surface as web cards — gets Chinese, while the upstream `pi` host stays English
 * so upstream behavior (and its unit tests) are untouched. PI_SUBAGENTS_LANG=en / zh
 * overrides either way. The value is resolved once per process and cached, so the option
 * labels a dialog offers and the labels its answers are compared against always agree.
 */
export const PI_SUBAGENTS_LANG_ENV = "PI_SUBAGENTS_LANG";

import { isPiWebHost } from "./detect.ts";

export type UiLang = "en" | "zh";

let cachedLang: UiLang | undefined;

export function resolveUiLang(env: NodeJS.ProcessEnv = process.env): UiLang {
	if (cachedLang) return cachedLang;
	const raw = String(env[PI_SUBAGENTS_LANG_ENV] ?? "").trim().toLowerCase();
	if (raw === "en" || raw.startsWith("en-")) cachedLang = "en";
	else if (raw === "zh" || raw.startsWith("zh-")) cachedLang = "zh";
	else cachedLang = isPiWebHost(env) ? "zh" : "en";
	return cachedLang;
}

/** Picks the user-facing string in the resolved UI language. Call sites keep both texts visible inline. */
export function uiText(en: string, zh: string): string {
	return resolveUiLang() === "zh" ? zh : en;
}

/** Test seam: drop the cached language so the next resolve reads the environment again. */
export function resetUiLangForTest(): void {
	cachedLang = undefined;
}
