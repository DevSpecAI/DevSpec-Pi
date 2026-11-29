/**
 * What DevSpec work Pi is doing right now, in words, for the terminal status line
 * (item bb9df7f3).
 *
 * The footer already names the room, a claimed task and a claimed automation, and
 * the DevSpec tool running at this instant. None of that says whether Pi is checking
 * a task for conflicts, checking for stale tasks, fixing a broken pull request or
 * answering a room message. These labels do, built only from what Pi already has:
 * the work it reports to DevSpec as current (its work subject) and the details each
 * wake carried when it arrived (a check job's kind and the kind of record it is on,
 * a notice's topic and type and the pull request it names, an automation's name).
 * Never model-written text, never a new request, and never an id in place of words:
 * when a wake said too little, the label says what kind of work it is.
 *
 * The words for notices follow DevSpec's own interface (now-line.ts on the server),
 * so the terminal and the room describe the same work the same way.
 *
 * Pure: no Node built-ins and no Pi imports.
 */

type Row = Record<string, unknown>;

function asRecord(value: unknown): Row | null {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Row) : null;
}

function lower(value: unknown): string {
	return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/** What a check job may be on, as the reader would say it. */
const CHECK_RECORD_NOUNS: Record<string, string> = {
	task: "a task",
	memory: "a memory",
	artifact: "a document",
	proposal: "a proposed edit",
	discussion_point: "a settled discussion point",
	goal: "a Goal",
};

/** A check job's work, from its envelope (dispatch.ts isCheckJobEnvelope). */
export function checkJobActivity(envelope: unknown): string {
	const root = asRecord(envelope);
	const kind = lower(root?.check_kind);
	const recordType = lower(asRecord(root?.record)?.type);
	const noun = CHECK_RECORD_NOUNS[recordType];
	if (kind === "staleness") {
		// The whole-backlog scan looks at every task for ones that no longer hold.
		if (recordType === "backlog_scan") return "Checking for stale tasks";
		return noun ? `Checking whether ${noun} is out of date` : "Checking for out-of-date records";
	}
	if (kind === "conflict") return noun ? `Checking ${noun} for conflicts` : "Checking for conflicts";
	if (kind === "conflict_decisions") return noun ? `Checking ${noun} against decisions` : "Checking against decisions";
	if (kind === "duplicate") return noun ? `Checking ${noun} for duplicates` : "Checking for duplicates";
	return "Running a DevSpec check";
}

/** The pull request a notice names, from its records (a `pull_request` record's title or link). */
function noticePrNumber(notice: Row): number | null {
	const records = Array.isArray(notice.records) ? notice.records : [];
	for (const raw of records) {
		const record = asRecord(raw);
		if (!record || lower(record.record_type) !== "pull_request") continue;
		const fromTitle = typeof record.title === "string" ? record.title.match(/#(\d+)\b/) : null;
		const fromUrl = typeof record.url === "string" ? record.url.match(/\/pull\/(\d+)\b/) : null;
		const n = Number.parseInt(fromTitle?.[1] ?? fromUrl?.[1] ?? "", 10);
		if (Number.isInteger(n) && n > 0) return n;
	}
	return null;
}

/** A notice's work, from the notice as DevSpec delivered it (topic, notice_type, records). */
export function noticeActivity(raw: unknown): string {
	const notice = asRecord(raw);
	if (!notice) return "Handling a DevSpec notice";
	const topic = lower(notice.topic);
	const type = lower(notice.notice_type);
	const pr = noticePrNumber(notice);
	const onPr = (text: string) => (pr ? `${text} on PR #${pr}` : text);
	if (type === "tracking_branch_check_failed") return "Fixing broken tracking branch";
	if (
		topic === "pr_check_failed" || topic === "github_pr_check_failure" ||
		type === "in_flight_pr_check_failed" || type === "pr_check_failure" || type === "ci_check_failed" ||
		type === "merge_queue_removed" || type === "merge_queue_ejected"
	) {
		return pr ? `Fixing broken PR #${pr}` : "Fixing broken PR";
	}
	if (type === "merge_conflict_blocked") return onPr("Fixing a merge conflict");
	if (topic === "pr_merge_when_cleared" || type === "merge_when_cleared_fallback") {
		return pr ? `Merging cleared PR #${pr}` : "Merging cleared PR";
	}
	if (topic === "deploy_failed" || type === "in_flight_deploy_failed") return "Fixing failed deployment";
	if (topic === "unlinked_commit_review" || topic === "unlinked_work" || type === "unlinked_commit_item_review") {
		return "Reviewing untagged commit";
	}
	if (topic === "write_quality" || type === "write_quality_finding") return "Fixing record formatting";
	if (topic === "task_reconciliation" || type === "reconciliation_chore") return "Reconciling duplicate task";
	if (topic === "coherence_finding") {
		// A finding on finished work: what it found decides what Pi is doing about it.
		if (type === "requirement_break") return onPr("Fixing a broken requirement");
		if (type === "reversal") return onPr("Handling a clash with a decision");
		if (type === "descriptive_staleness") return "Updating an out-of-date record";
		if (type === "duplicate") return "Resolving a duplicate";
		return "Handling check finding";
	}
	if (
		topic === "intent_ruling_outcome" || topic === "pending_edit_outcome" ||
		topic === "requirement_outcome" || topic === "confirmation_outcome"
	) {
		return "Handling check finding";
	}
	return "Handling a DevSpec notice";
}

/** An automation run's work, from its name when the run carried one. */
export function automationActivity(name: unknown): string {
	const clean = typeof name === "string" ? name.replace(/\s+/g, " ").trim() : "";
	return clean ? `Running “${clean}”` : "Running an automation";
}

/** The label for work Pi has no wake details for: what kind of work it is, never an id. */
export function genericActivity(kind: string, { claimedTask = false }: { claimedTask?: boolean } = {}): string {
	switch (kind) {
		case "check_job":
			return "Running a DevSpec check";
		case "server_notice":
		case "system_notice":
			return "Handling a DevSpec notice";
		case "automation_run":
			return "Running an automation";
		// A room message or a terminal prompt while a task is claimed is task work;
		// the claimed task's title is already on the line beside it.
		case "command":
			return claimedTask ? "Implementing" : "Answering a room message";
		case "terminal":
			return claimedTask ? "Implementing" : "Answering a terminal prompt";
		default:
			return claimedTask ? "Implementing" : "Working";
	}
}
