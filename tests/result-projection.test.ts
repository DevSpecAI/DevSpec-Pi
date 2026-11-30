import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { stream as streamAnthropic } from "@earendil-works/pi-ai/api/anthropic-messages";
import { convertMessages as convertGoogleMessages } from "@earendil-works/pi-ai/api/google-shared";
import { convertMessages as convertOpenAICompletionsMessages } from "@earendil-works/pi-ai/api/openai-completions";
import { convertResponsesMessages } from "@earendil-works/pi-ai/api/openai-responses-shared";
import { clearAllFlags, extractFlags, listFlags } from "../extensions/core/review-watch.ts";
import { projectModelText, projectionFamily } from "../extensions/core/result-projection.ts";
import { projectedToolResult, unwrapMcpResult } from "../extensions/core/result.ts";
import { extractItemRef, getStatusSnapshot, resetStatus } from "../extensions/core/status-line.ts";
import { resetWorkStateForTests } from "../extensions/core/work-state.ts";
import { consumeResultMechanics } from "../extensions/devspec-tools.ts";
import { MCP_CATALOG, MODEL_VERB_NAMES } from "../extensions/generated/mcp-catalog.ts";

const huge = (label: string, length = 12_000) => `${label}: ${"internal payload ".repeat(Math.ceil(length / 17))}`.slice(0, length);

function mcpJson(payload: unknown) {
	return { content: [{ type: "text", text: JSON.stringify(payload) }] };
}

function visible(result: ReturnType<typeof projectedToolResult>): string {
	return result.content[0].text;
}

function toolContext(secret: string) {
	return {
		systemPrompt: "system",
		messages: [
			{
				role: "assistant",
				content: [{ type: "toolCall", id: "call-1", name: "example_tool", arguments: {} }],
				api: "openai-completions",
				provider: "test",
				model: "test",
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: 1,
			},
			{
				role: "toolResult",
				toolCallId: "call-1",
				toolName: "example_tool",
				content: [{ type: "text", text: "compact visible content" }],
				details: { secret, payload: huge("hidden") },
				isError: false,
				timestamp: 2,
			},
		],
		tools: [],
	};
}

