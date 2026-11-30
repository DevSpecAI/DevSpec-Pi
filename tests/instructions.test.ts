import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildDevspecInstructions, INSTRUCTIONS_VERSION } from "../extensions/core/instructions.ts";
import { HOT_SET, TOOL_LOADER_NAME, rareModelVerbs } from "../extensions/core/model-surface.ts";
import { modelFacingCatalog } from "../extensions/devspec-tools.ts";
import { PUMP_VERBS } from "../extensions/generated/mcp-catalog.ts";

test("instructions reference only tools this package registers", () => {
	const text = buildDevspecInstructions();
	const registered = new Set(modelFacingCatalog().map((e) => e.name));
	registered.add(TOOL_LOADER_NAME);
	const mentioned = text.match(/\b[a-z]+_[a-z_]+\b/g) ?? [];
	for (const word of new Set(mentioned)) {
		if (word === TOOL_LOADER_NAME) continue;
		if (!HOT_SET.has(word) && !rareModelVerbs().includes(word)) continue;
		assert.ok(
			registered.has(word),
			`instructions mention a rare/unregistered tool as if it were always-on: ${word}`,
		);
	}
});

test("instructions carry the load-bearing rules", () => {
	const text = buildDevspecInstructions();
	assert.match(text, /\[devspec:<id>\]/);
	assert.match(text, /record_implementation/);
	// The commit id is mechanical: DevSpec takes the commit Pi observed, and the model
	// names one only when the response says none was found, copied from git (df71ab6c).
	assert.doesNotMatch(text, /final commit SHA/i);
	assert.match(text, /record_implementation with affected_files, testing_notes, and completion_summary and no commit id/);
	assert.match(text, /Name a commit only when the response says none was found, and then copy its full id from git \(git rev-parse HEAD\), never from memory/);
	assert.match(text, /never mark items done/i);
	// It must NOT restate who may verify. "a human verifies" was true until
	// evidence promotion shipped, and then quietly became a lie in six of seven
	// hosts for months (48d53ea3, memory d4e62185). The boundary belongs to the
	// served contract; this block points at it.
	assert.doesNotMatch(text, /a human verifies/i);
	// The acquisition shape every host now teaches: reserve what you were asked
	// to work, claim in order. Nothing arrives by assignment (item 3b601ffa).
	assert.match(text, /reserve_work_items/);
	assert.doesNotMatch(text, /arrives by assignment/i);
	assert.match(text, /claim_work_item/);
	// No claim waits on a pairwise conflict check any more (DevSpec item df1e2277).
	assert.doesNotMatch(text, /possible_conflict/);
	assert.match(text, /missing claim never blocks edits, execution, tests, worktrees, delegation, or follow-through/i);
	assert.match(text, /commit_provenance_contract/);
	// Who may commit, and what a queued write means, is the served authority section — pointed at, never restated (item 06936ee9).
	// The pointer is a full sentence plus the operational relay of a queued write (item 45588384); it does not name who may commit.
	assert.match(text, /authority_contract/);
	assert.match(text, /Who may commit a memory, artifact, rule, flag ruling or supersession/);
	assert.match(text, /queued_for_review carries a proposal_id, a reason and who it waits on/);
	// Who a queued change waits on is DevSpec's to say: not always a Maintainer (contract 4.31.0).
	assert.doesNotMatch(text, /a maintainer has to accept/i);
	// Waiting work stays on its own branch; who gives the OK is pointed at, never restated.
	assert.match(text, /waiting_for_ok/);
	// "until" is the rule, not a softening: dropping it once a task's done waited on a
	// merge would strand approved work on its branch (5a9eaa57).
	assert.match(text, /never merge it into the tracking branch until the hold clears/);
	assert.match(text, /reversal_rule/);
	// Which holds clear on a fix and which wait for an OK, and how reversing work is kept,
	// are the served contract's authority rules: Pi points at them and at the result's own
	// instruction, and never restates them, because a restatement goes stale silently the
	// next time the server changes (04a1fe8f; the 20 Nov staleness finding on Pi as the
	// control that proves pointing works).
	assert.match(text, /the result's instruction says which applies: when it says fixing the work clears the hold within the five-finding-round budget, fix it on its branch, push, and call record_implementation again/);
	assert.match(text, /escalate early with concrete evidence \(manage_protected_intent action:"escalate_hold"\)/);
	assert.match(text, /once a hold is paused \(at the five-round limit or after early escalation\), stop pushing fix commits/);
	assert.match(text, /How work that reverses a decision, convention or requirement may be kept — and how paused final-check holds are settled — is the served contract's reversal_rule and core\.waiting-work-stays-on-its-branch/);
	assert.doesNotMatch(text, /needs no OK|bare go-ahead on it is refused/);
	// Pending its checks (a67dfd95) is not a wait for an OK: the result's own instruction and the served rule are pointed at, never restated.
	assert.match(text, /checks_pending \("Waiting for its checks"\) needs nobody's OK: follow its instruction \(the served contract's core\.pending-checks-hold-the-merge rule\)/);
	assert.match(text, /core\.push-safely/);
	// Merge when cleared is switched on where the server accepts it, never on
	// get_pull_request, which only reads (04a1fe8f).
	assert.match(text, /merge_when_cleared:true on record_implementation \(or on record_dependency_review for a dependency update\)/);
	assert.doesNotMatch(text, /get_pull_request/);
	// The one clear-to-merge wake: run the command its prompt gives, pinned to its commit.
	assert.match(text, /clear-to-merge notice: run the command its prompt gives/);
	assert.doesNotMatch(text, /pr_ready_to_merge/);
	// The capture bar (ADR "Protecting intent" §11): only the person's answer makes a decision.
	assert.match(text, /only their answer makes it their decision/);
	assert.match(text, /never report the change as done/i);
	assert.match(text, /not a rule to remember here/);
	// Knowledge writes no longer stop on a close match, and confirm_new is gone (df1e2277).
	assert.doesNotMatch(text, /close match|confirm_new/);
	assert.match(text, /create_resource/);
	assert.match(text, /Search is optional/);
	assert.match(text, /include_implementation_contract:true/);
	assert.doesNotMatch(text, /interactive authority|maintainer-only|always queues/i);
	// Pi tags commits itself (df71ab6c): the model writes a tag only when Pi says it
	// did not, and is not offered reconciliation as a safety net (5f9fd5dc).
	assert.match(text, /When exactly one task is claimed, Pi adds its full \[devspec:<id>\] tag to your commit messages itself/);
	assert.match(text, /Write the tag yourself only when Pi says it did not add it/);
	assert.doesNotMatch(text, /server reconciliation/);
	// Without a working git stand-in (native Windows, no bonded connection) the model
	// is told to write the tag itself, never that Pi adds it (c4b14794).
	const untagged = buildDevspecInstructions({ commitTagging: false });
	assert.match(untagged, /Pi cannot add task tags to commits in this setup, so put the claimed task's full \[devspec:<id>\] reference in every implementing commit message yourself/);
	assert.doesNotMatch(untagged, /Pi adds its full/);
	assert.match(untagged, /commit_provenance_contract/);
	assert.doesNotMatch(text, /trusted subprocess|trusted child/i);
	assert.match(text, /record_memory/);
	assert.match(text, /git_remote/);
	assert.match(text, /extension already knows/i);
	assert.doesNotMatch(text, /or session id/i);
	assert.match(text, /search_devspec_tools/);
	assert.match(text, /concise user-facing sentence/);
	assert.match(text, /never narrate individual tools/);
	assert.match(text, /architectural or technical mechanism in natural English/);
	assert.match(text, /never ai_instructions/);
	assert.match(text, /keep each task atomic around one primary subject/i);
	assert.match(text, /link_tasks/);
	assert.match(text, /Keep each memory atomic around one primary decision, convention, insight, or risk/);
	assert.match(text, /companion_links/);
	assert.match(text, /substance and rationale/);
	assert.doesNotMatch(text, /rule and rationale/);
	assert.match(text, /create_task requires title, intent, and description/);
	// Intent is the person's own reason in their own words, never one the model made up
	// (contract 5.24.0 core.write-the-persons-intent; item cd12cbe2).
	assert.doesNotMatch(text, /synthesi[sz]ed rationale/i);
	assert.match(text, /the reason they actually gave, in their own everyday words/);
	assert.match(text, /never an invented reason or a conversational go-ahead quote \(the served contract's core\.write-the-persons-intent\)/);
	// Requirements bind and hold Done; risks are weighed, documents are reference (core.hold-work-to-claimed-context).
	assert.match(text, /Agreed decisions, conventions and requirements bind the work, and a confirmed break of a requirement holds Done/);
	assert.match(text, /a risk is a hazard to weigh in how you build, not a rule the work is held to/);
	assert.match(text, /core\.hold-work-to-claimed-context/);
	assert.doesNotMatch(text, /Agreed project conventions and decisions are binding/);
	assert.match(text, /core\.record-decisions-only-on-confirmation/);
	assert.match(text, /core\.raise-reversals-of-surfaced-intent/);
	// An overlap preview is answered, not treated as a failure (core.prefer-existing-records-on-overlap).
	assert.match(text, /preview_required: nothing was saved/);
	assert.match(text, /It is not an error/);
	assert.match(text, /preview_ack set to its receipt_id only when a separate record is genuinely intended \(the served contract's core\.prefer-existing-records-on-overlap\)/);
	// Requirements: ask first, record in one step, read linked documents, check delivered work, record met ones as evidence.
	assert.match(text, /Requirements are rare and ask-first \(the served contract's core\.ask-before-recording-requirements\)/);
	assert.match(text, /never create or propose one unasked in the store — instead, speak up and suggest one in conversation when you spot a candidate/);
	assert.match(text, /recurring mistake that keeps creeping back in across tasks/);
	assert.match(text, /checkable property of what future work actually delivers/);
	assert.match(text, /record it in one step with record_requirement/);
	assert.match(text, /read the document in full/);
	assert.match(text, /requirement_evidence on your criterion verdicts; never record a break there \(core\.check-deliverables-against-requirements\)/);
	// Retrieval-ready authoring (item 9436b548): summaries say when to reach for a record; search documents before a new runbook.
	assert.match(text, /Write a summary as when to reach for the record and what it covers, not how it came about/);
	assert.match(text, /look for an existing document on the same routine and update or supersede it/);
	assert.match(text, /link a runbook to the convention or decision it carries out \(the served contract's core\.prefer-existing-records-on-overlap\)/);
	assert.match(text, /rejected at write time/);
	assert.match(text, /semantics\.notice_audience/);
	assert.match(text, /semantics\.notice_reply/);
	assert.match(text, /unresolved choice, hold, rejection, or block/);
	assert.doesNotMatch(text, /tell the person in plain words what you did/i);
});

test("bonded remote prose distinguishes delegated scope and points to served policy", () => {
	const source = readFileSync(new URL("../extensions/devspec-context.ts", import.meta.url), "utf8");
	assert.match(source, /Owner authority and delegated project scope differ/);
	assert.match(source, /devspec:\/\/product\/remote-ingress-contract/);
	assert.doesNotMatch(source, /owner instructions delivered via the bond/);
	assert.doesNotMatch(source, /sandbox|mechanical(?:ly)? enforce/i);
});

test("instructions do not dump search-first or the 76-verb map", () => {
	const text = buildDevspecInstructions();
	assert.doesNotMatch(text, /Check DevSpec first/);
	assert.doesNotMatch(text, /When X, call Y/);
	assert.doesNotMatch(text, /never describe→call/);
	assert.doesNotMatch(text, /search_tasks/);
	assert.doesNotMatch(text, /search_resources/);
	assert.doesNotMatch(text, /get_tasks/);
	assert.doesNotMatch(text, /record_criterion_verdicts/);
	assert.doesNotMatch(text, /get_session_transcript/);
	for (const pump of PUMP_VERBS) {
		assert.ok(!text.includes(pump), `instructions leaked pump verb ${pump}`);
	}
	assert.ok(!text.includes("post_session_message"));
});

test("instructions carry a version for drift reports", () => {
	// No size budget is enforced here (convention 8faf5044): the bar is one style and
	// quality shared with the served contracts, and the block is as long as that takes.
	assert.ok(INSTRUCTIONS_VERSION >= 13);
});
