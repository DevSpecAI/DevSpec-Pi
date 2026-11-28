/** Exact local admission uses existing attempt IDs, never speech or latest-at-completion. */
export interface LocalActivityScope {
	connection_id: string;
	expected_session_id: string;
	expected_attachment_id: string;
	expected_attached_at: string;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isPlainObject(value: unknown): value is Record<string, unknown> {
	return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
export async function startLocalActivity(input: {
	scope: LocalActivityScope;
	attemptId: string;
	previousAttemptId: string | null;
	current: () => boolean;
	request: (args: Record<string, unknown>) => Promise<unknown>;
	/** Receives the complete unmodified last refusal receipt whenever admission does not succeed (requirement 4e32d1a5). */
	onRefusal?: (refusal: Record<string, unknown>) => void;
}): Promise<string | null> {
	const { scope, attemptId, current, request, onRefusal } = input;
	let previous = input.previousAttemptId;
	let lastRefusal: Record<string, unknown> | null = null;
	const emitRefusal = (refusal: Record<string, unknown> | null) => {
		if (refusal && current() && typeof onRefusal === "function") {
			try { onRefusal(refusal); } catch { /* refusal reporting never throws out of admission */ }
		}
	};
	try {
		for (let retry = 0; retry < 2; retry++) {
			if (!current()) return null;
			const raw = await request({ ...scope, local_activity_version: 1, local_turn: true,
				attempt_id: attemptId, previous_attempt_id: previous });
			if (!current()) return null;
			if (!isPlainObject(raw)) {
				emitRefusal(lastRefusal);
				return null;
			}
			const result = raw;
			const identityMatches =
				result.connection_id === scope.connection_id &&
				result.attempt_id === attemptId &&
				result.expected_session_id === scope.expected_session_id &&
				result.expected_attachment_id === scope.expected_attachment_id &&
				typeof result.expected_attached_at === "string" &&
				Date.parse(result.expected_attached_at) === Date.parse(scope.expected_attached_at);
			if (identityMatches && result.status === "working" && typeof result.already_started === "boolean") {
				return attemptId;
			}
			lastRefusal = result;
			if (
				!identityMatches ||
				result.status !== "predecessor_changed" ||
				typeof result.previous_attempt_id !== "string" ||
				!uuid.test(result.previous_attempt_id)
			) {
				emitRefusal(lastRefusal);
				return null;
			}
			previous = result.previous_attempt_id;
		}
		emitRefusal(lastRefusal);
	} catch (error) {
		/* Unknown admission never becomes a completion identity, but preserve any structured refusal payload. */
		const errObj = isPlainObject(error) ? error : null;
		const structured =
			(errObj && isPlainObject(errObj.refusal) ? errObj.refusal : null) ??
			(errObj && isPlainObject(errObj.raw) ? errObj.raw : null);
		emitRefusal(structured ?? lastRefusal);
	}
	return null;
}
