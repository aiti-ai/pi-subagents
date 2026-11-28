/**
 * [aiti] Forward the parent's user-attached images to subagent children.
 *
 * Children start cold: their first user message is the task text, and tool
 * arguments cannot carry the image blocks the parent model saw. Without this
 * module an image the user attaches to their request never reaches a child.
 *
 * The forwarding stays textual so it survives every launch path: the image
 * blocks from the session's latest user message are saved as files beside the
 * parent session, and the child's task gains a leading note listing the saved
 * paths. The child reads them with its own read tool when the task depends on
 * them.
 *
 * Scope: fresh launches only. Fork-context children replay the parent
 * transcript (the images are already in it) and resumed children continue a
 * session that saw the original task, so both callers skip the note.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";

interface ContentBlockLike {
	type?: unknown;
	data?: unknown;
	mimeType?: unknown;
}

type SessionManagerLike = {
	buildSessionContext?: () => { messages?: readonly unknown[] };
	getSessionFile?: () => string | undefined;
};

export interface UserImageBlock {
	data: string;
	mimeType: string;
}

const IMAGE_EXTENSIONS: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/gif": "gif",
	"image/webp": "webp",
};

/** Opening marker of the note the executor appends to a child's task; session-name excerpts cut here. */
export const USER_IMAGES_NOTE_OPENING = "[Image(s) the user attached to their request:";

/** Image blocks from the session's latest genuine user message, or [] when that message carries none. */
export function latestUserImageBlocks(sessionManager: SessionManagerLike): { images: UserImageBlock[]; messageTimestamp: number | undefined } {
	let messages: readonly unknown[];
	try {
		messages = sessionManager.buildSessionContext?.().messages ?? [];
	} catch {
		// An unreadable transcript must never block a launch; the child just runs without the note.
		return { images: [], messageTimestamp: undefined };
	}
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index] as { role?: unknown; content?: unknown; timestamp?: unknown } | undefined;
		// toolResult/custom/compaction entries are separate roles, so the first "user" from the end
		// is exactly the input that triggered the current turn.
		if (message?.role !== "user") continue;
		const blocks = Array.isArray(message.content) ? message.content as ContentBlockLike[] : [];
		const images = blocks.flatMap((block): UserImageBlock[] =>
			block?.type === "image" && typeof block.data === "string" && block.data.length > 0
				? [{ data: block.data, mimeType: typeof block.mimeType === "string" && block.mimeType ? block.mimeType : "image/png" }]
				: []);
		return { images, messageTimestamp: typeof message.timestamp === "number" ? message.timestamp : undefined };
	}
	return { images: [], messageTimestamp: undefined };
}

/** Save the image blocks beside the parent session and return the written paths (existing files are reused). */
export async function materializeUserImages(sessionFile: string | undefined, images: readonly UserImageBlock[], messageTimestamp: number | undefined): Promise<string[]> {
	if (!sessionFile || images.length === 0) return [];
	const dir = path.join(
		path.dirname(sessionFile),
		path.basename(sessionFile, path.extname(sessionFile)),
		"attachments",
		`msg-${typeof messageTimestamp === "number" ? messageTimestamp : "unknown"}`,
	);
	await fs.mkdir(dir, { recursive: true });
	const paths: string[] = [];
	for (const [index, image] of images.entries()) {
		const known = IMAGE_EXTENSIONS[image.mimeType.toLowerCase()];
		const raw = known ?? image.mimeType.split("/")[1]?.replace(/[^a-zA-Z0-9]/g, "");
		const file = path.join(dir, `img-${index + 1}.${raw || "img"}`);
		if (!(await fsExists(file))) await fs.writeFile(file, Buffer.from(image.data, "base64"));
		paths.push(file);
	}
	return paths;
}

async function fsExists(file: string): Promise<boolean> {
	try {
		await fs.stat(file);
		return true;
	} catch {
		return false;
	}
}

/**
 * The instruction prepended to a child's task, or "" when the parent's latest
 * user message carries no images. Every failure degrades to "" so a launch is
 * never blocked by the note; the time bound covers filesystems whose syscalls
 * hang instead of failing (mkdir under /proc never returns on Linux).
 */
const MATERIALIZE_TIMEOUT_MS = 5_000;

export async function buildUserImagesInstruction(ctx: { sessionManager?: SessionManagerLike }): Promise<string> {
	try {
		const sessionManager = ctx?.sessionManager;
		if (!sessionManager) return "";
		const { images, messageTimestamp } = latestUserImageBlocks(sessionManager);
		if (images.length === 0) return "";
		let timer: NodeJS.Timeout | undefined;
		const paths = await Promise.race([
			materializeUserImages(sessionManager.getSessionFile?.(), images, messageTimestamp),
			new Promise<string[]>((resolve) => {
				timer = setTimeout(() => resolve([]), MATERIALIZE_TIMEOUT_MS);
				timer.unref?.();
			}),
		]).finally(() => clearTimeout(timer));
		if (paths.length === 0) return "";
		// Appended after the authored task (like the output instruction), so the child session name —
		// an excerpt of the task's opening — keeps naming the user's request instead of this note.
		return `${USER_IMAGES_NOTE_OPENING}\n${paths.map((file) => `- ${file}`).join("\n")}\nRead them with the read tool when this task depends on them.]`;
	} catch {
		return "";
	}
}
