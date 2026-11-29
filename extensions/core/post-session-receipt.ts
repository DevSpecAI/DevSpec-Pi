import { unwrapMcpResult } from "./result.ts";

/**
 * Complete structured refusal payload returned by DevSpec on a rejected or
 * skipped `post_session_message` call, preserved unmodified (requirement
 * 4e32d1a5 — no field subsetting and no silent slicing).
 */
export type PostSessionRefusal = Record<string, unknown>;

export type PostSessionReceipt =
	| { status: "stored" | "idempotently_stored"; messageId: string; diagnosticsOnly?: true; stepConflicts?: TrailStepConflicts }
	| { status: "skipped" | "rejected" | "malformed"; refusal?: PostSessionRefusal };

/**
 * Steps a stored Activity update did NOT store, as DevSpec returns them
 * (DevSpecV2 PR #1743): each number already belongs to a different step in
 * this work. Kept whole: the numbers, DevSpec's note, and the receipt fields
 * that came with them (requirement 4e32d1a5).
 */
export interface TrailStepConflicts {
	seqs: number[];
	detail: PostSessionRefusal;
}

export interface ExpectedPostReceipt {
	connectionId: string;
	sessionId?: string | null;
	phase: string;
	turnKind?: string;
	/** Source-aware delivery must not accept a different row's legacy receipt. */
	assistantSourceId?: string;
	/**
	 * The exact attempt a trail update is meant for, when Pi knows it (the attempt
	 * report_pickup opened for a notice, check job or automation). A receipt naming
	 * another attempt stored the steps on different work, and is not acknowledged.
	 */
	attemptId?: string;
}

function record(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? value as Record<string, unknown> : null;
}

/** Preserve the server's structured refusal object whole, never dropping fields or slicing text. */
export function extractPostSessionRefusal(details: unknown, text?: string): PostSessionRefusal | undefined {
	const data = record(details);
	if (data && Object.keys(data).length > 0) return { ...data };
	if (typeof text === "string" && text.trim()) return { error: text.trim() };
	if (typeof details === "string" && details.trim()) return { error: details.trim() };
	return undefined;
}

/** Pi's own refusal reason when DevSpec filed an Activity update on other work than Pi opened for it. */
export const TRAIL_ATTEMPT_MISMATCH = "attempt_mismatch";

/** The step numbers a stored receipt says were refused, with everything DevSpec said about them. */
function trailStepConflicts(data: Record<string, unknown>): TrailStepConflicts | undefined {
	const raw = data.step_conflicts;
	if (!Array.isArray(raw)) return undefined;
	const seqs = raw.filter((seq): seq is number => typeof seq === "number" && Number.isInteger(seq) && seq > 0);
	if (seqs.length === 0) return undefined;
	const detail: PostSessionRefusal = { step_conflicts: raw };
	for (const [key, value] of Object.entries(data)) {
		if (key.startsWith("step_conflicts") || key.startsWith("steps_")) detail[key] = value;
	}
	return { seqs, detail };
}

