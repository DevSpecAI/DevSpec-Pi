import assert from "node:assert/strict";
import { test } from "node:test";
import {
	extractAssistantParts,
	extractText,
	summarizeArgs,
	summarizeResult,
	TrailBuilder,
} from "../extensions/core/trail.ts";
import { classifyDomainTool } from "../extensions/core/trail-events.ts";
import { safeTrailLabel } from "../extensions/core/trail-projection.ts";

test("summarizeArgs uses explicit, privacy-safe projections", () => {
	assert.equal(summarizeArgs("bash", { command: "npm test" }), "npm test");
	assert.equal(summarizeArgs("read", { path: "src/index.ts", offset: 3 }), "src/index.ts");
	assert.equal(summarizeArgs("unknown_tool", { path: "src/index.ts" }), undefined);
	assert.equal(summarizeArgs("read", null), undefined);
});

test("summarizeResult never copies raw output text", () => {
	const res = { content: [{ type: "text", text: "line one\nline two   with   space" }] };
	assert.equal(summarizeResult("bash", res), undefined);
	assert.equal(
		summarizeResult("search_tasks", {
			content: [{ type: "text", text: "search_tasks: 12 results; showing 7.\nprivate body" }],
		}),
		"12 results; showing 7",
	);
	assert.equal(summarizeResult("get_personal_instructions", res), undefined);
});

test("extractAssistantParts reads the text and never the model's thinking", () => {
	const msg = {
		role: "assistant",
		content: [
			{ type: "thinking", thinking: "hmm" },
			{ type: "text", text: "hello " },
			{ type: "text", text: "world" },
		],
	};
	assert.deepEqual(extractAssistantParts(msg), {
		text: "hello world",
		hasToolCalls: false,
		stopReason: null,
		errorMessage: null,
	});
});

test("extractAssistantParts flags toolCall blocks and stopReason", () => {
	const msg = {
		role: "assistant",
		stopReason: "toolUse",
		content: [
			{ type: "text", text: "looking" },
			{ type: "toolCall", id: "1", name: "bash", arguments: {} },
		],
	};
	assert.deepEqual(extractAssistantParts(msg), {
		text: "looking",
		hasToolCalls: true,
		stopReason: "toolUse",
		errorMessage: null,
	});
});

test("extractAssistantParts surfaces a terminal provider error (item e99d158b)", () => {
	const msg = {
		role: "assistant",
		stopReason: "error",
		errorMessage: "402 {\"error\":{\"message\":\"Insufficient balance\"}}",
		content: [],
	};
	assert.deepEqual(extractAssistantParts(msg), {
		text: "",
		hasToolCalls: false,
		stopReason: "error",
		errorMessage: "402 {\"error\":{\"message\":\"Insufficient balance\"}}",
	});
	// A non-string errorMessage never reaches the room.
	assert.equal(extractAssistantParts({ role: "assistant", stopReason: "error", errorMessage: 402 }).errorMessage, null);
});

test("extractText handles string and block content", () => {
	assert.equal(extractText({ content: "plain" }), "plain");
	assert.equal(extractText({ content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] }), "a\nb");
});

test("TrailBuilder keeps tool steps with their statuses, and nothing else", () => {
	const t = new TrailBuilder();
	assert.ok(t.isEmpty());
	assert.equal(t.unacknowledged(), null);
	t.toolStart("tool-1", "bash", { command: "npm test" });
	t.toolEnd("tool-1", "bash", true, { content: [{ type: "text", text: "12 passing" }] });
	t.toolStart("tool-2", "read", { path: "a.ts" }); // left open
	const events = t.events();
	assert.deepEqual(events.map((event) => [event.kind, "name" in event ? event.name : "", "status" in event ? event.status : ""]), [
		["tool", "bash", "ok"],
		["tool", "read", "running"],
	]);
	assert.ok(!JSON.stringify(events).includes("12 passing"));
	assert.ok(!t.isEmpty());
});

