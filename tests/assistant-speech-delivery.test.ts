import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import { AssistantSpeechSource, AssistantSpeechQueue, assistantSpeechWithinBudget } from "../extensions/core/assistant-speech.ts";
import { TurnTracker, shouldSplitSpeech, isClosedAnswer } from "../extensions/core/turn-lifecycle.ts";
import { extractAssistantParts, TrailBuilder } from "../extensions/core/trail.ts";
import { unwrapMcpResult } from "../extensions/core/result.ts";
import { parsePostSessionReceipt, TRAIL_CLOSING_ATTEMPTS, TrailDeliveryState } from "../extensions/core/post-session-receipt.ts";
import { isNonChatWorkSubject, TURN_LIFECYCLE_REQUEST_TIMEOUT_MS } from "../extensions/core/work-subject.ts";
import { formatSenderStyleRepair, REMOTE_INGRESS_CONTEXT_CUSTOM_TYPE, senderStyleRepairNeeded } from "../extensions/core/remote-payload.ts";
import { runSpeaks, wakeIsQuiet } from "../extensions/core/run-voice.ts";
import { UsageRefusalReport } from "../extensions/core/usage-refusal.ts";

const source = readFileSync(new URL("../extensions/devspec-remote.ts", import.meta.url), "utf8");
const speech = source.slice(source.indexOf("const assistantSpeechQueue ="), source.indexOf("// Per-turn telemetry"));
const contextHook = source.slice(source.indexOf('\tpi.on("context"'), source.indexOf('\tpi.on("turn_start"'));
const endHook = source.slice(source.indexOf('\tpi.on("message_end"'), source.indexOf('\tpi.on("tool_execution_start"'));
const segment = source.slice(source.indexOf("async function postSegmentAnswer("), source.indexOf("/**\n * Settle the run"));
// The Activity writer a closing segment sends its last steps through (249a7090).
const tick = source.slice(source.indexOf("function trailTick()"), source.indexOf("/**\n * Explicitly close this connection"));
// What woke a segment decides whether it speaks (a868f41f): the real helpers, sliced.
const voice = source.slice(source.indexOf("function segmentWake("), source.indexOf("function isCommandTurnUnbound("));
const envelope = (details: unknown) => ({ content: [{ type: "text", text: JSON.stringify(details) }] });
const message = (text: string, stopReason = "stop", tools = false) => ({ role: "assistant", stopReason, content: [
	{ type: "thinking", thinking: "private thinking" }, { type: "text", text }, ...(tools ? [{ type: "toolCall", name: "bash" }] : []),
] });
function deferred() { let resolve!: () => void; const promise = new Promise<void>(r => resolve = r); return { resolve, promise }; }

