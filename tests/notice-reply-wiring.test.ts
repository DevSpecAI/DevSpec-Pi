import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import { AssistantSpeechSource, AssistantSpeechQueue, assistantSpeechWithinBudget } from "../extensions/core/assistant-speech.ts";
import { TurnTracker, shouldSplitSpeech, isClosedAnswer } from "../extensions/core/turn-lifecycle.ts";
import { extractAssistantParts, TrailBuilder } from "../extensions/core/trail.ts";
import { unwrapMcpResult } from "../extensions/core/result.ts";
import { parsePostSessionReceipt, TRAIL_ATTEMPT_MISMATCH, TRAIL_CLOSING_ATTEMPTS, TrailDeliveryState, trailStepConflictNotice } from "../extensions/core/post-session-receipt.ts";
import { TrailPostFence } from "../extensions/core/question-receipt-lifecycle.ts";
import { SourceLessAttemptGate } from "../extensions/core/source-less-attempts.ts";
import { runSpeaks, wakeIsQuiet } from "../extensions/core/run-voice.ts";
import { isNonChatWorkSubject, TURN_LIFECYCLE_REQUEST_TIMEOUT_MS } from "../extensions/core/work-subject.ts";
import { noticeReplyFinalText, noticeReplyTerminalMessage, postNoticeReply } from "../extensions/core/notice-reply.ts";
import { remoteRunActivityPolicy } from "../extensions/core/system-notice.ts";
import { UsageRefusalReport } from "../extensions/core/usage-refusal.ts";

// DevSpec item 6aad2b46. The REAL message_end hook and segment closer from
// devspec-remote.ts, with the wire mocked: a notice-woken segment's last message is
// its reply, posted only as a notice reply and never through the speech, trail,
// local-turn or completion writers. scripts/e2e-notice-reply.mjs runs the same in Pi.
const source = readFileSync(new URL("../extensions/devspec-remote.ts", import.meta.url), "utf8");
const speech = source.slice(source.indexOf("const assistantSpeechQueue ="), source.indexOf("// Per-turn telemetry"));
const endHook = source.slice(source.indexOf('\tpi.on("message_end"'), source.indexOf('\tpi.on("tool_execution_start"'));
const segment = source.slice(source.indexOf("async function postSegmentAnswer("), source.indexOf("/**\n * Settle the run"));
// The Activity writer that closes a segment's steps, and what decides who woke it.
const tick = source.slice(source.indexOf("function trailTick()"), source.indexOf("/**\n * Explicitly close this connection"));
const voice = source.slice(source.indexOf("function segmentWake("), source.indexOf("function isCommandTurnUnbound("));
const NOTICE = "17171717-1717-4171-8171-171717171717";
const envelope = (details: unknown) => ({ content: [{ type: "text", text: JSON.stringify(details) }] });
const assistant = (text: string, stopReason: string, tools = false) => ({ role: "assistant", stopReason, content: [{ type: "text", text }, ...(tools ? [{ type: "toolCall", name: "get_task" }] : [])] });

/** The connection's source-less work, as the extension orders it (SourceLessAttemptGate). */
const gate = new SourceLessAttemptGate();