/** Accept deployed text-JSON and structured MCP envelopes, never transport success alone. */
export function parsePostSessionReceipt(raw: unknown, expected: ExpectedPostReceipt): PostSessionReceipt {
	const { details, text, isError } = unwrapMcpResult(raw);
	if (isError) {
		const refusal = extractPostSessionRefusal(details, text);
		return refusal ? { status: "rejected", refusal } : { status: "rejected" };
	}
	const data = record(details);
	if (!data) return { status: "malformed" };
	const receipt = record(data.delivery);
	if (receipt?.status === "rejected") {
		const refusal = extractPostSessionRefusal(data, text);
		return refusal ? { status: "rejected", refusal } : { status: "rejected" };
	}
	if (data.skipped === true || data.noop === true || receipt?.status === "skipped") {
		const refusal = extractPostSessionRefusal(data, text);
		return refusal ? { status: "skipped", refusal } : { status: "skipped" };
	}
	if (data.error !== undefined) {
		const refusal = extractPostSessionRefusal(data, text);
		return refusal ? { status: "rejected", refusal } : { status: "rejected" };
	}
	const expectedSessionId = expected.sessionId ?? null;
	if ((data.session_id ?? null) !== expectedSessionId || data.phase !== expected.phase ||
		data.connection_id !== expected.connectionId ||
		(expected.turnKind !== undefined && data.turn_kind !== expected.turnKind)) return { status: "malformed" };
	// Attempt-backed trail posts (DevSpecV2 PR #1708 / item 01932667) attach directly
	// to `agent_connection_activity` for BOTH ordinary room commands (`diagnostics_only: false`)
	// and non-command runs (`diagnostics_only: true`) with `attempt_id` and no top-level
	// `message_id`. Accept both so ordinary room activity never freezes after its first
	// stored update, and mark `diagnosticsOnly: true` so `noteOwnRoomMessage` never treats
	// an `attempt_id` as a chat row.
	if (expected.phase === "trail" && typeof data.attempt_id === "string" && data.attempt_id.trim()) {
		if (!receipt || (receipt.status !== "stored" && receipt.status !== "idempotently_stored") ||
			receipt.message_id !== data.attempt_id) return { status: "malformed" };
		if (expected.attemptId !== undefined && data.attempt_id !== expected.attemptId) {
			return { status: "malformed", refusal: {
				reason: TRAIL_ATTEMPT_MISMATCH,
				attempt_id: data.attempt_id,
				expected_attempt_id: expected.attemptId,
			} };
		}
		const stepConflicts = trailStepConflicts(data);
		return { status: receipt.status, messageId: data.attempt_id, diagnosticsOnly: true, ...(stepConflicts ? { stepConflicts } : {}) };
	}
	// A trail update meant for a known attempt must be confirmed on that attempt.
	if (expected.phase === "trail" && expected.attemptId !== undefined) return { status: "malformed" };
	if (typeof data.message_id !== "string" || !data.message_id.trim()) return { status: "malformed" };
	if (expected.assistantSourceId !== undefined &&
		(data.assistant_source_id !== expected.assistantSourceId || !receipt)) return { status: "malformed" };
	if (data.delivery !== undefined) {
		if (!receipt || (receipt.status !== "stored" && receipt.status !== "idempotently_stored") ||
			receipt.message_id !== data.message_id) return { status: "malformed" };
		return { status: receipt.status, messageId: data.message_id };
	}
	// Legacy answer (including local_prompt) and trail successes all include the
	// persisted row id, session, connection and phase. Bare noop is NOT idempotence.
	return { status: "stored", messageId: data.message_id };
}

/** Strip only credentials/transport metadata from a refusal before display, preserving all structured refusal fields intact (4e32d1a5). */
function redactRefusalCredentials(value: unknown): unknown {
	if (typeof value === "string") {
		return value.replace(/dvsc_[A-Za-z0-9_-]+/g, "[REDACTED_CONNECTION_CAPABILITY]");
	}
	if (Array.isArray(value)) return value.map(redactRefusalCredentials);
	const obj = record(value);
	if (!obj) return value;
	const out: Record<string, unknown> = {};
	for (const [key, nested] of Object.entries(obj)) {
		if (key === "token" || key === "connection_capability" || key === "connectionCapability" || key === "_meta") continue;
		out[key] = redactRefusalCredentials(nested);
	}
	return out;
}

/** Format a structured `post_session_message` refusal for runtime surfacing without subsetting fields or slicing values (requirement 4e32d1a5). */
export function formatPostSessionRefusal(
	refusal: PostSessionRefusal,
	label: "trail" | "answer" | "local prompt" | "local pickup" | "error" | "message" | "keepalive" = "trail",
	status: "skipped" | "rejected" | "malformed" | "refused" = "refused",
): string {
	return `DevSpec remote: ${label} delivery ${status} — ${JSON.stringify(redactRefusalCredentials(refusal))}`;
}

/**
 * How often a running segment checks whether an Activity update is due. One
 * second is DevSpec's own pace for phase trail ("send it at most about once a
 * second").
 */
export const TRAIL_TICK_MS = 1_000;

/**
 * The longest gap between ordinary Activity updates, and the ceiling the gap
 * doubles up to from TRAIL_TICK_MS (`nextTrailDelayMs`). Learned the hard way:
 * a flat 1-second cadence blew the 60 requests-per-minute token budget on a
 * multi-minute turn, and every later update then retried into the limiter. The
 * first update lands fast and the gap doubles to 10 s: about 20 updates for a
 * 3-minute turn instead of about 180. It is also the longest wait between
 * resends of a failed update (`trailRetryDelayMs`), so a Pi whose updates are
 * failing never writes to DevSpec more often than a healthy one does (no retry
 * storm while DevSpec is down or redeploying) and catches up within one
 * ordinary gap once DevSpec answers again.
 */
