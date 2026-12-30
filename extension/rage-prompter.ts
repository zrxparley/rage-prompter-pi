/**
 * RAGE-PROMPTER for Pi
 *
 * The Pi adaptation of the SWARMLORD chat-bar mod:
 *  - `/rage <prompt>`  shorthand for `/skill:rage-prompter <prompt>`
 *  - `/rage:settings`  interactive settings panel (replaces Claude Code's AskUserQuestion)
 *  - first-run setup wizard at session start
 *  - SWARMLORD's face + current rant line in the widget above the editor
 *  - emoji badges on `[tag]` lines inside ```rage blocks
 *  - optional sound effects (macOS `afplay` / Linux `paplay`)
 *
 * Settings live in ~/.pi/agent/rage-prompter/settings.json
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	getCapabilities,
	Image,
	truncateToWidth,
	visibleWidth,
	type Component,
	type TUI,
} from "@earendil-works/pi-tui";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// ---------------------------------------------------------------------------
// Paths + settings
// ---------------------------------------------------------------------------

const SETTINGS_DIR = join(homedir(), ".pi", "agent", "rage-prompter");
const SETTINGS_FILE = join(SETTINGS_DIR, "settings.json");
const SOUNDS_DIR = join(SETTINGS_DIR, "sounds");
const SKILL_DIR = join(homedir(), ".agents", "skills", "rage-prompter");
const FACE_DIR = join(SKILL_DIR, "assets", "swarmlord");

type SendMode = "rewrite_only" | "confirm" | "auto";
type Intensity = "mild" | "full" | "max";
type Profanity = "uncensored" | "bleeped" | "clean";

interface Settings {
	setup_done: boolean;
	send_mode: SendMode;
	intensity: Intensity;
	avatar: boolean;
	animations: boolean;
	profanity: Profanity;
	show_original: boolean;
	sound: boolean;
}

const DEFAULTS: Settings = {
	setup_done: false,
	send_mode: "auto",
	intensity: "full",
	avatar: true,
	animations: true,
	profanity: "bleeped",
	show_original: false,
	sound: false,
};

function loadSettings(): Settings {
	try {
		if (existsSync(SETTINGS_FILE)) {
			const raw = JSON.parse(readFileSync(SETTINGS_FILE, "utf8")) as Partial<Settings>;
			return { ...DEFAULTS, ...raw };
		}
	} catch {
		// corrupted settings -> fall back to defaults
	}
	return { ...DEFAULTS };
}

function saveSettings(s: Settings): void {
	try {
		mkdirSync(SETTINGS_DIR, { recursive: true });
		writeFileSync(SETTINGS_FILE, `${JSON.stringify(s, null, 2)}\n`, "utf8");
	} catch {
		// best effort; the skill still works without a settings file
	}
}

function resetSettings(): void {
	try {
		if (existsSync(SETTINGS_FILE)) unlinkSync(SETTINGS_FILE);
	} catch {
		// ignore
	}
}

// ---------------------------------------------------------------------------
// SWARMLORD moods
// ---------------------------------------------------------------------------

const TAGS = ["idle", "mumble", "think", "yell", "rage", "fired", "hype"] as const;
type Tag = (typeof TAGS)[number];

type ThemeColor = "accent" | "warning" | "error" | "success" | "muted" | "dim";

interface TagMeta {
	label: string;
	emoji: string;
	face: string;
	color: ThemeColor;
}

const TAG_META: Record<Tag, TagMeta> = {
	idle: { label: "IDLE", emoji: "⏸", face: "( ᵕ ᵕ ) zz", color: "dim" },
	mumble: { label: "MUMBLE", emoji: "💭", face: "(・_・ )…", color: "muted" },
	think: { label: "THINK", emoji: "🤔", face: "( ｡_｡ )?", color: "accent" },
	yell: { label: "YELL", emoji: "📣", face: "( Ò 口 Ó )", color: "warning" },
	rage: { label: "RAGE", emoji: "🔥", face: "(╬ Ò 口 Ó)", color: "error" },
	fired: { label: "FIRED", emoji: "💀", face: "( x _ x )", color: "error" },
	hype: { label: "HYPE", emoji: "⚡", face: "( ^ o ^ )", color: "success" },
};

function isTag(value: string): value is Tag {
	return (TAGS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Rant parsing
// ---------------------------------------------------------------------------

interface RageLine {
	tag: Tag;
	text: string;
}

/** Pull the `[tag] line` entries out of the last ```rage block in `text`. */
function extractRageLines(text: string): RageLine[] {
	const out: RageLine[] = [];
	const fence = text.lastIndexOf("```rage");
	if (fence === -1) return out;
	let body = text.slice(fence + "```rage".length);
	const close = body.indexOf("```");
	if (close !== -1) body = body.slice(0, close);

	for (const raw of body.split(/\r?\n/)) {
		const m = /^\s*\[(\w+)\]\s*(.+?)\s*$/.exec(raw);
		if (!m) continue;
		const tag = m[1];
		if (!isTag(tag)) continue;
		out.push({ tag, text: m[2] });
	}
	return out;
}