test("step numbers keep increasing across builders, so a later segment never reuses an earlier one's (249a7090)", async () => {
	// One piece of work, three segments: a reply split at speech, then a completion wake.
	const first = new TrailBuilder();
	first.toolStart("a-1", "bash", { command: "npm test" });
	first.toolStart("a-2", "read", { path: "a.ts" });
	const second = new TrailBuilder();
	second.toolStart("b-1", "bash", { command: "npm run lint" });
	// A /reload loads the module again; the counter lives on the process, so it keeps counting.
	const reloaded = await import(`../extensions/core/trail.ts?reload=${Date.now()}`) as typeof import("../extensions/core/trail.ts");
	const third = new reloaded.TrailBuilder();
	third.toolStart("c-1", "edit", { path: "a.ts" });
	const seqs = [...first.events(), ...second.events(), ...third.events()].map((event) => event.seq);
	assert.equal(new Set(seqs).size, 4, `distinct: ${seqs}`);
	assert.deepEqual([...seqs].sort((a, b) => a - b), seqs, `in the order the steps started: ${seqs}`);
	assert.ok(seqs.every((seq) => Number.isInteger(seq) && seq > 0 && seq <= 2_147_483_647), "DevSpec's bounded integer step number");
});

test("each update carries only the steps new or changed since DevSpec last acknowledged them (249a7090)", () => {
	let next = 100;
	const t = new TrailBuilder(() => next++);
	t.toolStart("tool-1", "bash", { command: "npm test" });
	t.toolStart("tool-2", "read", { path: "a.ts" });
	const first = t.unacknowledged()!;
	assert.deepEqual(first.events.map((event) => event.seq), [100, 101]);
	t.acknowledge(first);
	assert.equal(t.hasUnacknowledged, false);
	assert.equal(t.unacknowledged(), null, "nothing new: nothing to send");

	t.toolEnd("tool-1", "bash", true, { content: [] });
	t.toolStart("tool-3", "edit", { path: "b.ts" });
	const second = t.unacknowledged()!;
	assert.deepEqual(second.events.map((event) => [event.seq, "status" in event ? event.status : ""]), [[100, "ok"], [102, "running"]],
		"the finished step and the new one; the unchanged open read is not resent");

	// The update is lost in transit: never acknowledged, so the same steps go again, with what changed since.
	t.toolEnd("tool-3", "edit", true, { content: [] });
	const resend = t.unacknowledged()!;
	assert.deepEqual(resend.events.map((event) => [event.seq, "status" in event ? event.status : ""]), [[100, "ok"], [102, "ok"]]);

	// A step that changes while its update is in flight stays owed after the acknowledgement.
	t.toolEnd("tool-2", "read", true, { content: [] });
	const inFlight = t.unacknowledged()!;
	t.toolStart("tool-4", "bash", { command: "npm run lint" });
	t.acknowledge(inFlight);
	assert.deepEqual(t.unacknowledged()!.events.map((event) => event.seq), [103]);
	// Acknowledging an older update never un-delivers a newer version.
	t.acknowledge(first);
	assert.deepEqual(t.unacknowledged()!.events.map((event) => event.seq), [103]);
});

test("a progress update that changes nothing a step shows is not a change to resend", () => {
	const t = new TrailBuilder(() => 1);
	t.toolStart("bash-1", "bash", { command: "npm test" });
	t.toolStart("wait-1", "subagent_wait", {});
	t.acknowledge(t.unacknowledged()!);
	t.toolUpdate("bash-1", { content: [{ type: "text", text: "partial output" }] });
	assert.equal(t.hasUnacknowledged, false, "streamed tool output is not a step change");
	const fleet = { children: [{ key: "child-1", agent: "worker", status: "running" as const }], totalActive: 1, omitted: 0, observedAt: 1, summary: "1 child agent active" };
	assert.equal(t.applySubagentFleet("wait-1", fleet), true);
	t.acknowledge(t.unacknowledged()!);
	assert.equal(t.applySubagentFleet("wait-1", { ...fleet, observedAt: 2 }), false, "the same fleet again is no change");
	assert.equal(t.hasUnacknowledged, false);
});

