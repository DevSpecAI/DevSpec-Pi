/**
 * Keeps a background run's Activity on its own work (DevSpec item 249a7090).
 *
 * A notice, check job or automation run works on a source-less attempt that
 * Pi opens with report_pickup. post_session_message has no field that names
 * that attempt on an Activity update: its `attempt_id` is accepted only with an
 * interaction or dismissal identity (DevSpecV2 staging and PR #1743). So
 * DevSpec files a `phase: "trail"` update that names no command on the
 * connection's newest working source-less attempt. The update therefore reaches
 * the right work only while that work is the newest source-less work Pi has
 * opened.
 *
 * This gate keeps it so, in the order things happen on this connection:
 * - opening newer source-less work (a notice, check job or automation pickup, a
 *   typed prompt's local activity, a question continuation) first stops all
 *   older work from starting another update, then waits for the updates
 *   already in flight to settle before its own attempt is opened;
 * - an update starts only while its work is still the newest.
 * An older run's steps that could not go are counted in the terminal by the
 * closing send, never dropped silently. The receipt's attempt id is still
 * checked afterwards, for the one case this cannot see: an attempt DevSpec
 * expired on its own.
 */
export class SourceLessAttemptGate {
	private generation = 0;
	private readonly inFlight = new Set<Promise<unknown>>();

	/**
	 * Newer source-less work is about to open its attempt. Older work stops at
	 * once (synchronously); `settled` resolves when its updates already in
	 * flight have finished, which is when the new attempt may be opened.
	 */
	open(): { generation: number; settled: Promise<void> } {
		this.generation += 1;
		const settled = Promise.allSettled([...this.inFlight]).then(() => undefined);
		return { generation: this.generation, settled };
	}

	/** True while `generation`'s work is the newest source-less work opened. */
	isCurrent(generation: number | undefined): boolean {
		return generation !== undefined && generation === this.generation;
	}

	/** Start an update for `generation`'s work, or null when newer work has opened since. */
	run<T>(generation: number | undefined, send: () => Promise<T>): Promise<T> | null {
		if (!this.isCurrent(generation)) return null;
		const sent = send();
		this.inFlight.add(sent);
		const done = () => { this.inFlight.delete(sent); };
		void sent.then(done, done);
		return sent;
	}
}
