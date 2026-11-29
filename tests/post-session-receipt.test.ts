import assert from "node:assert/strict";
import { test } from "node:test";
import { nextTrailDelayMs, parsePostSessionReceipt, TRAIL_MAX_GAP_MS, TRAIL_RETRY_FIRST_MS, TRAIL_TICK_MS, trailRefusalCause, trailRetryDelayMs, TrailDeliveryState, trailRefusalNotice, trailStepConflictNotice } from "../extensions/core/post-session-receipt.ts";

const expected = { connectionId: "connection", sessionId: "session", phase: "answer" };
const envelope = (data: unknown) => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
const answer = { message_id: "message", session_id: "session", connection_id: "connection", sort_key: 3,
	turn_kind: "agent", message_type: "external_agent", phase: "answer", complete_turn: true };

for (const [name, data, request] of [
	["final-only answer", answer, expected],
	["in-place final answer", { ...answer, response_status: "completed", closed_trail_turn: true }, expected],
	["mid-turn speech", { ...answer, complete_turn: undefined }, expected],
	["local_prompt", { ...answer, turn_kind: "local_prompt", message_type: "local_user_prompt", complete_turn: undefined }, { ...expected, turnKind: "local_prompt" }],
	["trail", { message_id: "message", session_id: "session", connection_id: "connection", phase: "trail", response_status: "streaming", sort_key: 3, work_trail_chars: 100 }, { ...expected, phase: "trail" }],
] as const) {
	test(`accepts deployed ${name} text-JSON and structured MCP envelopes`, () => {
		for (const raw of [envelope(data), { structuredContent: data, content: [] }]) {
			assert.deepEqual(parsePostSessionReceipt(raw, request), { status: "stored", messageId: "message" });
		}
	});
}

test("typed exact storage and idempotent receipts require matching durable row identity", () => {
	for (const status of ["stored", "idempotently_stored"] as const) {
		assert.deepEqual(parsePostSessionReceipt(envelope({ ...answer, delivery: { status, message_id: "message" } }), expected), { status, messageId: "message" });
	}
	assert.equal(parsePostSessionReceipt(envelope({ ...answer, delivery: { status: "stored", message_id: "other" } }), expected).status, "malformed");
});

test("non-error noop/skips cannot masquerade as storage, even with a row id", () => {
	for (const data of [
		{ session_id: "session", connection_id: "connection", phase: "trail", skipped: true, noop: true, retryable: false, reason: "stale_generation" },
		{ ...answer, noop: true, already_finalized: true },
		{ ...answer, delivery: { status: "skipped", reason: "already_finalized", retryable: false } },
	]) assert.equal(parsePostSessionReceipt(envelope(data), expected).status, "skipped");
});

test("MCP refusals and malformed envelopes never acknowledge storage", () => {
	assert.equal(parsePostSessionReceipt({ ...envelope(answer), isError: true }, expected).status, "rejected");
	assert.equal(parsePostSessionReceipt(envelope({ delivery: { status: "rejected", reason: "stale_generation", retryable: false } }), expected).status, "rejected");
	for (const raw of [null, {}, answer, envelope({}), envelope([]), { content: [{ type: "text", text: "{broken" }] },
		envelope({ ...answer, message_id: "" }), envelope({ ...answer, session_id: "wrong-room" }),
		envelope({ ...answer, phase: "trail" }), envelope({ ...answer, connection_id: "other" }),
		envelope({ ...answer, delivery: { status: "maybe" } })]) {
		assert.equal(parsePostSessionReceipt(raw, expected).status, "malformed");
	}
});

test("an update failed in transit is resent on a growing, capped wait; storage resets it", () => {
	// 2 s, 4 s, 8 s, then 10 s for as long as failures continue (item 249a7090).
	assert.deepEqual([1, 2, 3, 4, 5, 50].map(trailRetryDelayMs), [2_000, 4_000, 8_000, 10_000, 10_000, 10_000]);
	assert.equal(trailRetryDelayMs(Number.NaN), TRAIL_RETRY_FIRST_MS);
	assert.equal(trailRetryDelayMs(10_000), TRAIL_MAX_GAP_MS, "no overflow however long failures last");
	// One ceiling for both: a failing Pi never writes more often than a healthy one.
	assert.equal(Math.max(...[0, 5, 50].map(nextTrailDelayMs)), TRAIL_MAX_GAP_MS);
	assert.equal(nextTrailDelayMs(0), TRAIL_TICK_MS);
	const delivery = new TrailDeliveryState();
	const t0 = 1_000_000;
	assert.equal(delivery.begin(t0), true);
	assert.equal(delivery.begin(t0), false, "one update in flight at a time");
	assert.equal(delivery.failedInTransit(t0), 2_000);
	assert.equal(delivery.stopped, false, "a timeout or lost response never stops Activity");
	assert.equal(delivery.canSend(t0 + 1_999), false);
	assert.equal(delivery.waitMs(t0 + 500), 1_500);
	assert.equal(delivery.begin(t0 + 2_000), true, "resent once the wait is over");
	assert.equal(delivery.failedInTransit(t0 + 2_000), 4_000);
	assert.equal(delivery.begin(t0 + 6_000), true);
	delivery.stored();
	assert.equal(delivery.consecutiveFailures, 0);
	assert.equal(delivery.canSend(t0 + 6_000), true, "storage clears the wait");
	assert.equal(delivery.begin(t0 + 6_000), true);
	assert.equal(delivery.failedInTransit(t0 + 6_000), 2_000, "the next failure starts the schedule again");
	delivery.restartBackoff();
	assert.equal(delivery.canSend(t0 + 6_000), true, "closing sends start their own count");
});