test("a step DevSpec refused for a taken number stays owed under a new number above every one handed out (249a7090)", () => {
	let next = 10;
	let skippedThrough = 0;
	const t = new TrailBuilder(() => next++, (seq) => { skippedThrough = seq; if (seq >= next) next = seq + 1; });
	t.toolStart("tool-1", "bash", { command: "npm test" });
	t.toolStart("tool-2", "read", { path: "a.ts" });
	const update = t.unacknowledged()!;
	// DevSpec stored step 10 and refused step 11, which another step in this work already holds.
	t.acknowledge(update, [11]);
	assert.deepEqual(t.unacknowledged()!.events.map((event) => event.seq), [11], "the refused step is not acknowledged");
	assert.equal(t.renumber([11]), 1);
	assert.equal(skippedThrough, 11, "numbers up to the taken one are never handed out again");
	const resend = t.unacknowledged()!;
	assert.deepEqual(resend.events.map((event) => ["name" in event ? event.name : "", event.seq]), [["read", 12]]);
	assert.deepEqual(t.events().map((event) => event.seq), [10, 12], "every step keeps a distinct number");
	assert.equal(t.renumber([]), 0);
});

test("tool trails fail closed around private args and exact result bodies", () => {
	const secret = "NESTED_PRIVATE_SENTINEL_7f81e";
	const privateBody = `personal instructions ${secret}`;
	const t = new TrailBuilder();

	t.toolStart("private-1", "create_unknown_tool", { path: secret, nested: { token: secret } });
	t.toolEnd("private-1", "create_unknown_tool", false, {
		content: [{ type: "text", text: JSON.stringify({ status: "open", count: 1, privateBody }) }],
	});
	t.toolStart("private-2", "get_personal_instructions", { nested: { password: secret } });
	t.toolEnd("private-2", "get_personal_instructions", true, { content: [{ type: "text", text: privateBody }] });
	t.toolStart("private-3", "get_session_transcript", { session_id: "11111111-2222-3333-4444-555555555555", query: secret });
	t.toolEnd("private-3", "get_session_transcript", true, { content: [{ type: "text", text: `transcript ${secret}` }] });
	t.toolStart("private-4", "get_database_schema", {});
	t.toolEnd("private-4", "get_database_schema", true, { content: [{ type: "text", text: `schema body ${secret}` }] });

	const serialized = JSON.stringify([t.events(), t.unacknowledged()]);
	assert.ok(!serialized.includes(secret), serialized);
	assert.ok(!serialized.includes("personal instructions"), serialized);
	assert.ok(!serialized.includes("schema body"), serialized);
	assert.match(serialized, /create_unknown_tool/);
	assert.ok(!serialized.includes("status=open"), serialized);
	assert.match(serialized, /get_personal_instructions/);
	assert.match(serialized, /session_id=11111111-2222-3333-4444-555555555555/);
});

test("CLI projections distinguish positional paths from patterns and option values", () => {
	const secret = "PRIVATE_TOKEN/fragment";
	const cases: Array<[string, string]> = [
		[`rg ${secret}`, "rg …"],
		[`rg --glob=${secret} needle`, "rg …"],
		[`rg --glob ${secret} needle`, "rg …"],
		[`grep --regexp ${secret}`, "grep …"],
		[`stat --format=${secret}`, "stat"],
		[`stat --format ${secret}`, "stat"],
	];
	for (const [command, expected] of cases) {
		const summary = summarizeArgs("bash", { command });
		assert.equal(summary, expected);
		assert.ok(!summary?.includes(secret), summary);
	}
	assert.equal(summarizeArgs("bash", { command: "rg needle src/safe-file.ts" }), "rg … src/safe-file.ts");
	assert.equal(summarizeArgs("bash", { command: "grep -e needle -- src/safe-file.ts" }), "grep … src/safe-file.ts");
	assert.equal(summarizeArgs("bash", { command: "find src/safe-dir" }), "find … src/safe-dir");
	assert.equal(summarizeArgs("bash", { command: "stat src/safe-file.ts" }), "stat src/safe-file.ts");
	assert.equal(summarizeArgs("bash", { command: "npm run PRIVATE_TOKEN/fragment" }), "npm run");
	assert.equal(summarizeArgs("bash", { command: "npm run CUSTOMER_PRIVATE_*" }), "npm run");
	assert.equal(summarizeArgs("bash", { command: "CUSTOMER_PRIVATE_COMMAND --safe" }), "command");
	for (const command of [
		"stat CUSTOMER_PRIVATE_*",
		"cat CUSTOMER_PRIVATE?",
		"stat 'CUSTOMER_PRIVATE[0-9]'",
		"head $CUSTOMER_PRIVATE",
		"tail ${CUSTOMER_PRIVATE}",
		"wc '$(printf CUSTOMER_PRIVATE)'",
		"realpath '<(printf CUSTOMER_PRIVATE)'",
		"ls 'CUSTOMER_PRIVATE\\fragment'",
	]) {
		const summary = summarizeArgs("bash", { command });
		assert.ok(!summary?.includes("CUSTOMER_PRIVATE"), `${command} -> ${summary}`);
	}
});

