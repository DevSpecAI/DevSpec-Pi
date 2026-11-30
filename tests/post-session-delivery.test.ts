import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import { afterEach, test } from "node:test";
import { callDevspec, DevspecToolError, resetClientCache, setLaneClientFactoryForTests } from "../extensions/core/client.ts";
import { extractPostSessionRefusal, parsePostSessionReceipt, TRAIL_CLOSING_ATTEMPTS, TrailDeliveryState, trailRefusalCause, trailStepConflictNotice } from "../extensions/core/post-session-receipt.ts";
import { SourceLessAttemptGate } from "../extensions/core/source-less-attempts.ts";
import { TrailBuilder } from "../extensions/core/trail.ts";
import { isNonChatWorkSubject, TURN_LIFECYCLE_REQUEST_TIMEOUT_MS } from "../extensions/core/work-subject.ts";
import { safeHasUI } from "../extensions/core/ctx-guard.ts";
import { TrailPostFence } from "../extensions/core/question-receipt-lifecycle.ts";
import { setProjectChoice } from "../extensions/core/project-choice.ts";
import { resolveEndpoint } from "../extensions/core/auth-store.ts";
import { runSpeaks, wakeIsQuiet } from "../extensions/core/run-voice.ts";

const source = readFileSync(new URL("../extensions/devspec-remote.ts", import.meta.url), "utf8");
const postSource = source.slice(source.indexOf("function capturePostAuthority()"), source.indexOf("function trackTerminalPost("));
const segmentSource = source.slice(source.indexOf("async function postSegmentAnswer("), source.indexOf("/**\n * Settle the run"));
const tickSource = source.slice(source.indexOf("function trailTick()"), source.indexOf("/**\n * Explicitly close this connection"));
// What woke a segment decides whether it speaks (a868f41f): the real helpers, sliced.
const voice = source.slice(source.indexOf("function segmentWake("), source.indexOf("function isCommandTurnUnbound("));
const envelope = (data: unknown) => ({ content: [{ type: "text", text: JSON.stringify(data) }] });
const stored = (phase = "answer") => envelope({ session_id: "session", connection_id: "connection", phase, message_id: "row", delivery: { status: "stored", message_id: "row" } });
function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>(r => { resolve = r; });
	return { promise, resolve };
}

// Execute the actual controller functions with real callDevspec, replacing only
// runtime/transport boundaries. This catches inner transport replay, not just parser behavior.
// The clock is the sandbox's own: waits advance it instead of sleeping.
function harness(call: (args: Record<string, unknown>) => Promise<unknown>) {
	const clock = { now: 1_000_000 };
	const gate = new SourceLessAttemptGate();
	const requests: Record<string, unknown>[] = [];
	const timeouts: Array<number | undefined> = [];
	const sent = deferred<void>();
	setLaneClientFactoryForTests(async () => ({
		callTool: async ({ arguments: args }, _schema?: unknown, options?: { timeout?: number }) => { requests.push(args!); timeouts.push(options?.timeout); sent.resolve(); return call(args!); },
		readResource: async () => ({}), close: async () => {},
	}));
	const warnings: string[] = [];
	const logs: Array<[string, unknown]> = [];
	const active = { generation: 1, bond: { connectionId: "connection", sessionId: "session", connectionCapability: "secret-capability" }, stop: false };
	const context = {
		pump: active, lastCtx: { hasUI: true }, turn: null,
		settlePlan: { kind: "none" } as Record<string, unknown>,
		planSettle: () => context.settlePlan,
		activeCommandTurnIdentity: { turnId: "command", commandMessageId: "source" },
		getBond: () => active.bond, resolveToken: async () => ({ token: "secret-token" }),
		callDevspec, DevspecToolError, parsePostSessionReceipt, extractPostSessionRefusal, TrailDeliveryState, safeHasUI,
		debug: (event: string, fields: unknown) => logs.push([event, fields]),
		notify: (_ctx: unknown, message: string) => warnings.push(message),
		noteCommandTurnClosed: () => { context.activeCommandTurnIdentity = null as never; },
		AGENT_NAME: "Pi", replyModelArgs: () => ({}),
		exactInteractionContinuationArgs: (identity: Record<string, unknown>) => identity,
		remoteRunActivityPolicy: () => ({ reportTranscript: true }),
		nextTrailDelayMs: () => 0, isCommandTurnUnbound: (t: { commandTurnId?: string; commandMessageId?: string }) => !t.commandTurnId && !t.commandMessageId,
		runSpeaks, wakeIsQuiet, isNonChatWorkSubject, TRAIL_CLOSING_ATTEMPTS, TURN_LIFECYCLE_REQUEST_TIMEOUT_MS,
		trailRefusalCause, trailStepConflictNotice, sourceLessAttempts: gate,
		keepInteractionContinuationAlive: async () => true,
		Date: { now: () => clock.now },
		// A real timer can fire a millisecond before the wall clock reaches its due time.
		setTimeout: (resolve: () => void, ms: number) => { clock.now += Math.max(0, ms - 1); resolve(); },
		interactionIdentity: () => undefined, console: { error: (message: string) => warnings.push(message) },
	};
	const api = runInNewContext(stripTypeScriptTypes(`${voice}\n${postSource}\n${tickSource}\n${segmentSource}\n({postSegmentAnswer, postToSession, capturePostAuthority, trailTick, flushTrailBeforeClose, setTurn: value => { turn = value; }, setPump: value => { pump = value; }})`), context);
	return { ...api, active, requests, timeouts, sent: sent.promise, warnings, logs, context, clock, gate };
}

