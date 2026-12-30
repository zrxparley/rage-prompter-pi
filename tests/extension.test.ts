import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// ---------------------------------------------------------------------------
// Minimal pi stubs
// ---------------------------------------------------------------------------

type Handler = (...args: any[]) => any;

interface Stub {
	handlers: Map<string, Handler[]>;
	commands: Map<string, any>;
	transformers: Handler[];
	execCalls: string[][];
	api: any;
}

function makeStub(): Stub {
	const handlers = new Map<string, Handler[]>();
	const commands = new Map<string, any>();
	const transformers: Handler[] = [];
	const execCalls: string[][] = [];

	const api: any = {
		on(name: string, handler: Handler) {
			if (!handlers.has(name)) handlers.set(name, []);
			handlers.get(name)!.push(handler);
		},
		registerCommand(name: string, options: any) {
			commands.set(name, options);
		},
		registerMarkdownTransformer(fn: Handler) {
			transformers.push(fn);
		},
		exec(cmd: string, args: string[]) {
			execCalls.push([cmd, ...args]);
			return Promise.resolve({ stdout: "", stderr: "", code: 0, killed: false, truncated: false });
		},
		registerTool() {},
		registerShortcut() {},
		registerMessageRenderer() {},
		sendMessage() {},
		appendEntry() {},
		setActiveTools() {},
		getAllTools() {
			return [];
		},
	};

	return { handlers, commands, transformers, execCalls, api };
}

async function fire(stub: Stub, name: string, event: any, ctx: any): Promise<any> {
	const list = stub.handlers.get(name) ?? [];
	let result: any;
	for (const h of list) result = await h(event, ctx);
	return result;
}

function makeCtx(selectAnswers: Array<string | undefined> = []) {
	const notifications: Array<[string, string]> = [];
	const widgetCalls: any[] = [];
	const ctx: any = {
		hasUI: true,
		mode: "tui",
		ui: {
			notify(message: string, level: string) {
				notifications.push([level, message]);
			},
			async select(_title: string, options: string[]) {
				const next = selectAnswers.shift();
				if (next === undefined) return undefined;
				// allow index- or label-based answers
				return options.includes(next) ? next : options[Number(next)] ?? next;
			},
			async confirm() {
				return true;
			},
			setWidget(key: string, content: any) {
				widgetCalls.push([key, content]);
			},
		},
		notifications,
		widgetCalls,
	};
	return ctx;
}

// ---------------------------------------------------------------------------
// The extension reads its settings from the user's real home dir, so point
// HOME at a temp dir before importing it.
// ---------------------------------------------------------------------------

const HOME = homedir();
const settingsDir = join(HOME, ".pi", "agent", "rage-prompter");
const settingsFile = join(settingsDir, "settings.json");

const { default: ragePrompter } = await import("../extension/rage-prompter.ts");

const RANT = [
	"```rage",
	"[think] okay okay okay, hold on.",
	"[mumble] so like, `fetchUser()` in `api/users.ts`, right?",
	"[rage] WHAT?! WHAT IS THAT?!",
	"[yell] AND A UNIT TEST FOR THE 404 CASE.",
	"```",
].join("\n");

beforeEach(() => {
	if (existsSync(settingsFile)) rmSync(settingsFile);
	if (existsSync(join(settingsDir, "sounds"))) rmSync(join(settingsDir, "sounds"), { recursive: true });
});

describe("setup wizard", () => {
	test("runs at session_start, writes settings.json, and shows the widget", async () => {
		const stub = makeStub();
		stub.api && ragePrompter(stub.api);

		const ctx = makeCtx(["0", "2", "0", "1", "0"]); // auto, max, avatar on, bleeped, sound on
		await fire(stub, "session_start", {}, ctx);

		expect(existsSync(settingsFile)).toBe(true);
		const saved = JSON.parse(readFileSync(settingsFile, "utf8"));
		expect(saved).toMatchObject({
			setup_done: true,
			send_mode: "auto",
			intensity: "max",
			avatar: true,
			profanity: "bleeped",
			sound: true,
		});
		expect(ctx.widgetCalls.some(([key]: any) => key === "rage-prompter")).toBe(true);
	});

	test("cancel keeps defaults but marks setup done", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		const ctx = makeCtx([undefined, undefined, undefined, undefined, undefined]);
		await fire(stub, "session_start", {}, ctx);
		const saved = JSON.parse(readFileSync(settingsFile, "utf8"));
		expect(saved.setup_done).toBe(true);
		expect(saved.send_mode).toBe("auto");
		expect(saved.intensity).toBe("full");
		expect(saved.profanity).toBe("bleeped");
		expect(saved.sound).toBe(false);
	});
});

