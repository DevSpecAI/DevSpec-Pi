/**
 * DevSpec Pi — Activity steps for one segment of work (pure, unit-tested).
 *
 * Built from pi's tool events and sent mechanically as `phase: "trail"`
 * updates (zero tokens). Each step carries a number (`seq`) that DevSpec keys
 * it by within the piece of work, replacing a step when the same number
 * arrives again, and keeping every step an update leaves out. So an update
 * carries only the steps that are new or have changed since the last update
 * DevSpec acknowledged (DevSpec item 249a7090): the final answer carries none.
 * No model thinking, assistant speech or text rendering is kept or sent.
 */

import {
	classifyDomainTool,
	domainAction,
	domainIdentity,
	writeOutcomeFromResult,
	type DomainTrailEvent,
	type SubagentTrailChild,
	type SubagentTrailEvent,
	type TrailEvent,
	type ToolTrailEvent,
	type TrailWriteOutcome,
} from "./trail-events.ts";
import { projectTrailArgs, projectTrailResult, safeTrailLabel } from "./trail-projection.ts";
import type { SubagentFleetSnapshot } from "./subagent-fleet.ts";
import { keptOutOfWorkTrail } from "./run-voice.ts";

/**
 * Step numbers come from one counter for the whole Pi process, so they are
 * unique and keep increasing across every segment of the same piece of work: a
 * reply split at a spoken message, a completion wake continuing parked work, and
 * the next command on the same connection all keep counting up. Restarting at 1
 * per segment let a later segment overwrite an earlier one's steps, because
 * DevSpec replaces a step that arrives again under the same number. The counter
 * sits on the process global object (decision cfe12ea7), so a /reload of this
 * extension cannot restart it either. Gaps are harmless: DevSpec only orders by it.
 */
const TRAIL_SEQ_KEY = Symbol.for("devspec.pi.trail-seq.v1");

function trailSeqStore(): { last: number } {
	const root = globalThis as typeof globalThis & { [TRAIL_SEQ_KEY]?: { last: number } };
	return root[TRAIL_SEQ_KEY] ??= { last: 0 };
}

export function nextTrailSeq(): number {
	const store = trailSeqStore();
	store.last += 1;
	return store.last;
}

/** DevSpec says `seq` is already taken in a piece of work: never hand that number, or any lower one, out again. */
export function skipTrailSeqsThrough(seq: number): void {
	const store = trailSeqStore();
	if (Number.isInteger(seq) && seq > store.last) store.last = seq;
}

/**
 * The steps one update carries, with the version of each it carries, so that
 * acknowledging the update marks exactly those versions as delivered. A step
 * that changed again while the update was in flight stays owed.
 */
export interface TrailUpdate {
	readonly events: TrailEvent[];
	readonly versions: ReadonlyArray<readonly [seq: number, version: number]>;
}

/** One step: a tool call, a DevSpec write, or a subagent fleet. */
interface TrailEntry {
	seq: number;
	/** Bumped on every change; compared with the version DevSpec last acknowledged. */
	version: number;
	line: ToolLine;
}

interface ToolLine {
	toolCallId: string;
	name: string;
	argsSummary?: string;
	identity: { id?: string; title?: string };
	open: boolean;
	ok?: boolean;
	resultSummary?: string;
	/** Public disposition selected from explicit receipt fields, never inferred from prose. */
	writeOutcome?: TrailWriteOutcome;
	subagentChildren?: SubagentTrailChild[];
	subagentSummary?: string;
	startedAt: number;
	startedAtIso: string;
	completedAtIso?: string;
	durationMs?: number;
}

/** Privacy-safe one-line metadata selected for a known tool's arguments. */
export function summarizeArgs(name: string, args: unknown): string | undefined {
	return projectTrailArgs(name, args);
}