export const TRAIL_MAX_GAP_MS = 10_000;

/** 1 s, 2 s, 4 s, 8 s, then 10 s between ordinary updates. */
export function nextTrailDelayMs(postsSoFar: number): number {
	const posts = Number.isFinite(postsSoFar) ? Math.max(0, Math.floor(postsSoFar)) : 0;
	return Math.min(TRAIL_MAX_GAP_MS, TRAIL_TICK_MS * 2 ** posts);
}

/**
 * First wait before an Activity update that failed in transit (a timeout, a
 * dropped connection, a lost response) is sent again: the next-but-one update
 * tick. A single blip is retried almost at once, and a person watching the room
 * sees the step within a few seconds. There is no cap on the number of resends
 * while the work runs: its steps are still owed, and a resend can never
 * duplicate one, because DevSpec replaces a step that arrives again under the
 * same number.
 */
export const TRAIL_RETRY_FIRST_MS = 2 * TRAIL_TICK_MS;

/** 2 s, 4 s, 8 s, then TRAIL_MAX_GAP_MS for as long as the failures continue. */
export function trailRetryDelayMs(consecutiveFailures: number): number {
	const failures = Number.isFinite(consecutiveFailures) ? Math.max(1, Math.floor(consecutiveFailures)) : 1;
	return Math.min(TRAIL_MAX_GAP_MS, TRAIL_RETRY_FIRST_MS * 2 ** (failures - 1));
}

/**
 * Sends Activity gets before the post that closes its piece of work (the answer,
 * the error, or the completion report), which would otherwise close the work
 * ahead of its own steps: the first send and two resends, after 2 s and 4 s
 * (`trailRetryDelayMs`). Enough to ride out a dropped connection or a short
 * redeploy, while the answer, which waits on this, is held back by at most
 * about 6 s of waiting plus the requests themselves (each bounded by
 * TURN_LIFECYCLE_REQUEST_TIMEOUT_MS). Steps still undelivered after that are
 * reported in the terminal with their count, never dropped silently.
 */
export const TRAIL_CLOSING_ATTEMPTS = 3;

export type TrailStopStatus = "skipped" | "rejected" | "malformed";

/** Why a segment's steps can no longer go, when it was not DevSpec refusing them. */
export type TrailLocalStop =
	/** The connection or room the segment belonged to changed. */
	| "room_changed"
	/** Newer source-less work opened, and DevSpec would file these steps under it. */
	| "superseded";

/**
 * The delivery state of one segment's Activity updates (DevSpec item 249a7090).
 * Which steps are owed lives in the TrailBuilder; this decides when the next
 * update may go:
 * - one update in flight at a time;
 * - a failure in transit (a timeout, a connection error, a lost response) is
 *   retried after `trailRetryDelayMs`, with the same steps and any new ones;
 * - only DevSpec refusing an update stops Activity for this piece of work, and
 *   its structured refusal is kept whole (requirement 4e32d1a5);
 * - steps a stored update did not store (`step_conflicts`) are kept, with what
 *   DevSpec said about them, every time it happens.
 */
export class TrailDeliveryState {
	private inFlight = false;
	private failures = 0;
	private retryAt = 0;
	private stop: { status: TrailStopStatus; refusal?: PostSessionRefusal } | { local: TrailLocalStop } | null = null;
	private readonly conflicts: TrailStepConflicts[] = [];

	static formatRefusal(
		refusal: PostSessionRefusal,
		label: "trail" | "answer" | "local prompt" | "local pickup" | "error" | "message" | "keepalive" = "trail",
		status: "skipped" | "rejected" | "malformed" | "refused" = "refused",
	): string {
		return formatPostSessionRefusal(refusal, label, status);
	}