function harness(gate?: Promise<void>, receipt?: (args: Record<string, unknown>) => unknown) {
	const hooks: Record<string, (event: any, ctx: any) => Promise<void> | void> = {};
	const journal: unknown[] = [], requests: Array<{ name: string; args: Record<string, unknown>; opts: Record<string, unknown>; token: string }> = [];
	const posts: Promise<void>[] = [], warnings: string[] = [];
	const bond = { connectionId: "connection", sessionId: "room", attachedAt: "2026-09-17T01:02:03.123456+00:00", speechAttachmentId: "epoch", connectionCapability: "private-cap" };
	const t = { revision: 1, tracker: new TurnTracker(), trail: new TrailBuilder(), receiptBatch: { noteAssistantText() {}, suppressEmptyFallback() { return false; } },
		trailDelivery: new TrailDeliveryState(), commandTurnId: "command", commandMessageId: "input", completionNeutral: false, canPost: () => true };
	t.tracker.userMessage("[DevSpec remote — message from Ali] continue");
	const ctx = { hasUI: true };
	const sandbox = {
		AssistantSpeechSource, AssistantSpeechQueue, assistantSpeechWithinBudget, unwrapMcpResult, parsePostSessionReceipt, runSpeaks, wakeIsQuiet,
		TurnTracker, shouldSplitSpeech, isClosedAnswer, extractAssistantParts, turn: t, pump: { bond, generation: 1, stop: false }, lastCtx: ctx,
		getBond: () => bond, resolveToken: async () => ({ token: "private-bearer" }), ensureTurn() {}, replyModelArgs: () => ({ model: { providerID: "test", modelID: "model" } }),
		interactionIdentity: () => undefined, exactInteractionContinuationArgs: (value: unknown) => value,
		noteProgressEvent: () => {}, currentProgressMarker: () => "1",
		DevspecToolError: Error, safeHasUI: () => true, notify: (_ctx: unknown, warning: string) => warnings.push(warning),
		trackTerminalPost: (post: Promise<void>) => posts.push(post), debug() {}, telemetry: { addMessageUsage() {} }, usageRefusal: new UsageRefusalReport(),
		INTERACTION_EVENT_CUSTOM_TYPE: "interaction", QUESTION_DISMISSAL_EVENT_CUSTOM_TYPE: "dismissal", splitTurnAtBoundary() { throw new Error("speech split execution"); },
		activeCommandStyles: new Map(), senderStyleRepairNeeded, formatSenderStyleRepair, REMOTE_INGRESS_CONTEXT_CUSTOM_TYPE,
		remoteRunActivityPolicy: () => ({ reportTranscript: true }),
		planSettle() { throw new Error("legacy speech planner called"); }, isCommandTurnUnbound: () => false,
		postToSession: async (_text: string, opts: { phase?: string }) => { assert.equal(opts.phase, "trail"); return true; },
		isNonChatWorkSubject, TRAIL_CLOSING_ATTEMPTS, TURN_LIFECYCLE_REQUEST_TIMEOUT_MS,
		nextTrailDelayMs: () => 0, keepInteractionContinuationAlive: async () => true, setTimeout,
		callDevspec: async (token: string, name: string, args: Record<string, unknown>, opts: Record<string, unknown>) => {
			(opts.beforeSend as () => void)?.();
			requests.push({ token, name, args, opts });
			if (name === "report_pickup") {
				await gate;
				return envelope({ ...args, attempt_id: "attempt" });
			}
			// The v2 lane carries no expected session: the receipt echoes the bond's
			// room, as the server would (item bf84793b).
			return envelope(receipt ? receipt(args) : { connection_id: args.connection_id, session_id: args.expected_session_id ?? bond.sessionId, phase: "answer", assistant_source_id: args.assistant_source_id, message_id: "row", delivery: { status: "stored", message_id: "row" } });
		},
		pi: { on: (name: string, fn: typeof hooks[string]) => hooks[name] = fn, appendEntry: (type: string, data: unknown) => journal.push({ type, data }) },
	};
	const api = runInNewContext(stripTypeScriptTypes(`${voice}\n${speech}\n${tick}\n${segment}\n${contextHook}\n${endHook}\n({ prepareAssistantSpeech, postSegmentAnswer })`), sandbox);
	return { hooks, ctx, t, bond, sandbox, requests, journal, warnings, api, drain: () => Promise.all(posts) };
}

test("actual context/message_end hooks deliver each text in order, tools and abort/error included, without second settle speech", async () => {
	const h = harness();
	const texts = ["I’ll wait for the build.", "  raw 👩‍💻\n\n", "partial abort", "partial error", "same", "same"];
	for (const [i, text] of texts.entries()) {
		await h.hooks.context({}, h.ctx);
		await h.hooks.message_end({ message: message(text, i === 2 ? "aborted" : i === 3 ? "error" : "stop", i === 0) }, h.ctx);
	}
	await h.drain();
	// The v2 lane (bf84793b): ordinary speech never binds a scope — no
	// report_pickup, no attempt pin, no expected_* triple. Connection + source id
	// + text + ingest_version 2 is the whole post.
	assert.equal(h.requests.filter(r => r.name === "report_pickup").length, 0);
	const speech = h.requests.filter(r => r.name === "post_session_message");
	assert.deepEqual(speech.map(r => r.args.message), texts);
	assert.equal(new Set(speech.map(r => r.args.assistant_source_id)).size, texts.length);
	assert.ok(speech.every(r => r.args.complete_turn === false && r.args.ingest_version === 2 && r.args.attempt_id === undefined && r.args.expected_session_id === undefined && r.opts.connectionCapability === "private-cap"));
	assert.equal(await h.api.postSegmentAnswer(h.t, null, "run_end", true), false);
	assert.equal(h.requests.filter(r => r.name === "post_session_message").length, texts.length);
	assert.equal(JSON.stringify(h.journal).includes("private-"), false);
});