/** A segment as the extension builds it, with a real step builder and delivery state. */
function segment(h: ReturnType<typeof harness>, extra: Record<string, unknown> = {}) {
	return { revision: 1, completionNeutral: false, posts: 0, lastPostAt: 0, trail: new TrailBuilder(),
		trailDelivery: new TrailDeliveryState(), trailPostFence: new TrailPostFence(), canPost: h.capturePostAuthority(),
		tracker: { userKind: "remote", lastAssistantText: "", pendingBackgroundTasks: () => [] },
		receiptBatch: { deferTrail: () => false, suppressEmptyFallback: () => false }, commandTurnId: "command", commandMessageId: "source",
		...extra } as Record<string, any>;
}
const seqs = (post: Record<string, unknown> | undefined) => ((post?.trail_events ?? []) as Array<{ seq: number; status?: string }>).map((event) => [event.seq, event.status]);
const lostInTransit = () => { throw new Error("socket hang up after write"); };

afterEach(() => {
	setLaneClientFactoryForTests(null);
	resetClientCache();
	setProjectChoice("test", null);
	(globalThis as Record<string, unknown>).__devspecPiRateLimit = { until: 0 };
});

const bound = { phase: "answer", commandTurnId: "command", commandMessageId: "source", completeTurn: true };

test("bound MCP rejection and non-error noop each fail once, with identity intact", async () => {
	for (const raw of [
		{ isError: true, content: [{ type: "text", text: "Your message was NOT stored (stale_generation)." }] },
		envelope({ skipped: true, noop: true, reason: "stale_generation", retryable: false }),
	]) {
		const h = harness(async () => raw);
		assert.equal(await h.postToSession("private speech", bound), false);
		assert.equal(h.requests.length, 1);
		assert.equal(h.requests[0]!.command_turn_id, "command");
		assert.equal(h.requests[0]!.command_message_id, "source");
		assert.equal(h.requests[0]!.command_turn_unbound, undefined);
		assert.notEqual(h.context.activeCommandTurnIdentity, null);
		assert.equal(h.warnings.length, 1);
		assert.ok(!h.logs.some(([event]) => event === "post stored"));
		assert.ok(!JSON.stringify([h.logs, h.warnings]).includes("private speech"));
		resetClientCache();
	}
});

test("ambiguous response loss never duplicates speech/local_prompt in the inner transport", async () => {
	for (const options of [bound, { ...bound, completeTurn: false }, { turnKind: "local_prompt", localTurn: true }]) {
		const h = harness(async () => { throw new Error("socket closed after write private speech"); });
		assert.equal(await h.postToSession("private speech", options), false);
		assert.equal(h.requests.length, 1, "no hidden reconnect replay");
		assert.match(h.warnings[0]!, /unknown/);
		assert.doesNotMatch(h.warnings[0]!, /private speech|NOT stored/);
		resetClientCache();
	}
});