test("only DevSpec refusing an update stops Activity, keeping its structured reason whole", () => {
	const refusal = { reason: "activity_attempt_closed", retryable: false, delivery: { status: "skipped", reason: "activity_attempt_closed" }, token: "dvsc_secret" };
	const delivery = new TrailDeliveryState();
	assert.equal(delivery.begin(1), true);
	delivery.refused("skipped", refusal);
	assert.equal(delivery.stopped, true);
	assert.equal(delivery.refusedByDevspec, true);
	assert.deepEqual(delivery.refusal, refusal, "kept unmodified (4e32d1a5)");
	assert.equal(delivery.begin(Number.MAX_SAFE_INTEGER), false, "never resent after a refusal");
	const notice = delivery.refusalNotice()!;
	assert.equal(notice, "DevSpec remote: Pi has stopped sending this work's Activity steps: DevSpec had already closed this work, so its later steps have nowhere to go.");
	assert.doesNotMatch(notice, /dvsc_secret|activity_attempt_closed|retryable|\{|Not replaying automatically/);
	const malformed = new TrailDeliveryState();
	malformed.begin(1);
	malformed.refused("malformed");
	assert.equal(malformed.refusalNotice(), "DevSpec remote: Pi has stopped sending this work's Activity steps: DevSpec's reply did not confirm its latest update was saved.");
	for (const reason of ["room_changed", "superseded"] as const) {
		const left = new TrailDeliveryState();
		left.begin(1);
		left.abandon(reason);
		assert.equal(left.stopped, true);
		assert.equal(left.refusedByDevspec, false);
		assert.equal(left.localStop, reason);
		assert.equal(left.refusalNotice(), null, "Pi stopping itself is not DevSpec's refusal");
	}
});

test("steps filed under other work are explained in plain words; the ids stay in the kept refusal", () => {
	const refusal = { reason: "attempt_mismatch", attempt_id: "11111111-1111-4111-8111-111111111111", expected_attempt_id: "22222222-2222-4222-8222-222222222222" };
	const delivery = new TrailDeliveryState();
	delivery.begin(1);
	delivery.refused("malformed", refusal);
	const notice = delivery.refusalNotice()!;
	assert.equal(notice, trailRefusalNotice(refusal));
	assert.equal(notice, "DevSpec remote: Pi has stopped sending this work's Activity steps: DevSpec filed its latest update under different work, and Pi will not mix this work's steps into that work's Activity.");
	assert.doesNotMatch(notice, /attempt_mismatch|11111111|22222222|\{/);
	assert.deepEqual(delivery.refusal, refusal);
});

test("a stored update that refused some step numbers keeps the list and what DevSpec said (DevSpecV2 #1743)", () => {
	const note = "These step numbers already belong to different steps in this work, so these steps were not stored. Give every step in one piece of work its own number.";
	const raw = envelope({ delivery: { status: "stored", message_id: "attempt" }, session_id: "session", connection_id: "connection",
		attempt_id: "attempt", phase: "trail", diagnostics_only: false, steps_received: 3, steps_written: 1, steps_unchanged: 0,
		step_conflicts: [7, 9], step_conflicts_note: note });
	const receipt = parsePostSessionReceipt(raw, { ...expected, phase: "trail" });
	assert.equal(receipt.status, "stored");
	assert.deepEqual("stepConflicts" in receipt && receipt.stepConflicts, { seqs: [7, 9],
		detail: { step_conflicts: [7, 9], step_conflicts_note: note, steps_received: 3, steps_written: 1, steps_unchanged: 0 } });
	const clean = parsePostSessionReceipt(envelope({ delivery: { status: "stored", message_id: "attempt" }, session_id: "session", connection_id: "connection",
		attempt_id: "attempt", phase: "trail", step_conflicts: [] }), { ...expected, phase: "trail" });
	assert.equal("stepConflicts" in clean, false, "an empty list is no conflict");
	const delivery = new TrailDeliveryState();
	delivery.begin(1);
	delivery.stored("stepConflicts" in receipt ? receipt.stepConflicts : undefined);
	assert.equal(delivery.stopped, false, "Activity carries on: the refused steps are renumbered and sent again");
	assert.deepEqual(delivery.stepConflicts.map((conflict) => conflict.seqs), [[7, 9]]);
	const notice = trailStepConflictNotice(delivery.stepConflicts[0]!);
	assert.equal(notice, "DevSpec remote: DevSpec already holds different steps under 2 of this work's step numbers, so Pi gave those steps new numbers and is sending them again.");
	assert.equal(delivery.stepConflicts[0]!.detail.step_conflicts_note, note, "DevSpec's reply is kept, not printed");
});

test("every Activity refusal reads as what happened and what to do, never as DevSpec's ids or codes", () => {
	const ids = { session_id: "33333333-3333-4333-8333-333333333333", connection_id: "44444444-4444-4444-8444-444444444444", attempt_id: "55555555-5555-4555-8555-555555555555" };
	const cases: Array<[Record<string, unknown>, string, string]> = [
		[{ ...ids, skipped: true, reason: "activity_attempt_closed", delivery: { status: "skipped", reason: "activity_attempt_closed", retryable: false } }, "work_closed", "DevSpec had already closed this work, so its later steps have nowhere to go"],
		[{ ...ids, delivery: { status: "rejected", reason: "attempt_finalized" } }, "work_closed", "DevSpec had already closed this work, so its later steps have nowhere to go"],
		[{ ...ids, skipped: true, reason: "activity_attempt_missing" }, "no_open_work", "DevSpec has no open record of this work to add steps to"],
		[{ error: "phase='trail' requires an exact open activity attempt for this command segment." }, "no_open_work", "DevSpec has no open record of this work to add steps to"],
		[{ ...ids, outcome: "connection_ended" }, "not_connected", "this Pi is no longer connected to the room. Run /devspec.remote reconnect if it should be"],
		[{ error: "Missing required parameter: connection_id or session_id." }, "not_connected", "this Pi is no longer connected to the room. Run /devspec.remote reconnect if it should be"],
		[{ ...ids, reason: "stale_generation" }, "room_moved_on", "the room has moved on to newer work"],
		[{ error: "Your message was NOT stored (no_unanswered_dispatch). Refresh." }, "room_moved_on", "the room has moved on to newer work"],
		[{ error: "Failed to store activity steps: merged remote projection trail events exceed cardinality limit" }, "not_saved", "DevSpec could not save its latest update. The next piece of work starts sending again"],
		// An update that named its work (attempt_id) and was refused: DevSpec a79d06ab's shape (item 76d0b6cf).
		[{ ...ids, skipped: true, error: "The work attempt_id names has finished, so it takes no more Activity. Nothing from this post was stored.", refusal: { reason: "work_closed", field: "attempt_id", attempt_id: ids.attempt_id }, delivery: { status: "skipped", retryable: false }, retryable: false }, "work_closed", "DevSpec had already closed this work, so its later steps have nowhere to go"],
		[{ ...ids, skipped: true, error: "attempt_id names no work on this connection. Nothing from this post was stored.", refusal: { reason: "work_not_found", field: "attempt_id", attempt_id: ids.attempt_id }, delivery: { status: "rejected", reason: "work_not_found", retryable: false } }, "no_open_work", "DevSpec has no open record of this work to add steps to"],
		[{ ...ids, skipped: true, refusal: { reason: "work_needs_continuation_identity", field: "attempt_id", attempt_id: ids.attempt_id } }, "needs_continuation", "DevSpec says this work continues an answered question, and Pi did not send it as that question's work"],
		[{ ...ids, reason: "something_new" }, "refused", "DevSpec did not accept its latest update"],
	];
	for (const [refusal, cause, words] of cases) {
		assert.equal(trailRefusalCause(refusal), cause, JSON.stringify(refusal));
		const notice = trailRefusalNotice(refusal);
		assert.equal(notice, `DevSpec remote: Pi has stopped sending this work's Activity steps: ${words}.`);
		assert.doesNotMatch(notice, /[0-9a-f]{8}-[0-9a-f]{4}|_[a-z]+_|\{|phase=|cardinality/i, notice);
	}
	assert.equal(trailRefusalCause(undefined), "unreadable");
});

test("a trail update meant for a known attempt is acknowledged only on that attempt", () => {
	const receipt = (attempt: string) => envelope({ delivery: { status: "stored", message_id: attempt }, session_id: "session", connection_id: "connection",
		attempt_id: attempt, phase: "trail", diagnostics_only: true });
	const trail = { ...expected, phase: "trail" };
	assert.deepEqual(parsePostSessionReceipt(receipt("mine"), { ...trail, attemptId: "mine" }), { status: "stored", messageId: "mine", diagnosticsOnly: true });
	const other = parsePostSessionReceipt(receipt("command-attempt"), { ...trail, attemptId: "mine" });
	assert.equal(other.status, "malformed");
	assert.deepEqual("refusal" in other && other.refusal, { reason: "attempt_mismatch",
		attempt_id: "command-attempt", expected_attempt_id: "mine" });
	const legacy = envelope({ message_id: "row", session_id: "session", connection_id: "connection", phase: "trail" });
	assert.equal(parsePostSessionReceipt(legacy, trail).status, "stored");
	assert.equal(parsePostSessionReceipt(legacy, { ...trail, attemptId: "mine" }).status, "malformed", "no attempt named, so not confirmed on this one");
});