for (const variant of ["missing source", "wrong source", "untyped receipt", "wrong row"] as const) {
	test(`source delivery does not confirm a ${variant}`, async () => {
		const h = harness(undefined, args => ({
			connection_id: args.connection_id, session_id: args.expected_session_id, phase: "answer", message_id: "row",
			...(variant === "missing source" ? {} : { assistant_source_id: variant === "wrong source" ? "other-source" : args.assistant_source_id }),
			...(variant === "untyped receipt" ? {} : { delivery: { status: "stored", message_id: variant === "wrong row" ? "other-row" : "row" } }),
		}));
		await h.hooks.context({}, h.ctx);
		await h.hooks.message_end({ message: message("original source") }, h.ctx);
		await h.drain();
		assert.equal(h.warnings.length, 1);
		assert.match(JSON.stringify(h.journal), /"stored":false/);
		assert.equal(h.requests.filter(r => r.name === "post_session_message").length, 1);
	});
}

for (const change of ["capability", "epoch", "timestamp", "room ABA"] as const) {
	test(`capture under a changed ${change} drops the post rather than relabel or refresh it next round`, async () => {
		const h = harness();
		// Mutate the bond while capture is in flight (the token resolve is the only
		// async gap on the v2 lane): the current() guard reads the bond afterwards.
		const preparing = h.hooks.context({}, h.ctx);
		if (change === "capability") h.bond.connectionCapability = "new-cap";
		if (change === "epoch") h.bond.speechAttachmentId = "new-epoch";
		if (change === "timestamp") h.bond.attachedAt = "2026-09-17T01:02:04+00:00";
		if (change === "room ABA") { h.bond.sessionId = "other"; h.bond.sessionId = "room"; h.bond.speechAttachmentId = "new-epoch"; }
		await preparing;
		await h.hooks.message_end({ message: message("raw unsent") }, h.ctx);
		await h.hooks.context({}, h.ctx);
		await h.hooks.message_end({ message: message("later unsent") }, h.ctx);
		await h.drain();
		assert.equal(h.requests.filter(r => r.name === "post_session_message").length, 0);
		assert.equal(h.requests.filter(r => r.name === "report_pickup").length, 0);
		assert.match(JSON.stringify(h.journal), /raw unsent/);
		assert.equal(h.warnings.length, 2);
	});
}

test("no attached room and structural notice never fall back, publish, or warn", async () => {
	for (const notice of [false, true]) {
		const h = harness();
		// v2's one live check is attachment: no session, no post (item bf84793b).
		if (notice) h.t.completionNeutral = true; else h.bond.sessionId = "";
		await h.hooks.context({}, h.ctx);
		await h.hooks.message_end({ message: message("actual but unsupported") }, h.ctx);
		await h.drain();
		assert.equal(h.requests.length, 0);
		// A notice run is not room speech: its final message reaches the room as the
		// reply to its notices (6aad2b46). A connection in no room has no transcript
		// to store speech in (0ba072df). Neither is unconfirmed speech.
		assert.equal(h.warnings.length, 0);
		assert.deepEqual(h.journal, []);
	}
});

// 0ba072df: a standalone Pi, connected but attached to no room, used to print
// "assistant speech storage not confirmed" after every message.
for (const kind of ["local prompt", "automation run"] as const) {
	test(`a ${kind} on a connection attached to no room says nothing about speech storage`, async () => {
		const h = harness();
		h.bond.sessionId = "";
		h.t.commandTurnId = undefined as unknown as string;
		h.t.commandMessageId = undefined as unknown as string;
		h.t.tracker = new TurnTracker();
		h.t.tracker.userMessage(kind === "local prompt" ? "tidy the changelog" : "[DevSpec automation run — Routine dependency PRs] review the open updates");
		for (const text of ["Looking at the updates.", "Done."]) {
			await h.hooks.context({}, h.ctx);
			await h.hooks.message_end({ message: message(text) }, h.ctx);
		}
		await h.drain();
		assert.equal(h.requests.filter(r => r.name === "post_session_message").length, 0);
		assert.deepEqual(h.warnings, []);
		assert.equal(JSON.stringify(h.journal).includes('"stored":false'), false);
	});
}