test("rate-limit refusal keeps shared cooldown but does not wait/replay mechanical speech", async () => {
	const h = harness(async () => ({ isError: true, content: [{ type: "text", text: "Rate limit exceeded. Retry in 5 seconds." }] }));
	assert.equal(await h.postToSession("speech", bound), false);
	assert.equal(h.requests.length, 1);
	assert.ok(((globalThis as Record<string, unknown>).__devspecPiRateLimit as { until: number }).until > Date.now());
});

test("authority is checked after client acquisition, and a captured segment cannot follow reattach", async () => {
	const h = harness(async () => stored());
	const gate = deferred<void>();
	const acquired = deferred<void>();
	setLaneClientFactoryForTests(async () => {
		acquired.resolve();
		await gate.promise;
		return { callTool: async () => { throw new Error("must not send"); }, readResource: async () => ({}), close: async () => {} };
	});
	const pending = h.postToSession("speech", bound);
	await acquired.promise;
	h.active.bond.sessionId = "replacement";
	gate.resolve();
	assert.equal(await pending, false);
	assert.equal(h.requests.length, 0);
	const canPost = h.capturePostAuthority();
	h.active.bond.sessionId = "third-room";
	assert.equal(await h.postToSession("old segment", { ...bound, isCurrent: canPost }), false);
	assert.equal(h.requests.length, 0);
});

test("a stored receipt logs success; late callback cannot clear replacement authority", async () => {
	setProjectChoice("test", { version: 1, endpoint: await resolveEndpoint(), source: "explicit", project: { id: "11111111-1111-4111-8111-111111111111", name: "Chosen project" } });
	const response = deferred<unknown>();
	const h = harness(async () => response.promise);
	const pending = h.postToSession("speech", bound);
	await h.sent; // Observe the request boundary, not a scheduler tick before optional scope I/O.
	const replacement = { turnId: "new-command", commandMessageId: "new-source" };
	h.context.activeCommandTurnIdentity = replacement;
	h.setPump({ ...h.active, generation: 2 });
	response.resolve(stored());
	assert.equal(await pending, true, "the old post was stored, but has no current authority");
	assert.equal(h.context.activeCommandTurnIdentity, replacement);
	assert.ok(h.logs.some(([event]) => event === "post stored"));
});

test("an update lost in transit is resent with its steps after a wait, and Activity keeps updating (249a7090)", async () => {
	let failNext = 1;
	const h = harness(async args => {
		if (failNext > 0) { failNext -= 1; lostInTransit(); }
		return stored(String(args.phase));
	});
	const t = segment(h);
	h.setTurn(t);
	t.trail.toolStart("call-1", "bash", { command: "npm test" });
	h.trailTick();
	await t.trailPostFence.drain();
	assert.equal(h.requests.length, 1);
	assert.ok(h.timeouts[0]! <= TURN_LIFECYCLE_REQUEST_TIMEOUT_MS, "a stuck update is given up on and resent, not waited on for a minute");
	assert.equal(t.trailDelivery.stopped, false, "a timeout or lost response never stops Activity");
	assert.deepEqual(h.warnings, [], "no replay warning for Activity; it is resent");
	h.trailTick();
	assert.equal(h.requests.length, 1, "not before the wait is over");
	h.clock.now += 2_000;
	t.trail.toolStart("call-2", "read", { path: "a.ts" });
	h.trailTick();
	await t.trailPostFence.drain();
	assert.equal(h.requests.length, 2);
	assert.deepEqual(seqs(h.requests[1]).map(([seq]) => seq), seqs(h.requests[0]).map(([seq]) => seq).concat(seqs(h.requests[1])[1]![0]),
		"the unacknowledged step again, with the new one");
	t.trail.toolEnd("call-2", "read", true, { content: [] });
	h.clock.now += 1;
	h.trailTick();
	await t.trailPostFence.drain();
	assert.deepEqual(seqs(h.requests[2]), [[seqs(h.requests[1])[1]![0], "ok"]], "after storage, only what changed");
	h.clock.now += 1;
	h.trailTick();
	assert.equal(h.requests.length, 3, "nothing new, nothing sent");
	assert.deepEqual(h.warnings, []);
});