test("web URL projections expose only the transport class", () => {
	const secret = "URL_PRIVATE_SENTINEL_28be";
	const urls = [
		`https://user:${secret}@app.example.com/password-reset/${secret}?token=${secret}#${secret}`,
		`https://${secret}.example.com/webhooks/${secret}`,
		`https://cdn.example.co.uk/signed/${secret}?signature=${secret}`,
	];
	assert.equal(summarizeArgs("fetch", { url: urls[0] }), "https request");
	assert.equal(summarizeArgs("fetch", { url: urls[1] }), "https request");
	assert.equal(summarizeArgs("fetch", { url: urls[2] }), "https request");
	for (const url of urls) {
		const summary = summarizeArgs("fetch", { url });
		assert.ok(!summary?.toLowerCase().includes(secret.toLowerCase()), summary);
		assert.ok(!summary?.includes("password-reset"), summary);
		assert.ok(!summary?.includes("webhooks"), summary);
		assert.ok(!summary?.includes("signed"), summary);
	}
	const sshUrl = `ssh://alice:${secret}@internal.example/private/${secret}`;
	assert.equal(summarizeArgs("bash", { command: `cat '${sshUrl}'` }), "cat");
	assert.equal(summarizeArgs("read", { path: sshUrl }), undefined);
	const label = safeTrailLabel(`Clone ${sshUrl}`);
	assert.equal(label, "Clone redacted URL");
	assert.ok(!label?.includes(secret), label);
	const emphasizedLabel = safeTrailLabel(`Clone _${sshUrl}`);
	assert.equal(emphasizedLabel, "Clone redacted URL");
	assert.ok(!emphasizedLabel?.includes(secret), emphasizedLabel);
});

test("common tool projections retain safe operations without credential values", () => {
	const secret = "CLI_SECRET_SENTINEL_91ad";
	const t = new TrailBuilder();
	t.toolStart("common-1", "bash", { command: `API_KEY=${secret} npm test --token ${secret}` });
	t.toolEnd("common-1", "bash", true, { content: [{ type: "text", text: `stdout ${secret}` }] });
	t.toolStart("common-2", "bash", { command: `curl -H 'Authorization: Bearer ${secret}' 'https://user:${secret}@example.com/api/items?token=${secret}'` });
	t.toolEnd("common-2", "bash", true, { content: [{ type: "text", text: secret }] });
	t.toolStart("common-3", "read", { path: "src/safe-file.ts", content: secret, nested: { api_key: secret } });
	t.toolEnd("common-3", "read", true, { content: [{ type: "text", text: secret }] });
	t.toolStart("common-4", "fetch", { url: `https://user:${secret}@example.com/docs/page?api_key=${secret}#private` });
	t.toolEnd("common-4", "fetch", true, { content: [{ type: "text", text: secret }] });
	t.toolStart("common-5", "supabase_execute_sql", { query: `select * from public.users where password = '${secret}'` });
	t.toolEnd("common-5", "supabase_execute_sql", true, { content: [{ type: "text", text: secret }] });

	const events = JSON.stringify(t.events());
	const update = JSON.stringify(t.unacknowledged());
	for (const output of [events, update]) {
		assert.ok(!output.includes(secret), output);
		assert.match(output, /npm test/);
		assert.match(output, /src\/safe-file\.ts/);
		assert.match(output, /https request/);
		assert.ok(!output.includes("example.com"), output);
		assert.ok(!output.includes("/docs/page"), output);
		assert.ok(!output.includes("user:"), output);
		assert.ok(!output.includes("api_key="), output);
		assert.match(output, /SELECT public\.users/);
	}
});