function harness(options: { refuse?: string; customRefusal?: Record<string, unknown>; customRaw?: Record<string, unknown>; tellPerson?: boolean; attached?: boolean } = {}) {
	const hooks: Record<string, (event: any, ctx: any) => Promise<void> | void> = {};
	const requests: Array<{ name: string; args: Record<string, unknown> }> = [];
	const other: string[] = [], warnings: string[] = [], posts: Promise<void>[] = [];
	const bond = { connectionId: "11111111-1111-4111-8111-111111111111", sessionId: options.attached === false ? undefined : "room", connectionCapability: "cap" };
	const activity: Array<Record<string, unknown>> = [];
	const t: Record<string, unknown> = { revision: 1, tracker: new TurnTracker(), trail: new TrailBuilder(), receiptBatch: { noteAssistantText() {}, suppressEmptyFallback() { return false; } },
		trailDelivery: new TrailDeliveryState(), trailPostFence: new TrailPostFence(), completionNeutral: true, canPost: () => true, speechManaged: true,
		tellPerson: options.tellPerson === true,
		noticeReply: { connectionId: bond.connectionId, noticeIds: [NOTICE], forTheRecordIds: [], roomPromised: true, finalText: null } };
	class DevspecToolError extends Error {}
	const sandbox = {
		AssistantSpeechSource, AssistantSpeechQueue, assistantSpeechWithinBudget, unwrapMcpResult, parsePostSessionReceipt, TurnTracker, shouldSplitSpeech, isClosedAnswer, extractAssistantParts,
		noticeReplyFinalText, noticeReplyTerminalMessage, postNoticeReply, remoteRunActivityPolicy, DevspecToolError,
		turn: t, pump: { bond, generation: 1, stop: false }, lastCtx: { hasUI: true }, AGENT_NAME: "Pi",
		getBond: () => bond, resolveToken: async () => ({ token: "private-bearer" }), replyModelArgs: () => ({}),
		noteProgressEvent() {}, debug() {}, telemetry: { addMessageUsage() {} }, usageRefusal: new UsageRefusalReport(), safeHasUI: () => true,
		notify: (_ctx: unknown, warning: string) => warnings.push(warning), noteOwnRoomMessage: (id: string) => other.push(`own:${id}`),
		trackTerminalPost: (post: Promise<void>) => posts.push(post), splitTurnAtBoundary() { other.push("split"); },
		INTERACTION_EVENT_CUSTOM_TYPE: "interaction", QUESTION_DISMISSAL_EVENT_CUSTOM_TYPE: "dismissal",
		planSettle() { other.push("planSettle"); return { kind: "none" }; }, isCommandTurnUnbound: () => true, interactionIdentity: () => undefined,
		postToSession: async (_message: unknown, opts: Record<string, unknown>) => {
			if (opts.phase === "trail") { activity.push(opts); other.push("activity"); opts.onReceipt?.("stored"); return true; }
			other.push("postToSession"); return true;
		},
		isNonChatWorkSubject, TRAIL_CLOSING_ATTEMPTS, TURN_LIFECYCLE_REQUEST_TIMEOUT_MS, runSpeaks, wakeIsQuiet,
		sourceLessAttempts: gate, TRAIL_ATTEMPT_MISMATCH, trailStepConflictNotice,
		nextTrailDelayMs: () => 0, keepInteractionContinuationAlive: async () => true, setTimeout,
		callDevspec: async (_token: string, name: string, args: Record<string, unknown>, opts?: { beforeSend?: () => void }) => {
			opts?.beforeSend?.();
			requests.push({ name, args });
			if (args.system_notice_ids && options.customRefusal) throw new DevspecToolError(JSON.stringify(options.customRefusal));
			if (args.system_notice_ids && options.customRaw) return envelope(options.customRaw);
			if (args.system_notice_ids && options.refuse) throw new DevspecToolError(JSON.stringify({ delivery: { status: "rejected", reason: options.refuse, retryable: false }, error: `Refused: ${options.refuse}.` }));
			return envelope({ delivery: { status: "stored", message_id: "row" }, message_id: "row", session_id: "room", connection_id: args.connection_id, phase: "answer", ...(args.system_notice_ids ? { notice_reply: { notice_ids: args.system_notice_ids } } : {}), turn_effect: "none", complete_turn: false });
		},
		pi: { on: (name: string, fn: typeof hooks[string]) => hooks[name] = fn, appendEntry: () => other.push("journal") },
	};
	const api = runInNewContext(stripTypeScriptTypes(`${voice}\n${speech}\n${tick}\n${segment}\n${endHook}\n({ postSegmentAnswer })`), sandbox) as { postSegmentAnswer: (t: unknown, stats: null, why: string, complete?: boolean) => Promise<boolean> };
	return { hooks, t, api, requests, activity, other, warnings, drain: () => Promise.all(posts) };
}

test("a notice segment closes by posting its last message as the notice reply, and nothing else", async () => {
	const h = harness();
	await h.hooks.message_end({ message: assistant("Checking the record.", "toolUse", true) }, {});
	await h.hooks.message_end({ message: assistant("Your duplicate is closed.", "stop") }, {});
	await h.drain();
	assert.equal(await h.api.postSegmentAnswer(h.t, null, "run_end", true), false, "it completes no turn");
	assert.deepEqual(h.requests, [{ name: "post_session_message", args: { agent_name: "Pi", connection_id: "11111111-1111-4111-8111-111111111111", message: "Your duplicate is closed.", system_notice_ids: [NOTICE] } }]);
	assert.deepEqual(h.other, ["own:row"], "no speech, trail, prompt mirror or split");
	assert.deepEqual(h.warnings, []);
});