test("an update in flight when its turn is replaced is never resent by the replacement", async () => {
	const response = deferred<unknown>();
	const h = harness(async () => response.promise);
	const previous = segment(h);
	previous.trail.toolStart("call-1", "bash", { command: "npm test" });
	h.setTurn(previous); h.trailTick(); h.trailTick();
	await h.sent;
	assert.equal(h.requests.length, 1, "one update in flight at a time");
	const replacement = segment(h); h.setTurn(replacement);
	response.resolve(stored("trail"));
	await previous.trailPostFence.drain();
	assert.equal(previous.trail.hasUnacknowledged, false);
	h.trailTick();
	assert.equal(h.requests.length, 1, "the replacement has no steps of its own yet");
});

test("a cooldown wait cannot move a captured post to a new room", async () => {
	const h = harness(async () => stored());
	(globalThis as Record<string, unknown>).__devspecPiRateLimit = { until: Date.now() + 20 };
	const pending = h.postToSession("speech", bound);
	await new Promise(resolve => setImmediate(resolve));
	h.active.bond.sessionId = "other-room";
	assert.equal(await pending, false);
	assert.equal(h.requests.length, 0);
});

test("malformed storage receipt is an explicit failure, and exact interaction args survive", async () => {
	const h = harness(async () => envelope({ ok: true }));
	const interaction = { attempt_id: "attempt", question_dismissal_event_id: "event", question_dismissal_question_id: "question", question_dismissal_claim_token: "claim" };
	assert.equal(await h.postToSession("speech", { phase: "answer", interaction }), false);
	assert.equal(h.requests.length, 1);
	for (const [key, value] of Object.entries(interaction)) assert.equal(h.requests[0]![key], value);
	assert.equal(h.requests[0]!.command_turn_unbound, true);
	assert.equal(h.requests[0]!.local_turn, undefined);
	assert.match(h.warnings[0]!, /malformed/);
	assert.doesNotMatch(JSON.stringify([h.logs, h.warnings]), /secret-token|secret-capability|claim/);
});


test("a refusal after session replacement still exposes failure without reading stale UI", async () => {
	const response = deferred<unknown>();
	const h = harness(async () => response.promise);
	const pending = h.postToSession("speech", bound);
	await h.sent;
	Object.defineProperty(h.context.lastCtx, "hasUI", { get() { throw new Error("stale after session replacement or reload"); } });
	response.resolve(envelope({ skipped: true, noop: true }));
	assert.equal(await pending, false);
	assert.equal(h.warnings.length, 1);
});


test("live updates carry only new or changed steps; the closing send goes before the answer, which carries none (249a7090)", async () => {
	const h = harness(async args => stored(String(args.phase)));
	const t = segment(h);
	h.setTurn(t); h.trailTick();
	await h.postSegmentAnswer(t, null, "run_end", true);
	assert.equal(h.requests.length, 0, "no steps, no Activity post");
	t.trail.toolStart("call-1", "create_task", { title: "Activity" });
	t.trail.toolStart("call-2", "bash", { command: "npm test" });
	h.trailTick(); await t.trailPostFence.drain();
	const [first, second] = seqs(h.requests[0]).map(([seq]) => seq);
	assert.deepEqual(seqs(h.requests[0]), [[first, "running"], [second, "running"]]);
	t.trail.toolEnd("call-1", "create_task", true, { content: [] });
	h.context.settlePlan = { kind: "final", message: "Task created." };
	assert.equal(await h.postSegmentAnswer(t, null, "run_end", true), true);
	assert.deepEqual(h.requests.map((post) => post.phase), ["trail", "trail", "answer"], "the closing Activity send, then the answer");
	assert.deepEqual(seqs(h.requests[1]), [[first, "ok"]], "only the step that changed; the running one was already stored");
	for (const post of h.requests.slice(0, 2)) {
		assert.equal(post.command_turn_id, "command");
		assert.equal("message" in post || "work_trail" in post, false);
	}
	assert.equal(h.requests[2]?.message, "Task created."); assert.equal(h.requests[2]?.complete_turn, true);
	assert.equal("trail_events" in h.requests[2]!, false, "the final answer carries no step list");
	assert.equal("work_trail" in h.requests[2]!, false);
});