function extractText(message: unknown): string {
	const content = (message as { content?: unknown })?.content;
	if (typeof content === "string") return content;
	if (Array.isArray(content)) {
		return content
			.map((block) => {
				if (block && typeof block === "object" && (block as { type?: string }).type === "text") {
					return String((block as { text?: unknown }).text ?? "");
				}
				return "";
			})
			.join("");
	}
	return "";
}

// ---------------------------------------------------------------------------
// Markdown transformer: emoji badge for `[tag]` lines inside ```rage fences
// ---------------------------------------------------------------------------

function badgeRageBlocks(markdown: string): string {
	if (!markdown.includes("```rage")) return markdown;

	const lines = markdown.split("\n");
	let inRage = false;
	const out: string[] = [];

	for (const line of lines) {
		const trimmed = line.trim();
		if (trimmed.startsWith("```")) {
			if (inRage) {
				inRage = false;
			} else if (/^```rage\b/i.test(trimmed)) {
				inRage = true;
			}
			out.push(line);
			continue;
		}
		if (!inRage) {
			out.push(line);
			continue;
		}
		const m = /^\[(\w+)\]\s*(.*)$/.exec(line.trimStart());
		if (!m || !isTag(m[1])) {
			out.push(line);
			continue;
		}
		const meta = TAG_META[m[1]];
		const indent = line.slice(0, line.length - line.trimStart().length);
		out.push(`${indent}${meta.emoji} **${meta.label}** ${m[2]}`.trimEnd());
	}

	return out.join("\n");
}

// ---------------------------------------------------------------------------
// Widget
// ---------------------------------------------------------------------------

class SwarmlordWidget implements Component {
	private tui?: TUI;
	private theme?: {
		fg(color: ThemeColor, text: string): string;
		bold?: (text: string) => string;
	};
	private tag: Tag = "idle";
	private line = "";
	private active = false;
	private showImage = true;
	private imageWanted: boolean | undefined;
	private images = new Map<Tag, Image | null>();

	attach(tui: TUI, theme: NonNullable<SwarmlordWidget["theme"]>): void {
		this.tui = tui;
		this.theme = theme;
	}

	setShowImage(show: boolean): void {
		if (this.showImage === show) return;
		this.showImage = show;
		this.tui?.requestRender();
	}

	setState(tag: Tag, line: string, active: boolean): void {
		this.tag = tag;
		this.line = line;
		this.active = active;
		this.tui?.requestRender();
	}

	setActive(active: boolean): void {
		if (this.active === active) return;
		this.active = active;
		this.tui?.requestRender();
	}

	invalidate(): void {
		for (const img of this.images.values()) img?.invalidate();
	}

	private getImage(tag: Tag): Image | null {
		if (!this.showImage) return null;
		if (!this.imageWanted) {
			this.imageWanted = getCapabilities().images !== null;
		}
		if (!this.imageWanted) return null;

		const cached = this.images.get(tag);
		if (cached !== undefined) return cached;

		try {
			const file = join(FACE_DIR, `swarmlord_face_${tag}.png`);
			if (!existsSync(file)) {
				this.images.set(tag, null);
				return null;
			}
			const img = new Image(
				readFileSync(file).toString("base64"),
				"image/png",
				{ fallbackColor: (s: string) => s },
				{ maxWidthCells: 12, maxHeightCells: 6, filename: `swarmlord_face_${tag}.png` },
			);
			this.images.set(tag, img);
			return img;
		} catch {
			this.images.set(tag, null);
			return null;
		}
	}

	render(width: number): readonly string[] {
		const theme = this.theme;
		if (!theme) return [];

		const meta = TAG_META[this.tag];
		const badge = theme.fg(meta.color, `[${meta.label}]`);
		const lines: string[] = [];

		const img = this.getImage(this.tag);
		if (img) {
			lines.push(...img.render(width));
		}

		const lead = img ? "" : `${theme.fg(meta.color, meta.face)}  `;
		const prefix = `${lead}${badge} `;
		const room = Math.max(8, width - visibleWidth(prefix));
		const body = this.line
			? truncateToWidth(this.line, room, "…")
			: theme.fg("dim", this.active ? "listening…" : "waiting");

		lines.push(truncateToWidth(`${prefix}${body}`, width, "…"));
		return lines;
	}
}

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------

type SelectFn = (title: string, options: string[]) => Promise<string | undefined>;

async function pickOption(
	ctx: ExtensionContext,
	title: string,
	options: string[],
	fallbackIndex = 0,
): Promise<number> {
	const choice = await ctx.ui.select(title, options);
	if (choice === undefined) return fallbackIndex;
	const idx = options.indexOf(choice);
	return idx === -1 ? fallbackIndex : idx;
}

/** The five first-run questions. Returns the updated settings; cancelled picks keep current values. */
async function runSetup(ctx: ExtensionContext, intro: boolean): Promise<Settings> {
	const s = loadSettings();
	if (intro) {
		ctx.ui.notify("First time raging? Quick setup, you can change any of this later.", "info");
	}

	const sendOptions = [
		"Run it automatically (recommended)",
		"Ask me first (SEND IT?)",
		"Only rewrite it",
	];
	const sendValues: SendMode[] = ["auto", "confirm", "rewrite_only"];
	s.send_mode = sendValues[await pickOption(ctx, "After I write the rant, should I:", sendOptions, 0)];

	const loudOptions = ["mild", "full (recommended)", "max"];
	const loudValues: Intensity[] = ["mild", "full", "max"];
	s.intensity = loudValues[await pickOption(ctx, "How loud by default:", loudOptions, 1)];

	const avatarOptions = [
		"On — show SWARMLORD's face (recommended)",
		"Off — plain text only",
	];
	s.avatar = (await pickOption(ctx, "SWARMLORD avatar:", avatarOptions, 0)) === 0;

	const swearOptions = ["uncensored", "bleeped [ __ ] (recommended)", "clean"];
	const swearValues: Profanity[] = ["uncensored", "bleeped", "clean"];
	s.profanity = swearValues[await pickOption(ctx, "Swearing:", swearOptions, 1)];

	const soundOptions = ["On — yell/rage sound effects", "Off (default)"];
	s.sound = (await pickOption(ctx, "Sound effects:", soundOptions, 1)) === 0;

	s.setup_done = true;
	saveSettings(s);
	ctx.ui.notify(
		`RAGE-PROMPTER saved: send=${s.send_mode}, intensity=${s.intensity}, avatar=${s.avatar ? "on" : "off"}, profanity=${s.profanity}, sound=${s.sound ? "on" : "off"}`,
		"info",
	);
	return s;
}

const SETTING_KEYS = [
	"send_mode",
	"intensity",
	"avatar",
	"sound",
	"profanity",
	"show_original",
	"animations",
] as const;

const VALUE_OPTIONS: Record<(typeof SETTING_KEYS)[number], string[]> = {
	send_mode: ["rewrite_only", "confirm", "auto"],
	intensity: ["mild", "full", "max"],
	avatar: ["true", "false"],
	sound: ["true", "false"],
	profanity: ["uncensored", "bleeped", "clean"],
	show_original: ["true", "false"],
	animations: ["true", "false"],
};

function applyValue(s: Settings, key: (typeof SETTING_KEYS)[number], value: string): boolean {
	const bool = value === "true" || value === "on" || value === "1" || value === "yes";
	switch (key) {
		case "send_mode":
			if (value === "rewrite_only" || value === "confirm" || value === "auto") {
				s.send_mode = value;
				return true;
			}
			return false;
		case "intensity":
			if (value === "mild" || value === "full" || value === "max") {
				s.intensity = value;
				return true;
			}
			return false;
		case "profanity":
			if (value === "uncensored" || value === "bleeped" || value === "clean") {
				s.profanity = value;
				return true;
			}
			return false;
		case "avatar":
			s.avatar = bool;
			return true;
		case "sound":
			s.sound = bool;
			return true;
		case "show_original":
			s.show_original = bool;
			return true;
		case "animations":
			s.animations = bool;
			return true;
	}
}

/** Interactive settings panel. Loops until Done / Escape. */
async function settingsPanel(ctx: ExtensionContext): Promise<Settings> {
	for (;;) {
		const s = loadSettings();
		const options = [
			`send_mode       = ${s.send_mode}`,
			`intensity       = ${s.intensity}`,
			`avatar          = ${s.avatar ? "on" : "off"}`,
			`sound           = ${s.sound ? "on" : "off"}`,
			`profanity       = ${s.profanity}`,
			`show_original   = ${s.show_original ? "on" : "off"}`,
			`animations      = ${s.animations ? "on" : "off"}`,
			"— 重新运行首次设置 —",
			"— 重置为默认 —",
			"— 完成 —",
		];

		const pick = await ctx.ui.select("RAGE-PROMPTER 设置（Esc 关闭）", options);
		if (!pick || pick === "— 完成 —") return loadSettings();

		if (pick === "— 重新运行首次设置 —") {
			return runSetup(ctx, false);
		}
		if (pick === "— 重置为默认 —") {
			resetSettings();
			ctx.ui.notify("RAGE-PROMPTER：设置已重置，下次启动会重新询问。", "info");
			return loadSettings();
		}

		const key = SETTING_KEYS.find((k) => pick.startsWith(k));
		if (!key) return loadSettings();

		const values = VALUE_OPTIONS[key];
		const current = String(s[key]);
		const shown = values.map((v) => (v === current ? `${v}  ✓` : v));
		const choice = await ctx.ui.select(`设置为（当前 ${key} = ${current}）`, shown);
		if (choice === undefined) continue;
		const value = choice.replace(/\s*✓$/, "").trim();
		const updated = loadSettings();
		if (applyValue(updated, key, value)) {
			saveSettings(updated);
			ctx.ui.notify(`Saved: ${key} = ${value}`, "info");
		} else {
			ctx.ui.notify(`无效的值：${value}`, "warning");
		}
	}
}

// ---------------------------------------------------------------------------
// Sounds
// ---------------------------------------------------------------------------

function soundFileFor(tag: Tag): string | undefined {
	if (tag === "rage" || tag === "fired") return "rage.wav";
	if (tag === "yell" || tag === "hype") return "yell.wav";
	return undefined;
}

// ---------------------------------------------------------------------------
// Extension entry
// ---------------------------------------------------------------------------

export default function ragePrompter(pi: ExtensionAPI) {
	const widget = new SwarmlordWidget();
	let settings = loadSettings();
	let emitted = 0;

	function playSound(tag: Tag): void {
		if (!settings.sound) return;
		const name = soundFileFor(tag);
		if (!name) return;
		const file = join(SOUNDS_DIR, name);
		if (!existsSync(file)) return;

		const cmd =
			process.platform === "darwin" ? "afplay" : process.platform === "linux" ? "paplay" : undefined;
		if (!cmd) return;
		pi.exec(cmd, [file], { timeout: 4000 }).catch(() => {
			// no audio player available: silent fallback
		});
	}

	function syncWidget(ctx: ExtensionContext): void {
		if (!settings.avatar || !ctx.hasUI) {
			ctx.ui.setWidget("rage-prompter", undefined);
			return;
		}
		widget.setShowImage(true);
		ctx.ui.setWidget("rage-prompter", (tui, theme) => {
			widget.attach(tui, theme as never);
			return widget;
		});
	}

	function emitLine(tag: Tag, line: string): void {
		widget.setState(tag, line, true);
		playSound(tag);
	}

	// --- session lifecycle -------------------------------------------------

	pi.on("session_start", async (_event, ctx) => {
		settings = loadSettings();
		if (ctx.hasUI && !settings.setup_done) {
			await runSetup(ctx, true);
			settings = loadSettings();
		}
		syncWidget(ctx);
	});

	// --- `/rage <prompt>` shortcut ----------------------------------------

	pi.on("input", async (event, ctx) => {
		if (event.source === "extension") return;
		const m = /^\/(?:rage|rp)(?:\s+([\s\S]*))?$/.exec(event.text.trim());
		if (!m) return;

		const body = (m[1] ?? "").trim();
		if (!body) {
			ctx.ui.notify("用法：/rage <你的 prompt>   设置：/rage:settings", "info");
			return { action: "handled" };
		}
		if (body === "settings" || body === "设置") {
			await settingsPanel(ctx);
			settings = loadSettings();
			syncWidget(ctx);
			return { action: "handled" };
		}
		return { action: "transform", text: `/skill:rage-prompter ${body}` };
	});

	// --- live parsing of the rant during streaming ------------------------

	pi.on("agent_start", async () => {
		emitted = 0;
		widget.setActive(true);
	});

	pi.on("message_start", async (event) => {
		if ((event.message as { role?: string }).role === "assistant") emitted = 0;
	});

	pi.on("message_update", async (event) => {
		const message = event.message as { role?: string };
		if (message.role !== "assistant") return;
		const lines = extractRageLines(extractText(message));
		for (; emitted < lines.length; emitted++) {
			emitLine(lines[emitted].tag, lines[emitted].text);
		}
	});

	pi.on("message_end", async (event) => {
		const message = event.message as { role?: string };
		if (message.role !== "assistant") return;
		const lines = extractRageLines(extractText(message));
		for (; emitted < lines.length; emitted++) {
			emitLine(lines[emitted].tag, lines[emitted].text);
		}
		emitted = 0;
	});

	pi.on("agent_settled", async () => {
		widget.setActive(false);
	});

	// --- emoji badges inside ```rage blocks --------------------------------

	pi.registerMarkdownTransformer((markdown) => badgeRageBlocks(markdown));

	// --- `/rage:settings` command -----------------------------------------

	const settingsHandler = async (args: string, ctx: ExtensionContext) => {
		const raw = args.trim();
		if (!raw) {
			await settingsPanel(ctx);
			settings = loadSettings();
			syncWidget(ctx);
			return;
		}

		const lower = raw.toLowerCase();
		if (lower === "reset") {
			resetSettings();
			ctx.ui.notify("RAGE-PROMPTER：设置已重置。", "info");
			settings = loadSettings();
			syncWidget(ctx);
			return;
		}

		const [keyRaw, valueRaw] = lower.split(/\s+/);
		const key = SETTING_KEYS.find((k) => k === keyRaw);
		if (!key || !valueRaw) {
			ctx.ui.notify(
				`用法：/rage:settings [${SETTING_KEYS.join("|")}] <value>  或 /rage:settings reset  或留空打开面板`,
				"warning",
			);
			return;
		}

		const updated = loadSettings();
		if (applyValue(updated, key, valueRaw)) {
			saveSettings(updated);
			settings = updated;
			syncWidget(ctx);
			ctx.ui.notify(`Saved: ${key} = ${valueRaw}`, "info");
		} else {
			ctx.ui.notify(`无效的值：${valueRaw}（可选：${VALUE_OPTIONS[key].join(" / ")}）`, "warning");
		}
	};

	const settingsCompletions = (prefix: string) => {
		const parts = prefix.trim().split(/\s+/);
		const items =
			parts.length <= 1
				? [...SETTING_KEYS, "reset"].map((k) => ({ value: k, label: k }))
				: (VALUE_OPTIONS[parts[0] as (typeof SETTING_KEYS)[number]] ?? []).map((v) => ({
						value: `${parts[0]} ${v}`,
						label: v,
					}));
		const filtered = items.filter((i) => i.value.startsWith(prefix.trim()) || i.label.startsWith(prefix.trim()));
		return filtered.length > 0 ? filtered : null;
	};

	pi.registerCommand("rage:settings", {
		description: "RAGE-PROMPTER settings panel (send mode, intensity, avatar, sound, profanity)",
		getArgumentCompletions: settingsCompletions,
		handler: settingsHandler,
	});
	pi.registerCommand("rage-settings", {
		description: "Alias for /rage:settings",
		getArgumentCompletions: settingsCompletions,
		handler: settingsHandler,
	});
}