test("a notice run in a room sends its steps to its own attempt before its reply; outside a room it sends none (249a7090)", async () => {
	for (const attached of [true, false]) {
		const h = harness({ attached });
		Object.assign(h.t, { workSubject: { kind: "server_notice", id: NOTICE }, workSubjectAttemptId: "notice-attempt", workGeneration: gate.open().generation });
		(h.t.trail as TrailBuilder).toolStart("call-1", "get_task", { task_id: NOTICE });
		(h.t.trail as TrailBuilder).toolEnd("call-1", "get_task", true, { content: [] });
		await h.hooks.message_end({ message: assistant("Your duplicate is closed.", "stop") }, {});
		await h.drain();
		assert.equal(await h.api.postSegmentAnswer(h.t, null, "run_end", true), false, "it completes no turn");
		if (!attached) {
			assert.deepEqual(h.activity, [], "nowhere to show it, so nothing is sent");
			continue;
		}
		assert.deepEqual(h.other, ["activity", "own:row"], "the steps first, then the notice reply");
		assert.equal(h.activity.length, 1);
		const update = h.activity[0]!;
		assert.equal(update.expectedAttemptId, "notice-attempt");
		for (const key of ["commandTurnId", "commandMessageId", "commandTurnUnbound", "localTurn", "interaction"]) assert.equal(update[key], undefined, key);
		assert.deepEqual((update.trailEvents as Array<{ name: string; status: string }>).map((event) => [event.name, event.status]), [["get_task", "ok"]]);
		assert.equal(h.requests.length, 1, "the notice reply itself carries no steps");
		assert.equal("trail_events" in h.requests[0]!.args, false);
	}
});

test("a notice segment that ends on a tool call or an abort posts nothing", async () => {
	for (const last of [assistant("Still checking.", "toolUse", true), assistant("Partial", "aborted"), assistant("", "stop")]) {
		const h = harness();
		await h.hooks.message_end({ message: assistant("Earlier text.", "stop") }, {});
		await h.hooks.message_end({ message: last }, {});
		await h.drain();
		assert.equal(await h.api.postSegmentAnswer(h.t, null, "run_end", true), false);
		assert.deepEqual(h.requests, []);
		assert.deepEqual(h.warnings, []);
	}
});

test("a refused notice reply is shown in the terminal with DevSpec's reason and structured delivery receipt", async () => {
	const h = harness({ refuse: "not_attached" });
	await h.hooks.message_end({ message: assistant("Your duplicate is closed.", "stop") }, {});
	await h.api.postSegmentAnswer(h.t, null, "run_end", true);
	const expectedPayload = { delivery: { status: "rejected", reason: "not_attached", retryable: false }, error: "Refused: not_attached." };
	assert.deepEqual(h.warnings, [
		`DevSpec: The reply to the DevSpec notice was not posted to the room (not_attached). Refused: not_attached. Details: ${JSON.stringify(expectedPayload)}`,
	]);
});

test("settled-housekeeping notice receipts emit no fallback chat bubble and no warning when all findings were resolved", async () => {
	for (const options of [
		{
			customRefusal: {
				delivery: { status: "rejected", reason: "for_the_record", retryable: false },
				error: "Settled in housekeeping.",
				notice_ids: [NOTICE],
				settled_housekeeping: true,
				housekeeping_message_id: "hk-row",
			},
		},
		{
			customRaw: {
				delivery: { status: "skipped", reason: "settled_housekeeping" },
				notice_ids: [NOTICE],
				settled_housekeeping: true,
				housekeeping_message_id: "hk-row",
			},
		},
	]) {
		const h = harness(options);
		await h.hooks.message_end({ message: assistant("Settled the own-decision clash.", "stop") }, {});
		await h.drain();
		assert.equal(await h.api.postSegmentAnswer(h.t, null, "run_end", true), false);
		assert.equal(h.requests.length, 1, "only the single notice-reply call, no fallback chat post");
		assert.deepEqual(h.other, ["own:hk-row"], "housekeeping row marked own; no postToSession fallback bubble");
		assert.deepEqual(h.warnings, [], "no terminal error or warning");
	}
});