test("the closing send resends what failed in transit a bounded number of times, then counts what is missing", async () => {
	const h = harness(async () => lostInTransit());
	const t = segment(h);
	t.trail.toolStart("call-1", "bash", { command: "npm test" });
	t.trail.toolStart("call-2", "read", { path: "a.ts" });
	const started = h.clock.now;
	assert.equal(await h.postSegmentAnswer(t, null, "run_end"), false);
	assert.equal(h.requests.length, TRAIL_CLOSING_ATTEMPTS);
	assert.ok(h.requests.every((post) => seqs(post).length === 2), "the same steps each time");
	assert.equal(h.clock.now - started, (2_000 - 1) + (4_000 - 1), "waits 2 s, then 4 s, between sends, even when a timer fires a little early");
	assert.deepEqual(h.warnings, ["DevSpec remote: 2 Activity steps from this work may be missing from the room's Activity: DevSpec did not confirm them."]);

	let failures = 1;
	const recovers = harness(async args => { if (failures-- > 0) lostInTransit(); return stored(String(args.phase)); });
	const u = segment(recovers);
	u.trail.toolStart("call-1", "bash", { command: "npm test" });
	await recovers.postSegmentAnswer(u, null, "run_end");
	assert.equal(recovers.requests.length, 2);
	assert.equal(u.trail.hasUnacknowledged, false);
	assert.deepEqual(recovers.warnings, []);
});

test("after DevSpec refuses an update, nothing more is sent for that work, at settle or after", async () => {
	const h = harness(async () => ({ ...envelope({ session_id: "session", connection_id: "connection", phase: "trail",
		skipped: true, noop: true, reason: "activity_attempt_closed", retryable: false, delivery: { status: "skipped", reason: "activity_attempt_closed", retryable: false } }), isError: true }));
	const t = segment(h);
	h.setTurn(t);
	t.trail.toolStart("call-1", "bash", { command: "npm test" });
	h.trailTick(); await t.trailPostFence.drain();
	assert.equal(h.requests.length, 1);
	assert.equal(t.trailDelivery.stopped, true);
	t.trail.toolEnd("call-1", "bash", true, { content: [] });
	h.clock.now += 60_000;
	h.trailTick();
	assert.equal(await h.postSegmentAnswer(t, null, "run_end"), false);
	assert.equal(h.requests.length, 1, "never resent after a refusal");
	assert.equal(h.warnings.length, 1, "the refusal, said once, with its reason");
	assert.equal(h.warnings[0], "DevSpec remote: Pi has stopped sending this work's Activity steps: DevSpec had already closed this work, so its later steps have nowhere to go.");
	assert.equal(t.trailDelivery.refusal?.reason, "activity_attempt_closed", "DevSpec's own reply is kept whole, out of the terminal");
});

test("a failed local prompt is reported even when the answer stores successfully", async () => {
	const h = harness(async args => args.turn_kind === "local_prompt"
		? { isError: true, content: [{ type: "text", text: "refused" }] } : stored());
	h.context.settlePlan = { kind: "local_mirror", prompt: "local input", answer: "local answer" };
	const t = { canPost: h.capturePostAuthority(),
		tracker: { lastAssistantText: "local answer", pendingBackgroundTasks: () => [], userKind: "user" },
		trail: { events: () => [], render: () => "" } };
	assert.equal(await h.postSegmentAnswer(t, null, "run_end"), false);
	assert.equal(h.requests.length, 2, "one prompt and one answer, not a prompt retry");
	assert.match(h.warnings[0]!, /local prompt delivery rejected/);
});

for (const [phase, reason] of [
	...["stale_generation", "stale_attempt", "attempt_finalized", "no_unanswered_dispatch", "conflict"].map(reason => ["trail", reason]),
	["answer", "already_finalized"],
	["needs_input", "connection_ended"],
]) {
	test(`MCP isError with structured ${phase}/${reason} receipt reports rejected, never unknown or replayed`, async () => {
		const raw = { ...envelope({ session_id: "session", connection_id: "connection", phase,
			skipped: true, noop: true, reason, retryable: false,
			delivery: { status: reason === "connection_ended" ? "rejected" : "skipped", reason, retryable: false },
		}), isError: true };
		assert.equal(parsePostSessionReceipt(raw, { sessionId: "session", connectionId: "connection", phase: phase! }).status, "rejected");
		const h = harness(async () => raw);
		assert.equal(await h.postToSession("private speech", { ...bound, phase }), false);
		assert.equal(h.requests.length, 1);
		assert.equal(h.requests[0]!.command_turn_id, "command");
		assert.equal(h.requests[0]!.command_message_id, "source");
		assert.equal(h.requests[0]!.command_turn_unbound, undefined);
		assert.equal(h.warnings.length, 1);
		assert.match(h.warnings[0]!, /delivery rejected/);
		assert.doesNotMatch(h.warnings[0]!, /unknown/);
		const failure = h.logs.find(([event]) => event === "post delivery failed")?.[1] as Record<string, boolean>;
		assert.equal(failure.rejected, true);
		assert.equal(failure.unknown, false);
		assert.ok(!h.logs.some(([event]) => event === "post stored"));
		assert.doesNotMatch(JSON.stringify([h.logs, h.warnings]), /private speech|secret-token|secret-capability|session_id|retryable|stale_generation|stale_attempt|attempt_finalized|no_unanswered_dispatch|conflict|already_finalized|connection_ended/);
	});
}