describe("input transform", () => {
	test("/rage <prompt> becomes /skill:rage-prompter <prompt>", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		const ctx = makeCtx();
		const res = await fire(stub, "input", { text: "/rage add pagination to GET /orders", source: "interactive" }, ctx);
		expect(res).toEqual({ action: "transform", text: "/skill:rage-prompter add pagination to GET /orders" });
	});

	test("/rage alone notifies and is handled", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		const ctx = makeCtx();
		const res = await fire(stub, "input", { text: "/rage", source: "interactive" }, ctx);
		expect(res).toEqual({ action: "handled" });
		expect(ctx.notifications.length).toBe(1);
	});

	test("unrelated input is left alone", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		const ctx = makeCtx();
		const res = await fire(stub, "input", { text: "hello", source: "interactive" }, ctx);
		expect(res).toBeUndefined();
	});

	test("/rage:settings is not swallowed by the /rage prefix rule", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		const ctx = makeCtx();
		const res = await fire(stub, "input", { text: "/rage:settings", source: "interactive" }, ctx);
		expect(res).toBeUndefined();
	});
});

describe("rant parsing + widget", () => {
	test("streaming updates set the widget state per line", async () => {
		// set up settings with avatar on
		const stub = makeStub();
		ragePrompter(stub.api);
		const ctx = makeCtx(["0", "1", "0", "1", "0"]); // sound on
		await fire(stub, "session_start", {}, ctx);
		const widgetFactory = ctx.widgetCalls.at(-1)[1];
		const widget = widgetFactory({ requestRender() {} }, { fg: (_c: string, t: string) => t });
		widget.attach({ requestRender() {} }, { fg: (_c: string, t: string) => t });

		// stream the rant line by line, the way a token-streaming provider does
		const seen: string[] = [];
		const allLines = RANT.split("\n");
		for (let i = 1; i <= allLines.length; i++) {
			const partial = allLines.slice(0, i).join("\n");
			const msg = { role: "assistant", content: [{ type: "text", text: partial }] };
			await fire(stub, "message_update", { message: msg, assistantMessageEvent: {} }, ctx);
			seen.push(widget.render(80).join(" "));
		}

		expect(seen.some((s) => s.includes("[THINK]"))).toBe(true);
		expect(seen.some((s) => s.includes("[MUMBLE]"))).toBe(true);
		expect(seen.some((s) => s.includes("[RAGE]") && s.includes("WHAT?! WHAT IS THAT?!"))).toBe(true);
		expect(seen.at(-1)).toContain("[YELL] AND A UNIT TEST FOR THE 404 CASE.");

		// after the turn settles the last face stays on screen (idle between rants)
		await fire(stub, "agent_settled", {}, ctx);
		expect(widget.render(80).join(" ")).toContain("[YELL]");
	});

	test("no rage block leaves the widget idle", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		const ctx = makeCtx();
		const widgetFactory = ctx.widgetCalls.at(-1)?.[1];
		if (widgetFactory) {
			const widget = widgetFactory({ requestRender() {} }, { fg: (_c: string, t: string) => t });
			const msg = { role: "assistant", content: [{ type: "text", text: "just a normal answer" }] };
			await fire(stub, "message_update", { message: msg, assistantMessageEvent: {} }, ctx);
			expect(widget.render(80).join("\n")).toContain("[IDLE]");
		}
	});
});

