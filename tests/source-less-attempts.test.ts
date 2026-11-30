/**
 * A background run's Activity must land on its own work (DevSpec item 249a7090).
 * post_session_message has no field naming a background attempt, so DevSpec files
 * such an update on the connection's newest source-less attempt; the gate keeps
 * an older run from sending once newer source-less work opens, and makes the
 * newer work wait for the older run's updates already in flight.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { SourceLessAttemptGate } from "../extensions/core/source-less-attempts.ts";

function deferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((r) => { resolve = r; });
	return { promise, resolve };
}

test("only the newest source-less work may start an update; older work stops the moment newer work opens", () => {
	const gate = new SourceLessAttemptGate();
	assert.equal(gate.isCurrent(undefined), false, "work that never opened an attempt has nowhere to send");
	const notice = gate.open().generation;
	assert.equal(gate.isCurrent(notice), true);
	let sent = 0;
	assert.ok(gate.run(notice, async () => { sent += 1; }));
	const check = gate.open().generation;
	assert.equal(gate.isCurrent(notice), false);
	assert.equal(gate.run(notice, async () => { sent += 1; }), null, "the notice's later update is not started");
	assert.ok(gate.run(check, async () => { sent += 1; }));
	assert.equal(sent, 2);
});

test("newer work opens only after the older work's updates in flight have settled, failed ones included", async () => {
	const gate = new SourceLessAttemptGate();
	const older = gate.open().generation;
	const landing = deferred();
	const failing = deferred();
	void gate.run(older, () => landing.promise);
	void gate.run(older, () => failing.promise.then(() => { throw new Error("socket hang up"); }))?.catch(() => {});
	let opened = false;
	const opening = gate.open();
	void opening.settled.then(() => { opened = true; });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(opened, false);
	landing.resolve();
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(opened, false, "still one in flight");
	failing.resolve();
	await opening.settled;
	assert.equal(opened, true);
	// Nothing in flight: the next opening has nothing to wait for.
	let next = false;
	void gate.open().settled.then(() => { next = true; });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(next, true);
});
