/**
 * Pi's terminal status line names the DevSpec work under way (item bb9df7f3).
 * Run: node --test tests/activity-label.test.ts
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { automationActivity, checkJobActivity, genericActivity, noticeActivity } from "../extensions/core/activity-label.ts";
import {
	clearWork,
	formatStatusLine,
	getStatusSnapshot,
	noteAutomation,
	noteWork,
	rememberActivity,
	resetStatus,
	syncActivity,
	syncBondIntoStatus,
} from "../extensions/core/status-line.ts";

const CHECK = { kind: "check_job", id: "0a5b4c3d-1111-4222-8333-444455556666" };
const NOTICE = { kind: "system_notice", id: "0a5b4c3d-1111-4222-8333-777788889999" };
const RUN = { kind: "automation_run", id: "0a5b4c3d-1111-4222-8333-aaaabbbbcccc" };
const COMMAND = { kind: "command", id: "0a5b4c3d-1111-4222-8333-ddddeeeeffff" };
const TERMINAL = { kind: "terminal" };

const checkJob = (check_kind: string, type: string) => ({ kind: "check_job", id: CHECK.id, check_job_id: CHECK.id, check_kind, record: { type, id: "r1", title: "A record" } });

beforeEach(() => {
	resetStatus();
	syncBondIntoStatus({ codename: "Quick Otter", sessionId: "s1", sessionTitle: "Lane 2" });
});

test("a check says what it checks and on what, never its id", () => {
	assert.equal(checkJobActivity(checkJob("conflict", "task")), "Checking a task for conflicts");
	assert.equal(checkJobActivity(checkJob("conflict_decisions", "memory")), "Checking a memory against decisions");
	assert.equal(checkJobActivity(checkJob("duplicate", "task")), "Checking a task for duplicates");
	assert.equal(checkJobActivity(checkJob("staleness", "backlog_scan")), "Checking for stale tasks");
	assert.equal(checkJobActivity(checkJob("staleness", "artifact")), "Checking whether a document is out of date");
	assert.equal(checkJobActivity(checkJob("staleness", "goal")), "Checking whether a Goal is out of date");
	// Too little to go on: what kind of work it is, not an invented detail.
	assert.equal(checkJobActivity({ check_kind: "conflict" }), "Checking for conflicts");
	assert.equal(checkJobActivity(null), "Running a DevSpec check");
	for (const label of [checkJobActivity(checkJob("conflict", "task")), checkJobActivity(null)]) assert.doesNotMatch(label, /[0-9a-f]{8}-/);
});

test("fixing a pull request, a finding on it, and other notices read differently", () => {
	const pr = { record_type: "pull_request", label: "Pull request", record_id: "x", title: "PR #74", url: "https://github.com/o/r/pull/74" };
	assert.equal(noticeActivity({ topic: "pr_check_failed", notice_type: "in_flight_pr_check_failed", records: [pr] }), "Fixing broken PR #74");
	assert.equal(noticeActivity({ topic: "coherence_finding", notice_type: "requirement_break", records: [pr] }), "Fixing a broken requirement on PR #74");
	assert.equal(noticeActivity({ topic: "coherence_finding", notice_type: "requirement_break", records: [] }), "Fixing a broken requirement");
	assert.equal(noticeActivity({ topic: "coherence_finding", notice_type: "reversal", records: [] }), "Handling a clash with a decision");
	assert.equal(noticeActivity({ topic: "coherence_finding", notice_type: "descriptive_staleness", records: [] }), "Updating an out-of-date record");
	assert.equal(noticeActivity({ topic: "pr_merge_when_cleared", notice_type: "x", records: [{ ...pr, title: "Pull request", url: "https://github.com/o/r/pull/9" }] }), "Merging cleared PR #9");
	assert.equal(noticeActivity({ topic: "deploy_failed", notice_type: "in_flight_deploy_failed", records: [] }), "Fixing failed deployment");
	assert.equal(noticeActivity({ topic: "something_new", notice_type: "unknown", records: [] }), "Handling a DevSpec notice");
});

test("automations, room messages and terminal prompts each have their own words", () => {
	assert.equal(automationActivity("Nightly dependency sweep"), "Running “Nightly dependency sweep”");
	assert.equal(automationActivity(""), "Running an automation");
	assert.equal(genericActivity("command"), "Answering a room message");
	assert.equal(genericActivity("terminal"), "Answering a terminal prompt");
	assert.equal(genericActivity("command", { claimedTask: true }), "Implementing");
});

test("a check during task work shows throughout, then the task comes back", () => {
	noteWork({ id: "t1", title: "Fix the hook limits" });
	syncActivity(TERMINAL, true);
	assert.equal(getStatusSnapshot().activity, "Implementing");
	assert.match(formatStatusLine(getStatusSnapshot()) ?? "", /Implementing · “Fix the hook limits”/);

	// The check arrives with its details, then becomes the current work.
	rememberActivity(CHECK, checkJobActivity(checkJob("conflict", "task")));
	syncActivity(CHECK, true);
	const during = formatStatusLine(getStatusSnapshot()) ?? "";
	assert.match(during, /Checking a task for conflicts/);
	assert.match(during, /“Fix the hook limits”/, "the task stays on the line as context");
	// Between tool calls nothing else changes the label.
	syncActivity(CHECK, true);
	assert.equal(getStatusSnapshot().activity, "Checking a task for conflicts");

	// The check ends and the turn is back on its task.
	syncActivity(TERMINAL, true);
	assert.equal(getStatusSnapshot().activity, "Implementing");
	// A late repeat of the check's details does not bring it back.
	syncActivity(TERMINAL, true);
	assert.equal(getStatusSnapshot().activity, "Implementing");
});

test("a late end of older work never clears a newer label", () => {
	rememberActivity(NOTICE, noticeActivity({ topic: "deploy_failed", notice_type: "in_flight_deploy_failed", records: [] }));
	syncActivity(NOTICE, true);
	rememberActivity(CHECK, checkJobActivity(checkJob("duplicate", "task")));
	syncActivity(CHECK, true);
	// The label is worked out from the work current now, so nothing an older piece
	// of work does afterwards can name it.
	assert.equal(getStatusSnapshot().activity, "Checking a task for duplicates");
	syncActivity(CHECK, true);
	assert.equal(getStatusSnapshot().activity, "Checking a task for duplicates");
});

test("with no current work no label is left, and the room and task stay", () => {
	noteWork({ id: "t1", title: "Fix the hook limits" });
	syncActivity(COMMAND, true);
	syncActivity(null, false);
	const snap = getStatusSnapshot();
	assert.equal(snap.activity, undefined);
	const line = formatStatusLine(snap) ?? "";
	assert.match(line, /“Lane 2”/);
	assert.match(line, /“Fix the hook limits”/);
	assert.doesNotMatch(line, /Implementing|Answering/);
	clearWork("t1");
	assert.doesNotMatch(formatStatusLine(getStatusSnapshot()) ?? "", /Fix the hook limits/);
});

test("work Pi has no details for is named by its kind, and a claim re-words it", () => {
	syncActivity(CHECK, true);
	assert.equal(getStatusSnapshot().activity, "Running a DevSpec check");
	syncActivity(COMMAND, true);
	assert.equal(getStatusSnapshot().activity, "Answering a room message");
	noteWork({ id: "t2", title: "Status line" });
	assert.equal(getStatusSnapshot().activity, "Implementing");
});

test("a running automation is named once, by its label", () => {
	noteAutomation({ id: "a1", runId: RUN.id, name: "Nightly sweep" });
	rememberActivity(RUN, automationActivity("Nightly sweep"));
	syncActivity(RUN, true);
	const line = formatStatusLine(getStatusSnapshot()) ?? "";
	assert.match(line, /Running “Nightly sweep”/);
	assert.doesNotMatch(line, /automation “Nightly sweep”/);
	syncActivity(null, false);
	assert.match(formatStatusLine(getStatusSnapshot()) ?? "", /automation “Nightly sweep”/, "the claimed automation stays as context");
});