test("lifecycle-only noop_error is successful MCP work but never a content-storage acknowledgement", async () => {
	const raw = envelope({ session_id: "session", connection_id: "connection", phase: "error",
		closed_trail_turn: false, noop: true,
		delivery: { status: "skipped", reason: "noop_error", retryable: false },
	});
	const h = harness(async () => raw);
	const result = await callDevspec("secret-token", "post_session_message", {
		connection_id: "connection", command_turn_id: "command", command_message_id: "source",
		phase: "error", message: "cleanup only",
	}, { lane: "pump", retry: "never" });
	assert.equal(result, raw);
	assert.equal(h.requests.length, 1);
	assert.equal(parsePostSessionReceipt(result, { sessionId: "session", connectionId: "connection", phase: "error" }).status, "skipped");
});

test("outside a room nothing is sent, Activity included, and no warning is raised for it (249a7090)", async () => {
	const h = harness(async () => stored("trail"));
	h.active.bond = { connectionId: "connection", sessionId: undefined as never, connectionCapability: "secret-capability" };
	assert.equal(await h.postToSession(undefined, { phase: "trail", trailEvents: [{ seq: 1, kind: "domain" }], callerOwnsFailure: true }), false);
	for (const extra of [{}, { requestKind: "automation", commandTurnId: undefined, commandMessageId: undefined, workSubject: { kind: "automation_run", id: "run" }, workSubjectAttemptId: "attempt" }]) {
		const t = segment(h, extra);
		h.setTurn(t);
		t.trail.toolStart("call-1", "bash", { command: "npm run lint" });
		h.trailTick();
		await h.postSegmentAnswer(t, null, "run_end");
	}
	assert.equal(h.requests.length, 0);
	assert.deepEqual(h.warnings, []);
});

