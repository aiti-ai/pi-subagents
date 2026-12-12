/**
 * [aiti] UI language for user-facing chrome strings (dialogs, ui.notify prompts).
 *
 * Scope: only surfaces that never enter model history (ui.select/ui.notify and the like).
 * Model-facing copy (tool descriptions, control/steering chat messages) stays English so
 * the prompts upstream curates keep their behavior.
 *
 * Resolution order:
 *   1. PI_SUBAGENTS_LANG=en|zh — explicit override for this package;
 *   2. PI_WEB_LOCALE — the generic web-UI locale pi-web injects into spawned agents
 *      (the browser's i18n choice, see the host's proxy.ts), so dialogs follow the
 *      language the operator actually looks at; en* → English, zh* → Chinese;
 *   3. host default: the pi-web host — where these strings surface as web cards — gets
 *      Chinese, while the upstream `pi` host stays English so upstream behavior (and its
 *      unit tests) are untouched.
 *
 * The value is resolved once per process and cached, so the option labels a dialog
 * offers and the labels its answers are compared against always agree.
 */
export const PI_SUBAGENTS_LANG_ENV = "PI_SUBAGENTS_LANG";
export const PI_WEB_LOCALE_ENV = "PI_WEB_LOCALE";

import { isPiWebHost } from "./detect.ts";

export type UiLang = "en" | "zh";

let cachedSnapshot: string | undefined;
let cachedLang: UiLang | undefined;

export function resolveUiLang(env: NodeJS.ProcessEnv = process.env): UiLang {
	// Cache keyed on the raw input snapshot (not just the result): an in-process pi reads the
	// SERVER's env, which the host can update per request (PI_WEB_LOCALE follows the browser),
	// so a changed snapshot must re-resolve. A spawned child's env never changes → stable.
	const host = isPiWebHost(env) ? "w" : "p";
	const snapshot = `${env[PI_SUBAGENTS_LANG_ENV] ?? ""}|${env[PI_WEB_LOCALE_ENV] ?? ""}|${host}`;
	if (cachedLang !== undefined && cachedSnapshot === snapshot) return cachedLang;
	const explicit = String(env[PI_SUBAGENTS_LANG_ENV] ?? "").trim().toLowerCase();
	if (explicit === "en" || explicit.startsWith("en-")) cachedLang = "en";
	else if (explicit === "zh" || explicit.startsWith("zh-")) cachedLang = "zh";
	else {
		const webLocale = String(env[PI_WEB_LOCALE_ENV] ?? "").trim().toLowerCase();
		if (webLocale.startsWith("en")) cachedLang = "en";
		else if (webLocale.startsWith("zh")) cachedLang = "zh";
		else cachedLang = host === "w" ? "zh" : "en";
	}
	cachedSnapshot = snapshot;
	return cachedLang;
}

/** Picks the user-facing string in the resolved UI language. Call sites keep both texts visible inline. */
export function uiText(en: string, zh: string): string {
	return resolveUiLang() === "zh" ? zh : en;
}

/** Test seam: drop the cached language so the next resolve reads the environment again. */
export function resetUiLangForTest(): void {
	cachedSnapshot = undefined;
}