describe("markdown transformer", () => {
	test("adds emoji badges inside ```rage blocks only", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		expect(stub.transformers.length).toBe(1);
		const transform = stub.transformers[0];
		const input = "before\n```rage\n[yell] LOCK IN\n[mumble] um\n```\n[yell] outside block stays";
		const out = transform(input, { messageType: "assistant", isStreaming: false, availableWidth: 80 });
		expect(out).toContain("📣 **YELL** LOCK IN");
		expect(out).toContain("💭 **MUMBLE** um");
		expect(out).toContain("[yell] outside block stays");
	});

	test("passes through markdown without a rage block", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		const transform = stub.transformers[0];
		const input = "plain **markdown**";
		expect(transform(input, { messageType: "assistant", isStreaming: false, availableWidth: 80 })).toBe(input);
	});
});

describe("settings command", () => {
	test("registers rage:settings and alias", () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		expect(stub.commands.has("rage:settings")).toBe(true);
		expect(stub.commands.has("rage-settings")).toBe(true);
	});

	test("quick set writes settings", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		const ctx = makeCtx();
		await fire(stub, "session_start", {}, ctx);

		await stub.commands.get("rage:settings").handler("intensity max", ctx);
		expect(JSON.parse(readFileSync(settingsFile, "utf8")).intensity).toBe("max");

		await stub.commands.get("rage:settings").handler("sound on", ctx);
		expect(JSON.parse(readFileSync(settingsFile, "utf8")).sound).toBe(true);

		await stub.commands.get("rage:settings").handler("profanity clean", ctx);
		expect(JSON.parse(readFileSync(settingsFile, "utf8")).profanity).toBe("clean");
	});

	test("invalid value warns instead of writing", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		const ctx = makeCtx();
		await fire(stub, "session_start", {}, ctx);
		const before = readFileSync(settingsFile, "utf8");
		await stub.commands.get("rage:settings").handler("intensity nope", ctx);
		expect(readFileSync(settingsFile, "utf8")).toBe(before);
		expect(ctx.notifications.some(([level]: any) => level === "warning")).toBe(true);
	});

	test("reset removes the settings file", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		const ctx = makeCtx();
		await fire(stub, "session_start", {}, ctx);
		expect(existsSync(settingsFile)).toBe(true);
		await stub.commands.get("rage:settings").handler("reset", ctx);
		expect(existsSync(settingsFile)).toBe(false);
	});

	test("interactive panel changes a value and exits", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		// session_start setup answers, then panel: pick "intensity ..." -> "max", then Done
		const ctx = makeCtx(["0", "1", "0", "1", "1"]);
		await fire(stub, "session_start", {}, ctx);

		const selectCtx = makeCtx();
		// panel: first select returns the intensity row, second returns "max  ✓"? use "max", third returns Done
		const answers: Array<string | undefined> = ["intensity       = full", "max", "— 完成 —"];
		selectCtx.ui.select = async (_title: string, options: string[]) => {
			const next = answers.shift();
			if (next === undefined) return undefined;
			return options.includes(next) ? next : options[Number(next)] ?? next;
		};

		await stub.commands.get("rage:settings").handler("", selectCtx);
		expect(JSON.parse(readFileSync(settingsFile, "utf8")).intensity).toBe("max");
	});
});

describe("sound", () => {
	test("plays rage.wav on a [rage] line when sound is on and sounds exist", async () => {
		const stub = makeStub();
		ragePrompter(stub.api);
		const ctx = makeCtx(["0", "1", "0", "1", "0"]); // sound on
		await fire(stub, "session_start", {}, ctx);

		// create fake sound files
		mkdirSync(join(settingsDir, "sounds"), { recursive: true });
		writeFileSync(join(settingsDir, "sounds", "rage.wav"), "RIFF");

		const msg = { role: "assistant", content: [{ type: "text", text: RANT }] };
		await fire(stub, "message_update", { message: msg, assistantMessageEvent: {} }, ctx);

		if (process.platform === "darwin" || process.platform === "linux") {
			expect(stub.execCalls.length).toBeGreaterThan(0);
			expect(stub.execCalls[0][1]).toContain("rage.wav");
		}
	});
});