test("background work in a room sends its steps to its own attempt, naming no command, and stops if they land elsewhere", async () => {
	const attemptStored = (attempt: string) => envelope({ delivery: { status: "stored", message_id: attempt }, session_id: "session",
		connection_id: "connection", attempt_id: attempt, phase: "trail", diagnostics_only: true });
	let lands = "check-attempt";
	const h = harness(async () => attemptStored(lands));
	const background = () => ({ commandTurnId: undefined, commandMessageId: undefined, tracker: { userKind: "check_job", lastAssistantText: "", pendingBackgroundTasks: () => [] },
		workSubject: { kind: "check_job", id: "job" }, workSubjectAttemptId: "check-attempt", workGeneration: h.gate.open().generation });
	const t = segment(h, background());
	h.setTurn(t);
	t.trail.toolStart("call-1", "get_task", { task_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" });
	h.trailTick(); await t.trailPostFence.drain();
	assert.equal(h.requests.length, 1);
	for (const key of ["command_turn_id", "command_message_id", "command_turn_unbound", "local_turn", "message"]) {
		assert.equal(key in h.requests[0]!, false, `${key} is not sent`);
	}
	// The update names the work its pickup opened (76d0b6cf, DevSpec a79d06ab).
	assert.equal(h.requests[0]!.attempt_id, "check-attempt");
	assert.equal(t.trail.hasUnacknowledged, false);
	// DevSpec filed the next update on another attempt: never treated as delivered, and Activity stops,
	// said in plain words; the ids stay in the kept refusal.
	lands = "command-attempt";
	t.trail.toolEnd("call-1", "get_task", true, { content: [] });
	h.clock.now += 1;
	h.trailTick(); await t.trailPostFence.drain();
	assert.equal(t.trailDelivery.stopped, true);
	assert.deepEqual(h.warnings, ["DevSpec remote: Pi has stopped sending this work's Activity steps: DevSpec filed its latest update under different work, and Pi will not mix this work's steps into that work's Activity."]);
	assert.deepEqual(t.trailDelivery.refusal, { reason: "attempt_mismatch", attempt_id: "command-attempt", expected_attempt_id: "check-attempt" });
	const refused = h.logs.find(([event]) => event === "trail refused")?.[1] as Record<string, unknown>;
	assert.equal(refused.attemptMismatch, true, "kept in the structured debug record");
});

test("in a room, background steps with no attempt of their own are counted in the terminal, never only logged", async () => {
	const h = harness(async () => stored("trail"));
	for (const [extra, why] of [
		[{ workSubjectAttemptId: undefined, workSubjectPickupReady: Promise.resolve(null) }, "DevSpec did not open a place for this work when it started, so there was nowhere to put them"],
		[{ workSubjectAttemptId: undefined, workGeneration: undefined }, "DevSpec did not open a place for this work when it started, so there was nowhere to put them"],
	] as const) {
		h.warnings.length = 0;
		const orphan = segment(h, { commandTurnId: undefined, commandMessageId: undefined, tracker: { userKind: "check_job", lastAssistantText: "", pendingBackgroundTasks: () => [] },
			workSubject: { kind: "check_job", id: "job" }, workGeneration: h.gate.open().generation, ...extra });
		h.setTurn(orphan);
		orphan.trail.toolStart("call-2", "read", { path: "a.ts" });
		h.trailTick();
		await h.postSegmentAnswer(orphan, null, "run_end");
		assert.equal(h.requests.length, 0, "nothing to file them on, so nothing is sent");
		assert.deepEqual(h.warnings, [`DevSpec remote: 1 Activity step from this work is missing from the room's Activity: ${why}.`]);
	}
});

test("newer source-less work stops an older run's Activity at once, and opens only after its update in flight lands", async () => {
	const response = deferred<unknown>();
	const attemptStored = envelope({ delivery: { status: "stored", message_id: "notice-attempt" }, session_id: "session",
		connection_id: "connection", attempt_id: "notice-attempt", phase: "trail", diagnostics_only: true });
	const h = harness(async () => response.promise);
	const older = segment(h, { commandTurnId: undefined, commandMessageId: undefined, completionNeutral: true,
		workSubject: { kind: "server_notice", id: "notice" }, workSubjectAttemptId: "notice-attempt", workGeneration: h.gate.open().generation });
	h.setTurn(older);
	older.trail.toolStart("call-1", "read", { path: "a.ts" });
	h.trailTick();
	await h.sent;
	// A check job arrives: its pickup must not open while the notice's update could still land.
	const opening = h.gate.open();
	let opened = false;
	void opening.settled.then(() => { opened = true; });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(opened, false, "the newer attempt waits for the older update in flight");
	response.resolve(attemptStored);
	await older.trailPostFence.drain();
	await opening.settled;
	assert.equal(opened, true);
	assert.equal(older.trail.hasUnacknowledged, false, "the update in flight landed on the notice's own work");
	// The notice's later steps would now be filed under the check job: they are not sent, and are counted.
	older.trail.toolEnd("call-1", "read", true, { content: [] });
	h.clock.now += 1;
	h.trailTick();
	await h.postSegmentAnswer(older, null, "run_end");
	assert.equal(h.requests.length, 1);
	assert.deepEqual(h.warnings, ["DevSpec remote: 1 Activity step from this work is missing from the room's Activity: newer work started on this connection first, and DevSpec would have filed them under it."]);
});

test("steps DevSpec refused because their numbers were taken are not acknowledged: they get new numbers and go again", async () => {
	let firstReply = true;
	const h = harness(async args => {
		const steps = (args.trail_events as Array<{ seq: number }>).map((step) => step.seq);
		const conflicts = firstReply ? [steps[1]] : [];
		firstReply = false;
		return envelope({ delivery: { status: "stored", message_id: "attempt" }, session_id: "session", connection_id: "connection",
			attempt_id: "attempt", phase: "trail", diagnostics_only: false, step_conflicts: conflicts,
			step_conflicts_note: "These step numbers already belong to different steps in this work, so these steps were not stored. Give every step in one piece of work its own number." });
	});
	const t = segment(h);
	h.setTurn(t);
	t.trail.toolStart("call-1", "bash", { command: "npm test" });
	t.trail.toolStart("call-2", "read", { path: "a.ts" });
	h.trailTick(); await t.trailPostFence.drain();
	const [kept, taken] = seqs(h.requests[0]).map(([seq]) => seq as number);
	assert.deepEqual(t.trailDelivery.stepConflicts.map((conflict) => conflict.seqs), [[taken]], "the list is kept");
	assert.equal(h.warnings.length, 1);
	assert.equal(h.warnings[0], "DevSpec remote: DevSpec already holds a different step under one of this work's step numbers, so Pi gave that step a new number and is sending it again.");
	assert.deepEqual(t.trailDelivery.stepConflicts[0]!.detail.step_conflicts, [taken], "DevSpec's reply is kept, not printed");
	assert.equal((h.logs.find(([event]) => event === "trail step conflicts")?.[1] as Record<string, unknown>).firstConflict, taken);
	h.clock.now += 1;
	h.trailTick(); await t.trailPostFence.drain();
	const resent = seqs(h.requests[1]);
	assert.equal(resent.length, 1, "only the refused step goes again; the stored one stays acknowledged");
	assert.ok((resent[0]![0] as number) > taken!, "under a new number, above the one that was taken");
	assert.notEqual(resent[0]![0], kept);
	assert.equal(t.trail.hasUnacknowledged, false);
	assert.equal(t.trailDelivery.stopped, false, "Activity carries on");
});

test("trailTick reads and surfaces full structured refusal details (attempt_id, reason, retryable) from TrailDeliveryState (4e32d1a5)", async () => {
	const structuredRefusal = {
		session_id: "session",
		connection_id: "connection",
		phase: "trail",
		attempt_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
		reason: "attempt_finalized",
		retryable: false,
		delivery: {
			status: "skipped",
			reason: "attempt_finalized",
			attempt_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
			retryable: false,
		},
	};
	const h = harness(async () => ({ ...envelope(structuredRefusal), isError: true }));
	const t = segment(h);
	t.trail.toolStart("call-1", "read", { path: "a.ts" });
	h.setTurn(t);
	h.trailTick();
	await t.trailPostFence.drain();
	assert.deepEqual(t.trailDelivery.refusal, structuredRefusal);
	// The terminal says what the refusal means; the reply itself is kept whole, and
	// the debug record says which kind of refusal it was (4e32d1a5, 84dae49d).
	assert.deepEqual(h.warnings, ["DevSpec remote: Pi has stopped sending this work's Activity steps: DevSpec had already closed this work, so its later steps have nowhere to go."]);
	assert.doesNotMatch(h.warnings[0]!, /aaaaaaaa-bbbb|attempt_finalized|retryable|session|connection/);
	const refused = h.logs.find(([event]) => event === "trail refused")?.[1] as Record<string, unknown>;
	assert.equal(refused.workClosed, true);
	assert.equal(refused.rejected, true);
});

test("postSegmentAnswer surfaces full structured refusal details on answer and local_prompt posts (4e32d1a5)", async () => {
	const answerRefusal = {
		session_id: "session",
		connection_id: "connection",
		phase: "answer",
		attempt_id: "11111111-2222-4333-8444-555555555555",
		reason: "already_finalized",
		retryable: false,
	};
	const h = harness(async () => ({ ...envelope(answerRefusal), isError: true }));
	h.context.settlePlan = { kind: "final", message: "final answer" };
	const t = {
		canPost: h.capturePostAuthority(),
		tracker: { lastAssistantText: "final answer", pendingBackgroundTasks: () => [], userKind: "remote" },
		trail: { events: () => [], render: () => "" },
		trailDelivery: new TrailDeliveryState(),
		receiptBatch: { suppressEmptyFallback: () => false },
	};
	assert.equal(await h.postSegmentAnswer(t, null, "run_end"), false);
	assert.equal(h.warnings.length, 1);
	assert.ok(h.warnings[0]!.includes("answer delivery rejected"));
	assert.ok(h.warnings[0]!.includes("11111111-2222-4333-8444-555555555555"));
	assert.ok(h.warnings[0]!.includes("already_finalized"));
	assert.ok(h.warnings[0]!.includes("\"retryable\":false"));
});