/** Privacy-safe outcome metadata selected for a known tool's result. */
export function summarizeResult(name: string, result: unknown): string | undefined {
	return projectTrailResult(name, result);
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function toolDetails(value: unknown): Record<string, unknown> | null {
	const record = asRecord(value);
	return asRecord(record?.details) ?? record;
}

function statusForChild(value: unknown): SubagentTrailChild["status"] {
	if (value === "running" || value === "completed" || value === "failed" || value === "pending" || value === "detached" || value === "stopped" || value === "paused") return value;
	if (value === "complete") return "completed";
	return "pending";
}

function isoFromMs(value: unknown): string | undefined {
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? new Date(value).toISOString()
		: undefined;
}

function safeChildField(value: unknown, maxChars = 80): string | undefined {
	const label = safeTrailLabel(value, maxChars);
	return label && /^[A-Za-z0-9 ._:/@+-]+$/.test(label) ? label : undefined;
}

function safeThinkingLevel(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	return new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max", "inherit"]).has(value)
		? value
		: undefined;
}

function subagentChildren(value: unknown): SubagentTrailChild[] {
	const details = toolDetails(value);
	if (!details) return [];
	const progress = Array.isArray(details.progress) ? details.progress : [];
	if (progress.length > 0) {
		return progress.slice(0, 24).flatMap((raw, index) => {
			const item = asRecord(raw);
			if (!item) return [];
			const agent = safeChildField(item.agent) ?? `Agent ${index + 1}`;
			const model = safeChildField(item.model, 120);
			const thinking = safeThinkingLevel(item.thinking);
			return [{
				key: typeof item.index === "number" ? String(item.index) : String(index),
				agent,
				status: statusForChild(item.status),
				...(model ? { model } : {}),
				...(thinking ? { thinking } : {}),
				...(isoFromMs(item.lastActivityAt) ? { lastActivityAt: isoFromMs(item.lastActivityAt) } : {}),
				...(typeof item.durationMs === "number" ? { durationMs: item.durationMs } : {}),
			} satisfies SubagentTrailChild];
		});
	}
	const completions = Array.isArray(details.completions) ? details.completions : [];
	if (completions.length > 0) {
		let childIndex = 0;
		return completions.slice(0, 24).flatMap((rawCompletion) => {
			const completion = asRecord(rawCompletion);
			if (!completion) return [];
			const results = Array.isArray(completion.results) ? completion.results : [];
			const candidates = results.length > 0 ? results : [completion];
			return candidates.flatMap((rawChild) => {
				const child = asRecord(rawChild);
				const agent = safeChildField(child?.agent);
				if (!child || !agent) return [];
				const rawState = child.success === false
					? "failed"
					: child.success === true
						? "completed"
						: completion.state;
				const status = statusForChild(rawState) === "pending" ? "completed" : statusForChild(rawState);
				const model = safeChildField(child.model, 120);
				return [{
					// Do not reuse completion.runId: terminal identity remains local to
					// pi-subagents. Order is enough inside this one terminal snapshot.
					key: `completed-${childIndex++}`,
					agent,
					status,
					...(model ? { model } : {}),
				} satisfies SubagentTrailChild];
			});
		});
	}
	const graph = asRecord(details.workflowGraph);
	const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
	return nodes.slice(0, 24).flatMap((raw, index) => {
		const item = asRecord(raw);
		if (!item) return [];
		const agent = safeChildField(item.agent) ?? safeChildField(item.label) ?? `Agent ${index + 1}`;
		const model = safeChildField(item.model, 120);
		const thinking = safeThinkingLevel(item.thinking);
		return [{
			key: String(index),
			agent,
			status: statusForChild(item.status),
			...(model ? { model } : {}),
			...(thinking ? { thinking } : {}),
			...(typeof item.durationMs === "number" ? { durationMs: item.durationMs } : {}),
		} satisfies SubagentTrailChild];
	});
}

/** Extract text, tool-call presence, stopReason and any provider errorMessage
 * from an assistant message. Model thinking is never read (decision 0c496777).
 * A terminally failed provider call lands as stopReason "error" + errorMessage
 * (item e99d158b) — never speech. */
export function extractAssistantParts(message: unknown): {
	text: string;
	hasToolCalls: boolean;
	stopReason: string | null;
	errorMessage: string | null;
} {
	const m = message as { content?: unknown; stopReason?: unknown; errorMessage?: unknown } | null;
	const blocks = Array.isArray(m?.content) ? (m.content as Array<Record<string, unknown>>) : [];
	let text = "";
	let hasToolCalls = false;
	for (const b of blocks) {
		if (b?.type === "text" && typeof b.text === "string") text += b.text;
		if (b?.type === "toolCall") hasToolCalls = true;
	}
	const stopReason = typeof m?.stopReason === "string" ? m.stopReason : null;
	const errorMessage = typeof m?.errorMessage === "string" ? m.errorMessage : null;
	return { text, hasToolCalls, stopReason, errorMessage };
}

/** Extract plain text from any message (user prompts included). */
export function extractText(message: unknown): string {
	const m = message as { content?: unknown } | null;
	if (typeof m?.content === "string") return m.content;
	const blocks = Array.isArray(m?.content) ? (m.content as Array<Record<string, unknown>>) : [];
	return blocks
		.filter((b) => b?.type === "text" && typeof b.text === "string")
		.map((b) => b.text as string)
		.join("\n");
}

/**
 * One segment's steps, in the order they started, each with its own number
 * (`nextTrailSeq`) and a version bumped whenever it changes. `unacknowledged()`
 * is what the next update carries; `acknowledge()` records what DevSpec stored.
 */
export class TrailBuilder {
	private entries: TrailEntry[] = [];
	private version = 0;
	/** The version of each step DevSpec has acknowledged, by step number. */
	private readonly acknowledged = new Map<number, number>();

	private readonly allocateSeq: () => number;
	private readonly skipSeqsThrough: (seq: number) => void;

	constructor(allocateSeq: () => number = nextTrailSeq, skipSeqsThrough: (seq: number) => void = skipTrailSeqsThrough) {
		this.allocateSeq = allocateSeq;
		this.skipSeqsThrough = skipSeqsThrough;
	}

	private changed(entry: TrailEntry): void {
		entry.version = ++this.version;
	}

	/** False when the call is DevSpec's own follow-up and so never enters a trail (da5cfae5). */
	toolStart(toolCallId: string, name: string, args?: unknown): boolean {
		if (keptOutOfWorkTrail(name)) return false;
		const startedAt = Date.now();
		this.entries.push({
			seq: this.allocateSeq(),
			version: ++this.version,
			line: {
				toolCallId,
				name,
				argsSummary: summarizeArgs(name, args),
				identity: domainIdentity(name, args),
				open: true,
				startedAt,
				startedAtIso: new Date(startedAt).toISOString(),
			},
		});
		return true;
	}

	toolUpdate(toolCallId: string, partialResult: unknown): void {
		for (let i = this.entries.length - 1; i >= 0; i--) {
			const e = this.entries[i];
			if (e.line.toolCallId === toolCallId) {
				if (e.line.name === "subagent" || e.line.name === "subagent_wait") {
					const children = subagentChildren(partialResult);
					// subagent_wait currently streams human-readable status with an
					// empty details projection. Do not erase the independently sourced
					// public fleet snapshot on every textual progress update. A progress
					// update that changes nothing the step shows is not a change.
					if (children.length > 0 && (!sameChildren(e.line.subagentChildren, children) || e.line.subagentSummary !== undefined)) {
						e.line.subagentChildren = children;
						e.line.subagentSummary = undefined;
						this.changed(e);
					}
				}
				return;
			}
		}
	}

	/** Overlay pi-subagents' public active-fleet projection onto an open wait. */
	applySubagentFleet(toolCallId: string, snapshot: SubagentFleetSnapshot): boolean {
		for (let i = this.entries.length - 1; i >= 0; i--) {
			const e = this.entries[i];
			if (e.line.toolCallId !== toolCallId) continue;
			if (!e.line.open || e.line.name !== "subagent_wait") return false;
			if (sameChildren(e.line.subagentChildren, snapshot.children) && e.line.subagentSummary === snapshot.summary) return false;
			e.line.subagentChildren = snapshot.children;
			e.line.subagentSummary = snapshot.summary;
			this.changed(e);
			return true;
		}
		return false;
	}

	toolEnd(toolCallId: string, name: string, ok: boolean, result?: unknown): void {
		for (let i = this.entries.length - 1; i >= 0; i--) {
			const e = this.entries[i];
			if (e.line.open && (e.line.toolCallId === toolCallId || e.line.name === name)) {
				const completedAt = Date.now();
				e.line.open = false;
				const domain = classifyDomainTool(name);
				e.line.writeOutcome = domain ? (ok ? writeOutcomeFromResult(result) : "failed") : undefined;
				e.line.ok = ok && e.line.writeOutcome !== "failed";
				// Reuse only the already-safe start identity as an argument fallback.
				// An empty completed receipt is distinct from a still-running call.
				const resultIdentity = domainIdentity(name, e.line.identity, result ?? {});
				e.line.identity = {
					id: e.line.ok ? resultIdentity.id : undefined,
					title: resultIdentity.title ?? e.line.identity.title,
				};
				const resultSummary = summarizeResult(name, result);
				e.line.resultSummary = e.line.writeOutcome
					? [`outcome=${e.line.writeOutcome}`, resultSummary].filter(Boolean).join("; ")
					: resultSummary;
				if (name === "subagent" || name === "subagent_wait") {
					const children = subagentChildren(result);
					// A terminal tool result owns the terminal child projection. Clear
					// a prior active-only fleet snapshot when it provides no structured
					// children so a finished wait never leaves a child spinning.
					e.line.subagentChildren = children;
					e.line.subagentSummary = undefined;
				}
				e.line.durationMs = Math.max(0, completedAt - e.line.startedAt);
				e.line.completedAtIso = new Date(completedAt).toISOString();
				this.changed(e);
				return;
			}
		}
	}

	isEmpty(): boolean {
		return this.entries.length === 0;
	}

	/** Every step of the segment, in order. Assistant speech and thinking are never steps. */
	events(): TrailEvent[] {
		return this.entries.map(projectEntry);
	}

	/** True while a step is new or has changed since DevSpec last acknowledged it. */
	get hasUnacknowledged(): boolean {
		return this.entries.some((e) => e.version > (this.acknowledged.get(e.seq) ?? 0));
	}

	/** How many steps the next update would carry. */
	get unacknowledgedCount(): number {
		return this.entries.filter((e) => e.version > (this.acknowledged.get(e.seq) ?? 0)).length;
	}

	/**
	 * The next update: only the steps that are new or have changed since the last
	 * update DevSpec acknowledged, in order. A step whose update was never
	 * acknowledged (a timeout, a lost response) is still here. Null when nothing is owed.
	 */
	unacknowledged(): TrailUpdate | null {
		const owed = this.entries.filter((e) => e.version > (this.acknowledged.get(e.seq) ?? 0));
		if (owed.length === 0) return null;
		return { events: owed.map(projectEntry), versions: owed.map((e) => [e.seq, e.version] as const) };
	}

	/**
	 * DevSpec stored this update: the versions it carried are delivered, except
	 * the step numbers it says it refused (`refused`), which stay owed.
	 */
	acknowledge(update: TrailUpdate, refused: readonly number[] = []): void {
		const notStored = new Set(refused);
		for (const [seq, version] of update.versions) {
			if (notStored.has(seq)) continue;
			if (version > (this.acknowledged.get(seq) ?? 0)) this.acknowledged.set(seq, version);
		}
	}

	/**
	 * DevSpec refused these step numbers because each already belongs to a
	 * different step in this work (`step_conflicts`). Give each of those steps a
	 * new number above every number handed out so far and above the refused
	 * ones, so it is owed again and goes with the next update. A renumbered step
	 * can be refused again only if its new number is also taken, and a piece of
	 * work holds finitely many steps, so this always ends. Returns how many steps
	 * were renumbered.
	 */
	renumber(refused: readonly number[]): number {
		if (refused.length === 0) return 0;
		this.skipSeqsThrough(Math.max(...refused));
		const taken = new Set(refused);
		let renumbered = 0;
		for (const entry of this.entries) {
			if (!taken.has(entry.seq)) continue;
			entry.seq = this.allocateSeq();
			this.changed(entry);
			renumbered += 1;
		}
		return renumbered;
	}
}

function sameChildren(a: SubagentTrailChild[] | undefined, b: SubagentTrailChild[]): boolean {
	return JSON.stringify(a ?? []) === JSON.stringify(b);
}

function projectEntry(e: TrailEntry): TrailEvent {
	const status = e.line.open ? "running" : e.line.ok ? "ok" : "error";
	const timing = {
		occurredAt: e.line.startedAtIso,
		...(e.line.completedAtIso ? { completedAt: e.line.completedAtIso } : {}),
	};
	if (e.line.name === "subagent" || e.line.name === "subagent_wait") {
		const children = e.line.subagentChildren ?? [];
		const running = children.filter((child) => child.status === "running").length;
		const ev: SubagentTrailEvent = {
			seq: e.seq,
			kind: "subagent",
			name: e.line.name,
			status,
			children,
			...timing,
			...(e.line.subagentSummary
				? { summary: e.line.subagentSummary }
				: children.length > 0
					? { summary: running > 0 ? `${running} of ${children.length} agents active` : `${children.length} agents` }
					: {}),
			...(e.line.durationMs != null ? { durationMs: e.line.durationMs } : {}),
		};
		return ev;
	}
	const domain = classifyDomainTool(e.line.name);
	if (domain) {
		const ident = e.line.identity;
		const ev: DomainTrailEvent = {
			seq: e.seq,
			kind: "domain",
			correlationId: e.line.toolCallId,
			domain: domain.domain,
			action: domainAction(domain, e.line.writeOutcome),
			name: e.line.name,
			status,
			...timing,
		};
		if (ident.title) ev.title = ident.title;
		if (ident.id) ev.id = ident.id;
		if (!e.line.open && e.line.resultSummary) ev.result = e.line.resultSummary;
		if (e.line.durationMs != null) ev.durationMs = e.line.durationMs;
		return ev;
	}
	const ev: ToolTrailEvent = {
		seq: e.seq,
		kind: "tool",
		correlationId: e.line.toolCallId,
		name: e.line.name,
		status,
		...timing,
	};
	if (e.line.argsSummary) ev.args = e.line.argsSummary;
	if (!e.line.open && e.line.resultSummary) ev.result = e.line.resultSummary;
	if (e.line.durationMs != null) ev.durationMs = e.line.durationMs;
	return ev;
}
