/**
 * DevSpec Pi — remote control (Phase 4, slice 1).
 *
 *   /devspec.remote [--session <id>]   bond this pi session as DevSpec capacity
 *   /devspec.remote stop               end the bond (sticky 'local_stop')
 *
 * Design (VISION.md):
 * - Bond key = the pi session id (conversation id — never cwd/shell).
 * - ONE live poll_connection loop carries heartbeat and canonical commands.
 *   Bounded history-only recovery reads never admit commands or mutate its cursor.
 *   Commands arrive as REAL user messages (sendUserMessage).
 * - Runtime ingress semantics are served at
 *   devspec://product/remote-ingress-contract rather than duplicated here.
 * - Egress is runtime-mechanical (item cc9e8c43): the extension delivers
 *   assistant text as session answers. A text-only close is a finished
 *   bubble with complete_turn:false (work may continue); settle / a new
 *   user message posts complete_turn:true. The model never posts
 *   conversational content — ONE writer, no suppression, no dual writers.
 * - The pump asserts busy from pi's own turn events and reports
 *   listener_armed from the live loop — never from leftover state.
 * - Headless: works in -p/rpc/json; notifications degrade to no-ops.
 */

import { AssistantSpeechSource, AssistantSpeechQueue, assistantSpeechWithinBudget } from "./core/assistant-speech.ts";
import { startLocalActivity } from "./core/local-activity.ts";
import { githubIdentityNotice } from "./core/github-identity.ts";
import { CommandPreemptionBudget, commandOfferAction, parseCommandOfferPoll, type CommandOffer, type CommandOfferScope } from "./core/command-offer.ts";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels, type ModelThinkingLevel } from "@earendil-works/pi-ai";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { debugRemote as debug } from "./core/debug.ts";
import { DeliveryQueue, StaleDeliveryError, nextDeliveryRetryDelayMs, type DeliveryLease } from "./core/delivery-queue.ts";
import { revalidateAutomationRunRetry } from "./core/automation-run-retry.ts";
import {
	callDevspec,
	readDevspecResource,
	DevspecAuthError,
	isPermanentServerEnd,
	personEndClosesPi,
	MODEL_TIMEOUT_MS,
	DevspecToolError,
	isRecoverableTransportError,
	isSignedOutAuthError,
	shouldEndBondOnPollFailure,
} from "./core/client.ts";
import { connectionCapabilityFromResult, getBond, setBond, type BondState } from "./core/bond-state.ts";
import { repositoryContextMessage } from "./core/repository-context.ts";
import { applyConnectionContext } from "./core/connection-context.ts";
import { installProjectSelection, type ProjectBondOutcome, type ReachOptions } from "./core/project-selection-ui.ts";
import { BackgroundConnect, DEVSPEC_REACHABLE_EVENT, DEVSPEC_UNREACHABLE_NOTICE, reachTiming } from "./core/startup-connect.ts";
import { getProjectChoice, projectFromRegistration, projectRemoteArgs, type ProjectCandidate, type ProjectChoice, type ProjectChoiceRequired } from "./core/project-choice.ts";
import { openRoomStore, type RoomStoreScope } from "./core/room-store.ts";
import { readRoomForContext, roomUnreadBoundary, roomUnreadForContext } from "./core/room-tools.ts";
import { observeRoomAccess } from "./core/room-access.ts";
import { compactRoomAwareness, roomScopeFromEntries, ROOM_READ_TOOL, ROOM_SCOPE_ENTRY } from "./core/room-reader.ts";
import { deliveredCommandKeys } from "./core/room-unread.ts";
import { advertisesRoomContext } from "./core/room-context.ts";
import { advertisesSessionEvents } from "./core/session-events.ts";
import { RoomSync } from "./core/room-sync.ts";
import {
	capturePumpAuthority,
	isPumpAuthorityCurrent,
	planRecoveredConnectionScope,
} from "./core/bond-recovery.ts";
import { unreadableRemoteMessageNotice, unreadableRoomStateNotice } from "./core/version-mismatch.ts";
import {
	formatCanonicalDeliveryContext,
	formatInboundBundleMessage,
	formatSenderStyleRepair,
	parsePollPayload,
	REMOTE_INGRESS_CONTEXT_CUSTOM_TYPE,
	senderStyleRepairNeeded,
	SYSTEM_NOTICE_CHANNEL_VERSION,
	type IngressAdvisoryContext,
	type OwnerCommand,
	type OwnerCommandBundle,
	type RemoteConnectionIdentity,
} from "./core/remote-payload.ts";
import { CommandTurnBindings, type CanonicalQueueItem, type CommandRequestRef } from "./core/command-turn.ts";
import { noteDeliveredCommandRefs, clearDealtRefs } from "./core/provenance-refs.ts";
import { CONTROL_VERBS, compactWithContext, executeControlCommand, parseControlCommand, reloadWithContext, runReloadLap } from "./core/control.ts";
import { safeHasUI, withLiveUi } from "./core/ctx-guard.ts";
import { extensionCommandContext, rememberExtensionRunner } from "./core/command-runner.ts";
import { clearConversation } from "./core/clear-conversation.ts";
import { collectModelCatalog, type ModelCatalogSnapshot } from "./core/model-catalog.ts";
import { CONTROL_RESULT_ENTRY, ControlResultOutbox, type ControlResult, type ControlResultEntry, type ControlDeliveryOutcome } from "./core/control-result-outbox.ts";
import {
	AttachmentDeliveryLease,
	cleanupMaterialisedAttachments,
	createAttachmentHydrationBudget,
	formatAttachmentNotes,
	materialiseAttachments,
	attachmentDirFor,
	defaultFetchUrl,
	requireMaterialisedAttachments,
	sanitizeAttachmentFailureReason,
	type AttachmentHydrationBudget,
	type MaterialisedAttachment,
} from "./core/attachments.ts";
import { unwrapMcpResult } from "./core/result.ts";
import { bondedRemoteAction, namedSessionFromRemoteArg } from "./core/remote-session-arg.ts";
import { shapeTranscript } from "./core/attach-context.ts";
import { extractPostSessionRefusal, nextTrailDelayMs, parsePostSessionReceipt, TRAIL_CLOSING_ATTEMPTS, TRAIL_TICK_MS, TrailDeliveryState, trailRefusalCause, trailStepConflictNotice, type PostSessionRefusal, type TrailStepConflicts, type TrailStopStatus } from "./core/post-session-receipt.ts";
import { SourceLessAttemptGate } from "./core/source-less-attempts.ts";
import { extractAssistantParts, extractText, TrailBuilder, type TrailUpdate } from "./core/trail.ts";
import { SubagentFleetClient, type SubagentFleetSnapshot } from "./core/subagent-fleet.ts";
import { BackgroundWorkObserver, backgroundTaskFromLaunch, backgroundTasksFromManagement, type BackgroundObservation } from "./core/background-observer.ts";
import { BACKGROUND_WORK_ENTRY, backgroundScopeKey, backgroundWorkEntry, hasRoomAttachment, journaledFinishedTasks, restoreBackgroundWork, type BackgroundWorkScope } from "./core/background-journal.ts";
import { buildAgentStatsReport, refreshAgentStatsReport, TelemetryCollector, type AgentStatsReport, type MessageUsage } from "./core/telemetry.ts";
import { takeContextBudgetReport, noteInjectedContext } from "./core/context-budget.ts";
import { backgroundTaskNotificationId, classifyUserKind, isBackgroundCompletionOrigin, isBetweenStepDelivery, terminalBackgroundTaskIds, planSettle, isDeliveryBoundary, isClosedAnswer, isClosedAnswerBoundary, shouldSplitSpeech, isHarnessOrigin, isSubagentAsyncNotification, TurnTracker, noteProgressEvent, currentProgressMarker } from "./core/turn-lifecycle.ts";
import {
	activeRequestChain,
	askedQuestionId,
	backgroundLaunch,
	backgroundNotificationTask,
	cancelledQuestionId,
	installRequestChain,
	installServeToolSwitch,
	isLaunchCall,
	launchRefusal,
	questionKey,
	REQUEST_LINK_ENTRY,
	RequestChain,
	subagentKey,
	subagentLaunch,
	taskKey,
	typedInputLedger,
	wakeKeys,
	withServeRequestToolActive,
	type RequestLinkEntry,
	type LaunchSnapshot,
	type WakeKey,
} from "./core/request-chain.ts";
import {
	CHECK_JOB_CONTRACT_URI,
	CHECK_JOB_VERSION,
	dispatchId,
	formatAutomationRunMessage,
	formatCheckJobsMessage,
	isAutomationRunEnvelope,
	isCheckJobEnvelope,
	isDispatchEnvelope,
	servedCheckJobHelpers,
	shouldDeliverQueuedCheckJob,
} from "./core/dispatch.ts";
import {
	BETWEEN_STEP_CUSTOM_TYPE,
	BetweenStepLedger,
	betweenStepDeliveryId,
	deliverIdleCheckJobs,
	formatBetweenStepMessage,
	type BetweenStepDetails,
} from "./core/between-step.ts";
import {
	firstTextPreview,
	isRealSessionTitle,
	noteVerbEnd,
	noteAutomation,
	noteVerbStart,
	paintStatus,
	previewFromText,
	resetStatus,
	rememberActivity,
	setSessionPreview,
	syncActivity,
	syncBondIntoStatus,
} from "./core/status-line.ts";
import { automationActivity, checkJobActivity, noticeActivity } from "./core/activity-label.ts";
import {
	DirectedQuestionReceiptBatch,
	TrailPostFence,
	isPotentialDirectedQuestionCreate,
	isReceiptOwningDirectedQuestionCreate,
} from "./core/question-receipt-lifecycle.ts";
import {
	BusyWakeLatch,
	openPushChannel,
	nextPushReconnectDelayMs,
	PushChannelGenerationFence,
	RuntimeOccupancyFence,
	WakeGenerationGate,
	type RuntimeOccupancyRevision,
} from "./core/push-channel.ts";
import {
	ACTIVE_PLAN_CLEAR_TOMBSTONE,
	activePlanTailForDelivery,
	authoritativeActivePlanTransitionTail,
	appendActivePlanTail,
	clearActivePlanAwareness,
	markActivePlanAwareness,
	serializeActiveSessionPlansProjection,
} from "./core/active-session-plans.ts";
import {
	serializeSessionPollsProjection,
} from "./core/session-polls.ts";
import {
	serializeStillToDiscussProjection,
} from "./core/still-to-discuss.ts";
import {
	serializeProjectIncidentsProjection,
} from "./core/project-incidents.ts";
import {
	withDirectedQuestionToolActive,
	withPlanToolActive,
	withPollToolActive,
} from "./core/model-surface.ts";
import {
	INTERACTION_EVENT_CUSTOM_TYPE,
	QUESTION_DISMISSAL_EVENT_CUSTOM_TYPE,
	QUESTION_DISMISSAL_EVENT_KIND,
	interactionEventCustomType,
	interactionEventAck,
	interactionEventAckArgs,
	interactionContinuationStartArgs,
	INTERACTION_EVENT_JOURNAL_TYPE,
	InteractionEventDeliveryController,
	InteractionEventJournal,
	exactInteractionContinuationArgs,
	exactInteractionAuthorityMatches,
	interactionContinuationStartAction,
	interactionEventJournalEntry,
	interactionEventMatchesWorkflow,
	parseInteractionContinuationStartResult,
	parseDirectedQuestionEventPollPayload,
	persistedActiveBranchEntries,
	type ExactInteractionContinuationIdentity,
	type InteractionEventApplicationDetails,
	type InteractionEventDeliveryAuthority,
	type InteractionEventDeliveryPort,
	type InteractionEventMessageEndLike,
	type DirectedQuestionEventV1,
	type SessionEntryLike,
} from "./core/interaction-events.ts";
import { principalOf, resolveEndpoint, resolveToken } from "./core/auth-store.ts";
import { loadSettings, saveSettings } from "./core/settings.ts";
import { decideInteractionDelivery, decideOwnerDelivery, shouldClearStrandedBusyAfterAbort, waitUntil } from "./core/preempt.ts";
import {
	SeenOwnerCommands,
	sendModeAtSendTime,
} from "./core/owner-inject.ts";
import {
	SYSTEM_NOTICE_CUSTOM_TYPE,
	acceptSystemNotices,
	bindSystemNoticeState,
	commitSystemNoticeDelivery,
	formatSystemNoticeMessage,
	hasSystemNoticeBatchCapacity,
	queuedSystemNotices,
	revokeSystemNoticeState,
	remoteRunActivityPolicy,
	shouldDeliverSystemNotices,
	transitionToRealUserActivity,
} from "./core/system-notice.ts";
import {
	advertisesNoticeReply,
	noticeIdsFromDelivery,
	noticeReplyFinalText,
	noticeReplyTerminalMessage,
	postNoticeReply,
	type NoticeReplyCapture,
	type NoticeReplyOutcome,
} from "./core/notice-reply.ts";
import { keptOutOfWorkTrail, noticeNeedsPerson, runSpeaks, wakeIsQuiet, type RunWake } from "./core/run-voice.ts";
import {
	NO_NOTICE_WAITING,
	UNANSWERED_NOTICE_LINE,
	installNoticeHandover,
	noticeHandoverResult,
	withNoticeReplyToolActive,
} from "./core/notice-handover.ts";
import { takeTellPerson } from "./core/tell-person.ts";
import { UsageRefusalReport, type ModelCallEnd } from "./core/usage-refusal.ts";
import {
	PendingWorkSubjects,
	TURN_LIFECYCLE_REQUEST_TIMEOUT_MS,
	isNonChatWorkSubject,
	isNonCommandWorkSubject,
	terminalWorkSubject,
	workSubjectEquals,
	workSubjectForAutomationRun,
	workSubjectForCheckJobs,
	workSubjectForCommand,
	workSubjectForNotices,
	workSubjectFromWakeText,
	workSubjectWireField,
	type NonCommandWorkSubject,
	type WorkSubject,
} from "./core/work-subject.ts";

class StaleCommandHandoffError extends DevspecToolError {}

const AGENT_NAME = "Pi";
/** Aggregate current-session ownership; child identities remain inside pi-subagents. */
const SUBAGENT_FLEET_TASK_ID = "pi-subagents:active-fleet";
const POLL_WAIT_MS = 25_000;
/** Hold + margin; must stay under the MCP client default timeout. */
const POLL_TIMEOUT_MS = 45_000;
/**
 * Push-mode safety cadence: the longest the pump goes without a presence
 * stamp while SSE is up (item 7b649070).
 *
 * Four clocks, four values — never merged because all are durations:
 * presence cadence here (45s), display freshness server-side (90s
 * REMOTE_AGENT_LIVE_MS), working-attempt lease (server-owned), and the
 * irreversible-end cutoff (10min REMOTE_AGENT_END_CUTOFF_MS, sweep only).
 *
 * 45s is half the 90s display window, so a live agent survives one fully
 * missed safety lap plus poll latency and still stamps before the chip can
 * call it offline. The previous 75s left 15s of nominal headroom — less than
 * one slow auth round trip — which is why healthy idle Pi agents flickered.
 * Load: 1.33 req/min/agent against the 60/min token bucket (a 12-agent room
 * ≈ 16/min), each lap one poll = one presence write. The numerical match
 * with POLL_TIMEOUT_MS is coincidence, not a relationship — do not merge
 * them. Transport mode (SSE vs held-poll fallback) is orthogonal to busy vs
 * idle: Pi can use SSE while busy, and wakes shorten observed gaps in both.
 */
export const PUSH_SAFETY_MS = 45_000;
/**
 * First retry gap after something the pump did failed without ending the bond.
 * Five seconds is long enough for a redeploy's container swap or a dropped proxy
 * connection to clear, and short enough that a single blip is invisible to the
 * person waiting on the agent.
 */
const ERROR_BACKOFF_MS = 5_000;
const MAX_CONSECUTIVE_ERRORS = 10;

/**
 * How long to wait before retrying after `consecutiveFailures` check-ins in a row
 * failed (item da977c8d). The retry is owed: the wake that started the failed lap
 * was already used up, so without one the pump would sleep up to PUSH_SAFETY_MS
 * more although DevSpec had already announced work.
 *
 * Starts at ERROR_BACKOFF_MS and doubles with each consecutive failure, so a
 * DevSpec outage seen by every Pi at once does not become a sustained 5-second
 * retry storm while the server is recovering. Capped at PUSH_SAFETY_MS: a failing
 * agent never retries less often than a healthy idle one checks in, so it
 * notices recovery inside the same window presence already relies on.
 * 5 s, 10 s, 20 s, 40 s, then 45 s for as long as the failures continue.
 */
export function pollFailureBackoffMs(consecutiveFailures: number): number {
	const failures = Number.isFinite(consecutiveFailures) ? Math.max(1, Math.floor(consecutiveFailures)) : 1;
	// 2 ** 4 × 5 s already exceeds the cap; bounding the exponent keeps it finite.
	return Math.min(PUSH_SAFETY_MS, ERROR_BACKOFF_MS * 2 ** Math.min(failures - 1, 4));
}

interface PendingInteractionStartRetry {
	event: DirectedQuestionEventV1;
	generation: number;
	localSessionId: string;
	attempts: number;
	nextAt: number;
}

interface PendingInteractionReleaseRetry {
	run: ExactInteractionRun;
	attempts: number;
	nextAt: number;
}

interface PumpState {
	/** Monotonic authority generation; async work may commit only while this pump remains current. */
	generation: number;
	/**
	 * Who the pump runs as (`principalOf`): stable across a browser sign-in's
	 * renewals, so long-lived work can take the renewed token without ever
	 * switching to another person's credential.
	 */
	credentialPrincipal?: string;
	bond: BondState;
	cursor?: string;
	dispatchCursor?: string;
	/** Independent v1 notice point; advances only after validated host acceptance. */
	systemNoticeCursor?: string;
	/** The unreadable-message reason already reported to the person and the room (39c05c1f). */
	unreadableIngressReported?: string;
	/**
	 * The unreadable room-state set already reported to the person (39c05c1f). Kept
	 * for the life of this pump: room state is re-sent whenever it changes, and the
	 * person needs telling once, not on every change.
	 */
	unreadableRoomStateReported?: string;
	/** Frozen exact addressee for this registered pump generation. */
	connectionIdentity: RemoteConnectionIdentity;
	/** globalThis notice state key: Pi session + connection + pump generation. */
	systemNoticeKey: string;
	busy: boolean;
	/** Mechanical wake/work subject for the active run or owned background work (2145bd84). */
	workSubject: WorkSubject | null;
	/** While a wake's pickup establishes its attempt, presence must not open a competing one (76d0b6cf). */
	admittingWake?: NonCommandWorkSubject;
	/** True after clearing a non-null workSubject on idle until one idle update acknowledges it. */
	workSubjectNeedsClear: boolean;
	stop: boolean;
	/** Shutdown blocks intake but still permits exact terminal fallback posts. */
	closing?: boolean;
	errors: number;
	/**
	 * Consecutive laps whose check-in failed without ending the bond: the poll
	 * itself, or a package Pi could not use (item da977c8d). Drives
	 * pollFailureBackoffMs, and resets only when a lap's package is handled, so a
	 * response that keeps failing to parse still backs off instead of retrying
	 * every 5 s (`errors` resets as soon as the transport answers).
	 */
	pollFailures: number;
	/**
	 * False until the first package has been processed. The cold-start poll
	 * has no cursor, so the server answers with the catch-up WINDOW — which
	 * includes already-answered commands. Re-delivering those re-runs old
	 * work (observed live: a replied-to UI message re-injected on rebond).
	 * The first *catch-up* package is ORIENTATION: adopt its cursors and
	 * remember PRE-ATTACH command ids so answered history is not replayed.
	 * Commands created at/after this bond attached are live and must still
	 * be delivered (item 09d4993e). An empty wake (no cursor) is not a
	 * completed sync — the next cursor-less poll is still catch-up
	 * (live miss: Ali 2026-08-13, answered 11:46 message replayed after rebond).
	 */
	synced: boolean;
	seenOwnerCommands: SeenOwnerCommands;
	/** Latest bounded advisory-only ingress, carried to the next exact command. */
	advisoryCarry: IngressAdvisoryContext[];
	// Push channel state (SSE wake mode; falls back to held long-poll).
	pushAbort?: AbortController;
	pushClosed?: boolean;
	pushEnded?: string | null;
	/** Consecutive short-lived-stream drops — drives reconnect backoff. */
	pushAttempts: number;
	pushOpenedAt?: number;
	pushReconnectTimer?: ReturnType<typeof setTimeout>;
	/** Negotiation carried by the currently open one-and-only SSE stream. */
	pushInteractionAware?: boolean;
	/** Fences close callbacks and reconnect timers from every replaced stream. */
	pushGenerationFence: PushChannelGenerationFence;
	/** True model occupancy includes activity-neutral system-notice runs. */
	runtimeOccupancy: RuntimeOccupancyFence;
	/** A wake consumed while occupied must be replayed once Pi reaches true idle. */
	idleBoundaryWake: BusyWakeLatch;
	/** Stable Pi conversation identity captured when this pump generation bonded. */
	localSessionId: string;
	pendingInteractionStarts: Map<string, PendingInteractionStartRetry>;
	pendingInteractionReleases: Map<string, PendingInteractionReleaseRetry>;
	interactionRetryTimer?: ReturnType<typeof setTimeout>;
	controlResults: ControlResultOutbox;
	controlResultRetryTimer?: ReturnType<typeof setTimeout>;
	/** Clears that arrived mid-response and wait for it to end (item 6beb89c6). */
	queuedClears: Set<string>;
	controlResultWarning?: boolean;
	wakeGate: WakeGenerationGate;
	/** Last attach-context/title fetch attempt — titles are job-generated, so a
	 *  missing one is retried on a slow cadence, never hot-polled (Ali: a brand-new
	 *  session may have no title at attach time; check again later). */
	lastSessionEnrichAt?: number;
	/** Typed automation-run delivery stays ordered without blocking the pump. */
	automationQueue: DeliveryQueue;
	/** Check jobs waiting to reach the agent, and the steer Pi has not shown it yet (da5cfae5). */
	betweenStep: BetweenStepLedger;
	/** The credential the wake channel last listed a check job under. */
	checkJobToken?: string;
	/** Rechecks an idle Pi that could not take its waiting check jobs yet. */
	checkJobIdleTimer?: ReturnType<typeof setTimeout>;
	checkJobIdleDelivering?: boolean;
	checkJobIdleAgain?: boolean;
	checkJobIdleFailures?: number;
	/**
	 * DevSpec's served words on ruling a check job in a helper agent, read
	 * mechanically because Pi's model cannot open a devspec:// resource (da5cfae5).
	 * Undefined until a read has answered; null when the server serves none.
	 */
	checkJobHelpers?: string | null;
	checkJobHelpersLoading?: Promise<void>;
	/** Exact-target retry survives cursor advancement after a transient send failure. */
	automationRetryAttempts: Map<string, number>;
	automationRetryTimers: Map<string, ReturnType<typeof setTimeout>>;
	/** Unchanged canonical cursors retry attachment hydration only after bounded delay. */
	attachmentRetryAttempts: Map<string, number>;
	/** Pi local session identity scopes minimal awareness across reload/rebond. */
	awarenessKey: string;
	roomSync?: RoomSync;
	roomSyncKey?: string;
	roomSyncAttemptAt?: number;
	/** Latest validated 1.3 projection tail and its not-yet-injected revision. */
	activePlanTail: string;
	pendingActivePlanTail: string;
	/** Latest validated session_polls advisory tail. */
	sessionPollsTail: string;
	pendingSessionPollsTail: string;
	/** Latest validated this-session Still to Discuss tail. */
	stillToDiscussTail: string;
	pendingStillToDiscussTail: string;
	/** Latest validated project-wide passive incident awareness tail. */
	projectIncidentsTail: string;
	pendingProjectIncidentsTail: string;
}

let pump: PumpState | null = null;
let nextPumpGeneration = 1;
/** Branch-local durable receipts, reconstructed from Pi's JSONL session. */
let interactionJournal = new InteractionEventJournal();
let interactionDelivery = new InteractionEventDeliveryController(interactionJournal);
interface ExactInteractionRun {
	active: PumpState;
	authority: InteractionEventDeliveryAuthority;
	details: InteractionEventApplicationDetails & { attempt_id: string };
	identity: ExactInteractionContinuationIdentity;
	application: "starting" | "applied" | "released";
}
interface PendingInteractionConfirmation {
	message: InteractionEventMessageEndLike;
	sessionFile: string | undefined;
	sessionManager: ExtensionContext["sessionManager"];
	active: PumpState;
	run: ExactInteractionRun;
}
const pendingInteractionConfirmations = new Set<PendingInteractionConfirmation>();
/** The only exact continuation accepted by Pi but not yet fully settled. */
let startingInteractionRun: ExactInteractionRun | null = null;
const interactionRunsByEvent = new Map<string, ExactInteractionRun>();
const INTERACTION_RETRY_MS = [500, 2_000, 5_000, 10_000] as const;

function interactionRetryDelay(attempts: number): number {
	return INTERACTION_RETRY_MS[Math.min(attempts, INTERACTION_RETRY_MS.length - 1)]!;
}

/** Cached so a mid-turn poll does not re-read settings.json every lap. */
let preemptOwnerCached = true;

// ---- Mechanical turn lifecycle (trail + final answer) ---------------------
// All of this is extension-mechanical: zero tokens, no model compliance.

interface SpeechBinding {
	readonly args: Readonly<Record<string, unknown>>;
	readonly current: () => boolean;
	readonly capability: string;
	/** The bond's session at capture — the receipt expectation, on either lane. */
	readonly sessionId: string;
	readonly ready: Promise<{ args: Readonly<Record<string, unknown>>; token: string } | null>;
}
interface TurnState {
	speechManaged?: boolean;
	speechScopeCaptured?: boolean;
	speechBinding?: SpeechBinding;
	/** sessionBound: the connection was attached to a room session when this turn's speech was prepared (0ba072df). */
	assistantSpeech?: { source: AssistantSpeechSource; binding?: SpeechBinding; model: Record<string, unknown>; sessionBound: boolean };

	/** Monotonic segment revision; protects awaited settle reconciliation. */
	revision: number;
	tracker: TurnTracker;
	trail: TrailBuilder;
	/** Immutable poll-delivered command generation this segment answers. */
	commandTurnId?: string;
	/** Exact owner command/source message this transcript segment answers. */
	commandMessageId?: string;
	/** Exact mechanical wake/work subject for this segment (2145bd84). */
	workSubject?: WorkSubject;
	/** True when a source-less working attempt was opened via report_pickup({ connection_id, work_subject }). */
	workSubjectPickupSent?: boolean;
	/** Exact source-less attempt id returned by report_pickup({ connection_id, work_subject }). */
	workSubjectAttemptId?: string;
	/** In-flight non-command pickup promise resolving to its confirmed attempt_id (or null on failure). */
	workSubjectPickupReady?: Promise<string | null>;
	/** This work's place among source-less work opened on the connection (SourceLessAttemptGate). */
	workGeneration?: number;
	/** Harness notice runs never post/complete owner command activity. */
	completionNeutral: boolean;
	/**
	 * The notices this neutral segment was woken by and its final message, posted
	 * as their reply when the segment closes (6aad2b46). Never carried to the next segment.
	 */
	noticeReply?: NoticeReplyCapture;
	/**
	 * Notices steered between the steps of a turn that answers someone (da5cfae5),
	 * still waiting for a reply. That turn's messages stay the answer to the
	 * person: what the agent says about these is handed over through the notice
	 * reply tool, and whatever is left when the run ends is reported the same way.
	 */
	steeredNotices?: NoticeReplyCapture;
	/**
	 * A write in this segment came back with DevSpec's tell_person mark: it changed
	 * someone else's record (a868f41f). A segment that is quiet by what woke it
	 * speaks from then on (run-voice.ts). Never carried to the next segment.
	 */
	tellPerson?: boolean;
	/**
	 * Terminal provider failure reason for this run (item e99d158b): a
	 * stopReason "error" assistant message is never speech and never settles
	 * as an answer, so without this the room sees a silent stop. The settle
	 * fallback posts it with phase "error" instead of reportComplete.
	 */
	terminalError?: string;
	/** Captured before local work executes; failure never falls back to latest unbound. */
	localActivityReady?: Promise<string | null>;
	/**
	 * What started this segment (item 7a4d04fd). Only a prompt the owner typed
	 * at this terminal ("typed") is admitted as a local turn or mirrored as one:
	 * automation runs, harness wakes, notices and the extension's own sends never are.
	 */
	requestKind?: SegmentRequestKind;
	/** Exact event/claim-bound activity for a directed-question continuation. */
	interaction?: ExactInteractionRun;
	/** Runtime run generation; older settle callbacks cannot clear a newer run. */
	occupancy?: RuntimeOccupancyRevision;
	lastInteractionKeepaliveAt?: number;
	/** Receipt-owned tool-batch state; never suppresses tool execution or completion. */
	receiptBatch: DirectedQuestionReceiptBatch;
	/** Every asynchronous projection that can still mutate this turn's pointer. */
	trailPostFence: TrailPostFence;
	/** When the next Activity update may go; which steps are owed lives in `trail`. */
	trailDelivery: TrailDeliveryState;
	/** Captured connection/room authority; delayed segments cannot follow a reattach. */
	canPost: () => boolean;
	interval: ReturnType<typeof setInterval> | null;
	/** Trail posts so far this run — drives the adaptive cadence. */
	posts: number;
	lastPostAt: number;
}

let turn: TurnState | null = null;
let systemNoticeTurnPending = false;
let systemNoticeRunActive = false;
let pendingSystemNoticeWorkSubject: NonCommandWorkSubject | null = null;
let nextRunWorkSubject: WorkSubject | null = null;
let parkedWorkSubject: NonCommandWorkSubject | null = null;
let parkedWorkSubjectAttemptId: string | undefined = undefined;
let parkedWorkSubjectPickupReady: Promise<string | null> | undefined = undefined;
let parkedWorkGeneration: number | undefined = undefined;
/** Orders background Activity against newer source-less work on this connection (item 249a7090). */
const sourceLessAttempts = new SourceLessAttemptGate();
let nextTurnRevision = 1;
const pendingTerminalPosts = new Set<Promise<void>>();
const commandTurnBindings = new CommandTurnBindings();
const pendingWorkSubjects = new PendingWorkSubjects();

function setPumpWorkSubject(active: PumpState, subject: WorkSubject | null): void {
	applyPumpWorkSubject(active, subject);
	refreshActivityStatus(active);
}

/**
 * Name the DevSpec work under way in the terminal status line (item bb9df7f3),
 * from what this pump reports to DevSpec as current. Called wherever that changes:
 * the work subject, and whether Pi is working.
 */
function refreshActivityStatus(active: PumpState | null = pump): void {
	const live = active && !active.stop && active === pump ? active : null;
	if (syncActivity(live?.workSubject ?? null, Boolean(live?.busy))) paintStatus(lastCtx);
}

/** The words for each notice in a batch Pi is handed, for the status line. */
function rememberNoticeActivities(notices: unknown): void {
	if (!Array.isArray(notices)) return;
	for (const notice of notices) {
		const subject = workSubjectForNotices([notice]);
		if (subject) rememberActivity(subject, noticeActivity(notice));
	}
}

function applyPumpWorkSubject(active: PumpState, subject: WorkSubject | null): void {
	if (subject) {
		// CRITICAL (decisions 6459a009 & a2d9f38f): while a room command is parked
		// waiting on owned background work (`activeCommandTurnIdentity !== null`),
		// its command attempt is still `working` on DevSpec. Never overwrite it with
		// a non-command check/notice subject.
		if (subject.kind !== "command" && activeCommandTurnIdentity) {
			active.workSubject = workSubjectForCommand(activeCommandTurnIdentity.commandMessageId);
			active.workSubjectNeedsClear = false;
			return;
		}
		active.workSubject = subject;
		active.workSubjectNeedsClear = false;
	} else if (active.workSubject !== null) {
		active.workSubject = null;
		active.workSubjectNeedsClear = true;
	}
}
/**
 * Response styles of in-flight command turns (item 6a511dab): minimal
 * per-command copies set at delivery, cleared when the turn closes. Same
 * lifecycle as commandTurnBindings. Feeds the per-LLM-call repair that
 * keeps the style in force at final-answer time.
 */
const activeCommandStyles = new Map<string, { id: string; responseStyleNotes: string[] }[]>();
let lastCtx: ExtensionContext | null = null;

/**
 * Create the RUN-scoped turn state, once (item cc9e8c43). pi fires turn_start
 * once per LLM round — "repeats while LLM calls tools" — so creating state
 * there threw away every earlier round: that was the double-bubble root
 * cause (suppression marks died with each round's fresh tracker) AND the
 * reason preserved trails held only the final round. The state is born on
 * agent_start (or the first attached turn_start after a mid-run attach) and
 * lives until agent_settled — never recreated per round.
 */
/**
 * Connection-scoped outstanding auto-wake background tasks (759f2818, owner
 * direction 2026-09-17 PM). Presence — and ONLY presence — follows this set:
 * Working persists while owned bg work is outstanding and clears when the
 * last task resolves. Speech and turn-closing never consult it. Module scope
 * because it must survive per-segment tracker replacement across settles and
 * completion wakes (each new TurnTracker receives this same set).
 */
const pendingBackgroundTaskIds = new Set<string>();

/**
 * The command turn currently open server-side, if any (759f2818, live repro
 * in session ea7704f4 20:04–20:08). A settle with complete_turn:false parks
 * the command turn open; a completion-wake turn is born with NO command ids,
 * and an unbound post while a command turn is parked is fenced server-side as
 * stale_generation and silently dropped — the wake report vanished today.
 * Wake turns therefore ADOPT the identity of the command they continue while
 * its turn is this one, and it clears when the turn genuinely closes: a
 * successful complete_turn:true post, a reportComplete for it, or any
 * authority rotation. A stale adoption that still fences fails explicitly; it
 * must never shed its source identity to bypass the server fence.
 */
let activeCommandTurnIdentity: { turnId: string; commandMessageId: string } | null = null;

/**
 * A completion-wake segment with no ids of its own rides the parked command
 * turn it is continuing, posting as that turn's newest command, so its reply
 * lands (759f2818). Posting only: who asked travels in request_ref (item
 * 7a4d04fd), never in the posting identity, so this is exactly as before for
 * every host, including one that cannot open requests. Never for interaction
 * runs (exact identity) or mid-owner-turn injections (the turn is already bound).
 */
function adoptParkedCommandIdentity(t: { commandTurnId?: string; commandMessageId?: string; interaction?: unknown } | null, kind: string | null): void {
	if (!t || t.interaction || kind !== "harness") return;
	if (t.commandTurnId || t.commandMessageId) return;
	if (!activeCommandTurnIdentity) return;
	t.commandTurnId = activeCommandTurnIdentity.turnId;
	t.commandMessageId = activeCommandTurnIdentity.commandMessageId;
	debug("wake adopted command turn");
}

// ---- The request chain (item 7a4d04fd) --------------------------------------
// Every wake carries the request it continues. The chain lives on globalThis
// (devspec-tools stamps or refuses each write from it); this extension feeds it.

/** What started the current segment, attached or not; inherited by a mid-run attach. */
type SegmentRequestKind = "typed" | "command" | "automation" | "wake" | "none" | "untyped";
let segmentInputKind: SegmentRequestKind | undefined;
/** A Pi run is in progress (agent_start..agent_settled). */
let runActive = false;
/**
 * A completion notice that was the session leaf when a prompt started its run
 * (before_agent_start). Applied by the run's first user message, then dropped.
 */
let leafWake: WakeKey[] | null = null;
/** The last prompt the owner typed: a wake that replays it is the wake's, not a new request. */
let lastTypedText: string | null = null;
/** The last session entry scanned for notices that reached the agent without a message event. */
let lastScannedEntryId: string | null = null;

/** Journals a launch on the session branch (assigned in the extension factory). */
let pi_appendRequestLink: (entry: RequestLinkEntry) => void = () => {};
/** Shows serve_request to the model only while a turn carries requests recorded differently. */
let pi_setServeToolActive: (enabled: boolean) => void = () => {};
/** Restored launches are checked against what the host still runs (assigned in the factory). */
let pi_reconcileRestoredLaunches: (chain: RequestChain) => void = () => {};

/**
 * The bonded connection's chain, created on first use. A different connection
 * — or the same one revived — gets a fresh chain that restores the launches
 * this branch journaled for it, re-opening each request to learn whether it is
 * still being carried, and skipping any whose notice already reached the agent.
 */
function requestChain(): RequestChain | null {
	const active = pump;
	const existing = activeRequestChain();
	if (!active) return null;
	// A stopping pump (shutdown) may still close its own chain; it never starts one.
	if (active.stop) return existing?.connectionId === active.bond.connectionId ? existing : null;
	const connectionId = active.bond.connectionId;
	if (existing?.connectionId === connectionId) return existing;
	existing?.dispose();
	const nativeSessionId = active.localSessionId;
	const chain = new RequestChain({
		connectionId,
		transport: { call: (args) => reportRequest(active, connectionId, args) },
		journal: (entry) => pi_appendRequestLink({ version: 1, nativeSessionId, connectionId, ...entry }),
		onError: (what) => debug("request chain failed", { open: what === "open", close: what === "close", restore: what === "restore", persist: what === "persist" }),
	});
	installRequestChain(chain);
	const ctx = lastCtx;
	if (ctx && ctx.sessionManager.getSessionId() === nativeSessionId) {
		try {
			const branch = ctx.sessionManager.getBranch();
			const restored = chain.restore(branch, nativeSessionId, noticeKeysOf);
			lastScannedEntryId = lastEntryId(branch);
			if (restored > 0) {
				debug("request launches restored", { restored });
				pi_reconcileRestoredLaunches(chain);
			}
		} catch { debug("request launches restore failed", { errorPresent: true }); }
	}
	return chain;
}

/** Drop the chain without a word to the server: the connection is ending, replaced or revived. */
function dropRequestChain(): void {
	activeRequestChain()?.dispose();
	installRequestChain(null);
	segmentInputKind = undefined;
	leafWake = null;
	pi_setServeToolActive(false);
}

/** report_request, proven by the connection's own capability like the exact local turn. */
async function reportRequest(active: PumpState, connectionId: string, args: Record<string, unknown>): Promise<unknown> {
	const current = () => pump === active && (!active.stop || Boolean(active.closing)) && active.bond.connectionId === connectionId;
	const capability = active.bond.connectionCapability;
	if (!current() || !capability) throw new DevspecToolError("No connection capability for requests.");
	const resolved = await resolveToken();
	if (!resolved || !current()) throw new DevspecToolError("Request authority changed.");
	const raw = await callDevspec(resolved.token, "report_request", { connection_id: connectionId, ...args }, {
		lane: "pump", timeoutMs: 10_000, connectionCapability: capability,
		beforeSend: () => { if (!current()) throw new DevspecToolError("Request authority changed before send."); },
	});
	const result = unwrapMcpResult(raw);
	if (result.isError) throw new DevspecToolError(result.text || "report_request refused");
	return result.details;
}

const QUESTION_EVENT_CUSTOM_TYPES = [INTERACTION_EVENT_CUSTOM_TYPE, QUESTION_DISMISSAL_EVENT_CUSTOM_TYPE] as const;

/** The work keys a wake message carries (empty for context and other harness input). */
function wakeKeysFor(text: string, customType: string | null, details: unknown, known: readonly string[] | undefined): WakeKey[] {
	return wakeKeys({
		text, customType, details,
		task: backgroundNotificationTask(text, details),
		questionCustomTypes: QUESTION_EVENT_CUSTOM_TYPES,
		known,
	});
}

/** A session entry's wake keys: custom messages only (notices Pi may append without a message event). */
function noticeKeysOf(entry: Record<string, unknown>, known: readonly string[]): WakeKey[] {
	if (entry.type !== "custom_message") return [];
	const content = entry.content;
	const text = typeof content === "string" ? content : Array.isArray(content)
		? content.filter((block): block is { type: "text"; text: string } => block?.type === "text" && typeof block.text === "string").map((block) => block.text).join("\n")
		: "";
	return wakeKeysFor(text, typeof entry.customType === "string" ? entry.customType : null, entry.details, known);
}

function lastEntryId(branch: readonly unknown[]): string | null {
	const last = branch[branch.length - 1] as { id?: unknown } | undefined;
	return typeof last?.id === "string" ? last.id : null;
}

/**
 * Notices Pi delivered without a message event (appended while idle, flushed
 * mid-run) still reached the agent: their work has finished and stops holding
 * its requests open. Scans only what was appended since the last scan; never
 * binds a turn, so it is safe at a settle or while idle — never at a run's
 * start, where the run's own wake is still to be bound.
 */
function scanAppendedNotices(chain: RequestChain | null, ctx: ExtensionContext | null): void {
	if (!chain || !ctx) return;
	try {
		const branch = ctx.sessionManager.getBranch() as unknown as Record<string, unknown>[];
		const start = lastScannedEntryId ? branch.findIndex((entry) => entry.id === lastScannedEntryId) + 1 : 0;
		const known = chain.knownKeys();
		if (known.length) {
			for (const entry of branch.slice(Math.max(0, start))) chain.noteNotified(noticeKeysOf(entry, known));
		}
		lastScannedEntryId = lastEntryId(branch);
	} catch { debug("request launch record failed", { errorPresent: true }); }
}

/** A wake: work finishing (its keys, or a completion notice nothing here launched) or a question's answer. */
function isWakeMessage(text: string, customType: string | null, keys: readonly WakeKey[]): boolean {
	return keys.length > 0 || isBackgroundCompletionOrigin(text, customType) ||
		(customType !== null && (QUESTION_EVENT_CUSTOM_TYPES as readonly string[]).includes(customType));
}

/**
 * serve_request is shown while the turn carries requests that would be
 * recorded differently, once their opens have answered (one person's two
 * commands never show it).
 */
function refreshServeTool(chain: RequestChain | null): void {
	if (!chain) { pi_setServeToolActive(false); return; }
	void chain.undecided().then((carried) => {
		if (activeRequestChain() === chain && runActive) pi_setServeToolActive(carried !== null);
	}, () => {});
}

/**
 * Feed the chain one message, attached or not. A run's first input is what it
 * was woken for; later input joins it. A command opens its requests; a prompt
 * the owner typed opens theirs; a wake continues the request its launch was
 * made for; an automation run is positively nobody's ("none", which DevSpec
 * records as the running automation), and so is a check job DevSpec sent this
 * agent to rule (55d71b0c); a system notice, a command message with
 * no binding, or a wake nothing here launched, names nothing. Context
 * injections are not input and change nothing. Returns the kind of input, or
 * null when the message is not input.
 */
function bindSegmentForMessage(input: {
	text: string;
	customType: string | null;
	details: unknown;
	isRealUserMessage: boolean;
	incomingCommand?: { turnId: string; commandMessageId: string; requests?: readonly CommandRequestRef[] };
}): SegmentRequestKind | null {
	const chain = requestChain();
	const ledger = typedInputLedger();
	const { text, customType, details, isRealUserMessage, incomingCommand } = input;
	let kind: SegmentRequestKind | null = null;
	if (isRealUserMessage) {
		const userKind = classifyUserKind(text, customType);
		const firstInput = !chain?.turnActive;
		const leaf = firstInput ? leafWake : null;
		leafWake = null;
		let leafApplied = false;
		if (incomingCommand) {
			ledger.dropForMessage(text);
			kind = "command";
			const ids = (incomingCommand.requests ?? []).flatMap((ref) => {
				const id = chain?.openCommand({ provenanceRef: ref.provenanceRef, messageId: ref.messageId, fromOwner: ref.fromOwner === true,
					commandTurnId: incomingCommand.turnId, commandMessageId: incomingCommand.commandMessageId });
				return id ? [id] : [];
			});
			chain?.arrive(ids);
		} else if (userKind === "automation") {
			ledger.dropForMessage(text);
			kind = "automation";
			chain?.arriveNobody();
		} else if (userKind === "check_job") {
			// Nobody asked for a check: DevSpec sent it. Never a typed prompt, never
			// mirrored, and not an automation (no sessionless trail).
			ledger.dropForMessage(text);
			kind = "none";
			chain?.arriveNobody();
		} else if (userKind !== "local") {
			// A command message with no binding (a replay, a stray) or another
			// framed message: whose it is is not known here. Never a leaf's request.
			ledger.dropForMessage(text);
			kind = "untyped";
			chain?.arriveUnknown();
		} else if (ledger.takeForMessage(text)) {
			kind = "typed";
			lastTypedText = text;
			const id = chain?.openTyped();
			chain?.arrive(id ? [id] : []);
		} else if (leaf?.length && text === lastTypedText) {
			// The completion wake replayed the owner's last prompt: it is that wake's
			// turn, continuing the request whose work woke it.
			kind = "untyped";
			chain?.wake(leaf);
			leafApplied = true;
		} else {
			// Not typed here (another extension's send, the duplicate-tool recovery
			// follow-up): a run it starts names nothing; it joins a running one unchanged.
			kind = "untyped";
			chain?.arriveUntyped();
		}
		// A completion notice that was the leaf when this prompt started reached
		// the agent with it: its requests join, but never decide, the turn.
		if (leaf?.length && !leafApplied) chain?.wake(leaf, { alongside: true });
	} else if (customType === SYSTEM_NOTICE_CUSTOM_TYPE) {
		kind = "none";
		chain?.arriveUnknown();
	} else {
		const keys = wakeKeysFor(text, customType, details, chain?.knownKeys());
		if (!isWakeMessage(text, customType, keys)) return null;
		if (!runActive) {
			// Appended with no wake (Pi starts no run): the work has finished and
			// its notice is in the conversation, but no turn begins here.
			chain?.noteNotified(keys);
			return null;
		}
		const matched = chain ? chain.wake(keys) : false;
		kind = matched && chain?.currentRequestId() ? "wake" : "none";
	}
	if (kind) segmentInputKind = kind;
	refreshServeTool(chain);
	return kind;
}

function noteCommandTurnClosed(turnId: string | undefined): void {
	if (turnId && activeCommandTurnIdentity?.turnId === turnId) {
		activeCommandTurnIdentity = null;
	}
}

function ensureTurn(): void {
	if (turn) return;
	const bond = getBond();
	if (!bond?.connectionId) {
		debug("ensureTurn: not attached");
		return;
	}
	const revision = nextTurnRevision++;
	const receiptBatch = new DirectedQuestionReceiptBatch();
	receiptBatch.reset(revision);
	// A mid-run attach inherits what started the running segment (item 7a4d04fd);
	// a fresh run learns it from its first message.
	turn = { revision, tracker: new TurnTracker(pendingBackgroundTaskIds), trail: new TrailBuilder(), completionNeutral: false, receiptBatch, trailPostFence: new TrailPostFence(), trailDelivery: new TrailDeliveryState(), canPost: capturePostAuthority(), interval: null, posts: 0, lastPostAt: 0, ...(segmentInputKind ? { requestKind: segmentInputKind } : {}) };
	debug("ensureTurn: tracking (run-scoped)");
	turn.interval = setInterval(trailTick, TRAIL_TICK_MS);
	// Don't hold the process open for the trail timer in headless runs.
	if (typeof turn.interval.unref === "function") turn.interval.unref();
}

const assistantSpeechQueue = new AssistantSpeechQueue();
let localActivityPredecessor: { scope: string; attemptId: string } | null = null;

/**
 * Admission is independent of v2 speech, and is never started by a settle
 * callback. Only a prompt the owner typed here is a local turn (item
 * 7a4d04fd): automation runs, harness wakes, notices and the extension's own
 * sends never become one.
 */
function prepareLocalActivity(t: TurnState): Promise<string | null> {
	if (t.localActivityReady) return t.localActivityReady;
	const active = pump;
	if (!active || t.requestKind !== "typed" || t.completionNeutral || t.interaction || t.commandTurnId || t.commandMessageId) return Promise.resolve(null);
	const { connectionId, sessionId, attachedAt, speechAttachmentId, connectionCapability } = active.bond;
	if (!sessionId || !attachedAt || !speechAttachmentId || !connectionCapability) return Promise.resolve(null);
	const revision = t.revision;
	const current = () => turn === t && t.revision === revision && t.canPost() && pump === active && !active.stop &&
		active.bond.sessionId === sessionId && active.bond.speechAttachmentId === speechAttachmentId &&
		active.bond.connectionCapability === connectionCapability;
	const scope = { connection_id: connectionId, expected_session_id: sessionId,
		expected_attached_at: attachedAt, expected_attachment_id: speechAttachmentId };
	const key = JSON.stringify(scope);
	const attemptId = randomUUID();
	// A typed prompt's activity is source-less work too: background updates in
	// flight settle before it opens, and none start after (item 249a7090).
	const opening = sourceLessAttempts.open();
	t.localActivityReady = (async () => {
		await opening.settled;
		const resolved = await resolveToken();
		if (!resolved || !current()) return null;
		const admitted = await startLocalActivity({ scope, attemptId,
			previousAttemptId: localActivityPredecessor?.scope === key ? localActivityPredecessor.attemptId : null,
			current,
			onRefusal: refusal => {
				const notice = TrailDeliveryState.formatRefusal(refusal, "local pickup", "refused");
				if (lastCtx && safeHasUI(lastCtx)) notify(lastCtx, notice, "warning");
				else console.error(notice);
			},
			request: async args => {
				const raw = await callDevspec(resolved.token, "report_pickup", args, {
					lane: "pump", retry: "never", timeoutMs: TURN_LIFECYCLE_REQUEST_TIMEOUT_MS, connectionCapability,
					beforeSend: () => { if (!current()) throw new DevspecToolError("Local activity changed before admission."); },
				});
				const result = unwrapMcpResult(raw);
				if (result.isError) return extractPostSessionRefusal(result.details, result.text) ?? null;
				return result.details;
			} });
		if (admitted && current()) localActivityPredecessor = { scope: key, attemptId: admitted };
		return admitted;
	})().catch(() => null);
	return t.localActivityReady;
}

/** Consumed input is known at context, unlike turn_start (which precedes user events). */
function prepareAssistantSpeech(t: TurnState): Promise<void> {
	t.speechManaged = true; // Failure must never fall back to legacy normalization/finalization.
	const source = new AssistantSpeechSource();
	const active = pump;
	const bond = getBond();
	const connectionId = bond?.connectionId;
	const sessionId = bond?.sessionId;
	const attachedAt = bond?.attachedAt;
	const attachmentId = bond?.speechAttachmentId;
	const capability = bond?.connectionCapability;
	const generation = active?.generation;
	const current = () => Boolean(active && pump === active && active.generation === generation && !active.stop &&
		getBond()?.connectionId === connectionId && getBond()?.sessionId === sessionId &&
		getBond()?.attachedAt === attachedAt && getBond()?.speechAttachmentId === attachmentId && getBond()?.connectionCapability === capability);
	const firstScope = !t.speechScopeCaptured;
	t.speechScopeCaptured = true;
	const completeCommandIdentity = Boolean(t.commandTurnId) === Boolean(t.commandMessageId);
	const missingInteractionIdentity = t.occupancy?.kind === "interaction" && !t.interaction;
	// The v2 lane (item bf84793b, server migration 953): ordinary speech is
	// append-only — connection + source id + text, no expected_* scope and no
	// pinned attempt. The server lands the text in the live session and
	// annotates the open attempt/turn after the fact, so a scope that went stale
	// mid-turn can no longer wedge the post. The exact interaction path keeps
	// the v1 binding: its attempt is claim-token-bound by design (938).
	const isInteraction = t.occupancy?.kind === "interaction";
	if (firstScope && !isInteraction && active && connectionId && sessionId && capability && !t.completionNeutral) {
		const v2Args = Object.freeze({ connection_id: connectionId, ingest_version: 2 });
		const ready = (async () => {
			try {
				const resolved = await resolveToken();
				if (!resolved || !current()) return null;
				return Object.freeze({ args: v2Args, token: resolved.token });
			} catch { return null; }
		})();
		t.speechBinding = Object.freeze({ args: v2Args, current, capability, sessionId, ready });
	} else if (firstScope && active && connectionId && sessionId && attachedAt && attachmentId && capability && !t.completionNeutral && completeCommandIdentity && !missingInteractionIdentity) {
		const interaction = interactionIdentity(t.interaction);
		const args = Object.freeze({ connection_id: connectionId, expected_session_id: sessionId, expected_attached_at: attachedAt, expected_attachment_id: attachmentId,
			...(interaction ? exactInteractionContinuationArgs(interaction) : t.commandTurnId && t.commandMessageId
				? { command_turn_id: t.commandTurnId, command_message_id: t.commandMessageId }
				: { local_turn: true }),
		});
		// Freeze all authority before resolveToken/network work. The promise is cached
		// for this consumed input, not rerun at each provider round or on failure.
		const ready = (async () => {
			try {
				const resolved = await resolveToken();
				if (!resolved || !current()) return null;
				const raw = await callDevspec(resolved.token, "report_pickup", { ...args, speech_scope: true }, {
					lane: "pump", retry: "never", timeoutMs: TURN_LIFECYCLE_REQUEST_TIMEOUT_MS, connectionCapability: capability,
					beforeSend: () => { if (!current()) throw new DevspecToolError("Speech scope changed."); },
				});
				const result = unwrapMcpResult(raw);
				const details = result.details as Record<string, unknown> | undefined;
				if (!current() || result.isError || !details || typeof details.attempt_id !== "string" ||
					details.expected_session_id !== sessionId || details.expected_attached_at !== attachedAt || details.expected_attachment_id !== attachmentId) return null;
				return Object.freeze({ args: Object.freeze({ ...args, attempt_id: details.attempt_id }), token: resolved.token });
			} catch { return null; }
		})();
		t.speechBinding = Object.freeze({ args, current, capability, sessionId, ready });
	}
	t.assistantSpeech = { source, binding: t.speechBinding, model: replyModelArgs(), sessionBound: Boolean(sessionId) };
	return (t.speechBinding?.ready ?? Promise.resolve(null)).then(() => undefined);
}

/** Actual assistant messages only; journals contain no cap/claim/token and are not a replay outbox. */
function deliverAssistantSpeech(t: TurnState, message: unknown, append: (type: string, data: unknown) => void): void {
	// A notice-woken run is not room speech: it has no speech scope, so every text
	// used to end in a false "storage not confirmed". Its final message reaches the
	// room through the notice reply instead (6aad2b46).
	if (t.completionNeutral) return;
	// A check-job run is quiet (a868f41f): its text stays in this session, unless
	// one of its writes changed someone else's record (tell_person), after which its
	// messages are delivered like any other run's.
	if (!runSpeaks(segmentWake(t), t.tellPerson === true)) return;
	const captured = t.assistantSpeech;
	// A connection attached to no room (a standalone terminal answering local
	// prompts or claiming unattended automation runs) has no transcript to mirror
	// speech into, so there is nothing to store and nothing unconfirmed (0ba072df).
	// Only a turn that was attached to a room, or has been attached since, can fail
	// to store its speech, and that failure keeps its warning.
	if (captured && !captured.sessionBound && !getBond()?.sessionId) return;
	const record = captured?.source.finalize(message);
	if (!record) return;
	const binding = captured?.binding;
	append("devspec-assistant-speech", { ...record, connectionId: binding?.args.connection_id,
		expectedSessionId: binding?.args.expected_session_id ?? binding?.sessionId, expectedAttachedAt: binding?.args.expected_attached_at, expectedAttachmentId: binding?.args.expected_attachment_id,
		commandTurnId: binding?.args.command_turn_id, commandMessageId: binding?.args.command_message_id,
		interactionEventId: binding?.args.interaction_event_id ?? binding?.args.question_dismissal_event_id,
		...(binding?.args.ingest_version === 2 ? { ingestVersion: 2 } : {}) });
	trackTerminalPost(assistantSpeechQueue.enqueue(async () => {
		let stored = false;
		let attemptId: unknown;
		try {
			const ready = await binding?.ready;
			const scope = ready?.args;
			attemptId = scope?.attempt_id;
			if (scope && binding?.current() && assistantSpeechWithinBudget(record.text)) {
				if (ready && binding.current()) {
					const raw = await callDevspec(ready.token, "post_session_message", {
						...scope, assistant_source_id: record.assistantSourceId, message: record.text,
						phase: "answer", complete_turn: false, ...captured!.model,
					}, { lane: "pump", retry: "never", connectionCapability: binding.capability,
						beforeSend: () => { if (!binding.current()) throw new DevspecToolError("Speech scope changed."); } });
					// v2 carries no expected session: the receipt's expectation is the
					// bond's session at capture, and current() above guarantees the bond
					// has not moved since (the drop-on-move policy is unchanged).
					const receipt = parsePostSessionReceipt(raw, { connectionId: String(scope.connection_id), sessionId: binding.sessionId ?? String(scope.expected_session_id), phase: "answer", assistantSourceId: record.assistantSourceId });
					stored = receipt.status === "stored" || receipt.status === "idempotently_stored";
					if ("messageId" in receipt) noteOwnRoomMessage(receipt.messageId);
				}
			}
		} catch { /* Exact raw text and source remain in JSONL; never relabel or replay. */ }
		append("devspec-assistant-speech-receipt", { assistantSourceId: record.assistantSourceId, attemptId, stored });
		if (!stored) {
			const warning = "DevSpec: assistant speech storage not confirmed; original text retained in Pi session. No automatic replay.";
			if (safeHasUI(lastCtx)) notify(lastCtx, warning, "warning");
			else console.error(warning);
		}
	}));
}

// Per-turn telemetry (item 1906e21f): mechanical, zero-token. Accumulates from
// pi's own message_end usage; the report rides the settle answer post (when
// attached) AND the idle heartbeat (always, so sessionless agents show too).
const telemetry = new TelemetryCollector();
// Usage refusal (04a1fe8f; remote-ingress semantics.check_job.usage_refusal): while
// this Pi's model provider refuses it for usage, its status updates say until when,
// so DevSpec offers its check jobs to another agent instead of leaving them here.
const usageRefusal = new UsageRefusalReport();
/** Last settled usage plus runtime identity. Runtime-only refreshes preserve usage. */
let latestAgentStats: AgentStatsReport | null = null;
let runtimeStampTimer: ReturnType<typeof setTimeout> | null = null;

function runtimeAgentStats(ctx: ExtensionContext | null = lastCtx): AgentStatsReport {
	const model = ctx?.model;
	return refreshAgentStatsReport({
		previous: latestAgentStats,
		model: model ?? null,
		thinkingLevel: ctx?.thinkingLevel ?? null,
		supportedThinkingLevels: model ? getSupportedThinkingLevels(model) : undefined,
		context: ctx?.getContextUsage?.() ?? null,
	});
}

/** Coalesce model_select + thinking clamp into one immediate mechanical stamp. */
function scheduleRuntimeStamp(ctx: ExtensionContext): void {
	lastCtx = ctx;
	if (!pump) return;
	if (runtimeStampTimer) clearTimeout(runtimeStampTimer);
	runtimeStampTimer = setTimeout(() => {
		runtimeStampTimer = null;
		const active = pump;
		if (!active || active.stop) return;
		const stats = runtimeAgentStats(lastCtx);
		latestAgentStats = stats;
		void beatBusy(active.busy, stats);
	}, 0);
	if (typeof runtimeStampTimer.unref === "function") runtimeStampTimer.unref();
}

/** Settle the turn's usage into a wire report from the current context. */
function settleTelemetry(): AgentStatsReport {
	const settled = telemetry.settleTurn();
	const ctx = lastCtx;
	const model = ctx?.model;
	const contextBudget = takeContextBudgetReport();
	latestAgentStats = buildAgentStatsReport({
		turn: settled.turn,
		session: settled.session,
		model: model ?? null,
		thinkingLevel: ctx?.thinkingLevel ?? null,
		supportedThinkingLevels: model ? getSupportedThinkingLevels(model) : undefined,
		context: ctx?.getContextUsage?.() ?? null,
		contextBudget,
	});
	debug("context budget", {
		staticChars: contextBudget.static.systemPromptChars + contextBudget.static.activeToolDefinitionChars + contextBudget.static.contextFileChars + contextBudget.static.skillChars,
		injectedChars: contextBudget.injected.totalChars,
		resultCalls: contextBudget.toolResults.calls,
		resultChars: contextBudget.toolResults.chars,
	});
	return latestAgentStats;
}

/**
 * The `model` argument on `post_session_message`, or nothing.
 *
 * Distinct from the model inside `agent_stats`. That one is runtime telemetry —
 * what the agent is configured with right now. This one becomes the message's
 * `dispatch_model`, which is what the transcript renders as VIA …, and it is
 * about the row rather than the agent.
 *
 * Pi already had the value and never sent it here: over fourteen days to
 * 2026-09-07, 0 of 824 Pi messages carried `dispatch_model` while 15 of 37
 * OpenCode messages did (devspec:3def43ba). Extension-mechanical, so it costs
 * the model nothing and cannot be forgotten — which matters, because the
 * argument is deliberately optional and Claude Code's agents, who have to
 * remember it themselves, managed 6%.
 *
 * Prefer the settled report: that is the model that actually produced this turn.
 * Fall back to live context for posts that carry no report. Both halves must be
 * non-empty — the report writes "" for a field it could not resolve, and a blank
 * provider or id is worse than no stamp.
 */
function replyModelArgs(agentStats?: AgentStatsReport): Record<string, unknown> {
	const model = agentStats?.model ?? lastCtx?.model ?? null;
	const providerID = model?.provider?.trim();
	const modelID = model?.id?.trim();
	if (!providerID || !modelID) return {};
	return { model: { providerID, modelID } };
}

/** Bind before any await, including deferred segment/fence work. */
function capturePostAuthority(): () => boolean {
	const active = pump;
	const bond = getBond();
	const connectionId = bond?.connectionId;
	const sessionId = bond?.sessionId;
	const generation = active?.generation;
	return () => Boolean(active && pump === active && active.generation === generation &&
		active.bond.connectionId === connectionId && active.bond.sessionId === sessionId &&
		getBond()?.connectionId === connectionId && getBond()?.sessionId === sessionId &&
		(!active.stop || active.closing));
}

async function postToSession(message: string | undefined, opts: { phase?: string; completeTurn?: boolean; turnKind?: string; commandTurnId?: string; commandMessageId?: string; commandTurnUnbound?: boolean; localTurn?: boolean; interaction?: ExactInteractionContinuationIdentity; trailEvents?: unknown; expectedAttemptId?: string; timeoutMs?: number; isCurrent?: () => boolean; agentStats?: AgentStatsReport; callerSurfacesRefusal?: boolean; callerOwnsFailure?: boolean; onReceipt?: (status: "stored" | "idempotently_stored" | "skipped" | "rejected" | "malformed", refusal?: PostSessionRefusal) => void; onStepConflicts?: (conflicts: TrailStepConflicts) => void } = {}): Promise<boolean> {
	const active = pump;
	const bond = getBond();
	const ctx = lastCtx;
	const current = capturePostAuthority();
	const failure = (status: "skipped" | "rejected" | "malformed" | "unknown", callerSurfacesRefusal = false): false => {
		// No raw server/transport error, prompt, token, or thinking in diagnostics.
		debug("post delivery failed", { skipped: status === "skipped", rejected: status === "rejected", malformed: status === "malformed", unknown: status === "unknown" });
		// An Activity update's caller owns its failure: it resends what failed in
		// transit and reports a refusal itself (item 249a7090). The replay warning
		// below is for speech, which is never resent.
		if (!callerSurfacesRefusal && !opts.callerOwnsFailure) {
			const warning = `DevSpec remote: ${opts.turnKind === "local_prompt" ? "local prompt" : opts.phase === "trail" ? "trail" : "answer"} delivery ${status}; storage not confirmed. Not replaying automatically; check the room before resending.`;
			if (safeHasUI(ctx)) notify(ctx, warning, "warning");
			else console.error(warning);
		}
		return false;
	};
	// Every post lands in the room the connection is attached to; outside a room
	// nothing is sent, Activity included (item 249a7090: there is nowhere to show it).
	if (!active || !bond || !bond.sessionId) return failure("skipped");
	const authority = { connectionId: bond.connectionId, sessionId: bond.sessionId ?? null };
	const parkedIdentity = activeCommandTurnIdentity;
	const isCurrent = () => current() && (opts.isCurrent?.() ?? true);
	let resolved;
	try { resolved = await resolveToken(); } catch { return failure("skipped"); }
	if (!resolved || !isCurrent()) return failure("skipped");
	const args = {
		connection_id: authority.connectionId,
		...(opts.phase !== "trail" ? { message } : {}),
		agent_name: AGENT_NAME,
		...(opts.commandTurnId ? { command_turn_id: opts.commandTurnId } : {}),
		...(opts.commandMessageId ? { command_message_id: opts.commandMessageId } : {}),
		...(opts.commandTurnUnbound || opts.interaction ? { command_turn_unbound: true } : {}),
		...(opts.localTurn ? { local_turn: true } : {}),
		...(opts.interaction ? exactInteractionContinuationArgs(opts.interaction) : {}),
		// A background Activity update names the work its pickup opened (item 76d0b6cf,
		// DevSpec a79d06ab): DevSpec files it under exactly that work or refuses it, and
		// never under newer work that opened while it was in flight.
		...(opts.phase === "trail" && opts.expectedAttemptId && !opts.interaction ? { attempt_id: opts.expectedAttemptId } : {}),
		...(opts.phase ? { phase: opts.phase } : {}),
		...(opts.completeTurn === true ? { complete_turn: true } : opts.completeTurn === false ? { complete_turn: false } : {}),
		...(opts.turnKind ? { turn_kind: opts.turnKind } : {}),
		...(opts.trailEvents && Array.isArray(opts.trailEvents) && opts.trailEvents.length > 0
			? { trail_events: opts.trailEvents }
			: {}),
		...(opts.agentStats ? { agent_stats: opts.agentStats } : {}),
		...replyModelArgs(opts.agentStats),
	};

	const laneOpts = {
		lane: "pump" as const,
		retry: "never" as const,
		...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
		beforeSend: () => { if (!isCurrent()) throw new DevspecToolError("Post authority changed before send."); },
		...(opts.interaction && active.bond.connectionCapability ? { connectionCapability: active.bond.connectionCapability } : {}),
	};
	try {
		const raw = await callDevspec(resolved.token, "post_session_message", args, laneOpts);
		const receipt = parsePostSessionReceipt(raw, {
			...authority, phase: opts.phase ?? "answer", turnKind: opts.turnKind,
			...(opts.expectedAttemptId !== undefined ? { attemptId: opts.expectedAttemptId } : {}),
		});
		// onReceipt fires ONLY on a parsed server receipt (or storage) — never
		// for pre-send skips or response loss, so callers can tell a server-side
		// noop (activity completed, content refused) from "never reached".
		if (receipt.status !== "stored" && receipt.status !== "idempotently_stored") {
			const refusal = "refusal" in receipt ? receipt.refusal : undefined;
			opts.onReceipt?.(receipt.status, refusal);
			return failure(receipt.status, Boolean(opts.callerSurfacesRefusal && refusal));
		}
		opts.onReceipt?.(receipt.status);
		if (receipt.stepConflicts) opts.onStepConflicts?.(receipt.stepConflicts);
		debug("post stored", { idempotent: receipt.status === "idempotently_stored" });
		if (authority.sessionId && !receipt.diagnosticsOnly) noteOwnRoomMessage(receipt.messageId);
		if (isCurrent() && activeCommandTurnIdentity === parkedIdentity) {
			if (opts.completeTurn === true) noteCommandTurnClosed(opts.commandTurnId);
		}
		return true;
	} catch (err) {
		// Response loss may follow a successful write. Never turn UNKNOWN into
		// NOT STORED, and never replay non-idempotent speech/local_prompt.
		// Preserve the full structured server refusal object via onReceipt while
		// keeping user-facing warnings and debug logs privacy-safe (4e32d1a5).
		if (err instanceof DevspecToolError) {
			let callerSurfacesRefusal = false;
			if (err.raw !== undefined) {
				const parsed = parsePostSessionReceipt(err.raw, {
					...authority, phase: opts.phase ?? "answer", turnKind: opts.turnKind,
					...(opts.expectedAttemptId !== undefined ? { attemptId: opts.expectedAttemptId } : {}),
				});
				const refusal = ("refusal" in parsed ? parsed.refusal : undefined)
					?? extractPostSessionRefusal(err.raw);
				opts.onReceipt?.("rejected", refusal);
				callerSurfacesRefusal = Boolean(opts.callerSurfacesRefusal && refusal);
			}
			return failure("rejected", callerSurfacesRefusal);
		}
		return failure("unknown");
	}
}

/** Pi's own rows never count as unread for Pi; the post receipt names each one exactly (ce1ffca1). */
function noteOwnRoomMessage(messageId: string): void {
	try { pump?.roomSync?.store.markOwn([messageId]); }
	catch { debug("room storage unavailable", { errorPresent: true }); }
}

function trackTerminalPost(post: Promise<void>): void {
	pendingTerminalPosts.add(post);
	void post.then(
		() => pendingTerminalPosts.delete(post),
		() => pendingTerminalPosts.delete(post),
	);
}

/**
 * What woke this segment (a868f41f, criterion f9caa4fa): a notice batch, a check
 * job, or anything else. With DevSpec's tell_person mark it decides whether the
 * segment's text reaches the room (run-voice.ts), never the text itself.
 */
function segmentWake(t: TurnState): RunWake {
	if (t.completionNeutral && t.noticeReply) {
		return t.noticeReply.noticeIds.length > 0 ? "notice_needs_person" : "notice_for_the_record";
	}
	return t.tracker.userKind === "check_job" ? "check_job" : "person";
}

/** Quiet by what woke it: no speech, answer, trail or error notice in the room. */
function segmentIsQuiet(t: TurnState): boolean {
	return wakeIsQuiet(segmentWake(t));
}

function isAutomationSegment(t: TurnState): boolean {
	return t.workSubject?.kind === "automation_run" || t.requestKind === "automation" || t.tracker?.userKind === "automation";
}

function isCommandTurnUnbound(t: TurnState): boolean {
	// Every actionable remote command now has BOTH ids (extractor fails closed).
	// Interaction continuations are exact source-less generations too.
	return Boolean(t.interaction) || (!t.commandTurnId && !t.commandMessageId);
}

function interactionIdentity(run: ExactInteractionRun | undefined): ExactInteractionContinuationIdentity | undefined {
	return run?.identity;
}

function resetDirectedQuestionReceiptBatch(): void {
	if (!turn) return;
	turn.trailPostFence = turn.trailPostFence.rollover();
	turn.revision = nextTurnRevision++;
	turn.receiptBatch.reset(turn.revision);
}

function trailTick(): void {
	const t = turn;
	if (!t) return;
	const routing = trailRoute(t);
	if (!("route" in routing)) return;
	const { route } = routing;
	if (t.receiptBatch.deferTrail(t.revision)) return;
	const now = Date.now();
	if (t.interaction && now - (t.lastInteractionKeepaliveAt ?? 0) >= 60_000) {
		t.lastInteractionKeepaliveAt = now;
		void keepInteractionContinuationAlive(t.interaction);
	}
	if (now - t.lastPostAt < nextTrailDelayMs(t.posts)) return;
	// Only steps that are new or changed since DevSpec's last acknowledgement go,
	// and only when no update is in flight and any resend is due (item 249a7090).
	if (!t.trail.hasUnacknowledged || !t.trailDelivery.canSend(now)) return;
	t.posts += 1;
	t.lastPostAt = now;
	t.trailPostFence.track(sendTrailUpdate(t, route));
}

/** Where a segment's Activity goes: the identity its updates carry. */
interface TrailRoute {
	identity: {
		commandTurnId?: string;
		commandMessageId?: string;
		commandTurnUnbound?: boolean;
		localTurn?: boolean;
		interaction?: ExactInteractionContinuationIdentity;
	};
	/** Background work: the attempt its own pickup opened, which the receipt must name. */
	expectedAttemptId?: string;
	/** Background work: its place in SourceLessAttemptGate, checked again as the update starts. */
	generation?: number;
}

/**
 * Why a segment's steps do not go to Activity:
 * - `outside_room`: there is no room to show them in, so nothing is sent;
 * - `context_injection`: a run a context injection started leaves nothing in the room (60cf5f00);
 * - `awaiting_attempt`: the pickup that opens the work's attempt has not answered yet;
 * - `no_attempt`: background work whose pickup opened no attempt, so there is nothing to file them on;
 * - `superseded`: newer source-less work opened since, and DevSpec would file them under it.
 */
type TrailUnrouted = "outside_room" | "context_injection" | "awaiting_attempt" | "no_attempt" | "superseded";
type TrailRouting = { route: TrailRoute } | { unrouted: TrailUnrouted; awaitingAttempt?: Promise<string | null> };

/** Work DevSpec sent rather than a person asked for: a notice, a check job, an automation run. */
function isBackgroundSegment(t: TurnState): boolean {
	return t.completionNeutral || isNonChatWorkSubject(t.workSubject) || isAutomationSegment(t) || segmentIsQuiet(t);
}

/**
 * Where this segment's steps go (item 249a7090). Activity shows in a room, so
 * outside one nothing is sent. A person's command, prompt or question answer
 * posts under its own identity. A notice, check job or automation run posts
 * naming no command, which DevSpec files on the connection's newest working
 * source-less attempt (post_session_message has no field naming a background
 * attempt), so it goes only while its own attempt is confirmed and still the
 * newest source-less work Pi has opened (SourceLessAttemptGate).
 */
function trailRoute(t: TurnState): TrailRouting {
	if (!getBond()?.sessionId) return { unrouted: "outside_room" };
	if (isBackgroundSegment(t)) {
		if (t.commandTurnId || t.commandMessageId || t.interaction) return { unrouted: "no_attempt" };
		if (!sourceLessAttempts.isCurrent(t.workGeneration)) {
			return { unrouted: t.workGeneration === undefined ? "no_attempt" : "superseded" };
		}
		const attemptId = t.workSubjectAttemptId;
		if (attemptId) return { route: { identity: {}, expectedAttemptId: attemptId, generation: t.workGeneration } };
		return t.workSubjectPickupReady
			? { unrouted: "awaiting_attempt", awaitingAttempt: t.workSubjectPickupReady }
			: { unrouted: "no_attempt" };
	}
	if (t.tracker.userKind === "harness" && !t.tracker.harnessSpeechAllowed) return { unrouted: "context_injection" };
	return {
		route: {
			identity: {
				commandTurnId: t.commandTurnId,
				commandMessageId: t.commandMessageId,
				commandTurnUnbound: isCommandTurnUnbound(t),
				localTurn: isCommandTurnUnbound(t) && !t.interaction,
				interaction: interactionIdentity(t.interaction),
			},
		},
	};
}

type TrailSendOutcome = "stored" | "nothing" | "busy" | "in_transit" | "refused" | "stale" | "superseded";

/**
 * Send the steps DevSpec has not acknowledged, once (item 249a7090).
 * - Stored: they are acknowledged, and a step that changed again meanwhile
 *   stays owed. Steps the receipt lists in `step_conflicts` were not stored
 *   (their numbers belong to other steps in this work): they are not
 *   acknowledged, they get new numbers and go again; DevSpec's reply is kept
 *   and what happened is said in plain words.
 * - Failed in transit (a timeout, a connection error, a lost response: no
 *   answer from DevSpec at all): nothing is acknowledged, so the same steps go
 *   again after `trailRetryDelayMs`; a resend is safe because DevSpec replaces a
 *   step that arrives again under its number.
 * - Refused (DevSpec answered and did not store them, or filed them under other
 *   work): Activity for this work stops, and the reason is kept and shown.
 * - Superseded or stale: newer source-less work opened, or the room changed,
 *   so there is nowhere left for them; the closing send counts them.
 * The builder and delivery state are captured up front: a segment boundary can
 * swap them while this is in flight.
 */
async function sendTrailUpdate(t: TurnState, route: TrailRoute): Promise<TrailSendOutcome> {
	const trail = t.trail;
	const delivery = t.trailDelivery;
	const update: TrailUpdate | null = trail.unacknowledged();
	if (!update) return "nothing";
	if (!delivery.begin(Date.now())) return "busy";
	let refusedStatus: TrailStopStatus | undefined;
	let refusal: PostSessionRefusal | undefined;
	let conflicts: TrailStepConflicts | undefined;
	const send = () => postToSession(undefined, {
		phase: "trail",
		isCurrent: t.canPost,
		...route.identity,
		...(route.expectedAttemptId ? { expectedAttemptId: route.expectedAttemptId } : {}),
		trailEvents: update.events,
		timeoutMs: TURN_LIFECYCLE_REQUEST_TIMEOUT_MS,
		callerOwnsFailure: true,
		onReceipt: (status, reason) => {
			if (status !== "stored" && status !== "idempotently_stored") refusedStatus = status;
			if (reason) refusal = reason;
		},
		onStepConflicts: (found) => { conflicts = found; },
	});
	// Background work goes through the gate: it starts only while its work is still
	// the newest source-less work, and newer work waits for it before opening.
	const sending = route.generation !== undefined ? sourceLessAttempts.run(route.generation, send) : send();
	if (!sending) {
		delivery.abandon("superseded");
		debug("trail superseded", { owedSteps: trail.unacknowledgedCount });
		return "superseded";
	}
	const stored = await sending;
	if (stored) {
		trail.acknowledge(update, conflicts?.seqs);
		delivery.stored(conflicts);
		if (conflicts) {
			const renumbered = trail.renumber(conflicts.seqs);
			debug("trail step conflicts", { conflicts: conflicts.seqs.length, renumbered, firstConflict: conflicts.seqs[0] });
			const notice = trailStepConflictNotice(conflicts);
			if (safeHasUI(lastCtx)) notify(lastCtx, notice, "warning");
			else console.error(notice);
		}
		return "stored";
	}
	if (refusedStatus) {
		delivery.refused(refusedStatus, refusal);
		const cause = trailRefusalCause(refusal);
		debug("trail refused", { skipped: refusedStatus === "skipped", rejected: refusedStatus === "rejected", malformed: refusedStatus === "malformed",
			attemptMismatch: cause === "filed_elsewhere", workClosed: cause === "work_closed", noOpenWork: cause === "no_open_work",
			notConnected: cause === "not_connected", roomMovedOn: cause === "room_moved_on", notSaved: cause === "not_saved", needsContinuation: cause === "needs_continuation",
			owedSteps: trail.unacknowledgedCount });
		const notice = delivery.refusalNotice();
		if (notice) {
			if (safeHasUI(lastCtx)) notify(lastCtx, notice, "warning");
			else console.error(notice);
		}
		return "refused";
	}
	if (!t.canPost()) {
		// The connection or room this segment belonged to changed before DevSpec
		// answered: there is no longer anywhere for these steps to go.
		delivery.abandon("room_changed");
		debug("trail abandoned", { owedSteps: trail.unacknowledgedCount });
		return "stale";
	}
	const waitMs = delivery.failedInTransit(Date.now());
	debug("trail failed in transit", { failures: delivery.consecutiveFailures, retryInMs: waitMs, owedSteps: trail.unacknowledgedCount });
	return "in_transit";
}

/** Why owed steps did not reach the room's Activity, in the person's words. */
function undeliveredStepsWhy(reason: TrailUnrouted | "room_changed" | "unconfirmed"): string {
	switch (reason) {
		case "no_attempt": return "DevSpec did not open a place for this work when it started, so there was nowhere to put them";
		case "superseded": return "newer work started on this connection first, and DevSpec would have filed them under it";
		case "room_changed": return "this Pi's connection or room changed before they were sent";
		default: return "DevSpec did not confirm them";
	}
}

/** Count owed steps in the terminal: undelivered steps are never dropped silently. */
function reportUndeliveredSteps(count: number, reason: TrailUnrouted | "room_changed" | "unconfirmed"): void {
	const steps = `${count} Activity step${count === 1 ? "" : "s"} from this work`;
	const warning = reason === "unconfirmed"
		? `DevSpec remote: ${steps} may be missing from the room's Activity: ${undeliveredStepsWhy(reason)}.`
		: `DevSpec remote: ${steps} ${count === 1 ? "is" : "are"} missing from the room's Activity: ${undeliveredStepsWhy(reason)}.`;
	if (safeHasUI(lastCtx)) notify(lastCtx, warning, "warning");
	else console.error(warning);
}

/**
 * Before the post that closes a segment's work (its answer, error or completion),
 * send every step DevSpec has not acknowledged, so the work is never closed ahead
 * of its own steps; the closing post itself carries none (item 249a7090).
 * At most TRAIL_CLOSING_ATTEMPTS sends, waiting `trailRetryDelayMs` after each
 * failure in transit. Steps that are still owed afterwards, or that had nowhere
 * to go in the room (no attempt of their own, newer work in the way, the room
 * changed), are counted in the terminal. A refusal was already reported when it
 * happened. Outside a room, and for a run a context injection started, nothing
 * is sent by design: Activity shows only in a room.
 */
async function flushTrailBeforeClose(t: TurnState, attempts = TRAIL_CLOSING_ATTEMPTS): Promise<void> {
	if (!t.trail?.hasUnacknowledged) return;
	// Decided before the first await: message_start may reuse the segment object.
	let routing = trailRoute(t);
	if ("unrouted" in routing && routing.awaitingAttempt) {
		const generation = t.workGeneration;
		const attemptId = await routing.awaitingAttempt;
		routing = !attemptId ? { unrouted: "no_attempt" }
			: !sourceLessAttempts.isCurrent(generation) ? { unrouted: "superseded" }
			: { route: { identity: {}, expectedAttemptId: attemptId, generation } };
	}
	if (!("route" in routing)) {
		const owed = t.trail.unacknowledgedCount;
		debug("trail not sent", { owedSteps: owed, attached: routing.unrouted !== "outside_room" });
		if (routing.unrouted !== "outside_room" && routing.unrouted !== "context_injection") {
			reportUndeliveredSteps(owed, routing.unrouted === "awaiting_attempt" ? "no_attempt" : routing.unrouted);
		}
		return;
	}
	const { route } = routing;
	// The question receipt that owns this batch closed the turn (canonical receipt takeover).
	if (t.receiptBatch?.suppressEmptyFallback(t.revision)) return;
	await t.trailPostFence?.drain();
	// The closing sends keep their own count: a live resend that was due later
	// must not hold the answer back longer than the closing schedule says.
	t.trailDelivery.restartBackoff();
	for (let sent = 0; sent < attempts && t.trail.hasUnacknowledged && !t.trailDelivery.stopped; sent += 1) {
		const waitMs = t.trailDelivery.waitMs(Date.now());
		if (waitMs > 0) await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
		t.trailDelivery.resendNow();
		const outcome = await sendTrailUpdate(t, route);
		if (outcome !== "stored" && outcome !== "in_transit") break;
	}
	if (t.trail.hasUnacknowledged && !t.trailDelivery.refusedByDevspec) {
		reportUndeliveredSteps(t.trail.unacknowledgedCount, t.trailDelivery.localStop ?? "unconfirmed");
	}
}

/**
 * Explicitly close this connection's activity attempt (item 2c20337a). The
 * busy:false heartbeat is deliberately discarded server-side while the
 * attempt's lease is fresh (anti-flap, 8792f549), so a turn that ends WITHOUT
 * a complete_turn post — aborted, empty, or the answer post failed — would
 * otherwise strand the Working indicator until lease expiry. report_complete
 * is the explicit channel; idempotent when the attempt already closed.
 */
/**
 * Say that this segment has started one exact room command (item 7b693c1b).
 *
 * DevSpec no longer treats a busy report as starting a delivered command: a busy
 * sampled while the previous turn was ending used to mark the next command started,
 * and that turn's late finish then closed it before the agent saw it (DevSpecV2
 * 6d767a58). Only the host saying which command it started starts one, so Pi names
 * the command turn and message here. Best-effort: Working is a view, and the turn
 * never waits on or fails with this report.
 */
async function reportCommandPickup(commandTurnId: string, commandMessageId: string, stillCurrent: () => boolean): Promise<void> {
	const active = pump;
	if (!active || active.stop) return;
	const authority = capturePumpAuthority({ generation: active.generation, connectionId: active.bond.connectionId });
	const resolved = await resolveToken();
	if (!resolved || !stillCurrent() || pump !== active || active.stop || !isPumpAuthorityCurrent(authority, {
		generation: active.generation,
		connectionId: active.bond.connectionId,
	})) return;
	try {
		await callDevspec(resolved.token, "report_pickup", {
			connection_id: authority.connectionId,
			command_turn_id: commandTurnId,
			command_message_id: commandMessageId,
		}, { timeoutMs: TURN_LIFECYCLE_REQUEST_TIMEOUT_MS, lane: "pump", retry: "never",
			beforeSend: () => { if (!stillCurrent()) throw new DevspecToolError("Command segment changed before pickup."); },
		});
	} catch {
		/* busy presence, the answer's own completion and lease expiry remain */
	}
}

/**
 * Open or refresh a source-less working attempt for a non-command wake/work
 * subject (`server_notice`, `system_notice`, `check_job`, `automation_run`, or
 * sessionless `terminal`) WITHOUT touching any waiting room command (item 2145bd84).
 * Never mixed with command_turn_id, attempt_id, local_activity_version, speech_scope,
 * or interaction identity.
 */
async function reportWorkSubjectPickup(workSubject: NonCommandWorkSubject, stillCurrent: () => boolean): Promise<string | null> {
	const active = pump;
	if (!active || active.stop) return null;
	const authority = capturePumpAuthority({ generation: active.generation, connectionId: active.bond.connectionId });
	const resolved = await resolveToken();
	if (!resolved || !stillCurrent() || pump !== active || active.stop || !isPumpAuthorityCurrent(authority, {
		generation: active.generation,
		connectionId: active.bond.connectionId,
	})) return null;
	try {
		const raw = await callDevspec(resolved.token, "report_pickup", {
			connection_id: authority.connectionId,
			work_subject: workSubject,
		}, { timeoutMs: TURN_LIFECYCLE_REQUEST_TIMEOUT_MS, lane: "pump", retry: "never",
			beforeSend: () => { if (!stillCurrent()) throw new DevspecToolError("Work segment changed before pickup."); },
		});
		const receipt = unwrapMcpResult(raw);
		const data = receipt.details && typeof receipt.details === "object" && !Array.isArray(receipt.details)
			? (receipt.details as Record<string, unknown>) : null;
		if (receipt.isError || typeof data?.attempt_id !== "string" || !data.attempt_id.trim()) return null;
		return data.attempt_id.trim();
	} catch {
		/* busy presence, heartbeat work_subject and lease expiry remain */
		return null;
	}
}

/**
 * A wake's pickup is in flight and the pump is still on that wake (item 76d0b6cf).
 * Until DevSpec answers the pickup, the busy heartbeat and the poll carry neither
 * busy nor the work subject: either can open a working record of its own, so
 * sending one beside the pickup opened two records for one wake, and Pi closed only
 * the one its pickup returned, leaving Working on for the other's five-minute lease.
 */
function wakeAdmissionPending(active: PumpState): boolean {
	return active.admittingWake !== undefined && workSubjectEquals(active.admittingWake, active.workSubject);
}

function startWorkSubjectPickup(t: TurnState, workSubject: NonCommandWorkSubject): void {
	// Never call non-command `report_pickup({ work_subject })` while a room command
	// attempt is still working (directly on this turn or parked waiting on background
	// work in `activeCommandTurnIdentity`), because the server's non-command pickup
	// can reuse the latest working attempt and overwrite the room command's subject
	// (decisions 6459a009 & a2d9f38f).
	if (
		t.workSubjectPickupSent ||
		t.interaction ||
		t.commandTurnId ||
		t.commandMessageId ||
		t.localActivityReady ||
		activeCommandTurnIdentity
	) return;
	const revision = t.revision;
	t.workSubjectPickupSent = true;
	// Older background work stops sending now, and this attempt opens only once its
	// updates in flight have settled, so none of them can land on this work (249a7090).
	const opening = sourceLessAttempts.open();
	t.workGeneration = opening.generation;
	t.workSubjectPickupReady = opening.settled.then(() => reportWorkSubjectPickup(
		workSubject,
		() => t.canPost() && t.revision === revision && (turn === t || turn === null),
	)).then((attemptId) => {
		if (attemptId && t.revision === revision) {
			t.workSubjectAttemptId = attemptId;
		}
		return attemptId;
	});
	// Every wake, in a room or not, holds its busy report until its pickup answers
	// (wakeAdmissionPending), then reports busy at once.
	const active = pump;
	if (active) {
		active.admittingWake = workSubject;
		void t.workSubjectPickupReady.finally(() => {
			if (active.admittingWake !== workSubject) return;
			delete active.admittingWake;
			if (pump === active && active.busy && t.canPost() && t.revision === revision && workSubjectEquals(active.workSubject, workSubject)) void beatBusy(true);
		});
	}
}

async function reportComplete(reason: string, commandTurnId?: string, commandMessageId?: string, commandTurnUnbound = false, interaction?: ExactInteractionContinuationIdentity, prePersistenceFailure = false, stillCurrent: () => boolean = () => true, localAttemptId?: string): Promise<boolean> {
	const active = pump;
	if (!active || (active.stop && !active.closing)) return false;
	const authority = capturePumpAuthority({ generation: active.generation, connectionId: active.bond.connectionId });
	const resolved = await resolveToken();
	if (!resolved || !stillCurrent()) return false;
	if (pump !== active || !isPumpAuthorityCurrent(authority, {
		generation: active.generation,
		connectionId: active.bond.connectionId,
	}) || (active.stop && !active.closing)) return false;
	try {
		const raw = await callDevspec(resolved.token, "report_complete", {
			connection_id: authority.connectionId,
			reason,
			...(commandTurnId ? { command_turn_id: commandTurnId } : {}),
			...(commandMessageId ? { command_message_id: commandMessageId } : {}),
			...(commandTurnUnbound && !interaction && !localAttemptId ? { command_turn_unbound: true } : {}),
			...(localAttemptId ? { attempt_id: localAttemptId } : {}),
			...(interaction ? exactInteractionContinuationArgs(interaction) : {}),
			...(prePersistenceFailure ? { interaction_pre_persistence_failure: true } : {}),
		}, { timeoutMs: TURN_LIFECYCLE_REQUEST_TIMEOUT_MS, lane: "pump", ...(interaction && active.bond.connectionCapability ? { connectionCapability: active.bond.connectionCapability } : {}),
			beforeSend: () => { if (!stillCurrent()) throw new DevspecToolError("Completion observation changed before send."); },
		});
		const receipt = unwrapMcpResult(raw);
		const completed = receipt.details as Record<string, unknown> | undefined;
		if (receipt.isError || completed?.connection_id !== authority.connectionId || completed.phase !== "done" ||
			(interaction && completed.attempt_id !== interaction.attemptId) ||
			(localAttemptId && completed.attempt_id !== localAttemptId) ||
			(commandTurnId && completed.command_turn_id !== commandTurnId) || !stillCurrent()) return false;
		// The command is closed: drop any never-taken binding strays for it so a
		// later terminal input with identical text cannot inherit them (6f4136d8).
		commandTurnBindings.forgetByCommand(commandTurnId, commandMessageId);
		// The turn's response styles close with it (item 6a511dab).
		if (commandTurnId) activeCommandStyles.delete(commandTurnId);
		// reportComplete closes the command turn server-side — forget the parked
		// identity so later wakes post unbound instead of fencing (759f2818).
		noteCommandTurnClosed(commandTurnId);
		return true;
	} catch {
		/* lease expiry + disconnect remain backstops for best-effort callers */
		return false;
	}
}

/** Freeze identity before awaiting: message_start may reuse the segment object. */
async function completeTurnActivity(t: TurnState, reason: string, current: () => boolean = t.canPost): Promise<boolean> {
	const { commandTurnId, commandMessageId, localActivityReady, workSubjectPickupSent, workSubjectAttemptId, workSubjectPickupReady } = t;
	const interaction = interactionIdentity(t.interaction);
	if (commandTurnId || interaction) return reportComplete(reason, commandTurnId, commandMessageId, false, interaction, false, current);
	if (workSubjectPickupSent) {
		// Target the exact source-less attempt_id returned by report_pickup({ work_subject }),
		// never generic command_turn_unbound: true, so a late finalizer can never close a newer
		// source-less wake or terminal prompt attempt (requirement 4284a43c).
		const attemptId = workSubjectAttemptId ?? (workSubjectPickupReady ? await workSubjectPickupReady : null);
		if (!attemptId || !current()) return false;
		return reportComplete(reason, undefined, undefined, false, undefined, false, current, attemptId);
	}
	const attemptId = await localActivityReady;
	if (!attemptId || !current()) return false;
	return reportComplete(reason, undefined, undefined, false, undefined, false, current, attemptId);
}

/** Cap for the provider's own error text inside the room bubble. */
const TERMINAL_ERROR_PROVIDER_CHARS = 2_000;

/**
 * Room-facing render of a terminal provider error (item e99d158b). Customer
 * copy: what happened and what to do next — no internals, no ids. Display
 * only by owner direction: no retry affordance, no replaying the owner's
 * command — the human fixes the cause and sends the next message; whatever
 * they originally said is still in the agent's context.
 */
export function renderTerminalErrorPost(errorMessage: string): string {
	const cleaned = errorMessage.replace(/\r/g, "").trim();
	const detail = cleaned.length > TERMINAL_ERROR_PROVIDER_CHARS
		? `${cleaned.slice(0, TERMINAL_ERROR_PROVIDER_CHARS)}…`
		: cleaned;
	// Four-backtick fence: the provider text itself may contain backticks.
	return `**I couldn't finish that — the model provider returned an error:**\n\n\`\`\`\`\n${detail}\n\`\`\`\`\n\nFix the cause in the terminal (for example, an expired key or a provider balance that needs topping up), then send another message here and I'll carry on.`;
}

/**
 * Post the reason a run died on a terminal provider error (item e99d158b),
 * replacing the silent reportComplete fallback for that case only. The
 * phase "error" post finalizes an open bubble in the explicit error state
 * AND completes the activity (turn_error) server-side. When nothing streamed
 * this segment the server deliberately refuses to invent a bubble
 * (noop_error → receipt "skipped") but still completes the activity — so the
 * reason is re-posted once as a plain message: a first-call failure must
 * never be invisible either. Pre-send skips and lost responses never fall
 * back (no receipt = no server action = no double-post risk).
 */
async function reportTerminalError(t: TurnState, agentStats: AgentStatsReport | null): Promise<void> {
	if (!t.terminalError) return;
	// Everything read from the segment is read before the first await:
	// message_start may reuse the segment object for the next input.
	// Nobody in the room asked for a quiet or notice run; the provider's error stays in Pi (a868f41f).
	const staysInPi = segmentIsQuiet(t) || t.completionNeutral || (typeof getBond === "function" && !getBond()?.sessionId);
	const identity = {
		commandTurnId: t.commandTurnId,
		commandMessageId: t.commandMessageId,
		commandTurnUnbound: isCommandTurnUnbound(t),
		localTurn: isCommandTurnUnbound(t) && !t.interaction,
		interaction: interactionIdentity(t.interaction),
	};
	const message = renderTerminalErrorPost(t.terminalError);
	// The steps go first, whoever woke the run; the error post closes the work and
	// carries none (item 249a7090).
	await flushTrailBeforeClose(t);
	if (staysInPi) return;
	let receipt: "stored" | "idempotently_stored" | "skipped" | "rejected" | "malformed" | undefined;
	let errorRefusal: PostSessionRefusal | undefined;
	const stored = await postToSession(message, {
		...identity, phase: "error", completeTurn: true, isCurrent: t.canPost,
		agentStats: agentStats ?? undefined,
		callerSurfacesRefusal: true,
		onReceipt: (status, refusal) => {
			receipt = status;
			if (refusal) errorRefusal = refusal;
		},
	});
	if (!stored && errorRefusal && receipt !== "skipped") {
		const notice = TrailDeliveryState.formatRefusal(errorRefusal, "error", receipt && receipt !== "stored" && receipt !== "idempotently_stored" ? receipt : "refused");
		if (safeHasUI(lastCtx)) notify(lastCtx, notice, "warning");
		else console.error(notice);
	}
	if (receipt === "skipped") {
		// noop_error: no open bubble existed; the activity is already closed
		// (turn_error). This second post is transcript-only — omit complete_turn.
		let fallbackStatus: "skipped" | "rejected" | "malformed" | undefined;
		let fallbackRefusal: PostSessionRefusal | undefined;
		const fallbackStored = await postToSession(message, {
			...identity, phase: "answer", isCurrent: t.canPost,
			callerSurfacesRefusal: true,
			onReceipt: (status, refusal) => {
				if (status !== "stored" && status !== "idempotently_stored") fallbackStatus = status;
				if (refusal) fallbackRefusal = refusal;
			},
		});
		if (!fallbackStored && fallbackRefusal) {
			const notice = TrailDeliveryState.formatRefusal(fallbackRefusal, "answer", fallbackStatus ?? "refused");
			if (safeHasUI(lastCtx)) notify(lastCtx, notice, "warning");
			else console.error(notice);
		}
	}
	// Parity with reportComplete's success cleanup: the server acted on the
	// command turn (stored it, or completed it via noop_error), so drop the
	// binding/style strays and unpark the identity. On rejected/malformed or a
	// lost response we know nothing — leave them, as reportComplete does.
	if (stored || receipt === "skipped") {
		commandTurnBindings.forgetByCommand(t.commandTurnId, t.commandMessageId);
		if (t.commandTurnId) activeCommandStyles.delete(t.commandTurnId);
		noteCommandTurnClosed(t.commandTurnId);
	}
}

/** Start the exact event/claim-bound activity before Pi can persist or execute it. */
async function startInteractionContinuation(
	active: PumpState,
	event: DirectedQuestionEventV1,
): Promise<ReturnType<typeof parseInteractionContinuationStartResult>> {
	if (pump !== active || active.stop) throw new Error("interaction pump authority changed");
	const authority = capturePumpAuthority({ generation: active.generation, connectionId: active.bond.connectionId });
	// The continuation's attempt is source-less work: background updates in flight
	// settle before it opens, and none start after (item 249a7090).
	await sourceLessAttempts.open().settled;
	if (pump !== active || active.stop) throw new Error("interaction pump authority changed");
	const resolved = await resolveToken();
	if (!resolved) throw new Error("interaction continuation requires authentication");
	const raw = await callDevspec(resolved.token, "report_pickup", {
		connection_id: authority.connectionId,
		...interactionContinuationStartArgs(event),
	}, { timeoutMs: TURN_LIFECYCLE_REQUEST_TIMEOUT_MS, lane: "pump", connectionCapability: active.bond.connectionCapability });
	const { details, isError, text } = unwrapMcpResult(raw);
	if (isError) throw new Error(text || "exact interaction report_pickup failed");
	return parseInteractionContinuationStartResult(details);
}

function interactionRunIsLive(run: ExactInteractionRun): boolean {
	return activeInteractionRun(run.active) === run;
}

async function keepInteractionContinuationAlive(run: ExactInteractionRun): Promise<boolean> {
	if (!interactionRunIsLive(run) || !interactionAuthorityCurrent(run.authority)) return false;
	const resolved = await resolveToken();
	if (!resolved || !interactionRunIsLive(run) || !interactionAuthorityCurrent(run.authority)) return false;
	try {
		const raw = await callDevspec(resolved.token, "report_keepalive", {
			connection_id: run.authority.connectionId,
			...exactInteractionContinuationArgs(run.identity),
		}, { timeoutMs: TURN_LIFECYCLE_REQUEST_TIMEOUT_MS, lane: "pump", connectionCapability: run.authority.connectionCapability });
		const { details, isError } = unwrapMcpResult(raw);
		const record = details && typeof details === "object" && !Array.isArray(details)
			? (details as Record<string, unknown>)
			: null;
		if (isError || record?.renewed === false) {
			debug("interaction keepalive failed", {
				isError,
				renewed: record?.renewed === true,
				errorPresent: true,
			});
			if (record && lastCtx) {
				notify(
					lastCtx,
					TrailDeliveryState.formatRefusal(record, "keepalive", isError ? "rejected" : "refused"),
					"warning",
				);
			}
			return false;
		}
		return interactionRunIsLive(run) && interactionAuthorityCurrent(run.authority);
	} catch (error) {
		const refusal = extractPostSessionRefusal(error instanceof DevspecToolError ? error.raw : null);
		debug("interaction keepalive failed", { isError: true, renewed: false, errorPresent: true });
		if (refusal && lastCtx) {
			notify(
				lastCtx,
				TrailDeliveryState.formatRefusal(refusal, "keepalive", "refused"),
				"warning",
			);
		}
		return false;
	}
}

async function releaseInteractionBeforePersistence(run: ExactInteractionRun, reason: string): Promise<boolean> {
	if (run.application !== "starting") return false;
	const resolved = await resolveToken();
	if (!resolved) {
		retainInteractionReleaseRetry(run);
		return false;
	}
	try {
		await callDevspec(resolved.token, "report_complete", {
			connection_id: run.authority.connectionId,
			reason,
			...exactInteractionContinuationArgs(run.identity),
			interaction_pre_persistence_failure: true,
		}, {
			timeoutMs: TURN_LIFECYCLE_REQUEST_TIMEOUT_MS,
			lane: "pump",
			connectionCapability: run.authority.connectionCapability,
		});
		run.application = "released";
		run.active.pendingInteractionReleases.delete(run.identity.eventId);
		armInteractionRetryWake(run.active);
		interactionRunsByEvent.delete(run.details.event.event_id);
		if (startingInteractionRun === run) startingInteractionRun = null;
		return true;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (/already_terminal|already_applied|already_released|stale_claim|source_session_(?:unavailable|changed)/i.test(message)) {
			run.application = "released";
			run.active.pendingInteractionReleases.delete(run.identity.eventId);
			interactionRunsByEvent.delete(run.identity.eventId);
			return true;
		}
		retainInteractionReleaseRetry(run);
		return false;
	}
}

/**
 * Post a captured segment's answer. The SEGMENT is the delivery unit
 * (b1fb756a): called at run end (settleTurn) AND at a mid-run user-message
 * boundary (splitTurnAtBoundary). Returns true when a final answer post with
 * complete_turn landed (that post closes the activity attempt itself).
 * completeTurn defaults true (run end / new user message). A text-only
 * mid-run close (f0df6c3e) passes false: the bubble is finished, work is not.
 */
async function postSegmentAnswer(t: TurnState, agentStats: AgentStatsReport | null, why: string, completeTurn = true): Promise<boolean> {
	// Activity first (item 249a7090): every step DevSpec has not acknowledged goes
	// before anything below can close this work, and nothing below carries steps.
	// Where they go (a person's command, or a notice's, check job's or automation's
	// own attempt) and whether they go at all is trailRoute's.
	await flushTrailBeforeClose(t);
	// A notice-woken segment answers its notices, never a command. Its final
	// message goes to the room as their reply and it posts no transcript (6aad2b46).
	if (t.completionNeutral) {
		if (t.noticeReply) await deliverNoticeReply(t.noticeReply, agentStats, t.tellPerson === true);
		return false;
	}
	if (!remoteRunActivityPolicy(t.completionNeutral).reportTranscript) return false;
	// A quiet segment (a check job) posts no answer. If a write of its own was
	// marked tell_person, its messages already went out as speech (a868f41f).
	if (segmentIsQuiet(t)) {
		// A notice delivered between the steps of a check-job run has no other voice:
		// the run's final message is its reply, as for a notice run (da5cfae5). Once
		// tell_person made the run speak, that message already reached the room.
		if (t.noticeReply && t.tellPerson !== true) await deliverNoticeReply(t.noticeReply, agentStats, false);
		return false;
	}
	const plan = t.speechManaged || !getBond()?.sessionId ? { kind: "none" as const } : planSettle(t.tracker, true);
	debug("settle segment", { completeTurn, planFinal: plan.kind === "final", planMirror: plan.kind === "local_mirror", owedSteps: t.trail.unacknowledgedCount, answerChars: t.tracker.lastAssistantText.length, pendingBg: t.tracker.pendingBackgroundTasks().length, harness: t.tracker.userKind === "harness", bound: Boolean(t.commandTurnId || t.commandMessageId) });
	// Context-injection / leftover harness segments never leave room content
	// (60cf5f00). A background-completion wake MAY speak (its own bubble), and
	// its steps went to Activity above like any segment's.
	if (t.tracker.userKind === "harness" && !t.tracker.harnessSpeechAllowed) return false;
	const surfaceRefusal = (
		label: "trail" | "answer" | "local prompt" | "error" | "message",
		status: "skipped" | "rejected" | "malformed" | undefined,
		refusal: PostSessionRefusal | undefined,
	): void => {
		if (!refusal) return;
		const notice = TrailDeliveryState.formatRefusal(refusal, label, status ?? "refused");
		if (safeHasUI(lastCtx)) notify(lastCtx, notice, "warning");
		else console.error(notice);
	};
	if (plan.kind === "final") {
		// phase 'answer' closes the work; DevSpec keeps the steps it already holds.
		const localTurn = isCommandTurnUnbound(t) && !t.interaction;
		let status: "skipped" | "rejected" | "malformed" | undefined;
		let refusal: PostSessionRefusal | undefined;
		const stored = await postToSession(plan.message, {
			phase: "answer", completeTurn, isCurrent: t.canPost, commandTurnId: t.commandTurnId, commandMessageId: t.commandMessageId,
			commandTurnUnbound: isCommandTurnUnbound(t), localTurn, interaction: interactionIdentity(t.interaction),
			agentStats: agentStats ?? undefined,
			callerSurfacesRefusal: true,
			onReceipt: (s, r) => {
				if (s !== "stored" && s !== "idempotently_stored") status = s;
				if (r) refusal = r;
			},
		});
		if (!stored) surfaceRefusal("answer", status, refusal);
		return stored;
	} else if (plan.kind === "local_mirror") {
		let promptStatus: "skipped" | "rejected" | "malformed" | undefined;
		let promptRefusal: PostSessionRefusal | undefined;
		const promptStored = await postToSession(plan.prompt, {
			turnKind: "local_prompt", localTurn: true, isCurrent: t.canPost,
			callerSurfacesRefusal: true,
			onReceipt: (s, r) => {
				if (s !== "stored" && s !== "idempotently_stored") promptStatus = s;
				if (r) promptRefusal = r;
			},
		});
		if (!promptStored) surfaceRefusal("local prompt", promptStatus, promptRefusal);
		let answerStatus: "skipped" | "rejected" | "malformed" | undefined;
		let answerRefusal: PostSessionRefusal | undefined;
		const answerStored = await postToSession(plan.answer, {
			phase: "answer", completeTurn, isCurrent: t.canPost, commandTurnId: t.commandTurnId, commandMessageId: t.commandMessageId,
			commandTurnUnbound: isCommandTurnUnbound(t), localTurn: true, interaction: interactionIdentity(t.interaction),
			agentStats: agentStats ?? undefined,
			callerSurfacesRefusal: true,
			onReceipt: (s, r) => {
				if (s !== "stored" && s !== "idempotently_stored") answerStatus = s;
				if (r) answerRefusal = r;
			},
		});
		if (!answerStored) surfaceRefusal("answer", answerStatus, answerRefusal);
		return promptStored && answerStored;
	}
	return false;
}

/**
 * Post a notice-woken segment's final message as its reply to the notices that
 * woke it (6aad2b46). What that post is lives in the served remote ingress
 * contract (semantics.notice_reply): here it carries only connection_id, the
 * text and the notice ids, so it binds to no command turn, attempt or dispatch
 * and changes no Working, Pending or idle. It never goes through the speech,
 * local-turn or background-completion writers. Anything that keeps it out of the
 * room is said in the terminal, with DevSpec's own reason when DevSpec refused it.
 */
async function deliverNoticeReply(capture: NoticeReplyCapture, agentStats: AgentStatsReport | null, tellPerson: boolean): Promise<void> {
	const ctx = lastCtx;
	if (capture.noticeIds.length === 0) {
		// Every notice was for the record (a868f41f): nothing is posted, not even to
		// acknowledge it, unless a write of this run changed someone else's record.
		// Then the person must hear what changed, in an ordinary message, because a
		// reply naming only for-the-record notices is refused (notice_reply.only_when_needed).
		if (!tellPerson || capture.finalText === null) {
			debug("notice reply", { forTheRecord: capture.forTheRecordIds.length, posted: false });
			return;
		}
		const told = await postTellPersonAnswer(capture.connectionId, capture.finalText);
		debug("notice reply", { forTheRecord: capture.forTheRecordIds.length, tellPerson: true, posted: told === "posted" });
		if (told !== "failed") return;
		const message = "DevSpec: your agent changed someone else's record while handling a DevSpec notice, and its message saying so may not have reached the room. It stays here in the terminal.";
		if (safeHasUI(ctx)) notify(ctx, message, "warning");
		else console.error(message);
		return;
	}
	const outcome = await postCapturedNoticeReply(capture, agentStats);
	debug("notice reply", { notices: capture.noticeIds.length, posted: outcome.kind === "posted", idempotent: outcome.kind === "posted" && outcome.idempotent, refused: outcome.kind === "refused", unconfirmed: outcome.kind === "unconfirmed", skipped: outcome.kind === "no_final_text" || outcome.kind === "not_attached" || outcome.kind === "connection_changed" || outcome.kind === "settled_housekeeping" || outcome.kind === "for_the_record" });
	if (outcome.kind === "posted") { noteOwnRoomMessage(outcome.messageId); return; }
	if (outcome.kind === "settled_housekeeping" || outcome.kind === "for_the_record") {
		if (outcome.kind === "settled_housekeeping" && outcome.housekeepingMessageId) {
			noteOwnRoomMessage(outcome.housekeepingMessageId);
		}
		if (tellPerson && capture.finalText !== null) {
			const told = await postTellPersonAnswer(capture.connectionId, capture.finalText);
			if (told === "failed") {
				const warn = "DevSpec: your agent changed someone else's record while handling a DevSpec notice, and its message saying so may not have reached the room. It stays here in the terminal.";
				if (safeHasUI(ctx)) notify(ctx, warn, "warning");
				else console.error(warn);
			}
		}
		return;
	}
	const message = noticeReplyTerminalMessage(outcome, capture);
	if (!message) return;
	if (safeHasUI(ctx)) notify(ctx, message, "warning");
	else console.error(message);
}

/**
 * The one notice-reply post (semantics.notice_reply): the capture's text, naming
 * its notices, from this Pi's connection. DevSpec's gate answers with what the
 * room shows; nothing here decides that.
 */
async function postCapturedNoticeReply(capture: NoticeReplyCapture, agentStats: AgentStatsReport | null): Promise<NoticeReplyOutcome> {
	const current = () => {
		const active = pump;
		const bond = getBond();
		if (!active || (active.stop && !active.closing) || !bond || active.bond.connectionId !== bond.connectionId) return null;
		return { connectionId: bond.connectionId, sessionId: bond.sessionId ?? null };
	};
	return postNoticeReply({
		capture,
		current,
		call: async (args) => {
			const resolved = await resolveToken();
			if (!resolved) throw new Error("no DevSpec login is available");
			try {
				// The server stores the same notices and text once, so the client's
				// ordinary transport retry cannot post it twice.
				return { raw: await callDevspec(resolved.token, "post_session_message", args, { lane: "pump",
					beforeSend: () => { if (current()?.connectionId !== capture.connectionId) throw new Error("this Pi's DevSpec connection changed before sending"); } }) };
			} catch (error) {
				if (error instanceof DevspecToolError) return { refusal: error.message, raw: error.raw };
				throw error;
			}
		},
		extraArgs: { agent_name: AGENT_NAME, ...(agentStats ? { agent_stats: agentStats } : {}), ...replyModelArgs(agentStats ?? undefined) },
	});
}

/**
 * The agent handed over what it has to say about the notices steered into the
 * turn it is running (the notice reply tool, da5cfae5). The words were never one
 * of the turn's messages, so they are no part of the command's speech: they go
 * out as a notice reply naming those notices, and DevSpec's gate decides whether
 * the room shows a reply with its card, a quiet housekeeping entry or nothing.
 * The post binds to no command, turn or attempt, so the command is untouched.
 */
async function answerSteeredNotices(message: string): Promise<{ ok: boolean; text: string; refusal?: Record<string, unknown> }> {
	const capture = turn?.steeredNotices;
	if (!capture || capture.noticeIds.length === 0) return { ok: false, text: NO_NOTICE_WAITING };
	const noticeIds = [...capture.noticeIds];
	// Kept, so a reply DevSpec could not confirm goes again with the agent's own words.
	capture.finalText = message;
	const outcome = await postCapturedNoticeReply({ ...capture, noticeIds, finalText: message }, null);
	const result = noticeHandoverResult(outcome);
	debug("notice reply", { notices: noticeIds.length, posted: outcome.kind === "posted", refused: outcome.kind === "refused", unconfirmed: outcome.kind === "unconfirmed", skipped: !result.done });
	if (outcome.kind === "posted") noteOwnRoomMessage(outcome.messageId);
	if (outcome.kind === "settled_housekeeping" && outcome.housekeepingMessageId) noteOwnRoomMessage(outcome.housekeepingMessageId);
	if (result.done) {
		// DevSpec has decided about these: nothing more is posted for them.
		capture.noticeIds = capture.noticeIds.filter((id) => !noticeIds.includes(id));
		capture.finalText = null;
	}
	return { ok: result.ok, text: result.text, ...(result.refusal ? { refusal: result.refusal } : {}) };
}

/**
 * The run that notices were steered into has ended, its own answer and
 * completion already posted. Any of those notices the agent handed nothing over
 * for is reported through the same notice-reply path, so DevSpec's gate always
 * runs and never waits on the agent: a settled notice becomes a quiet
 * housekeeping entry, and one that still needs a person is shown to them with
 * its card (da5cfae5).
 */
async function reportUnansweredSteeredNotices(t: TurnState, agentStats: AgentStatsReport | null): Promise<void> {
	const capture = t.steeredNotices;
	if (!capture || capture.noticeIds.length === 0) return;
	t.steeredNotices = undefined;
	await deliverNoticeReply({ ...capture, finalText: capture.finalText ?? UNANSWERED_NOTICE_LINE }, agentStats, false);
}

/**
 * A quiet notice run's final message, when one of its writes changed someone
 * else's record (tell_person, a868f41f). It goes to the room as an ordinary
 * message on the same append-only speech lane as every other Pi message: no
 * command, turn or attempt identity, so it changes no Working, Pending or idle.
 * "not_attached": there is no room, and the text stays in the terminal anyway.
 */
async function postTellPersonAnswer(connectionId: string, text: string): Promise<"posted" | "not_attached" | "failed"> {
	const active = pump;
	const bond = getBond();
	const sessionId = bond?.sessionId;
	const capability = bond?.connectionCapability;
	if (!active || active.stop || bond?.connectionId !== connectionId) return "failed";
	if (!sessionId) return "not_attached";
	if (!capability || !assistantSpeechWithinBudget(text)) return "failed";
	const current = () => pump === active && !active.stop &&
		getBond()?.connectionId === connectionId && getBond()?.sessionId === sessionId;
	const assistantSourceId = randomUUID();
	try {
		const resolved = await resolveToken();
		if (!resolved || !current()) return "failed";
		const raw = await callDevspec(resolved.token, "post_session_message", {
			connection_id: connectionId, ingest_version: 2, assistant_source_id: assistantSourceId,
			message: text, phase: "answer", complete_turn: false, ...replyModelArgs(),
		}, { lane: "pump", retry: "never", connectionCapability: capability,
			beforeSend: () => { if (!current()) throw new DevspecToolError("Speech scope changed."); } });
		const receipt = parsePostSessionReceipt(raw, { connectionId, sessionId, phase: "answer", assistantSourceId });
		if ("messageId" in receipt) noteOwnRoomMessage(receipt.messageId);
		return receipt.status === "stored" || receipt.status === "idempotently_stored" ? "posted" : "failed";
	} catch {
		return "failed";
	}
}

/**
 * Settle the run's open segment at agent_settled. Returns true when a final
 * answer post with complete_turn landed (that post closes the activity
 * attempt itself); false means the run ended silently (aborted/empty/failed
 * post) and the caller must close the attempt explicitly via reportComplete.
 */
async function settleTurn(agentStats: AgentStatsReport | null, completeTurn = true): Promise<boolean> {
	const t = turn;
	if (!t) { debug("settleTurn: no turn state"); return false; }
	// No pause (759f2818, owner direction 2026-09-17): the run ending is the
	// truth. An unposted answer always posts; a process-only/silent settle
	// flushes its trail and (when no background work is outstanding)
	// reportComplete closes the attempt, sweeping any open trail row. While
	// owned background work IS outstanding the bubble still posts — just with
	// complete_turn:false, so the Working attempt honestly persists until the
	// last completion wake's settle closes it. Presence is the only axis the
	// pending set feeds; speech never consults it.
	turn = null;
	if (t.interval) clearInterval(t.interval);
	await t.trailPostFence.drain();
	const bgPending = pendingBackgroundTaskIds.size > 0;
	debug("settleTurn: settle", { answerChars: t.tracker.lastAssistantText.length, pendingBg: t.tracker.pendingBackgroundTasks().length, harness: t.tracker.userKind === "harness" });
	return await postSegmentAnswer(t, agentStats, "run_end", completeTurn && !bgPending);
}

/**
 * A user message arriving MID-RUN (owner followUp, terminal typing, an
 * injected notification) is a delivery boundary (item b1fb756a): the text
 * accumulated so far is the answer to the PREVIOUS message, and it must
 * close as its own bubble — not wait for run end and be replaced by whatever
 * the run says last (the 27-minute one-bubble incident, session d8883a49).
 * The split is mechanical: swap the state synchronously so subsequent events
 * land on the fresh segment, then close the captured one asynchronously.
 */
function splitTurnAtBoundary(why = "boundary", completeTurn = true): void {
	const t = turn;
	if (!t) return;
	if (t.interval) clearInterval(t.interval);
	const interval = setInterval(trailTick, TRAIL_TICK_MS);
	if (typeof interval.unref === "function") interval.unref();
	const next = new TurnTracker(pendingBackgroundTaskIds);
	if (t.tracker.userText && !t.completionNeutral) next.carryUser(t.tracker.userText, t.tracker);
	// A user-facing progress answer closes one transcript segment. Activity after
	// it belongs to the next segment; carrying the old builder duplicated the
	// entire prior activity beneath every later answer. Exact message identity
	// now keeps the two records stable without cumulative snapshots.
	const nextRevision = nextTurnRevision++;
	const receiptBatch = new DirectedQuestionReceiptBatch();
	receiptBatch.reset(nextRevision);
	const trailPostFence = new TrailPostFence();
	turn = {
		revision: nextRevision,
		tracker: next,
		trail: new TrailBuilder(),
		receiptBatch,
		trailPostFence,
		commandTurnId: t.commandTurnId,
		commandMessageId: t.commandMessageId,
		localActivityReady: t.localActivityReady,
		...(completeTurn ? {} : {
			workSubject: t.workSubject,
			workSubjectPickupSent: t.workSubjectPickupSent,
			workSubjectAttemptId: t.workSubjectAttemptId,
			workSubjectPickupReady: t.workSubjectPickupReady,
			workGeneration: t.workGeneration,
		}),
		...(t.requestKind ? { requestKind: t.requestKind } : {}),
		completionNeutral: t.completionNeutral,
		// The run goes on, and so does the chance to answer what was steered into it.
		...(t.steeredNotices ? { steeredNotices: t.steeredNotices } : {}),
		interaction: t.interaction,
		occupancy: t.occupancy,
		lastInteractionKeepaliveAt: t.lastInteractionKeepaliveAt,
		trailDelivery: new TrailDeliveryState(),
		canPost: t.canPost,
		posts: 0,
		lastPostAt: 0,
		interval,
	};
	debug("delivery boundary", { completeTurn });
	const previousPolicy = remoteRunActivityPolicy(t.completionNeutral);
	const boundaryPost = (async () => {
		await t.trailPostFence.drain();
		const posted = await postSegmentAnswer(t, null, why, completeTurn);
		if (completeTurn && !posted && previousPolicy.reportCompletion && t.canPost()) {
			if (t.terminalError) await reportTerminalError(t, null);
			else await completeTurnActivity(t, why);
		}
	})();
	// A create in the fresh segment must wait for this predecessor projection too:
	// it can still finalize/clear the same connection pointer.
	trailPostFence.track(boundaryPost);
	trackTerminalPost(boundaryPost);
}

/**
 * Assert busy presence IMMEDIATELY on turn transitions. The busy flag also
 * rides each poll, but a held long-poll can be 25s old — without this, the
 * Working… indicator lags the real turn by up to a full poll cycle in both
 * directions (observed dogfooding: dots slow to appear, UI stuck on working
 * after the answer). Mechanical heartbeats are contract-sanctioned presence,
 * not prose. Best-effort: the pump remains the presence authority.
 */
async function beatBusy(busy: boolean, agentStats?: AgentStatsReport | null): Promise<void> {
	const active = pump;
	if (!active || active.stop) return;
	refreshActivityStatus(active);
	const interaction = activeInteractionRun(active);
	if (interaction) {
		if (busy) await keepInteractionContinuationAlive(interaction);
		return;
	}
	const resolved = await resolveToken();
	if (!resolved || active !== pump || active.stop || busy !== active.busy || (busy && wakeAdmissionPending(active))) return;
	const refusal = usageRefusal.statusField(Date.now());
	const subjectField = workSubjectWireField(busy, active.workSubject, active.workSubjectNeedsClear);
	try {
		await callDevspec(resolved.token, "heartbeat_connection", {
			connection_id: active.bond.connectionId,
			status: "live",
			busy,
			agent_name: AGENT_NAME,
			// Progress evidence (item 0b8035ac; 24-hour last-resort bound, decision 6459a009).
			progress_marker: currentProgressMarker(),
			...subjectField,
			...(agentStats ? { agent_stats: agentStats } : {}),
			...refusal,
		}, { lane: "pump" });
		usageRefusal.delivered(refusal);
		if (!busy && subjectField.work_subject === null && !active.busy && active.workSubject === null) {
			active.workSubjectNeedsClear = false;
		}
	} catch {
		/* presence is best-effort — the next poll re-asserts */
	}
}

function notify(ctx: ExtensionContext | null, message: string, level: "info" | "warning" | "error" = "info"): void {
	if (!ctx) return;
	withLiveUi(ctx, () => ctx.ui.notify(message, level));
}

function notifyAutoBonded(ctx: ExtensionContext, codename: string | undefined): void {
	notify(ctx, `DevSpec remote: auto-bonded as ${codename ?? "agent"} — you're reachable from the Agents page. /devspec.remote stop to end.`);
}

function notifyAutoBondFailed(ctx: ExtensionContext, outcome: ProjectBondOutcome): void {
	notify(ctx, outcome.cancelled ? `DevSpec remote: ${outcome.error}` : `DevSpec remote: auto-bond failed: ${outcome.error}`, outcome.cancelled ? "info" : outcome.errorKind === "auth" ? "warning" : "error");
}

/**
 * Start a notice run from an idle, current generation. Busy intake remains
 * memory-only here: a running turn is handed what is queued when its current
 * step ends (steerWaitingBetweenSteps, da5cfae5), and what is still queued when
 * the run settles goes out through this.
 */
function deliverQueuedSystemNotices(active: PumpState, ctx: ExtensionContext): boolean {
	if (pump !== active || active.stop || !shouldDeliverSystemNotices({ ctxIdle: ctx.isIdle(), pumpBusy: active.busy })) return false;
	const notices = queuedSystemNotices(active.systemNoticeKey);
	if (notices.length === 0) return false;
	const ids = notices.map((notice) => notice.notice_id);
	// Attached, the run's final message becomes the room reply to these notices (6aad2b46).
	const roomAttached = Boolean(active.bond.sessionId);
	pi_systemNoticeSend(formatSystemNoticeMessage(notices, { roomAttached }), { notices, roomAttached });
	if (!commitSystemNoticeDelivery(active.systemNoticeKey, ids)) {
		throw new Error("System notice generation changed during Pi delivery.");
	}
	// Capacity is available again. Wake the main pump immediately so notice
	// negotiation resumes without waiting for the SSE safety interval.
	signalWake(active);
	return true;
}

async function ackControl(
	token: string,
	connectionId: string,
	controlId: string,
	catalog?: ModelCatalogSnapshot,
	result?: ControlResult,
	endpoint?: string,
): Promise<ControlDeliveryOutcome> {
	const active = pump;
	if (!active || active.stop || active.bond.connectionId !== connectionId) throw new Error("CONTROL authority changed");
	const raw = await callDevspec(token, "poll_connection", {
		connection_id: connectionId,
		control_ack: controlId,
		control_ack_only: true,
		...(result ? { control_result: result } : {}),
		...(catalog ? { model_catalog: catalog } : {}),
	}, { timeoutMs: 10_000, lane: "pump", endpoint, connectionCapability: active.bond.connectionCapability,
		beforeSend: () => { if (pump !== active || active.stop) throw new Error("CONTROL authority changed"); } });
	const details = unwrapMcpResult(raw).details as { control_ack?: { status?: string; result?: { id?: string } } } | undefined;
	const receipt = details?.control_ack;
	if (receipt?.status === "stale") {
		if (!result) throw new Error("CONTROL is no longer pending"); // never reload on an obsolete control
		return "superseded";
	}
	if ((receipt?.status === "acknowledged" || receipt?.status === "already_acknowledged") && receipt.result?.id === controlId) return "acknowledged";
	throw new Error("Invalid CONTROL acknowledgement receipt");
}

function drainControlResults(active: PumpState, ctx: ExtensionContext, token: string, endpoint: string): void {
	if (pump !== active || active.stop || active.controlResultRetryTimer || !active.controlResults.hasPending(active.bond.connectionId)) return;
	void active.controlResults.drain(active.bond.connectionId,
		async value => ackControl(await currentPumpToken(active, token), value.connectionId, value.controlId, value.catalog, value.result, endpoint),
		pi_appendControlResult, () => pump === active && !active.stop,
	).then(() => { if (!active.controlResults.hasPending(active.bond.connectionId)) active.controlResultWarning = false; }).catch(() => {
		if (pump !== active || active.stop) return;
		debug("control acknowledgement failed", { errorPresent: true });
		if (!active.controlResultWarning) notify(ctx, "DevSpec remote: couldn't deliver the agent control result. Retrying automatically.", "warning");
		active.controlResultWarning = true;
		active.controlResultRetryTimer = setTimeout(() => {
			active.controlResultRetryTimer = undefined;
			if (pump === active && !active.stop) signalWake(active);
		}, ERROR_BACKOFF_MS);
		active.controlResultRetryTimer.unref?.();
	});
}

function setRemoteStatus(ctx: ExtensionContext | null): void {
	syncBondIntoStatus(getBond());
	paintStatus(ctx);
}

async function withMaterialisedAttachments(
	cmd: OwnerCommand,
	connectionId: string,
	budget: AttachmentHydrationBudget,
): Promise<{ command: OwnerCommand; materialised: MaterialisedAttachment[] }> {
	if (!cmd.attachments || cmd.attachments.length === 0) return { command: cmd, materialised: [] };
	const token = (await resolveToken())?.token;
	if (!token) throw new Error("attachment hydration requires an authenticated connection");
	const materialised = await materialiseAttachments(
		cmd.attachments,
		{
			token,
			connectionId,
			getResource: (t, args) => callDevspec(t, "get_resource", args, { lane: "pump" }),
		},
		cmd.id,
		budget,
	);
	requireMaterialisedAttachments(materialised, cmd.attachments.length);
	return { command: { ...cmd, attachmentNotes: formatAttachmentNotes(materialised) }, materialised };
}

function ownerBundleSubset(
	bundle: OwnerCommandBundle,
	commands: readonly OwnerCommand[],
): OwnerCommandBundle {
	if (commands.length === 0) throw new Error("canonical command subset cannot be empty");
	const primaryCommand = commands.find((command) => command.delivery.is_primary) ?? commands[0]!;
	return {
		...bundle,
		commands: [...commands],
		primaryCommand,
		commandTurnId: commands[0]!.commandTurnId,
	};
}

async function hydrateOwnerBundle(
	bundle: OwnerCommandBundle,
	connectionId: string,
): Promise<{ bundle: OwnerCommandBundle; materialised: MaterialisedAttachment[] }> {
	const commands: OwnerCommand[] = [];
	const budget = createAttachmentHydrationBudget(bundle.commands.map((command) => command.attachments ?? []));
	const prepared = await pi_takePreparedOfferAttachments(bundle.commands);
	const materialised: MaterialisedAttachment[] = prepared ? [...prepared.materialised] : [];
	budget.remainingBytes -= prepared?.budgetUsed ?? 0;
	try {
		for (const command of bundle.commands) {
			if (prepared?.sourceId === command.id) {
				commands.push({ ...command, attachmentNotes: formatAttachmentNotes(prepared.materialised) });
				continue;
			}
			const hydrated = await withMaterialisedAttachments(command, connectionId, budget);
			commands.push(hydrated.command);
			materialised.push(...hydrated.materialised);
		}
		const primaryCommand = commands.find((command) => command.id === bundle.primaryCommand.id);
		if (!primaryCommand) throw new Error("canonical primary command was lost during hydration");
		return { bundle: { ...bundle, commands, primaryCommand }, materialised };
	} catch (error) {
		await cleanupMaterialisedAttachments(materialised);
		throw error;
	}
}

function untitledAttached(): boolean {
	const bond = getBond();
	return Boolean(bond?.sessionId && !isRealSessionTitle(bond.sessionTitle));
}

/** Titles are job-generated after the first substantial message. After an
 *  owner delivery or settle, retry once shortly — not a hot poll. */
function scheduleTitleRefresh(sessionId: string, delayMs = 8_000): void {
	const active = pump;
	if (!active || active.bond.sessionId !== sessionId) return;
	if (isRealSessionTitle(active.bond.sessionTitle)) return;
	const timer = setTimeout(() => {
		const current = pump;
		if (!current || current.bond.sessionId !== sessionId) return;
		if (isRealSessionTitle(current.bond.sessionTitle)) return;
		current.lastSessionEnrichAt = Date.now();
		void enrichBondWithSession(sessionId);
	}, delayMs);
	if (typeof timer.unref === "function") timer.unref();
}

/**
 * End from DevSpec closes Pi (item 7813bcd9). Runs after the pump has stopped, so the
 * connection is already settled; Pi's own graceful shutdown then runs session_shutdown,
 * which finishes this extension's cleanup. Only a person's End reaches here
 * (personEndClosesPi), never a local stop or a recoverable end.
 *
 * Pi's shutdown() only RECORDS the request while the agent is working, and carries it
 * out when the run settles (interactive-mode `shutdownHandler` → `agent_settled`).
 * Measured 2026-10-06 on Pi 1.0.0: mid-turn, shutdown() alone left Pi running its
 * tool for over a minute. The owner decided End closes even mid-task, so the run is
 * aborted after the request is recorded, and the settle it causes does the shutdown.
 */
function closePiOnPersonEnd(ctx: ExtensionContext, status: string | null | undefined, endReason: string | null | undefined): void {
	if (!personEndClosesPi(status, endReason)) return;
	debug("ended from DevSpec — closing Pi");
	try {
		ctx.shutdown();
		if (!ctx.isIdle()) ctx.abort();
	} catch (err) {
		debug("shutdown after End failed", { errorPresent: Boolean(err) });
	}
}

async function stopPump(ctx: ExtensionContext | null, reason: "local_stop" | "owner_gone" | "auth", serverAlreadyEnded = false): Promise<void> {
	const active = pump;
	if (!active) return;
	const stoppingTurn = turn;
	const stoppingTrailFence = stoppingTurn?.trailPostFence;
	active.stop = true;
	active.roomSync?.close(true);
	active.roomSync = undefined;
	pi_appendRoomScope(null, active.localSessionId);
	if (active.interactionRetryTimer) clearTimeout(active.interactionRetryTimer);
	active.interactionRetryTimer = undefined;
	if (active.controlResultRetryTimer) clearTimeout(active.controlResultRetryTimer);
	active.controlResultRetryTimer = undefined;
	const starting = startingInteractionRun?.active === active ? startingInteractionRun : null;
	if (starting?.application === "starting") {
		await releaseInteractionBeforePersistence(starting, "interaction_pump_stopped_before_persistence");
	}
	startingInteractionRun = null;
	for (const [eventId, run] of interactionRunsByEvent) {
		if (run.active === active) interactionRunsByEvent.delete(eventId);
	}
	active.pendingInteractionStarts.clear();
	active.pendingInteractionReleases.clear();
	systemNoticeTurnPending = false;
	systemNoticeRunActive = false;
	pendingSystemNoticeWorkSubject = null;
	nextRunWorkSubject = null;
	parkedWorkSubject = null;
	parkedWorkSubjectAttemptId = undefined;
	parkedWorkSubjectPickupReady = undefined;
	parkedWorkGeneration = undefined;
	active.workSubject = null;
	active.workSubjectNeedsClear = false;
	refreshActivityStatus(active);
	revokeSystemNoticeState(active.systemNoticeKey);
	active.automationQueue.invalidate();
	dropWaitingCheckJobs(active);
	for (const timer of active.automationRetryTimers.values()) clearTimeout(timer);
	active.automationRetryTimers.clear();
	active.pushGenerationFence.invalidate();
	active.pushAbort?.abort();
	if (active.pushReconnectTimer) {
		clearTimeout(active.pushReconnectTimer);
		active.pushReconnectTimer = undefined;
	}
	active.wakeGate.cancel();
	resetDirectedQuestionReceiptBatch();
	if (stoppingTrailFence) await stoppingTrailFence.drain();
	pump = null;
	pi_syncBackgroundScope();
	commandTurnBindings.clear();
	pendingWorkSubjects.clear();
	clearDealtRefs();
	activeCommandStyles.clear();
	pendingBackgroundTaskIds.clear();
	activeCommandTurnIdentity = null;
	// The connection ends here; the server closes every request it carried.
	dropRequestChain();
	setBond(null);
	pi_setPlanToolActive(false);
	pi_setQuestionToolActive(false);
	pi_setPollToolActive(false);
	setRemoteStatus(ctx);
	if (serverAlreadyEnded) return;
	const resolved = await resolveToken();
	if (!resolved) return;
	try {
		await callDevspec(resolved.token, "heartbeat_connection", {
			connection_id: active.bond.connectionId,
			status: "offline",
			end_reason: reason,
		}, { lane: "pump" });
	} catch {
		// Best-effort: the server idle-reaper cleans up regardless.
	}
}

/** Wake the pump's SSE waiter (if any). */
function signalWake(active: PumpState): void {
	// A generic SSE marker does not identify its lane. Remember every busy wake;
	// the idle boundary will replay one coalesced nudge so an interaction marker
	// consumed by a busy poll cannot wait for the 75s safety tick.
	active.idleBoundaryWake.noteWake(active.busy || active.runtimeOccupancy.isBusy());
	active.wakeGate.signal();
}

function nextInteractionRetryAt(active: PumpState): number | null {
	const due = [
		...[...active.pendingInteractionStarts.values()].map((item) => item.nextAt),
		...[...active.pendingInteractionReleases.values()].map((item) => item.nextAt),
	];
	return due.length === 0 ? null : Math.min(...due);
}

function armInteractionRetryWake(active: PumpState): void {
	if (active.interactionRetryTimer) clearTimeout(active.interactionRetryTimer);
	const nextAt = nextInteractionRetryAt(active);
	if (nextAt === null || active.stop || pump !== active) {
		active.interactionRetryTimer = undefined;
		return;
	}
	const delay = Math.max(0, nextAt - Date.now());
	active.interactionRetryTimer = setTimeout(() => {
		active.interactionRetryTimer = undefined;
		if (pump === active && !active.stop) signalWake(active);
	}, delay);
	if (typeof active.interactionRetryTimer.unref === "function") active.interactionRetryTimer.unref();
}

function retainInteractionStartRetry(active: PumpState, event: DirectedQuestionEventV1, localSessionId: string): void {
	const existing = active.pendingInteractionStarts.get(event.event_id);
	const attempts = (existing?.attempts ?? 0) + 1;
	active.pendingInteractionStarts.set(event.event_id, {
		event,
		generation: active.generation,
		localSessionId,
		attempts,
		nextAt: Date.now() + interactionRetryDelay(attempts - 1),
	});
	armInteractionRetryWake(active);
}

function retainInteractionReleaseRetry(run: ExactInteractionRun): void {
	const active = run.active;
	const existing = active.pendingInteractionReleases.get(run.identity.eventId);
	const attempts = (existing?.attempts ?? 0) + 1;
	active.pendingInteractionReleases.set(run.identity.eventId, {
		run,
		attempts,
		nextAt: Date.now() + interactionRetryDelay(attempts - 1),
	});
	armInteractionRetryWake(active);
}

/** Interaction awareness is dynamic, but remains on while a durable ACK is pending. */
function interactionEventsRelevant(active: PumpState): boolean {
	return Boolean(
		active.bond.connectionCapability &&
		(active.bond.sessionId || interactionJournal.hasPendingAck(active.bond.connectionId)),
	);
}

function activeInteractionRun(active: PumpState): ExactInteractionRun | undefined {
	// The journal/map retain receipt bookkeeping; only the starting/current
	// foreground can own presence. A completed question must not own later work.
	return [startingInteractionRun, turn?.interaction].find((run): run is ExactInteractionRun =>
		Boolean(run && run.active === active && run.application !== "released"));
}

function retireInteractionForeground(run: ExactInteractionRun | undefined): void {
	if (!run) return;
	const eventId = run.details.event.event_id;
	if (interactionRunsByEvent.get(eventId) === run) interactionRunsByEvent.delete(eventId);
	if (startingInteractionRun === run) startingInteractionRun = null;
	// Do not mark application released: durable application/ACK retries remain
	// valid, and captured speech/completion still uses the exact original tuple.
}

/** Server attachment authority changed; the old exact workflow cannot retarget. */
function revokeInteractionForAttachmentChange(active: PumpState, ctx: ExtensionContext): boolean {
	const running = [...interactionRunsByEvent.values()].filter((run) => run.active === active);
	const foreground = activeInteractionRun(active);
	const confirming = [...pendingInteractionConfirmations].some((confirmation) => confirmation.active === active);
	if (running.length === 0 && !foreground && !confirming &&
		active.pendingInteractionStarts.size === 0 && active.pendingInteractionReleases.size === 0) return false;
	if (foreground) ctx.abort();
	for (const confirmation of [...pendingInteractionConfirmations]) {
		if (confirmation.active !== active) continue;
		interactionDelivery.abandonMessage(confirmation.message);
		pendingInteractionConfirmations.delete(confirmation);
	}
	for (const run of running) {
		run.application = "released"; // server attachment transition seals/releases it
		interactionRunsByEvent.delete(run.details.event.event_id);
	}
	if (startingInteractionRun?.active === active) startingInteractionRun = null;
	if (turn?.interaction?.active === active) {
		turn.interaction = undefined;
		turn.lastInteractionKeepaliveAt = undefined;
		turn.completionNeutral = true;
	}
	active.pendingInteractionStarts.clear();
	active.pendingInteractionReleases.clear();
	armInteractionRetryWake(active);
	if (foreground) active.busy = false;
	return true;
}

function interactionApplicationDetails(
	active: PumpState,
	ctx: ExtensionContext,
	event: DirectedQuestionEventV1,
	attemptId?: string,
): InteractionEventApplicationDetails {
	return {
		version: 1,
		local_session_id: ctx.sessionManager.getSessionId(),
		connection_id: active.bond.connectionId,
		source_session_id: event.source_session_id,
		...(attemptId ? { attempt_id: attemptId } : {}),
		event,
	};
}

function readPersistedSessionEntries(sessionFile: string | undefined): SessionEntryLike[] | null {
	if (!sessionFile) return null;
	try {
		const entries: SessionEntryLike[] = [];
		for (const line of readFileSync(sessionFile, "utf8").split("\n")) {
			if (!line.trim()) continue;
			const value = JSON.parse(line) as unknown;
			if (!value || typeof value !== "object" || Array.isArray(value)) return null;
			entries.push(value as SessionEntryLike);
		}
		return entries;
	} catch {
		return null;
	}
}

function readPersistedActiveBranchEntries(
	sessionManager: ExtensionContext["sessionManager"],
	expectedSessionFile = sessionManager.getSessionFile(),
): SessionEntryLike[] | null {
	// A session switch between scheduling and confirmation must not let the old
	// file prove application for the new active branch (or vice versa).
	if (sessionManager.getSessionFile() !== expectedSessionFile) return null;
	return persistedActiveBranchEntries(
		readPersistedSessionEntries(expectedSessionFile),
		sessionManager.getBranch() as SessionEntryLike[],
	);
}

function replaceInteractionJournal(journal: InteractionEventJournal): void {
	interactionJournal = journal;
	interactionDelivery.replaceJournal(journal);
}

function currentInteractionAuthority(active: PumpState | null = pump): InteractionEventDeliveryAuthority | null {
	if (!active || active.stop || !active.bond.connectionCapability || !active.bond.sessionId || !lastCtx) return null;
	return {
		generation: active.generation,
		connectionId: active.bond.connectionId,
		connectionCapability: active.bond.connectionCapability,
		sourceSessionId: active.bond.sessionId,
		localSessionId: lastCtx.sessionManager.getSessionId(),
	};
}

function interactionAuthorityCurrent(authority: InteractionEventDeliveryAuthority): boolean {
	return exactInteractionAuthorityMatches(authority, currentInteractionAuthority());
}

function interactionDeliveryPort(active: PumpState, run?: ExactInteractionRun): InteractionEventDeliveryPort {
	return {
		append: (state, details) => pi_appendInteractionEntry(state, details),
		send: (message, details) => {
			if (!run) throw new Error("exact interaction run is required before persistence");
			pi_sendInteractionContinuation(active, message, details, run);
		},
		wake: () => {
			if (pump === active && !active.stop) signalWake(active);
		},
	};
}

/**
 * Idle-only observation/application. ACK eligibility is granted later, from
 * the exact custom message's message_end path after a fresh JSONL disk read.
 */
async function applyInteractionEvent(
	active: PumpState,
	ctx: ExtensionContext,
	event: DirectedQuestionEventV1,
): Promise<boolean> {
	if (pump !== active || active.stop ||
		!active.bond.connectionCapability || !interactionEventMatchesWorkflow(event, {
			connectionId: active.bond.connectionId,
			sourceSessionId: active.bond.sessionId,
		})) return false;
	if (active.busy || active.runtimeOccupancy.isBusy() || !ctx.isIdle()) {
		debug("interaction apply deferred", { busy: active.busy, occupancyBusy: active.runtimeOccupancy.isBusy(), ctxIdle: ctx.isIdle() });
		retainInteractionStartRetry(active, event, ctx.sessionManager.getSessionId());
		return false;
	}
	const authority: InteractionEventDeliveryAuthority = {
		generation: active.generation,
		connectionId: active.bond.connectionId,
		connectionCapability: active.bond.connectionCapability,
		sourceSessionId: event.source_session_id,
		localSessionId: ctx.sessionManager.getSessionId(),
	};
	const observedDetails = interactionApplicationDetails(active, ctx, event);
	try {
		// Durable application from an earlier claim never executes twice. Rotate the
		// claim in the journal and make its exact ACK eligible without opening work.
		if (interactionJournal.isApplied(event.event_id)) {
			const result = interactionDelivery.stage({
				details: observedDetails,
				authority,
				idle: true,
				isAuthorityCurrent: interactionAuthorityCurrent,
				port: interactionDeliveryPort(active),
			});
			return result === "applied";
		}

		// Persist observation before the fallible exact start call. A timeout may
		// follow a committed server start; this claim must survive locally so the
		// same idempotent start can be retried promptly without waiting for lease.
		const observed = interactionJournal.observe(observedDetails);
		if (observed === "conflict") return false;
		pi_appendInteractionEntry("observed", observedDetails);
		const started = await startInteractionContinuation(active, event);
		active.pendingInteractionStarts.delete(event.event_id);
		armInteractionRetryWake(active);
		const startedSourceMatches = started.outcome !== "started" ||
			(started.sourceSessionId === event.source_session_id &&
				started.sourceSessionId === active.bond.sessionId);
		const authorityStillCurrent = startedSourceMatches && interactionAuthorityCurrent(authority)
			&& !active.busy && !active.runtimeOccupancy.isBusy() && ctx.isIdle();
		const startAction = interactionContinuationStartAction(started, authorityStillCurrent);
		if (startAction === "ignore") return true;
		if (startAction === "defer") {
			// Abort settle can close the owner attempt a beat after ctx.isIdle().
			// Keep the claimed event and retry rather than waiting for lease expiry.
			if (started.outcome === "blocked_by_activity") {
				retainInteractionStartRetry(active, event, authority.localSessionId);
			}
			return true;
		}
		if (started.outcome !== "started") return true;
		const identity: ExactInteractionContinuationIdentity = {
			attemptId: started.attemptId,
			eventId: event.event_id,
			...(event.kind === QUESTION_DISMISSAL_EVENT_KIND ? { questionId: event.question_id } : { responseId: event.response_id }),
			claimToken: event.claim_token,
		};
		const details = interactionApplicationDetails(active, ctx, event, started.attemptId) as InteractionEventApplicationDetails & { attempt_id: string };
		const run: ExactInteractionRun = { active, authority, details, identity, application: "starting" };
		// The await may have crossed rebond, reattach, local session switch, or a
		// new Pi run. Release exactly this pre-persistence claim before returning.
		if (startAction === "release") {
			await releaseInteractionBeforePersistence(run, "interaction_authority_changed_before_persistence");
			return false;
		}
		startingInteractionRun = run;
		interactionRunsByEvent.set(event.event_id, run);
		const result = interactionDelivery.stage({
			details,
			authority,
			idle: true,
			isAuthorityCurrent: interactionAuthorityCurrent,
			port: interactionDeliveryPort(active, run),
		});
		if (result !== "awaiting-persistence") {
			await releaseInteractionBeforePersistence(run, "interaction_not_persisted");
			return result === "applied";
		}
		return true;
	} catch (error) {
		const run = interactionRunsByEvent.get(event.event_id);
		if (run?.application === "starting") {
			await releaseInteractionBeforePersistence(run, "interaction_persistence_start_failed");
		} else if (interactionAuthorityCurrent(authority)) {
			// The server may have committed start before transport timeout. Retain
			// the exact claim and retry idempotently; never wait for event lease expiry.
			retainInteractionStartRetry(active, event, authority.localSessionId);
		}
		debug("interaction event application failed", { errorPresent: Boolean(error) });
		return true;
	}
}

async function drainInteractionRetries(active: PumpState, ctx: ExtensionContext): Promise<boolean> {
	let attempted = false;
	const now = Date.now();
	for (const [eventId, pending] of [...active.pendingInteractionReleases]) {
		if (pending.nextAt > now) continue;
		const { run } = pending;
		const authorityGone = pump !== active || active.stop || active.generation !== run.authority.generation ||
			active.bond.connectionId !== run.authority.connectionId ||
			active.bond.connectionCapability !== run.authority.connectionCapability;
		if (authorityGone) {
			active.pendingInteractionReleases.delete(eventId);
			run.application = "released";
			interactionRunsByEvent.delete(eventId);
			continue;
		}
		attempted = true;
		await releaseInteractionBeforePersistence(run, "interaction_release_retry");
	}
	for (const [eventId, pending] of [...active.pendingInteractionStarts]) {
		if (pending.nextAt > now) continue;
		const authorityGone = pump !== active || active.stop || active.generation !== pending.generation ||
			active.bond.connectionId !== pending.event.origin_connection_id ||
			active.bond.sessionId !== pending.event.source_session_id ||
			ctx.sessionManager.getSessionId() !== pending.localSessionId;
		if (authorityGone) {
			active.pendingInteractionStarts.delete(eventId);
			continue;
		}
		if (active.busy || active.runtimeOccupancy.isBusy() || !ctx.isIdle()) {
			pending.nextAt = Date.now() + 1_000;
			continue;
		}
		// A retained retry may hold a lease-expired claim token while fresher polls
		// already rotated the journal. Refresh from the journal so the retry uses
		// the newest token instead of failing on a stale one forever (4221d08e).
		const freshEvent = interactionJournal.eventFor(eventId);
		if (freshEvent && freshEvent.claim_token !== pending.event.claim_token) {
			pending.event = freshEvent;
		}
		attempted = true;
		await applyInteractionEvent(active, ctx, pending.event);
	}
	armInteractionRetryWake(active);
	return attempted;
}

async function acknowledgeInteractionApplication(run: ExactInteractionRun): Promise<boolean> {
	if (run.application !== "applied" || !interactionAuthorityCurrent(run.authority)) return false;
	const resolved = await resolveToken();
	if (!resolved) return false;
	try {
		const raw = await callDevspec(resolved.token, "poll_connection", {
			connection_id: run.authority.connectionId,
			// Every poll states it: a poll without it clears it on the connection (55d71b0c).
			check_job_version: CHECK_JOB_VERSION,
			interaction_event_version: 1,
			question_dismissal_event_version: 1,
			...interactionEventAckArgs(interactionEventAck(run.details.event)),
			// ACK-only catch-up cannot claim another event or package an owner command.
			catch_up: true,
			cursor_v2: run.active.cursor,
			dispatch_cursor: run.active.dispatchCursor,
			wait_ms: 0,
			listener_armed: true,
		}, { timeoutMs: 10_000, lane: "pump", connectionCapability: run.authority.connectionCapability });
		const unwrapped = unwrapMcpResult(raw);
		if (unwrapped.isError) throw new Error(unwrapped.text || "interaction ACK failed");
		const details = interactionJournal.detailsFor(run.identity.eventId);
		if (interactionJournal.markAcknowledged(run.identity.eventId, run.identity.claimToken) && details) {
			pi_appendInteractionEntry("acknowledged", details);
		}
		return true;
	} catch {
		// The main poll retries this same exact ACK; durable application is never undone.
		if (pump === run.active && !run.active.stop) signalWake(run.active);
		return false;
	}
}

async function attemptInteractionPersistenceConfirmation(
	confirmation: PendingInteractionConfirmation,
	settled: boolean,
): Promise<void> {
	try {
		const result = interactionDelivery.confirmPersistedMessage({
			message: confirmation.message,
			persistedEntries: readPersistedActiveBranchEntries(
				confirmation.sessionManager,
				confirmation.sessionFile,
			),
			isAuthorityCurrent: interactionAuthorityCurrent,
			port: interactionDeliveryPort(confirmation.active, confirmation.run),
		});
		if (result === "confirmed") {
			pendingInteractionConfirmations.delete(confirmation);
			confirmation.run.application = "applied";
			// ACK is a mechanical persistence receipt, not model completion. Send it
			// now while Pi is busy so a 30-second claim lease cannot redeliver.
			await acknowledgeInteractionApplication(confirmation.run);
		} else if (result === "rejected") {
			pendingInteractionConfirmations.delete(confirmation);
			await releaseInteractionBeforePersistence(confirmation.run, "interaction_persistence_rejected");
		} else if (settled) {
			interactionDelivery.abandonMessage(confirmation.message);
			pendingInteractionConfirmations.delete(confirmation);
			await releaseInteractionBeforePersistence(confirmation.run, "interaction_persistence_missing");
		}
	} catch (error) {
		pendingInteractionConfirmations.delete(confirmation);
		if (confirmation.run.application === "starting") {
			await releaseInteractionBeforePersistence(confirmation.run, "interaction_persistence_confirmation_failed");
		}
		debug("interaction event persistence confirmation failed", { errorPresent: Boolean(error) });
	}
}

function confirmInteractionMessageAfterPersistence(
	message: InteractionEventMessageEndLike,
	ctx: ExtensionContext,
): void {
	const active = pump;
	const messageDetails = (message.details && typeof message.details === "object")
		? message.details as { event?: { event_id?: unknown } }
		: null;
	const eventId = messageDetails?.event?.event_id;
	const run = typeof eventId === "string" ? interactionRunsByEvent.get(eventId) : undefined;
	if (!active || !run || run.active !== active) return;
	const confirmation: PendingInteractionConfirmation = {
		message,
		sessionFile: ctx.sessionManager.getSessionFile(),
		sessionManager: ctx.sessionManager,
		active,
		run,
	};
	pendingInteractionConfirmations.add(confirmation);
	// message_end handlers run immediately before Pi's synchronous JSONL append.
	// A later task usually observes it; agent_settled is the definitive fallback
	// if another async message_end handler delays persistence past this task.
	const timer = setTimeout(() => { void attemptInteractionPersistenceConfirmation(confirmation, false); }, 0);
	if (typeof timer.unref === "function") timer.unref();
}

/** Recover observed-before-application and applied-before-receipt crash windows. */
function resumePersistedInteractionEvents(active: PumpState, ctx: ExtensionContext): void {
	if (active.busy || !ctx.isIdle()) return;
	for (const details of interactionJournal.pendingApplications(active.bond.connectionId, active.bond.sessionId)) {
		if (pump !== active || active.stop || active.busy || !ctx.isIdle()) return;
		void applyInteractionEvent(active, ctx, details.event);
	}
	if (interactionJournal.hasPendingAck(active.bond.connectionId)) signalWake(active);
}

/** Wait for a wake frame (or the safety tick). Never rejects. */
function waitForWake(active: PumpState, safetyMs: number): Promise<void> {
	return active.wakeGate.wait(safetyMs);
}

/**
 * A check-in failed without ending the bond (item da977c8d): back off, then owe
 * the pump one check-in. The wake that started this lap was used up before the
 * check-in failed, so nothing it announced has been read; without this the next
 * lap would wait for a fresh wake or the PUSH_SAFETY_MS tick. Signalling the gate
 * itself (not signalWake) coalesces with any real wake that lands during the
 * back-off, and leaves the busy-boundary replay latch alone: this is not news
 * from DevSpec. A plain sleep, not a wake wait: reconnect attempts signal wakes
 * during an outage and would otherwise cut every back-off short.
 */
async function retryAfterPollFailure(active: PumpState): Promise<void> {
	active.pollFailures += 1;
	await new Promise((resolve) => setTimeout(resolve, pollFailureBackoffMs(active.pollFailures)));
	if (pump !== active || active.stop) return;
	active.wakeGate.signal();
}

/** The lap's package was handled: the next failure starts the back-off from the bottom. */
function pollLapCompleted(active: PumpState): void {
	active.pollFailures = 0;
}

/**
 * Did DevSpec answer "nothing new" without having checked the room (item
 * da977c8d, DevSpecV2 #1681)? A server whose every marker read failed still
 * answers changed:false, and says so with `marker_read: "unavailable"`; that
 * answer covers nothing, so the check-in failed and the wake it answered is
 * still owed.
 *
 * Only the explicit "unavailable" counts. An older server (production until its
 * release) sends no `marker_read` at all: treating its absence as a failure
 * would turn every ordinary "nothing new" from that server into a retry.
 */
export function pollCheckedNothing(payload: unknown): boolean {
	if (!payload || typeof payload !== "object") return false;
	const response = payload as { changed?: unknown; marker_read?: unknown };
	return response.changed === false && response.marker_read === "unavailable";
}

/**
 * The stream dropped unexpectedly (or failed to connect). Reconnect with
 * bounded backoff (item 8b0c162b) — a proxy hiccup must not cost the bond its
 * fast lane for the rest of its life. Only when quick retries are exhausted do
 * we settle into the held long-poll fallback (pushClosed). The server's
 * grace-guarded liveness clear (10s) gives these retries their window: a
 * reconnect that lands in time re-stamps presence and defeats the clear.
 */
/**
 * The credential to use now. A browser sign-in renews its access token about
 * once a day, so work that outlives a moment (reconnects, retries, room history)
 * asks for the current token instead of keeping the one it started with. It
 * never switches identity: if someone else is now signed in, the held token is
 * kept and DevSpec decides.
 */
async function currentPumpToken(active: PumpState, held: string): Promise<string> {
	const fresh = await resolveToken().catch(() => null);
	if (!fresh || !active.credentialPrincipal || principalOf(fresh) !== active.credentialPrincipal) return held;
	return fresh.token;
}

function schedulePushReconnect(
	active: PumpState,
	token: string,
	endpoint: string,
	streamGeneration: number,
): void {
	if (active.stop || active.pushEnded !== undefined ||
		!active.pushGenerationFence.isCurrent(streamGeneration)) return;
	const delay = nextPushReconnectDelayMs(active.pushAttempts, active.pushOpenedAt, Date.now());
	if (delay === null) {
		active.pushClosed = true;
		debug("push reconnects exhausted — held long-poll fallback");
		return;
	}
	active.pushAttempts += 1;
	debug("push reconnect attempt", { attempt: active.pushAttempts, delayMs: delay });
	if (active.pushReconnectTimer) clearTimeout(active.pushReconnectTimer);
	active.pushReconnectTimer = setTimeout(() => {
		active.pushReconnectTimer = undefined;
		if (active.stop || active.pushEnded !== undefined ||
			!active.pushGenerationFence.isCurrent(streamGeneration)) return;
		void currentPumpToken(active, token).then((current) => {
			if (active.stop || active.pushEnded !== undefined ||
				!active.pushGenerationFence.isCurrent(streamGeneration)) return;
			startPushChannel(active, current, endpoint);
			// A re-opened stream's first marker read always wakes (fresh baseline),
			// so nothing that moved during the outage is missed.
			signalWake(active);
		});
	}, delay);
	if (typeof active.pushReconnectTimer.unref === "function") active.pushReconnectTimer.unref();
}

/** Open the SSE push channel; drops route through schedulePushReconnect. */
function startPushChannel(active: PumpState, token: string, endpoint: string): void {
	const streamGeneration = active.pushGenerationFence.begin();
	const controller = new AbortController();
	active.pushAbort = controller;
	active.pushOpenedAt = Date.now();
	active.pushInteractionAware = interactionEventsRelevant(active);
	const current = () => pump === active && !active.stop &&
		active.pushGenerationFence.isCurrent(streamGeneration);
	void openPushChannel({
		mcpUrl: endpoint,
		token,
		connectionId: active.bond.connectionId,
		connectionCapability: active.bond.connectionCapability,
		systemNoticeVersion: SYSTEM_NOTICE_CHANNEL_VERSION,
		checkJobVersion: CHECK_JOB_VERSION,
		...(active.pushInteractionAware ? { interactionEventVersion: 1 as const, questionDismissalEventVersion: 1 as const } : {}),
		signal: controller.signal,
		handlers: {
			onWake: () => {
				if (!current()) return;
				debug("push wake");
				signalWake(active);
			},
			onEnded: (reason) => {
				if (!current()) return;
				active.pushEnded = reason;
				signalWake(active);
			},
			onClose: (reason) => {
				if (controller.signal.aborted || !current()) return;
				debug("push channel closed", { reasonPresent: Boolean(reason) });
				schedulePushReconnect(active, token, endpoint, streamGeneration);
				signalWake(active);
			},
		},
	}).catch((err) => {
		if (controller.signal.aborted || !current()) return;
		debug("push channel connect failed", { errorPresent: Boolean(err) });
		schedulePushReconnect(active, token, endpoint, streamGeneration);
		signalWake(active);
	});
}

/** Restart the same stream only when its additive negotiation changed. */
function ensurePushInteractionNegotiation(active: PumpState, token: string, endpoint: string): void {
	const desired = interactionEventsRelevant(active);
	if (active.pushInteractionAware === desired) return;
	// Cancel AND fence a drop timer before opening the replacement stream. The
	// stale callback cannot create a second concurrent stream even if it races.
	if (active.pushReconnectTimer) clearTimeout(active.pushReconnectTimer);
	active.pushReconnectTimer = undefined;
	active.pushGenerationFence.invalidate();
	active.pushAbort?.abort();
	active.pushClosed = false;
	active.pushAttempts = 0;
	startPushChannel(active, token, endpoint);
	signalWake(active);
}

function automationRecord(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? value as Record<string, unknown>
		: null;
}

function assertDeliveryAuthority(active: PumpState, lease: DeliveryLease): void {
	lease.assertCurrent();
	if (active.stop || pump !== active || pump.generation !== active.generation) {
		throw new StaleDeliveryError();
	}
}

/**
 * Check jobs and notices reach a working agent between steps (item da5cfae5,
 * decision b8abe2bb; this replaces the hold of d36ac887, decision ff1bcabe).
 *
 * "Busy" here is one thing: Pi is running a turn (agent_start to agent_settled),
 * or is about to (a run is starting, a message is queued, a notice run is being
 * started). Then nothing new starts a run. Whatever is waiting is steered into
 * the running turn when its current step ends (steerWaitingBetweenSteps, from
 * turn_end), or goes out idle once the run has settled. Idle, it goes out
 * straight away, as before.
 */
const CHECK_JOB_PICKUP_HOLD_MS = 400;
const CHECK_JOB_IDLE_POLL_MS = 200;
/** A check-job wake was just handed to Pi: its run is starting, so a second wake must not race it. */
let checkJobPickupHoldUntil = 0;

/** Pi is idle and nothing is about to start a run: a check-job wake may start one. */
function isCheckJobForegroundReady(active: PumpState, ctx: ExtensionContext): boolean {
	const hasPending = typeof ctx.hasPendingMessages === "function" ? ctx.hasPendingMessages() : false;
	return !runActive && !systemNoticeTurnPending && !active.runtimeOccupancy.isBusy() && ctx.isIdle() && !hasPending && Date.now() >= checkJobPickupHoldUntil;
}

/** This connection is ending or being replaced: its waiting check jobs go with it. */
function dropWaitingCheckJobs(active: PumpState): void {
	if (active.checkJobIdleTimer) clearTimeout(active.checkJobIdleTimer);
	active.checkJobIdleTimer = undefined;
	active.checkJobIdleAgain = false;
	active.checkJobIdleFailures = 0;
	active.betweenStep = new BetweenStepLedger();
}

/**
 * Read what DevSpec serves on ruling a check job in a helper agent, so the text
 * that announces a job can quote it beside the pointer (da5cfae5, decision
 * 1d5a9c56). Read again whenever a job arrives, off Pi's loop, so the words are
 * as current as the job. A failed read changes nothing: the pointer stands by
 * itself, and every claim_check_job reply carries the same words.
 */
function refreshCheckJobHelpers(active: PumpState, token: string): Promise<void> {
	active.checkJobHelpersLoading ??= (async () => {
		try {
			const resource = await readDevspecResource(token, CHECK_JOB_CONTRACT_URI, { lane: "work", timeoutMs: 5_000 });
			if (pump === active && !active.stop) active.checkJobHelpers = servedCheckJobHelpers(resource);
		} catch {
			debug("check job helpers read failed", { errorPresent: true });
		} finally {
			active.checkJobHelpersLoading = undefined;
		}
	})();
	return active.checkJobHelpersLoading;
}

async function deliverAutomationRun(
	active: PumpState,
	value: unknown,
	ctx: ExtensionContext,
	lease: DeliveryLease,
): Promise<void> {
	assertDeliveryAuthority(active, lease);
	if (!isAutomationRunEnvelope(value)) return;
	const root = automationRecord(value);
	const message = formatAutomationRunMessage(value, active.bond.codename ?? "this agent");
	assertDeliveryAuthority(active, lease);
	noteAutomation({
		runId: typeof root?.run_id === "string" ? root.run_id : undefined,
		id: typeof root?.automation_id === "string" ? root.automation_id : undefined,
		name: typeof root?.automation_name === "string" ? root.automation_name : undefined,
	});
	paintStatus(ctx);
	const subject = workSubjectForAutomationRun(root);
	rememberActivity(subject, automationActivity(root?.automation_name));
	pendingWorkSubjects.remember(message, subject);
	try {
		pi_send(message, ctx.isIdle() ? "now" : "followUp");
	} catch (error) {
		pendingWorkSubjects.forget(message, subject);
		throw error;
	}
}

/**
 * Deliver every waiting check job to an idle Pi in ONE wake (da5cfae5): the
 * one-job-per-turn pacing is gone. Each waiting job is rechecked with DevSpec
 * first (e6985316). While a run is active this does nothing: that run's next
 * step boundary takes the jobs (steerWaitingBetweenSteps), and its end calls this
 * again. An idle Pi that cannot take them yet (a run is starting, a message is
 * queued, compaction) is asked again shortly.
 */
function pumpWaitingCheckJobs(active: PumpState, ctx: ExtensionContext): void {
	if (active.checkJobIdleTimer) clearTimeout(active.checkJobIdleTimer);
	active.checkJobIdleTimer = undefined;
	if (active.stop || pump !== active || !active.betweenStep.hasWaitingCheckJobs() || runActive) return;
	if (active.checkJobIdleDelivering) { active.checkJobIdleAgain = true; return; }
	active.checkJobIdleDelivering = true;
	const ledger = active.betweenStep;
	const current = () => !active.stop && pump === active && active.betweenStep === ledger;
	void (async () => {
		let retryMs = CHECK_JOB_IDLE_POLL_MS;
		try {
			const token = await currentPumpToken(active, active.checkJobToken ?? "");
			// The first job on this connection waits for DevSpec's words on helpers
			// (bounded by that read's own timeout); later ones use what was read last.
			if (active.checkJobHelpers === undefined) await active.checkJobHelpersLoading;
			const outcome = await deliverIdleCheckJobs({
				ledger,
				current,
				ready: () => isCheckJobForegroundReady(active, ctx),
				stillPending: (key) => shouldDeliverQueuedCheckJob({
					key,
					loadCurrentInbox: () => loadCurrentAutomationInbox(active, key, token, ctx),
					identity: dispatchId,
				}),
				send: (jobs) => {
					// The run this starts is not active yet: hold a second wake until it is.
					checkJobPickupHoldUntil = Date.now() + CHECK_JOB_PICKUP_HOLD_MS;
					const message = formatCheckJobsMessage(jobs.map((job) => job.envelope), active.bond.codename ?? "this agent", { helpers: active.checkJobHelpers });
					const subject = workSubjectForCheckJobs(jobs);
					for (const job of jobs) rememberActivity(workSubjectForCheckJobs([job]), checkJobActivity(job.envelope));
					pendingWorkSubjects.remember(message, subject);
					try {
						pi_send(message, "now");
					} catch (error) {
						pendingWorkSubjects.forget(message, subject);
						throw error;
					}
					notify(ctx, `DevSpec remote: ${jobs.length === 1 ? "check job" : `${jobs.length} check jobs`} delivered.`);
				},
			});
			active.checkJobIdleFailures = 0;
			if (outcome === "stale") return;
		} catch (error) {
			if (!current()) return;
			const failures = (active.checkJobIdleFailures ?? 0) + 1;
			active.checkJobIdleFailures = failures;
			retryMs = nextDeliveryRetryDelayMs(failures);
			const reason = error instanceof Error ? error.message : String(error);
			notify(ctx, `DevSpec remote: failed to deliver check job: ${reason}. Trying again in ${Math.ceil(retryMs / 1_000)}s.`, "warning");
		} finally {
			active.checkJobIdleDelivering = false;
		}
		if (!current() || !ledger.hasWaitingCheckJobs() || runActive) return;
		if (active.checkJobIdleAgain) {
			active.checkJobIdleAgain = false;
			pumpWaitingCheckJobs(active, ctx);
			return;
		}
		const timer = setTimeout(() => {
			if (active.checkJobIdleTimer === timer) active.checkJobIdleTimer = undefined;
			pumpWaitingCheckJobs(active, ctx);
		}, retryMs);
		if (typeof timer.unref === "function") timer.unref();
		active.checkJobIdleTimer = timer;
	})();
}

/**
 * A check-job run and a notice run answer nobody. A notice delivered into one is
 * answered by its final message, as for any notice run; a notice delivered into
 * a turn that answers someone leaves that turn's voice alone (da5cfae5).
 */
function segmentAnswersNobody(t: TurnState | null): boolean {
	return Boolean(t && (t.completionNeutral || t.tracker.userKind === "check_job"));
}

/**
 * A step of the running turn has ended: hand Pi everything waiting at this
 * moment as ONE steer (da5cfae5). Pi shows it to the agent before the next step
 * and never interrupts a step for it. Nothing is committed here: the steer is in
 * flight until its message_start (noteBetweenStepDelivered). No network call is
 * made, because this runs inside Pi's own loop.
 */
function steerWaitingBetweenSteps(active: PumpState, outcome: string): void {
	// A step that was stopped or failed ends its run (or is retried): the run's
	// next completed step, or its end, delivers what waits.
	if (pump !== active || active.stop || outcome !== "completed") return;
	const notices = queuedSystemNotices(active.systemNoticeKey);
	const batch = active.betweenStep.beginSteer(notices.map((notice) => notice.notice_id));
	if (!batch) return;
	const roomAttached = Boolean(active.bond.sessionId);
	const inRunningTurn = !segmentAnswersNobody(turn);
	for (const job of batch.checkJobs) rememberActivity(workSubjectForCheckJobs([job]), checkJobActivity(job.envelope));
	rememberNoticeActivities(notices);
	const details: BetweenStepDetails = {
		delivery_id: batch.deliveryId,
		check_job_ids: batch.checkJobs.map((job) => job.id),
		notices,
		roomAttached,
	};
	try {
		pi_steerBetweenSteps(formatBetweenStepMessage({
			codename: active.bond.codename ?? "this agent",
			checkJobs: batch.checkJobs.map((job) => job.envelope),
			notices,
			roomAttached,
			inRunningTurn,
			helpers: active.checkJobHelpers,
		}), details);
		// The turn answers someone, so a reply about these notices cannot be one of
		// its messages: show the agent the tool that hands it over. Set here, before
		// Pi prepares the next step, so the tool is there when the steer is read.
		if (inRunningTurn && roomAttached && notices.some(noticeNeedsPerson)) pi_setNoticeReplyToolActive(true);
	} catch (error) {
		active.betweenStep.abandonSteer(batch.deliveryId);
		debug("between-step steer failed", { errorPresent: Boolean(error) });
	}
}

/** One delivered batch's notices, joined to what the segment already holds. */
function mergedNoticeCapture(held: NoticeReplyCapture | undefined, details: unknown): NoticeReplyCapture | undefined {
	// Only the connection they were delivered to may name them. Only the notices
	// that need a person are named in the reply; a batch of notices that are all
	// for the record leaves the run quiet (a868f41f).
	const { needsPerson, forTheRecord } = noticeIdsFromDelivery(details);
	const connectionId = getBond()?.connectionId;
	if (needsPerson.length + forTheRecord.length === 0 || !connectionId) return held;
	const kept = held?.connectionId === connectionId ? held : undefined;
	return {
		connectionId,
		noticeIds: [...new Set([...(kept?.noticeIds ?? []), ...needsPerson])],
		forTheRecordIds: [...new Set([...(kept?.forTheRecordIds ?? []), ...forTheRecord])],
		roomPromised: (details as { roomAttached?: unknown } | undefined)?.roomAttached === true,
		finalText: kept?.finalText ?? null,
	};
}

/** The notices a nobody's run answers, for the reply its final message becomes (6aad2b46). */
function captureNoticeReply(t: TurnState, details: unknown): void {
	const merged = mergedNoticeCapture(t.noticeReply, details);
	if (merged) t.noticeReply = { ...merged, finalText: null };
}

/**
 * Pi has shown the agent a between-step delivery (its message_start). This is
 * the one place a steered batch is committed, exactly once: a repeat, or a steer
 * this pump gave up on, changes nothing. The running turn is left exactly as it
 * is: its kind, the request its writes are recorded for, its command identity,
 * its Working state and its replies (da5cfae5).
 */
function noteBetweenStepDelivered(details: unknown, ctx: ExtensionContext): void {
	const active = pump;
	const deliveryId = betweenStepDeliveryId(details);
	const batch = active && deliveryId ? active.betweenStep.observe(deliveryId) : null;
	if (!active || !batch) return;
	if (batch.noticeIds.length > 0) {
		if (commitSystemNoticeDelivery(active.systemNoticeKey, batch.noticeIds)) {
			// Capacity is available again: resume notice negotiation at once.
			signalWake(active);
		} else {
			debug("between-step notice commit skipped", { notices: batch.noticeIds.length });
		}
		if (turn && segmentAnswersNobody(turn)) captureNoticeReply(turn, details);
		// A turn that answers someone keeps its messages for that person. The
		// notices wait for a reply handed over apart from them (answerSteeredNotices),
		// and what is left when the run ends is reported the same way.
		else if (turn) turn.steeredNotices = mergedNoticeCapture(turn.steeredNotices, details);
	}
	if (batch.checkJobs.length > 0) {
		notify(ctx, `DevSpec remote: ${batch.checkJobs.length === 1 ? "check job" : `${batch.checkJobs.length} check jobs`} delivered.`);
	}
}

async function loadCurrentAutomationInbox(
	active: PumpState,
	key: string,
	token: string,
	ctx: ExtensionContext,
): Promise<{ dispatches: readonly unknown[]; identityComplete: boolean }> {
	const raw = await callDevspec(
		token,
		"get_connection_dispatch",
		{ connection_id: active.bond.connectionId, dispatch_id: key },
		{ timeoutMs: MODEL_TIMEOUT_MS, cwd: ctx.cwd, lane: "work" },
	);
	const { details, isError, text } = unwrapMcpResult(raw);
	if (isError) throw new Error(text || "automation run retry revalidation failed");
	const payload = details as { dispatches?: unknown[]; dispatch_id?: unknown; identity_complete?: unknown } | null;
	if (!Array.isArray(payload?.dispatches)) throw new Error("automation run retry revalidation returned no live inbox");
	return {
		dispatches: payload.dispatches,
		identityComplete: payload.identity_complete === true && payload.dispatch_id === key,
	};
}

function scheduleAutomationRetry(
	active: PumpState,
	key: string,
	token: string,
	ctx: ExtensionContext,
	error: unknown,
	quiet = false,
	what = "automation run",
): void {
	if (active.stop || pump !== active) return;
	const authority = capturePumpAuthority({ generation: active.generation, connectionId: active.bond.connectionId });
	const authorityIsCurrent = () => pump === active && !active.stop && isPumpAuthorityCurrent(authority, {
		generation: active.generation,
		connectionId: active.bond.connectionId,
	});
	const failures = (active.automationRetryAttempts.get(key) ?? 0) + 1;
	active.automationRetryAttempts.set(key, failures);
	const delayMs = nextDeliveryRetryDelayMs(failures);
	const reason = error instanceof Error ? error.message : String(error);
	if (!active.automationRetryTimers.has(key)) {
		const timer = setTimeout(() => void currentPumpToken(active, token).then((token) => {
			active.automationRetryTimers.delete(key);
			if (!authorityIsCurrent()) return;
			void revalidateAutomationRunRetry({
				key,
				loadCurrentInbox: () => loadCurrentAutomationInbox(active, key, token, ctx),
				identity: dispatchId,
				assertCurrent: () => {
					if (!authorityIsCurrent()) throw new StaleDeliveryError();
				},
				withdrawCurrent: () => active.automationQueue.invalidateKey(key),
				enqueueCurrent: (currentRun) => enqueueDispatch(active, token, currentRun, ctx),
			}).then((outcome) => {
				if (!authorityIsCurrent()) return;
				if (outcome === "withdrawn") {
					active.automationRetryAttempts.delete(key);
				} else if (outcome === "retry") {
					scheduleAutomationRetry(active, key, token, ctx, `${what} authority is not yet confirmable`, true, what);
				}
			}).catch((retryError) => {
				if (authorityIsCurrent()) scheduleAutomationRetry(active, key, token, ctx, retryError, false, what);
			});
		}), delayMs);
		if (typeof timer.unref === "function") timer.unref();
		active.automationRetryTimers.set(key, timer);
	}
	if (!quiet) {
		notify(ctx, `DevSpec remote: failed to deliver ${what}: ${reason}. Revalidating in ${Math.ceil(delayMs / 1_000)}s.`, "warning");
	}
}

/**
 * Queue one wake-channel item, in arrival order and once per id: an automation
 * run or a check job (55d71b0c). Any other shape is inert, as before. Both share
 * one queue and one retry path, which rechecks the exact id with DevSpec.
 */
function enqueueDispatch(
	active: PumpState,
	token: string,
	value: unknown,
	ctx: ExtensionContext,
): void {
	if (!isDispatchEnvelope(value)) return;
	const key = dispatchId(value);
	if (!key) return;
	const checkJob = isCheckJobEnvelope(value);
	const what = checkJob ? "check job" : "automation run";
	active.automationQueue.enqueue(
		key,
		async (lease) => {
			if (checkJob) {
				// A check job only starts waiting here (da5cfae5). An idle Pi takes it
				// straight away; a running turn takes it when its current step ends.
				assertDeliveryAuthority(active, lease);
				active.checkJobToken = token;
				if (active.betweenStep.admitCheckJob(key, value)) {
					void refreshCheckJobHelpers(active, token);
					pumpWaitingCheckJobs(active, ctx);
				}
				return;
			}
			await deliverAutomationRun(active, value, ctx, lease);
			active.automationRetryAttempts.delete(key);
			const timer = active.automationRetryTimers.get(key);
			if (timer) clearTimeout(timer);
			active.automationRetryTimers.delete(key);
			if (!active.stop && pump === active) notify(ctx, `DevSpec remote: ${what} delivered.`);
		},
		(error) => scheduleAutomationRetry(active, key, token, ctx, error, false, what),
	);
}

/**
 * Revive a recoverably-ended server bond in place (idle timeout, redeploy,
 * transient not_found). The owning Pi process is still alive, so stopping the
 * pump would turn the server's inference into a real disconnect. Registration
 * uses the same conversation local_id; the server revives that identity and
 * rotates its hidden capability. Existing cursors/seen-command state stay on
 * the pump so recovery cannot replay answered owner turns.
 */
async function reviveRecoverableBond(
	active: PumpState,
	token: string,
	ctx: ExtensionContext,
	// Optional out-param: set when the revive demonstrably failed BECAUSE the
	// credentials are rejected (not transport noise). Lets the caller tell
	// "confirmed revocation, stop retrying" from "still ambiguous, ride it
	// out" without parsing messages (item 781886cf).
	failure?: { authFailed: boolean },
	// The server reported this connection ended (a push end or a poll status of
	// ended/not_found): it closed every request the connection carried (7a4d04fd).
	serverEnded = false,
): Promise<boolean> {
	if (active.stop || pump !== active) return false;
	// Re-read the saved credential before re-registering: a poll failure may have
	// been caused by a browser sign-in renewing its access token while the pump
	// slept or polled (item b59b18fa).
	token = await currentPumpToken(active, token);
	if (active.stop || pump !== active) return false;
	const prior = active.bond;
	const localId = ctx.sessionManager.getSessionId();
	try {
		const regRaw = await callDevspec(token, "register_connection", {
			local_id: localId,
			agent_name: AGENT_NAME,
			machine_hostname: hostname(),
			cwd: ctx.cwd,
			connection_capability_version: 1,
		}, { cwd: ctx.cwd, lane: "pump" });
		const reg = unwrapMcpResult(regRaw);
		if (reg.isError) return false;
		const details = (reg.details ?? {}) as Record<string, unknown>;
		const connectionId = (details.connection_id ?? details.connectionId) as string | undefined;
		const connectionCapability = connectionCapabilityFromResult(regRaw);
		if (!connectionId || !connectionCapability || active.stop || pump !== active) return false;

		let contextPayload = details;
		let sessionId = typeof details.session_id === "string" ? details.session_id : undefined;
		let attachedAt = typeof details.attached_at === "string" ? details.attached_at : undefined;
		let speechAttachmentId = typeof details.speech_attachment_id === "string" ? details.speech_attachment_id : undefined;
		if (!sessionId && prior.sessionId) {
			const attachRaw = await callDevspec(token, "attach_connection", {
				connection_id: connectionId,
				session_id: prior.sessionId,
			}, { cwd: ctx.cwd, lane: "pump" });
			const attach = unwrapMcpResult(attachRaw);
			if (attach.isError || active.stop || pump !== active) return false;
			const attached = (attach.details ?? {}) as Record<string, unknown>;
			contextPayload = { ...details, ...attached };
			sessionId = typeof attached.session_id === "string" ? attached.session_id : prior.sessionId;
			attachedAt = typeof attached.attached_at === "string" ? attached.attached_at : undefined;
			speechAttachmentId = typeof attached.speech_attachment_id === "string" ? attached.speech_attachment_id : undefined;
		}

		const recoveredScope = planRecoveredConnectionScope({
			currentConnectionId: prior.connectionId,
			nextConnectionId: connectionId,
			generation: active.generation,
			nextGeneration: connectionId === prior.connectionId ? active.generation : nextPumpGeneration++,
			cursor: active.cursor,
			dispatchCursor: active.dispatchCursor,
			systemNoticeCursor: active.systemNoticeCursor,
			synced: active.synced,
			agentName: AGENT_NAME,
			codename: typeof details.codename === "string" ? details.codename : prior.codename,
		});
		const changedConnection = recoveredScope.changedConnection;
		const bond: BondState = {
			...applyConnectionContext(prior, contextPayload),
			connectionId,
			projectId: typeof details.project_id === "string" ? details.project_id : prior.projectId,
			connectionCapability,
			codename: typeof details.codename === "string" ? details.codename : prior.codename,
			sessionId,
			attachedAt,
			speechAttachmentId,
		};

		active.pushGenerationFence.invalidate();
		active.pushAbort?.abort();
		if (active.pushReconnectTimer) clearTimeout(active.pushReconnectTimer);
		active.pushReconnectTimer = undefined;
		active.pushClosed = false;
		active.pushEnded = undefined;
		active.pushAttempts = 0;
		active.errors = 0;
		active.bond = bond;
		active.generation = recoveredScope.generation;
		active.cursor = recoveredScope.cursor;
		active.dispatchCursor = recoveredScope.dispatchCursor;
		active.systemNoticeCursor = recoveredScope.systemNoticeCursor;
		active.synced = recoveredScope.synced;
		active.connectionIdentity = recoveredScope.connectionIdentity;
		if (changedConnection) {
			resetDirectedQuestionReceiptBatch();
			// A replacement row is different authority: pending bindings for the old
			// connection's turns must not be inherited here (item 6f4136d8).
			commandTurnBindings.clear();
			pendingWorkSubjects.clear();
			clearDealtRefs();
			activeCommandStyles.clear();
			pendingBackgroundTaskIds.clear();
			activeCommandTurnIdentity = null;
			parkedWorkSubject = null;
			active.workSubject = null;
			active.workSubjectNeedsClear = false;
			refreshActivityStatus(active);
			active.advisoryCarry = [];
			active.attachmentRetryAttempts.clear();
			active.automationQueue.invalidate();
			active.automationQueue = new DeliveryQueue();
			// Another connection's check jobs are not this one's to rule.
			dropWaitingCheckJobs(active);
			for (const timer of active.automationRetryTimers.values()) clearTimeout(timer);
			active.automationRetryTimers.clear();
			active.automationRetryAttempts.clear();
			revokeSystemNoticeState(active.systemNoticeKey);
			active.systemNoticeKey = bindSystemNoticeState({
				piSessionId: localId,
				connectionId,
				pumpGeneration: active.generation,
			});
			// General bond recovery remains valid, but a replacement row is different
			// interaction authority and cannot inherit the old run or journal ACK.
			revokeInteractionForAttachmentChange(active, ctx);
			replaceInteractionJournal(new InteractionEventJournal());
		} else {
			// Same-row revival rotates only the hidden transport capability. Exact
			// attempts and durable receipts remain authoritative in the same workflow.
			for (const run of interactionRunsByEvent.values()) {
				if (run.active === active && run.authority.connectionId === connectionId &&
					run.authority.sourceSessionId === sessionId) {
					run.authority.connectionCapability = connectionCapability;
				}
			}
		}
		// The request chain (item 7a4d04fd) survives a same-row revive of a live
		// connection: its requests are still open on the server, and dropping it
		// would leak them. A replacement row carries none of them, and an ended
		// connection's were all closed: then it rebuilds from the journal.
		if (changedConnection || serverEnded) dropRequestChain();
		setBond(bond);
		pi_setPlanToolActive(Boolean(bond.sessionId));
		pi_setQuestionToolActive(Boolean(bond.sessionId && bond.connectionCapability));
		pi_setPollToolActive(Boolean(bond.sessionId && bond.connectionCapability));
		setRemoteStatus(ctx);
		if (bond.sessionId) void enrichBondWithSession(bond.sessionId);
		resumePersistedInteractionEvents(active, ctx);
		startPushChannel(active, token, await resolveEndpoint());
		signalWake(active);
		return true;
	} catch (err) {
		if (err instanceof DevspecAuthError && !isSignedOutAuthError(err)) {
			// Another Pi process or background call may have renewed the saved
			// access token while register_connection was in flight (b59b18fa).
			const after = await currentPumpToken(active, token);
			if (after !== token) {
				return reviveRecoverableBond(active, after, ctx, failure, serverEnded);
			}
		}
		if (failure) failure.authFailed = err instanceof DevspecAuthError;
		return false;
	}
}

async function ensureRoomSync(active: PumpState, ctx: ExtensionContext, token: string, endpoint: string): Promise<void> {
	if (pump !== active || active.stop) return;
	const b = active.bond;
	if (!b.projectId || !b.sessionId || !b.speechAttachmentId) {
		active.roomSync?.close(true); active.roomSync = undefined; active.roomSyncKey = undefined; pi_appendRoomScope(null, active.localSessionId); return;
	}
	const effective = await resolveToken();
	const effectiveEndpoint = await resolveEndpoint();
	if (pump !== active || active.stop) return;
	// Same person and server as the pump: a renewed token is the same principal.
	if (!effective || principalOf(effective) !== active.credentialPrincipal || effectiveEndpoint !== endpoint) {
		active.roomSync?.close(true); active.roomSync = undefined; pi_appendRoomScope(null, active.localSessionId); return;
	}
	// Connection identity fences the authenticated principal; credentials are never
	// part of the persisted scope. Endpoint credentials/query strings are omitted.
	const url = new URL(endpoint);
	const scope = { endpoint: `${url.origin}${url.pathname}`, projectId: b.projectId, nativeSessionId: active.localSessionId, connectionId: b.connectionId, sessionId: b.sessionId, attachmentId: b.speechAttachmentId };
	const capability = b.connectionCapability;
	const key = JSON.stringify([scope, capability]); // process memory only
	if (active.roomSyncKey === key && (active.roomSync || Date.now() - (active.roomSyncAttemptAt ?? 0) < 60_000)) return;
	const old = active.roomSync;
	active.roomSync = undefined;
	old?.close(old.store.scope.sessionId !== scope.sessionId || old.store.scope.attachmentId !== scope.attachmentId || old.store.scope.connectionId !== scope.connectionId);
	active.roomSyncKey = key; active.roomSyncAttemptAt = Date.now();
	const current = () => pump === active && !active.stop && ctx.sessionManager.getSessionId() === active.localSessionId && getBond()?.connectionId === scope.connectionId && getBond()?.connectionCapability === capability && active.bond.connectionId === scope.connectionId && active.bond.sessionId === scope.sessionId && active.bond.speechAttachmentId === scope.attachmentId && active.bond.connectionCapability === capability;
	try {
		const advertised = await readDevspecResource(effective.token, "devspec://product/remote-ingress-contract", { lane: "pump", timeoutMs: 5_000 });
		if (!current() || !advertisesRoomContext(advertised)) return;
		// Rows this connection posted before this copy existed are its own too; a
		// bare "Pi" without a codename would also match the owner's other Pis.
		const identity = active.connectionIdentity;
		const store = await openRoomStore(scope, { current, principalFingerprint: principalOf(effective), selfLabel: identity.connection_id === scope.connectionId && identity.codename ? identity.label : null });
		if (!current()) { store.close(true); return; }
		const sessionEventsNegotiated = advertisesSessionEvents(advertised);
		const noticeReplyNegotiated = advertisesNoticeReply(advertised);
		active.roomSync = new RoomSync({
			store, sessionEventsNegotiated, noticeReplyNegotiated, current, liveCursor: () => active.cursor,
			wake: () => { if (current()) signalWake(active); },
			onError: () => debug("room storage unavailable", { errorPresent: true }),
			fetchHistory: async (args) => {
				if (!current()) throw new Error("room attachment changed");
				let raw: unknown;
				const pollToken = await currentPumpToken(active, effective.token);
				try {
					raw = await callDevspec(pollToken, "poll_connection", {
						connection_id: scope.connectionId, ingress_version: 1, delegated_scope_version: 1,
						active_plan_projection_version: 1, system_notice_version: SYSTEM_NOTICE_CHANNEL_VERSION, sender_style_version: 1,
						room_context_version: 1, session_polls_projection_version: 2, check_job_version: CHECK_JOB_VERSION, wait_ms: 0, ...args,
					}, { timeoutMs: POLL_TIMEOUT_MS, cwd: ctx.cwd, lane: "pump", beforeSend: () => { if (!current()) throw new DevspecToolError("Room history attachment changed before send."); }, ...(capability ? { connectionCapability: capability } : {}) });
				} catch (error) {
					// The embedded client raises MCP refusals before unwrapMcpResult.
					if (current() && (error instanceof DevspecToolError || error instanceof DevspecAuthError)) {
						active.roomSync?.close(true); active.roomSync = undefined; active.roomSyncAttemptAt = Date.now();
						pi_appendRoomScope(null, active.localSessionId);
						signalWake(active);
					}
					throw error;
				}
				const response = unwrapMcpResult(raw);
				if (response.isError) {
					// A server refusal is not permission to keep using cached room data.
					if (current()) { active.roomSync?.close(true); active.roomSync = undefined; pi_appendRoomScope(null, active.localSessionId); }
					throw new Error("room history refused");
				}
				const details = response.details as { session_id?: unknown; speech_attachment_id?: unknown } | null;
				if (!current()) throw new Error("room history attachment changed");
				if (details?.session_id !== scope.sessionId || details?.speech_attachment_id !== scope.attachmentId) {
					active.roomSync?.close(true); active.roomSync = undefined; active.roomSyncAttemptAt = Date.now();
					pi_appendRoomScope(null, active.localSessionId);
					signalWake(active); // only the main pump adopts the new attachment
					throw new Error("room history attachment mismatch");
				}
				return parsePollPayload(response.details, active.connectionIdentity, { systemNoticeNegotiated: true, senderStyleNegotiated: true, roomContextNegotiated: true, sessionEventsNegotiated, noticeReplyNegotiated });
			},
		});
		if (current()) { pi_appendRoomScope(scope); active.roomSync.schedule(); signalWake(active); }
	} catch (error) {
		if (!current()) return;
		debug("room storage unavailable", { errorPresent: true });
		const unsupported = (error as { code?: unknown } | null)?.code === "ERR_UNKNOWN_BUILTIN_MODULE";
		notify(ctx, unsupported
			? "Local room history needs Node.js 22.19 or later. Command delivery and online reads still work."
			: "Local room history is temporarily unavailable. Command delivery and online reads still work.", "warning");
	}
}

async function pumpLoop(ctx: ExtensionContext): Promise<void> {
	const active = pump;
	if (!active) return;
	const resolved = await resolveToken();
	if (!resolved) return;
	active.credentialPrincipal = principalOf(resolved);
	// Renewed each lap (currentPumpToken): a browser sign-in's token changes daily.
	let token = resolved.token;

	// Push mode: SSE wakes us; we fetch the package with a no-hold poll.
	// Falls back to the held long-poll if the channel stays unavailable.
	const endpoint = await resolveEndpoint();
	startPushChannel(active, token, endpoint);
	let pushMode = true;
	// The safety tick keeps presence fresh and catches anything the stream missed.
	// Cadence is module-scope PUSH_SAFETY_MS (pinned by presence-cadence tests).
	let notifiedFallback = false;
	// Degraded-episode notice: warned once per prolonged failure run, cleared
	// with a single recovery notice on the next clean lap (item 781886cf).
	let notifiedDegraded = false;

	while (pump === active && !active.stop) {
		lastCtx = ctx;
		token = await currentPumpToken(active, token);
		if (pump !== active || active.stop) return;
		ensurePushInteractionNegotiation(active, token, endpoint);
		if (active.stop || pump !== active) return;
		// Server told us the bond ended — only a human End / local stop is sticky.
		if (active.pushEnded !== undefined) {
			if (isPermanentServerEnd("ended", active.pushEnded)) {
				notify(ctx, `DevSpec remote: connection ended${active.pushEnded ? ` (${active.pushEnded})` : ""}.`, "info");
				await stopPump(ctx, "owner_gone", true);
				closePiOnPersonEnd(ctx, "ended", active.pushEnded);
				return;
			}
			debug("push ended recoverable", { reasonPresent: Boolean(active.pushEnded) });
			if (await reviveRecoverableBond(active, token, ctx, undefined, true)) {
				pushMode = true;
				notifiedFallback = false;
				continue;
			}
			active.errors += 1;
			await retryAfterPollFailure(active);
			continue;
		}
		if (pushMode && active.pushClosed) {
			pushMode = false;
			if (!notifiedFallback) {
				notifiedFallback = true;
				debug("push unavailable — held long-poll fallback");
			}
		}
		if (pushMode) {
			await waitForWake(active, PUSH_SAFETY_MS);
			if (active.stop || pump !== active) return;
			if (active.pushEnded !== undefined) continue; // handled at the top
			if (active.pushClosed) continue; // fall through to long-poll next lap
		}
		// In-process status reads share the existing safety cadence and never wake
		// the model or block command polling on a missing provider.
		void pi_refreshBackgroundWork();
		// Retry timers already wake the pump when due. Neither waiting for a
		// future retry nor merely attempting a deferred start may starve the
		// ordinary command/control poll (4284a43c / 4221d08e).
		await drainInteractionRetries(active, ctx);
		if (active.stop || pump !== active) return;
		// Re-read the credential after the wake wait (up to 45s): a browser sign-in
		// that crossed its 12-hour renewal point during the wait (or was renewed by
		// another Pi or work-lane call) invalidates the pre-sleep token in Clerk as
		// soon as the refresh completes (item b59b18fa).
		token = await currentPumpToken(active, token);
		if (active.stop || pump !== active) return;
		drainControlResults(active, ctx, token, endpoint);

		// The server can claim ten at once. Negotiate only when that complete batch
		// fits; otherwise ordinary 1.3 command polling continues while notices stay
		// server-retained behind the still-aware SSE marker.
		void ensureRoomSync(active, ctx, token, endpoint).catch(() => debug("room storage unavailable", { errorPresent: true }));
		if (active.stop || pump !== active) return;
		const systemNoticeNegotiated = hasSystemNoticeBatchCapacity(active.systemNoticeKey);
		const senderStyleNegotiated = systemNoticeNegotiated;
		let roomContextNegotiated = senderStyleNegotiated && Boolean(active.roomSync);
		let roomWatch: Record<string, unknown> = {};
		if (roomContextNegotiated) {
			try { roomWatch = { ...active.roomSync!.store.watch(), ...active.roomSync!.negotiationWatch() }; }
			catch {
				active.roomSync?.close(); active.roomSync = undefined;
				active.roomSyncAttemptAt = Date.now(); roomContextNegotiated = false;
				debug("room storage unavailable", { errorPresent: true });
			}
		}
		// Claims are idle-only. A durable application ACK is different: it must
		// travel immediately while the model is busy, before the 30-second event
		// lease can redeliver. catch_up below keeps that ACK lap event/command-free.
		const interactionEventAck = interactionEventsRelevant(active)
			? interactionJournal.nextAck(active.bond.connectionId, active.bond.sessionId)
			: null;
		const interactionClaimIdle = interactionEventsRelevant(active)
			&& Boolean(active.bond.sessionId) && !active.busy
			&& !active.runtimeOccupancy.isBusy() && ctx.isIdle();
		// Busy + preempt on: claim the event so we can abort, then apply once idle.
		// Do not mix this with an ACK catch_up lap (that lane is event-free).
		const interactionClaimBusyPreempt = interactionEventsRelevant(active)
			&& Boolean(active.bond.sessionId)
			&& preemptOwnerCached
			&& !interactionClaimIdle
			&& !interactionEventAck;
		const interactionEventNegotiated = interactionClaimIdle || interactionClaimBusyPreempt || Boolean(interactionEventAck);
		const commandOfferNegotiated = Boolean(active.bond.sessionId && active.bond.speechAttachmentId && active.bond.connectionCapability);
		const commandHandoffReady = commandOfferNegotiated && !interactionEventAck ? pi_commandHandoffReady(active, ctx) : null;
		let payload: unknown;
		const refusal = usageRefusal.statusField(Date.now());
		const pollWorkSubject = workSubjectWireField(active.busy, active.workSubject, active.workSubjectNeedsClear);
		try {
			const raw = await callDevspec(
				token,
				"poll_connection",
				{
					connection_id: active.bond.connectionId,
					ingress_version: 1,
					delegated_scope_version: 1,
					active_plan_projection_version: 1,
					// Item bba35976: the poll inventory that is never dropped when the room
					// has more polls than fit; it carries the totals and where the rest are.
					session_polls_projection_version: 2,
					// Item 55d71b0c: this host reads check jobs in dispatches[]. Sent on every
					// poll (one without it clears it on the connection), and only because
					// busy below is truthful: the server reads it to tell when an offered job
					// has been left (remote-ingress semantics.check_job.busy).
					check_job_version: CHECK_JOB_VERSION,
					...(commandOfferNegotiated ? { command_offer_version: 1,
						...(commandHandoffReady ? { command_handoff_ready: commandHandoffReady } : {}) } : {}),
					...(systemNoticeNegotiated ? {
						system_notice_version: SYSTEM_NOTICE_CHANNEL_VERSION,
						system_notice_cursor: active.systemNoticeCursor,
						// Sender style rides the same gate: the server requires
						// system_notice_version as its prerequisite (item 6a511dab).
						sender_style_version: 1,
					} : {}),
					...(interactionEventNegotiated ? {
						interaction_event_version: 1,
						question_dismissal_event_version: 1,
						...(interactionEventAck ? interactionEventAckArgs(interactionEventAck) : {}),
					} : {}),
					...(roomContextNegotiated ? { room_context_version: 1, ...roomWatch } : {}),
					cursor_v2: active.cursor,
					dispatch_cursor: active.dispatchCursor,
					wait_ms: pushMode ? 0 : POLL_WAIT_MS,
					...(interactionEventAck && (active.busy || active.runtimeOccupancy.isBusy()) ? { catch_up: true } : {}),
					// Generic busy projection is forbidden for exact interaction attempts;
					// their lease is refreshed with report_keepalive and exact tuple.
					...(!activeInteractionRun(active) && !wakeAdmissionPending(active) ? { busy: active.busy, progress_marker: currentProgressMarker(), ...pollWorkSubject } : {}),
					listener_armed: true,
					agent_name: AGENT_NAME,
					agent_stats: runtimeAgentStats(ctx),
					// What this Pi carries out (item 6beb89c6). Authoritative once sent:
					// DevSpec offers exactly these, so Clear only to a Pi that has it.
					control_verbs: [...CONTROL_VERBS],
					...refusal,
				},
				{ timeoutMs: POLL_TIMEOUT_MS, cwd: ctx.cwd, lane: "pump",
					beforeSend: () => { if (commandHandoffReady && pi_commandHandoffReady(active, ctx) !== commandHandoffReady) throw new StaleCommandHandoffError("Command readiness changed before send."); },
					...((interactionEventNegotiated || commandOfferNegotiated) && active.bond.connectionCapability ? { connectionCapability: active.bond.connectionCapability } : {}) },
			);
			const { details, isError, text } = unwrapMcpResult(raw);
			if (isError) {
				active.roomSync?.close(true); active.roomSync = undefined;
				pi_appendRoomScope(null, active.localSessionId);
				throw new Error(text || "poll_connection failed");
			}
			usageRefusal.delivered(refusal);
			if (!active.busy && pollWorkSubject.work_subject === null && active.workSubject === null) {
				active.workSubjectNeedsClear = false;
			}
			payload = details;
			if (notifiedDegraded) {
				notifiedDegraded = false;
				notify(ctx, "DevSpec remote: connection recovered.", "info");
			}
			active.errors = 0;
		} catch (err) {
			if (err instanceof StaleCommandHandoffError) { signalWake(active); continue; }
			if (err instanceof DevspecToolError || err instanceof DevspecAuthError) {
				active.roomSync?.close(true); active.roomSync = undefined; active.roomSyncAttemptAt = Date.now();
				pi_appendRoomScope(null, active.localSessionId);
			} else active.roomSync?.store.markOffline();
			// Only CONFIRMED credential rejection ends the bond (item 781886cf).
			// Unavailable validation, transport noise, and ambiguous 401s ride
			// out the backoff below. An auth-shaped failure first gets one
			// revive, which re-validates the token and mints a fresh capability
			// — an expired capability heals with no user action. Never stamp
			// owner_gone / local_stop for anything but a dead host / human stop:
			// confirmed rejection stamps auth.
			if (shouldEndBondOnPollFailure(err)) {
				// If a browser sign-in renewed its access token while this poll was in
				// flight, Clerk invalidated the old token on refresh. Switch to the
				// renewed token and continue polling (item b59b18fa).
				if (!isSignedOutAuthError(err)) {
					const renewed = await currentPumpToken(active, token);
					if (renewed !== token) {
						token = renewed;
						continue;
					}
				}
				const failure = { authFailed: false };
				if (await reviveRecoverableBond(active, token, ctx, failure)) {
					pushMode = true;
					notifiedFallback = false;
					continue;
				}
				if (failure.authFailed) {
					notify(ctx, "DevSpec remote: credentials rejected — bond ended. /devspec.login to reconnect.", "error");
					await stopPump(ctx, "auth");
					return;
				}
				// Revive failed without proving revocation (transport noise mid
				// revive) — fall through to the recoverable path, not the end.
			}
			active.errors += 1;
			if (active.errors === 1 || active.errors % MAX_CONSECUTIVE_ERRORS === 0) {
				debug("poll recoverable", { errors: active.errors, errorPresent: Boolean(err) });
			}
			if (active.errors === MAX_CONSECUTIVE_ERRORS && !notifiedDegraded) {
				// Prolonged failure, still retrying: say so once, with the one
				// manual action that helps. Short blips stay quiet by design.
				notifiedDegraded = true;
				notify(ctx, "DevSpec remote: connection troubled — retrying automatically. /devspec.remote reconnect to retry now.", "warning");
			}
			void beatBusy(active.busy);
			await retryAfterPollFailure(active);
			continue;
		}

		if (active.stop || pump !== active) return;

		// The long-poll path also reports server-side ends (status: 'ended').
		// Only a human End / local stop is sticky. Redeploy / not_found / a
		// missing reason stay recoverable — ride them out in place.
		const status = (payload as { status?: string } | null)?.status;
		if (status === "ended" || status === "not_found") {
			const endReason = (payload as { end_reason?: string | null } | null)?.end_reason ?? null;
			if (isPermanentServerEnd(status, endReason)) {
				notify(ctx, `DevSpec remote: connection ended${endReason ? ` (${endReason})` : ""}.`, "info");
				await stopPump(ctx, "owner_gone", true);
				closePiOnPersonEnd(ctx, status, endReason);
				return;
			}
			active.errors += 1;
			debug("poll recoverable server response", { ended: status === "ended", reasonPresent: Boolean(endReason) });
			if (await reviveRecoverableBond(active, token, ctx, undefined, true)) {
				pushMode = true;
				notifiedFallback = false;
				continue;
			}
			await retryAfterPollFailure(active);
			continue;
		}

		// "Nothing new" from a server that could not read the room checked nothing:
		// a failed check-in, retried on the same growing back-off. The streak is not
		// reset, because nothing was handled.
		if (pollCheckedNothing(payload)) {
			active.errors += 1;
			debug("poll answered without checking the room", { errors: active.errors });
			await retryAfterPollFailure(active);
			continue;
		}

		// Parse the complete public event lane before host application or local ACK
		// commitment. Unknown/malformed versions remain server-retained.
		let interactionEvent: DirectedQuestionEventV1 | null;
		try {
			interactionEvent = parseDirectedQuestionEventPollPayload(payload, interactionEventNegotiated);
		} catch (error) {
			active.errors += 1;
			debug("interaction event payload rejected", { errors: active.errors, errorPresent: Boolean(error) });
			await retryAfterPollFailure(active);
			continue;
		}
		if (interactionEventAck) {
			const ackDetails = interactionJournal.detailsFor(interactionEventAck.event_id);
			if (interactionJournal.markAcknowledged(interactionEventAck.event_id, interactionEventAck.claim_token) && ackDetails) {
				pi_appendInteractionEntry("acknowledged", ackDetails);
			}
		}

		// Adopt the server's CURRENT attachment every lap (edea1a91: the server is
		// the sole attachment authority — the client observes, never re-adopts from
		// local state). Without this, an owner attaching the connection from the UI
		// after a sessionless auto-bond never took effect locally: bond.sessionId
		// stayed null, so the mechanical trail and the mechanical final answer
		// skipped every turn ('not attached') and only deliberate tool-posts reached
		// the UI — the bouncing-dots regression of item ce5a1432. Applies to detach
		// too (server session_id null → posting stops).
		const serverSessionId = (payload as { session_id?: string | null } | null)?.session_id ?? null;
		const serverAttachedAt = (payload as { attached_at?: string | null } | null)?.attached_at ?? undefined;
		const serverAttachmentId = (payload as { speech_attachment_id?: string | null } | null)?.speech_attachment_id ?? undefined;
		if (serverSessionId !== (active.bond.sessionId ?? null) || serverAttachedAt !== active.bond.attachedAt || serverAttachmentId !== active.bond.speechAttachmentId) {
			resetDirectedQuestionReceiptBatch();
			// The server migration atomically seals/releases an in-flight exact
			// interaction on detach/reattach. Abort local execution immediately so
			// no model/tool side effect continues under revoked source authority.
			revokeInteractionForAttachmentChange(active, ctx);
			// A new room (or detach) invalidates pending bindings for the old room's
			// turns: identical terminal text must not inherit them (item 6f4136d8).
			commandTurnBindings.clear();
			pendingWorkSubjects.clear();
			clearDealtRefs();
			activeCommandStyles.clear();
			pendingBackgroundTaskIds.clear();
			activeCommandTurnIdentity = null;
			parkedWorkSubject = null;
			active.workSubject = null;
			active.workSubjectNeedsClear = false;
			refreshActivityStatus(active);
			const next = {
				...active.bond,
				sessionId: serverSessionId ?? undefined,
				attachedAt: serverAttachedAt,
				speechAttachmentId: serverAttachmentId,
				// A new room (or detach) must not keep the previous room's title.
				sessionTitle: undefined,
				attachContext: undefined,
				roomDigest: undefined,
			};
			active.roomSync?.close(true); active.roomSync = undefined; active.roomSyncKey = undefined;
			pi_appendRoomScope(null, active.localSessionId);
			active.bond = next;
			void ensureRoomSync(active, ctx, token, endpoint).catch(() => debug("room storage unavailable", { errorPresent: true }));
			const detachTail = authoritativeActivePlanTransitionTail(
				active.awarenessKey,
				active.activePlanTail,
				"",
			);
			if (detachTail) active.pendingActivePlanTail = detachTail;
			active.activePlanTail = "";
			active.pendingSessionPollsTail = "";
			active.sessionPollsTail = "";
			active.pendingStillToDiscussTail = "";
			active.stillToDiscussTail = "";
			active.pendingProjectIncidentsTail = "";
			active.projectIncidentsTail = "";
			setBond(next);
			pi_syncBackgroundScope();
			pi_setPlanToolActive(Boolean(serverSessionId));
			pi_setQuestionToolActive(Boolean(serverSessionId && next.connectionCapability));
			pi_setPollToolActive(Boolean(serverSessionId && next.connectionCapability));
			setRemoteStatus(ctx);
			debug("attachment adopted from server", { attached: Boolean(serverSessionId) });
			// Refresh display identity only. Command-turn context is canonical ingress.
			if (serverSessionId) {
				void enrichBondWithSession(serverSessionId);
				// Reattachment may follow a message_end whose custom message persisted
				// while authority was detached. Rebuild from disk before considering ACK.
				replaceInteractionJournal(InteractionEventJournal.reconstruct(
					readPersistedActiveBranchEntries(ctx.sessionManager) ?? [],
					ctx.sessionManager.getSessionId(),
				));
			}
			resumePersistedInteractionEvents(active, ctx);
			ensurePushInteractionNegotiation(active, token, endpoint);
		}

		if (interactionEvent) {
			try { active.roomSync?.store.observeQuestion(interactionEvent); }
			catch { debug("room storage unavailable", { errorPresent: true }); }
			const idle = !active.busy && !active.runtimeOccupancy.isBusy() && ctx.isIdle();
			if (decideInteractionDelivery({
				idle,
				preemptEnabled: preemptOwnerCached,
				hasEvent: true,
			}) === "preempt") {
				interactionJournal.observe(interactionApplicationDetails(active, ctx, interactionEvent));
				if (interactionJournal.notePreemptAbort(interactionEvent.event_id)) {
					debug("preempt: aborting running turn for question answer");
					pi_abort();
					const settled = await waitUntil(
						() => ctx.isIdle() && !active.busy && !active.runtimeOccupancy.isBusy(),
						{ timeoutMs: 8_000, intervalMs: 50 },
					);
					debug("preempt", { settled });
					if (shouldClearStrandedBusyAfterAbort({ settled, ctxIdle: ctx.isIdle(), occupancyBusy: active.runtimeOccupancy.isBusy(), pumpBusy: active.busy })) {
						// The abort landed but settle accounting never ran (item 3f07f97b):
						// nothing is running, so busy is stranded, not live. Clear it so
						// the event can apply instead of deferring forever.
						active.busy = false;
						void beatBusy(false);
						debug("preempt: cleared stranded busy after unsettled abort");
					}
				} else {
					debug("interaction preempt already aborted for event; awaiting idle");
					if (shouldClearStrandedBusyAfterAbort({ settled: false, ctxIdle: ctx.isIdle(), occupancyBusy: active.runtimeOccupancy.isBusy(), pumpBusy: active.busy })) {
						// Same recovery for a wedge that formed before this fix (item
						// 3f07f97b): no fresh abort ran this lap, but nothing is running
						// and busy is set, so it is stranded all the same.
						active.busy = false;
						void beatBusy(false);
						debug("preempt: cleared stranded busy after unsettled abort");
					}
				}
				if (pump !== active || active.stop) continue;
			}
			if (!await applyInteractionEvent(active, ctx, interactionEvent)) {
				active.errors += 1;
				debug("interaction event exact-workflow guard rejected", { errors: active.errors });
				await retryAfterPollFailure(active);
			} else {
				pollLapCompleted(active);
			}
			// The server's event-only lane intentionally carries no canonical ingress,
			// dispatch, notice, cursor, control, plan, trail, or activity payload.
			continue;
		}

		// Titles are job-generated from the first substantial message: an attach
		// that found none retries on a slow cadence (never hot-polled) until one
		// lands — and a refresh never re-injects the attach block.
		if (active.bond.sessionId && !isRealSessionTitle(active.bond.sessionTitle)) {
			const last = active.lastSessionEnrichAt ?? 0;
			if (Date.now() - last > 60_000) {
				active.lastSessionEnrichAt = Date.now();
				void enrichBondWithSession(active.bond.sessionId);
			}
		}

		const pkg = parsePollPayload(payload, active.connectionIdentity, { systemNoticeNegotiated, senderStyleNegotiated, roomContextNegotiated, sessionEventsNegotiated: roomContextNegotiated && roomWatch.session_events_version === 1, noticeReplyNegotiated: roomContextNegotiated && roomWatch.notice_reply_version === 1 });
		if (pkg.canonicalState === "invalid") {
			if (roomContextNegotiated) {
				// Re-request the preserved lane; never reinterpret a malformed1.6
				// payload as an older envelope or let cache availability wedge intake.
				active.roomSync?.close(); active.roomSync = undefined;
				active.roomSyncAttemptAt = Date.now();
			}
			// A negotiated changed response without a valid known ingress envelope
			// has no executable or contextual meaning. Keep the canonical cursor
			// unchanged so a corrected response can be retried.
			const dispatches = (payload as { dispatches?: unknown[] } | null)?.dispatches ?? [];
			for (const dispatch of dispatches) enqueueDispatch(active, token, dispatch, ctx);
			if (pkg.dispatchCursor) active.dispatchCursor = pkg.dispatchCursor;
			active.errors += 1;
			debug("canonical ingress rejected", { errors: active.errors, errorPresent: Boolean(pkg.canonicalError) });
			// Say so once per reason, here and in the room: the sender cannot see
			// this terminal, and a silent retry looked like DevSpec had lost the
			// message (item 39c05c1f). The retry above is unchanged.
			const unreadable = unreadableRemoteMessageNotice(pkg.canonicalError, active.unreadableIngressReported);
			if (unreadable) {
				active.unreadableIngressReported = unreadable.key;
				notify(ctx, unreadable.local, "error");
				let unreadableStatus: "skipped" | "rejected" | "malformed" | undefined;
				let unreadableRefusal: PostSessionRefusal | undefined;
				void postToSession(unreadable.room, {
					commandTurnUnbound: true,
					callerSurfacesRefusal: true,
					onReceipt: (s, r) => {
						if (s !== "stored" && s !== "idempotently_stored") unreadableStatus = s;
						if (r) unreadableRefusal = r;
					},
				}).then(stored => {
					if (!stored && unreadableRefusal) {
						const notice = TrailDeliveryState.formatRefusal(unreadableRefusal, "message", unreadableStatus ?? "refused");
						if (safeHasUI(ctx)) notify(ctx, notice, "warning");
						else console.error(notice);
					}
				});
			}
			await retryAfterPollFailure(active);
			continue;
		}
		if (pkg.canonicalState === "valid") active.unreadableIngressReported = undefined;

		if (pkg.canonicalState === "valid" && pkg.ownerBundle) {
			active.bond = applyConnectionContext(active.bond, payload);
			setBond(active.bond);
		}

		// Additive read model: no storage result is used for command admission,
		// notice/question ACKs, Working, attachment hydration or speech.
		active.roomSync?.observe(pkg);

		// Tell the person once, by closed section names only: the agent is working
		// without that part of the room (item 39c05c1f).
		const roomState = unreadableRoomStateNotice(pkg.advisoryRejections, active.unreadableRoomStateReported);
		if (roomState) {
			active.unreadableRoomStateReported = roomState.key;
			notify(ctx, roomState.local, "warning");
		}
		if (pkg.advisoryRejections?.length) {
			debug("optional room state rejected", {
				sessionPolls: pkg.advisoryRejections.includes("session_polls"),
				stillToDiscuss: pkg.advisoryRejections.includes("still_to_discuss"),
				...(pkg.advisoryRejections.includes("session_activity") ? { sessionActivity: true } : {}),
				...(pkg.advisoryRejections.includes("session_events") ? { sessionEvents: true } : {}),
				...(pkg.advisoryRejections.includes("notice_reply") ? { noticeReply: true } : {}),
				...(pkg.advisoryRejections.includes("project_incidents") ? { projectIncidents: true } : {}),
			});
		}

		if (pkg.unboundSenderStyleIds && pkg.unboundSenderStyleIds.length > 0) {
			// Binding is lenient by design (item 6a511dab): styles never wedge
			// commands. Counts only — the entry names a command this delta did
			// not deliver, so there is nothing to attach and nothing lost.
			debug("sender styles without a delivered command", { count: pkg.unboundSenderStyleIds.length });
		}
		if (pkg.systemNotices.length > 0) {
			if (!acceptSystemNotices(active.systemNoticeKey, pkg.systemNotices)) {
				active.errors += 1;
				debug("system notice memory queue rejected", { errors: active.errors, count: pkg.systemNotices.length });
				await retryAfterPollFailure(active);
				continue;
			}
			// This independent point advances only after the entire validated batch is
			// retained in bounded memory (busy) or synchronously accepted by idle Pi.
			if (pkg.systemNoticeCursor) active.systemNoticeCursor = pkg.systemNoticeCursor;
			// A claim may be capped while more rows remain. Coalesce one immediate
			// no-hold lap while another complete batch still fits; once capacity is
			// below ten, ordinary SSE-driven command polling continues under 1.3.
			if (hasSystemNoticeBatchCapacity(active.systemNoticeKey)) signalWake(active);
			if (!active.busy && ctx.isIdle()) {
				try { deliverQueuedSystemNotices(active, ctx); } catch (error) {
					debug("system notice idle delivery failed", { errorPresent: Boolean(error) });
				}
			}
		}

		if (pkg.activeSessionPlans !== undefined) {
			const planTail = serializeActiveSessionPlansProjection(pkg.activeSessionPlans, active.bond.connectionId);
			const transitionTail = authoritativeActivePlanTransitionTail(
				active.awarenessKey,
				active.activePlanTail,
				planTail,
			);
			if (transitionTail) active.pendingActivePlanTail = transitionTail;
			active.activePlanTail = planTail;
			pi_setPlanToolActive(Boolean(active.bond.sessionId || planTail));
		}

		if (pkg.sessionPolls !== undefined) {
			const pollTail = serializeSessionPollsProjection(pkg.sessionPolls);
			if (pollTail !== active.sessionPollsTail) active.pendingSessionPollsTail = pollTail;
			active.sessionPollsTail = pollTail;
			pi_setPollToolActive(Boolean(active.bond.sessionId && active.bond.connectionCapability));
		}

		if (pkg.projectIncidents !== undefined) {
			const incidentsTail = serializeProjectIncidentsProjection(pkg.projectIncidents);
			if (incidentsTail !== active.projectIncidentsTail) active.pendingProjectIncidentsTail = incidentsTail;
			active.projectIncidentsTail = incidentsTail;
		}

		if (pkg.stillToDiscuss !== undefined) {
			// A changed package supplies a snapshot or explicit unavailability. Both
			// replace prior awareness; an idle response leaves it alone (01b7c2e2).
			const discussTail = serializeStillToDiscussProjection(pkg.stillToDiscuss);
			if (discussTail !== active.stillToDiscussTail) active.pendingStillToDiscussTail = discussTail;
			active.stillToDiscussTail = discussTail;
		}

		const control = parseControlCommand(pkg.control);
		if (control) {
			lastCtx = ctx;
			// Reload is terminal for this pump frame (item e4d5612c). Ack first so
			// a revived bond cannot see the same pending CONTROL, then reload, then
			// return. Do not notify on the old ctx after a successful reload.
			if (control.verb === "clear" && !ctx.isIdle()) {
				// Mid-response: hand the control back now, as received rather than done,
				// so DevSpec's one control slot, and with it the owner's Stop, stays free;
				// the clear runs when this response ends. A redelivery before the ack
				// lands schedules nothing twice.
				if (!active.queuedClears.has(control.id)) {
					active.queuedClears.add(control.id);
					void clearForOwner(ctx).then(
						() => notify(ctx, "DevSpec remote: conversation cleared."),
						(err) => notify(ctx, `DevSpec remote: clear failed — ${err instanceof Error ? err.message : String(err)}`, "error"),
					);
				}
				try {
					await ackControl(token, active.bond.connectionId, control.id);
				} catch {
					debug("control acknowledgement failed", { errorPresent: true });
				}
			} else if (control.verb === "reload") {
				const lap = await runReloadLap({
					ack: async () => { await ackControl(token, active.bond.connectionId, control.id); },
					reload: () => reloadWithContext(extensionCommandContext() ?? (ctx as { reload?: () => Promise<void> })),
				});
				debug("control reload", { succeeded: lap.status === "reloaded", errorPresent: Boolean(lap.error) });
				if (lap.status === "reloaded") return;
				notify(ctx, `DevSpec remote: reload failed — ${lap.error ?? lap.status}`, "error");
			} else if (!active.controlResults.has(active.bond.connectionId, control.id)) {
				let catalog: ModelCatalogSnapshot | undefined;
				let collectionMs: number | undefined;
				let controlResult: ControlResult = { status: "completed" };
				try {
					const result = await executeControlCommand(control, {
						isIdle: () => ctx.isIdle(),
						abort: () => ctx.abort(),
						compact: () => compactWithContext(ctx),
						clear: () => clearForOwner(ctx),
						reload: () => reloadWithContext(extensionCommandContext() ?? (ctx as { reload?: () => Promise<void> })),
						setThinkingLevel: (level) => pi_setThinking(level),
						setModel: (modelId) => pi_setModel(modelId),
						notify: (message) => notify(ctx, message),
					});
					debug("control completed", { resultPresent: Boolean(result) });
					if (control.verb === "list_models") {
						const collectionStarted = performance.now();
						catalog = collectModelCatalog({
							scopedModels: ctx.scopedModels,
							modelRegistry: ctx.modelRegistry,
							model: ctx.model,
						});
						collectionMs = performance.now() - collectionStarted;
						debug("control catalogue collected", { models: catalog.models.length, collectionMs, catalogBytes: Buffer.byteLength(JSON.stringify(catalog)) });
						notify(ctx, `DevSpec remote: list_models — ${catalog.models.length} models.`);
					} else {
						notify(ctx, `DevSpec remote: ${control.verb} — ${result}.`);
					}
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err);
					debug("control failed", { messageChars: msg.length });
					controlResult = { status: "failed", error: control.verb === "list_models" ? "model_catalog_unavailable" : "control_failed" };
					catalog = undefined;
					notify(ctx, `DevSpec remote: ${control.verb} failed — ${msg}`, "error");
				} finally {
					// Pi emits no event when a request clamps to the already-active level.
					if (control.verb === "set_thinking") scheduleRuntimeStamp(ctx);
				}
				try {
					active.controlResults.produce({ connectionId: active.bond.connectionId, controlId: control.id, result: controlResult,
						...(catalog ? { catalog } : {}), ...(collectionMs !== undefined ? { collectionMs } : {}) }, pi_appendControlResult);
				} catch {
					debug("control result persistence failed", { errorPresent: true });
					notify(ctx, "DevSpec remote: couldn't save the control result locally. Delivery will retry in this runtime.", "warning");
				}
				drainControlResults(active, ctx, token, endpoint);
			}
		}

		// Canonical replay/reseed semantics replace timestamp inference: history is
		// inactive at the server boundary and can never enter ownerCommands.
		if (!active.synced && pkg.canonicalState === "valid") {
			active.synced = true;
			debug("canonical ingress synced", { cursorPresent: Boolean(pkg.cursorV2) });
		}
		if (pkg.advisoryContext && !pkg.ownerBundle && !pkg.rejectedBundle) {
			// Carry at most one server-bounded advisory window. It joins the next
			// command's model turn but is never an independently queued message.
			active.advisoryCarry = [pkg.advisoryContext];
		}

		let commandOfferHoldsCursor = false;
		if (commandOfferNegotiated) {
			try {
				const available = parseCommandOfferPoll(payload, { nativeSessionId: active.localSessionId,
					connectionId: active.bond.connectionId, sessionId: active.bond.sessionId!, attachmentId: active.bond.speechAttachmentId! });
				commandOfferHoldsCursor = Boolean(available.offer) || available.stale;
			} catch { commandOfferHoldsCursor = true; } // an invalid availability sidecar cannot consume input
		}
		await pi_receiveCommandOffer(payload, active, ctx, pkg.ownerBundle?.commands ?? []);
		if (pump !== active || active.stop) return;
		let commandDeliveryFailed = false;
		let commandRetryDelayMs = 0;
		if (pkg.rejectedBundle) {
			const unseen = active.seenOwnerCommands.takeUnseen(pkg.rejectedBundle.commands);
					noteDeliveredCommandRefs(unseen);
			if (unseen.length > 0) {
				const rejected = ownerBundleSubset(pkg.rejectedBundle, unseen);
				// Unavailable attachments are terminal for this immutable envelope, but
				// consume them only after the server acknowledges the explicit rejection.
				// A reporting failure releases the unseen subset and retains the cursor.
				const reported = await reportComplete("delivery_unavailable", rejected.commandTurnId, rejected.primaryCommand.id);
				if (reported) {
					active.attachmentRetryAttempts.delete(rejected.commandTurnId);
					active.seenOwnerCommands.commitBundle(unseen);
					pi_offerCanonicalReceived(unseen);
				} else {
					active.seenOwnerCommands.releaseBundle(unseen);
					commandDeliveryFailed = true;
					const failures = (active.attachmentRetryAttempts.get(rejected.commandTurnId) ?? 0) + 1;
					active.attachmentRetryAttempts.set(rejected.commandTurnId, failures);
					commandRetryDelayMs = nextDeliveryRetryDelayMs(failures);
				}

			}
		}

		if (pkg.ownerBundle) {
			const unseen = active.seenOwnerCommands.takeUnseen(pkg.ownerBundle.commands);
				noteDeliveredCommandRefs(unseen);
			if (unseen.length > 0) {
				pi_backgroundInputPending();
				const selectedBundle = ownerBundleSubset(pkg.ownerBundle, unseen);
				let attachmentLease: AttachmentDeliveryLease | undefined;
				try {
					// Hydrate the exact unseen subset atomically before deciding/performing
					// preemption. Overlapping retry windows cannot replay earlier commands.
					const hydration = await hydrateOwnerBundle(selectedBundle, active.bond.connectionId);
					const hydrated = hydration.bundle;
					attachmentLease = new AttachmentDeliveryLease(hydration.materialised);
					const mode = decideOwnerDelivery({
						idle: ctx.isIdle(),
						preemptEnabled: preemptOwnerCached && !pi_offerAlreadyAborted(hydrated.primaryCommand.id),
						hasOwnerCommand: true,
					});
					const formatted = formatInboundBundleMessage(hydrated);
					const contextByEnvelope = new Map(
						[...active.advisoryCarry, hydrated.advisoryContext].map((context) => [context.envelopeId, context]),
					);
					let localHistory = false;
					try { localHistory = Boolean(pkg.roomPage && pi_roomReaderAvailable() && active.roomSync && !active.roomSync.store.status().storageError); } catch { /* keep the supported delivery fallback */ }
					const contexts = localHistory ? [] : [...contextByEnvelope.values()];
					const queueItem = {
						hiddenContent: formatCanonicalDeliveryContext(hydrated, contexts),
						details: localHistory
							? { local_room: { session_id: active.bond.sessionId, attachment_id: active.bond.speechAttachmentId }, command_message_ids: hydrated.commands.map(c => c.id) }
							: { bundle: hydrated, contexts },
					};
					const primary = hydrated.primaryCommand;
					const requester = primary.requester.display_name ?? primary.requester.user_id;
					if (pump !== active || active.stop) throw new Error("Remote bond changed before owner delivery.");
					let sendMode: "now" | "steer" | "followUp";
					let deliveryNotice: string;
					if (mode === "preempt") {
						debug("preempt: aborting running turn for owner instruction");
						pi_abort();
						const settled = await waitUntil(() => ctx.isIdle(), {
							timeoutMs: 8_000,
							intervalMs: 50,
						});
						sendMode = sendModeAtSendTime(mode, ctx.isIdle(), settled);
						debug("preempt", { settled, immediate: sendMode === "now" });
						if (pump !== active || active.stop) throw new Error("Remote bond changed during owner preemption.");
						deliveryNotice = `DevSpec remote: interrupted — ${requester} first.`;
					} else {
						sendMode = sendModeAtSendTime(mode, ctx.isIdle());
						if (pump !== active || active.stop) throw new Error("Remote bond changed before owner send.");
						deliveryNotice = mode === "queue" || sendMode === "followUp"
							? `DevSpec remote: queued canonical command turn (${requester}).`
							: `DevSpec remote: delivered canonical command turn (${requester}).`;
					}
					// Each command's own delivery ref opens its request when the message
					// starts (item 7a4d04fd): a later command from someone else that joins
					// an open turn is that person's request, not the first sender's.
					pi_send(formatted, sendMode, hydrated.commandTurnId, primary.id, queueItem,
						hydrated.commands.map((command) => ({ provenanceRef: command.delivery.provenance_ref, messageId: command.id, fromOwner: command.authority.kind === "owner" })));
					attachmentLease.accept();
					active.attachmentRetryAttempts.delete(hydrated.commandTurnId);
					// Commit immediately after Pi accepts the sole queue item; later UI
					// bookkeeping cannot turn an accepted send into a replay.
					// Retain this turn's response styles for the per-LLM-call repair
					// (item 6a511dab); cleared when the turn closes via reportComplete.
					const deliveredStyles = hydrated.commands.flatMap((command) =>
						command.responseStyleNotes ? [{ id: command.id, responseStyleNotes: command.responseStyleNotes }] : []);
					if (deliveredStyles.length > 0) activeCommandStyles.set(hydrated.commandTurnId, deliveredStyles);
					active.seenOwnerCommands.commitBundle(unseen);
					pi_offerCanonicalReceived(unseen);
					notify(ctx, deliveryNotice);
					if (untitledAttached()) {
						setSessionPreview(previewFromText(primary.text));
						paintStatus(ctx);
						if (active.bond.sessionId) scheduleTitleRefresh(active.bond.sessionId);
					}
				} catch (err) {
					await attachmentLease?.cleanupIfPending();
					commandDeliveryFailed = true;
					active.seenOwnerCommands.releaseBundle(unseen);
					const failures = (active.attachmentRetryAttempts.get(selectedBundle.commandTurnId) ?? 0) + 1;
					active.attachmentRetryAttempts.set(selectedBundle.commandTurnId, failures);
					commandRetryDelayMs = nextDeliveryRetryDelayMs(failures);
					const reason = sanitizeAttachmentFailureReason(err, "delivery failed");
					notify(ctx, `DevSpec remote: failed to deliver canonical command turn: ${reason}. Retrying in ${Math.ceil(commandRetryDelayMs / 1_000)}s.`, "warning");
				}
			}
		}
		if (!commandDeliveryFailed && !commandOfferHoldsCursor) {
			if (pkg.cursorV2) active.cursor = pkg.cursorV2;
			if (pkg.ownerBundle) active.advisoryCarry = [];
		}
		active.roomSync?.schedule();
		const dispatches = (payload as { dispatches?: unknown[] } | null)?.dispatches ?? [];
		for (const dispatch of dispatches) enqueueDispatch(active, token, dispatch, ctx);
		if (pkg.dispatchCursor) active.dispatchCursor = pkg.dispatchCursor;
		// A command that could not be delivered retries on its own clock below; the
		// check-in that brought it succeeded.
		pollLapCompleted(active);
		if (commandRetryDelayMs > 0 && pump === active && !active.stop) {
			await new Promise((resolve) => setTimeout(resolve, commandRetryDelayMs));
			if (pump === active && !active.stop) signalWake(active);
		}
	}
}

interface BondOutcome {
	ok: boolean;
	error?: string;
	errorKind?: "auth" | "api";
	codename?: string;
	attached?: boolean;
	projectChoice?: ProjectChoiceRequired;
	/** DevSpec did not answer: trying again later can work (item dffdc30a). */
	unreachable?: boolean;
}

/**
 * The owner's Clear (item 6beb89c6): empty this agent's conversation with Pi's own
 * tree navigation, keeping the session and so the DevSpec connection. Pi will not
 * navigate mid-response, so this waits for the response in progress to end, as a
 * /tree typed now would have to.
 */
async function clearForOwner(ctx: ExtensionContext): Promise<void> {
	const command = extensionCommandContext();
	const navigateTree = command?.navigateTree;
	if (!command || !navigateTree) throw new Error("this Pi cannot clear its conversation from here");
	if (!ctx.isIdle()) await command.waitForIdle?.();
	await clearConversation({
		branch: () => ctx.sessionManager.getBranch(),
		navigateTree: (targetId) => navigateTree.call(command, targetId, { summarize: false }),
		getEditorText: () => ctx.ui.getEditorText(),
		setEditorText: (text) => ctx.ui.setEditorText(text),
	});
}

/**
 * Register/revive the bond and start the pump. Shared by /devspec.remote and
 * the auto-bond on session_start. Never throws. `reach.reachLimitMs` bounds the
 * whole attempt's wait on DevSpec, from here (item dffdc30a).
 */
async function bondNow(ctx: ExtensionContext, sessionArg?: string, project?: ProjectCandidate, reach?: ReachOptions): Promise<BondOutcome> {
	const deadline = reach?.reachLimitMs === undefined ? undefined : Date.now() + reach.reachLimitMs;
	const reachBy = deadline === undefined ? {} : { deadline };
	const resolved = await resolveToken();
	if (!resolved) return { ok: false, error: "Not connected to DevSpec — /devspec.login first.", errorKind: "auth" };

	// Bond key = this pi conversation's id (never cwd/shell). The server
	// revives the same (owner, local_id) bond within its 24h window.
	const localId = ctx.sessionManager.getSessionId();
	let regText: string;
	let d: Record<string, unknown>;
	let connectionCapability: string;
	try {
		const regRaw = await callDevspec(resolved.token, "register_connection", {
			local_id: localId,
			agent_name: AGENT_NAME,
			machine_hostname: hostname(),
			cwd: ctx.cwd,
			connection_capability_version: 1,
			project_selection_version: 1,
			...(project ? { project_id: project.id } : {}),
		}, { cwd: ctx.cwd, lane: "pump", ...reachBy });
		const reg = unwrapMcpResult(regRaw);
		if (reg.isError) return { ok: false, error: `register failed: ${reg.text}`, errorKind: "api" };
		regText = reg.text;
		d = (reg.details ?? {}) as Record<string, unknown>;
		const negotiatedCapability = connectionCapabilityFromResult(regRaw);
		if (!negotiatedCapability) throw new Error("register_connection did not return negotiated connection capability v1 metadata");
		connectionCapability = negotiatedCapability;
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : String(err), errorKind: "api",
			...(isRecoverableTransportError(err) ? { unreachable: true } : {}),
			...(err instanceof DevspecToolError && err.projectChoice ? { projectChoice: err.projectChoice } : {}) };
	}
	const connectionId = (d.connection_id ?? d.connectionId) as string | undefined;
	if (!connectionId) return { ok: false, error: `register returned no connection id: ${regText.slice(0, 200)}`, errorKind: "api" };

	if (ctx.sessionManager.getSessionId() !== localId) return { ok: false, error: "The local conversation changed during connection. Retry in the current conversation.", errorKind: "api" };
	const choice = projectFromRegistration(d, await resolveEndpoint(), project ?? getProjectChoice()?.project);
	if (!choice || (project && choice.project.id !== project.id)) return { ok: false, error: "DevSpec did not confirm the selected project. No local connection was adopted.", errorKind: "api" };
	pi_persistProjectChoice(ctx, choice);
	// GitHub identity link at connect (ADR §14, c45f75d4): DevSpec offers the
	// link; the person opens it, so it is shown to them, not to the model.
	const githubLink = githubIdentityNotice(d.github_identity);
	if (githubLink) notify(ctx, githubLink, "info");

	let bond: BondState = {
		connectionId,
		projectId: typeof d.project_id === "string" ? d.project_id : undefined,
		projectName: choice.project.name !== choice.project.id ? choice.project.name : undefined,
		repositoryContext: repositoryContextMessage(d.repository_context, choice.project.id, choice.project.name),
		connectionCapability,
		codename: typeof d.codename === "string" ? d.codename : undefined,
		sessionId: (d.session_id as string | undefined) ?? undefined,
		attachedAt: typeof d.attached_at === "string" ? d.attached_at : undefined,
		speechAttachmentId: typeof d.speech_attachment_id === "string" ? d.speech_attachment_id : undefined,
		instructions: {
			owner_custom_instructions: d.owner_custom_instructions as string | undefined,
			owner_agent_rules: d.owner_agent_rules as string | undefined,
			project_custom_instructions: d.project_custom_instructions as string | undefined,
			project_agent_rules: d.project_agent_rules as string | undefined,
		},
	};

	let attached = false;
	if (sessionArg) {
		try {
			const attRaw = await callDevspec(resolved.token, "attach_connection", {
				connection_id: connectionId,
				session_id: sessionArg,
			}, { cwd: ctx.cwd, lane: "pump", ...reachBy });
			const att = unwrapMcpResult(attRaw);
			if (att.isError) {
				notify(ctx, `DevSpec remote: bonded but attach failed: ${att.text}`, "warning");
			} else {
				const ad = (att.details ?? {}) as Record<string, unknown>;
				bond = applyConnectionContext(bond, ad);
				bond.sessionId = (ad.session_id as string | undefined) ?? bond.sessionId;
				bond.attachedAt = typeof ad.attached_at === "string" ? ad.attached_at : undefined;
				bond.speechAttachmentId = typeof ad.speech_attachment_id === "string" ? ad.speech_attachment_id : undefined;
				attached = true;
			}
		} catch (err) {
			notify(ctx, `DevSpec remote: bonded but attach failed: ${err instanceof Error ? err.message : err}`, "warning");
		}
	}

	// Another connect in this conversation (a person's /devspec.project or
	// /devspec.remote, or a background retry) finished while this one waited on
	// DevSpec: it already runs the pump, so never start a second one.
	if (pump) return { ok: true, codename: pump.bond.codename, attached: Boolean(pump.bond.sessionId) };
	setBond(bond);
	const generation = nextPumpGeneration++;
	const connectionIdentity: RemoteConnectionIdentity = {
		connection_id: connectionId,
		agent_name: AGENT_NAME,
		codename: bond.codename ?? null,
		label: bond.codename ? `${AGENT_NAME} · ${bond.codename}` : AGENT_NAME,
	};
	const systemNoticeKey = bindSystemNoticeState({
		piSessionId: localId,
		connectionId,
		pumpGeneration: generation,
	});
	pump = {
		generation,
		bond,
		connectionIdentity,
		systemNoticeKey,
		busy: false,
		workSubject: null,
		workSubjectNeedsClear: false,
		stop: false,
		errors: 0,
		pollFailures: 0,
		synced: false,
		seenOwnerCommands: new SeenOwnerCommands(),
		advisoryCarry: [],
		pushAttempts: 0,
		pushGenerationFence: new PushChannelGenerationFence(),
		runtimeOccupancy: new RuntimeOccupancyFence(),
		idleBoundaryWake: new BusyWakeLatch(),
		localSessionId: localId,
		pendingInteractionStarts: new Map(),
		pendingInteractionReleases: new Map(),
		controlResults: ControlResultOutbox.reconstruct(ctx.sessionManager.getBranch()),
		queuedClears: new Set(),
		wakeGate: new WakeGenerationGate(),
		automationQueue: new DeliveryQueue(),
		betweenStep: new BetweenStepLedger(),
		automationRetryAttempts: new Map(),
		automationRetryTimers: new Map(),
		attachmentRetryAttempts: new Map(),
		awarenessKey: localId,
		activePlanTail: "",
		pendingActivePlanTail: "",
		sessionPollsTail: "",
		pendingSessionPollsTail: "",
		stillToDiscussTail: "",
		pendingStillToDiscussTail: "",
		projectIncidentsTail: "",
		pendingProjectIncidentsTail: "",
	};
	pi_syncBackgroundScope();
	pi_setPlanToolActive(Boolean(bond.sessionId));
	pi_setQuestionToolActive(Boolean(bond.sessionId && bond.connectionCapability));
	pi_setPollToolActive(Boolean(bond.sessionId && bond.connectionCapability));
	preemptOwnerCached = (await loadSettings()).preemptOwner;
	setRemoteStatus(ctx);
	// Initial runtime identity must be visible before this agent has completed a
	// turn. The first long-poll below carries this report with its heartbeat.
	latestAgentStats = runtimeAgentStats(ctx);
	// Revive/register can already be attached. Refresh title/owner display
	// identity; canonical ingress remains the only model-context source.
	if (bond.sessionId) void enrichBondWithSession(bond.sessionId);
	if (pump) resumePersistedInteractionEvents(pump, ctx);
	void pumpLoop(ctx);
	return { ok: true, codename: bond.codename, attached };
}

// Late-bound so the loop can reference the ExtensionAPI closure.
let pi_appendControlResult: (entry: ControlResultEntry) => void = () => { throw new Error("CONTROL journal unavailable"); };
let pi_systemNoticeSend: (message: string, details: { notices: unknown[]; roomAttached: boolean }) => void = () => {};
let pi_steerBetweenSteps: (message: string, details: BetweenStepDetails) => void = () => { throw new Error("Pi steering unavailable"); };
/** Shows the notice reply tool only while a person's turn holds notices steered into it. */
let pi_setNoticeReplyToolActive: (enabled: boolean) => void = () => {};
let pi_appendInteractionEntry: (
	state: "observed" | "applied" | "acknowledged",
	details: InteractionEventApplicationDetails,
) => void = () => {};
let pi_sendInteractionContinuation: (
	active: PumpState,
	message: string,
	details: InteractionEventApplicationDetails,
	run: ExactInteractionRun,
) => void = () => {};
let pi_send: (
	message: string,
	mode?: "now" | "steer" | "followUp",
	commandTurnId?: string,
	commandMessageId?: string,
	canonicalQueueItem?: CanonicalQueueItem,
	requests?: readonly CommandRequestRef[],
) => void = () => {};
let pi_persistProjectChoice: (ctx: ExtensionContext, choice: ProjectChoice) => void = () => {};
let pi_abort: () => void = () => {};
let pi_compact: () => void = () => {};
let pi_reload: () => Promise<void> = async () => {};
let pi_setThinking: (level: string) => string = () => { throw new Error("setThinkingLevel is not available"); };
let pi_setModel: (modelId: string) => Promise<boolean> = async () => false;
let pi_setPlanToolActive: (enabled: boolean) => void = () => {};
let pi_roomReaderAvailable: () => boolean = () => false;
let pi_appendRoomScope: (scope: RoomStoreScope | null, nativeSessionId?: string) => void = () => {};
let pi_setQuestionToolActive: (enabled: boolean) => void = () => {};
let pi_setPollToolActive: (enabled: boolean) => void = () => {};
let pi_syncBackgroundScope: () => void = () => {};
let pi_refreshBackgroundWork: () => Promise<void> = async () => {};
let pi_backgroundInputPending: () => void = () => {};
let pi_receiveCommandOffer: (payload: unknown, active: PumpState, ctx: ExtensionContext, commands: readonly OwnerCommand[]) => Promise<void> = async () => {};
let pi_commandHandoffReady: (active: PumpState, ctx: ExtensionContext) => Record<string, unknown> | null = () => null;
let pi_offerAlreadyAborted: (sourceId: string) => boolean = () => false;
let pi_offerCanonicalReceived: (commands: readonly OwnerCommand[]) => void = () => {};
let pi_takePreparedOfferAttachments: (commands: readonly OwnerCommand[]) => Promise<{ sourceId: string; materialised: MaterialisedAttachment[]; budgetUsed: number } | null> = async () => null;

/**
 * Refresh display identity only. Conversational/model context is accepted
 * exclusively from negotiated canonical ingress; transcript reads never
 * become command-turn context or trigger model recovery.
 */
async function enrichBondWithSession(sessionId: string): Promise<void> {
	const resolved = await resolveToken();
	if (!resolved) return;
	try {
		const raw = await callDevspec(resolved.token, "get_session_transcript", { session_id: sessionId }, { lane: "pump" });
		const unwrapped = unwrapMcpResult(raw);
		if (unwrapped.isError) {
			debug("session enrich fetch failed", { resultChars: unwrapped.text.length });
			return;
		}
		const shaped = shapeTranscript(sessionId, unwrapped.details);
		const active = pump;
		// The attachment may have moved on (or detached) while the fetch flew.
		if (!active?.bond || active.bond.sessionId !== sessionId) return;
		const next: BondState = {
			...active.bond,
				sessionTitle: isRealSessionTitle(shaped.title)
				? shaped.title
				: isRealSessionTitle(active.bond.sessionTitle)
					? active.bond.sessionTitle
					: undefined,
		};
		active.bond = next;
		setBond(next);
		if (!isRealSessionTitle(next.sessionTitle)) {
			const preview = firstTextPreview((unwrapped.details as { messages?: unknown } | null)?.messages);
			if (preview) setSessionPreview(preview);
		}
		setRemoteStatus(lastCtx);
		debug("session enriched", { titlePresent: Boolean(shaped.title), tail: 0, agenda: 0, attachContext: false });
	} catch (err) {
		debug("session enrich error", { errorPresent: Boolean(err) });
	}
}

export default function (pi: ExtensionAPI) {
	rememberExtensionRunner();
	const projectSelection = installProjectSelection(pi, {
		attempt: bondNow,
		stop: async ctx => { if (pump) await stopPump(ctx, "local_stop"); },
	});
	pi_persistProjectChoice = projectSelection.persist;
	// After start-up gave up on DevSpec, keep trying in the background until this
	// conversation connects (item dffdc30a). Attempts are bounded like start-up's
	// and never open a chooser nobody asked for; only connecting, or a refusal
	// that waiting cannot fix, is said out loud.
	let backgroundConnectCtx: ExtensionContext | null = null;
	const backgroundConnect = new BackgroundConnect({
		intervalMs: reachTiming().intervalMs,
		attempt: async () => {
			const ctx = backgroundConnectCtx;
			if (!ctx || pump) return "done";
			if (!await resolveToken()) return "done";
			const startedAt = Date.now();
			const outcome = await projectSelection.connect(ctx, undefined, undefined, { reachLimitMs: reachTiming().limitMs, pickProject: false });
			debug("background connect", { connected: outcome.ok, unreachable: Boolean(outcome.unreachable), busy: Boolean(outcome.busy), ms: Date.now() - startedAt });
			if (outcome.ok) {
				lastCtx = ctx;
				notifyAutoBonded(ctx, outcome.codename);
				pi.events.emit(DEVSPEC_REACHABLE_EVENT, {});
				return "done";
			}
			if (outcome.unreachable || outcome.busy) return "retry";
			if (outcome.projectChoice) {
				notify(ctx, "DevSpec can be reached again. Run /devspec.remote to choose this conversation's project and connect.", "info");
				return "done";
			}
			notifyAutoBondFailed(ctx, outcome);
			return "done";
		},
	});
	const subagentFleet = new SubagentFleetClient(pi.events);
	let observationScope: BackgroundWorkScope | null = null;
	let restoringBackground = false;
	let foregroundEpoch = 0;
	let parkedBackground: { active: PumpState; scope: string; epoch: number; settled: TurnState; ready: Promise<void> } | null = null;
	let completingBackground = false;
	let settledInteractionForOffer: { run: ExactInteractionRun; epoch: number; scope: string } | null = null;
	const observedIds = new Set<string>();
	const journalStates = new Map<string, string>();
	const launchScopes = new Map<string, string>();
	/** What each tool call's turn served when it started, and its args (item 7a4d04fd). */
	const launchRequests = new Map<string, { snapshot: LaunchSnapshot | null; args: unknown }>();
	/**
	 * Record what a tool call started against what its turn served when it
	 * LAUNCHED (item 7a4d04fd): a background task, an async subagent run, a
	 * directed question. Every launch is recorded — for a request, for nobody's,
	 * or as not known — so its wake is never mistaken for one nothing here
	 * started; journaled, so a /reload keeps it. A kill or a cancelled question
	 * ends the work without a wake, so it stops holding its requests open.
	 */
	const recordLaunchedWork = (toolName: string, launch: { snapshot: LaunchSnapshot | null; args: unknown } | undefined, result: unknown, isError: boolean): void => {
		const chain = requestChain();
		if (!chain) return;
		try {
			if (launch?.snapshot) {
				const task = backgroundLaunch(toolName, result, isError);
				if (task) chain.recordLaunch(taskKey(task.id), launch.snapshot, { notifies: task.notifies });
				const run = subagentLaunch(toolName, result, isError);
				if (run) chain.recordLaunch(subagentKey(run.id), launch.snapshot, { aliases: run.aliases });
				const questionId = askedQuestionId(toolName, launch.args, result, isError);
				if (questionId) chain.recordLaunch(questionKey(questionId), launch.snapshot);
			}
			if (toolName === "bg_kill") for (const id of terminalBackgroundTaskIds(toolName, result, isError)) chain.endLaunch(taskKey(id));
			const cancelled = cancelledQuestionId(toolName, launch?.args, isError);
			if (cancelled) chain.endLaunch(questionKey(cancelled));
		} catch { debug("request launch record failed", { errorPresent: true }); }
	};
	/**
	 * Restored launches against what the host still runs (item 7a4d04fd): a
	 * background task the provider (or the journal) reports finished — or, after
	 * a fresh refresh, one the provider does not list at all — or async subagents
	 * when none is running, will not wake this instance, so they stop holding
	 * their requests open. Anything the host cannot tell about waits.
	 */
	const reconcileRestored = (chain: RequestChain, refreshed: boolean, fleetActive: number | null): void => {
		if (activeRequestChain() !== chain || !chain.restoredKeys().length) return;
		const observation = backgroundObserver.snapshot();
		const listedAfterRefresh = refreshed && observation.scope !== null;
		const states = new Map(observation.tasks.map((task) => [task.id, task.state]));
		const active = pump;
		const finished = active && lastCtx?.sessionManager.getSessionId() === active.localSessionId
			? journaledFinishedTasks(lastCtx.sessionManager.getBranch(), active.localSessionId, active.bond.connectionId)
			: new Set<string>();
		const ended = chain.reconcileRestored((key) => {
			if (key.startsWith("task:")) {
				const id = key.slice("task:".length);
				const state = states.get(id);
				if (state === "running") return true;
				if (state === "completed" || state === "failed" || state === "killed" || finished.has(id)) return false;
				if (state === undefined && listedAfterRefresh) return false;
				return undefined;
			}
			if (key.startsWith("subagent:")) return refreshed && fleetActive === 0 ? false : undefined;
			return undefined;
		});
		if (ended > 0) debug("request launches ended after restore", { ended });
	};
	pi_reconcileRestoredLaunches = (chain) => {
		void (async () => {
			try {
				reconcileRestored(chain, false, null);
				if (!chain.restoredKeys().length) return;
				await pi_refreshBackgroundWork();
				const fleet = chain.restoredKeys().some((key) => key.startsWith("subagent:")) ? await subagentFleet.refreshFresh() : null;
				reconcileRestored(chain, true, fleet ? fleet.totalActive : null);
			} catch { debug("request launches restore failed", { errorPresent: true }); }
		})();
	};
	const currentBackgroundScope = (): BackgroundWorkScope | null => {
		const active = pump;
		if (!active || active.stop || lastCtx?.sessionManager.getSessionId() !== active.localSessionId) return null;
		const { connectionId, sessionId, speechAttachmentId } = active.bond;
		const base = { nativeSessionId: active.localSessionId, connectionId };
		if (!sessionId) return { ...base, sessionId: null, attachmentId: speechAttachmentId ?? null };
		return speechAttachmentId ? { ...base, sessionId, attachmentId: speechAttachmentId } : null;
	};
	type PendingOffer = { offer: CommandOffer; scope: CommandOfferScope; run: ExactInteractionRun; epoch: number;
		materialised: MaterialisedAttachment[]; budgetUsed: number; preparing: Promise<void>; ready: Record<string, unknown> | null };
	let pendingOffer: PendingOffer | null = null;
	let offerCleanup: Promise<void> = Promise.resolve();
	let offerWarningShown = false;
	const offerBudget = new CommandPreemptionBudget();
	const clearOffer = (): Promise<void> => {
		const previous = pendingOffer; pendingOffer = null;
		if (previous) offerCleanup = offerCleanup.then(async () => {
			await previous.preparing.catch(() => {});
			await cleanupMaterialisedAttachments(previous.materialised);
		});
		return offerCleanup;
	};
	const offerCurrent = (state: PendingOffer) => pendingOffer === state && pump === state.run.active && !state.run.active.stop &&
		state.run.application === "applied" && interactionAuthorityCurrent(state.run.authority) &&
		JSON.stringify(currentBackgroundScope()) === JSON.stringify(state.scope);
	const foregroundIdleForOffer = (active: PumpState, ctx: ExtensionContext) => ctx.isIdle() && !active.runtimeOccupancy.isBusy();
	pi_offerAlreadyAborted = source => offerBudget.has(source);
	pi_offerCanonicalReceived = commands => {
		const scope = currentBackgroundScope();
		if (!hasRoomAttachment(scope)) return;
		try { for (const command of commands) offerBudget.received(command.id, scope, (type, data) => pi.appendEntry(type, data)); }
		catch { debug("command offer preparation failed", { errorPresent: true }); } // never replay an accepted send for a journal failure
	};
	pi_commandHandoffReady = (active, ctx) => {
		const state = pendingOffer;
		return state && state.run.active === active && offerCurrent(state) && state.epoch === foregroundEpoch &&
			foregroundIdleForOffer(active, ctx) && !ctx.hasPendingMessages() ? state.ready : null;
	};
	pi_takePreparedOfferAttachments = async commands => {
		const state = pendingOffer;
		if (!state) return null;
		if (!offerCurrent(state)) { void clearOffer(); return null; }
		await state.preparing.catch(() => {});
		const command = commands.find(command => command.id === state.offer.source_message_id);
		if (!offerCurrent(state) || !command || JSON.stringify(command.attachments ?? []) !== JSON.stringify(state.offer.attachments)) {
			void clearOffer(); return null;
		}
		pendingOffer = null; // ownership passes to the ordinary canonical attachment lease
		return { sourceId: command.id, materialised: state.materialised, budgetUsed: state.budgetUsed };
	};
	pi_receiveCommandOffer = async (payload, active, ctx, commands) => {
		let ownedState: PendingOffer | null = null;
		try {
			const scope = currentBackgroundScope();
			if (!hasRoomAttachment(scope) || pump !== active || active.stop) return;
			const parsed = parseCommandOfferPoll(payload, scope);
			if (!parsed.supported) return;
			if (parsed.stale) { void clearOffer(); signalWake(active); }
			const offer = parsed.offer;
			if (!offer) {
				if (!commands.some(command => command.id === pendingOffer?.offer.source_message_id)) void clearOffer();
				return;
			}
			const currentRun = activeInteractionRun(active);
			const parkedRun = parkedBackground?.active === active ? parkedBackground.settled.interaction : undefined;
			const retainedRun = foregroundIdleForOffer(active, ctx) ? pendingOffer?.run : undefined;
			const settledRun = settledInteractionForOffer?.epoch === foregroundEpoch && settledInteractionForOffer.scope === backgroundScopeKey(scope)
				? settledInteractionForOffer.run : undefined;
			const run = [currentRun, parkedRun, retainedRun, settledRun].find(run => run?.identity.attemptId === offer.blocking_attempt_id && run.application === "applied");
			if (!run || !interactionAuthorityCurrent(run.authority) || (!foregroundIdleForOffer(active, ctx) && run !== currentRun)) return;
			if (!pendingOffer || JSON.stringify(pendingOffer.offer) !== JSON.stringify(offer) || !offerCurrent(pendingOffer)) {
				void clearOffer();
				const state: PendingOffer = { offer, scope, run, epoch: foregroundEpoch, materialised: [], budgetUsed: 0, preparing: Promise.resolve(), ready: null };
				pendingOffer = state;
				state.preparing = (async () => {
					if (offer.attachments.length === 0) return;
					const resolved = await resolveToken();
					if (!resolved || !offerCurrent(state)) throw new Error("Command attachment scope unavailable");
					const budget = createAttachmentHydrationBudget([offer.attachments]);
					const initialBudget = budget.remainingBytes;
					state.materialised = await materialiseAttachments(offer.attachments, { token: resolved.token, connectionId: scope.connectionId,
						dir: join(attachmentDirFor(scope.connectionId), "offers", randomUUID()),
						getResource: (token, args) => { if (!offerCurrent(state)) throw new StaleCommandHandoffError("Offer attachment changed"); return callDevspec(token, "get_resource", args, { lane: "pump" }); },
						fetchUrl: async (url, maxBytes) => {
							if (!offerCurrent(state)) throw new StaleCommandHandoffError("Offer attachment changed");
							const bytes = await defaultFetchUrl(url, maxBytes);
							if (!offerCurrent(state)) throw new StaleCommandHandoffError("Offer attachment changed");
							return bytes;
						},
					}, offer.source_message_id, budget);
					state.budgetUsed = initialBudget - budget.remainingBytes;
					requireMaterialisedAttachments(state.materialised, offer.attachments.length);
				})();
			}
			const state = pendingOffer;
			ownedState = state;
			state.epoch = foregroundEpoch; // a fresh server offer, not a late callback, permits this observation
			await state.preparing;
			if (!offerCurrent(state) || state.epoch !== foregroundEpoch) return;
			debug("command offer prepared", { foregroundIdle: foregroundIdleForOffer(active, ctx), pendingBg: pendingBackgroundTaskIds.size });
			let action = commandOfferAction({ current: true, exactInteractionApplied: run.application === "applied",
				foregroundIdle: foregroundIdleForOffer(active, ctx), hasPendingMessages: ctx.hasPendingMessages(),
				preemptEnabled: preemptOwnerCached, abortAlreadyRequested: offerBudget.has(offer.source_message_id) });
			if (action === "abort") {
				if (!offerBudget.request(offer.source_message_id, scope, (type, data) => pi.appendEntry(type, data))) return;
				debug("preempt: aborting exact question for validated command availability");
				pi_abort();
				const settled = await waitUntil(() => foregroundIdleForOffer(active, ctx), { timeoutMs: 8_000, intervalMs: 50 });
				debug("command offer preempt", { settled });
				if (!settled || !offerCurrent(state) || state.epoch !== foregroundEpoch) return;
				action = ctx.hasPendingMessages() ? "wait" : "ready";
			}
			if (action === "ready" && !state.ready) {
				// Reuse the existing durable-application ACK; never fabricate one in the handoff.
				if (!await acknowledgeInteractionApplication(run) || !offerCurrent(state) || state.epoch !== foregroundEpoch ||
					!foregroundIdleForOffer(active, ctx) || ctx.hasPendingMessages()) return;
				state.ready = { source_message_id: offer.source_message_id, attachment_id: scope.attachmentId, ...exactInteractionContinuationArgs(run.identity) };
				debug("command handoff ready", { pendingBg: pendingBackgroundTaskIds.size });
				signalWake(active);
			}
			offerWarningShown = false;
		} catch {
			if ((ownedState && pendingOffer !== ownedState) || pump !== active || active.stop) return;
			void clearOffer();
			debug("command offer preparation failed", { errorPresent: true });
			if (!offerWarningShown) notify(ctx, "DevSpec remote: couldn't prepare an incoming message; it remains queued.", "warning");
			offerWarningShown = true;
		}
	};
	const completeObservedIdle = async (): Promise<void> => {
		const candidate = parkedBackground;
		if (!candidate || completingBackground) return;
		const { settled, active } = candidate;
		// Local work must have started admission before execution, never at drain.
		if (!settled.interaction && (!settled.commandTurnId || !settled.commandMessageId) && !settled.localActivityReady && !settled.workSubjectPickupSent) return;
		const current = () => parkedBackground === candidate && pump === active && !active.stop &&
			foregroundEpoch === candidate.epoch && observationScope !== null &&
			backgroundScopeKey(observationScope) === candidate.scope && settled.canPost() &&
			pendingBackgroundTaskIds.size === 0 && turn === null && !active.runtimeOccupancy.isBusy() &&
			lastCtx?.isIdle() === true && !lastCtx.hasPendingMessages();
		if (!current()) return;
		completingBackground = true;
		try {
			await candidate.ready;
			if (!current()) return;
			const completed = await completeTurnActivity(settled, "turn_end", current);
			// If a non-command pickup (`workSubjectPickupSent`) or local activity admission
			// never returned a server `attempt_id`, there is no server attempt to close —
			// never send generic `report_complete`, and still clear local busy and wake
			// subject truthfully once all owned background work has finished (task 4284a43c).
			let noServerAttemptOpened = false;
			if (!completed && !settled.interaction && !settled.commandTurnId) {
				if (settled.workSubjectPickupSent) {
					const attemptId = settled.workSubjectAttemptId ?? (settled.workSubjectPickupReady ? await settled.workSubjectPickupReady : null);
					noServerAttemptOpened = !attemptId;
				} else if (settled.localActivityReady) {
					noServerAttemptOpened = !(await settled.localActivityReady);
				}
			}
			if ((completed || noServerAttemptOpened) && current()) {
				parkedBackground = null;
				parkedWorkSubject = null;
				active.busy = false;
				setPumpWorkSubject(active, null);
				void beatBusy(false);
				signalWake(active);
			}
		} catch { debug("background observation reconciliation failed", { errorPresent: true }); }
		finally { completingBackground = false; }
	};
	const applyBackgroundObservation = (observation: BackgroundObservation): void => {
		const scope = currentBackgroundScope();
		if (restoringBackground || !scope || observation.scope !== backgroundScopeKey(scope)) return;
		const prevPendingSize = pendingBackgroundTaskIds.size;
		let stateChanged = false;
		for (const id of observedIds) pendingBackgroundTaskIds.delete(id);
		observedIds.clear();
		for (const task of observation.tasks) {
			observedIds.add(task.id);
			if (task.state === "running" || task.state === "unknown") pendingBackgroundTaskIds.add(task.id);
			const stateKey = `${task.startTime}:${task.state}`;
			if (journalStates.get(task.id) === stateKey) continue;
			stateChanged = true;
			try {
				pi.appendEntry(BACKGROUND_WORK_ENTRY, backgroundWorkEntry(scope, task));
				journalStates.set(task.id, stateKey);
			} catch { debug("background observation persistence failed", { errorPresent: true }); }
		}
		if (stateChanged || pendingBackgroundTaskIds.size !== prevPendingSize) noteProgressEvent();
		debug("background observation", { pendingBg: pendingBackgroundTaskIds.size,
			unknown: observation.tasks.filter(task => task.state === "unknown").length });
		// Item 7a4d04fd: work the provider reports killed will not wake the agent;
		// a notice Pi appended while idle reached the conversation without an
		// event. Both stop holding their requests open. Restored launches are
		// checked against what is still running.
		const chain = activeRequestChain();
		if (chain) {
			for (const task of observation.tasks) if (task.state === "killed") chain.endLaunch(taskKey(task.id));
			reconcileRestored(chain, false, null);
			if (!runActive && observation.tasks.some((task) => task.state !== "running" && task.state !== "unknown")) {
				scanAppendedNotices(chain, lastCtx);
				// The provider's notice may follow its terminal event.
				const later = setTimeout(() => { if (!runActive) scanAppendedNotices(activeRequestChain(), lastCtx); }, 1_000);
				if (typeof later.unref === "function") later.unref();
			}
		}
		void completeObservedIdle();
	};
	const backgroundObserver = new BackgroundWorkObserver(pi.events, applyBackgroundObservation);
	let lastSubagentFleetSignature: string | null = null;
	const noteSubagentFleetProgress = (snapshot: SubagentFleetSnapshot): void => {
		// Exclude wall-clock durationMs/observedAt: an unchanged wedged subagent must NOT
		// artificially advance progress_marker and defeat the 24-hour staleness bound (6459a009).
		const sig = `${snapshot.totalActive}:${snapshot.omitted}:${snapshot.children.map((c) => `${c.key}:${c.status}:${c.agent}:${c.model ?? ""}`).join("|")}`;
		if (sig !== lastSubagentFleetSignature) {
			lastSubagentFleetSignature = snapshot.totalActive > 0 ? sig : null;
			if (snapshot.totalActive > 0) noteProgressEvent();
		}
	};
	pi_backgroundInputPending = () => { foregroundEpoch += 1; parkedBackground = null; settledInteractionForOffer = null; };
	pi_syncBackgroundScope = () => {
		const scope = currentBackgroundScope();
		const key = scope ? backgroundScopeKey(scope) : null;
		if ((observationScope ? backgroundScopeKey(observationScope) : null) === key) return;
		pi_backgroundInputPending();
		for (const id of observedIds) pendingBackgroundTaskIds.delete(id);
		observedIds.clear(); journalStates.clear(); launchScopes.clear();
		lastSubagentFleetSignature = null;
		observationScope = scope;
		void clearOffer();
		offerBudget.bind(hasRoomAttachment(scope) ? scope : null, lastCtx?.sessionManager.getBranch() ?? []);
		restoringBackground = true;
		try {
			backgroundObserver.bind(key);
			if (scope && key && lastCtx) {
				for (const task of restoreBackgroundWork(lastCtx.sessionManager.getBranch(), scope)) backgroundObserver.track(task, key);
			}
		} finally { restoringBackground = false; }
		applyBackgroundObservation(backgroundObserver.snapshot());
	};
	pi_refreshBackgroundWork = async () => {
		try {
			pi_syncBackgroundScope();
			await backgroundObserver.refresh();
			// Do NOT unconditionally call noteProgressEvent() on an unchanged "running"
			// background task: applyBackgroundObservation already bumps progress_marker
			// when task states or pending counts actually change, so a wedged process
			// cannot renew Working forever past the 24-hour last-resort bound (6459a009).
			await completeObservedIdle();
		} catch { debug("background observation reconciliation failed", { errorPresent: true }); }
	};
	const reconcileSubagentFleetOwnership = async (
		trackedTurn: TurnState,
		attempts = 2,
	): Promise<"active" | "idle" | "unknown" | "stale"> => {
		const expectedRevision = trackedTurn.revision;
		let snapshot: SubagentFleetSnapshot | null = null;
		for (let attempt = 0; attempt < attempts && !snapshot; attempt += 1) {
			snapshot = await subagentFleet.refreshFresh();
			if (turn !== trackedTurn || trackedTurn.revision !== expectedRevision) return "stale";
		}
		if (!snapshot) return "unknown";
		noteSubagentFleetProgress(snapshot);
		if (snapshot.totalActive > 0) {
			trackedTurn.tracker.noteBackgroundTask(SUBAGENT_FLEET_TASK_ID);
			return "active";
		}
		trackedTurn.tracker.resolveBackgroundTask(SUBAGENT_FLEET_TASK_ID);
		return "idle";
	};
	const refreshSubagentFleet = (toolCallId: string, trackedTurn: TurnState | null) => {
		if (!trackedTurn) return;
		void subagentFleet.refresh().then((snapshot) => {
			// A late optional-RPC reply must never mutate a later delivery segment.
			if (!snapshot || turn !== trackedTurn) return;
			noteSubagentFleetProgress(snapshot);
			trackedTurn.trail.applySubagentFleet(toolCallId, snapshot);
		});
	};
	pi_appendControlResult = entry => { pi.appendEntry(CONTROL_RESULT_ENTRY, entry); };
	pi_appendRequestLink = entry => { pi.appendEntry(REQUEST_LINK_ENTRY, entry); };
	pi_setServeToolActive = (enabled) => {
		const next = withServeRequestToolActive(pi.getActiveTools(), enabled);
		if (next.join("\0") !== pi.getActiveTools().join("\0")) pi.setActiveTools(next);
	};
	installServeToolSwitch(pi_setServeToolActive);
	pi_setNoticeReplyToolActive = (enabled) => {
		const next = withNoticeReplyToolActive(pi.getActiveTools(), enabled);
		if (next.join("\0") !== pi.getActiveTools().join("\0")) pi.setActiveTools(next);
	};
	installNoticeHandover(answerSteeredNotices);
	pi_appendInteractionEntry = (state, details) => {
		pi.appendEntry(INTERACTION_EVENT_JOURNAL_TYPE, interactionEventJournalEntry(state, details));
	};
	pi_sendInteractionContinuation = (active, message, details, run) => {
		// Exact server activity already exists. Only now may Pi persist/inject the
		// dedicated custom continuation; agent_start never performs authority lookup.
		if (startingInteractionRun && startingInteractionRun !== run) {
			throw new Error("An interaction continuation is already starting.");
		}
		startingInteractionRun = run;
		try {
			pi.sendMessage({
				customType: interactionEventCustomType(details.event),
				content: message,
				display: true,
				details,
			}, { triggerTurn: true });
		} catch (error) {
			startingInteractionRun = null;
			throw error;
		}
	};
	pi_systemNoticeSend = (message, details) => {
		// Called only after the pump proves idle; triggerTurn starts a fresh
		// harness-attributed run from this model-visible custom message.
		systemNoticeTurnPending = true;
		pendingSystemNoticeWorkSubject = workSubjectForNotices(details.notices);
		rememberNoticeActivities(details.notices);
		try {
			pi.sendMessage({
				customType: SYSTEM_NOTICE_CUSTOM_TYPE,
				content: message,
				display: true,
				details,
			}, { triggerTurn: true });
		} catch (error) {
			systemNoticeTurnPending = false;
			pendingSystemNoticeWorkSubject = null;
			throw error;
		}
	};
	pi_send = (message, mode = "now", commandTurnId, commandMessageId, canonicalQueueItem, requests) => {
		pi_backgroundInputPending();
		commandTurnBindings.remember(message, commandTurnId, commandMessageId, canonicalQueueItem, requests);
		try {
			// Exactly one Pi queue item. Delegated scope is already in its visible
			// canonical framing; idle turns additionally receive hidden typed data
			// when Pi emits before_agent_start.
			if (mode === "steer") pi.sendUserMessage(message, { deliverAs: "steer" });
			else if (mode === "followUp") pi.sendUserMessage(message, { deliverAs: "followUp" });
			else pi.sendUserMessage(message);
		} catch (error) {
			commandTurnBindings.forget(message, commandTurnId, commandMessageId);
			throw error;
		}
		// Being woken with a command is being TOLD about it, however it was queued
		// (now, steer or follow-up), so it never makes a notice fresh. It still
		// counts as unread for this agent until the reader hands it over (ce1ffca1).
		const told = deliveredCommandKeys(commandMessageId, canonicalQueueItem?.details);
		if (told.length) {
			try { pump?.roomSync?.store.markPresented(told); }
			catch { debug("room storage unavailable", { errorPresent: true }); }
		}
	};
	pi_abort = () => {
		if (lastCtx && !lastCtx.isIdle()) lastCtx.abort();
	};
	pi_steerBetweenSteps = (message, details) => {
		// Pi's steer (da5cfae5): while a run is active, a custom message sent with
		// deliverAs "steer" goes on the agent's steering queue, which Pi reads only
		// between steps, never inside one. A custom message is context, never a user
		// message, so it cannot start, rename or end the turn it lands in.
		pi.sendMessage({
			customType: BETWEEN_STEP_CUSTOM_TYPE,
			content: message,
			display: true,
			details,
		}, { deliverAs: "steer" });
	};
	pi_compact = () => {
		lastCtx?.compact?.({});
	};
	pi_reload = async () => {
		await reloadWithContext(extensionCommandContext() ?? (lastCtx as { reload?: () => Promise<void> } | null));
	};
	pi_setThinking = (level) => {
		if (typeof pi.setThinkingLevel !== "function") throw new Error("setThinkingLevel is not available");
		if (typeof pi.getThinkingLevel !== "function") throw new Error("getThinkingLevel is not available");
		pi.setThinkingLevel(level as ModelThinkingLevel);
		return pi.getThinkingLevel();
	};
	pi_setModel = async (modelId) => {
		const slash = modelId.indexOf("/");
		if (slash === -1) return false;
		const provider = modelId.slice(0, slash);
		const id = modelId.slice(slash + 1);
		const model = lastCtx?.modelRegistry?.find?.(provider, id);
		if (!model) return false;
		return Boolean(await pi.setModel?.(model));
	};
	pi_roomReaderAvailable = () => pi.getActiveTools().includes(ROOM_READ_TOOL);
	let lastRoomScope: string | undefined;
	pi_appendRoomScope = (scope, nativeSessionId = scope?.nativeSessionId) => {
		if (!nativeSessionId) return;
		observeRoomAccess(nativeSessionId, scope);
		if (lastCtx?.sessionManager.getSessionId() !== nativeSessionId) return;
		const serialized = JSON.stringify([nativeSessionId, scope]);
		if (serialized === lastRoomScope) return;
		try { pi.appendEntry(ROOM_SCOPE_ENTRY, { version: 1, scope }); lastRoomScope = serialized; }
		catch { debug("room storage unavailable", { errorPresent: true }); }
	};
	pi_setPlanToolActive = (enabled) => {
		const next = withPlanToolActive(pi.getActiveTools(), enabled);
		if (next.join("\0") !== pi.getActiveTools().join("\0")) pi.setActiveTools(next);
	};
	pi_setQuestionToolActive = (enabled) => {
		const next = withDirectedQuestionToolActive(pi.getActiveTools(), enabled);
		if (next.join("\0") !== pi.getActiveTools().join("\0")) pi.setActiveTools(next);
	};
	pi_setPollToolActive = (enabled) => {
		const next = withPollToolActive(pi.getActiveTools(), enabled);
		if (next.join("\0") !== pi.getActiveTools().join("\0")) pi.setActiveTools(next);
	};

	// Where each input came from (item 7a4d04fd). Only interactive/RPC input, or
	// the extension's own send on the owner's behalf (/devspec.work), is typed;
	// the user message that carries it later is admitted as the owner's request.
	pi.on("input", (event) => {
		typedInputLedger().noteInput(event);
		return undefined;
	});

	pi.on("model_select", (_event, ctx) => {
		scheduleRuntimeStamp(ctx);
	});
	pi.on("thinking_level_select", (_event, ctx) => {
		scheduleRuntimeStamp(ctx);
	});

	pi.on("agent_start", async (_event, ctx) => {
		noteProgressEvent();
		lastCtx = ctx;
		runActive = true;
		pi_backgroundInputPending();
		pi_syncBackgroundScope();
		const active = pump;
		const newInteractionRun = startingInteractionRun;
		const continuedInteractionRun = turn?.interaction ?? (active ? activeInteractionRun(active) : undefined);
		const requestedKind = newInteractionRun ? "interaction" : systemNoticeTurnPending ? "system_notice" : "owner";
		const occupancy = active?.runtimeOccupancy.begin(requestedKind) ?? null;
		// The occupancy, not the one-shot pending flag, owns run classification
		// across Pi retry/compaction agent_start events.
		const completionNeutral = occupancy?.kind === "system_notice";
		const activityPolicy = remoteRunActivityPolicy(completionNeutral);
		const interactionRun = newInteractionRun ?? (occupancy?.kind === "interaction" ? continuedInteractionRun : undefined);
		const noticeWorkSubject = completionNeutral
			? (pendingSystemNoticeWorkSubject ?? (isNonCommandWorkSubject(turn?.workSubject) ? turn.workSubject : null) ?? (isNonCommandWorkSubject(active?.workSubject) ? active.workSubject : null))
			: null;
		const queuedSubject = !completionNeutral && !newInteractionRun ? nextRunWorkSubject : null;
		nextRunWorkSubject = null;
		systemNoticeRunActive = completionNeutral;

		if (newInteractionRun) {
			startingInteractionRun = null;
			if (!active || newInteractionRun.active !== active || newInteractionRun.application === "released" ||
				!interactionAuthorityCurrent(newInteractionRun.authority)) {
				active?.runtimeOccupancy.finish(occupancy);
				debug("interaction authority revoked before agent start");
				ctx.abort();
				await releaseInteractionBeforePersistence(newInteractionRun, "interaction_authority_changed_before_agent_start");
				return;
			}
			active.busy = true;
		} else if (occupancy?.kind === "interaction" && (!active || !continuedInteractionRun ||
			!interactionAuthorityCurrent(continuedInteractionRun.authority))) {
			// A retry start after detach/replacement cannot fall through to generic
			// owner activity under the new attachment.
			debug("interaction authority revoked before agent start");
			ctx.abort();
			if (active) revokeInteractionForAttachmentChange(active, ctx);
			return;
		} else if (active && activityPolicy.reportPresence) {
			active.busy = true;
			if (noticeWorkSubject) setPumpWorkSubject(active, noticeWorkSubject);
			else if (queuedSubject) setPumpWorkSubject(active, queuedSubject);
			void beatBusy(true);
		}

		// The run begins — the delivery unit. Turn state is born here (or on
		// the first attached turn_start after a mid-run attach), never per round.
		ensureTurn();
		if (turn && completionNeutral) {
			turn.completionNeutral = true;
			if (noticeWorkSubject) turn.workSubject = noticeWorkSubject;
		}
		if (turn && newInteractionRun) {
			turn.interaction = newInteractionRun;
			turn.commandTurnId = undefined;
			turn.commandMessageId = undefined;
			turn.lastInteractionKeepaliveAt = Date.now();
		}
		if (turn) {
			turn.occupancy = occupancy ?? undefined;
			turn.revision = nextTurnRevision++;
			turn.receiptBatch.reset(turn.revision);
			if (completionNeutral && noticeWorkSubject) startWorkSubjectPickup(turn, noticeWorkSubject);
		}
	});
	pi.on("agent_settled", async (_event, ctx) => {
		noteProgressEvent();
		lastCtx = ctx;
		nextRunWorkSubject = null;
		// After Pi's own retries: a run whose last model call was refused for usage
		// stands refused, and the idle heartbeat below already says so (04a1fe8f).
		usageRefusal.settleRun();
		// The run is over before anything here awaits (item 7a4d04fd): input it
		// never consumed never became a message, and its segment stops running —
		// a request with nothing pending closes now.
		typedInputLedger().expire();
		const settledChain = requestChain();
		settledChain?.endTurn();
		// Notices Pi appended or flushed during the run without a message event.
		scanAppendedNotices(settledChain, ctx);
		segmentInputKind = undefined;
		leafWake = null;
		runActive = false;
		// A steer Pi never showed the agent (the run was stopped and Pi dropped its
		// queue) was never committed: it is still waiting and goes out below (da5cfae5).
		pump?.betweenStep.runEnded();
		pi_setServeToolActive(false);
		pi_setNoticeReplyToolActive(false);
		const activeAtSettle = pump;
		const occupancyAtSettle = activeAtSettle?.runtimeOccupancy.capture() ?? null;
		const turnAtSettle = turn;
		const revisionAtSettle = turnAtSettle?.revision;
		await pi_refreshBackgroundWork();
		await Promise.all([...pendingInteractionConfirmations].map((confirmation) =>
			attemptInteractionPersistenceConfirmation(confirmation, true)));
		// The parent model may be locally finished while async children still own
		// the user-visible job. Reconcile pi-subagents' documented current-session
		// fleet before deciding whether this attempt is terminal. The DTO
		// exposes only a bounded aggregate here—no child ids, prompts, or paths.
		const settlingTurn = turnAtSettle;
		if (settlingTurn && (settlingTurn.completionNeutral || (settlingTurn.tracker.userKind && settlingTurn.tracker.userKind !== "harness"))) {
			const reconciliation = await reconcileSubagentFleetOwnership(settlingTurn);
			// Pi may accept a newer command while an extension settle handler awaits.
			// The stale callback owns nothing in that newer segment.
			if (reconciliation === "stale") return;
		}
		// Awaited reconciliation/persistence may overlap a newer run. The older
		// callback must not clear its occupancy, busy state, turn, or exact attempt.
		if (turn !== settlingTurn || settlingTurn?.revision !== revisionAtSettle ||
			(activeAtSettle && !activeAtSettle.runtimeOccupancy.finish(occupancyAtSettle))) return;
		// Capture after fleet reconciliation and before settleTurn releases the
		// segment; terminal fallback must never complete a newer owner command.
		const interactionRun = settlingTurn?.interaction;
		retireInteractionForeground(interactionRun);
		const completionNeutral = occupancyAtSettle?.kind === "system_notice" || settlingTurn?.completionNeutral === true;
		const activityPolicy = remoteRunActivityPolicy(completionNeutral);
		// Settle telemetry FIRST so the idle/parked heartbeat and answer post carry
		// this turn's report, not the previous one's.
		const agentStats = settleTelemetry();
		// A settled parent model run can still own automatic background work
		// (including background commands or async subagents started during notice,
		// check-job, automation, terminal, or command turns — item 2145bd84).
		// Keep the pump authoritative Working signal and active workSubject alive
		// until the final owned continuation settles.
		const keepWorking = pendingBackgroundTaskIds.size > 0;
		if (keepWorking) {
			if (settlingTurn?.workSubjectPickupSent && isNonCommandWorkSubject(settlingTurn.workSubject)) {
				parkedWorkSubject = settlingTurn.workSubject;
				parkedWorkSubjectAttemptId = settlingTurn.workSubjectAttemptId;
				parkedWorkSubjectPickupReady = settlingTurn.workSubjectPickupReady;
				parkedWorkGeneration = settlingTurn.workGeneration;
			}
		} else {
			parkedWorkSubject = null;
			parkedWorkSubjectAttemptId = undefined;
			parkedWorkSubjectPickupReady = undefined;
			parkedWorkGeneration = undefined;
		}
		if (pump && activityPolicy.reportPresence) {
			pump.busy = keepWorking;
			if (!keepWorking) setPumpWorkSubject(pump, null);
			if (!interactionRun) void beatBusy(keepWorking, agentStats);
			const trueIdle = !keepWorking && !pump.runtimeOccupancy.isBusy() && ctx.isIdle();
			if (pump.idleBoundaryWake.consumeAtIdle(trueIdle)) signalWake(pump);
		} else if (pump) {
			const trueIdle = !pump.busy && !pump.runtimeOccupancy.isBusy() && ctx.isIdle();
			if (pump.idleBoundaryWake.consumeAtIdle(trueIdle)) signalWake(pump);
		}
		if (!completionNeutral && untitledAttached() && pump?.bond.sessionId) {
			scheduleTitleRefresh(pump.bond.sessionId);
		}
		settledInteractionForOffer = interactionRun && observationScope
			? { run: interactionRun, epoch: foregroundEpoch, scope: backgroundScopeKey(observationScope) } : null;
		const terminalPost = (async () => {
			const posted = await settleTurn(agentStats, true);
			// No complete_turn post landed (aborted/empty turn, notice/check-job
			// source-less attempt, or failed post) — close the exact activity honestly.
			// Outstanding owned background work is the one exception: the attempt stays
			// open so Working persists until the last completion wake settles.
			if (!posted && activityPolicy.reportCompletion && pendingBackgroundTaskIds.size === 0 && (settlingTurn?.canPost() ?? pump === activeAtSettle)) {
				// A run that died on a terminal provider error posts its reason
				// (item e99d158b); every other silent close is unchanged.
				if (settlingTurn?.terminalError && !completionNeutral && !segmentIsQuiet(settlingTurn)) {
					await reportTerminalError(settlingTurn, agentStats);
				} else {
					if (settlingTurn) await completeTurnActivity(settlingTurn, "turn_end");
				}
			}
			retireInteractionForeground(interactionRun);
			// After the command's own answer and completion, never before or instead.
			if (settlingTurn) await reportUnansweredSteeredNotices(settlingTurn, agentStats);
		})();
		trackTerminalPost(terminalPost);
		if (keepWorking && settlingTurn && activeAtSettle && observationScope) {
			parkedBackground = { active: activeAtSettle, settled: settlingTurn, epoch: foregroundEpoch,
				scope: backgroundScopeKey(observationScope), ready: terminalPost };
			void completeObservedIdle();
		}
		if (pendingOffer && pump && foregroundIdleForOffer(pump, ctx)) signalWake(pump);
		// Local telemetry above is safe; from here onward the notice run is over.
		// Busy notices may wake only after final settlement proves both Pi and pump
		// idle. The next custom run remains unbound from every owner generation.
		if (completionNeutral) {
			systemNoticeTurnPending = false;
			pendingSystemNoticeWorkSubject = null;
		}
		systemNoticeRunActive = false;
		if (pump && !pump.busy && ctx.isIdle()) {
			try { deliverQueuedSystemNotices(pump, ctx); } catch (error) {
				debug("system notice settle drain failed", { errorPresent: Boolean(error) });
			}
		}
		// What arrived after the run's last step, or was never shown, goes out now.
		// A notice run started above takes the check jobs at its first step boundary.
		if (pump) pumpWaitingCheckJobs(pump, ctx);
	});

	// ---- Turn lifecycle events (mechanical trail + final answer) ------------

	pi.on("context", async (event, ctx) => {
		lastCtx = ctx;
		ensureTurn();
		const t = turn;
		if (!t) return undefined;
		const prepared = Promise.all([prepareAssistantSpeech(t), prepareLocalActivity(t)]);
		if (t.tracker.shouldMirrorPrompt && t.tracker.userText && t.requestKind === "typed" && getBond()?.sessionId) {
			t.tracker.shouldMirrorPrompt = false;
			let mirrorStatus: "skipped" | "rejected" | "malformed" | undefined;
			let mirrorRefusal: PostSessionRefusal | undefined;
			const mirrorStored = await postToSession(t.tracker.userText, {
				turnKind: "local_prompt", localTurn: true, isCurrent: t.canPost,
				callerSurfacesRefusal: true,
				onReceipt: (s, r) => {
					if (s !== "stored" && s !== "idempotently_stored") mirrorStatus = s;
					if (r) mirrorRefusal = r;
				},
			});
			if (!mirrorStored && mirrorRefusal) {
				const notice = TrailDeliveryState.formatRefusal(mirrorRefusal, "local prompt", mirrorStatus ?? "refused");
				if (safeHasUI(lastCtx)) notify(lastCtx, notice, "warning");
				else console.error(notice);
			}
		}
		await prepared;
		// Keep the active command turn's response style in force at every LLM
		// call including the final answer (item 6a511dab, criterion 38280c99).
		// Repair-only: while the delivery context is present this is a no-op,
		// so long runs cost nothing until compaction actually drops it.
		const styledTurnId = t.commandTurnId;
		const styledCommands = styledTurnId ? activeCommandStyles.get(styledTurnId) : undefined;
		if (styledTurnId && styledCommands && senderStyleRepairNeeded(event.messages, true)) {
			debug("sender style repair", { commands: styledCommands.length });
			return {
				messages: [...event.messages, {
					role: "custom" as const,
					customType: REMOTE_INGRESS_CONTEXT_CUSTOM_TYPE,
					content: formatSenderStyleRepair(styledTurnId, styledCommands),
					display: false,
					timestamp: Date.now(),
				}],
			};
		}
		return undefined;
	});

	pi.on("turn_start", (_event, ctx) => {
		noteProgressEvent();
		lastCtx = ctx;
		// Per-LLM-round event — the state must SURVIVE it, never be recreated
		// (cc9e8c43). Lazily covers a mid-run attach too.
		ensureTurn();
		if (turn) turn.receiptBatch.reset(turn.revision);
	});

	// Pi's tool-result boundary: the mid-turn unread notice, which is also the
	// check before Pi's answer reaches the room (ce1ffca1). Speech posts each
	// assistant message as it finishes, so the notice must reach the model
	// BEFORE the request that may write the final message, not after it.
	// Counts only, and only when something arrived that no notice has told the
	// model about: nothing new adds nothing. Directed commands keep their own
	// interruption path; this never starts or extends a run. Only an attached
	// copy can change mid-run; an offline one was fully presented at the wake.
	//
	// The same boundary is where a check job or notice that arrived during the
	// step is steered in (da5cfae5): Pi reads its steering queue right after this
	// handler returns, so the agent is shown it before its next step. It is the
	// handler's last act, after every await, so nothing can slip in between.
	pi.on("turn_end", async (event, ctx) => {
		lastCtx = ctx;
		const active = pump;
		const boundary = active?.bond.sessionId && pi_roomReaderAvailable()
			? await roomUnreadBoundary(event, () => roomUnreadForContext(ctx, "fresh"))
			: undefined;
		if (boundary) noteInjectedContext("roomDigest", boundary.entries.reduce((n, e) => n + e.content.length, 0));
		if (active) steerWaitingBetweenSteps(active, event.outcome);
		return boundary;
	});

	// Leftover bg receipts arrive as custom_message (customType
	// background-task-notification) and may then replay the last typed prompt
	// as a user message. Stamp harness origin here so that replay cannot
	// remirror (item 56b9a3b4). Typed /commands never take this path.
	pi.on("before_agent_start", async (event, ctx) => {
		noteProgressEvent();
		const promptText = "prompt" in event && typeof event.prompt === "string" ? event.prompt : undefined;
		const peekedCommand = promptText ? commandTurnBindings.peek(promptText) : undefined;
		const canonicalQueueItem = peekedCommand?.canonicalQueueItem;
		if (promptText) {
			const peekedSubject = peekedCommand?.commandMessageId
				? workSubjectForCommand(peekedCommand.commandMessageId)
				: pendingWorkSubjects.peek(promptText) ?? null;
			if (peekedSubject) nextRunWorkSubject = peekedSubject;
		}
		const active = pump;
		// A queued owner turn may start after a newer projection arrived. Bind its
		// immutable canonical prefix to the latest validated tail exactly once.
		const planTail = activePlanTailForDelivery(
			Boolean(canonicalQueueItem),
			active?.activePlanTail ?? "",
			active?.pendingActivePlanTail ?? "",
		);
		if (active && planTail) {
			active.pendingActivePlanTail = "";
			if (planTail === ACTIVE_PLAN_CLEAR_TOMBSTONE) clearActivePlanAwareness(active.awarenessKey);
			else if (active.activePlanTail && planTail === active.activePlanTail) {
				markActivePlanAwareness(active.awarenessKey, planTail);
			}
		}
		const pollTail = activePlanTailForDelivery(
			Boolean(canonicalQueueItem),
			active?.sessionPollsTail ?? "",
			active?.pendingSessionPollsTail ?? "",
		);
		if (active && pollTail) active.pendingSessionPollsTail = "";
		const discussTail = activePlanTailForDelivery(
			Boolean(canonicalQueueItem),
			active?.stillToDiscussTail ?? "",
			active?.pendingStillToDiscussTail ?? "",
		);
		if (active && discussTail) active.pendingStillToDiscussTail = "";
		const incidentsTail = activePlanTailForDelivery(
			Boolean(canonicalQueueItem),
			active?.projectIncidentsTail ?? "",
			active?.pendingProjectIncidentsTail ?? "",
		);
		if (active && incidentsTail) active.pendingProjectIncidentsTail = "";
		let hiddenContent = appendActivePlanTail(
			appendActivePlanTail(
				appendActivePlanTail(
					appendActivePlanTail(canonicalQueueItem?.hiddenContent ?? "", planTail),
					pollTail,
				),
				discussTail,
			),
			incidentsTail,
		);
		if (pi_roomReaderAvailable() && (active?.bond.sessionId || canonicalQueueItem || roomScopeFromEntries(ctx.sessionManager.getBranch()))) {
			const expected = (canonicalQueueItem?.details as { local_room?: { session_id?: string; attachment_id?: string } } | undefined)?.local_room;
			const stillSameRoom = !expected || (expected.session_id === active?.bond.sessionId && expected.attachment_id === active?.bond.speechAttachmentId);
			let status: Record<string, unknown> = stillSameRoom ? await readRoomForContext(ctx, { view: "status" }) : { availability: "unavailable" };
			if (expected && (status.room_id !== expected.session_id || expected.attachment_id !== active?.bond.speechAttachmentId)) status = { availability: "unavailable", room_id: expected.session_id };
			// Every wake carries the unread counts beside the command. Showing them
			// records them as PRESENTED, never read: only read_room_context handing
			// messages over moves the read bookmark (ce1ffca1). A new attachment
			// starts with nothing read, so its first notice covers the whole room.
			if (status.coverage) {
				const unread = await roomUnreadForContext(ctx, "always");
				if (unread && unread.room_id === status.room_id) status.unread = unread.summary;
			}
			const awareness = compactRoomAwareness(status);
			hiddenContent = appendActivePlanTail(hiddenContent, awareness);
			noteInjectedContext("roomDigest", awareness.length);
		}
		const injected = hiddenContent ? {
			message: {
				customType: canonicalQueueItem ? REMOTE_INGRESS_CONTEXT_CUSTOM_TYPE : "devspec-active-session-plans",
				content: hiddenContent,
				display: false,
				...(canonicalQueueItem ? { details: canonicalQueueItem.details } : {}),
			},
		} : undefined;
		ensureTurn();
		const leaf = ctx.sessionManager.getLeafEntry();
		if (!leaf || leaf.type !== "custom_message") return injected;
		const customType = leaf.customType;
		const content = typeof leaf.content === "string"
			? leaf.content
			: Array.isArray(leaf.content)
				? leaf.content
					.filter((b): b is { type: "text"; text: string } => b?.type === "text" && typeof b.text === "string")
					.map((b) => b.text)
					.join("\n")
				: "";
		if (!isHarnessOrigin(content, customType)) return injected;
		const details = (leaf as { details?: unknown }).details;
		// The notice reached the agent with this prompt (item 7a4d04fd): the
		// prompt's own message decides what the run was woken for and applies it.
		const keys = wakeKeysFor(content, customType ?? null, details, requestChain()?.knownKeys());
		leafWake = isWakeMessage(content, customType ?? null, keys) ? keys : null;
		if (!turn) return injected;
		// Notification consumption is communication, not task liveness. It can
		// prompt an in-process status refresh, never directly resolve ownership.
		if (backgroundTaskNotificationId(content, details)) void pi_refreshBackgroundWork();
		turn.tracker.userMessage(content, { customType });
		// A completion wake rides the parked command turn it continues — an
		// unbound wake post while a command turn is parked is fenced as
		// stale_generation server-side and drops silently (759f2818 live repro).
		adoptParkedCommandIdentity(turn, turn.tracker.userKind);
		return injected;
	});

	pi.on("message_start", async (event, ctx) => {
		noteProgressEvent();
		lastCtx = ctx;
		const msg = event.message as { role?: string; customType?: string; details?: unknown } | undefined;
		const customType = typeof msg?.customType === "string" ? msg.customType : null;
		if (customType === SYSTEM_NOTICE_CUSTOM_TYPE) {
			systemNoticeTurnPending = false;
			pendingSystemNoticeWorkSubject = null;
		}
		const text = extractText(event.message);
		// A between-step delivery is nobody's request (da5cfae5): it is counted as
		// delivered and nothing else happens. It binds no request, opens no segment
		// and leaves the running turn's kind, command identity, Working state and
		// replies exactly as they are, attached to a room or not. Only Pi's own custom
		// message is one: a person's message is never swallowed for how it opens.
		if (msg?.role !== "user" && isBetweenStepDelivery(text, customType)) {
			noteBetweenStepDelivered(msg?.details, ctx);
			return;
		}
		const harness = isHarnessOrigin(text, customType);
		const isInput = msg?.role === "user" || msg?.role === "custom" || harness;
		const isRealUserMessage = msg?.role === "user" && !harness;
		// A binding lives from remember() until this take (6f4136d8), attached or
		// not: the request chain needs the command even with no room.
		const incomingCommand = isRealUserMessage ? commandTurnBindings.take(text) : undefined;
		// Bind the segment to the request this input continues (item 7a4d04fd)
		// before anything room-scoped: writes are stamped from it everywhere.
		const segmentKind = isInput
			? bindSegmentForMessage({ text, customType, details: msg?.details, isRealUserMessage, incomingCommand })
			: null;
		if (!turn && isInput) ensureTurn();
		if (!turn) return;
		if (isInput) {
			const previousInteraction = isRealUserMessage ? turn.interaction : undefined;
			if (customType === SYSTEM_NOTICE_CUSTOM_TYPE) {
				turn.completionNeutral = true;
				captureNoticeReply(turn, msg?.details);
				const notices = (msg?.details as { notices?: unknown[] } | undefined)?.notices;
				const noticeSubject = Array.isArray(notices) ? workSubjectForNotices(notices) : null;
				rememberNoticeActivities(notices);
				if (noticeSubject) {
					const changed = !workSubjectEquals(pump?.workSubject, noticeSubject);
					turn.workSubject = noticeSubject;
					if (pump) {
						setPumpWorkSubject(pump, noticeSubject);
						if (!pump.busy || changed) {
							pump.busy = true;
							void beatBusy(true);
						}
					}
					startWorkSubjectPickup(turn, noticeSubject);
				}
			}
			const activityTransition = isRealUserMessage
				? transitionToRealUserActivity({
					systemNoticeRunActive,
					segmentCompletionNeutral: turn.completionNeutral,
				})
				: null;
			if (activityTransition?.previousCompletionNeutral) turn.completionNeutral = true;
			// A mid-run OWNER/LOCAL user message is a delivery boundary
			// (b1fb756a). Context/harness injections stay on this turn so
			// they cannot complete_turn a working sentence (item 60cf5f00).
			// Notice-to-user always gets a fresh segment even before assistant text:
			// local input must not be mistaken for a replay of the harness message.
			if (isRealUserMessage && (isDeliveryBoundary(turn.tracker) || activityTransition?.beginBusyPresence)) {
				splitTurnAtBoundary();
			} else if (isRealUserMessage && (turn.commandMessageId || isCommandTurnUnbound(turn))) {
				// A pure tool-call/no-text segment is not a display boundary, but its
				// activity identity still must terminate before the new user segment
				// replaces it (notably a preemption-timeout steer). The captured prior
				// policy prevents a neutral notice from completing an owner attempt.
				const previousTurn = turn;
				const previousPolicy = activityTransition?.previousPolicy ??
					remoteRunActivityPolicy(previousTurn.completionNeutral);
				// The segment object carries on for the new input, so the closing work
				// keeps a copy of itself, and its own steps: they go to its own work
				// before that closes, never to the next one's (item 249a7090).
				const closing: TurnState = { ...previousTurn };
				previousTurn.trail = new TrailBuilder();
				previousTurn.trailDelivery = new TrailDeliveryState();
				previousTurn.posts = 0;
				previousTurn.lastPostAt = 0;
				trackTerminalPost((async () => {
					if (previousPolicy.reportCompletion && closing.terminalError) {
						// A provider-killed segment keeps its reason even when the close
						// races the next user message (item e99d158b).
						await reportTerminalError(closing, null);
						return;
					}
					await flushTrailBeforeClose(closing);
					if (previousPolicy.reportCompletion) await completeTurnActivity(closing, "turn_end");
				})());
			}
			// Atomically leave notice neutrality before starting the real segment.
			// Bind immutable command identity (or clear it for local input), then
			// begin normal busy presence exactly once for this same-run transition.
			if (isRealUserMessage) {
				pi_backgroundInputPending();
				// A genuine user follow-up promotes the one run-level occupancy. Low-level
				// retry starts never do this merely because the pending flag was cleared.
				if (pump && (turn.occupancy?.kind === "system_notice" || turn.occupancy?.kind === "interaction")) {
					const promoted = pump.runtimeOccupancy.promote(turn.occupancy, "owner");
					if (promoted) {
						turn.occupancy = promoted;
						turn.revision = nextTurnRevision++;
					}
				}
				systemNoticeTurnPending = false;
				pendingSystemNoticeWorkSubject = null;
				systemNoticeRunActive = activityTransition?.nextSystemNoticeRunActive ?? false;
				turn.completionNeutral = activityTransition?.nextCompletionNeutral ?? false;
				turn.revision = nextTurnRevision++;
				turn.receiptBatch.reset(turn.revision);
				turn.commandTurnId = incomingCommand?.turnId;
				turn.commandMessageId = incomingCommand?.commandMessageId;
				// The newest bound command owns the open server turn; completion
				// wakes adopt this identity until a complete_turn closes it (759f2818).
				if (incomingCommand?.turnId && incomingCommand?.commandMessageId) {
					activeCommandTurnIdentity = { turnId: incomingCommand.turnId, commandMessageId: incomingCommand.commandMessageId };
				}
				retireInteractionForeground(previousInteraction);
				turn.interaction = undefined;
				turn.lastInteractionKeepaliveAt = undefined;
				turn.speechBinding = undefined;
				turn.speechScopeCaptured = false;
				turn.localActivityReady = undefined;
				turn.workSubject = undefined;
				turn.workSubjectPickupSent = false;
				turn.workSubjectPickupReady = undefined;
				turn.workSubjectAttemptId = undefined;
				turn.workGeneration = undefined;
				turn.tellPerson = undefined;
				turn.requestKind = segmentKind ?? "untyped";
				turn.tracker.userMessage(text, { customType });
				// Only a prompt the owner typed here is mirrored as a local prompt.
				if (turn.requestKind !== "typed") turn.tracker.shouldMirrorPrompt = false;
				let nextSubject: WorkSubject | null = null;
				if (incomingCommand?.turnId && incomingCommand.commandMessageId) {
					nextSubject = workSubjectForCommand(incomingCommand.commandMessageId);
				} else if (turn.requestKind === "automation" || turn.tracker.userKind === "automation") {
					nextSubject = pendingWorkSubjects.take(text) ?? workSubjectFromWakeText("automation", text);
				} else if (turn.tracker.userKind === "check_job") {
					nextSubject = pendingWorkSubjects.take(text) ?? workSubjectFromWakeText("check_job", text);
				} else if (turn.requestKind === "typed") {
					nextSubject = terminalWorkSubject();
				}
				if (nextSubject) turn.workSubject = nextSubject;
				if (pump) {
					const subjectChanged = Boolean(nextSubject && !workSubjectEquals(pump.workSubject, nextSubject));
					if (nextSubject) setPumpWorkSubject(pump, nextSubject);
					if (activityTransition?.beginBusyPresence || subjectChanged) {
						pump.busy = true;
						void beatBusy(true);
					}
				}
				// Busy never starts a room command on DevSpec; saying which one we
				// started does (item 7b693c1b). Once per command segment.
				if (incomingCommand?.turnId && incomingCommand.commandMessageId && !turn.completionNeutral && pump) {
					const segment = turn;
					const commandMessageId = incomingCommand.commandMessageId;
					void reportCommandPickup(incomingCommand.turnId, commandMessageId,
						() => turn === segment && segment.commandMessageId === commandMessageId);
				} else if (nextSubject && isNonCommandWorkSubject(nextSubject) && pump) {
					// Attached terminal turns keep exact prepareLocalActivity (local_activity_version: 1);
					// notices, check jobs, automations, and sessionless terminal turns open a
					// source-less working attempt via report_pickup({ connection_id, work_subject }).
					if (nextSubject.kind !== "terminal" || !pump.bond.sessionId) {
						startWorkSubjectPickup(turn, nextSubject);
					}
				}
			} else {
				if (harness && backgroundTaskNotificationId(text, msg?.details)) void pi_refreshBackgroundWork();
				turn.tracker.userMessage(text, { customType });
				if (!turn.requestKind && segmentKind) turn.requestKind = segmentKind;
				if (harness) {
					adoptParkedCommandIdentity(turn, turn.tracker.userKind);
					if (customType !== SYSTEM_NOTICE_CUSTOM_TYPE && !turn.commandTurnId && !turn.interaction && parkedWorkSubject) {
						turn.workSubject = parkedWorkSubject;
						turn.workSubjectPickupSent = true;
						turn.workSubjectAttemptId = parkedWorkSubjectAttemptId;
						turn.workSubjectPickupReady = parkedWorkSubjectPickupReady;
						turn.workGeneration = parkedWorkGeneration;
						if (parkedWorkSubject.kind === "server_notice" || parkedWorkSubject.kind === "system_notice") {
							turn.completionNeutral = true;
						}
						if (pump) setPumpWorkSubject(pump, parkedWorkSubject);
					}
				}
			}
			// Idle triggerTurn custom messages bypass before_agent_start in Pi. The
			// awaited message_start event is the earliest common point before the
			// completion-wake model can author its recap. Fleet reconciliation is
			// side-effect only now: wake speech is never gated on background state
			// (759f2818), so a transient status miss cannot swallow anything.
			if (harness && isSubagentAsyncNotification(text, customType)) {
				await reconcileSubagentFleetOwnership(turn);
			}
		}
		// A new assistant message = a new LLM round. If the previous close was
		// a finished text-only answer, that bubble is done — split it off
		// (complete_turn=false) so this round's tools open a new segment.
		else if (msg?.role === "assistant") {
			if (!turn.speechManaged && isClosedAnswerBoundary(turn.tracker)) splitTurnAtBoundary("closed_answer", false);
		}
	});

	pi.on("message_update", (_event, ctx) => {
		noteProgressEvent();
		lastCtx = ctx;
		// Streaming text is progress, nothing more: assistant speech and model
		// thinking never enter Activity (decision 0c496777); speech is delivered
		// from message_end.
	});

	pi.on("message_end", (event, ctx) => {
		noteProgressEvent();
		lastCtx = ctx;
		// Telemetry accumulates for EVERY assistant message while bonded —
		// including turns the trail skips (unattached/local), so sessionless
		// agents still report on the idle heartbeat.
		const msg = event.message as ({ role?: string; usage?: MessageUsage } & InteractionEventMessageEndLike) | undefined;
		if (msg?.role === "custom" && (msg.customType === INTERACTION_EVENT_CUSTOM_TYPE || msg.customType === QUESTION_DISMISSAL_EVENT_CUSTOM_TYPE)) {
			// Pi 0.84 persists this finalized custom message immediately after all
			// message_end extension handlers return. A later task verifies the exact
			// JSONL row before the controller makes ACK eligible.
			confirmInteractionMessageAfterPersistence(msg, ctx);
		}
		if (pump && msg?.role === "assistant") {
			telemetry.addMessageUsage(msg.usage);
		}
		// Whether the provider answered or refused this agent for usage (04a1fe8f),
		// bonded or not: a refusal still standing is reported once Pi is bonded.
		if (msg?.role === "assistant") usageRefusal.noteModelCall(event.message as ModelCallEnd, Date.now());
		if (!turn) { debug("message_end: no turn"); return; }
		if (msg?.role === "assistant") {
			deliverAssistantSpeech(turn, event.message, (type, data) => pi.appendEntry(type, data));
			const { text, hasToolCalls, stopReason, errorMessage } = extractAssistantParts(event.message);
			// Terminal provider failure (402 out-of-credit, auth, exhausted
			// retries…): pi persists it exactly once (auto-retry omits the
			// intermediate attempts) and it is never an answer, so capture the
			// reason for the settle fallback (item e99d158b). Observation only —
			// no classification, speech, or lifecycle behaviour changes here.
			if (stopReason === "error") {
				turn.terminalError = errorMessage?.trim() || "The model provider returned an error.";
			}
			// The last assistant message decides a notice run's reply (6aad2b46).
			if (turn.noticeReply) turn.noticeReply.finalText = noticeReplyFinalText({ text, stopReason });
			turn.receiptBatch.noteAssistantText(text, turn.revision);
			// Every user-facing text on a tool-carrying message is its own bubble
			// (owner direction 2026-09-17 — terminal parity), not just the first.
			const speechSplit = shouldSplitSpeech(turn.tracker, { text, hasToolCalls });
			const classification = turn.tracker.assistantFinal(text, speechSplit || isClosedAnswer({
				text,
				hasToolCalls,
				stopReason,
			}));
			debug("speech", { candidate: classification === "stored", process: classification === "process", split: speechSplit, chars: text.trim().length, tools: hasToolCalls, closedStop: stopReason === "stop" });
			if (!turn.speechManaged && speechSplit) splitTurnAtBoundary("speech", false);
		}
	});

	// Item 7a4d04fd, the Claude Code PreToolUse deny's equivalent: work that wakes
	// the agent later is never launched under a guess. While the run carries
	// requests that would be recorded differently and the agent has not named
	// one, the launch is refused with the same naming instruction; otherwise
	// what it serves is captured once the carried opens have answered (bounded).
	pi.on("tool_call", async (event) => {
		const call = event as { toolName: string; toolCallId: string; input?: unknown };
		if (!isLaunchCall(call.toolName, call.input)) return undefined;
		const chain = requestChain();
		if (!chain) return undefined;
		try {
			const carried = await chain.ambiguity();
			if (carried) {
				pi_setServeToolActive(true);
				return { block: true, reason: launchRefusal(carried) };
			}
			launchRequests.set(call.toolCallId, { snapshot: chain.launchSnapshot(), args: call.input });
		} catch { debug("request launch record failed", { errorPresent: true }); }
		return undefined;
	});

	pi.on("tool_execution_start", async (event, ctx) => {
		noteProgressEvent();
		lastCtx = ctx;
		pi_syncBackgroundScope();
		if (observationScope) launchScopes.set(event.toolCallId, backgroundScopeKey(observationScope));
		// Work belongs to the request its segment continued when it LAUNCHED
		// (item 7a4d04fd), whatever is current when the receipt comes back.
		if (!launchRequests.has(event.toolCallId)) {
			launchRequests.set(event.toolCallId, { snapshot: requestChain()?.launchSnapshot() ?? null, args: event.args });
		}
		noteVerbStart(event.toolCallId, event.toolName, event.args);
		paintStatus(ctx);
		if (!turn) return;
		const trackedTurn = turn;
		const revision = trackedTurn.revision;
		const potentialReceipt = isPotentialDirectedQuestionCreate(event.toolName, event.args);
		// Mark synchronously before the first await. Timer ticks from this point on
		// cannot open a pointer that overtakes canonical receipt takeover.
		trackedTurn.receiptBatch.start(event.toolCallId, revision, potentialReceipt);
		// Taking and ruling a check job, and replying to a notice, never enter a work
		// trail (da5cfae5): steered into a person's command, they leave its trail its own.
		trackedTurn.trail.toolStart(event.toolCallId, event.toolName, event.args);
		if (event.toolName === "subagent_wait") refreshSubagentFleet(event.toolCallId, trackedTurn);
		if (!potentialReceipt) return;

		const activeAtStart = pump;
		const authority = activeAtStart
			? capturePumpAuthority({ generation: activeAtStart.generation, connectionId: activeAtStart.bond.connectionId })
			: null;
		await trackedTurn.trailPostFence.drain();
		const current = Boolean(activeAtStart && authority && turn === trackedTurn &&
			trackedTurn.revision === revision && pump === activeAtStart && !activeAtStart.stop &&
			isPumpAuthorityCurrent(authority, {
				generation: activeAtStart.generation,
				connectionId: activeAtStart.bond.connectionId,
			}));
		if (!current) {
			trackedTurn.receiptBatch.finish(event.toolCallId, {
				success: false,
				terminatingReceipt: false,
			}, revision);
			debug("stale tool receipt abort");
			ctx.abort();
		}
	});

	pi.on("tool_execution_update", (event, ctx) => {
		noteProgressEvent();
		lastCtx = ctx;
		if (!turn) return;
		if (keptOutOfWorkTrail(event.toolName)) return;
		turn.trail.toolUpdate(event.toolCallId, event.partialResult);
		// Reuse the host tool's existing progress cadence; the client deduplicates
		// overlapping requests, so this creates no independent polling loop.
		if (event.toolName === "subagent_wait") refreshSubagentFleet(event.toolCallId, turn);
	});

	pi.on("tool_execution_end", (event, ctx) => {
		noteProgressEvent();
		lastCtx = ctx;
		noteVerbEnd(event.toolCallId);
		paintStatus(ctx);
		const launchScope = launchScopes.get(event.toolCallId);
		launchScopes.delete(event.toolCallId);
		const launch = launchRequests.get(event.toolCallId);
		launchRequests.delete(event.toolCallId);
		recordLaunchedWork(event.toolName, launch, event.result, event.isError);
		// DevSpec marked this write as changing someone else's record (a868f41f): a
		// segment quiet by what woke it speaks from here on. Taken even with no turn.
		const tellPerson = takeTellPerson(event.toolCallId);
		if (tellPerson && turn) turn.tellPerson = true;
		pi_syncBackgroundScope();
		if (launchScope && observationScope && launchScope === backgroundScopeKey(observationScope)) {
			const task = backgroundTaskFromLaunch(event.toolName, event.result, event.isError);
			if (task && backgroundObserver.track(task, launchScope)) {
				debug("background task noted", { pendingBg: pendingBackgroundTaskIds.size });
				void pi_refreshBackgroundWork();
			}
			const before = pendingBackgroundTaskIds.size;
			for (const task of backgroundTasksFromManagement(event.toolName, event.result, event.isError)) {
				backgroundObserver.observe(task, launchScope);
			}
			// Preserve strict f453c61f reconciliation for existing non-provider ids;
			// registered provider executions additionally match their start identity.
			for (const id of terminalBackgroundTaskIds(event.toolName, event.result, event.isError)) {
				if (!observedIds.has(id)) pendingBackgroundTaskIds.delete(id);
			}
			if (pendingBackgroundTaskIds.size < before) {
				debug("background task resolved from tool result", { pendingBg: pendingBackgroundTaskIds.size });
				void completeObservedIdle();
			}
		}
		if (!turn) return;
		const terminatingReceipt = isReceiptOwningDirectedQuestionCreate(
			event.toolName,
			event.result,
			event.isError,
		);
		turn.receiptBatch.finish(event.toolCallId, {
			success: !event.isError,
			terminatingReceipt,
		}, turn.revision);
		if (keptOutOfWorkTrail(event.toolName)) return;
		turn.trail.toolEnd(event.toolCallId, event.toolName, !event.isError, event.result);
	});

	pi.on("session_shutdown", async () => {
		backgroundConnect.cancel();
		backgroundConnectCtx = null;
		resetStatus(); // clear the dedicated row before this UI becomes stale
		pi_backgroundInputPending();
		backgroundObserver.dispose();
		launchScopes.clear();
		launchRequests.clear();
		installServeToolSwitch(null);
		installNoticeHandover(null);
		pi_refreshBackgroundWork = async () => {};
		void clearOffer();
		pi_receiveCommandOffer = async () => {};
		pi_commandHandoffReady = () => null;
		pi_takePreparedOfferAttachments = async () => null;
		pi_offerAlreadyAborted = () => false;
		pi_offerCanonicalReceived = () => {};
		pi_syncBackgroundScope = () => {};
		subagentFleet.dispose();
		for (const confirmation of pendingInteractionConfirmations) {
			interactionDelivery.abandonMessage(confirmation.message);
			if (confirmation.run.application === "starting") {
				await releaseInteractionBeforePersistence(confirmation.run, "interaction_shutdown_before_persistence");
			}
		}
		pendingInteractionConfirmations.clear();
		if (startingInteractionRun?.application === "starting") {
			await releaseInteractionBeforePersistence(startingInteractionRun, "interaction_shutdown_before_persistence");
		}
		startingInteractionRun = null;
		if (runtimeStampTimer) {
			clearTimeout(runtimeStampTimer);
			runtimeStampTimer = null;
		}
		// Close any open trail / Working row BEFORE tearing the pump down
		// (item 781886cf). A crash mid-turn must not leave empty bubbles.
		const openTurn = turn;
		if (openTurn?.interval) clearInterval(openTurn.interval);
		openTurn?.trailPostFence.invalidate();
		turn = null;
		systemNoticeTurnPending = false;
		systemNoticeRunActive = false;
		pendingSystemNoticeWorkSubject = null;
		nextRunWorkSubject = null;
		parkedWorkSubject = null;
		const active = pump;
		if (!active) return;
		active.workSubject = null;
		active.workSubjectNeedsClear = false;
		refreshActivityStatus(active);
		if (active.interactionRetryTimer) clearTimeout(active.interactionRetryTimer);
		active.interactionRetryTimer = undefined;
		if (active.controlResultRetryTimer) clearTimeout(active.controlResultRetryTimer);
		active.controlResultRetryTimer = undefined;
		active.pendingInteractionStarts.clear();
		active.pendingInteractionReleases.clear();
		active.closing = true;
		active.stop = true;
		active.roomSync?.close(); // keep the transaction checkpoint across reload/exit
		active.roomSync = undefined;
		revokeSystemNoticeState(active.systemNoticeKey);
		active.pushGenerationFence.invalidate();
		active.pushAbort?.abort();
		if (active.pushReconnectTimer) clearTimeout(active.pushReconnectTimer);
		active.wakeGate.cancel();
		// Let detached boundary/settle posts finish while pump authority still
		// exists, so their failure fallback can report the exact segment.
		if (pendingTerminalPosts.size > 0) {
			await Promise.allSettled([...pendingTerminalPosts]);
		}
		if (openTurn) await openTurn.trailPostFence.drain();
		// Its last steps go before the attempt closes: one send, since Pi is exiting
		// (item 249a7090). Anything DevSpec does not confirm is counted in the terminal.
		if (openTurn) {
			try { await flushTrailBeforeClose(openTurn, 1); } catch { /* best-effort */ }
		}
		// Close the activity attempt while the bond is still on the wire.
		if (openTurn && remoteRunActivityPolicy(openTurn.completionNeutral).reportCompletion) {
			try { await completeTurnActivity(openTurn, "process_exit"); } catch { /* best-effort */ }
		}
		// Requests with nothing pending are finished; one whose work is still
		// running stays open, and its journaled links rebuild it after a reload
		// (item 7a4d04fd).
		const chainAtShutdown = activeRequestChain();
		if (chainAtShutdown?.connectionId === active.bond.connectionId) {
			try { await chainAtShutdown.shutdown(); } catch { /* best-effort */ }
		}
		dropRequestChain();
		pump = null;
		commandTurnBindings.clear();
		pendingWorkSubjects.clear();
		clearDealtRefs();
		activeCommandStyles.clear();
		pendingBackgroundTaskIds.clear();
		activeCommandTurnIdentity = null;
		setBond(null);
		pi_setPlanToolActive(false);
		pi_setQuestionToolActive(false);
		pi_setPollToolActive(false);
		resetStatus();
		paintStatus(lastCtx);

		// Going-away stamp (item 8b0c162b): tell DevSpec immediately rather than
		// leaving the UI to age the bond out of the 90s liveness window. NON-STICKY
		// (no end_reason — this is a process exit, not a deliberate remote-stop; the
		// bond revives on the next register) and GUARDED (observed_alive_until) so a
		// same-bond rebond that already re-stamped presence is never clobbered.
		// Best-effort: the server's socket-close clear is the guaranteed backstop.
		const resolved = await resolveToken();
		if (!resolved) return;
		try {
			await callDevspec(resolved.token, "heartbeat_connection", {
				connection_id: active.bond.connectionId,
				status: "offline",
				agent_name: AGENT_NAME,
				observed_alive_until: new Date().toISOString(),
			}, { timeoutMs: 3_000, lane: "pump" });
		} catch {
			/* process is going away — the SSE-close path covers it */
		}
	});

	pi.on("session_start", async (_event, ctx) => {
		// Pi takes no prompt until this handler returns, so every wait on DevSpec
		// here is bounded by the reach limit (item dffdc30a).
		const reach: ReachOptions = { reachLimitMs: reachTiming().limitMs };
		if (!await projectSelection.prepare(ctx, reach)) return;
		replaceInteractionJournal(InteractionEventJournal.reconstruct(
			readPersistedActiveBranchEntries(ctx.sessionManager) ?? [],
			ctx.sessionManager.getSessionId(),
		));
		// Auto-bond: interactive sessions become DevSpec capacity on launch
		// (zero-command). Headless modes never auto-bond — scripts, one-shots
		// and cloud workers bond explicitly (RPC command / future flag).
		if (ctx.mode !== "tui" || pump) return;
		const settings = await loadSettings();
		const explicitlyRequested = projectSelection.consumeExplicitConnect();
		if (!settings.autoBond && !explicitlyRequested) return;
		const resolved = await resolveToken();
		if (!resolved) return;
		const startedAt = Date.now();
		const outcome = await projectSelection.connect(ctx, undefined, undefined, reach);
		debug("startup connect", { connected: outcome.ok, unreachable: Boolean(outcome.unreachable), ms: Date.now() - startedAt });
		if (outcome.ok) {
			lastCtx = ctx;
			notifyAutoBonded(ctx, outcome.codename);
		} else if (outcome.unreachable) {
			// Carry on without DevSpec: say so once, and keep trying in the background.
			notify(ctx, DEVSPEC_UNREACHABLE_NOTICE, "warning");
			backgroundConnectCtx = ctx;
			backgroundConnect.start();
		} else {
			notifyAutoBondFailed(ctx, outcome);
		}
	});

	pi.on("session_tree", (_event, ctx) => {
		replaceInteractionJournal(InteractionEventJournal.reconstruct(
			readPersistedActiveBranchEntries(ctx.sessionManager) ?? [],
			ctx.sessionManager.getSessionId(),
		));
		if (pump) {
			resumePersistedInteractionEvents(pump, ctx);
			signalWake(pump);
		}
	});

	pi.registerCommand("devspec.reload", {
		description: "Reload this Pi extension (same as /reload). Used by DevSpec CONTROL.",
		handler: async (_args, ctx) => {
			await ctx.reload();
			return;
		},
	});

	pi.registerCommand("devspec.remote", {
		description: "Connect this Pi conversation. Usage: /devspec.remote [--project <name-or-id>] [--session <id>] | stop | reconnect | auto [on|off] | preempt [on|off]",
		handler: async (args, ctx) => {
			const parsed = projectRemoteArgs(args);
			if (parsed.error) { notify(ctx, parsed.error, "error"); return; }
			const arg = parsed.remaining;
			if (arg && !namedSessionFromRemoteArg(arg) && !/^(?:stop|off|end|reconnect|retry|auto(?: (?:on|off))?|preempt(?: (?:on|off))?)$/.test(arg)) {
				notify(ctx, "Unknown Remote arguments. Use --project <name-or-id>, --session <id>, or /devspec.help.", "error"); return;
			}
			if (parsed.selector && arg && !namedSessionFromRemoteArg(arg)) { notify(ctx, "Combine --project only with a room selector, not a control command.", "error"); return; }

			if (arg === "stop" || arg === "off" || arg === "end") {
				if (!pump) {
					if (backgroundConnect.active) {
						backgroundConnect.cancel();
						notify(ctx, "DevSpec remote: stopped trying to connect. /devspec.remote connects when you're ready.", "info");
						return;
					}
					notify(ctx, "DevSpec remote: not bonded.", "info");
					return;
				}
				const codename = pump.bond.codename;
				await stopPump(ctx, "local_stop");
				notify(ctx, `DevSpec remote: bond ended${codename ? ` (${codename})` : ""}. Auto-bond stays ${(await loadSettings()).autoBond ? "on" : "off"} for new sessions.`);
				return;
			}

			if (arg === "auto" || arg.startsWith("auto ")) {
				const sub = arg.split(/\s+/)[1];
				if (sub === "on" || sub === "off") {
					const next = await saveSettings({ autoBond: sub === "on" });
					notify(ctx, `DevSpec remote: auto-bond ${next.autoBond ? "ON — new interactive sessions bond on launch" : "OFF — bond manually with /devspec.remote"}.`);
				} else {
					const cur = await loadSettings();
					notify(ctx, `DevSpec remote: auto-bond is ${cur.autoBond ? "on" : "off"} (interactive sessions only).`);
				}
				return;
			}

			if (arg === "preempt" || arg.startsWith("preempt ")) {
				const sub = arg.split(/\s+/)[1];
				if (sub === "on" || sub === "off") {
					const next = await saveSettings({ preemptOwner: sub === "on" });
					preemptOwnerCached = next.preemptOwner;
					notify(ctx, `DevSpec remote: owner-message preemption ${next.preemptOwner ? "ON — mid-turn owner messages interrupt" : "OFF — they queue until the turn finishes"}.`);
				} else {
					const cur = await loadSettings();
					notify(ctx, `DevSpec remote: owner-message preemption is ${cur.preemptOwner ? "on" : "off"}.`);
				}
				return;
			}

			// Manual retry for a troubled bond (item 781886cf): the pump already
			// retries automatically, so this only hurries the next lap — it never
			// rebuilds state, reloads extensions, or disturbs a healthy bond.
			if (arg === "reconnect" || arg === "retry") {
				if (!pump) {
					const outcome = await projectSelection.connect(ctx);
					if (!outcome.ok) {
						notify(ctx, `DevSpec remote: ${outcome.error}`, outcome.cancelled ? "info" : outcome.errorKind === "auth" ? "warning" : "error");
						return;
					}
					notify(
						ctx,
						`DevSpec remote: bonded as ${outcome.codename ?? "agent"}` +
							`${outcome.attached ? " · attached" : " · sessionless (available on the Agents page)"}. ` +
							`Owner messages will arrive as user messages here.`,
					);
					return;
				}
				pump.errors = 0;
				signalWake(pump);
				notify(ctx, "DevSpec remote: retrying now.", "info");
				return;
			}

			const sessionId = namedSessionFromRemoteArg(arg);

			if (pump) {
				if (parsed.selector) {
					try {
						const selected = await projectSelection.resolve(ctx, parsed.selector);
						if (!selected) return;
						if (selected.id !== pump.bond.projectId) {
							notify(ctx, "Already connected to another project. Use /devspec.project choose to start a fresh conversation.", "warning"); return;
						}
					} catch (err) { notify(ctx, err instanceof Error ? err.message : String(err), "error"); return; }
				}
				const action = bondedRemoteAction(arg);
				// Already bonded, and no room named — nothing to do.
				if (action.type === "report_already_bonded") {
					notify(ctx, `DevSpec remote: already bonded as ${pump.bond.codename ?? pump.bond.connectionId}. Use /devspec.remote stop first.`, "warning");
					return;
				}

				// Already bonded AND a room was named: ATTACH this bond to it.
				//
				// Refusing here used to make `--session` unreachable in practice.
				// Interactive Pi auto-bonds on session_start, so by the time any
				// `/devspec.remote --session <id>` runs — a resume command, a
				// copied attach line, or a person typing it — there is always a
				// bond, and the guard swallowed the room. Naming a session is an
				// explicit instruction to be in that room, not a duplicate connect.
				const resolved = await resolveToken();
				if (!resolved) {
					notify(ctx, "DevSpec remote: not connected to DevSpec — /devspec.login first.", "warning");
					return;
				}
				try {
					const attaching = pump;
					const attRaw = await callDevspec(resolved.token, "attach_connection", {
						connection_id: attaching.bond.connectionId,
						session_id: action.sessionId,
					}, { cwd: ctx.cwd, lane: "pump" });
					const att = unwrapMcpResult(attRaw);
					if (att.isError) {
						notify(ctx, `DevSpec remote: attach failed: ${att.text}`, "error");
						return;
					}
					if (pump !== attaching || attaching.stop) return;
					attaching.bond = applyConnectionContext(attaching.bond, att.details);
					setBond(attaching.bond);
				} catch (err) {
					notify(ctx, `DevSpec remote: attach failed: ${err instanceof Error ? err.message : err}`, "error");
					return;
				}
				// The pump adopts the server's attachment on its next poll, which
				// owns the bond/tool/status updates — so this deliberately does
				// not write that state a second time.
				notify(
					ctx,
					`DevSpec remote: ${pump.bond.codename ?? "this agent"} attached to the session. ` +
						`Owner messages will arrive as user messages here.`,
				);
				return;
			}

			const outcome = await projectSelection.connect(ctx, sessionId, parsed.selector);
			if (!outcome.ok) {
				notify(ctx, `DevSpec remote: ${outcome.error}`, outcome.cancelled ? "info" : outcome.errorKind === "auth" ? "warning" : "error");
				return;
			}
			notify(
				ctx,
				`DevSpec remote: bonded as ${outcome.codename ?? "agent"}` +
					`${outcome.attached ? " · attached" : " · sessionless (available on the Agents page)"}. ` +
					`Owner messages will arrive as user messages here.`,
			);
		},
	});
}