	/** An update is in flight, or Activity for this work has stopped. */
	get blocked(): boolean { return this.inFlight || this.stop !== null; }
	/** Activity for this work has stopped, for any reason. */
	get stopped(): boolean { return this.stop !== null; }
	/** DevSpec itself refused an update (not a local stop). */
	get refusedByDevspec(): boolean { return this.stop !== null && "status" in this.stop; }
	/** Why Pi itself stopped sending, if it did. */
	get localStop(): TrailLocalStop | undefined { return this.stop && "local" in this.stop ? this.stop.local : undefined; }
	get refusal(): PostSessionRefusal | undefined { return this.stop && "status" in this.stop ? this.stop.refusal : undefined; }
	get consecutiveFailures(): number { return this.failures; }
	/** Every set of step numbers DevSpec refused on a stored update, in the order they came. */
	get stepConflicts(): readonly TrailStepConflicts[] { return this.conflicts; }

	/** Whether an update may start now: none in flight, not stopped, and any resend due. */
	canSend(now: number): boolean {
		return !this.inFlight && this.stop === null && now >= this.retryAt;
	}

	/** Milliseconds until a resend is due (0 when one may go now). */
	waitMs(now: number): number {
		return Math.max(0, this.retryAt - now);
	}

	begin(now: number): boolean {
		if (!this.canSend(now)) return false;
		this.inFlight = true;
		return true;
	}

	/** DevSpec stored the update; `conflicts` are steps in it that it refused to store. */
	stored(conflicts?: TrailStepConflicts): void {
		this.inFlight = false;
		this.failures = 0;
		this.retryAt = 0;
		if (conflicts) this.conflicts.push(conflicts);
	}

	/** The update failed in transit: resend after the next backoff step. Returns the wait. */
	failedInTransit(now: number): number {
		this.inFlight = false;
		this.failures += 1;
		const wait = trailRetryDelayMs(this.failures);
		this.retryAt = now + wait;
		return wait;
	}

	/** The closing sends start their own backoff count (TRAIL_CLOSING_ATTEMPTS). */
	restartBackoff(): void {
		this.failures = 0;
		this.retryAt = 0;
	}

	/**
	 * The caller has waited out the backoff itself: the resend is due now. A
	 * timer can fire a millisecond before the wall clock reaches the due time,
	 * and that must not turn the resend into a skipped one.
	 */
	resendNow(): void {
		this.retryAt = 0;
	}

	/** DevSpec answered and did not store the update: Activity for this work stops. */
	refused(status: TrailStopStatus, refusal?: PostSessionRefusal): void {
		this.inFlight = false;
		this.stop = { status, ...(refusal ? { refusal } : {}) };
	}

	/** Pi stops sending this segment's steps itself (see TrailLocalStop). */
	abandon(reason: TrailLocalStop): void {
		this.inFlight = false;
		this.stop ??= { local: reason };
	}

	/** The terminal notice for a refusal, in plain words; DevSpec's reply itself stays in `refusal`. */
	refusalNotice(): string | null {
		if (!this.stop || !("status" in this.stop)) return null;
		return trailRefusalNotice(this.stop.refusal);
	}
}

/**
 * What a refused Activity update means for the person, read from DevSpec's
 * structured reply (its reason, delivery reason or outcome code, or the text of
 * a refusal that carries only text). The reply itself is kept whole on
 * TrailDeliveryState.refusal (requirement 4e32d1a5); the terminal says what it
 * means, never its ids or codes (requirement 84dae49d).
 */
export type TrailRefusalCause =
	/** Pi found DevSpec had filed the update under other work. */
	| "filed_elsewhere"
	/** DevSpec had already closed the work the update was for. */
	| "work_closed"
	/** DevSpec holds no open record of the work. */
	| "no_open_work"
	/** This Pi's connection is no longer attached to the room. */
	| "not_connected"
	/** The room moved on to newer work. */
	| "room_moved_on"
	/** DevSpec accepted the update but could not save it. */
	| "not_saved"
	/** The work named continues an answered or dismissed question, which Pi did not name it as. */
	| "needs_continuation"
	/** DevSpec answered, but not with anything Pi can read as a confirmation. */
	| "unreadable"
	/** Any other refusal. */
	| "refused";