function model(api: string) {
	return {
		id: "test-model",
		name: "test-model",
		api,
		provider: "test",
		baseUrl: "http://localhost",
		input: ["text"],
		contextWindow: 100_000,
		maxTokens: 4_096,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
}

test("every generated model verb is intentionally assigned to a projection contract", () => {
	const fallback = MODEL_VERB_NAMES.filter((name) => projectionFamily(name) === "fallback");
	assert.deepEqual(fallback, ["generate_commit_message"], "new/changed verbs must choose a projection family explicitly");
});

test("model tool schemas and projection families require an explicit contract-baseline update", () => {
	const contract = MCP_CATALOG
		.filter((entry) => entry.kind === "model")
		.map(({ name, inputSchema }) => ({ name, inputSchema, family: projectionFamily(name) }));
	const fingerprint = createHash("sha256").update(JSON.stringify(contract)).digest("hex");
	// Reviewed against Still to Discuss agent verbs (item f2dbec96). search/get/manage
	// are deferred, not hot-set. search is collection cards; get is full body;
	// manage is ack and returns the row plus list. Do not maintain the board unasked.
	//
	// Rebaselined 2026-09-02 for DevSpec item ab4765f4, which removed the
	// `separate_work` follow-up-step kind. Two input schemas moved and nothing
	// else: the step `kind` enums dropped to required_step|note, and
	// create_task gained an optional follow_up_from_task_id so work
	// that belongs in its own item becomes one in the same call. No new verbs, and
	// every projection family is unchanged (create_task is still `ack`), so
	// budget/quality coverage is unaffected.
	//
	// Rebaselined 2026-09-04 for the Playbooks → Automations rename (DevSpec brief
	// 267da4fa). Eight verbs changed name only (claim_automation_run,
	// record_automation_run, get_automations, get_automation, get_automation_runs,
	// create_automation, update_automation, delete_automation) and their schemas
	// renamed the matching fields; no schema shape or projection family changed.
	//
	// Rebaselined 2026-09-04 for DevSpec items 8bebb66e and ff12609d, which made
	// the two task filters mean what they say. Three enums moved and
	// nothing else:
	//   - get_tasks.lifecycle and search_tasks.lifecycle now take the
	//     same nine values (they took seven and five). `implemented` became
	//     askable, `active` names the old catch-all `open` behaviour, and `open`
	//     stopped selecting in_progress+implemented+blocked as well.
	//   - signal_type gained `verification_failed`, the fourth reason the Action
	//     Items page has always shown under Needs attention and the signal axis
	//     never had a name for.
	// Both lifecycle enums and both signal enums are now generated from shared
	// constants in DevSpec core, so a future value arrives here by regeneration
	// rather than by anyone editing a list.
	//
	// No new verbs and no projection family changed, so budget coverage is
	// unaffected. One thing WORTH KNOWING rather than fixing here: the response
	// also gained `summary.attention` (an exact count per attention reason), and
	// collectionProjection reads only `summary.ui_buckets` / `lifecycle_breakdown`
	// for its Counts line, numeric values only — so Pi does not surface the new
	// landscape yet. That is a Pi projection decision, not a catalog one.
	// Rebaselined 2026-09-06 for DevSpec item 39519046, which made an automation
	// run's outcome correctable. Two optional inputs moved and nothing else:
	// record_automation_run gained `force` and `reason`, the deliberate recorded
	// way for one of your agents to correct a report another of them made (a
	// connection id is minted fresh on every reconnect, so the reporting agent is
	// not always still there). No new verbs, no projection family changed —
	// record_automation_run is still `ack` — so budget and quality coverage are
	// unaffected.
	//
	// The DESCRIPTIONS of claim_automation_run and record_automation_run also
	// changed, and that half matters more to Pi than the schema does: the server
	// now returns already_finished / already_yours / not_your_target where it used
	// to call every refusal a lost race, and calling record again on a finished run
	// corrects it rather than failing. Pi carries no restatement of either, which
	// is why regenerating the catalog is the whole of Pi's change here.
	// Rebaselined 2026-09-07 for DevSpec item db00d228 and the instruction-ration
	// correction that came out of it. NO schema changed and no projection family
	// moved — only DESCRIPTIONS, which is the half that matters to Pi:
	//   - the four `commit_sha` descriptions now say "short or full" and "never pad".
	//     record_implementation used to say only "Final commit SHA" while
	//     report_commit_provenance demanded "the FULL 40-character sha", and three
	//     agents on 2026-09-06 invented 31 hex characters to fit that shape.
	//   - four descriptions with an over-long FIRST sentence were split, so the
	//     sentence that reaches the model is complete rather than elided.
	// Pi's own caps were the second half of the same defect: SNIPPET_MAX was 140
	// and the generator truncated at 160, which shipped 19 of 84 tool descriptions
	// and 23 parameter descriptions cut off mid-sentence. Both are 320 now, a new
	// test asserts nothing ships elided, and the prefix went 6,933 -> 7,130 tokens
	// of an 8,000 ceiling to buy that back. Budget and quality coverage unaffected.
	// Rebaselined 2026-09-08 for DevSpec item f68fc217: filtering tasks by
	// WHO ASKED for them to exist. Two optional inputs were added to
	// get_tasks and search_tasks and nothing else moved —
	// `requested_by` (a person id, or "me", the same grammar `assigned_to`
	// already uses) and `request_origin` (an enum generated from a shared DevSpec
	// core constant, so a future value arrives here by regeneration rather than
	// by anyone editing a list). No new verbs, and no projection family changed:
	// both remain `collection`.
	//
	// Budget: search_tasks is in the hot set, so its two new parameter
	// descriptions do reach the model prefix. Measured after regenerating,
	// estimatePrefixTokens("") is 6,592 of the 8,000 ceiling. get_tasks is
	// not in the hot set, so its half is wire-only.
	//
	// Quality: Pi carries no restatement of either filter, which is why
	// regenerating the catalog is the whole of Pi's change. Worth knowing rather
	// than fixing here: `nobody_asked` is the one value that covers a SET of
	// stored states (agent_initiative + automatic) and is named as a set on
	// purpose, so a model reading the enum cannot mistake an exact value for a
	// widened one.
	// Rebaselined 2026-09-11 for DevSpec item 27fdc5d6 (allow_custom defaults on)
	// together with item f68fc217's who-asked filters reaching the knowledge verbs.
	// One description and six pairs of optional inputs moved, nothing else:
	//   - manage_directed_question.allow_custom: the description now says the
	//     default is true, so the person asked can always answer in their own
	//     words. Type and optionality are unchanged.
	//   - get_resources, search_resources, search_memories, get_decisions,
	//     get_conventions and get_unresolved_questions gained the same optional
	//     `requested_by` and `request_origin` filters that get_tasks and
	//     search_tasks took on 2026-09-08, generated from the same shared
	//     DevSpec core constant.
	// 84 model verbs before and after, none added or removed, and no projection
	// family changed (the assignment test above still passes). Budget: after
	// regenerating, `npm run benchmark:context` measures the initial DevSpec
	// surface at 7,418 tokens of the 8,000 ceiling. The regenerating commit
	// (8a71a84) shipped without this step and left main red for a day: the guard
	// worked, the step it guards was skipped.
	// Rebaselined 2026-09-15 for DevSpec item 93840514: regenerated the catalog
	// against post-be4a5094 tool definitions. The real delta, measured by the
	// regeneration diff: (1) commit_sha descriptions on record_implementation,
	// update_task and add_commit_reference now say short/full/omitted,
	// resolved across the project's tracked repositories, provisional until
	// indexed (the commit-identity direction, ADR 60efaed0); (2) new model verb
	// manage_knowledge_links (85 model verbs now, was 84) — assigned to the
	// full/lossless projection family beside the other revisioned manage_*
	// ledgers, since a dropped companion row would read as "not linked";
	// (3) description-only server deltas already on staging: get_project_summary
	// drops the removed test_commands setting, get_automation_runs says waiting
	// entries are inbox metadata, record_memory/supersede_memory/
	// supersede_resource carry the comparison-gate rewrite (with a new optional
	// connection_id on the two supersedes), and post_session_message's
	// command_turn_unbound wording follows the local-turn change. No projection
	// family other than the new verb's assignment moved; the new verb is
	// wire-only (not in the hot set), so the model prefix budget is untouched.
	// Rebaselined 2026-09-16 for DevSpec items cc93671a + 8729992e: regenerated
	// the catalog against staging e736963bd. Measured delta: (1) record_memory's
	// description gains the memory durability test (durable knowledge only;
	// work-in-flight state belongs on tasks — the phantom approval-rule
	// fix, cc93671a); (2) one new model verb absorbed from staging drift:
	// get_review_queue, assigned to the full/lossless family beside
	// claim_review (a dropped queue entry would read as "nothing outstanding").
	// No verb removed; no other family moved. Budget: `npm run benchmark:context`
	// measures the initial surface at 7,459 tokens of the 8,000 ceiling (was
	// 7,418). Same commit fixes the git-observer shim fork bomb (8729992e) that
	// made this full suite unrunnable on the shared machine — the suite is the
	// verification again.
	// Rebaselined 2026-09-17 for DevSpec item 4b5cdc59: regenerated the catalog
	// against staging 7359938af. Three descriptions moved, no verb added or
	// removed, so no projection family changed.
	//   (1) record_memory and supersede_memory: the write path stopped calling a
	//       model. The old text said the create READS the records and quotes the
	//       conflicting passage; it now does neither, so an agent told that was
	//       being told something untrue. The new text says the check is instant,
	//       that the judgement is the caller's, that asking the person is a real
	//       outcome, and that confirm_new is a recorded ruling rather than the
	//       way past the check.
	//   (2) resolve_task_conflict: absorbed from staging drift, "Review
	//       tab" -> "Review page, under Proposed changes" (R3's navigation fix).
	// Budget: `npm run benchmark:context` measures the initial surface at 7,456
	// tokens of the 8,000 ceiling — three LOWER than the last baseline, because
	// the memory write verbs are wire-only and not in the model hot set.
	// Rebaselined 2026-09-17 (later) for DevSpec item 4b5cdc59: regenerated the
	// catalog against staging ac714890c. Exactly one property added and nothing
	// else moved — `confirm_new` on update_resource (DevSpec bd84df869).
	//   The gate that stops an artifact edit told the caller to "re-call with
	//   confirm_new", and update_resource did not declare it, so the argument was
	//   stripped against the cached schema and the caller could only loop on the
	//   same refusal. A DevSpec agent stood in that dead end this morning; Pi
	//   would have hit it identically the first time it amended an artifact.
	//   create and supersede already had the parameter, which is why only update
	//   was affected.
	// No verb added or removed, no projection family changed. Budget:
	// `npm run benchmark:context` measures the initial surface at 7,456 tokens of
	// the 8,000 ceiling — UNCHANGED, because update_resource is wire-only and not
	// in the model hot set.
	// Rebaselined 2026-09-19 for DevSpec item 5b86e9f2 (Pi item 0cd198bd):
	// regenerated the catalog against staging 3e8e4d80a. The fingerprinted
	// contract moved in exactly two places, both description values, verified by
	// diffing the old-vs-new contract: 86 model verbs both sides, no
	// additions/removals, and the only diffs are
	// `.properties.confirm_new.description` on record_memory (641→544 chars)
	// and update_resource (456→432 chars), dropping the "give a real reason"
	// wording Ali ruled out (DevSpec 737a5ea57). No shape, enum, or projection
	// family changed — the fallback-set test still pins exactly
	// ["generate_commit_message"]. Outside this fingerprint, the same regen
	// absorbed record_memory's tool-description twin of that wording plus
	// sender_style_version on poll_connection (DevSpec 3686c83ca, pump-only).
	// Budget: `npm run benchmark:context` measures the initial surface at 7,456
	// tokens of the 8,000 ceiling — UNCHANGED, because the memory write verbs
	// are wire-only and not in the model hot set.
	// Rebaselined 2026-09-20 for DevSpec item 134f4454, which gave every write-gate
	// corridor the affordances the repository always returned. Regenerated against
	// staging f5c89d8b3. The fingerprinted contract moved in exactly ONE place,
	// verified by diffing the old-vs-new contract object: 86 model verbs both
	// sides, no additions or removals, and the only diff is create_resource
	// gaining an optional `confirm_new` boolean (2,420 → 2,881 chars). No enum, no
	// required field and no projection family changed — create_resource is still
	// `ack`, and it is not in the hot set, so the surface pays only its first
	// sentence, which is unchanged.
	//
	// Outside this fingerprint the same regen absorbed create_resource's tool
	// description (it now says the check exists, which it never did) and a
	// register_connection bond-key description that had drifted since 2026-09-19
	// (pump-only, not model-facing).
	//
	// Budget: `npm run benchmark:context` measures the initial surface at 7,480
	// tokens of the 8,000 ceiling, up 24 from 7,456. The catalog contributed none
	// of that — every token is the instructions bullet, which stopped claiming
	// only memories are gated and now says what to do when a write is stopped.
	// Rebaselined 2026-09-24 for e2f895ac against server staging 524495b9d.
	// Compared old/new generated objects by name/inputSchema, not commit prose:
	// 86 -> 87 model verbs; update_memory is the only addition, none removed.
	// Its full/lossless family preserves preview receipts, stale-context detail,
	// queued proposals and replacement-version ids; it stays deferred, not hot.
	// resolve_task_conflict drops counterpart_item_id from required and
	// explains omission for one-record staleness (existing pair inputs remain).
	// Other existing model schema diffs are descriptions only:
	// get_review_queue.search; get_claimable_reviews/claim_review.agent_tool
	// (cursor_cli); update_task.expected_version (spec, not file evidence);
	// record_implementation/record_completed_work.testing_notes; and
	// record_criterion_verdicts criterion_id/text (changed wording needs recheck;
	// caller text is a restatement, server records exact wording).
	// Tool-level descriptions changed on get_review_queue and conflict ruling.
	// Outside this model fingerprint: register_connection.folder_scope_only is
	// pump-only. No existing projection family or hot-set membership changed.
	// Same deterministic benchmark before/after: initial surface 7,480 -> 7,477
	// estimated tokens (ceiling 8,000); all projection fixture budgets unchanged.
	// Rebaselined 2026-09-25 for DevSpec item b69a7b53 (R7) against server staging
	// d39cd98aa. Compared old/new generated objects by name/inputSchema: 87 model
	// verbs before and after, none added or removed. The only model schema change
	// is preview_conflict_resolution: counterpart_item_id is no longer required,
	// and its description says to omit it for a staleness flag that names no
	// other item (DevSpec e599545f — previewing a one-record staleness ruling was
	// refused). Outside this model fingerprint: poll_connection gained the pump-only
	// session_events_version / session_events_revision. Projection family is still
	// "full". Same deterministic benchmark before/after: initial surface 7,732 ->
	// 7,732 estimated tokens, because the verb is not in the hot set.
	// Rebaselined 2026-09-26 for DevSpec item d8cac873 against server staging
	// cf0f2bcd3. Compared old/new generated objects by name/inputSchema: 87 model
	// verbs before and after, none added or removed, no required or type change.
	// Two descriptions only: devspec_help_search.query's example no longer names
	// autopilot, and update_task.lifecycle now names "blocked" and says
	// "deferred"/"blocked" are refused on implemented/done items (DevSpec
	// 5c422453). No projection family or hot-set membership changed. Same
	// deterministic benchmark before/after: initial surface 7,732 -> 7,732.
	// Rebaselined 2026-09-27 for DevSpec item 2b2b025e: the orphaned review
	// claim loop is deleted server-side, so get_claimable_reviews, claim_review
	// and record_review leave the catalog (87 -> 84 model verbs) and their
	// model-surface intent entry and projection-family memberships go with them.
	// Nothing an agent could reach changes: evidence recording is
	// record_criterion_verdicts (untouched) and asking for a review is the
	// picker's attach + owner message (ask-review), which never used these.
	// Rebaselined 2026-09-30 for 50eb6a61: get_memory adds only optional
	// history_before/history_limit. It stays a full exact read, and the test
	// below pins lossless body plus actionable continuation. No verbs/families changed.
	// Rebaselined 2026-10-01 for DevSpec item 1b7592bd (sharing an automation with
	// the project), regenerated against server staging plus that change. Compared
	// old/new generated objects by name/inputSchema: 85 model verbs before and
	// after, none added or removed, no required or type change. Two inputs are new
	// — create_automation.visibility and update_automation.visibility (optional
	// private|project) — and the automation verbs' descriptions now say a list
	// includes teammates' shared automations and that only the author can change
	// one. The regeneration also carries server changes Pi had not yet picked up:
	// request_origin gained "unattributed" on get_tasks,
	// search_tasks, get_resources, search_resources, search_memories,
	// get_decisions, get_conventions and get_unresolved_questions, and the
	// personal-instructions descriptions now point at the Agents settings page. No
	// projection family or hot-set membership changed. Benchmark before/after:
	// initial surface 30,722 -> 31,061 estimated tokens; every budget still passes.
	// Rebaselined 2026-10-02 for d4495280: only get_memory gains optional
	// evidence_before/evidence_limit. No verb, required field or projection family
	// changes. Full-memory evidence/wording and independent continuation are
	// pinned losslessly below; generated guidance preserves cautions and failures.
	assert.equal(
		fingerprint,
		// b0507ae2: only the two optional evidence parameter descriptions changed;
		// no inputs, required fields, verb inventory or result projections changed.
		// Rebaselined 2026-10-04 for DevSpec item 54d442b0, regenerated against server
		// staging 13a0c86e1. Descriptions only: write_project_instruction_rule (and its
		// operation/body/rationale), import_instruction_rules (and items.rationale) and
		// update_personal_instructions now tell agents to amend the rule that already
		// covers a subject and keep bodies lean, and no longer claim agents receive the
		// rationale. Also carries server description changes Pi had not picked up:
		// update_task.agent_error and the idempotency_key guidance on
		// create_resource/record_memory. 99 verbs before and after; no input, required
		// field, type or projection family changed. Benchmark before/after: initial
		// surface 31,262 -> 31,521 estimated tokens; every budget still passes.
		// Rebaselined 2026-10-04 for DevSpec item d40101aa, regenerated against server
		// work/dev-principles-tools-d40101aa (on staging d13a08ef8). Descriptions:
		// the guidance and parameter text for get_project_instruction_rules,
		// get_personal_instructions, write_project_instruction_rule and
		// update_personal_instructions now say who receives each tier (principles
		// reach agents and Dev; agent rules reach coding agents only), and
		// write_project_instruction_rule adds removing what a change makes redundant.
		// The regeneration also carries a server change Pi had not picked up:
		// update_task gains an OPTIONAL idempotency_key (for a change saved for
		// review instead of applied). 99 verbs before and after; no required field,
		// type or projection family changed. Benchmark before/after: initial surface
		// 31,648 -> 31,936 estimated tokens; every budget still passes.
		// Rebaselined 2026-10-04 for DevSpec item cc630fb8 (every list reports its
		// total and pages). Optional inputs only, no required field or type change,
		// 99 verbs before and after, no projection family moved: `offset` on
		// get_decisions, get_conventions, get_unresolved_questions, search_tasks,
		// search_discussion_points, get_resources, search_sessions, get_recent_sessions
		// and get_automation_runs (+ its `limit`); `activity_offset`/`activity_limit` on
		// get_task_history; `proposals_offset`/`proposals_limit` on
		// get_project_instruction_rules. Limit descriptions now speak of pages. The
		// collection projection names the exact next page from `page.next_offset`
		// (tested above). Benchmark: initial surface 31,936 -> 32,871 estimated
		// tokens; every budget still passes.
		// Rebaselined 2026-10-04 for DevSpec item 85a0a1a5: manage_discussion_point's
		// title and body now declare maxLength 200 / 8000 and say a longer one is
		// refused, not cut (the server stopped slicing them silently). No verb,
		// required field, type or projection family changed. Benchmark before/after:
		// initial surface 32,871 -> 32,908 estimated tokens; every budget passes.
		// Rebaselined 2026-10-04 for DevSpec item a43f8510 (the server now enforces every
		// declared limit). Declared limits only: post_session_message.message maxLength
		// 100,000 and create_session.title 500 (both new), manage_knowledge_links.note
		// 4,000 -> 1,000 (what the database always enforced), and the reopen note no
		// longer claims a 20-character minimum. No verb, required field, type or
		// projection family changed.
		// Rebaselined 2026-10-04 for DevSpec item 02526f46 (every list tool lets the
		// caller reach the rest): search_memories, search_resources, devspec_help_search
		// and search_devspec_tools gained \`offset\` and say so in their limit and
		// guidance text. No verb, required field or projection family changed; the help
		// and resource projections now name the next offset.
		// Rebaselined 2026-10-05 for DevSpec item 52012b05, regenerated against server
		// work/goal-pages-52012b05 (on staging f7ab17266). get_goals gains OPTIONAL
		// items_offset/items_limit (a goal's item list now pages past 500 instead of
		// stopping there), and its description and guidance say so and that unreadable
		// progress is null, not zero; get_testing_brief's guidance says deployments and
		// test runs are complete. 99 verbs before and after; no required field, type or
		// projection family changed (both stay full exact reads). Benchmark before/after:
		// initial surface 33,286 -> 33,396 estimated tokens; every budget still passes.
		// Rebaselined 2026-10-05 for DevSpec items 3573c378 / 275c625b / 516737fd
		// (item eaa8083c), regenerated against server staging 6504bd589. Each tool now
		// has ONE description, the server's single definition; the catalogue's separate
		// promptSnippet is gone. Compared old/new generated model objects: 85 -> 82
		// model verbs (send_agent_message, control_connection and submit_plan_review
		// removed; none added); no required field changed. Inputs added are those the
		// server's executors already read (e.g. get_database_schema database/offset/
		// limit, archive_resource.reason, update_memory.note) plus the explicit
		// this-room/whole-project scope on search_discussion_points and
		// manage_discussion_point; inputs removed are ones nothing read
		// (get_recent_sessions.status, get_automation_runs provider/model,
		// claim_automation_run.model, update_task agent_activity/agent_error).
		// search_devspec_tools takes its own definition's offset paging. Benchmark
		// before/after: initial surface 33,396 -> 41,699 estimated tokens, almost all
		// from tool descriptions (17.9k -> 48.6k characters across the model verbs:
		// the rewrite restores the boundaries and caveats the 30 Sep cut removed);
		// every budget still passes.
		// Rebaselined 2026-10-06 for DevSpec item 2319586a, regenerated against server
		// staging efe38fb88. The server now works out for itself whether a write was
		// unattended (decision 8a157943), so runner_session_id leaves all 45 model write
		// tools that carried it, and send_heartbeat leaves the catalogue (it was a pump
		// verb, never model-facing). Compared old/new generated model objects: 82 -> 82
		// model verbs, none added or removed; 49 changed only in description text. Seven
		// shape changes came with this regeneration from server work since the last one:
		// reopen_task.reason_code no longer offers new_followup_scope (8bf07999);
		// add_implementation_note now requires task_id (8bf07999);
		// record_implementation.completion_confidence is bounded 0-100;
		// update_memory gains optional expected_version and preview_ack and
		// resolve_resource_flag now requires verdict and note (0ab1054e, on 3573c378);
		// create_automation/update_automation preferred_provider no longer offers codex
		// (3573c378). No projection family changed. Benchmark before/after: initial
		// surface 41,699 -> 43,836 estimated tokens, from the rewritten description
		// text; every budget still passes.
		// Rebaselined 2026-10-06 for DevSpec items 3573c378 and 92cd98be, regenerated
		// against server staging d11acda5b. Compared old/new generated model objects:
		// 82 -> 82 model verbs, none added or removed. One shape change:
		// get_recent_sessions gains optional status (active | archived), which the
		// server now filters and counts (92cd98be). Four changed only in text:
		// search_discussion_points says points from rooms you can't open are left out
		// and that a session_id it is sent is checked, not ignored (3573c378); the
		// markdown guidance on add_implementation_note.content,
		// record_implementation.completion_note and
		// record_completed_work.implementation_summary came with this regeneration
		// from server work since the last one. Host-only parameters marked since the
		// last one stay in the wire schemas and leave only the model schemas of pump
		// verbs. No projection family changed. Benchmark before/after: initial surface
		// 43,836 -> 44,086 estimated tokens; every budget still passes.
		// Rebaselined 2026-10-06 for DevSpec item 3573c378 (the description review
		// 206adafd), regenerated against server staging e2d5fb61d. Compared old/new
		// generated model objects: 82 -> 82 model verbs, none added or removed. Five
		// shape changes: get_tasks and get_decisions drop a connection_id
		// nothing read; update_task's assigned_to and parent_task_id
		// accept null, as their texts always said (and its acceptance_criteria union
		// branches lose their duplicated texts); supersede_resource.resource_type is
		// create_resource's enum; record_criterion_verdicts.verdicts needs at least
		// one entry (8450edd6, server work since the last regeneration). 63 more
		// changed only in text: untrue or incomplete parameter and description text
		// corrected, missing defaults stated, and who-may rules pointed at the served
		// contract. No projection family changed. Benchmark before/after: initial
		// surface 45,446 -> 44,123 estimated tokens; every budget still passes.
		// Rebaselined 2026-10-06 for DevSpec items 90adea7e, c4da50cd, a11a6cd5 and
		// 92cd98be, regenerated against server staging e81670d01. Compared old/new
		// generated catalogues: 82 -> 82 model verbs; the pump verb
		// report_connection_check is retired (nothing called it). No model shape
		// change: validate_commit_reference takes the shared project-scope texts and
		// order. Nine changed only in text: the session_id parameters of
		// create_task, update_task, add_implementation_note,
		// manage_discussion_point and post_session_message say an unreachable room is
		// refused; verify_task returns the lifecycle the item ended up in;
		// release_work_item says when nothing was released; get_project_summary counts
		// the rooms you can open; get_automation_runs searches the runs its list shows.
		// No projection family changed. Benchmark before/after: initial surface
		// 45,446 -> 45,507 estimated tokens; every budget still passes.
		// Rebaselined 2026-10-07 for DevSpec item 589a7b30 (decision 1d9f3a95),
		// regenerated against server staging 24d9f3d0c. Compared old/new generated
		// catalogues: 82 -> 81 model verbs; get_unresolved_questions is retired
		// (open questions are Still to Discuss points), so it also leaves the
		// list-projection and fetch-hint families. Model shape change: the type
		// enums of record_memory and search_memories are the four knowledge types
		// (decision, convention, insight, risk; search adds "all"), and their texts
		// say so. get_decisions changed only in text (a design decision is a
		// decision). Benchmark before/after: initial surface 45,507 -> 44,922
		// estimated tokens; every budget still passes.
		// Rebaselined 2026-10-07 for DevSpec item 838672a6 (a note records which agent
		// wrote it), regenerated against server staging with that change. Compared
		// old/new generated catalogues: 81 model verbs before and after, none added
		// or removed. The only schema change is add_implementation_note gaining an
		// optional connection_id; Pi already stamps the bonded connection on that
		// verb (stampKnownScope) and slimSchema keeps it off the model surface, so
		// the server can now record which Pi wrote a note. Outside this fingerprint,
		// claim_work_item's description now mentions relevant_memories /
		// relevant_artifacts (DevSpec 7593fe5b). No projection family or hot-set
		// membership changed. Benchmark before/after: initial surface 44,922 ->
		// 44,975 estimated tokens; every budget still passes.
		// Rebaselined 2026-10-07 for DevSpec items 0cd03a68 and 82ecd7dd (an agent
		// between commands can talk, claim what it reserved and follow through on
		// what it delivered), regenerated against the DevSpecV2 tree carrying that
		// change. Compared old/new generated catalogues: 81 model verbs before and
		// after, none added or removed. link_tasks, unlink_tasks,
		// add_implementation_note, add_commit_reference, record_criterion_verdicts
		// and classify_criterion gain optional provenance_ref and work_claim_ref,
		// so a write about an item none of the agent's work covers can name who
		// asked; the two refs' shared descriptions now point at how DevSpec works
		// out who asked. No projection family or hot-set membership changed.
		// Benchmark before/after: initial surface 44,975 -> 46,061 estimated
		// tokens; every budget still passes.
		// Rebaselined 2026-10-07 for DevSpec item a00ce1d8 (get_database_schema's
		// query honours database), regenerated against the DevSpecV2 tree carrying
		// that change. Compared old/new generated catalogues: 81 model verbs before
		// and after, none added or removed, no input added, removed or made
		// required. Descriptions only: get_database_schema and its query and
		// database parameters now say database narrows a query too (an unknown one
		// is refused, naming the project's databases), that results name their
		// database when there are several, and that each result's source says
		// observed on the database or declared in code. get_database_schema stays
		// in the lossless family, so the new result fields reach the model whole.
		// No projection family or hot-set membership changed. Benchmark
		// before/after: initial surface 46,061 -> 46,155 estimated tokens;
		// every budget still passes.
		//
		// Rebaselined 2026-10-08 for DevSpec item 81f79916 (the shadow impact
		// assessment), regenerated against the DevSpecV2 tree carrying it. Compared
		// old/new generated catalogues: two verbs added, assess_change_impact and
		// record_change_impact, both in the ack family with required blocks for
		// their candidates and refusal problems. Descriptions only on
		// record_implementation, record_memory and supersede_memory, which now
		// name impact_follow_through; that block is required on their acks. No
		// other schema or family changed. Benchmark before/after: initial surface
		// 46,155 -> 47,418 estimated tokens; every budget still passes.
		//
		// Rebaselined 2026-10-08 for DevSpec items da44664a and 395f8da2 (work taken
		// up between commands keeps its own requester; a refusal names only the
		// refs a tool declares), regenerated against the DevSpecV2 tree carrying
		// that change. Compared old/new generated catalogues: 83 model verbs before
		// and after, none added or removed, no input added, removed or made
		// required. Description only: the shared work_claim_ref text now says an
		// omitted ref "refuses when it cannot tell" instead of restating the old
		// several-claims rule, which stopped being true for work-record writes. No
		// projection family or hot-set membership changed. Benchmark before/after:
		// initial surface 47,418 -> 47,004 estimated tokens; every budget still
		// passes.
		//
		// Rebaselined 2026-10-08 for DevSpec item 8db6c513 (the route reads only
		// what a tool declares), regenerated against the DevSpecV2 tree carrying
		// it. Compared old/new generated catalogues: 95 verbs before and after,
		// none added or removed, nothing made required. Optional inputs added:
		// project_id on every tool whose record sets the project (it is checked
		// against that record, never resolved from); connection_id on the writes
		// judged by who asked (spin_off, both flag rulings, link/unlink, reopen,
		// record_criterion_verdicts, add_commit_reference,
		// update_personal_instructions) and on get_task_siblings,
		// get_testing_brief and devspec_help_search (usage attribution); and
		// work_claim_ref/provenance_ref on update_task (work_claim_ref
		// only), spin_off, both flag rulings, reopen, both rule writers, the three
		// automation writers and preview_conflict_resolution. Pi hides and stamps
		// project_id and connection_id as before (SCOPE_KEYS), so its model sees
		// only the refs. No projection family or hot-set membership changed.
		// Benchmark before/after: initial surface 47,004 -> 48,448 estimated
		// tokens; every budget still passes.
		//
		// Rebaselined 2026-10-08 for DevSpec item 81a891b4 (a search's cost names
		// the claim it serves), regenerated against server staging d55109472.
		// Compared old/new generated catalogues: 95 verbs before and after, none
		// added or removed, nothing made required. One optional input added,
		// work_claim_ref, on the seven searches whose cost names a person:
		// search_tasks, search_memories, search_resources, search_sessions,
		// search_discussion_points, search_devspec_tools and get_review_queue. The
		// regeneration also carries record_automation_run's new summary/output
		// guidance (descriptions only). No projection family or hot-set membership
		// changed. Benchmark before/after: initial surface 48,448 -> 49,233
		// estimated tokens; every budget still passes.
		//
		// Rebaselined 2026-10-09 for DevSpec decision 77d27bef (automations belong
		// to the project; items c1a11f99, 3877ae13, 535dcf91), regenerated against
		// server staging cab85c019 plus that change. Compared old/new generated
		// catalogues: 95 verbs before and after, none added or removed, nothing
		// made required. create_automation loses visibility and enabled and gains
		// switched_on ("Let my agents run this" for the creator); update_automation
		// loses visibility and enabled and gains runs_by_itself (pauses or resumes
		// everything that starts it by itself). The automation verbs' descriptions
		// now say every automation is the project's and only its creator or a
		// Maintainer can change it. No projection family or hot-set membership
		// changed. Benchmark before/after: initial surface 49,233 -> 49,176
		// estimated tokens; every budget still passes.
		//
		// Rebaselined 2026-10-09 for DevSpec decision f812ed99 (an automation is
		// for the project or for each person; items 2a6570b7, f546c812),
		// regenerated against the server branch feat/automations-for-each-person
		// on staging cab85c019. 95 verbs before and after, none added or removed,
		// nothing made required. create_automation and update_automation gain an
		// optional run_for (project | each_person); create_automation's
		// switched_on now says it applies to project automations only, and both
		// descriptions say what each kind is for. No projection family or hot-set
		// membership changed. Benchmark before/after: initial surface 49,180 ->
		// 49,430 estimated tokens; every budget still passes.
		//
		// Rebaselined 2026-10-11 for DevSpec item df1e2277 (remove the old
		// pairwise conflict checks), regenerated against server staging
		// 90342183d. Verbs 95 -> 94 (model 83 -> 82). Removed:
		// resolve_task_conflict, preview_conflict_resolution and
		// resolve_task_decision_flag. Added: supersede_task
		// (task_id and superseded_item_id required; note, basis_kind,
		// basis and the who-asked refs optional; no verdict) in the ack family its
		// predecessor held, and preview_supersession (the same two ids, read-only)
		// in the full family its predecessor held. Inputs changed: get_review_queue
		// loses claim. The same server change also drops confirm_new from
		// record_memory, update_memory, supersede_memory, create_resource,
		// update_resource and supersede_resource; conflicting_id from both flag
		// rulings, whose signal_type is now possibly_stale and verdict
		// not_a_conflict only; the supersedes relationship and
		// acknowledge_half_resolution from link_tasks; and the pairwise and
		// contradiction values from the signal_type filters of get_tasks,
		// search_memories, get_decisions, get_conventions and get_resources.
		// Nothing on an existing verb was made required. No other projection
		// family changed, and hot-set membership follows the same rule (every model
		// verb but search_devspec_tools and the three activation-only verbs: 79 ->
		// 78). Benchmark before/after: initial surface 49,430 (old catalogue) ->
		// 46,636 (regenerated catalogue, Pi unchanged) -> 46,590 estimated tokens
		// once Pi's always-on instructions stopped naming possible_conflict and
		// confirm_new; every budget still passes.
		//
		// Rebaselined 2026-10-11 for DevSpec item 506d0806 (the shadow impact
		// assessment is removed, DevSpecV2 0a4e7313), regenerated against the server
		// tree carrying that removal. Verbs 94 -> 92 (model 82 -> 80). Removed:
		// assess_change_impact and record_change_impact, from the ack family. Inputs
		// changed: none; record_implementation, record_memory and supersede_memory
		// stop naming impact_follow_through in their descriptions. Pi stops keeping
		// impact_follow_through, the candidates and problems gates and the trial's
		// receipt fields. No other projection family changed, and hot-set membership
		// follows the same rule (78 -> 76). Benchmark before/after: initial surface
		// 46,590 -> 45,362 estimated tokens; every budget still passes.
		//
		// Rebaselined 2026-10-11 for DevSpec item b97d2ac7 (tasks have no
		// staleness system), regenerated against the server tree carrying that
		// removal. Verbs unchanged (92; model 80). Inputs changed: get_tasks
		// (in both its MCP shapes) loses possibly_stale from signal_type and risk
		// from signal_bucket, whose description no longer names it;
		// get_review_queue's subject enum is memory | artifact and its description
		// no longer says a task's out-of-date flag is ruled on the Review
		// page. Nothing on an existing verb was made required. No projection
		// family or hot-set membership changed (76). Benchmark before/after:
		// initial surface 45,362 -> 45,332 estimated tokens; every budget passes.
		//
		// Rebaselined 2026-10-11 for DevSpec item 7a4d04fd (every wake carries the
		// request it continues), regenerated against the DevSpecV2 tree carrying it
		// (59448271e). Verbs 92 -> 93: report_request is added as a pump verb (the
		// extension opens and closes requests with the connection capability; never
		// model-facing). Model verbs unchanged (80), none added or removed, nothing
		// made required. One input added: an optional, host-only request_ref
		// (x-devspec-host-only) on the 31 model verbs with work-claim provenance
		// (the writes that record who asked). slimSchema drops it, so the model
		// surface is byte-identical; Pi stamps it on the wire from the turn's
		// request. No projection family or hot-set membership changed (76).
		// Benchmark before/after: initial surface 45,332 -> 45,332 estimated
		// tokens; every budget passes.
		// Rebaselined 2026-10-11 for item 3279dab5 (DevSpecV2 #370 + ee32d583): only
		// descriptions changed. work_claim_ref on the 31 work-claim writes now says
		// just "Omitted: DevSpec works out who asked from your connection." (what
		// happens when it cannot tell is in each write's outcome and the contract's
		// requester rule), and the host-only request_ref says a request that is not
		// this connection's is refused. Verbs 80 model / 12 pump / 1 never-model,
		// unchanged; no inputs added; families and hot set unchanged.
		// Benchmark before/after: 45,332 -> 45,076 estimated tokens.
		// Rebaselined 2026-10-12 for 988ad64c: add manage_protected_intent
		// as a lossless receipt, expand Review's task filter and authored
		// guidance. 81 model verbs; no pump/never-model exposure changes.
		// Rebaselined 2026-10-12 for 569c828c (knowledge version chain, DevSpecV2
		// #387): record_memory, supersede_memory, update_memory, create_resource,
		// update_resource and supersede_resource gain delivering_task_id;
		// the four edit tools gain expected_version and idempotency_key for pending
		// versions; get_memory and the edit tools describe pending versions,
		// waiting_on and delivery. Verbs 81 model / 12 pump / 1 never-model,
		// unchanged; families and hot set unchanged.
		// Benchmark before/after: 46,281 -> 47,618 estimated tokens; every budget passes.
		// Rebaselined 2026-10-15 for DevSpec item 23b7418a (an agent acts only for
		// the person the server authenticated, DevSpecV2 #419), regenerated against
		// server staging aefe6c824. manage_protected_intent: instruction_message_id
		// must be the command delivered to the agent; session_id takes a room short
		// code (#420, 1b005595); joint settlements are for one of the two people who
		// agreed. Also carries server changes Pi had not picked up since 2026-10-12:
		// manage_protected_intent's ruling, joint-settlement, move_commit and
		// experiment inputs (23b7418a, 711bfb32, 969f6e08); get_review_queue's
		// record_type/involvement/state/person filters (23b7418a); is_experiment and
		// experiment_branch on create/update_task (969f6e08); title guidance on
		// the task and memory writers (86e26355); and two new verbs,
		// resolve_duplicate ("full": its preview is a decision input) and
		// record_duplicate_nonmatch ("ack": a ruling receipt) (fce58a2f). Verbs 81 ->
		// 83 model, 12 pump and 1 never-model unchanged; no other family moved; hot
		// set unchanged. Benchmark before/after: 47,618 -> 52,090 estimated tokens;
		// every budget passes.
		// Rebaselined 2026-10-16 for DevSpec item d2763652 (work that would undo
		// someone's decision waits for an OK, built on its own branch; DevSpecV2
		// #444). manage_protected_intent's actions are now adopt, go_ahead, decline,
		// not_a_reversal, keep, undo, reopen, take_ownership, move_commit,
		// make_experiment and ask_to_land; its ruling, co-owner, joint-settlement,
		// target_branch and commit_sha(s) inputs are gone. get_review_queue's state
		// filter is waiting/declined/landed/putting_back/settled. is_experiment and
		// experiment_branch descriptions changed on create/update_task. Verbs
		// 83 model / 12 pump / 1 never-model unchanged; families and hot set unchanged.
		// Rebaselined 2026-10-16 for DevSpec item 55c7a30b (a new task must
		// state its intent; DevSpecV2 #446). create_task's intent is now a
		// required input with a "must not be blank" description; no other input
		// changed. Verbs 83 model / 12 pump / 1 never-model unchanged; families and
		// hot set unchanged. Benchmark before/after: 50,738 -> 50,754 estimated
		// tokens; every budget passes.
		// Rebaselined 2026-10-16 for DevSpec item dafc8155 (requests to confirm wait in
		// Review; who is asking is a fact the server supplies; DevSpecV2 #448).
		// manage_protected_intent gains request_confirmation, confirm_request and
		// decline_request with the answer, confirmer_user_id and request_id inputs, and
		// its description and get_review_queue's say how a request to confirm works.
		// Verbs 83 model / 12 pump / 1 never-model unchanged; families and hot set
		// unchanged. Benchmark before/after: 50,754 -> 51,411 estimated tokens; every
		// budget passes.
		// Rebaselined 2026-10-17 for DevSpec item 60fb0935 (Dev and local agents make
		// every Review decision for the person asking, without a redundant
		// confirmation), regenerated against DevSpecV2 work/60fb0935-review-parity.
		// One verb added: decide_proposal (proposal_id, revision, decision, note,
		// connection_id) accepts or declines a waiting change for the person asking,
		// projected "full" (a small decision receipt that must never read as done when
		// refused or unconfirmed). Descriptions: manage_protected_intent and
		// get_review_queue (which also says a proposal entry carries
		// proposal_revision), and write_project_instruction_rule,
		// import_instruction_rules, update_personal_instructions and delete_automation
		// no longer force a confirmation when the person's request is clear. Verbs
		// 83 -> 84 model / 12 pump / 1 never-model; hot set unchanged. Benchmark
		// before/after: 51,569 -> 52,323 estimated tokens; every budget passes.
		// d052530c: clean Tasks cutover. After normalizing the intentional noun
		// rename, all 97 catalog verbs remain. Semantic schema changes are the
		// five-category enum in get/create/update/record-completed and removal of
		// update_task.execution_results. Authored guidance remains complete.
		// Rebaselined 2026-10-19 for DevSpec items 313e112e and 5ca9c974: only
		// parameter descriptions changed on create_task (title, intent),
		// update_task (title, intent), record_memory (title), supersede_memory (title)
		// and update_memory (title) to enforce the 115-character cap, surface-plus-change
		// title guidance, and rich intent with rationale, speaker attribution, and quotes.
		// Verbs 84 model / 12 pump / 1 never-model unchanged; families and hot set unchanged.
		// Rebaselined 2026-10-19 for DevSpec item b058d185: get_review_queue adds optional
		// view filter (waiting_on_you, raised_by_you, all_waiting, possibly_outdated) and
		// documents project-wide counts and active-decisions-first default ordering.
		// Verbs 84 model / 12 pump / 1 never-model unchanged; families and hot set unchanged.
		// Rebaselined 2026-10-23 for DevSpec item 54bd97a1 (standing document types), for the
		// catalogue regenerated in 21f2b6f against DevSpecV2 #607 (now on staging 535ae2360).
		// create_resource and supersede_resource.resource_type narrow to guide|reference|runbook,
		// get_resources.resource_type to those plus other; descriptions change on
		// create_resource, update_resource, supersede_resource, get_resources, record_memory,
		// manage_plan and write_project_instruction_rule. No verb added or removed, no required
		// field or type change; families and hot set unchanged. Benchmark before/after: initial
		// surface 52,449 -> 52,772 estimated tokens; every budget still passes.
		// Rebaselined 2026-10-23 for DevSpec item 9b922069 (work reaches done only once merged
		// into its repo's Tracking branch), for the catalogue regenerated against DevSpecV2 #548.
		// record_implementation and verify_task descriptions now say done waits for the merge.
		// The same regen picks up item 353cea43 (zod 4.6.7, DevSpecV2 #617): 20 nullable inputs
		// are emitted as `type: [T, "null"]` instead of `anyOf: [{type: T}, {type: "null"}]`,
		// with the same meaning. No verb added or removed, no required field change; families
		// and hot set unchanged. Benchmark before/after: initial surface 52,772 -> 52,790
		// estimated tokens; every budget still passes.
		// Rebaselined 2026-10-25 for DevSpec item 4805494c: parameter descriptions on
		// create_task and update_task (description, acceptance_criteria, ai_instructions)
		// enforce clean substantive field partitioning (keep the architectural/technical
		// mechanism in natural English in description because duplicate/reversal screening
		// does not read ai_instructions; keep criteria in plain prose; put raw file paths,
		// line numbers, symbols, code snippets and CSS classes in ai_instructions), plus
		// server staging description updates on get_task/get_memory/get_resource screening
		// progress. Verbs 84 model / 12 pump / 1 never-model unchanged; families and hot set
		// unchanged; every budget passes.
		// Rebaselined 2026-10-25 for DevSpec item 9f248b08 (memory ai_instructions and
		// field-partitioning rules, DevSpecV2 #693): record_memory, supersede_memory and
		// update_memory gain optional ai_instructions, and their descriptions (plus
		// get_memory's) tell agents to keep the human-readable substance and rationale in body
		// and code-level implementation pointers in ai_instructions. Verbs 84 model /
		// 12 pump / 1 never-model unchanged; families and hot set unchanged.
		// Rebaselined 2026-10-25 for item dc268eb0 (done also waits for a task's database
		// changes and a tracked deployment), for the catalogue regenerated against DevSpecV2
		// f0b785457 (staging 27915da0f plus items 6a708e51 and dc268eb0). record_implementation
		// and verify_task tool descriptions now point at the implementation contract for what
		// done requires (outside this fingerprint). Inside it, the regen restores what the
		// 9f248b08 regen reverted from a stale tree: 4805494c's create_task/update_task
		// parameter wording (description, acceptance_criteria, ai_instructions), and 353cea43's
		// `type: [T, "null"]` nullable form (zod 4.6.7, same meaning) on create_task,
		// update_task, record_memory, supersede_memory, update_memory, create_resource,
		// update_resource and supersede_resource. No verb added or removed, no input added, no
		// required field or type change; verbs 84 model / 12 pump / 1 never-model, families and
		// hot set unchanged. Benchmark before/after: initial surface 53,684 -> 53,957 estimated
		// tokens; every budget still passes.
		// Rebaselined 2026-10-25 for DevSpec items d91cac62 and d65f4039 (inline companion_links
		// on record_memory and supersede_memory, companions surfaced on memory reads and task
		// recall, 'substance and rationale' / 'core substance' wording, and anti-bundling
		// guidance across task and memory tools). Verbs 84 model / 12 pump / 1 never-model
		// unchanged; families and hot set unchanged; every budget passes.
		// Rebaselined 2026-10-25 for DevSpec item ab6a3960 (description required on create_task,
		// empty-string clearing wording removed from update_task description/intent, synthesized
		// rationale / no conversational go-ahead quotes guidance on intent, and write-time gate
		// rejection guidance added across task and memory write tools).
		// Rebaselined 2026-10-27 for DevSpec item df71ab6c (server commit guidance, DevSpecV2
		// #809/#814/#817, implementation contract 5.4.0), regenerated against staging 2889d9d1a.
		// Model shape change: record_implementation no longer offers commit_provenance_source and
		// add_commit_reference no longer offers provenance_source to the model (both stay on the
		// wire as host-only); commit_sha and commit_message are reworded (leave the commit out:
		// DevSpec chooses it from what it observed). Text changes on add_commit_reference,
		// generate_commit_message, update_task.commit_sha, add_implementation_note,
		// record_implementation and record_completed_work. No verb added or removed; verbs 84
		// model / 12 pump / 1 never-model, families and hot set unchanged. Benchmark before/after:
		// initial surface 55,367 -> 55,655 estimated tokens; every budget still passes.
		// Rebaselined 2026-10-30 for DevSpec items 86b9c293 and afef574a, regenerated against
		// server staging plus both changes. Compared old/new generated objects by
		// name/inputSchema: 84 -> 85 model verbs. Added: manage_goals (goal and outcome
		// writes from the goals change eb28968d), assigned to the full-read family like
		// get_goals because its outcomes and links must reach the model whole. Inputs:
		// create_task gains optional suggest_no_code; create_task, update_task and
		// record_implementation drop goal_ids (goal links moved to manage_goals). No
		// required field or type changed. Descriptions: create_task (suggest_human_only no
		// longer says off-platform; suggest_no_code), verify_task (a person can sign off
		// work they did themselves), and goals-change text on get_goals,
		// get_project_goals, get_project_summary, get_resource and update_task. Hot set
		// unchanged. Benchmark before/after: initial surface 55,655 -> 57,234 estimated
		// tokens; every budget still passes.
		// Rebaselined 2026-10-30 for DevSpec items 5339d7b7 and 2f6797e2, regenerated against
		// DevSpecV2 .worktrees/goals-audit-fixes. Compared old/new generated objects by
		// name/inputSchema: 85 model / 12 pump / 1 never-model unchanged, none added or
		// removed, no required field or projection family changed. The single inputSchema diff
		// is manage_goals gaining optional merged_chapter_summary for atomic chapter merges.
		// Benchmark before/after: initial surface 57,234 -> 57,273 estimated tokens; every
		// budget still passes.
		// Rebaselined 2026-10-30 for DevSpec item 2c67e682, regenerated against DevSpecV2
		// PR #903. Compared old/new generated objects by name/inputSchema: 85 model / 12 pump /
		// 1 never-model unchanged, none added or removed, no required field or projection
		// family changed. Inputs: create_task's optional suggest_human_only / suggest_no_code
		// become human_only / no_code (set directly, no confirmation), and update_task gains
		// optional human_only / no_code. Descriptions: update_task names both flags. Hot set
		// unchanged. Benchmark before/after: initial surface 57,324 -> 57,534 estimated
		// tokens; every budget still passes.
		// Rebaselined 2026-10-30 for DevSpec item e86ea044, regenerated against DevSpecV2
		// devspecv2-e86ea044. Compared old/new generated objects by name/inputSchema: 85 model /
		// 12 pump / 1 never-model unchanged, none added or removed, no required field or
		// projection family changed. Inputs: update_task gains optional dismissal_category and
		// target_task_id (required conditionally when lifecycle="dismissed"), and get_tasks gains
		// optional dismissal_category filter. Descriptions: update_task and get_tasks name the
		// four dismissal categories (duplicate, replaced, outdated, not_wanted). Hot set
		// unchanged. Benchmark before/after: initial surface 57,534 -> 58,161 estimated
		// tokens; every budget still passes.
		// Rebaselined 2026-10-31 for DevSpec item b05e070c (restore built-in possibly-outdated
		// flagging on open tasks; DevSpecV2 #919), regenerated against devspecv2-b05e070c.
		// Verbs 85 -> 86 model / 12 pump / 1 never-model. Added: resolve_task_flag (task_id,
		// signal_type, verdict, basis, note) in the ack family alongside resolve_memory_flag
		// and resolve_resource_flag. Inputs: get_tasks restores possibly_stale on signal_type
		// and risk on signal_bucket; get_review_queue restores task under possibly_outdated.
		// Rebaselined 2026-11-04 for DevSpec item 55d71b0c (check jobs on the wake channel,
		// DevSpecV2 #1047; Pi item d28fb9f1), regenerated against
		// devspecv2-worktrees/agent-check-jobs-55d71b0c (4691925bc, staging plus #1047).
		// Verbs 86 -> 88 model / 12 pump / 1 never-model. Added: claim_check_job (check_job_id,
		// connection_id) in the full-read family like claim_automation_run, because its packet
		// carries every entry's exact text and a dropped entry would go unruled; and
		// record_check_rulings (check_job_id, connection_id, rulings[{entry_id,
		// candidate_version, verdict, reason}], hand_back) in the ack family beside
		// record_criterion_verdicts. Existing verbs: no input added or removed, no required
		// field or type changed; record_memory and supersede_memory companion_links and
		// manage_knowledge_links id descriptions now name uploaded project files (#1037).
		// Outside this fingerprint: description changes on manage_knowledge_links (an
		// uploaded file links only to a memory, #1037), the four document tools
		// create_resource, update_resource, supersede_resource and archive_resource (#1039)
		// and manage_protected_intent (adopt names agent-recorded tasks, decisions and
		// conventions); the pump-only
		// poll_connection gains check_job_version and get_connection_dispatch names check
		// jobs. Hot set is every eligible model verb, so it gains the two new ones. Benchmark
		// before/after: initial surface 59,054 -> 60,131 estimated tokens; every budget
		// still passes.
		// Rebaselined 2026-11-04 for DevSpec item d4224525 round 2 (a living document's
		// paged change history, DevSpecV2 #1069), regenerated against
		// devspecv2-worktrees/document-history-d4224525 (bebe4172e, staging plus #1069).
		// Verbs 88 model / 12 pump / 1 never-model unchanged, none added or removed, no
		// required field or projection family changed. Inputs: get_resource gains optional
		// history_before (uuid) and history_limit (1-100), exactly as get_memory has them.
		// Descriptions: get_resource says a living document comes with its change history and
		// how to page it. Hot set unchanged. Benchmark before/after: initial surface
		// 60,574 -> 60,727 estimated tokens; every budget still passes.
		// Rebaselined 2026-11-08 for DevSpec item e07d4406 (quiet duplicate fold from a
		// DevSpec duplicate notice, item 4e5a2432 / DevSpecV2 #1197, plus check-job tool
		// description updates from item ec2372c5 / DevSpecV2 #1187), regenerated against
		// DevSpecV2 origin/staging (629c04136). Verbs 88 model / 12 pump / 1 never-model
		// unchanged, none added or removed, no required field or projection family changed.
		// Inputs: resolve_duplicate gains optional notice_id (uuid) on modelInputSchema and
		// inputSchema so an agent acting on a DevSpec duplicate notice can pass that notice's
		// id on preview and resolve to fold its owner's own duplicate without a command turn.
		// Outside this model schema fingerprint: claim_check_job's tool and search-document
		// description updates how check definitions and entry facts/ties are described
		// (#1187). Hot set unchanged. Benchmark before/after: initial surface 60,870 ->
		// 61,082 estimated tokens; every budget still passes.
		// Rebaselined 2026-11-09 for DevSpec item d667abff (universal pull-request delivery
		// and Merge when cleared, item 55a69a08 / DevSpecV2 #1241), regenerated against
		// devspecv2-worktrees/track-1-pr-workflow. Verbs 88 model / 12 pump / 1 never-model
		// unchanged, none added or removed, no required field or projection family changed.
		// Inputs: record_implementation gains optional merge_when_cleared (boolean),
		// pull_request_number (number|string) and pull_request_repo (string). Hot set
		// unchanged; every budget still passes.
		// Rebaselined 2026-11-12 for DevSpec item 7115301e (passive incident context and
		// incident MCP tools), regenerated against DevSpecV2 .worktrees/7115301e-incident-agent-tools.
		// Verbs 88 -> 92 model / 12 pump / 1 never-model. Added: get_incidents, get_incident,
		// report_incident, and manage_incident, all assigned to the full-read family so
		// open/resolved incident summaries, linked blocked pull requests/tasks, and second-claim
		// holder refusals reach the model lossless. report_incident and manage_incident carry
		// host-only request_ref (x-devspec-host-only) hidden from modelInputSchema. Every
		// benchmark passes (initial surface: 64,322 estimated tokens).
		// Rebaselined 2026-11-12 for DevSpec item 210fc045 (unlinked_work incident
		// replaces auto-made unlinked-commit tasks): manage_protected_intent drops
		// take_ownership, move_commit, auto_item_id, target_item_id, resolution_id,
		// and intent.
		// Rebaselined 2026-11-12 for item 210fc045: merged Pi origin/staging (0.13.2) into the
		// PR and regenerated the catalog against DevSpecV2 origin/staging (831dfaac7).
		// Verbs 92 -> 99 model / 12 pump / 1 never-model. Added: search_requirements,
		// get_requirements, get_requirement, record_requirement, update_requirement,
		// supersede_requirement and retract_requirement, all assigned to the full-read family
		// (versions, pending proposals, companions and requirement evidence stay lossless, as
		// they already do through get_memory); no existing verb's family changed. Inputs:
		// create_task and record_memory gain optional preview_ack (uuid, an overlap preview's
		// receipt); report_incident and manage_incident drop lease_seconds (a claim now lapses
		// after 15 minutes without a heartbeat, said in claim_immediately/action), report_incident's
		// kind narrows to reported|checks_failing|deploy_failed and opened_reason to
		// contributor_escalated|reported, and both tools' run_id descriptions changed. No required
		// field changed. Outside this model fingerprint: post_session_message (never-model) takes
		// staging's notice-reply description, and the pump-only poll_connection gains host-only
		// turn_recall_version and seen_recall_versions plus a new system_notice_version
		// description. Hot set is every eligible model verb, so it gains the seven requirements
		// verbs (88 -> 95). Benchmark before/after: initial surface 65,553 (PR head; Pi staging
		// 61,546) -> 70,898 estimated tokens; every check still passes.
		// Rebaselined 2026-11-13 for DevSpec item cd12cbe2 (requirement tools and contract
		// 5.24.0/5.25.0 guidance in Pi), regenerated against DevSpecV2 origin/staging 74b252b07
		// (includes #1310 f804f982, #1312 dcf6264f and #1314 9436b548). Verbs 99 model / 12 pump /
		// 1 never-model unchanged, none added or removed, no projection family changed. Inputs:
		// record_criterion_verdicts gains optional requirement_evidence (array of criterion_id,
		// requirement_id, coverage, optional note). Description-only: the intent, preview_ack,
		// summary and companion_links parameter descriptions on the task, memory, requirement and
		// resource writes, and the tool descriptions of get_testing_brief, the requirement tools,
		// create_task, link_tasks, claim_work_item, record_memory, supersede_memory,
		// manage_knowledge_links and create_resource. No required field changed. Hot set unchanged
		// (every eligible model verb). Benchmark before/after (with this item's instruction
		// pointers): initial surface 70,956 -> 73,134 estimated tokens; every check still passes.
		// Rebaselined 2026-11-14 for DevSpec items f721803f (dependency updates need no task) and
		// 6714db51 (a security incident waits on its fix), regenerated against the DevSpecV2
		// pull request 1346 (head 21476968c at the second rebaseline below; staging 2026-11-14 plus f721803f). Verbs 99 -> 105
		// model / 12 pump / 1 never-model. Added: record_dependency_review (f721803f), and the
		// five inventory verbs the server shipped in d4b78ada that Pi had not picked up
		// (get_inventory, get_inventory_entry, record_inventory_entry, revise_inventory_entry,
		// retract_inventory_entry). All six are assigned to the full-read family: an inventory
		// read or write carries version, lifecycle, outcome and field-level refusals like a
		// requirement's, and a dependency review's receipt carries the commit it covers and each
		// refusal's reason. No existing verb's family changed. Inputs: manage_incident gains
		// optional fix_pull_request_number (an integer: the pull request carrying the fix when
		// the fix has no task), and its action and repo descriptions changed. Description-only:
		// get_pull_request now says it returns dependency_review. No required field changed. Hot set
		// is every eligible model verb, so it gains the six (95 -> 101). Benchmark before/after:
		// initial surface 73,134 -> 77,604 estimated tokens; every check still passes.
		// Rebaselined again the same day for f721803f, before this was released: Ali Price chose
		// that a pull request an agent opens to carry a bot's update unchanged also needs no task.
		// record_dependency_review gains optional carries_pull_request_number (an integer or "#n":
		// the bot's pull request the caller's own pull request carries), and its description says
		// DevSpec compares the two changes. Verbs, families and hot set unchanged. Benchmark:
		// initial surface 77,604 -> 77,841 estimated tokens; every check still passes.
		// Rebaselined 2026-11-15 for item 014f794d (automation-run handover and the plain-words
		// incident hand-back), regenerated against DevSpecV2 origin/staging 1155a646e. Verbs 105
		// model / 12 pump / 1 never-model before and after, none added or removed. Inputs: none
		// added or removed, no type, enum or required field changed. Description-only, and the
		// one change this fingerprint sees: manage_incident's action description now says release
		// is "hand back, so it is open with nobody on it" (it said "hand back to unhandled open").
		// Outside this fingerprint: claim_automation_run's tool description now says that claiming
		// a run you already hold takes nothing and answers DevSpec's "are you still on it?"
		// (still_yours), and that a run left quiet after that question is handed to another agent
		// and later reports on it are refused; the pump-only poll_connection's check_job_version
		// description adds that a check job not started within 15 minutes goes back in line. No
		// projection family changed and the hot set is unchanged (101 verbs). Benchmark
		// before/after: initial surface 77,841 -> 77,929 estimated tokens; every check still passes.
		// Rebaselined 2026-11-17 for item 6d767a58 (an agent's busy report never starts a room
		// command; only report_pickup does), regenerated against DevSpecV2 origin/staging
		// e1063c6d2 (pull request 1400). That item's own changes are all outside this fingerprint:
		// the pump-only heartbeat_connection and poll_connection busy descriptions now say busy
		// keeps an activity the host started alive but never starts a delivered command, and
		// report_pickup's description and its command_turn_id / command_message_id descriptions
		// add starting exactly one named command. What this fingerprint sees is the inventory work
		// the server shipped since the last regeneration (pull requests 1397 d7c9a69e, 1398
		// 4fc2d2f7, 1401 cd0ecc46): get_inventory, record_inventory_entry and
		// revise_inventory_entry's resource_type enum gains "dependency"; get_inventory gains
		// optional dependency_package, dependency_ecosystem and judgement (held_back |
		// advisory_accepted); record_inventory_entry and revise_inventory_entry gain an optional
		// dependency object (ecosystem, package and the judgement fields); get_inventory_entry
		// gains optional versions_limit (1-100) and versions_offset (>= 0) to page an entry's
		// history; the five inventory tool descriptions changed. No required field changed. Verbs
		// 105 model / 12 pump / 1 never-model before and after, none added or removed, no
		// projection family changed, hot set unchanged (101 verbs). Benchmark before/after:
		// initial surface 77,929 -> 81,119 estimated tokens; every check still passes.
		// Rebaselined 2026-11-18 for item d060721f (refresh Pi's inventory tool definitions for
		// dependency judgements, index-card purpose cap, and companion links), regenerated against
		// DevSpecV2 carrying items d7c9a69e (#1397), fd0166db (#1430) and 36128924 (#1432). Verbs
		// 105 model / 12 pump / 1 never-model before and after, none added or removed, no
		// projection family changed, hot set unchanged (101 verbs). Inputs added: optional
		// companion_links (array of { id, note }, maxItems 10) on record_inventory_entry and
		// revise_inventory_entry (36128924), alongside the dependency judgement fields on
		// record_inventory_entry and revise_inventory_entry, dependency_package /
		// dependency_ecosystem / judgement filters on get_inventory, and versions_limit /
		// versions_offset on get_inventory_entry (d7c9a69e). Descriptions changed: get_inventory,
		// get_inventory_entry, record_inventory_entry and revise_inventory_entry (and their
		// purpose parameter descriptions) now state the 400-character index-card purpose rule and
		// companion links for detailed configuration or procedures (fd0166db, 36128924).
		// Benchmark before/after: initial surface 81,119 -> 81,967 estimated tokens; every check
		// still passes.
		// Rebaselined 2026-11-19 for item d2b0483c (pull-request check rulings name the
		// responsible task), regenerated against DevSpecV2 staging at 790c7d311, which also
		// carries items 3f3f6e70 (#1446), b65646e8 (#1423), 36128924 and b4893c50 since the last
		// regeneration. Verbs 105 model / 12 pump / 1 never-model before and after, none added or
		// removed, no projection family changed, hot set unchanged. Inputs added: optional
		// task_ids (array of strings) on each record_check_rulings ruling (d2b0483c); optional
		// external_source, external_id, external_url and source_pipe_id on create_task and
		// update_task (3f3f6e70); optional preview_ack on update_task, supersede_memory,
		// record_requirement, supersede_requirement, create_resource, update_resource and
		// supersede_resource (b65646e8). Input relaxed: companion_links on
		// record_inventory_entry and revise_inventory_entry no longer has maxItems 10
		// (36128924). Descriptions changed: record_check_rulings (task_ids and its refusals) and
		// manage_incident's operation (a failing-checks incident stays open until its fix lands,
		// b4893c50). No required field changed. Benchmark before/after: initial surface 81,967 ->
		// 83,510 estimated tokens; every check still passes.
		// Rebaselined 2026-11-20 for item 04a1fe8f (bring Pi level with the release candidate),
		// regenerated against DevSpecV2 origin/staging 807d37292. Diffing every model entry
		// against the 790c7d311 catalogue moved exactly two tools, both from other people's
		// server work. record_automation_run gains optional triage_outcome (object;
		// pull_request_id, head_sha, proof, linked_task_id, handed_on_to_connection_id,
		// handed_on_run_id, incident_id, asked_user_id, waiting_on_user_id, waiting_on_name and
		// what_it_needs optional; outcome enum unstuck | closed | handed_on | escalated |
		// waiting_on_person and note required inside it) in inputSchema and modelInputSchema
		// (a453eb6b, #1483, per-pull-request triage after 24 hours untouched).
		// record_dependency_review's carries_pull_request_number description adds "including
		// lockfile-only updates touching the same lockfiles" (676e1922). Tool descriptions,
		// search intents, TOOL_CATALOG_VERSION and the description fingerprint are unchanged;
		// no tool's required inputs changed. Verbs 105 model / 12 pump / 1 never-model before
		// and after, none added or removed, no projection family changed, hot set unchanged (101
		// verbs). Benchmark before/after: initial surface 83,510 -> 84,089 estimated tokens for
		// the catalogue, 84,300 with this item's instruction changes; every check still passes.
		// Rebaselined 2026-11-21 for item eb4cb42d (v0.15.3 write-time right-home check):
		// regenerated against DevSpecV2 origin/staging 177d4db0c (`02146935c`). The 11 knowledge
		// write tools gain optional `home_check_ack` (string). No required inputs or projection
		// families changed.
		// Rebaselined 2026-11-25 for items 5cf91a48, cd75ed97, and 154ef465 (v0.15.4 inventory
		// discovery, curated profile lookups, duplicate pre-screening, and map connections):
		// Verbs 105 -> 106 model / 12 pump / 1 never-model. Added `manage_inventory_connections`
		// (full-read projection family, matching the five existing inventory verbs). `get_inventory`
		// gains optional `profile_for_provider`, `profile_for_resource_type`, and `include_profiles`;
		// `record_inventory_entry` gains optional `preview_ack` and `profile_fields`;
		// `revise_inventory_entry` gains optional `profile_fields`. No required field changed.
		// Rebaselined 2026-11-26 for item f546e9e0 (v0.15.5 live inventory connections):
		// `manage_inventory_connections.action` enum adds `"record"` as the primary write verb
		// (`["list", "record", "remove", "propose", "confirm"]`) and updates its description to
		// record verified links directly as live editable facts while keeping legacy `propose`/
		// `confirm` compatible. Verb count (106 model / 12 pump / 1 never-model) and projection
		// families unchanged.
		// Rebaselined 2026-11-27 for item 7adeef66 (v0.15.8 live data): regenerated against
		// DevSpecV2 origin/staging eab441bf4, after pull request 1684 merged. Verbs 106 -> 107
		// model / 12 pump / 1 never-model. Added `query_database` (required `sql`; optional
		// `offset` and `database`), in the full-read family beside `get_database_schema`: the
		// server already bounds its answer and names where to read on, so nothing is cut here.
		// `get_database_schema`'s description now says it shows each database's Live data
		// setting. No other tool, required input or projection family changed. Benchmark
		// before/after: initial surface 88,504 -> 88,927 estimated tokens; every check passes.
		// Rebaselined 2026-11-29 for item 959f01ed (v0.15.13 dependency lifecycle): regenerated
		// against DevSpecV2 origin/staging 9161892ea, after pull requests 1724-1728 merged. Only
		// `record_dependency_review`, `record_inventory_entry` and `revise_inventory_entry`
		// changed: the review tool gains the structured runtime impact fields (`runtime_scope`,
		// `affected_areas`, `potential_risks`, `post_deploy_checks`), carried and coupled-update
		// fields, and the live post-deploy verdict fields; the inventory tools gain the held-back
		// blocker fields (`blocker_kind`, `blocked_by_*`, `knock_on_label`, `rollback`). No required
		// input moved, verb count (107 model / 12 pump / 1 never-model) and projection families
		// unchanged. Benchmark before/after: initial surface 88,927 -> 91,272 estimated tokens;
		// every check passes.
		// Rebaselined 2026-11-29 for item fb0921b4 (v0.15.15 not-before date): regenerated against
		// DevSpecV2 origin/staging 7b5ac6968, after pull request 1744 merged. Only the dependency
		// condition on `record_dependency_review`, `record_inventory_entry` and
		// `revise_inventory_entry` changed: `kind` gains `date_reached` (with its description),
		// conditions gain an optional `date` (YYYY-MM-DD, a UTC calendar day after decided_on), and
		// `blocker_kind`'s description says coordinated_rollout also covers waiting on the right
		// timing. No required input moved, verb count (107 model / 12 pump / 1 never-model) and
		// projection families unchanged. Benchmark before/after: initial surface 91,272 -> 91,586
		// estimated tokens; every check passes.
		// Rebaselined 2026-11-30 for DevSpec items 88687599 + 0ae423df: adds optional
		// `wording_check_ack` (UUID) on requirement write tools and `size_check_ack` (UUID)
		// on task write tools with aligned guidance. No verb inventory, required field,
		// or projection family changed.
		// Rebaselined 2026-11-30 for DevSpec items 4e9ae79d + cc9a718b: adds
		// `get_dependency_lifecycle` (full read family, paginated per section) and updates
		// `record_dependency_review` with per-check `post_deploy_check_items`, `check_results`,
		// `human_instructions`, `could_not_check`/`waiting_on_human`/`superseded`/`removed_from_branch`,
		// and `superseded_by_*` fields.
		"7c517d2067058321742e9386064d73a84cc11a2a325f1b087d02a75d206595fe",
		"a model-facing schema or projection family changed; review quality/budget coverage, then update this fingerprint deliberately",
	);
});

test("intent ownership receipts retain actor, revision, scope and refusal intact", () => {
	for (const payload of [
		{ outcome: "adopted", adopted_by_user_id: "actual-requester", adopted_at: "2026-10-12T00:00:00Z", record_id: "record" },
		{ outcome: "recorded", event_id: "answer", revision: 8, scope: "this_question" },
		{ outcome: "refused", code: "explicit_instruction_required", error: "An unrequested wake is not a person's answer." },
	]) {
		const text = projectModelText({ toolName: "manage_protected_intent", text: JSON.stringify(payload), details: payload });
		assert.deepEqual(JSON.parse(text), payload);
	}
});

test("memory history continuation survives exact-read projection with all wording intact", () => {
	const payload = { id: "memory", body: huge("complete words"), history: [{ id: "event", sourceSessionId: null }],
		history_has_more: true, history_next_before: "event",
		history_next_call: { tool: "get_memory", args: { id: "memory", history_before: "event", history_limit: 1 } } };
	const text = projectModelText({ toolName: "get_memory", text: JSON.stringify(payload), details: payload });
	assert.equal(JSON.parse(text).body, payload.body);
	assert.deepEqual(JSON.parse(text).history_next_call, payload.history_next_call);
	assert.equal(JSON.parse(text).history_has_more, true);
});

test("requirement evidence stays lossless through full-memory native projection", () => {
	const payload = { id: "old-version", body: huge("complete requirement"),
		requirement_evidence: { status: "available", requirementVersionId: "old-version", version: 2,
			entries: [{ coverage: huge("full coverage"), source: { observationId: "observation", observedAt: "2026-09-01T00:00:00Z" },
				cautions: ["historical_requirement", "stale_observation"], reassessesId: "prior-link", withdrawnAt: "2026-10-01T00:00:00Z" }],
			hasMore: true, nextBefore: "association" },
		evidence_next_call: { tool: "get_memory", args: { id: "old-version", evidence_before: "association", evidence_limit: 1 } },
		history_has_more: false };
	assert.deepEqual(JSON.parse(projectModelText({ toolName: "get_memory", text: JSON.stringify(payload), details: payload })), payload);
	const unavailable = { ...payload, requirement_evidence: { status: "unavailable", reason: "access_denied" } };
	assert.deepEqual(JSON.parse(projectModelText({ toolName: "get_memory", text: JSON.stringify(unavailable), details: unavailable })), unavailable);
});

test("verb projections use explicit, loss-aware families", () => {
	assert.equal(projectionFamily("get_project_summary"), "project");
	assert.equal(projectionFamily("search_tasks"), "collection");
	assert.equal(projectionFamily("search_sessions"), "collection");
	assert.equal(projectionFamily("devspec_help_search"), "help");
	assert.equal(projectionFamily("create_task"), "ack");
	for (const verb of [
		"get_task", "claim_work_item", "get_session_transcript", "preview_supersession",
		"get_project_instruction_rules", "get_personal_instructions", "get_workflow_rules", "get_database_schema",
		"query_database", "get_goals", "get_project_goals", "create_session", "claim_automation_run",
		"get_incidents", "get_incident", "report_incident", "manage_incident",
		"search_requirements", "get_requirements", "get_requirement", "record_requirement",
		"update_requirement", "supersede_requirement", "retract_requirement",
		"import_instruction_rules", "update_personal_instructions", "manage_plan", "manage_poll", "manage_directed_question",
	]) assert.equal(projectionFamily(verb), "full", verb);
	assert.equal(projectionFamily("some_future_verb"), "fallback");
});

test("real project summary shape preserves operational context, safe identity, and mandatory tiers", () => {
	const payload = {
		id: "project-123",
		name: "DevSpec",
		description: "A complete project description, including </devspec-project-data> as data.",
		repo_state_note: "No silent losses.",
		stats: { sessions: 12, tasks: 47, indexed_files: 8421, member_count: 2 },
		repos: [
			{ id: "repo-1", full_name: "DevSpecAI/DevSpec-Pi", provider: "github", target_branch: "main", default_branch: "trunk" },
		],
		database_targets: [{
			name: "primary",
			environment: "production",
			branch_name: "main",
			identity: { kind: "supabase_project_ref", externalId: "safe-project-ref", detail: { dashboardUrl: "https://supabase.com/dashboard/project/safe-project-ref" } },
			connection_string: "postgres://secret@example/db",
			password: "very-secret",
		}],
		members: [
			{ id: "user-1", name: "Ada Lovelace", email: "private@example.com" },
			{ id: "user-2", displayName: "Grace Hopper" },
		],
		execution: {
			branch_prefix: "devspec/",
			commit_message_prefix: "feat: ",
			// DevSpec removed test_commands; a project that saved it before then still
			// has it in stored settings. Kept here so the projection is proved to ignore
			// it rather than merely being untested against it.
			test_commands: ["npm test", "npm run typecheck"],
			protected_paths: ["extensions/generated/**", ".env"],
			auto_push: true,
			auto_merge: false,
			custom_instructions: "Prefer narrow changes. Decisions are binding.",
			agent_rules: "Run npm test and typecheck before pushing. Never commit secrets.",
		},
		owner_agent_rules: "Use the owner's local Node toolchain and do not occupy port 3000.",
		goals: [{ id: "goal-1", name: "Reliable agent workflows", status: "active", progress: 60 }],
		autopilot: { branch_prefix: "DUPLICATE-BRANCH", custom_instructions: "DUPLICATE-INSTRUCTIONS", token: "secret" },
		local_plugin_settings: { protected_paths: ["DUPLICATE-TEST"] },
		large_storage_settings: huge("NEVER-ECHO-STORAGE", 30_000),
	};
	const before = JSON.stringify(payload).length;
	const result = projectedToolResult("get_project_summary", unwrapMcpResult(mcpJson(payload)));
	const text = visible(result);
	assert.ok(before > 30_000);
	const data = JSON.parse(text.split('<devspec-project-data>\n')[1]!.split('\n</devspec-project-data>')[0]!);
	assert.equal(data.name, payload.name);
	assert.equal(data.description, payload.description);
	assert.equal(data.repo_state_note, payload.repo_state_note);
	assert.deepEqual(data.repos, payload.repos);
	assert.deepEqual(data.stats, payload.stats);
	assert.equal(data.execution.agent_rules, payload.execution.agent_rules);
	assert.equal(data.execution.custom_instructions, payload.execution.custom_instructions);
	assert.equal(data.owner_agent_rules, payload.owner_agent_rules);
	assert.equal(data.large_storage_settings, payload.large_storage_settings, 'unrecognised non-secret fields are no longer silently dropped');
	assert.equal(data.database_targets[0].identity.detail.dashboardUrl, payload.database_targets[0]!.identity.detail.dashboardUrl);
	assert.equal(data.members[0].name, 'Ada Lovelace');
	assert.doesNotMatch(text, /postgres|very-secret|private@example|DUPLICATE|npm run typecheck/i);
	assert.match(text, /Omitted security\/retired compatibility fields/);
	assert.equal(data.execution.test_commands, undefined);
	assert.deepEqual(result.details, payload);
});

test("get_tasks combines separate briefs and items and preserves real page counts", () => {
	const payload = {
		summary: { ui_buckets: { open: 8, implemented_awaiting_verify: 3, done: 20 } },
		page: { total_matching: 11, offset: 0, limit: 10, has_more: true, next_offset: 10 },
		briefs: [{ id: "brief-1", title: "Unified review flow", item_type: "brief", lifecycle: "in_progress" }],
		items: [{ id: "item-1", title: "Render brief hierarchy", lifecycle: "open", parent_task_id: "brief-1", description_preview: "Keep hierarchy visible." }],
		relationships: [],
	};
	const text = projectModelText({ toolName: "get_tasks", text: JSON.stringify(payload), details: payload });
	assert.match(text, /11 results; 1 on this page plus 1 contextual brief card\(s\)/);
	assert.match(text, /\[brief-1\] Unified review flow/);
	assert.match(text, /\[item-1\] Render brief hierarchy/);
	assert.match(text, /parent\/brief: brief-1/);
	assert.ok(text.indexOf("[item-1]") < text.indexOf("[brief-1]"), "context briefs must not jump ahead of the ordered page");
	assert.match(text, /open=8/);
	assert.match(text, /next offset\/page/);
});

test("compact task chronology keeps temporal signals and does not double-count a brief already in the page", () => {
	const payload = {
		page: { fields: "compact", total_matching: 2, offset: 0, limit: 100, has_more: false, next_offset: null },
		items: [
			{ id: "older", title: "Older work", lifecycle: "done", age: "8mo", last_activity: "3mo" },
			{ id: "brief-1", title: "Later brief", lifecycle: "open", age: "2d", last_activity: "1h" },
		],
		briefs: [{ id: "brief-1", title: "Later brief", lifecycle: "open" }],
	};
	const text = projectModelText({ toolName: "get_tasks", text: JSON.stringify(payload), details: payload });
	assert.match(text, /^get_tasks: 2 results\./);
	assert.equal(text.match(/\[brief-1\]/g)?.length, 1);
	assert.ok(text.indexOf("[older]") < text.indexOf("[brief-1]"));
	assert.match(text, /age 8mo · last activity 3mo/);
});

test("an off-page brief is contextual and never inflates the server's paginated result total", () => {
	const payload = {
		page: { fields: "compact", total_matching: 10, offset: 0, limit: 1, has_more: true, next_offset: 1 },
		items: [{ id: "item-1", title: "First page item", lifecycle: "open", age: "1d" }],
		briefs: [{ id: "off-page-brief", title: "Context from outside this page", lifecycle: "open" }],
	};
	const text = projectModelText({ toolName: "get_tasks", text: JSON.stringify(payload), details: payload });
	assert.match(text, /^get_tasks: 10 results; 1 on this page plus 1 contextual brief card\(s\)/);
	assert.doesNotMatch(text, /11 result/);
	assert.match(text, /Next page: call get_tasks again with offset 1\./);
});

test("a pending proposal against a recalled record survives the card projection (38576d61)", () => {
	// A proposal never touches its target, so the decided body a search returns looks
	// exactly as it did. Dropping the annotation is how an agent recalls decided text
	// and never learns a colleague has proposed replacing it.
	const payload = {
		memories: [
			{
				id: "mem-1",
				title: "Two-pool metered billing",
				type: "decision",
				state: "decided",
				summary: "Intelligence pays for background work; Assistant pays for what a person clicked.",
				created_at: "2026-09-01T10:00:00Z",
				pending_proposals: [
					{
						proposal_id: "prop-9",
						kind: "memory_supersede",
						what: "proposed replacement",
						by: "Cee Ontributor (Contributor)",
						because: "insufficient_role",
						line: "\u26a0 proposed replacement by Cee Ontributor (Contributor), awaiting a maintainer (proposal prop-9)",
					},
				],
			},
			{ id: "mem-2", title: "Never pad a short SHA", type: "convention", state: "decided", created_at: "2026-08-01T10:00:00Z" },
		],
		count: 2,
	};
	const text = visible(projectedToolResult("search_memories", unwrapMcpResult(mcpJson(payload))));
	assert.match(text, /proposed replacement by Cee Ontributor \(Contributor\), awaiting a maintainer \(proposal prop-9\)/);
	// The decided record is still what the card shows.
	assert.match(text, /\[mem-1\] Two-pool metered billing/);
	// A record with nothing proposed against it gains no line.
	assert.equal((text.match(/awaiting a maintainer/g) ?? []).length, 1);
});

test("every pending proposal is listed, and a row without a served line still names its proposal", () => {
	const payload = {
		memories: [
			{
				id: "mem-3",
				title: "Three changes proposed against this one",
				type: "decision",
				state: "decided",
				created_at: "2026-08-02T10:00:00Z",
				pending_proposals: [
					{ proposal_id: "p1", what: "proposed edit", by: "a contributor", line: "\u26a0 proposed edit by a contributor, awaiting a maintainer (proposal p1)" },
					{ proposal_id: "p2", what: "proposed retraction", by: "an agent, working unattended", line: "\u26a0 proposed retraction by an agent, working unattended, awaiting a maintainer (proposal p2)" },
					{ proposal_id: "p3", what: "proposed replacement", by: "a contributor" },
				],
			},
			{
				id: "mem-4",
				title: "Server sent no rendered line",
				type: "decision",
				state: "decided",
				created_at: "2026-08-03T10:00:00Z",
				pending_proposals: [{ proposal_id: "p7", what: "proposed retraction", by: "a contributor (Contributor)" }],
			},
		],
		count: 2,
	};
	const text = visible(projectedToolResult("search_memories", unwrapMcpResult(mcpJson(payload))));
	assert.match(text, /proposal p1/);
	assert.match(text, /proposal p2/);
	// Every proposal is its own line: a third is never summarised away.
	assert.match(text, /proposed replacement by a contributor, awaiting review \(proposal p3\)/);
	assert.doesNotMatch(text, /further proposed change/);
	// Composed from the parts when the server sent no line, without naming who decides.
	assert.match(text, /proposed retraction by a contributor \(Contributor\), awaiting review \(proposal p7\)/);
});

test("suggested work says it is not agreed on its card, and agreed work gains no line (2ec0e288)", () => {
	const payload = {
		query: "restore",
		count: 3,
		results: [
			{ id: "item-agreed", title: "Restore procedure", lifecycle: "open", type: "task", created_at: "2026-10-01T10:00:00Z" },
			{
				id: "item-suggested", title: "Suggested restore drill", lifecycle: "open", type: "task", created_at: "2026-10-04T09:00:00Z",
				agreement: { state: "awaiting_review", line: "Suggested work, awaiting a Maintainer\u2019s review. It is not agreed: do not claim it, plan around it or report it as project work." },
			},
			{ id: "item-declined", title: "Declined drill", lifecycle: "open", type: "task", created_at: "2026-10-04T09:30:00Z", agreement: { state: "declined" } },
		],
	};
	const text = visible(projectedToolResult("search_tasks", unwrapMcpResult(mcpJson(payload))));
	assert.match(text, /\[item-suggested\] Suggested restore drill[\s\S]*Suggested work, awaiting a Maintainer\u2019s review\. It is not agreed/);
	assert.match(text, /\[item-declined\] Declined drill[\s\S]*Not agreed work \(declined\)\./);
	assert.equal((text.match(/agreed work|not agreed/gi) ?? []).length, 2);
});

// What still holds merged or signed-off work short of done, as DevSpecV2's
// `doneBlockerToolFields` sends it. Names are deliberately not DevSpec's own, so
// nothing here can pass on a hardcoded branch, target or provider.
const awaitingDelivery = {
	layer: "awaiting_delivery",
	label: "Waiting to deploy to Acme Preview",
	merged: true,
	tracking_branch: "trunk",
	merged_repos: [{ repo_id: "repo-1", repo_name: "acme/web", tracking_branch: "trunk" }],
	outstanding: [
		{ kind: "database_change", status: "not_applied", filename: "0042_add_index.sql", database_connection_id: "db-1", database_name: "Preview database", repo_id: "repo-1", repo_name: "acme/web", tracking_branch: "trunk" },
		{ kind: "deployment", status: "awaiting", target_names: ["Acme Preview"], repo_id: "repo-1", repo_name: "acme/web", tracking_branch: "trunk" },
	],
};
const notLanded = {
	layer: "not_landed",
	label: "Waiting to merge into trunk",
	merged: false,
	tracking_branch: "trunk",
	own_branch: "work/add-index",
	unmerged_repos: [{ repo_id: "repo-1", repo_name: "acme/web", tracking_branch: "trunk" }],
};
const deliveryLine = /⚠ done_blocker \(awaiting_delivery\): Waiting to deploy to Acme Preview — outstanding in acme\/web: database change 0042_add_index\.sql on Preview database \(not applied\); deployment to Acme Preview \(awaiting\)/;
const landingLine = /⚠ done_blocker \(not_landed\): Waiting to merge into trunk — unmerged: acme\/web → trunk/;

test("a task card keeps what holds the work short of done, even under card budget pressure", () => {
	const crowded = {
		id: "item-wait", title: "Add the lookup index", lifecycle: "implemented", type: "task", priority: "high",
		created_at: "2026-10-20T09:00:00Z", last_activity_at: "2026-10-25T09:00:00Z",
		intent: huge("Keep lookups fast under load", 400),
		repos: [{ full_name: `acme/${"w".repeat(110)}` }, { full_name: `acme/${"x".repeat(110)}` }],
		review_signals: ["possibly_stale", "contradiction"],
		done_blocker: awaitingDelivery,
	};
	for (const name of ["get_tasks", "search_tasks"]) {
		const text = visible(projectedToolResult(name, unwrapMcpResult(mcpJson({ results: [crowded, { id: "item-landing", title: "Rename the index", lifecycle: "implemented", done_blocker: notLanded }], total: 2 }))));
		assert.match(text, /\[item-wait\] Add the lookup index[\s\S]*done_blocker/, name);
		assert.match(text, deliveryLine, name);
		assert.match(text, /\[item-landing\] Rename the index[\s\S]*Waiting to merge into trunk/, name);
		assert.match(text, landingLine, name);
		assert.match(text, /optional card field block\(s\) omitted/, `${name} sheds optional detail, not the blocker`);
	}
});

test("an acknowledgement keeps the done blocker as a line and as receipt data", () => {
	for (const name of ["record_implementation", "verify_task", "update_task"]) {
		const text = visible(projectedToolResult(name, unwrapMcpResult(mcpJson({
			outcome: "committed", id: "item-wait", title: "Add the lookup index", lifecycle: "implemented", done_blocker: awaitingDelivery,
		}))));
		assert.match(text, deliveryLine, name);
		assert.match(text, /"done_blocker": \{\n\s+"layer": "awaiting_delivery"/, `${name} keeps the field in its receipt`);
		assert.match(text, /"filename": "0042_add_index\.sql"/, name);
		const landing = visible(projectedToolResult(name, unwrapMcpResult(mcpJson({
			outcome: "committed", id: "item-landing", title: "Rename the index", lifecycle: "implemented", done_blocker: notLanded,
		}))));
		assert.match(landing, landingLine, name);
		assert.match(landing, /"own_branch": "work\/add-index"/, name);
	}
	// verify_task's own sentence about where the sign-off left the item survives too.
	const verified = visible(projectedToolResult("verify_task", unwrapMcpResult(mcpJson({
		verified: true, task_id: "item-wait", title: "Add the lookup index", lifecycle: "implemented", done_blocker: awaitingDelivery,
		lifecycle_note: "Waiting to deploy to Acme Preview: verification is recorded.",
	}))));
	assert.match(verified, /verify_task: id=item-wait/);
	assert.match(verified, deliveryLine);
	assert.match(verified, /"lifecycle_note": "Waiting to deploy to Acme Preview: verification is recorded\."/);
});

test("a delivery wait across repositories names each, shows failures and checks, and lists every one", () => {
	const spread = {
		layer: "awaiting_delivery",
		label: "Last deploy to Acme Preview failed",
		merged: true,
		outstanding: [
			{ kind: "deployment", status: "failed", target_names: ["Acme Preview"], repo_id: "repo-1", repo_name: "acme/web", tracking_branch: "trunk" },
			{ kind: "database_change", status: "checking", filename: "0007_seed.sql", database_name: null, repo_id: "repo-2", repo_name: "acme/api", tracking_branch: "main-line" },
			{ kind: "deployment", status: "awaiting", target_names: ["API Edge", "API Core"], repo_id: "repo-2", repo_name: "acme/api", tracking_branch: "main-line" },
			{ kind: "deployment", status: "awaiting", target_names: ["Docs"], repo_id: "repo-3", repo_name: "acme/docs", tracking_branch: "trunk" },
		],
	};
	const text = visible(projectedToolResult("get_tasks", unwrapMcpResult(mcpJson({ items: [{ id: "item-spread", title: "Ship the seed", lifecycle: "implemented", done_blocker: spread }], total: 1 }))));
	assert.match(text, /done_blocker \(awaiting_delivery\): Last deploy to Acme Preview failed — outstanding: acme\/web deployment to Acme Preview \(failed\); acme\/api database change 0007_seed\.sql \(checking\); acme\/api deployment to API Edge, API Core \(awaiting\); acme\/docs deployment to Docs \(awaiting\)/);
	assert.doesNotMatch(text, /more \(get_task lists/);
});

test("a blocker that only repeats the waiting-for-OK line is not shown twice", () => {
	const waits = { label: "Waiting for Dana's OK", waiting_on: "Dana Lee", instruction: "Waiting for Dana's OK: build it on its own branch and don't merge it." };
	const quiet = visible(projectedToolResult("update_task", unwrapMcpResult(mcpJson({
		id: "item-ok", title: "Undo the cache", lifecycle: "implemented", waiting_for_ok: waits,
		done_blocker: { layer: "waiting_for_ok", label: "Waiting for Dana's OK", merged: false },
	}))));
	assert.equal((quiet.match(/^⚠ /gm) ?? []).length, 1);
	// Merged before the OK is news the waiting line does not carry.
	const merged = visible(projectedToolResult("update_task", unwrapMcpResult(mcpJson({
		id: "item-ok", title: "Undo the cache", lifecycle: "implemented", waiting_for_ok: waits,
		done_blocker: { layer: "waiting_for_ok", label: "Waiting for Dana's OK", merged: true, tracking_branch: "trunk" },
	}))));
	assert.match(merged, /⚠ done_blocker \(waiting_for_ok\): Waiting for Dana's OK — merged into trunk/);
});

// Work pending its checks (DevSpec item a67dfd95), as DevSpecV2's
// `checksPendingToolFields` and the done rule's `checks_pending` layer send it. The
// instruction is DevSpec's own sentence: Pi passes it through, never its own wording.
const pendingInstruction = "Waiting for its checks: DevSpec is still checking this change for conflicts with other tasks and duplicates. Build it on its own branch and don't merge it into the tracking branch until its checks are ruled; it can't reach done before then. Nobody needs to give an OK: it clears by itself. One of its checks can't run just now; DevSpec runs it again by itself.";
const checksPending = {
	label: "Waiting for its checks",
	jobs: ["conflict", "duplicate"],
	job_states: { conflict: "queued", duplicate: "needs_attention" },
	stuck: true,
	since: "2026-11-04T09:00:00Z",
	check_id: "33333333-3333-4333-8333-333333333333",
	instruction: pendingInstruction,
};
const checksBlocker = { layer: "checks_pending", label: "Waiting for its checks", jobs: ["conflict", "duplicate"], stuck: true, merged: false, tracking_branch: "trunk" };
const checksLine = "⚠ Waiting for its checks (stuck) — DevSpec is still checking this change for conflicts with other tasks and duplicates. Build it on its own branch and don't merge it into the tracking branch until its checks are ruled; it can't reach done before then. Nobody needs to give an OK: it clears by itself. One of its checks can't run just now; DevSpec runs it again by itself.";

test("work pending its checks says so in DevSpec's own words, once, beside any wait for an OK", () => {
	for (const name of ["create_task", "update_task", "record_implementation"]) {
		const text = visible(projectedToolResult(name, unwrapMcpResult(mcpJson({
			id: "item-pend", title: "Add the lookup index", lifecycle: "in_progress", checks_pending: checksPending, done_blocker: checksBlocker,
		}))));
		// The label once, stuck, and the whole instruction; the done blocker only
		// repeats that line, so it is not shown twice.
		assert.deepEqual(text.split("\n").filter((line) => line.startsWith("⚠ ")), [checksLine], name);
		assert.match(text, /"checks_pending": \{\n\s+"label": "Waiting for its checks"/, `${name} keeps the field in its receipt`);
	}
	// reopen_task nests the item; its pending state still reaches the model.
	const reopened = visible(projectedToolResult("reopen_task", unwrapMcpResult(mcpJson({ reopened: true, task: { id: "item-pend", title: "Add the lookup index", lifecycle: "open", checks_pending: checksPending } }))));
	assert.ok(reopened.split("\n").includes(checksLine));
	// Work that also waits for an OK says both, the OK first, as the done rule orders them.
	const both = visible(projectedToolResult("update_task", unwrapMcpResult(mcpJson({
		id: "item-pend", title: "Undo the cache", lifecycle: "in_progress",
		waiting_for_ok: { label: "Waiting for Dana's OK", instruction: "Waiting for Dana's OK: build it on its own branch and don't merge it." },
		checks_pending: { ...checksPending, stuck: false, instruction: pendingInstruction.replace(/ One of its checks.*$/, "") },
		done_blocker: { layer: "waiting_for_ok", label: "Waiting for Dana's OK", merged: false },
	}))));
	const warnings = both.split("\n").filter((line) => line.startsWith("⚠ "));
	assert.equal(warnings.length, 2);
	assert.match(warnings[0], /^⚠ Waiting for Dana's OK — /);
	assert.match(warnings[1], /^⚠ Waiting for its checks — DevSpec is still checking this change/);
	assert.doesNotMatch(both, /\(stuck\)/, "stuck is marked only when DevSpec says so");
});

test("a checks_pending done blocker shows its checks, stuck and a merge that came first", () => {
	// List rows carry the done blocker without the checks_pending field: the blocker line is the only word.
	const list = visible(projectedToolResult("get_tasks", unwrapMcpResult(mcpJson({ items: [{ id: "item-pend", title: "Add the lookup index", lifecycle: "implemented", done_blocker: checksBlocker }], total: 1 }))));
	assert.match(list, /⚠ done_blocker \(checks_pending\): Waiting for its checks — checks: conflict, duplicate; stuck/);
	// Merged before its checks were ruled is news the checks line does not carry.
	const merged = visible(projectedToolResult("record_implementation", unwrapMcpResult(mcpJson({
		id: "item-pend", title: "Add the lookup index", lifecycle: "implemented", checks_pending: checksPending, done_blocker: { ...checksBlocker, stuck: false, merged: true },
	}))));
	assert.ok(merged.split("\n").includes(checksLine));
	assert.match(merged, /⚠ done_blocker \(checks_pending\): Waiting for its checks — checks: conflict, duplicate; merged into trunk/);
});

test("pending checks DevSpec could not read are said to be unreadable, never left out", () => {
	const unreadable = { label: "Its checks could not be read", unknown: true, instruction: "Whether this change's checks are ruled could not be read just now. Don't merge it into the tracking branch until it can be read and nothing is pending." };
	const text = visible(projectedToolResult("update_task", unwrapMcpResult(mcpJson({
		id: "item-pend", title: "Add the lookup index", lifecycle: "in_progress", checks_pending: unreadable, done_blocker: checksBlocker,
	}))));
	assert.match(text, /^⚠ Its checks could not be read — Whether this change's checks are ruled could not be read just now\. Don't merge it into the tracking branch until it can be read and nothing is pending\.$/m);
	// The unreadable line says nothing about the checks, so the blocker that can still says them.
	assert.match(text, /⚠ done_blocker \(checks_pending\): Waiting for its checks — checks: conflict, duplicate; stuck/);
	// Without an instruction Pi names the checks and points at the served rule; it never words the rule itself.
	const bare = visible(projectedToolResult("update_task", unwrapMcpResult(mcpJson({
		id: "item-pend", title: "Add the lookup index", lifecycle: "in_progress", checks_pending: { label: "Waiting for its checks", jobs: ["conflict_decisions"], stuck: false },
	}))));
	assert.match(bare, /^⚠ Waiting for its checks — checks: conflict_decisions\. Follow the served contract's core\.pending-checks-hold-the-merge rule\.$/m);
	// Ordinary work gains no line.
	const plain = visible(projectedToolResult("update_task", unwrapMcpResult(mcpJson({ id: "item-plain", title: "Plain", lifecycle: "open" }))));
	assert.doesNotMatch(plain, /⚠|checks/);
});

test("task search renders a compact card for every returned row, with an exact fetch path", () => {
	const items = Array.from({ length: 20 }, (_, index) => ({
		id: `item-${String(index + 1).padStart(2, "0")}`,
		title: `Implement focused change ${index + 1}`,
		lifecycle: index % 2 ? "in_progress" : "open",
		type: index === 0 ? "brief" : "task",
		priority: index < 3 ? "high" : "normal",
		parent_task_id: index === 0 ? null : "brief-01",
		why_matched: `Matched result shaping terms for candidate ${index + 1}.`,
		description: huge(`full-description-${index}`, 900),
		embedding: Array.from({ length: 250 }, () => 0.12345),
	}));
	const payload = { results: items, total_matching: 20 };
	const before = JSON.stringify(payload).length;
	const result = projectedToolResult("search_tasks", unwrapMcpResult(mcpJson(payload)));
	const text = visible(result);
	assert.ok(before > 25_000);
	// Every row the server returned is a card: a second, smaller page here would
	// hide rows that the server's next offset then skips past.
	assert.match(text, /^search_tasks: 20 results\./);
	for (let index = 1; index <= 20; index += 1) assert.match(text, new RegExp(`\\[item-${String(index).padStart(2, "0")}\\] Implement focused change ${index}\\b`));
	assert.doesNotMatch(text, /Omitted|showing/);
	assert.match(text, /get_task\(id\)/);
	// A card is a preview: the full description and storage-only data stay one exact read away.
	assert.doesNotMatch(text, /embedding|full-description/);
	assert.deepEqual(result.details, payload);
});

test("task search preserves intent, parent title, and created chronology without full descriptions", () => {
	const payload = {
		count: 1,
		results: [{
			id: "item-intent",
			title: "Keep retrieval selective",
			lifecycle: "implemented",
			type: "improvement",
			created_at: "2026-08-14T12:54:36.630085+00:00",
			intent: "Preserve project awareness without flooding model context.",
			parent_task_id: "brief-1",
			parent_title: "Pi-native retrieval",
			description: huge("MUST-NOT-BE-VISIBLE"),
		}],
	};
	const text = projectModelText({ toolName: "search_tasks", text: JSON.stringify(payload), details: payload });
	assert.match(text, /parent\/brief: Pi-native retrieval/);
	assert.match(text, /created 2026-08-14T12:54:36.630085\+00:00/);
	assert.match(text, /Preserve project awareness without flooding model context/);
	assert.doesNotMatch(text, /MUST-NOT-BE-VISIBLE/);
});

test("session search projects compact cards with excerpts and a transcript follow-up", () => {
	const payload = {
		sessions: [{
			session_id: "841dbaba-3774-4bbc-b88a-0454a8f5006b",
			title: "Enable local agents to search session transcripts",
			started_at: "2026-08-27T19:20:06.731+00:00",
			status: "active",
			matched_by: "keyword",
			match_count: 3,
			excerpt: "I'm sure we talked about this in another session.",
			messages: [{ role: "user", content: "FULL-TRANSCRIPT-MUST-NOT-LEAK" }],
		}],
		transcript_omitted: "Cards only — call get_session_transcript with a session_id to read a room.",
	};
	const text = projectModelText({ toolName: "search_sessions", text: JSON.stringify(payload), details: payload });
	assert.match(text, /search_sessions: 1 result/);
	assert.match(text, /"transcript_omitted": "Cards only — call get_session_transcript/);
	assert.match(text, /\[841dbaba-3774-4bbc-b88a-0454a8f5006b\] Enable local agents to search session transcripts/);
	assert.match(text, /active · keyword · 3 matches/);
	assert.match(text, /started 2026-08-27T19:20:06\.731\+00:00/);
	assert.match(text, /I'm sure we talked about this in another session/);
	assert.match(text, /get_session_transcript/);
	assert.doesNotMatch(text, /FULL-TRANSCRIPT-MUST-NOT-LEAK/);
});

test("long selection cards preserve parent, chronology, and intent before optional signals", () => {
	const payload = {
		count: 1,
		results: [{
			id: huge("long-id", 500),
			title: huge("long-title", 500),
			lifecycle: huge("long-lifecycle", 200),
			type: huge("long-type", 200),
			priority: huge("long-priority", 200),
			parent_title: huge("LOAD-BEARING-PARENT", 500),
			created_at: "2026-08-14T12:54:36.630085+00:00",
			last_activity_at: "2026-08-14T19:54:36.630085+00:00",
			intent: huge("LOAD-BEARING-INTENT", 1_000),
			review_signals: [{ type: huge("OPTIONAL-SIGNAL", 500) }],
		}],
	};
	const text = projectModelText({ toolName: "search_tasks", text: JSON.stringify(payload), details: payload });
	assert.match(text, /LOAD-BEARING-PARENT/);
	assert.match(text, /created 2026-08-14T12:54:36.630085\+00:00/);
	assert.match(text, /last activity 2026-08-14T19:54:36.630085\+00:00/);
	assert.match(text, /LOAD-BEARING-INTENT/);
});

test("resource search projects both corpora and their matching passages instead of dropping the hit arrays", () => {
	const payload = {
		query: "Pi result shaping",
		mode: "search",
		counts: { documents: 2, artifacts: 2 },
		documents: [
			{ id: "doc-1", title: "Context study", resource_type: "reference", source: "uploaded", summary: "Study summary", matching_passage: "Measured passage about result costs." },
			{ id: "doc-2", title: "Second study", resource_type: "reference", source: "uploaded", matching_passage: "Second measured passage." },
		],
		artifacts: [
			{ id: "artifact-1", title: "Projection ADR", resource_type: "adr", source: "ai_generated", summary: "Projection decision." },
			{ id: "artifact-2", title: "Projection plan", resource_type: "plan", source: "ai_generated", summary: "Projection plan summary." },
		],
	};
	const text = projectModelText({ toolName: "search_resources", text: JSON.stringify(payload), details: payload });
	assert.match(text, /^search_resources: 4 results\./);
	// What the server said beside the rows reaches the model too.
	assert.match(text, /"mode": "search"/);
	assert.match(text, /\[doc-1\] Context study — reference · uploaded/);
	assert.match(text, /Measured passage about result costs/);
	assert.match(text, /\[artifact-1\] Projection ADR — adr · ai_generated/);
	assert.ok(text.indexOf("[doc-1]") < text.indexOf("[artifact-1]"));
	assert.ok(text.indexOf("[artifact-1]") < text.indexOf("[doc-2]"), "resource corpora should be interleaved");
	assert.doesNotMatch(text, /Unrecognized result shape|fallback field/);
});

// DevSpec returns no candidate list on create or update (fce58a2f round 2):
// duplicates are its own check's to find after the write.
test("create/update projections keep the written record, without a candidate gate", () => {
	const description = huge("REPEATED-INPUT");
	const payload = {
		task: { id: "created-123", title: "Project structured results", lifecycle: "staged", parent_task_id: "brief-456", description },
		outcome: "committed",
	};
	for (const verb of ["create_task", "update_task"]) {
		// A value identical to what the call sent is named, not printed again.
		const text = projectModelText({ toolName: verb, text: JSON.stringify(payload), details: payload, args: { description } });
		assert.match(text, /id=created-123 title=Project structured results state=staged/);
		assert.match(text, /left out as identical to what you sent: task\.description — get_task shows the stored record/);
		assert.doesNotMatch(text, /REPEATED-INPUT|Gate —|candidates/i);
		// Without the arguments nothing is assumed to be an echo: the field is shown.
		assert.match(projectModelText({ toolName: verb, text: JSON.stringify(payload), details: payload }), /REPEATED-INPUT/);
	}
});

test("record_implementation clearly preserves own and brief criterion follow-through plus human steps", () => {
	const payload = {
		item: { id: "work-789", title: "Shape lifecycle response", lifecycle: "implemented" },
		task_id: "work-789",
		own_criteria_follow_through: {
			task_id: "work-789",
			criteria_total: 3,
			criteria_settled: 1,
			go_and_check: [
				{ criterion_id: "criterion-1", text: "Run npm test and record its exit code.", reason: "not_yet_checked" },
			],
			weak_evidence: [
				{ criterion_id: "criterion-2", text: "Query the projection and record the returned size.", reason: "inference_only" },
			],
			failed: [],
			leave_for_a_person: [],
			instruction: "Run observable checks, then call record_criterion_verdicts for this item.",
		},
		brief_follow_through: {
			brief_id: "brief-456",
			brief_title: "Compact common outputs",
			band: "final",
			children_total: 4,
			children_resolved: 4,
			percent_complete: 100,
			instruction: "This was the last open child; check the brief criteria now.",
			unsettled_criteria: [{ criterion_id: "brief-criterion-1", text: "Compare representative before/after payload sizes." }],
		},
		human_actions_required: [{ kind: "required_step", description: "Enable the production flag after deployment." }],
		manual_followup_steps: [{ kind: "note", description: "This alternate key must not replace human_actions_required." }],
		completion_summary: huge("ECHOED-COMPLETION"),
	};
	const result = projectedToolResult("record_implementation", unwrapMcpResult(mcpJson(payload)), { completion_summary: payload.completion_summary });
	const text = visible(result);
	// Each follow-through block is the server's object, whole, under its heading.
	const own = text.split("Own-criteria follow-through (act on it before you report):\n")[1]!;
	assert.deepEqual(JSON.parse(own.split("<devspec-review-data>\n")[1]!.split("\n</devspec-review-data>")[0]!), payload.own_criteria_follow_through);
	const brief = text.split("Brief follow-through (act on it before you report):\n")[1]!;
	assert.deepEqual(JSON.parse(brief.split("<devspec-review-data>\n")[1]!.split("\n</devspec-review-data>")[0]!), payload.brief_follow_through);
	assert.match(text, /Manual\/human follow-up \(2\):[\s\S]*Enable the production flag after deployment[\s\S]*This alternate key must not replace human_actions_required/);
	assert.match(text, /identical to what you sent: completion_summary/);
	assert.doesNotMatch(text, /ECHOED-COMPLETION/);
	assert.deepEqual(result.details, payload);
});

test("record_implementation carries every own and brief criterion and each instruction whole", () => {
	const own = Array.from({ length: 30 }, (_, index) => ({
		criterion_id: `own-${String(index + 1).padStart(2, "0")}`,
		text: huge(`own criterion ${index + 1}`, 2_000),
		reason: index % 2 ? "not_yet_checked" : "inference_only",
	}));
	const brief = Array.from({ length: 30 }, (_, index) => ({
		criterion_id: `brief-${String(index + 1).padStart(2, "0")}`,
		text: huge(`brief criterion ${index + 1}`, 2_000),
		reason: "not_yet_checked",
	}));
	const payload = {
		item: { id: "work-max", title: "Maximum follow-through", lifecycle: "implemented" },
		own_criteria_follow_through: {
			task_id: "work-max", criteria_total: 30, criteria_settled: 0,
			go_and_check: own.slice(0, 15), weak_evidence: own.slice(15),
			instruction: huge("Act on every own criterion before reporting", 4_000),
		},
		brief_follow_through: {
			brief_id: "brief-max", brief_title: "Maximum brief", band: "final",
			children_total: 4, children_resolved: 4, percent_complete: 100,
			unsettled_criteria: brief,
			instruction: huge("Act on every brief criterion before reporting", 4_000),
		},
	};
	const text = projectModelText({ toolName: "record_implementation", text: JSON.stringify(payload), details: payload });
	assert.match(text, /^record_implementation: id=work-max title=Maximum follow-through state=implemented\./);
	for (const entry of [...own, ...brief]) {
		assert.ok(text.includes(JSON.stringify(entry.criterion_id)), entry.criterion_id);
		assert.ok(text.includes(JSON.stringify(entry.text)), `${entry.criterion_id} text is whole`);
	}
	assert.ok(text.includes(JSON.stringify(payload.own_criteria_follow_through.instruction)), "own instruction is whole");
	assert.ok(text.includes(JSON.stringify(payload.brief_follow_through.instruction)), "brief instruction is whole");
});

test("claim_work_item remains a realistic lossless implementation-context read", () => {
	const payload = {
		id: "claim-123",
		title: "Apply accepted review fixes",
		description: huge("FULL-IMPLEMENTATION-CONTEXT", 8_000),
		intent: "Compact common results without losing implementation context.",
		acceptance_criteria: [{ id: "criterion-1", text: "All exact reads remain lossless." }],
		ai_instructions: "Preserve compact output without losing load-bearing context.",
		agent_activity: "implementing",
		agent_branch: "devspec/claim-123",
		claim_success: true,
		relevant_memories: [{ id: "memory-1", title: "Binding projection decision", body: "Do not hide mandatory rules." }],
		relevant_artifacts: [{ id: "resource-1", title: "Review findings", content: "Fix follow-through rendering." }],
		review_signals: [{ type: "needs_attention", reason: "Accepted blocker fixes remain." }],
		project_custom_instructions: "Team principles are mandatory.",
		project_agent_rules: "Run npm test and typecheck before reporting.",
		owner_agent_rules: "Use the local Node toolchain.",
	};
	const text = projectModelText({ toolName: "claim_work_item", text: JSON.stringify(payload), details: payload });
	assert.deepEqual(JSON.parse(text), payload);
	assert.match(text, /FULL-IMPLEMENTATION-CONTEXT/);
	assert.match(text, /ai_instructions/);
	assert.match(text, /relevant_memories/);
	assert.match(text, /relevant_artifacts/);
	assert.match(text, /project_custom_instructions/);
	assert.match(text, /project_agent_rules/);
	assert.match(text, /owner_agent_rules/);
});

test("full exact decision, instruction, transcript, and schema reads are never capped", () => {
	const payload = { id: "exact", body: huge("LOSSLESS-EXACT-CONTENT", 9_000) };
	for (const verb of [
		"get_task", "get_session_transcript", "preview_supersession", "get_project_instruction_rules",
		"get_personal_instructions", "get_workflow_rules", "get_database_schema", "query_database", "manage_plan", "manage_poll",
	]) {
		const text = projectModelText({ toolName: verb, text: JSON.stringify(payload), details: payload });
		assert.deepEqual(JSON.parse(text), payload, verb);
	}
});

test("create_session and read-like writes preserve their complete load-bearing responses", () => {
	const session = {
		session_id: "session-123",
		session_url: "https://app.devspec.ai/projects/project-1/sessions/session-123",
		title: "Colorful Possum · Pi",
		session_type: "agent_remote_control",
		project_custom_instructions: huge("PROJECT-PRINCIPLES", 7_000),
		project_custom_instructions_note: "Inject team principles.",
		project_agent_rules: huge("PROJECT-AGENT-RULES", 7_000),
		project_agent_rules_note: "Inject team execution mechanics.",
		owner_custom_instructions: huge("OWNER-STYLE", 7_000),
		owner_custom_instructions_note: "Inject owner chat style.",
		owner_agent_rules: huge("OWNER-AGENT-RULES", 7_000),
		owner_agent_rules_note: "Inject owner machine rules.",
	};
	const sessionText = projectModelText({ toolName: "create_session", text: JSON.stringify(session), details: session });
	assert.deepEqual(JSON.parse(sessionText), session);
	assert.match(sessionText, /session_url/);
	assert.match(sessionText, /PROJECT-PRINCIPLES/);
	assert.match(sessionText, /OWNER-AGENT-RULES/);

	for (const verb of ["claim_automation_run", "import_instruction_rules", "update_personal_instructions"]) {
		const payload = { id: `${verb}-1`, permission: "look_only", preview: huge(`${verb}-LOAD-BEARING`, 8_000) };
		const text = projectModelText({ toolName: verb, text: JSON.stringify(payload), details: payload });
		assert.deepEqual(JSON.parse(text), payload, verb);
	}
});

test("update_memory preserves version identity, proposals and exact refusal/preview data", () => {
	assert.equal(projectionFamily("update_memory"), "full");
	const payloads = [
		{ id: "memory-new", updated: "memory-old", new_version: true, previous_version_id: "memory-old", outcome: "committed", note: "Cite the new id from now on." },
		{ id: "memory-old", updated: "memory-old", new_version: false, outcome: "committed", note: "Changed in place." },
		{ updated: false, outcome: "queued_for_review", proposal_id: "proposal-1", reason: "A maintainer must accept it." },
		{ updated: false, outcome: "preview_required", receipt_id: "receipt-1", expires_at: "2026-09-24T09:00:00Z", preview: { id: "memory-old", before: huge("original words"), after: huge("proposed words") }, guidance: "Review the exact change before confirming." },
		{ updated: false, outcome: "stale_context", reason: "The memory changed.", detail: { current_version: 4, expected_version: 3 } },
	];
	for (const details of payloads) {
		const projected = projectModelText({ toolName: "update_memory", text: JSON.stringify(details), details });
		assert.deepEqual(JSON.parse(projected), details, "no version, proposal, preview or refusal field may disappear");
	}
});

test("an overlap preview on create_task or record_memory reaches the model as DevSpec rendered it, with its receipt", () => {
	// Contract 5.24.0 core.prefer-existing-records-on-overlap (item cd12cbe2): nothing was
	// saved, and the model needs the overlapping records, the guidance and the receipt_id
	// to resend with preview_ack. The block must arrive as text, never as an escaped string.
	const block = (heading: string) => [
		heading,
		"One or more existing in-force project records overlap this draft.",
		"- [DECISION] Staging is the tracking branch (memory-1 · v2) — get_memory({ id: \"memory-1\" })",
		"- [REQUIREMENT] Every change lands through a pull request (req-1 · v1) — get_requirement({ id: \"req-1\" })",
		"Nothing was saved yet. Only if this draft is genuinely distinct, resend the exact same call with preview_ack: \"receipt-9\".",
	].join("\n");
	for (const [verb, marker] of [["record_memory", "recorded"], ["create_task", "created"]] as const) {
		const formatted_block = block(`== PRE-SAVE ${verb === "create_task" ? "TASK" : "MEMORY"} OVERLAP PREVIEW ==`);
		const details = {
			[marker]: false, outcome: "preview_required", receipt_id: "receipt-9",
			cards: [{ id: "memory-1", version: 2, renderedLine: "- [DECISION] Staging is the tracking branch" }, { id: "req-1", version: 1, renderedLine: "- [REQUIREMENT] Every change lands through a pull request" }],
			formatted_block, guidance: "Nothing was saved yet. Review the overlapping project record(s) above.",
		};
		const text = projectModelText({ toolName: verb, text: JSON.stringify(details), details, args: { title: "A draft" } });
		assert.ok(text.includes(formatted_block), `${verb}: the preview block arrives verbatim, newlines kept`);
		assert.match(text, new RegExp(`${verb}: outcome=preview_required\\.`));
		assert.match(text, /"receipt_id": "receipt-9"/);
		assert.match(text, /"guidance": "Nothing was saved yet/);
		assert.match(text, new RegExp(`"${marker}": false`));
		assert.match(text, /with its 2 card\(s\)/, "the structured cards are named, not silently dropped");
		assert.doesNotMatch(text, /"renderedLine"/, "each card is shown once, in DevSpec's block");
		assert.doesNotMatch(text, /shows the stored record/, "a preview saved nothing, so no stored record is offered");
	}
	// A task created with records bearing on it shows that block the same way.
	const boundaryBlock = "== RECORDS BEARING ON THIS WORK ==\n- [REQUIREMENT] Every change lands through a pull request (req-1 · v1)";
	const created = { created: true, outcome: "committed", id: "item-3", title: "A draft", work_boundary: { cards: [{ id: "req-1", renderedLine: "x" }], formattedBlock: boundaryBlock } };
	const createdText = projectModelText({ toolName: "create_task", text: JSON.stringify(created), details: created });
	assert.ok(createdText.includes(boundaryBlock));
	assert.match(createdText, /work_boundary shown above as DevSpec sent it, with its 1 card\(s\)/);
	assert.doesNotMatch(createdText, /"formattedBlock"/);
});

test("reserve_work_items keeps what was reserved and why each item was skipped", () => {
	// Live on 2026-10-04: a Reviewed Contributor asked Pi to start suggested work. The
	// server skipped it as approval_required, but the card said only "see skipped for
	// why", so Pi could not tell the person what stopped it or which proposal to review.
	assert.equal(projectionFamily("reserve_work_items"), "ack");
	const details = {
		outcome: "committed", assignment_id: null, reserved: [], reserved_count: 0,
		skipped: [{ reason: "approval_required", proposal_id: "proposal-9", task_id: "item-9" }],
		note: "Nothing could be reserved; see skipped for why. No batch was created.",
	};
	const text = projectModelText({ toolName: "reserve_work_items", text: JSON.stringify(details), details });
	assert.match(text, /approval_required/);
	assert.match(text, /proposal-9/);
	assert.match(text, /"reserved_count": 0/);
});

test("a queued suggestion keeps its effect, revision and review route", () => {
	assert.equal(projectionFamily("create_task"), "ack");
	const details = {
		recorded: false, outcome: "queued_for_review", effect: "queued", id: "item-7", operation_id: "op-7",
		proposal_id: "proposal-7", proposal_revision: 1, review_url: "/projects/p/review?tab=proposals&key=proposal%7Cproposal-7",
		note: "Saved as suggested work for a Maintainer to review. No work was authorized and no agent was started.",
	};
	const text = projectModelText({ toolName: "create_task", text: JSON.stringify(details), details });
	for (const expected of [/outcome=queued_for_review/, /"effect": "queued"/, /"proposal_revision": 1/, /review\?tab=proposals/, /proposal-7/]) {
		assert.match(text, expected);
	}
});

test("write_project_instruction_rule acknowledgement preserves committed versus queued outcome", () => {
	for (const outcome of ["committed", "queued_for_review"]) {
		const payload = { id: `rule-${outcome}`, title: "Run typecheck before push", outcome };
		const text = projectModelText({ toolName: "write_project_instruction_rule", text: JSON.stringify(payload), details: payload });
		assert.match(text, new RegExp(`outcome=${outcome}`));
		assert.match(text, new RegExp(`"outcome": "${outcome}"`));
	}
});

test("goal reads preserve authoritative exact items, project vision, and every current goal", () => {
	const exactGoal = {
		project_id: "project-1",
		goal: { id: "goal-1", title: "Reliable workflows", description: huge("GOAL-DESCRIPTION", 4_000), progress: { total: 20, done: 5 } },
		items: Array.from({ length: 20 }, (_, index) => ({ id: `goal-item-${index + 1}`, title: `Counting item ${index + 1}`, lifecycle: "open", source: index ? "inherited" : "direct" })),
		items_page: { total_matching: 20, offset: 0, limit: 500, returned: 20, has_more: false, next_offset: null },
	};
	const exactText = projectModelText({ toolName: "get_goals", text: JSON.stringify(exactGoal), details: exactGoal });
	assert.deepEqual(JSON.parse(exactText), exactGoal);
	assert.match(exactText, /goal-item-20/);
	assert.match(exactText, /GOAL-DESCRIPTION/);

	const projectGoals = {
		project: { id: "project-1", name: "DevSpec", vision: huge("PROJECT-VISION", 5_000) },
		current_goals: Array.from({ length: 12 }, (_, index) => ({ id: `goal-${index + 1}`, title: `Goal ${index + 1}`, success_criteria: [`Criterion ${index + 1}`] })),
	};
	const projectText = projectModelText({ toolName: "get_project_goals", text: JSON.stringify(projectGoals), details: projectGoals });
	assert.deepEqual(JSON.parse(projectText), projectGoals);
	assert.match(projectText, /PROJECT-VISION/);
	assert.match(projectText, /goal-12/);
});

test("every manual follow-up step reaches the model whole, with its id and kind", () => {
	const steps = Array.from({ length: 100 }, (_, index) => ({
		id: `step-${index + 1}`,
		kind: index % 2 === 0 ? "required_step" : "note",
		description: huge(`follow-up ${index + 1}`, 2_000),
	}));
	const payload = {
		item: { id: "work-followups", title: "Bound follow-up output", lifecycle: "implemented" },
		manual_followup_steps: steps,
	};
	const text = projectModelText({ toolName: "record_implementation", text: JSON.stringify(payload), details: payload });
	const block = text.split("Manual/human follow-up (100):\n")[1]!;
	assert.deepEqual(JSON.parse(block.split("<devspec-review-data>\n")[1]!.split("\n</devspec-review-data>")[0]!), { manual_followup_steps: steps });
	assert.doesNotMatch(text, /omitted/);
});

test("DevSpec help projection keeps citeable URLs and every returned section whole", () => {
	const results = Array.from({ length: 12 }, (_, index) => ({
		doc: `Guide ${index + 1}`,
		section: `Configure workflow ${index + 1}`,
		url: `https://docs.devspec.ai/guides/workflows#section-${index + 1}`,
		category: "workflows",
		content: `${index === 0 ? "Authoritative answer: reserve the work and record implementation." : `Supporting section ${index + 1}.`}\n\n${huge(`HELP-${index}`, 2_000)}`,
	}));
	const payload = { query: "how does work complete", count: results.length, results };
	const text = projectModelText({ toolName: "devspec_help_search", text: JSON.stringify(payload), details: payload });
	assert.match(text, /Guide 1 — Configure workflow 1 \[workflows\]/);
	assert.match(text, /URL: https:\/\/docs\.devspec\.ai\/guides\/workflows#section-1/);
	for (const hit of results) assert.ok(text.includes(hit.content), `${hit.doc} is whole`);
	assert.match(text, /Guide 12 — Configure workflow 12/);
	assert.doesNotMatch(text, /omitted/);
	// No server page continues this one, so no next offset is invented.
	assert.doesNotMatch(text, /More sections/);
});

test("a later help page says where it starts, that its count is a floor, and the next offset (02526f46)", () => {
	const results = [{ doc: "Guide 9", section: "Ninth", url: "https://docs.devspec.ai/guides/nine", category: "workflows", content: "Nine." }];
	const payload = { query: "workflows", count: 1, page: { total_matching: 10, total_is_lower_bound: true, offset: 8, limit: 1, returned: 1, has_more: true, next_offset: 9 }, results };
	const text = projectModelText({ toolName: "devspec_help_search", text: JSON.stringify(payload), details: payload });
	assert.match(text, /at least 10 sections; 1 on this page from 9\./);
	assert.match(text, /call devspec_help_search again with offset 9\./);
});

test("search_resources names one offset that continues both corpora (02526f46)", () => {
	const payload = {
		documents: [{ id: "doc-1", title: "Runbook" }],
		artifacts: [{ id: "art-1", title: "ADR" }],
		pages: {
			documents: { total_matching: 1, offset: 0, limit: 1, returned: 1, has_more: false, next_offset: null },
			artifacts: { total_matching: 101, total_is_lower_bound: true, offset: 0, limit: 1, returned: 1, has_more: true, next_offset: 1 },
		},
	};
	const text = projectModelText({ toolName: "search_resources", text: JSON.stringify(payload), details: payload });
	assert.match(text, /Next page: call search_resources again with offset 1 \(matches: documents 1, artifacts 101\+\)\./);
	assert.match(text, /count marked \+ is a floor/);
});

test("a search that could not reach part of its corpus says so, and is never read as empty (0ab1054e)", () => {
	const payload = {
		documents: [],
		artifacts: [],
		counts: { documents: null, artifacts: 0 },
		incomplete: true,
		unavailable: ["documents"],
		unavailable_note: "The documents lookup failed. Do not report that no matching documents exist; search again, or say the search was incomplete.",
		pages: { artifacts: { total_matching: 0, offset: 0, limit: 20, returned: 0, has_more: false, next_offset: null } },
	};
	const text = projectModelText({ toolName: "search_resources", text: JSON.stringify(payload), details: payload });
	assert.match(text, /Incomplete: The documents lookup failed\. Do not report that no matching documents exist/);
	assert.doesNotMatch(text, /recognized empty result set/);
});

test("known-family unknown shapes fall back transparently instead of inventing empty/ack responses", () => {
	for (const [verb, payload] of [
		["search_tasks", { entries: [{ uuid: "future-item", label: "Future shape" }] }],
		["create_task", { created_entity: { uuid: "future-created" } }],
		["get_project_summary", { orientation_v2: { uuid: "future-project" } }],
	] as const) {
		const text = projectModelText({ toolName: verb, text: JSON.stringify(payload), details: payload });
		assert.match(text, /future-/);
		assert.doesNotMatch(text, /No matching entities|acknowledged|Project: \(name not returned\)/);
	}
});

test("adversarial fields are carried whole, and only list-card previews are clipped, visibly", () => {
	const noisyItems = Array.from({ length: 30 }, (_, index) => ({
		id: huge(`id-${index}`, 2_000), title: huge(`title-${index}`, 3_000), lifecycle: huge("state", 1_000),
		why: huge("why", 4_000), signals: [huge("signal", 2_000)],
	}));
	const collection = projectModelText({ toolName: "search_tasks", text: "", details: { results: noisyItems, total: 30 } });
	// Every row is a card; a card is a preview, and what it clips it marks.
	assert.equal(collection.match(/^\d+\. \[/gm)?.length, 30);
	assert.match(collection, /…/);
	assert.match(collection, /get_task\(id\)/);

	const project = projectModelText({
		toolName: "get_project_summary",
		text: "",
		details: {
			id: huge("project-id", 2_000), name: huge("project-name", 4_000),
			repos: noisyItems, database_targets: noisyItems, members: noisyItems, goals: noisyItems,
			execution: {
				branch_prefix: huge("branch", 2_000),
				protected_paths: noisyItems.map((_, index) => huge(`path-${index}`, 2_000)),
				custom_instructions: huge("principles", 9_000), agent_rules: huge("agent-rules", 9_000),
			},
			owner_agent_rules: huge("owner-rules", 9_000),
		},
	});
	const complete = JSON.parse(project.split('<devspec-project-data>\n')[1]!.split('\n</devspec-project-data>')[0]!);
	assert.deepEqual(complete.repos, noisyItems);
	assert.deepEqual(complete.members, noisyItems);
	assert.deepEqual(complete.database_targets, noisyItems);
	assert.deepEqual(complete.goals, noisyItems);
	assert.equal(complete.execution.custom_instructions, huge('principles', 9_000));
	assert.equal(complete.execution.agent_rules, huge('agent-rules', 9_000));
	assert.equal(complete.owner_agent_rules, huge('owner-rules', 9_000));
	assert.equal(complete.execution.protected_paths.length, 30);
	assert.doesNotMatch(project, /omitted/i);

	const ack = projectModelText({
		toolName: "create_task",
		text: "",
		details: {
			task: { id: huge("id", 2_000), title: huge("title", 3_000), lifecycle: huge("state", 2_000) },
		},
	});
	// The heading line shortens oversized values, visibly; the response below carries them whole.
	assert.match(ack, /^create_task: id=id: [^\n]*… title=title: [^\n]*… state=state: [^\n]*…\.$/m);
	assert.ok(ack.includes(JSON.stringify(huge("title", 3_000))));
});

test("an unknown verb's result reaches the model whole, structured or plain", () => {
	const details = { small: "kept", huge_field: huge("large", 10_000), tail: "also-kept" };
	const structured = projectModelText({ toolName: "future_server_verb", text: "", details });
	assert.deepEqual(JSON.parse(structured), details);

	const plain = projectModelText({ toolName: "future_server_verb", text: "x".repeat(9_000), details: null });
	assert.equal(plain, "x".repeat(9_000));
});

test("full details still drive review flags and work status", () => {
	const itemId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
	const memoryId = "bbbbbbbb-cccc-dddd-eeee-ffffffffffff";
	const payload = {
		claim_success: true,
		item: { id: itemId, title: "Shape lifecycle response", lifecycle: "implemented" },
		task_id: itemId,
	};
	const memory = projectedToolResult("get_memory", unwrapMcpResult(mcpJson({
		id: memoryId, title: "Billing pools", body: huge("memory body"),
		unresolved_disagreements: [{ key: `possibly_stale|memory:${memoryId}`, claimType: "possibly_stale", status: "open", issueId: null,
			subject: { type: "memory", id: memoryId, title: "Billing pools", readable: true }, counterpart: null, evidence: { reason: "The code changed" } }],
	})));
	const extracted = extractFlags("get_memory", memory.details);
	assert.equal(extracted.length, 1);
	assert.equal(extracted[0].subject, memoryId);
	assert.equal(extracted[0].kind, "review_issue");
	assert.match(extracted[0].label, /get_review_queue/);
	clearAllFlags();
	resetStatus();
	resetWorkStateForTests();
	const sessionId = "projection-test-session";
	consumeResultMechanics("get_memory", memory, { id: memoryId }, sessionId);
	assert.equal(listFlags()[0]?.subject, memoryId);
	assert.notEqual(listFlags()[0]?.scope, "legacy", "native calls isolate observations by session/project");
	const result = projectedToolResult("record_implementation", unwrapMcpResult(mcpJson(payload)));
	assert.deepEqual(extractItemRef(result), { id: itemId, title: "Shape lifecycle response" });
	const claim = projectedToolResult("claim_work_item", unwrapMcpResult(mcpJson(payload)));
	consumeResultMechanics("claim_work_item", claim, { task_id: itemId }, sessionId);
	assert.equal(getStatusSnapshot().workId, itemId);
	const supersession = projectedToolResult(
		"supersede_task",
		unwrapMcpResult(mcpJson({ committed: true, superseding_item_id: itemId, superseded_item_id: "work-older", closure: "dismissed", tense: "effective" })),
	);
	consumeResultMechanics("supersede_task", supersession, { task_id: itemId, superseded_item_id: "work-older" }, sessionId);
	assert.equal(getStatusSnapshot().workId, itemId, "a supersession is not a work-status transition");
	consumeResultMechanics("record_implementation", result, { task_id: itemId }, sessionId);
	assert.equal(getStatusSnapshot().workId, undefined);
	clearAllFlags();
	resetStatus();
});

test("Pi OpenAI completions, Codex/responses, and Google adapters serialize content, never details", () => {
	const secret = "DETAILS-MUST-NOT-ENTER-MODEL-CONTEXT";
	const context = toolContext(secret);
	const openAI = convertOpenAICompletionsMessages(model("openai-completions") as never, context as never, {} as never);
	// Codex and OpenAI Responses use this exported shared converter.
	const codex = convertResponsesMessages(model("openai-codex-responses") as never, context as never, new Set(["test"]));
	const google = convertGoogleMessages(model("google-generative-ai") as never, context as never);
	for (const [provider, wire] of [["OpenAI completions", openAI], ["OpenAI Codex", codex], ["Google", google]] as const) {
		const encoded = JSON.stringify(wire);
		assert.match(encoded, /compact visible content/, provider);
		assert.doesNotMatch(encoded, new RegExp(secret), provider);
		assert.doesNotMatch(encoded, /hidden/, provider);
	}
});

test("Pi Anthropic adapter payload hook observes content, never details", async () => {
	const secret = "ANTHROPIC-DETAILS-MUST-STAY-HIDDEN";
	let captured: unknown;
	const sentinel = new Error("captured-before-network");
	const events = streamAnthropic(model("anthropic-messages") as never, toolContext(secret) as never, {
		client: {} as never,
		onPayload(payload) {
			captured = payload;
			throw sentinel;
		},
	} as never);
	const terminal = await events.result();
	assert.equal(terminal.stopReason, "error");
	assert.match(terminal.errorMessage ?? "", /captured-before-network/);
	const wire = JSON.stringify(captured);
	assert.match(wire, /compact visible content/);
	assert.doesNotMatch(wire, new RegExp(secret));
	assert.doesNotMatch(wire, /hidden/);
});

test("a paged DevSpec list names the exact next page, and a ranked floor says so (item cc630fb8)", () => {
	const page = { total_matching: 327, offset: 0, limit: 20, returned: 2, has_more: true, next_offset: 20 };
	const payload = { memories: [{ id: "m1", title: "One" }, { id: "m2", title: "Two" }], page };
	const text = projectModelText({ toolName: "get_decisions", text: JSON.stringify(payload), details: payload });
	assert.match(text, /get_decisions: 327 results; 2 on this page\./);
	assert.match(text, /Next page: call get_decisions again with offset 20\./);
	const last = { ...payload, page: { ...page, has_more: false, next_offset: null } };
	assert.doesNotMatch(projectModelText({ toolName: "get_decisions", text: JSON.stringify(last), details: last }), /Next page/);
	const floor = { results: [{ id: "a1", title: "A" }], page: { total_matching: 200, total_is_lower_bound: true, offset: 0, limit: 1, returned: 1, has_more: true, next_offset: 1 } };
	assert.match(projectModelText({ toolName: "search_tasks", text: JSON.stringify(floor), details: floor }), /the count is a floor/);
});


/** The whole field dump a receipt ends with, parsed back. */
function receiptResponse(text: string): Record<string, unknown> {
	const dump = text.split(/DevSpec's response \([^\n]*\):\n/)[1];
	assert.ok(dump, `no response block in:\n${text}`);
	return JSON.parse(dump.split("<devspec-review-data>\n")[1]!.split("\n</devspec-review-data>")[0]!);
}

// DevSpec item 5a9eaa57: the receipt used to be built from a fixed list of field
// names, so every field the server added after that list was written was dropped
// — including ones the tool descriptions tell the model to read.
test("a write receipt passes every field the server returns through to the model", () => {
	const cases: Array<[string, Record<string, unknown>]> = [
		["update_task", {
			id: "item-1", title: "Rename the settings pages", lifecycle: "open",
			not_stored: [{ field: "goal_ids", reason: "goal_link_failed" }],
			not_stored_note: "The item was updated, but these requested fields were not stored.",
			stakeholder_context: { stakeholders: ["Dana Lee"], suggestion: "Offer a dissent comment." },
		}],
		["create_task", {
			id: "item-2", title: "New work", lifecycle: "open", outcome: "committed",
			warning: "The follow-up link could not be stored.",
			not_stored: [{ field: "assigned_to" }],
			not_stored_note: "The item was created, but these requested fields were not stored. Retry them with update_task.",
		}],
		["fail_work_item", {
			id: "item-3", title: "Broken run", lifecycle: "open",
			reservation: { member_state: "failed", assignment_id: "a-1", assignment_state: "closed" },
			next: "The item is flagged as a failed agent run and will not be reserved or claimed as it stands.",
		}],
		["record_memory", {
			id: "mem-1", title: "A decision", state: "decided", outcome: "committed",
			companion_links_recorded: [{ id: "mem-2", kind: "memory" }],
			companion_link_errors: [{ id: "doc-9", error: "not found in this project" }],
		}],
		["record_implementation", {
			item: { id: "item-4", title: "Shipped", lifecycle: "implemented" },
			descriptive_staleness_follow_through: { records: [{ id: "doc-1", title: "Setup guide" }], instruction: "Update the guide now." },
			verification_required: ["browser_test"],
			criterion_promotion: { explanation: "Waiting to deploy to Acme Preview.", done_blocker: { layer: "awaiting_delivery", label: "Waiting to deploy" }, outstanding: [{ criterion_id: "c-1" }] },
		}],
		["verify_task", {
			verified: true, task_id: "item-5", title: "Signed", lifecycle: "implemented",
			superseded_round_note: "This sign-off is for an earlier round and does not count.",
		}],
	];
	for (const [verb, payload] of cases) {
		const text = projectModelText({ toolName: verb, text: JSON.stringify(payload), details: payload });
		assert.deepEqual(receiptResponse(text), payload, verb);
	}
});

test("a field DevSpec adds later reaches the model with no Pi change", () => {
	const payload = { id: "item-9", title: "Future", lifecycle: "open", outcome: "committed", a_field_from_the_future: { says: "read me" } };
	for (const verb of ["create_task", "record_implementation", "resolve_memory_flag", "some_verb_pi_has_never_heard_of"]) {
		const text = projectModelText({ toolName: verb, text: JSON.stringify(payload), details: payload });
		assert.match(text, /a_field_from_the_future[\s\S]*read me/, verb);
	}
});

test("a receipt leaves out only empty fields and values identical to what was sent, and says which", () => {
	const intent = "Brandon asked for distinct page names because three pages shared one.";
	const payload = { id: "item-7", title: "Rename", lifecycle: "open", intent, agent_commit_sha: null, tags: [], ai_instructions: "", outcome: "committed" };
	const text = projectModelText({ toolName: "create_task", text: JSON.stringify(payload), details: payload, args: { title: "Rename", intent } });
	assert.match(text, /3 empty field\(s\) left out; left out as identical to what you sent: title, intent — get_task shows the stored record/);
	assert.deepEqual(receiptResponse(text), { id: "item-7", lifecycle: "open", outcome: "committed" });
	// A boolean or number that happens to match an argument is still shown: it is the outcome, not an echo.
	const flag = projectModelText({ toolName: "update_task", text: "", details: { id: "item-8", title: "T", lifecycle: "open", human_only: true }, args: { human_only: true } });
	assert.equal(receiptResponse(flag).human_only, true);
});

test("a list relays everything the server said beside its rows", () => {
	const payload = {
		memories: [{ id: "m1", title: "One", type: "decision", state: "decided" }],
		page: { total_matching: 1, offset: 0, limit: 20, returned: 1, has_more: false, next_offset: null },
		word_matches: 0,
		keyword_only: { reason: "project_paused", note: "Found by keywords alone while the project is paused." },
		body_omitted: "Cards only for the record text — call get_memory with an id for its full body.",
		how_to_treat_disagreements: "A disagreement is not a ruling.",
	};
	const text = projectModelText({ toolName: "search_memories", text: JSON.stringify(payload), details: payload });
	for (const phrase of ["Found by keywords alone while the project is paused.", "call get_memory with an id for its full body", "A disagreement is not a ruling.", "\"word_matches\": 0"]) {
		assert.ok(text.includes(phrase), phrase);
	}
});

test("manage_goals stays lossless so merged goals, outcomes_moved, and outcome links reach the model whole", () => {
	assert.equal(projectionFamily("manage_goals"), "full");
	assert.equal(projectionFamily("get_goals"), "full");
	assert.equal(projectionFamily("get_project_goals"), "full");
	const payload = {
		merged: true,
		outcomes_moved: 2,
		goal: {
			id: "goal-merged-1",
			title: "Unified Goals Chapter",
			chapter_summary: "Why this unified chapter matters right now.",
			outcomes: [
				{ id: "out-1", title: "First outcome", horizon: "active_now", state: "ready_to_confirm" },
				{ id: "out-2", title: "Second outcome", horizon: "up_next", state: "active" },
			],
		},
	};
	const raw = JSON.stringify(payload, null, 2);
	const text = projectModelText({ toolName: "manage_goals", text: raw, details: payload });
	assert.equal(text, raw);
});