test("domain events keep identity and safe outcome but discard private bodies", () => {
	const secret = "DOMAIN_PRIVATE_SENTINEL_46c2";
	const t = new TrailBuilder();
	t.toolStart("domain-1", "create_task", {
		title: "Safe trail item",
		description: `private description ${secret}`,
		testing_notes: secret,
	});
	t.toolEnd("domain-1", "create_task", true, {
		content: [{ type: "text", text: "create_task: created Safe trail item" }],
		details: {
			task: {
				id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
				title: "Safe trail item",
				lifecycle: "open",
				description: secret,
			},
			instructions: secret,
			server_payload: secret,
		},
	});
	t.toolStart("domain-2", "claim_work_item", { task_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", force_reason: secret });
	t.toolEnd("domain-2", "claim_work_item", true, {
		content: [{ type: "text", text: "claim_work_item: claimed Safe trail item" }],
		details: {
			claim_success: true,
			task: { id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", title: "Safe trail item", state: "claimed" },
			project_agent_rules: secret,
		},
	});
	t.toolStart("domain-3", "record_criterion_verdicts", {
		task_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
		verdicts: [{ criterion_id: "criterion-safe", evidence: secret }],
	});
	t.toolEnd("domain-3", "record_criterion_verdicts", true, {
		content: [{ type: "text", text: "record_criterion_verdicts: recorded" }],
		details: { recorded: true, evidence: secret },
	});

	const events = t.events();
	const serialized = JSON.stringify([events, t.unacknowledged()]);
	assert.ok(!serialized.includes(secret), serialized);
	assert.ok(!serialized.includes("project_agent_rules"), serialized);
	assert.match(serialized, /Safe trail item/);
	assert.match(serialized, /aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/);
	assert.match(serialized, /lifecycle=open/);
	assert.match(serialized, /claim_success=true/);
	assert.match(serialized, /recorded=true/);
	assert.equal(events.filter((event) => event.kind === "domain").length, 3);
});

test("manage_plan trail keeps safe revision mechanics and discards plan bodies", () => {
	const secret = "PLAN_PRIVATE_SENTINEL_f7e1";
	const t = new TrailBuilder();
	t.toolStart("plan-1", "manage_plan", {
		action: "advance",
		plan_id: "12121212-1212-4121-8121-121212121212",
		expected_revision: 7,
		current_step_id: "14141414-1414-4141-8141-141414141414",
		steps: [{ title: secret, description: secret }],
	});
	t.toolEnd("plan-1", "manage_plan", true, {
		content: [{ type: "text", text: `authoritative snapshot ${secret}` }],
		details: {
			plan: {
				id: "12121212-1212-4121-8121-121212121212",
				title: secret,
				status: "active",
				revision: 8,
				steps: [{ title: secret }],
			},
		},
	});
	const serialized = JSON.stringify([t.events(), t.unacknowledged()]);
	assert.match(serialized, /action=advance/);
	assert.match(serialized, /plan_id=12121212-1212-4121-8121-121212121212/);
	assert.match(serialized, /expected_revision=7/);
	assert.match(serialized, /status=active/);
	assert.match(serialized, /revision=8/);
	assert.ok(!serialized.includes(secret), serialized);
});

test("manage_poll trail keeps safe revision mechanics and discards poll bodies", () => {
	const secret = "POLL_PRIVATE_SENTINEL_c3a9";
	const t = new TrailBuilder();
	t.toolStart("poll-1", "manage_poll", {
		action: "create",
		poll_id: "32323232-3232-4323-8323-323232323232",
		expected_revision: 3,
		question: secret,
		options: [secret, "other"],
	});
	t.toolEnd("poll-1", "manage_poll", true, {
		content: [{ type: "text", text: `authoritative snapshot ${secret}` }],
		details: {
			poll: {
				id: "32323232-3232-4323-8323-323232323232",
				question: secret,
				status: "active",
				revision: 4,
			},
		},
	});
	const serialized = JSON.stringify([t.events(), t.unacknowledged()]);
	assert.match(serialized, /action=create/);
	assert.match(serialized, /poll_id=32323232-3232-4323-8323-323232323232/);
	assert.match(serialized, /expected_revision=3/);
	assert.match(serialized, /status=active/);
	assert.match(serialized, /revision=4/);
	assert.ok(!serialized.includes(secret), serialized);
});

test("manage_directed_question trail keeps mechanics and discards prompt/options", () => {
	const secret = "QUESTION_PRIVATE_SENTINEL_81c2";
	const t = new TrailBuilder();
	t.toolStart("question-1", "manage_directed_question", {
		action: "cancel",
		question_id: "21212121-2121-4121-8121-212121212121",
		expected_revision: 2,
		prompt: secret,
		options: [secret],
	});
	t.toolEnd("question-1", "manage_directed_question", true, {
		content: [{ type: "text", text: secret }],
		details: { question: { status: "cancelled", revision: 3, prompt: secret } },
	});
	const serialized = JSON.stringify([t.events(), t.unacknowledged()]);
	assert.match(serialized, /action=cancel/);
	assert.match(serialized, /question_id=21212121-2121-4121-8121-212121212121/);
	assert.match(serialized, /expected_revision=2/);
	assert.match(serialized, /status=cancelled/);
	assert.match(serialized, /revision=3/);
	assert.ok(!serialized.includes(secret), serialized);
});

test("realistic domain wrappers preserve safe lifecycle outcomes and markdown-safe labels", () => {
	const secret = "TITLE_URL_SENTINEL_5bc9";
	const t = new TrailBuilder();
	t.toolStart("wrapper-1", "create_task", { title: "unsafe `trail` **title** [link]" });
	t.toolEnd("wrapper-1", "create_task", true, {
		content: [{ type: "text", text: "create_task: created" }],
		details: {
			item: {
				id: "11111111-2222-3333-4444-555555555555",
				title: "unsafe `trail` **title** [link]",
				lifecycle: "staged",
			},
		},
	});
	t.toolStart("wrapper-2", "update_task", { task_id: "22222222-3333-4444-5555-666666666666" });
	t.toolEnd("wrapper-2", "update_task", true, {
		content: [{ type: "text", text: "update_task: updated" }],
		details: {
			task: {
				id: "22222222-3333-4444-5555-666666666666",
				title: `Reset https://${secret}.example.com/password-reset/${secret}`,
				lifecycle: "in_progress",
			},
		},
	});
	t.toolStart("wrapper-3", "update_resource", { resource_id: "33333333-4444-5555-6666-777777777777" });
	t.toolEnd("wrapper-3", "update_resource", true, {
		content: [{ type: "text", text: "update_resource: updated" }],
		details: {
			resource: {
				id: "33333333-4444-5555-6666-777777777777",
				title: "Deferred resource",
				status: "deferred",
			},
		},
	});
	t.toolStart("wrapper-4", "record_memory", { title: "Dismissed memory" });
	t.toolEnd("wrapper-4", "record_memory", true, {
		content: [{ type: "text", text: "record_memory: recorded" }],
		details: {
			memory: {
				id: "44444444-5555-6666-7777-888888888888",
				title: "Dismissed memory",
				state: "dismissed",
			},
			recorded: true,
		},
	});
	t.toolStart("wrapper-5", "record_implementation", { task_id: "55555555-6666-7777-8888-999999999999" });
	t.toolEnd("wrapper-5", "record_implementation", true, {
		content: [{ type: "text", text: "record_implementation: recorded" }],
		details: {
			item: {
				task: {
					id: "55555555-6666-7777-8888-999999999999",
					title: "Implemented item",
					lifecycle: "implemented",
				},
			},
			implementation_recorded: true,
		},
	});

	const events = t.events();
	const serialized = JSON.stringify([events, t.unacknowledged()]);
	assert.ok(!serialized.includes(secret), serialized);
	assert.ok(!serialized.includes("password-reset"), serialized);
	assert.match(serialized, /unsafe trail title link/);
	assert.match(serialized, /Reset https request/);
	assert.match(serialized, /lifecycle=staged/);
	assert.match(serialized, /lifecycle=in_progress/);
	assert.match(serialized, /status=deferred/);
	assert.match(serialized, /state=dismissed/);
	assert.match(serialized, /implementation_recorded=true/);
	assert.match(serialized, /55555555-6666-7777-8888-999999999999/);
});

test("a queued write is not reported in the trail as one that landed (689d44cb)", () => {
	// A queued supersession has not superseded anything, and a memory nobody has
	// accepted yet has not been recorded: both read "proposed".
	const t = new TrailBuilder();
	t.toolStart("tool-1", "record_memory", { title: "Two-pool billing" });
	t.toolEnd("tool-1", "record_memory", true, {
		content: [{ type: "text", text: JSON.stringify({
			recorded: false,
			outcome: "queued_for_review",
			proposal_id: "prop-9",
			title: "Two-pool billing",
		}) }],
	});
	t.toolStart("tool-2", "supersede_task", { task_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", superseded_item_id: "bbbbbbbb-cccc-dddd-eeee-ffffffffffff" });
	t.toolEnd("tool-2", "supersede_task", true, {
		content: [{ type: "text", text: JSON.stringify({
			committed: false,
			outcome: "queued_for_review",
			proposal_id: "prop-10",
			superseding_item_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
			would_close: { id: "bbbbbbbb-cccc-dddd-eeee-ffffffffffff", title: "Older item", current_lifecycle: "open" },
		}) }],
	});
	t.toolStart("tool-3", "record_memory", { title: "Committed one" });
	t.toolEnd("tool-3", "record_memory", true, {
		content: [{ type: "text", text: JSON.stringify({ outcome: "committed", id: "11111111-2222-3333-4444-555555555555" }) }],
	});

	const actions = t.events()
		.filter((event): event is Extract<typeof event, { kind: "domain" }> => event.kind === "domain")
		.map((event) => event.action);
	assert.deepEqual(actions, ["proposed", "proposed", "recorded"]);
});

test("TrailBuilder.events emits increasing seqs and classifies domain tools", () => {
	assert.deepEqual(classifyDomainTool("create_task"), {
		domain: "task",
		action: "created",
	});
	assert.deepEqual(classifyDomainTool("supersede_task"), {
		domain: "task",
		action: "superseded",
	});
	assert.equal(classifyDomainTool("preview_supersession"), null);
	assert.equal(classifyDomainTool("resolve_task_conflict"), null);
	assert.equal(classifyDomainTool("devspec", { verb: "record_memory" }), null);
	assert.equal(classifyDomainTool("bash"), null);

	const t = new TrailBuilder();
	t.toolStart("tool-1", "create_task", { title: "Trail UI" });
	t.toolEnd("tool-1", "create_task", true, {
		content: [{ type: "text", text: JSON.stringify({ id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", title: "Trail UI" }) }],
	});
	t.toolStart("tool-2", "bash", { command: "npm test" });
	const events = t.events();
	assert.equal(events.some((ev) => ev.kind === "thinking"), false);
	assert.equal(events[0]?.kind, "domain");
	assert.ok(events[1]!.seq > events[0]!.seq);
	if (events[0]?.kind === "domain") {
		assert.equal(events[0].domain, "task");
		assert.equal(events[0].status, "ok");
		assert.equal(events[0].title, "Trail UI");
		assert.equal(typeof events[0].durationMs, "number");
	}
	assert.equal(events[1]?.kind, "tool");
	if (events[1]?.kind === "tool") {
		assert.equal(events[1].status, "running");
		assert.equal(events[1].name, "bash");
		assert.equal(events[1].correlationId, "tool-2");
		assert.ok(events[1].occurredAt);
	}
});

test("live fleet snapshots enrich an open subagent wait and never leave terminal children spinning", () => {
	const t = new TrailBuilder();
	t.toolStart("wait-1", "subagent_wait", {});
	assert.equal(t.applySubagentFleet("wait-1", {
		children: [{ key: "child-1", agent: "worker", status: "running", model: "gpt-5.6-sol", thinking: "high", durationMs: 2_000 }],
		totalActive: 1,
		omitted: 0,
		observedAt: Date.now(),
		summary: "1 child agent active",
	}), true);
	let event = t.events()[0];
	assert.equal(event?.kind, "subagent");
	if (event?.kind === "subagent") {
		assert.equal(event.status, "running");
		assert.equal(event.summary, "1 child agent active");
		assert.equal(event.children[0]?.agent, "worker");
	}

	// pi-subagents' wait update currently has text only and details.results=[];
	// that empty structured projection must not erase the public fleet snapshot.
	t.toolUpdate("wait-1", { details: { mode: "management", results: [] } });
	event = t.events()[0];
	assert.equal(event?.kind === "subagent" ? event.children.length : -1, 1);

	// Terminal completion details are a separate public contract. Preserve the
	// child outcome without copying its run id or artifact paths.
	t.toolEnd("wait-1", "subagent_wait", true, {
		details: {
			mode: "management",
			results: [],
			completions: [{
				runId: "private-run-id",
				state: "complete",
				results: [{ agent: "worker", success: true, model: "gpt-5.6-sol", artifactPaths: { output: "/private/output" } }],
			}],
		},
	});
	event = t.events()[0];
	assert.equal(event?.kind, "subagent");
	if (event?.kind === "subagent") {
		assert.equal(event.status, "ok");
		assert.equal(event.children[0]?.status, "completed");
		assert.equal(event.children[0]?.agent, "worker");
		assert.equal(event.correlationId, undefined);
		assert.ok(!JSON.stringify(event).includes("private-run-id"));
		assert.ok(!JSON.stringify(event).includes("/private/output"));
	}
	assert.equal(t.applySubagentFleet("wait-1", {
		children: [{ key: "child-1", agent: "worker", status: "running" }],
		totalActive: 1,
		omitted: 0,
		observedAt: Date.now(),
	}), false, "a late RPC reply cannot reopen a terminal wait");

	const noTerminalProjection = new TrailBuilder();
	noTerminalProjection.toolStart("wait-2", "subagent_wait", {});
	noTerminalProjection.applySubagentFleet("wait-2", {
		children: [{ key: "child-1", agent: "worker", status: "running" }],
		totalActive: 1,
		omitted: 0,
		observedAt: Date.now(),
	});
	noTerminalProjection.toolEnd("wait-2", "subagent_wait", true, { details: { mode: "management", results: [] } });
	const cleared = noTerminalProjection.events()[0];
	assert.equal(cleared?.kind === "subagent" ? cleared.children.length : -1, 0);
});

test("structured Activity excludes assistant speech and captures nested subagents", () => {
	const t = new TrailBuilder();
	t.toolStart("sub-1", "subagent", { workflowScript: "review two lanes" });
	const secret = "SUBAGENT_PRIVATE_SENTINEL_74bc";
	t.toolUpdate("sub-1", {
		details: {
			progress: [
				{ index: 0, agent: "contracts", status: "running", model: "gpt-5.6-sol", thinking: "high", lastActivityAt: Date.now(), durationMs: 1200, summary: secret },
				{ index: 1, agent: "budgets", status: "completed", model: "gpt-5.6-sol", thinking: "high", durationMs: 900, output: secret },
			],
			workflowOutput: secret,
		},
	});
	const events = t.events();
	assert.ok(!JSON.stringify(events).includes(secret));
	assert.equal(events.some((event) => event.kind === "text"), false);
	assert.equal(events.some((event) => event.kind === "thinking"), false);
	assert.equal(events[0]?.kind, "subagent");
	if (events[0]?.kind === "subagent") {
		assert.equal(events[0].children.length, 2);
		assert.equal(events[0].children[0]?.model, "gpt-5.6-sol");
		assert.equal(events[0].children[0]?.agent, "contracts");
		assert.equal(events[0].summary, "1 of 2 agents active");
	}
});

test("manage_goals trail projections expose safe action/ids and status without leaking goal or outcome prose", () => {
	const goalId = "74000000-0000-4000-8000-000000000010";
	const outcomeId = "74000000-0000-4000-8000-000000000011";
	const secret = "GOAL_CHAPTER_SUMMARY_PRIVATE_SENTINEL";
	assert.equal(
		summarizeArgs("manage_goals", {
			action: "confirm_outcome",
			goal_id: goalId,
			outcome_id: outcomeId,
			title: secret,
		}),
		`action=confirm_outcome; goal_id=${goalId}; outcome_id=${outcomeId}`,
	);
	const mergedSummary = summarizeResult("manage_goals", {
		details: {
			merged: true,
			outcomes_moved: 3,
			goal: { id: goalId, status: "active", chapter_summary: secret },
		},
	});
	assert.equal(mergedSummary, "status=active; outcomes_moved=3");
	assert.ok(!String(mergedSummary).includes(secret));
});