const TRAIL_REFUSAL_CODES: Record<string, TrailRefusalCause> = {
	activity_attempt_closed: "work_closed",
	attempt_finalized: "work_closed",
	already_finalized: "work_closed",
	finalized: "work_closed",
	activity_attempt_missing: "no_open_work",
	no_open_attempt: "no_open_work",
	stale_attempt: "no_open_work",
	connection_missing: "not_connected",
	connection_ended: "not_connected",
	connection_identity_mismatch: "not_connected",
	not_attached: "not_connected",
	stale_generation: "room_moved_on",
	stale_pointer: "room_moved_on",
	no_unanswered_dispatch: "room_moved_on",
	conflict: "room_moved_on",
	// Refusals of an update that named its work by attempt_id (DevSpec a79d06ab,
	// item 76d0b6cf): the reason is in the nested `refusal`.
	work_closed: "work_closed",
	work_not_found: "no_open_work",
	work_needs_continuation_identity: "needs_continuation",
};

/** Text-only refusals DevSpec sends for a trail update, by what they mean. */
const TRAIL_REFUSAL_TEXTS: Array<[RegExp, TrailRefusalCause]> = [
	[/requires an exact open activity attempt/i, "no_open_work"],
	[/Missing required parameter: connection_id or session_id|not attached/i, "not_connected"],
	[/Failed to (?:write work trail|store activity steps)/i, "not_saved"],
	[/NOT stored \((\w+)\)/, "refused"],
];

export function trailRefusalCause(refusal: PostSessionRefusal | undefined): TrailRefusalCause {
	if (!refusal) return "unreadable";
	if (refusal.reason === TRAIL_ATTEMPT_MISMATCH) return "filed_elsewhere";
	const delivery = record(refusal.delivery);
	const named = record(refusal.refusal);
	for (const code of [refusal.reason, named?.reason, delivery?.reason, refusal.outcome, delivery?.outcome]) {
		if (typeof code === "string" && Object.hasOwn(TRAIL_REFUSAL_CODES, code)) return TRAIL_REFUSAL_CODES[code]!;
	}
	const text = typeof refusal.error === "string" ? refusal.error : "";
	for (const [pattern, cause] of TRAIL_REFUSAL_TEXTS) {
		const match = pattern.exec(text);
		if (!match) continue;
		const code = match[1];
		return code && Object.hasOwn(TRAIL_REFUSAL_CODES, code) ? TRAIL_REFUSAL_CODES[code]! : cause;
	}
	return "refused";
}

const TRAIL_REFUSAL_WORDS: Record<TrailRefusalCause, string> = {
	filed_elsewhere: "DevSpec filed its latest update under different work, and Pi will not mix this work's steps into that work's Activity",
	work_closed: "DevSpec had already closed this work, so its later steps have nowhere to go",
	no_open_work: "DevSpec has no open record of this work to add steps to",
	not_connected: "this Pi is no longer connected to the room. Run /devspec.remote reconnect if it should be",
	room_moved_on: "the room has moved on to newer work",
	not_saved: "DevSpec could not save its latest update. The next piece of work starts sending again",
	needs_continuation: "DevSpec says this work continues an answered question, and Pi did not send it as that question's work",
	unreadable: "DevSpec's reply did not confirm its latest update was saved",
	refused: "DevSpec did not accept its latest update",
};

/**
 * What the person reads in the terminal when Activity for a piece of work stops
 * on a refusal: what happened and, where there is one, what they can do, in
 * plain words. DevSpec's reply stays whole in the kept refusal, and the debug
 * log records which kind of refusal it was.
 */
export function trailRefusalNotice(refusal: PostSessionRefusal | undefined): string {
	return `DevSpec remote: Pi has stopped sending this work's Activity steps: ${TRAIL_REFUSAL_WORDS[trailRefusalCause(refusal)]}.`;
}

/**
 * The terminal notice when a stored update left some steps unstored because
 * their numbers were taken. The numbers and DevSpec's reply stay in
 * TrailDeliveryState.stepConflicts.
 */
export function trailStepConflictNotice(conflicts: TrailStepConflicts): string {
	const count = conflicts.seqs.length;
	const what = count === 1
		? "a different step under one of this work's step numbers, so Pi gave that step a new number and is sending it again"
		: `different steps under ${count} of this work's step numbers, so Pi gave those steps new numbers and is sending them again`;
	return `DevSpec remote: DevSpec already holds ${what}.`;
}