test("a turn attached to a room mid-turn still warns when its speech cannot be stored", async () => {
	const h = harness();
	h.bond.sessionId = "";
	await h.hooks.context({}, h.ctx);
	// Attached before the message finished: the text was meant for the room now,
	// and no binding was prepared for it, so it is genuinely unconfirmed.
	h.bond.sessionId = "room";
	await h.hooks.message_end({ message: message("said after attaching") }, h.ctx);
	await h.drain();
	assert.equal(h.warnings.length, 1);
	assert.match(JSON.stringify(h.journal), /"stored":false/);
});

test("tool/custom/user/thinking input never becomes speech and a post cannot refresh revoked source authority", async () => {
	const h = harness();
	await h.hooks.context({}, h.ctx);
	for (const role of ["toolResult", "custom", "user", "system"]) {
		await h.hooks.message_end({ message: { role, content: [{ type: "text", text: "not assistant speech" }] } }, h.ctx);
	}
	await h.hooks.message_end({ message: { role: "assistant", content: [{ type: "thinking", thinking: "not speech" }] } }, h.ctx);
	assert.equal(h.journal.length, 0);
	await h.hooks.context({}, h.ctx);
	h.bond.connectionCapability = "replacement-cap";
	await h.hooks.message_end({ message: message("raw delayed text") }, h.ctx);
	await h.drain();
	assert.equal(h.requests.filter(r => r.name === "post_session_message").length, 0);
	assert.equal(h.requests.filter(r => r.name === "report_pickup").length, 0);
	assert.match(JSON.stringify(h.journal), /raw delayed text/);
	assert.doesNotMatch(JSON.stringify(h.journal), /replacement-cap|private-cap|private-bearer/);
	assert.equal(h.warnings.length, 1);
});

test("sources ignore non-assistant/empty content, preserve concatenation, and reject changed bytes", () => {
	const source = new AssistantSpeechSource();
	assert.equal(source.finalize({ role: "custom", content: [{ type: "text", text: "not speech" }] }), null);
	const captured = source.finalize(message("  text\n"));
	assert.equal(source.finalize(message("  text\n", "aborted")), captured);
	assert.throws(() => source.finalize(message("text")), /conflict/);
	assert.equal(new AssistantSpeechSource().finalize(message(" \u2060\u00ad\u200d\ufe0f\n")), null);
	assert.equal(new AssistantSpeechSource().finalize({ role: "assistant", content: [{ type: "text", text: "a" }, { type: "thinking", thinking: "hidden" }, { type: "text", text: "b" }] })?.text, "ab");
	assert.equal(assistantSpeechWithinBudget("😀".repeat(100000)), true);
	assert.equal(assistantSpeechWithinBudget("x".repeat(100001)), false);
	assert.equal(assistantSpeechWithinBudget("\u0001".repeat(85333)), true);
	assert.equal(assistantSpeechWithinBudget("\u0001".repeat(85334)), false);
});

test("context hook re-attaches a styled turn's response style only when its delivery context is gone", async () => {
	const h = harness();
	const styles = [{ id: "command-message", responseStyleNotes: ["Talk to me like a person talking aloud."] }];
	(h.sandbox.activeCommandStyles as Map<string, unknown>).set("command", styles);
	// Delivery context present: no-op, hook returns undefined.
	const present = await h.hooks.context({ messages: [{ role: "user" }, { role: "custom", customType: "devspec-remote-ingress-context" }] }, h.ctx);
	assert.equal(present, undefined);
	// Delivery context gone (compacted away): repair appends a style-only message.
	const repaired: any = await h.hooks.context({ messages: [{ role: "user" }] }, h.ctx);
	assert.equal(repaired.messages.length, 2);
	const repair = repaired.messages[1];
	assert.equal(repair.role, "custom");
	assert.equal(repair.customType, "devspec-remote-ingress-context");
	assert.equal(repair.display, false);
	assert.ok(String(repair.content).includes("command turn:command"));
	assert.ok(String(repair.content).includes("Talk to me like a person talking aloud."));
});

test("context hook never repairs without an active styled turn", async () => {
	const h = harness();
	const out = await h.hooks.context({ messages: [{ role: "user" }] }, h.ctx);
	assert.equal(out, undefined);
});
