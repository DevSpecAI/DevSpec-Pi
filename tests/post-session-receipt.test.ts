import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePostSessionReceipt, TRAIL_RETRY_FIRST_MS, TRAIL_RETRY_MAX_MS, trailRetryDelayMs, TrailDeliveryState } from "../extensions/core/post-session-receipt.ts";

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
	assert.ok(TRAIL_RETRY_MAX_MS >= TRAIL_RETRY_FIRST_MS);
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
	assert.match(notice, /trail delivery skipped/);
	assert.match(notice, /activity_attempt_closed/);
	assert.match(notice, /Activity for this work stops here/);
	assert.doesNotMatch(notice, /dvsc_secret|Not replaying automatically/);
	const malformed = new TrailDeliveryState();
	malformed.begin(1);
	malformed.refused("malformed");
	assert.match(malformed.refusalNotice()!, /trail delivery malformed/);
	const left = new TrailDeliveryState();
	left.begin(1);
	left.abandon();
	assert.equal(left.stopped, true);
	assert.equal(left.refusedByDevspec, false);
	assert.equal(left.refusalNotice(), null, "a room this Pi left is not DevSpec's refusal");
});

test("a trail update meant for a known attempt is acknowledged only on that attempt", () => {
	const receipt = (attempt: string) => envelope({ delivery: { status: "stored", message_id: attempt }, session_id: "session", connection_id: "connection",
		attempt_id: attempt, phase: "trail", diagnostics_only: true });
	const trail = { ...expected, phase: "trail" };
	assert.deepEqual(parsePostSessionReceipt(receipt("mine"), { ...trail, attemptId: "mine" }), { status: "stored", messageId: "mine", diagnosticsOnly: true });
	const other = parsePostSessionReceipt(receipt("command-attempt"), { ...trail, attemptId: "mine" });
	assert.equal(other.status, "malformed");
	assert.deepEqual("refusal" in other && other.refusal, { reason: "attempt_mismatch",
		error: "DevSpec stored these steps on a different piece of work than the one Pi opened for this work.",
		attempt_id: "command-attempt", expected_attempt_id: "mine" });
	const legacy = envelope({ message_id: "row", session_id: "session", connection_id: "connection", phase: "trail" });
	assert.equal(parsePostSessionReceipt(legacy, trail).status, "stored");
	assert.equal(parsePostSessionReceipt(legacy, { ...trail, attemptId: "mine" }).status, "malformed", "no attempt named, so not confirmed on this one");
});
