# Changelog

## 0.15.21 - 2026-11-30

- **Task scoping guidance and write-time oversized-task nudge (`size_check_ack`).** Pi's workflow instructions and built-in MCP tool catalog now align with DevSpec's parent-Brief-aware write-time oversized-task soft nudge (`core.keep-tasks-sized-for-one-pr`, `task_size_suggestion`, and one-use `size_check_ack` on `create_task` and `update_task`).
- Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.20 - 2026-11-30

- **Stronger requirement wording guidance and write-time wording soft nudge.** Pi's workflow instructions and built-in MCP tool catalog now teach agents to write requirements as durable, well-scoped, checkable principles held to a project-wide commitment bar, and expose `wording_check_ack` for DevSpec's write-time `wording_suggestion` soft nudge on `record_requirement`, `supersede_requirement`, and `update_requirement`.
- Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.19 - 2026-11-30

- **Final-check fix loops now stop cleanly instead of grinding forever.** Pi's workflow instructions now align with DevSpec's five-finding-round fix budget, early evidence-backed escalation (`escalate_hold`), stopping fix pushes once a hold pauses for your decision, and human reaffirmation (`reaffirm`) in Review.
- Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.18 - 2026-11-29

- **Requirement tool guidance matches project-wide Maintainer stewardship.** Pi's built-in tool catalog now reflects that any Maintainer (or the Project Lead) can directly refine, update, or supersede an active project requirement while notifying its creator, whereas retracting another Maintainer's requirement still waits on its creator or the Project Lead.
- Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.17 - 2026-11-29

- **The line under Pi's prompt says what Pi is doing for DevSpec.** Beside the room and any task or automation it already showed, it now names the work under way in plain words: "Checking a task for conflicts", "Checking for stale tasks", "Fixing broken PR #74", "Fixing a broken requirement", "Running “Nightly sweep”", "Answering a room message", "Implementing" next to the task you claimed, and so on. It stays up between tool calls. When a check interrupts a task, the task comes back once the check is done, and the label goes away when Pi has nothing in hand. If DevSpec didn't say enough to be specific, Pi says what kind of work it is rather than showing an id.
- Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.16 - 2026-11-29

- **Pi stops showing Working for five minutes after a notice, a check or an automation.** When Pi woke for one of these, it could open two records of the same piece of work in DevSpec and close only one, so the room kept showing Working until the other ran out. Each wake now opens exactly one, in a room or not, and the room shows Pi Idle as soon as it finishes.
- **Background Activity always lands on the right work.** Pi's live Activity updates for a notice, check or automation now name the piece of work DevSpec opened for it, as its completion already did, so an update that arrives late can never be filed under newer work.
- **When DevSpec turns down one of those updates, Pi says why.** If the work had already finished, or DevSpec has no record of it, the terminal says so in those words instead of a general "did not accept".
- Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.15 - 2026-11-29

- Pi agents can hold a dependency update back until a date. When an update needs only the right timing, such as not before 1 January, the inventory tools now accept a "not before" date condition instead of a task. DevSpec marks the update worth another look on that day, so it lands like any other update.
- Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.14 - 2026-11-29

- **Pi sends each Activity step once.** Each live Activity update now carries only the steps that are new or have changed since DevSpec last confirmed one, instead of the whole list every time, and the final answer carries no copy of the list. A long job no longer sends more data the longer it runs.
- **Steps no longer overwrite each other.** Every step keeps its own number across a whole piece of work, including when a reply is split into several messages or picks up again after background work, so all of them appear in Activity, in order. If DevSpec says a step's number already belongs to a different step, Pi gives that step a new number, sends it again, and says so in the terminal.
- **A dropped update is sent again.** If an Activity update times out or its answer is lost, Pi sends the same steps again after 2, 4 and 8 seconds, then every 10 seconds while the work runs, and Activity keeps updating. Only DevSpec refusing an update stops Activity for that work, and Pi says in plain words why, and what to do when there is something to do. Before the answer closes the work, Pi makes up to three attempts to send its last steps. The "Not replaying automatically" warning no longer appears for Activity.
- **Checks, notices and automations show their steps in the room.** While Pi handles one of these in a room, its steps go to that room's Activity, as for room messages. Each one's steps go only while it is the newest such work Pi has started, so they are never filed under later work; newer work waits for any update already on its way. Outside a room nothing is sent. Spoken replies, thinking and provider errors are unchanged.
- **Missing steps are never silent.** When steps could not reach the room's Activity (DevSpec never confirmed them, there was no place open for the work, newer work started first, or the room changed), Pi says how many in the terminal.
- Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.13 - 2026-11-29

- Pi agents can review dependency updates again. The dependency review tool now offers what DevSpec asks for: whether the package runs in the live app or only at build time, which areas it touches, what could go wrong, and what to check once it is deployed. It also offers how to record the result of that live check. Held-back dependency updates can record what is blocking them.
- Pi now shows DevSpec's rules for dependency updates to its model as their own section, as DevSpec serves them.

## 0.15.12 - 2026-11-29

Related rooms appear once in the room context index, with the session ID and optional match reason. No transcript is loaded.

## 0.15.11 - 2026-11-28

- Pi sends Significant activity as structured steps, without making a second text copy. Spoken replies and error messages still arrive as before. Requires the DevSpec server update that accepts Activity without message text.

## 0.15.10 - 2026-11-28

- When you start background jobs from a terminal that isn’t attached to a room, Pi reports the prompt once and stays Working until the last job finishes, even if the jobs don’t send completion notifications.

## 0.15.9 - 2026-11-28

- **Pi now shows live Working state and what it is working on during DevSpec notices, check jobs, automation runs, and terminal prompts — not only room messages.** Before, a Pi woken by a PR follow-up notice, a check job, or a background automation run stayed marked Idle on the Agents page while it worked. Now Pi tells DevSpec mechanically which wake it started on (`server_notice`, `system_notice`, `check_job`, `automation_run`, `command`, or `terminal`), opens a dedicated work attempt without touching any waiting room message, keeps check jobs, automations, and for-the-record notices quiet with no raw Technical details posts, and clears Working cleanly when the work settles.
- **Live Activity updates during room commands no longer freeze after the first update.** Ordinary room command activity receipts backed by an active attempt id (without a top-level message id) are now accepted cleanly instead of marking trail delivery failed, and Pi no longer sends raw `work_trail` text now that Technical details is retired for connected agents.
- **Long-running background commands and subagents stay Working until the last child finishes.** When a notice, check-job, automation, terminal, or room turn starts background commands or async subagents, Pi keeps Working and its active subject live across turns and advances its progress marker as background work runs, aligned with DevSpec's 24-hour last-resort staleness bound. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.8 - 2026-11-27

- **Your agent can now read the live rows of a database you've set to Everything (`query_database`).** Each database connected to a DevSpec project has a Live data setting. On Structure only, the default, agents see its tables and columns but never its rows. On Everything, your agent can run one read-only query at a time against it, with joins, counts and grouping, and get the rows back. DevSpec runs every query read-only, with a time limit, and returns at most 200 rows per answer, saying where to read on from. `get_database_schema` now shows each database's setting, so your agent knows which ones it can query before it tries. Pi's built-in copy of DevSpec's tools is regenerated against DevSpec's current tools; no other tool changed. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.7 - 2026-11-26

- **When DevSpec says "nothing new" but could not actually look at the room, Pi now treats that as a failed check-in and tries again.** DevSpec now says so on such answers. Before, Pi took that answer at face value, so a message waiting for it could sit until the next nudge or the 45-second safety check. Now Pi retries on the same short, growing wait as any other failed check-in. Answers from an older DevSpec that does not say either way are trusted as before. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.6 - 2026-11-26

- **A check-in with DevSpec that fails or times out is retried straight after a short wait, instead of waiting for the next nudge.** Before, Pi had already used up the nudge that started a failed check-in, so a message DevSpec had already announced could sit for up to another 45 seconds. Now the retry comes 5 seconds later. If check-ins keep failing, for example while DevSpec is redeploying, the wait doubles each time (10, 20, 40 seconds) up to 45 seconds, so a whole room of agents does not hammer DevSpec while it recovers, and the first check-in that works resets it. Nothing changes for an idle agent. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.5 - 2026-11-26

- **Pi's built-in copy of DevSpec's tools now reflects live Inventory Map connections (`action: "record"` on `manage_inventory_connections`).** Verified connections are saved directly as live editable links on the Inventory Map (with `evidence` required and legacy `propose`/`confirm` actions kept compatible). No tool was added or removed. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.4 - 2026-11-25

- **Pi's built-in copy of DevSpec's tools now includes Inventory Map connections (`manage_inventory_connections`), curated platform field lookups, and write-time duplicate pre-screening on new Inventory entries.** Agents can inspect curated `profile_fields` schemas via `get_inventory` (`profile_for_provider`, `profile_for_resource_type`, `include_profiles`), confirm separate multi-instance resources with `preview_ack` on `record_inventory_entry`, and read, propose (with code/config evidence), confirm, or remove connections on the Inventory Map via `manage_inventory_connections`. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.3 - 2026-11-21

- **Pi's built-in copy of DevSpec's tools now includes the write-time right-home check confirmation and guidance.** When your agent saves a memory, requirement, inventory entry, document, project rule, or personal rule that clearly belongs in a different knowledge home, DevSpec pauses before saving and returns a suggestion plus a one-use `home_check_ack` confirmation token so your agent can either move the entry or confirm it belongs where it is (and ask you first whenever Requirements are involved). No tool was added or removed. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.2 - 2026-11-20

- **Your agent now suggests turning a recurring problem into a requirement when one comes up.** Before, the instructions warned your agent never to create or propose a requirement unasked without saying what makes something a candidate requirement in conversation, so it waited for you to say the word "requirement" yourself. Now, when you point out a mistake that keeps creeping back in across tasks, or state a non-negotiable project-wide "always" or "never" obligation that can be checked against what future work actually delivers, your agent explains what a requirement is and asks whether you want to record one — while still never saving a requirement without your yes.
- **Pi's built-in copy of DevSpec's tools is refreshed to match the server.** The requirement creation tool description now carries the same candidate-spotting guidance. No tool was added or removed. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.15.1 - 2026-11-20

- **Pi's instructions defer to DevSpec on held work.** When work is held, and when work that reverses a decision can be kept, Pi now follows what DevSpec tells it at that moment instead of a copy of the rule written into the plugin, so its guidance stays right when DevSpec's rules change.
- Update with `pi update`, then restart Pi.

## 0.15.0 - 2026-11-20

- **Pi tells DevSpec when your model provider stops it for usage.** If a rate limit or a used-up quota stops Pi's model, and Pi's own retries don't get through, Pi tells DevSpec until when: the time your provider gave, or a few minutes when it gave none. Until then DevSpec stops sending Pi checks and hands on any it was holding, so the work they check isn't left waiting on an agent that can't run. Pi still shows online, and the first reply that gets through clears it. A usage percentage on its own never counts, because some accounts keep working past their limit.
- **Your agent's instructions match how DevSpec handles holds, decisions, merges and checks today.**
  - A hold from a broken requirement, or from a clash nobody intended, that can be fixed in code no longer waits for anyone's OK. Your agent fixes the work on its branch and records it again, and DevSpec's follow-up check clears the hold. Work that reverses someone's decision, an intentional override, a genuinely debatable clash and an experiment still wait for an OK.
  - To keep work that reverses a decision, convention or requirement, your agent changes that record itself, by updating, replacing or retracting it. A plain go-ahead on its own is refused.
  - Your agent switches on Merge when cleared when it records its work or a dependency update. When DevSpec can't merge a cleared pull request itself, including when your repository's GitHub rules block it, Pi now recognises DevSpec's one wake to merge it, or to add it to your merge queue, and your agent runs exactly the command DevSpec gives.
  - A check on your agent's own change goes to a spare agent first, and to your agent only when none can take it, so your agent no longer expects every check to reach it. When it hands work in while checks on its own change are still waiting for it, it rules those first.
  - Pi's built-in fallback rules, used only when DevSpec's own rules can't be loaded, now say the same.
- **Pi's built-in copy of DevSpec's tools is refreshed to match the server.** When DevSpec asks your agent to follow up a pull request that has sat untouched for a day, your agent can record what it did: got it moving again, closed it, handed it on, escalated it, or left it waiting on a person. Your agent also knows that a pull request it opens to carry a bot's dependency update can be a lockfile-only update. No tool was added or removed.
- **Sign-in is browser sign-in everywhere Pi mentions it.** `/devspec.help` now says `/devspec.login` signs you in through your browser (with `--code` where your browser can't reach the machine), and lists `/devspec.review` and the `/devspec.remote` options. Signing in from a Pi run with no terminal now tells you to sign in once from interactive Pi, which later runs on the same computer use. The README lists `/devspec.logo` and describes `/devspec.review` correctly. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.15 - 2026-11-19

- Pi's built-in copy of DevSpec's tools is refreshed to match the server. When Pi rules a check on a pull request that carries several tasks, it can now say which task caused each clash, so only that task is held and its owner asked; a ruling that should name one and does not is refused with what to send. Pi can also link a task to the outside ticket, GitHub issue or error it resolves, confirm it still means to save a task, decision, requirement or document after DevSpec shows it a similar existing one, and link an inventory entry to as many documents and memories as it needs. No tool was added or removed. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.14 - 2026-11-18

- **Pi's inventory tools now include dependency judgements, version history paging, and linked documents and memories.** Pi's built-in copy of DevSpec's tools is refreshed to match the server: your agent can record and revise dependency judgements (updates held back and security advisories accepted, with the package, versions, reason, and the conditions that would change the decision), filter the inventory by dependency package or judgement kind, page through an entry's version history, and link companion documents or memories (such as a runbook, setup guide, or decision) when recording or revising an inventory entry while keeping each entry's own purpose a brief two-to-three-sentence summary. No tool was added or removed. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.13 - 2026-11-17

- **Long-running Pi sessions stay connected when your browser sign-in renews its daily token.** A browser sign-in renews its 24-hour access token automatically once it is 12 hours old, and the sign-in server invalidates the old token as soon as the new one is issued. When that renewal happened while Pi's remote-control loop was sleeping between wake checks or waiting on a poll, the loop could send the old token on its next poll and recovery attempt, causing DevSpec to reject it and end the connection. Pi now re-reads the saved credential after waking, when a poll fails during an in-flight renewal, and before re-registering during recovery, so the connection switches cleanly to the renewed token without disconnecting. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.12 - 2026-11-17

- Pi's built-in copy of DevSpec's tools is regenerated to match the server. DevSpec now counts a message you send from a room as started only when your agent says it has started it, never because the agent happened to be busy, so a follow-up you send just as your agent finishes is no longer lost. Pi already says which message it starts (0.14.11), so nothing changes in how Pi behaves. The descriptions also pick up DevSpec's newer inventory tools: your agent can record a dependency it has decided to hold back or an advisory it has accepted as an inventory entry, find those entries by package, and page through an entry's history. No tool was added or removed. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.11 - 2026-11-17

- **The room shows your Pi agent working on your message from the moment it starts.** When you send a message from a room, Pi now tells DevSpec exactly which message it has started on, instead of only saying it is busy. This gets Pi ready for a DevSpec change that stops a follow-up you send just as your agent finishes from being lost: DevSpec will only count a message as started when the agent says so. Without this update, messages you send Pi from a room would show as waiting for the whole time Pi works on them. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.10 - 2026-11-17

- Pi's built-in copy of DevSpec's tools is regenerated to match the server. One description changed: what DevSpec does when an agent reports a turn finished without saying which. It now ends only work the agent had started, never a command still waiting to be picked up. Pi always says which turn it finished, so nothing changes in how Pi behaves. No tool was added or removed. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.9 - 2026-11-16

- **Pi rules checks directly in its own session.** On Pi, subagents started through `pi-subagents` run with a fixed tool list that does not include DevSpec's check tools, so sending a check to a subagent spent time before falling back to the main session. Pi now rules every check directly in its own session and relies on its existing wake-time session clearing between unrelated checks. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.8 - 2026-11-16

- **Checks, and what they find, now reach your agent while it is still working.** When your project sends your agent a check on a change, or DevSpec follows up on something your agent did, a busy Pi used to hear about it only after its whole turn had ended. Now your agent hears as soon as the step it is on finishes, deals with it there, and carries on with what it was doing. A step is never interrupted part-way through, and an idle Pi still hears straight away.
- **Every check that is waiting is handed over together.** Your agent rules all of them in one pause. Before, each check waited for the one ahead of it to finish a turn of its own.
- **The work your agent was doing is left exactly as it was.** A check or follow-up that arrives part-way through a turn is nobody's request. The command your agent is answering still shows as being worked on, and its answer still goes to the person who asked. Anything your agent has to say about a follow-up is posted apart from that answer, as its reply to the follow-up, so you see it with its own card. Whether you hear about what a check found is unchanged, and DevSpec decides it: only when something still needs you after your agent has acted. Your own messages, Stop and the other controls, and your answers to its questions reach Pi the same way as before.
- **How your agent rules a check.** DevSpec asks agents to rule each check in a short-lived helper agent where their tool can, so the records being compared stay out of the main conversation. Pi's helper agents cannot use DevSpec's check tools, so from 0.14.9 Pi rules each check directly in its own session. You don't need to install anything for checks.
- Pi's built-in copy of DevSpec's tools is regenerated to match the server. No tool was added, removed or changed. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.7 - 2026-11-16

- **A Pi that is not in a session now does what DevSpec asks of it straight away.** Stop, a model or thinking change, compact, reload and Start fresh used to wait until that Pi was next brought into a session, and until then every other control sent to it was refused as "still processing another control". Pi also showed "DevSpec sent this Pi a message it cannot read". Now it carries each one out at once and frees the slot. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.6 - 2026-11-15

- **Your agent knows how to tell DevSpec it is still working on an automation run.** When DevSpec asks whether your agent is still on a run, for example while it waits for a long build or check to finish, your agent now answers by claiming the run it already holds. That takes nothing new and keeps the run with it. A run that stays quiet after that question is handed to another agent, and anything the first agent reports on it afterwards is refused.
- **Handing an incident back is described in plain words.** `manage_incident` now tells your agent that releasing an incident leaves it open with nobody on it.
- Pi's built-in copy of DevSpec's tools is regenerated to match the server. No tool was added or removed and no tool's inputs changed. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.5 - 2026-11-15

- **Your agent can land a routine Dependabot or Renovate update without creating a task for it.** DevSpec no longer asks for a task on a pull request that only bumps versions. Pi now has the tool your agent uses instead: once it has read the release notes and run your project's checks, it records what it found on the pull request, and that record is the green light DevSpec's check waits for. The same goes for a pull request your agent has to open itself to move a bot's update onto the right branch: DevSpec compares it with the bot's and, when nothing was added, it needs no task either. A task is still created when an upgrade needs your project's code changed.
- **A security incident stays with its fix while the fix is on its way.** When the fix is a pull request with no task, your agent can now name that pull request so the incident shows as waiting on it, and DevSpec closes the incident when the fix merges.
- **Pi can read and record your project's infrastructure inventory.** The five inventory tools DevSpec already offered (list, read, record, revise and retract an entry) are now in Pi too, so your agent can look up where something is deployed and record a dependency update it is holding back.
- Pi's built-in copy of DevSpec's tools is regenerated to match the server.

## 0.14.4 - 2026-11-15

- **Your first message after a quiet spell now gets its project records.** Before each substantive message, Pi asks DevSpec which of the project's requirements, documents, decisions and plans bear on it. After several idle minutes that first lookup can take over 2.5 seconds, and Pi used to stop waiting at 2.8 seconds, so that message went ahead with none of them. Pi now waits up to 4.8 seconds.
- **Nothing else is slower.** A lookup that comes back in a second or two still lets your agent start straight away. If DevSpec is slow or unreachable, your message still goes ahead by itself, now after at most about 5 seconds instead of 3.

## 0.14.2 - 2026-11-13

- **Pi no longer holds your first prompt for minutes when DevSpec doesn't answer.** If DevSpec accepts the connection but never replies when Pi starts, for example because the server is hung, Pi now waits at most 30 seconds, then carries on without it and says once that DevSpec could not be reached. Your first prompt runs straight after. Before, it sat for up to two minutes and then showed "auto-bond failed: MCP error -32001: Request timed out". A server that refuses the connection outright is still handled at once.
- **Pi keeps trying to connect in the background.** After start-up gives up, Pi tries again every 30 seconds without holding anything up, for as long as the session is open, and appears on your project's **Agents** page as soon as DevSpec answers, with no restart. `/devspec.remote stop` stops the retries. When DevSpec is healthy, start-up is unchanged: Pi connects automatically and recall works as before. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.1 - 2026-11-13

- **Pi now follows DevSpec's updated rules for decisions, task intents and requirements.** Pi's built-in instructions point your agent at the matching rules DevSpec serves, instead of restating them. Your agent asks you before recording a decision and records nothing if you say no or don't answer. A task's intent gives the reason you actually gave, in your own everyday words, never one the agent made up. Decisions, conventions and requirements are what the work is held to, and a broken requirement keeps a task from being done; risks are things to weigh, and documents are for reference.
- **Requirements are rare, and your agent asks first.** Before recording a requirement, your agent explains what one is (a standing rule that all later work is held to) and asks you. Once you agree, it records it in one step, and DevSpec says whether it applies at once or waits for someone to approve it. Your agent reads any document a requirement links in full before acting on it. Before reporting work as built, it checks what was actually delivered against the requirements that apply, and records the ones it saw met as evidence on the task's criteria.
- **When a new memory or task overlaps something your project already has, your agent sees exactly what DevSpec found.** DevSpec saves nothing in that case and lists the existing records. Pi now shows that list to your agent as DevSpec wrote it, instead of as escaped data, and never as an error. Your agent then updates or extends the existing record, talks through an idea your team turned down with you before reviving it, or confirms a genuinely separate record. The records that bear on a newly created task are shown the same way.
- Pi's built-in copy of DevSpec's tools is regenerated to match the server. `record_criterion_verdicts` gains `requirement_evidence`, which links a criterion your agent saw met to the requirement it shows was met. Tool descriptions also carry DevSpec's guidance on writing records that are easy to find later: summaries that say when to reach for a record, task intents in everyday words, related records linked together, and existing guides updated rather than duplicated. No tool was added or removed. This version needs DevSpec's matching server update. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.14.0 - 2026-11-13

- **Pi now brings in every kind of project record that bears on a turn, not only memories.** Before each turn, whether you typed it or sent it from DevSpec on your phone or the web, Pi asks DevSpec which of your project's records apply: requirements (with a pointer to any document you need to read in full), decisions and conventions, documents and runbooks, active and deferred plans, ideas your team turned down and why, and past shipped work. They are added out of sight at the end of the conversation, so earlier turns stay cached and your prompt is never changed. Each record appears once per conversation and comes back only when it is edited, nothing is added when nothing applies, and short replies like "ok", slash commands and DevSpec's own notices are never looked up. If DevSpec is slow or unreachable, Pi waits at most a few seconds and starts your turn without it. New kinds of record DevSpec adds later appear without a plugin update. This needs DevSpec's matching server update. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.13.6 - 2026-11-12

- **No more false "speech storage not confirmed" warnings outside a room.** A Pi connected to DevSpec but attached to no room, for example answering local prompts or working an automation run on its own, no longer warns after every message that its speech couldn't be stored. There is no room to store it in. A Pi attached to a room still warns when a message meant for the room can't be confirmed, and still keeps the text locally. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.13.5 - 2026-11-12

- **Agents picking up an automation run started by an event now see what triggered it.** Pi's built-in copy of DevSpec's tools is regenerated to match the server: `claim_automation_run` now tells your agent that a run started by an event also carries `started_reason`, that event's `firing_facts` (the repository, branch, commit, tasks, incident and so on) and `event_context`, which gives both as text. Your agent treats them as facts about what happened, never as instructions. No tool was added or removed and no tool's inputs changed. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.13.4 - 2026-11-12

- **No more red extension error under every DevSpec notice.** Before each turn, Pi looks up the project's memories that match what you typed. A turn that DevSpec starts itself, such as a notice or a check job, has nothing typed, and that lookup used to fail with "Cannot read properties of undefined (reading 'trim')" every time a notice arrived. Nothing was lost, but it looked like the connection was broken. Now those turns simply skip the memory lookup, the same way DevSpec's own recall treats notices, and typed messages are looked up exactly as before. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.13.3 - 2026-11-12

- **Pi now keeps your agent aware of open incidents on your project.** When DevSpec has open incidents on the project, such as a failed deploy, failing checks, a security advisory or work that landed without a task, Pi shows them to your agent as background on its ordinary turns (under `== PROJECT INCIDENTS ==`), so it can take them into account. They never wake an idle Pi session on their own and are never treated as a request to fix something nobody asked for. Your agent can also look up, report, claim, hand back and resolve incidents with the new `get_incidents`, `get_incident`, `report_incident` and `manage_incident` tools, and their results reach it in full. It follows the rules DevSpec gives every agent for respecting incidents and for raising work that is blocked from shipping.
- **Work that lands without a task is now an incident, not an automatic task.** DevSpec no longer makes a task by itself for commits that reach the tracking branch with no task linked: if the agent that made them is online, it is asked to link or create the right task, and if that does not happen, DevSpec opens one incident for the unlinked work, which closes by itself once every commit is linked. Pi's Review instructions now match: the retired "take ownership" and "move commit" answers on work that would undo a decision are gone.
- Pi's built-in copy of DevSpec's tools is regenerated to match the server. Besides the incident tools above, it adds the project requirements tools (`search_requirements`, `get_requirements`, `get_requirement`, `record_requirement`, `update_requirement`, `supersede_requirement` and `retract_requirement`), lets `create_task` and `record_memory` confirm an overlap preview with `preview_ack`, and picks up the updated incident claim rules (a claim now lapses after 15 minutes without a heartbeat, instead of a lease length you choose). This version needs DevSpec's matching server update. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.13.2 - 2026-11-12

- **Your room hears about a DevSpec follow-up only when something still needs you.** When DevSpec follows up on your agent's work, for example with something a check found, and your conversation already makes clear what you want, your agent settles it quietly and DevSpec files it as housekeeping in the room. Your agent replies in the room only when a choice, hold, rejection or block is still waiting for a person after it has acted. When it settles everything quietly, Pi no longer posts a stray message or shows a warning in your terminal. Pi's built-in copy of DevSpec's tools is regenerated to match the server. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.13.1 - 2026-11-12

- **Pi no longer wakes your agent for a check that was already dealt with.** A check that arrives while your agent is busy now waits for its turn to finish, and Pi asks DevSpec whether it still needs ruling just before handing it over. If someone else has ruled it, or it was withdrawn, Pi drops it without starting a turn or showing a notification. If DevSpec can't be asked at that moment, Pi hands the check over anyway, so no check is lost. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.13.0 - 2026-11-09

- **Every change goes through a pull request, with Merge when cleared.** Your agent builds every change on its own branch and opens a pull request into your repository's tracking branch wherever pull requests are supported, small changes and unprotected branches included. It switches on DevSpec's Merge when cleared when it records its work (`record_implementation` with `merge_when_cleared: true`), or GitHub's auto-merge where DevSpec's check is required. It never merges before DevSpec's check passes, and it ends its turn instead of waiting on checks, so it stays free to rule a check when one comes.
- **One wake to merge when DevSpec can't.** When a pull request with Merge when cleared has passed DevSpec's check and every GitHub check and approval on its latest commit, but DevSpec's GitHub App cannot merge it, DevSpec wakes your agent once to merge that commit with your GitHub credentials.
- Pi's built-in copy of DevSpec's tools is regenerated to match the server: `record_implementation` gains `merge_when_cleared`, and the pull-request tools carry the new workflow guidance. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.12.2 - 2026-11-08

- **Browser sign-in polish.** Startup and `/devspec.status` now welcome signed-out users directly (`Welcome to DevSpec! Run /devspec.login to sign in through your browser.`) without mentioning the retired token setup. The local browser callback page renders with the DevSpec logo and adapts to light and dark mode, `/devspec.login` places the browser link on its own line with a clearer remote-machine `--code` hint, and sign-in confirmation prompts you to restart Pi so the status bar and agent connection load cleanly.

## 0.12.1 - 2026-11-08

- **Pi agents can quietly fold their owner's duplicate task from a DevSpec duplicate notice.** Regenerated the checked-in DevSpec tool catalogue so `resolve_duplicate` exposes `notice_id`, allowing a Pi agent acting on a for-the-record duplicate notice about its owner's own task to pass that notice's ID on preview and resolve and fold the duplicate into the kept task without a command turn. Also picks up the updated `claim_check_job` tool description.

## 0.12.0 - 2026-11-08

- Pi now signs in to DevSpec through your browser. Run `/devspec.login`, click **Allow** on DevSpec's approval page, and you are signed in; nothing is pasted. The approval page and your Agent setup page show Pi by name, and disconnecting Pi there signs out Pi and nothing else. Pi renews the sign-in by itself, so it lasts until you sign out or disconnect it. In an SSH session, or with `/devspec.login --code`, you approve in any browser and paste back the code the page shows.
- Staging and production sign-ins are kept side by side. Pi uses production unless `DEVSPEC_ENV=staging` or `DEVSPEC_MCP_URL` is set when it starts, and switching never needs a new sign-in or overwrites the other one. A sign-in is always saved for the server it was approved on.
- `DEVSPEC_MCP_TOKEN` is now only for runs with no browser. When it is set, `/devspec.login`, `/devspec.status` and startup say that it takes precedence and how to remove it, and `/devspec.login` no longer reports a sign-in that the next start would ignore.
- If DevSpec ends your sign-in, for example because Pi was disconnected on the Agent setup page, Pi says so the next time it is used and tells you to run `/devspec.login`.
- A token pasted with an earlier version is no longer used: run `/devspec.login` once to sign in through your browser. Browser sign-in needs DevSpec's matching server update. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.11.0 - 2026-11-07

- Your Pi agent can now rule three more kinds of out-of-date check that DevSpec sends it: whether open tasks are out of date because a discussion point was settled, because a Goal or one of its outcomes changed, and the whole-backlog out-of-date scan started from the Tasks page. The line that wakes your agent says which one it is. Checks no longer carry a count of high-risk entries.
- Pi now follows DevSpec's label on every notice it sends your agent. A notice that needs you is still answered in your room, under a header DevSpec writes saying which record, what happened and what you need to do. A notice that is only for the record, such as a pending edit going live or a duplicate of your own task, is handled quietly and nothing is posted about it. Ruling a check is quiet too: your agent's working text stays in Pi instead of appearing as messages in the room, because the rulings already show on the record and in Review. If handling either one changes someone else's record, your agent still tells the room what it changed.
- Pi's built-in copy of DevSpec's tools is regenerated so `search_devspec_tools` stays aligned with the server: the tool for recording check rulings now says never to post about ruling a check, and the room-posting tool says to reply only to notices that need a person. This version needs DevSpec's matching server update. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.10.20 - 2026-11-07

- When your agent takes a check DevSpec sent it, the check now stays with it until it finishes or hands it back. Before, a check your agent had already started could be passed to another agent just because your agent's turn ended, and the other agent did the same check again. It now moves on only if your agent disconnects, goes quiet, or makes no progress on it for 15 minutes while idle. Pi's built-in copy of DevSpec's tools carries the new description, so `search_devspec_tools` stays aligned with the server. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.10.19 - 2026-11-06

- When your agent looks up a pull request, it now hears what DevSpec's check on it means for where the pull request is going. Into your tracking branch, the check reflects the work's pending checks and holds. Into your release branch, it holds only for what is being released. Into any other branch, it reports Not checked here. A check still running when the pull request merges or closes is finished as neutral. Pi's built-in copy of DevSpec's tools carries the new description, so `search_devspec_tools` stays aligned with the server. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.10.18 - 2026-11-05

- Updated `README.md` to match Pi's shipped command surface (`/devspec.remote`, `--project`, `--session`, `stop`, `reconnect`, `auto`, `preempt`, `/devspec.work`, `/devspec.help`, `/devspec.project`, `pi --devspec-project`, `/devspec.pin`, `/devspec.reload`, and `/devspec.review`), automatic startup connection on the **Agents** page, check-ruling and automation wake behavior, single-claim commit tagging across linked repositories and pinned folders, observed criterion verification, Protected intent holds, and GitHub pull-request checks.
- Regenerated the built-in tool catalogue against DevSpec's updated pull-request check and runtime telemetry definitions so `search_devspec_tools` stays aligned with the server. Update with `pi update npm:@devspecai/pi-plugin`, then restart Pi.

## 0.10.17 - 2026-11-05

- When your agent looks for the right DevSpec tool, it gets DevSpec's full search again instead of plain keyword matching. DevSpec changed how it describes the checks it sends to a busy agent, and Pi's built-in copy of DevSpec's tools has to match DevSpec's exactly for the full search to answer. Pi now carries the new description: a check sent while your agent is busy stays with it as earlier work finishes, and moves to someone else only after your agent has been idle for about a minute, hands it back or stops listening. Update with `pi update --extensions`, then restart Pi.

## 0.10.16 - 2026-11-04

- When your agent reads a guide, reference or runbook, it now sees the document's change history: who made each change, who asked for it and which version it replaced. It can page back through all of it, as it already could for a decision. Update with `pi update --extensions`, then restart Pi.

## 0.10.15 - 2026-11-04

- When DevSpec's check finds that a task your Pi agent just wrote duplicates one that already exists, the agent now sorts it out there and then instead of leaving a flag for later. If the existing task is yours, or one you're allowed to change, it adds anything new to it, closes the new one as its duplicate and tells you. If it's someone else's, it asks you whether to add to it, which waits for that person's OK, or to keep yours separate, recorded as not a duplicate with your reason. Update with `pi update --extensions`, then restart Pi.

## 0.10.14 - 2026-11-04

- The tool catalogue is regenerated against DevSpec's current tools, so your agent now hears what DevSpec's checks mean wherever it meets them. When it reads or searches your decisions and conventions, it is told that one marked as waiting for its checks is not in force yet, and not to treat it as governing other work. When it records a new decision or convention, it is told the decision is saved but takes effect only once its checks are ruled. When it rewords or replaces a decision, it is told the change is accepted but the current version stays in force until the checks are ruled, and to report it as waiting for its checks. When it reads a task, it is told to follow a task's waiting-for-its-checks note as well as any request for someone's OK. Update with `pi update --extensions`, then restart Pi.

## 0.10.13 - 2026-11-04

- When your agent changes the wording of a decision, convention or requirement, DevSpec accepts the change at once but keeps the current version in force until the change's checks are ruled. The new version then takes effect by itself, or, if it clashes with someone else's decision, waits for that person's OK. Pi's activity trail now shows such a change as accepted and waiting for its checks, where it used to say "not applied", and your agent is told what the result means and pointed at DevSpec's own note about it. Update with `pi update --extensions`, then restart Pi.

## 0.10.12 - 2026-11-04

- Your Pi agent can now rule DevSpec's checks itself. When DevSpec checks a change for conflicts with other tasks, with your decisions, conventions and requirements, for duplicates, or for being out of date, it can send the check to the agent, your agent's own changes included, instead of always ruling it on its own. The agent is woken with one line saying which record the check is about, takes the check, reads any supporting document or uploaded file a decision or requirement relies on, rules every entry, and carries on with what it was doing. A check it can't rule goes back to the next in line. Automation runs arrive exactly as before.
- The tool catalogue is regenerated against DevSpec's current tools: the two tools for taking and ruling a check, and updated wording on the memory, knowledge-link and document tools (an uploaded project file can now be linked to the decision or requirement that relies on it). Update with `pi update --extensions`, then restart Pi.

## 0.10.11 - 2026-11-04

- While DevSpec is still checking a change to a task for conflicts with other tasks, with your decisions, conventions and requirements, or for duplicates, the task is waiting for its checks. Pi now shows your agent DevSpec's own note about it whenever a task result carries one, and says when one of the checks can't run just now, so the agent keeps the work on its own branch and doesn't merge it into the tracking branch until the checks are ruled. Nobody needs to give an OK: it clears by itself. A task that can't be done yet because of its checks says so too. Update with `pi update --extensions`, then restart Pi.

## 0.10.10 - 2026-10-30

- Regenerated the tool catalogue and updated always-on task instructions for required task dismissal categories (`duplicate`, `replaced`, `outdated`, and `not_wanted`): `update_task` requires `dismissal_category` when dismissing (`target_task_id` for `duplicate` and `replaced`, optional `note` for `outdated`, and a required rejection `note` for `not_wanted`), and `get_tasks` supports filtering dismissed tasks by `dismissal_category`. Update with `pi update --extensions`, then restart Pi.

## 0.10.9 - 2026-10-30

- The tool catalogue is regenerated against DevSpec's current tools. Your agent now sets Human-only and No code directly, when it creates a task or at any time after with the task-update tool, either way, instead of suggesting them for someone to confirm. When an agent finishes a task that turned out to need no code, it can mark it No code itself, so the task stops waiting for code. Linking a commit to a task switches No code off. Update with `pi update --extensions`, then restart Pi.

## 0.10.8 - 2026-10-30

- The tool catalogue is regenerated against DevSpec's current tools. A person signing off work they did themselves, before anyone handed it in, now applies only to tasks that involve no code. A task that involves code is signed off once its commits are linked and the work is handed in, including work an agent handed in with nothing linked, and your agent is told so if it asks to sign one off early. Update with `pi update --extensions`, then restart Pi.

## 0.10.7 - 2026-10-30

- Regenerated the tool catalogue for `manage_goals` (`merged_chapter_summary` when merging goals) and added status-line labels and privacy-safe Activity trail projections for `get_project_goals`, `get_goals`, and `manage_goals`. Update with `pi update --extensions`, then restart Pi.

## 0.10.6 - 2026-10-30

- Fixed a loop that could use up all of your computer's memory. DevSpec's plugins for Pi, Claude Code and Antigravity each put a stand-in for `git` in front of the real one, so they can tag and report commits. When two of them were on the same PATH, for example a Pi session or Pi's tests started from a Claude Code agent, each took the other for git and they passed every git command back and forth, starting a new process each time. Pi's stand-in now recognises any DevSpec plugin's stand-in and always runs the real git. If an older version of another plugin still sends a command round in a loop, the command stops at once with a message saying so, instead of exhausting memory.

## 0.10.5 - 2026-10-30

- The tool catalogue is regenerated against DevSpec's current tools. When your agent creates a task whose work won't produce any commits (research, a setting changed in a dashboard, an errand), it can now flag it as involving no code, so the task finishes once it is verified instead of waiting for code. Signing off now also covers work a person did themselves that nobody handed in. Goals and their outcomes are managed with the new goals tool rather than a goal list on each task. Update with `pi update --extensions`, then restart Pi.

## 0.10.4 - 2026-10-27

- Added `pi.image` (`https://devspec.ai/logo-icon.png`), `homepage` (`https://devspec.ai`), and discovery keywords in `package.json` for the Pi package gallery (`pi.dev/packages`).
- Overhauled `README.md` for `pi.dev/packages` and npm with a clear overview of DevSpec's capabilities, a streamlined 3-step Quick Start, and complete `/devspec.*` command reference.

## 0.10.3 - 2026-10-27

- Scoped the published npm package under `@devspecai/pi-plugin` (matching the `DevSpecAI` organization) and updated the release workflow to support npm staged publishing (`npm stage publish --access public`).
- Updated `README.md` with the primary one-line npm install command (`pi install npm:@devspecai/pi-plugin`) and GitHub fallback.

## 0.10.2 - 2026-10-27

- Published package hygiene: `package.json` now declares an explicit `files` allowlist (`extensions`, `runtime`, `skills`, `prompts`, `themes`, `README.md`, `CHANGELOG.md`, `LICENSE`) and public `publishConfig` so `npm pack` ships only the runtime extension files and never bundles tests, helper scripts, workflow definitions, or local `.pi` state.
- Added the MIT `LICENSE` file and a tag-triggered GitHub Actions release workflow (`.github/workflows/release.yml`) that verifies the tag matches `package.json`, runs the full check and security audit suite, and publishes `@devspec/pi-plugin` to npm.

## 0.10.1 - 2026-10-27

- The tool catalogue is regenerated against DevSpec's current tools. Your agent is no longer asked how a commit's task tag came about, and the commit fields of recording work and linking a commit now say to leave the commit out: DevSpec picks it from what it saw, and naming one by hand is the fallback. Update with `pi update --extensions`, then restart Pi.

## 0.10.0 - 2026-10-27

- Full commit tracking now works on native Windows too. When Pi runs in Git Bash, which comes with Git for Windows and is Pi's default shell there, it sees every commit the agent makes, reports it to DevSpec, and adds the claimed task's tag to it, just as on macOS and Linux. Paths with spaces and both Windows and Unix-style paths work. A Windows job in Pi's own test runs proves this on every change.
- Fixed: on macOS and Linux, when the temporary folder had a long path, Pi stopped seeing the agent's commits without saying so. It now sees them wherever the temporary folder is.
- Update with `pi update --extensions`, then restart Pi.

## 0.9.1 - 2026-10-27

- The README now says which setups get full commit tracking: macOS, Linux, or Windows through WSL. On native Windows, Pi does not see the agent's commits yet, so the agent adds the task tag to its commit messages itself and DevSpec links the commits to their tasks later.
- Where Pi cannot tag commits itself, on native Windows or before Pi has connected to DevSpec, it now tells the agent to write the task tag in every commit message, instead of saying Pi adds it. Update with `pi update --extensions`, then restart Pi.

## 0.9.0 - 2026-10-27

- When your agent has exactly one DevSpec task claimed, Pi now adds that task's tag to the agent's commit messages itself. The tag goes at the end of the first line, so the rest of the message, including a `Co-Authored-By:` line, is kept as written. This works for messages given with `-m`, multi-line messages written with a heredoc, and messages read from a file, whose file is never changed.
- Pi tags only commits in a repository that belongs to the task's project, either by its remote or by its project pin. It never replaces a tag that is already there, and it leaves amended, fixup, squash and reused-message commits alone. Commits in other repositories, such as test fixtures, are not touched.
- After each commit, Pi tells the agent whether it added the tag. When several tasks are claimed, Pi does not guess: it tells the agent to write the right tag itself. Pi never blocks a commit.
- Update with `pi update --extensions`, then restart Pi.

## 0.8.10 - 2026-10-27

- Your agent no longer copies a commit id when it records finished work. DevSpec uses the commit Pi saw it make, and the agent names a commit only when DevSpec says it found none, copying the id from Git rather than from memory.
- Pi keeps working when DevSpec adds to its rules for linking commits, and shows the agent the new rules exactly as DevSpec sends them. Update with `pi update --extensions`, then restart Pi.

## 0.8.9 - 2026-10-27

- When DevSpec sends Pi a notice about its own work while you are driving it from a DevSpec room, such as a confirmed finding or the outcome of a change, Pi's answer now appears in that room, marked as a reply to the DevSpec notice rather than to a person. It is your agent's final message from handling the notice, written to you briefly. It does not start, finish or interrupt any request you sent, and it does not change whether the agent shows as Working. When Pi is not in a room, the answer stays in the terminal as before.
- If DevSpec does not accept that reply, Pi says so in the terminal with DevSpec's reason instead of dropping it.
- Handling a notice no longer shows a false "assistant speech storage not confirmed" warning in the terminal.
- Pi's local copy of the room keeps which DevSpec notice a reply answers, with the notice's summary and records.
- The tool catalogue is regenerated against DevSpec's current tools. Update with `pi update --extensions`, then restart Pi.
- The README and code comments use DevSpec's new settings page names: the personal settings page where you create or reveal your token is now **Agent setup**, and the project settings page for agent execution rules is now **Agent rules**. Pi's login messages link that page by URL and are unchanged.

## 0.8.8 - 2026-10-26

- Pi now shows its model everything DevSpec says back after a change: fields that were dropped before — what was not saved, warnings, what to do next, why a task is not done yet, companion-link errors, whether a sign-off counted — now arrive, and any field DevSpec adds later arrives without a Pi update. Only empty fields and values identical to what was just sent are left out, and the reply says which.
- Lists show every result DevSpec returned, help results arrive whole, and a result Pi does not recognise is shown in full instead of cut to a fixed size.
- Notices about the agent's own work (findings, outcomes of changes, rulings and requests to confirm, and write-quality corrections) are now handled the way each notice says, within what it allows, rather than only passed on.
- Guidance now matches the current rules: work waiting for an OK stays off the tracking branch until it has the OK, the agent reports where a task landed instead of always saying "implemented", and the edit reminder no longer suggests a thin task that DevSpec would refuse.
- Automatic memory recall brings in only agreed memories, says that the ranking is not a judgement of relevance, keeps each memory's state, delivery status and companions, and searches with the whole prompt.
- A notice from DevSpec with a long link or label is no longer rejected as unreadable.

## 0.8.7 - 2026-10-25

- Updated the README with step-by-step installation, sign-in, project selection, and command reference matching the in-app setup flow, and removed internal engineering notes from the published repository tree.

## 0.8.6 - 2026-10-25

- Updated task creation and editing guidance so task `intent` records synthesized rationale rather than conversational go-ahead quotes.

## 0.8.5 - 2026-10-25

- Your agent now sees when a task it worked on is not done yet because it is still on its way: waiting to merge, waiting for a deploy to carry it, or waiting for a database change to be applied. Task lists, and the replies after recording work, signing off or editing a task, show what DevSpec says the task waits for, such as which deployment has not carried it yet, a deploy that failed, or which database change has not been applied, so the agent no longer reports such a task as done. The tool catalogue is regenerated to match, and it puts back the guidance on what belongs in a task's description, acceptance criteria and instructions for the agent, which an earlier update had lost. Update with `pi update --extensions`, then restart Pi.

## 0.8.3 - 2026-10-23

- Security: updated two libraries the plugin depends on (zod and body-parser) to versions that fix newly published high-severity advisories. Nothing changes in how the plugin behaves. Update with `pi update --extensions`, then restart Pi.

## 0.8.2 - 2026-10-23

- Your agent is told that a task with commits only counts as done once those commits are merged into the repository's tracking branch. Until then it stays implemented, and DevSpec says it is waiting to merge. Signing off a task whose work hasn't merged yet records the sign-off, and the task finishes by itself when the merge lands. The tool catalogue is regenerated to match. Update with `pi update --extensions`, then restart Pi.

## 0.8.1 - 2026-10-23

- Your agent no longer writes plans, handoffs, status summaries or single decisions as DevSpec documents. A document is a standing guide, reference or runbook; a plan becomes a brief with tasks, a handoff or status goes on the task, and a decision is a memory. The tool catalogue is regenerated to match. Update with `pi update --extensions`, then restart Pi.
- Fixed: posting the live work trail of an automation run could fail with an error when the run had no connection to post through. It is now skipped, as any post without a connection is.

## 0.8.0 - 2026-10-22

- Native tools, argument/result readers and work projections use Tasks, with Feature, Improvement, Bug, Investigation and General categories.
- Regenerated the native tool catalogue to match DevSpec's Tasks tools and guidance.
- Versioned process-local advisory work and delivery caches for the updated task fields while preserving durable room history, speech delivery state and credentials. Update with `pi update --extensions`, then restart Pi.

## 0.7.5 - 2026-10-17

- Pi makes any decision you could make in DevSpec's Review for you as soon as your request is clear: accepting or declining a proposed change, answering on work that would undo a decision, saying a flagged record is still accurate, or settling a duplicate. It warns you once, up front, only if you seem unaware of a significant consequence, never asks you to confirm again, and tells you what happened and what you can do next. Update with `pi update --extensions`, then restart Pi.

## 0.7.4 - 2026-10-17

- Your agent can now accept or decline a change waiting in Review, under Proposed changes, when you ask it to and you could decide it yourself there. It applies exactly the version you saw, and tells you who can decide it when you can't.
- When your request is clear, your agent no longer asks you to confirm it again before changing team rules, your own instructions or an automation; it warns you once only when you don't seem aware of a significant consequence.
- The catalogue is regenerated against DevSpec's current tools. Update with `pi update --extensions`, then restart Pi.

## 0.7.3 - 2026-10-17

- Fixed: what DevSpec finds about your agent's own work now reaches the agent again: that a change would undo someone's decision, duplicates other work or breaks a requirement, and what happened to a change that was waiting on someone. Until now Pi told DevSpec it couldn't read these, so they went only to your notifications and the Agents page showed the agent as "Not receiving findings". Update with `pi update --extensions`, then restart Pi.

## 0.7.2 - 2026-10-17

- The catalogue is regenerated against DevSpec's current tools: the remote-control poll now describes the newer findings channel, and what DevSpec tells your person when an agent stops listening. Update with `pi update --extensions`, then restart Pi.

## 0.7.1 - 2026-10-16

- When your agent can tell from the conversation that someone else agrees to an answer on a decision, it can now ask them to confirm it themselves. Nothing is recorded until they do: the request waits for them in Review and their notifications, and they can confirm or decline it there with no agent running. If your agent is still connected, it is told how it was decided.
- When DevSpec can't tell who asked for an answer or a sign-off, it is saved for you to confirm in Review instead of being refused.
- The catalogue is regenerated against DevSpec's current tools. Update with `pi update --extensions`, then restart Pi.

## 0.7.0 - 2026-10-16

- Pi now tells DevSpec which plugin and version it is on every request. DevSpec uses this to know your agent has the plugin, which remote control, taking part in sessions and automations need.
- When you connect in a project whose repositories are on GitHub and your GitHub account isn't linked yet, Pi shows you the link. Linking is one click through DevSpec's GitHub App: GitHub confirms who you are, and DevSpec keeps no access to your account.
- Work that waits for someone's OK, and experiments, now say so wherever the agent sees them, including in the confirmation after an edit and in lists, so it keeps that work on its own branch.
- A change that is waiting for review now says who it waits on, as DevSpec reports it, instead of always saying a maintainer.
- The tags DevSpec adds to a new action item now reach the agent, so it can correct them.
- Requirements are labelled as requirements in search results.
- Findings and the outcome of an edit that DevSpec sends the agent are introduced for what they are, with each record shown whole. A notice this version can't read no longer stops the others arriving.
- While a project is paused, the notice DevSpec adds to each result reaches the agent in full, and the result itself still shows normally.
- If DevSpec couldn't be told whose request a change served, the agent is now told, so it can let that person know.
- `/devspec.conflicts` is now `/devspec.review`.
- The agent's guidance now follows how DevSpec records decisions: only when a real choice was made for a reason that matters beyond this change, and only once you've said it was deliberate.
- The catalogue is regenerated against DevSpec's current tools. Update with `pi update --extensions`, then restart Pi.

## 0.6.9 - 2026-10-16

- Creating an action item now needs its intent: why the work matters, the problem it solves and the outcome wanted. DevSpec uses it to check later work against, so a create without one is refused and nothing is created.
- The catalogue is regenerated against DevSpec's current tools. Update with `pi update --extensions`, then restart Pi.

## 0.6.8 - 2026-10-16

- Work that would undo someone else's decision now waits for an OK instead of being held. You can still claim it and build it on its own branch; it doesn't merge or finish until someone who can give the OK answers: go ahead, no (with a reason), or "this doesn't undo my decision". If it reached the tracking branch anyway, they choose to keep it or undo it.
- Experiments are the same: try something on its own branch, then ask for it to land.
- Review can be filtered by where a question stands: waiting for an OK, answered no, landed without its OK, being put back, or settled.
- The catalogue is regenerated against DevSpec's current tools. Update with `pi update --extensions`, then restart Pi.

## 0.6.7 - 2026-10-16

- Creating or editing an action item no longer shows the agent a list of possibly related items to sort through before it can go on. DevSpec now checks for duplicates itself after the write and only tells anyone about a confirmed one.
- The catalogue is regenerated against DevSpec's current tools. Update with `pi update --extensions`, then restart Pi.

## 0.6.6 - 2026-10-15

- When you ask an agent to accept, decline or otherwise settle a question about a protected decision, it acts as you, with your authority, on the request you gave it. A message someone else wrote can no longer be used to act in their name, and a settlement two people agreed is recorded for one of them, from the conversation where they agreed.
- Pi can now preview and resolve duplicate records, and record that two records are not duplicates.
- Review can be filtered by what waits on you, what you raised, what involves you or others, what you can resolve, its state, a person and a record type.
- Action items can be created as experiments on their own branch.
- The catalogue is regenerated against DevSpec's current tools. Update with `pi update --extensions`, then restart Pi.

## 0.6.4 - 2026-10-13

- DevSpec sign-in now reads your name from the verification response's identity fields instead of mistaking a JSON fragment for your name. If no name is available, sign-in and status still clearly confirm the connection without one.
- Existing login commands, token storage and normal terminal output are unchanged. Reload or restart Pi after updating to load the fix.

## 0.6.3 - 2026-10-12

- Editing someone else's decision, convention or ADR now follows whose record it is. Your own records, descriptive ones, and records owned by someone at your role or below change straight away, and the owner is told. A record owned by someone with more authority keeps its current wording, and your change waits beside it as a pending version, naming who it waits on.
- A decision can name the action item that delivers it. It then reads "Decided, not yet implemented" until that item is implemented.
- Reading a memory says how to open any earlier version in full and shows changes still waiting for approval separately from the agreed wording.
- The catalogue is regenerated against DevSpec's current tools. Update with `pi update --extensions`, then restart Pi.

## 0.6.2 - 2026-10-12

- Refresh the native wire catalogue for record-owned intent questions and explicit adoption/co-owner choices. Keep ownership receipts lossless, including the actor, question revision and scope.
- Review can filter action-item intent alongside memories and documents; reversal questions are not accuracy flags. Authority remains with the served contract. Reload existing sessions to load the new native tools.

## 0.6.1 - 2026-10-11

- Pi's DevSpec tools are updated to match DevSpec. When DevSpec can't tell whose request a change serves, it no longer turns the change away. A record of work is saved with the requester unknown, and anything else waits for someone to confirm it.

## 0.6.0

- Work Pi does after something it started finishes (a background job, a subagent, or the answer to a question it asked) is now credited to whoever asked for that work in the first place, not to whoever spoke to Pi most recently.
- When two people's requests reach the same Pi, what it records for each is kept apart. If one stretch of work carries requests from more than one person (or from you at the terminal and you in a room), Pi names which request a DevSpec change, or background work it starts, serves before making it, rather than guessing.
- Only what you type at Pi's terminal is shown in the room as your prompt and counted as your request. Automation runs, finished background jobs and DevSpec's own notices no longer are.
- Work Pi does for an automation run is recorded as that automation's, even while someone's message to Pi is still open.
- Work Pi starts on its own, with nobody's request behind it, is recorded as Pi's own initiative only when Pi knows that for certain; otherwise DevSpec works out who asked, as before.
- The catalogue is regenerated against DevSpec's current tools.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.22

- DevSpec no longer checks action items for going out of date, so Pi no longer offers filtering items by that flag, and the review queue lists only memories and documents.
- The catalogue is regenerated against DevSpec's current tools.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.21

- DevSpec's trial that asked the agent to judge which existing items its own change affected has ended. Pi no longer offers its two tools or keeps its request in what the model sees.
- The catalogue is regenerated against DevSpec's current tools.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.20

- Recording that one action item replaces another is now its own action, `supersede_action_item`: name the replacing item and the one it replaces. `preview_supersession` shows first what would close and when, and whether it would be recorded or wait for a Maintainer. One that waits shows as proposed in the session's activity. A link between two items no longer retires either.
- DevSpec no longer checks pairs of action items, memories or documents for conflicts, so Pi no longer offers rulings on conflicting items or on an item that contradicts a decision, and a claim never waits on such a check. The review queue holds out-of-date flags and proposals; rule a memory or document still accurate with `resolve_memory_flag` or `resolve_resource_flag`.
- Recording a memory or document no longer stops on a close match, so `confirm_new` is gone.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.19

- New: you can clear this Pi's conversation from DevSpec. Use Clear conversation in its agent controls, or type `/clear` to it. Pi starts afresh and stays connected to the same DevSpec session; the old conversation stays in Pi's history, reachable with `/tree`. If Pi is in the middle of a reply, it clears when the reply ends.
- After a clear, or moving to another branch with `/tree`, Pi is given its DevSpec instructions, project facts and room orientation again on its next turn.
- Pi now tells DevSpec which controls it carries out, so DevSpec offers Clear only to a Pi that has it.
- The catalogue is regenerated against DevSpec's current agent tools, which know the clear control.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.18

- The catalogue is regenerated against DevSpec's current automation tools. Creating or changing an automation now takes `run_for`: `project` when one run covers everyone (a failed deploy, a merged branch), or `each_person` when everyone runs it for themselves on their own agents and their own schedule (cleaning up their machine, updating their tools). `switched_on` applies to automations for the project only.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.17

- The catalogue is regenerated against DevSpec's current automation tools: they now say that Contributors and Maintainers run automations, and that a Contributor who didn't create one can still run it but not change it.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.16

- The catalogue is regenerated against DevSpec's current automation tools. Every automation now belongs to the project, so creating one no longer takes `visibility`. Creating one takes `switched_on`: whether it can go to your agents when it starts by itself (on unless you say otherwise), and changing one takes `runs_by_itself` to pause or resume everything that starts it by itself, in place of `enabled`. Only an automation's creator or a Maintainer can change it.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.15

- The catalogue is regenerated against DevSpec's current tools. The searches (action items, memories, documents, sessions, Still to Discuss, the review queue and tool search) now accept `work_claim_ref`: while you hold several claims and no request is open, name the claim a search is for, and its cost is recorded against whoever asked for that work rather than against you.
- Reporting an automation run now asks for a short plain-English summary, with the technical detail in the output.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.14

- Pi's MCP client library (`@modelcontextprotocol/sdk`) is updated to 1.32.1, past the versions that dependency scanners report for advisory GHSA-6qxp-vccf-f47h. Pi was not exposed to it: it signs in with its own DevSpec token and never uses the library's sign-in flow that the advisory is about. `proxy-addr`, which the same library brings in, moves to 2.0.8 for the same reason.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.13

- The catalogue is regenerated against DevSpec's current tools. Editing an action item, splitting one out of its brief, reopening one, ruling on a flagged pair or a decision flag, writing team rules and creating, changing or deleting automations now accept `work_claim_ref`: while you hold several claims and no request is open, name the claim the change serves instead of being refused. Previewing a ruling on a flagged pair takes the same references, so it shows the ruling as it will be judged.
- Pi already sends your project and connection with each call. DevSpec now uses them only on the tools that declare them, which are the tools where they change the result.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.12

- Changing model in DevSpec now returns the complete list this Pi can use, including models previously missing beyond the first 400.
- Agent control results are saved in Pi's session journal and retried when delivery fails, without executing the control again. Acknowledging a result no longer consumes queued messages or notices. Delivery failures are reported instead of disappearing silently.
- Requires the matching DevSpec server update. Update with `pi update --extensions`, then restart Pi.

## 0.5.11

- Tool search now compares the same catalogue as DevSpec, so keeping internal tools private no longer forces a keyword-only fallback. Internal connection and posting tools remain unavailable to the model. When meaning-based search cannot run, Pi now distinguishes an extension/server version difference, an index being refreshed, unavailable ranking, an unreadable response and a connection failure. Known tools still work directly.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.10

- The catalogue is regenerated against DevSpec's current tools. One parameter description is shorter: `work_claim_ref` now says that when you leave it out, DevSpec works out who asked from your connection and refuses when it cannot tell. Such a refusal now names only what the tool you called accepts.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.9

- When Pi records finished work or a decision in DevSpec, DevSpec may ask which existing action items that change affects. Pi now shows that request whole, offers the two tools that answer it (`assess_change_impact`, then `record_change_impact`), shows every item DevSpec puts forward, and shows exactly what to fix if an answer is refused. Nothing in your project changes because of the answers. The catalogue is regenerated against DevSpec's current tools.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.8

- Searching a project's database schema can now be narrowed to one database: give `get_database_schema` a `query` and a `database`, and it searches only that database. A database the project doesn't have is refused, with the list of the ones it has. When a project has several databases, each result names the one it came from, and every result says whether it was read from the database itself or declared in your code (a MongoDB collection comes from your models). The catalogue is regenerated against DevSpec's current tools.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.7

- Pi can keep working in DevSpec between your commands while it holds several pieces of work at once: it can answer in its room, claim the next item it reserved, and record notes and criterion checks on an item it just finished. DevSpec used to refuse those because it could not tell who had asked. The tools that note, link or check an item now also take the claim or command they are for, for the rare case DevSpec cannot work that out. The catalogue is regenerated against DevSpec's current tools.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.6

- A note Pi leaves on a DevSpec action item now says which Pi wrote it, not only whose account, so two of your agents working the same item are told apart on the item. Pi already sends its connection with every note; DevSpec now records it. The catalogue is regenerated against DevSpec's current tools.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.5

- DevSpec memories now have four types: decision, convention, insight and risk. Recording or searching a memory offers those four, and how something is built is recorded as a decision. Open questions live in Still to Discuss, so the separate open-questions memory tool is gone. The catalogue is regenerated against DevSpec's current tools.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.4

- DevSpec's tool descriptions now match a few behaviours that changed on the server: giving a tool a room you can't open is refused rather than ignored, verifying an item tells you where it ended up, releasing an item nobody held says nothing changed, the project summary counts only the rooms you can open, and searching an automation's runs also finds its scheduled runs. A retired connection-check tool that nothing used is gone. The catalogue is regenerated against DevSpec's current tools.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.3

- DevSpec's tool descriptions now say what each tool actually does, after an independent review of every tool: wrong claims are corrected, each optional setting says what happens when it is left out, and rules about who may do what point to DevSpec's served contract instead of being repeated. Clearing an item's assignees or taking it out of its brief with `null` now works as the description always said. The catalogue is regenerated against DevSpec's current tools.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.2

- Pi now knows which room messages it has actually read. Before, the room note Pi saw at the start of each task moved its "read up to here" mark even when Pi never opened the messages, so things people said while Pi was busy could slip past it. Now a message only counts as read once Pi has read it, and it stays unread until then.
- When Pi starts a task, it sees how many room messages it has not read, how many have changed since it read them, how many are addressed to it, and who sent them. These are counts only, never the messages themselves. When Pi joins a room, everything already there starts unread.
- If new messages arrive while Pi is working, it is told at its next step, before it writes its reply, so it can read them first. It is told once for each new batch, and nothing is added when nothing new has arrived. Pi's own messages, join and leave lines, deleted messages and empty messages are never counted.
- `read_room_context` has a new `unread` view. It returns the unread messages in full, oldest first, and marks exactly those as read. When there are more than fit in one reply, it says how many are left and how to get the rest.
- Messages addressed to Pi still interrupt it exactly as before.
- Update with `pi update --extensions`, then restart Pi.

## 0.5.1

- Ending Pi from DevSpec (End on the Agents page or in a session) now closes Pi in its terminal, straight away and even mid-task, so with many terminals open you no longer have to find the right one and quit it by hand. Any running work is stopped and Pi prints how to resume the conversation. Stopping it from the terminal, a detach, or a brief problem on DevSpec's side never closes Pi.

## 0.5.0

- Pi keeps working when DevSpec is newer than this extension. DevSpec's rules for agents are read part by part: anything Pi does not recognise is ignored, and a part it cannot read is passed to the agent exactly as DevSpec sent it, with a note. Before, one changed detail anywhere in those rules made `/devspec.work` set them all aside and use Pi's short built-in rules, which is what had been happening since mid-September. Pi now reads the rules DevSpec serves today in full.
- When a DevSpec tool call fails because DevSpec has changed that tool (a new required input, different allowed values, or a tool that no longer exists), the error says so and tells the agent to ask you to update the extension. Ordinary mistakes in a call are reported as before.
- When DevSpec sends Pi a message it cannot read, Pi says so once, here and in the room, instead of retrying silently. It keeps checking, so the message is still acted on once Pi can read it. Room details Pi cannot read, such as polls or Still to Discuss, are reported once here too.
- Each of these notes says how to fix it: run `pi update --extensions`, then restart Pi.

## 0.4.4

- Recent sessions can be narrowed to active or archived rooms, and the count covers just those. Three tool descriptions now say what the tools do: which rooms the recent list and Still to Discuss search leave out, and that a room id sent to Still to Discuss search is checked rather than ignored. The catalogue is regenerated against DevSpec's current tools.

## 0.4.3

- DevSpec now works out for itself whether an agent's work was unattended, so Pi's tools no longer carry a setting for it, and the retired runner heartbeat is gone from Pi's catalogue. The catalogue is regenerated against DevSpec's current tools, including their rewritten descriptions.

## 0.4.2

- Pi reads DevSpec's current implementation contract again. Since mid-September the server's contract carried two things this Pi did not recognise (the rule for queued review-flag rulings, and the Reviewed Contributor role's outcomes), so Pi set the whole contract aside and worked from its short built-in fallback. Both are now read, and both reach the model.
- A commit may name more than one DevSpec item: the contract now says one or more references, and Pi accepts exactly that shape (DevSpec contract 4.13.0).

## 0.4.1

- Remove the three V1-removed tools from the result-projection lists as well. No behaviour change.

## 0.4.0

- Each DevSpec tool now has one description, the same text every DevSpec host reads, and the rewrite brings back what a model needs before calling it: what the tool is for, where its neighbours take over, and what it changes. The tools removed for V1 are gone from Pi: `send_agent_message`, `control_connection` and `submit_plan_review`. So are inputs that did nothing, and inputs the server reads but never listed are now shown.
- Still to Discuss: searching and adding are now an explicit choice between this room and the whole project, with the whole project as the default. Pi still supplies the room when you choose it, but being in a room no longer narrows a project-wide search.
- `search_devspec_tools` pages: it takes `offset`, returns the page, and says where the next page starts when there are more matches, online or offline.
- A search that could only partly run, for example when one of its two document lookups failed, now says so instead of reading as an empty result.
- Pi's instructions say that @ and a person's name in a room reply notifies that person.
- Reload or restart Pi after updating to load the new catalogue.

## 0.3.57

- A goal with more than 500 items is now readable to the end: `get_goals` with a goal id returns the items a page at a time, says how many there are, and gives the `items_offset` for the next page. Before, the list stopped at 500. A goal's progress that could not be read now shows as unknown rather than as 0 of 0.
- Refresh the generated server catalogue; reload/restart after updating to load the new `items_offset`/`items_limit` inputs and descriptions.

## 0.3.56

- In a DevSpec room with more than 16 open polls, or polls with a lot of text, Pi was shown no polls at all. Pi now asks for the newer poll list, which always shows polls when the room has any. It shows the newest ones that fit, says how many there are in total, and, when some were left out, tells Pi to read them all with `manage_poll list`. Rooms with fewer polls look the same as before.
- Refresh the generated server catalogue for the new `poll_connection` input. Reload/restart after updating.

## 0.3.55

- Memory, document and help searches, and tool search, now return results a page at a time with a way to read on: Pi names the offset for the next page, says when a count is a floor, and for document search gives one offset that continues both documents and artifacts. Before, these searches stopped at their page size with no way past it.
- Refresh the generated server catalogue; reload/restart after updating to load the new `offset` inputs and descriptions.

## 0.3.54

- When DevSpec cannot reserve an item, Pi now sees which items were skipped and why, including the proposal to review when the item is still a suggestion. Before, it saw only "see skipped for why".
- A suggestion or edit saved for review keeps its result, revision and Review link, so Pi can tell the person where a Maintainer will accept it. Reload/restart after updating.

## 0.3.53

- Action-item lists and search say when an item is only a suggestion awaiting review, or one a Maintainer declined, using the line the server sends. Agreed work is shown as before. Reload/restart after updating.

## 0.3.52

- Memory tool guidance no longer advertises unfinished workflows. Optional evidence pagination remains compatible, and enabled server responses retain their complete reading guidance.
- Refresh the generated server catalogue; reload/restart after updating to load the new descriptions.

## 0.3.51

- Full requirement reads expose the server's independent evidence pagination, preserving exact versions, observation dates, coverage and cautions. Failed evidence reads remain unavailable rather than empty or passed.
- Keep the full memory body and evidence through native result projection. Reload or restart after updating to load the additive `get_memory` inputs; requirement authoring remains disabled.

## 0.3.50

- Target Pi 1.0 and Node.js 22.19 or later. Pi’s built-in MCP is the default for other services; DevSpec still needs only this package and sign-in.
- Keep Claude/shared MCP configuration untouched on fresh Pi. Detect native Pi duplicates separately from the optional MCP adapter, using the adapter’s public configuration API for its imports and overrides.
- Migrate recognized legacy adapter-only overrides out of Pi’s native `mcp.json`, with a private backup and refusal on conflicting, malformed or symlinked files. Native definitions retain their credentials and foreign servers remain available.
- Preserve old transcript recovery data under Pi 1.0’s current types. Update/reload Pi after installation; npm publication is a separate release step.

## 0.3.49

- `/devspec.login`, `/devspec.status`, `/devspec.help` and the not-connected notices now link straight to DevSpec's Agents settings page for your token: https://app.devspec.ai/settings/agents (or the staging page when Pi points at staging). That page used to be Coding agents at `/settings/coding-agents`; the old address still redirects.
- Pi is now described as an agent rather than a coding agent in this package's README and npm description. Update and reload/restart Pi to pick up the new wording.

## 0.3.48

- Leaving a commit unspecified no longer attaches the process's sole recent commit to unrelated work. The server's claim-scoped observations remain responsible for automatic selection.
- Short commit hints now reach the project-wide resolver unchanged instead of being expanded from one checkout or an arbitrary ledger match. Supported normalized hex hints retain their original bytes; malformed revision/shell syntax is still rejected.
- Explicit full objects can still carry corroborated message bytes. Added actual-Pi native-tool conformance for omitted, short and full hints after a real commit. Update and reload/restart to load the correction; existing erroneous records are not silently rewritten.

## 0.3.47

- Queued commit observations no longer adopt a later login, server, or repository. Reports retain their original connection capability and endpoint; changed account or repository bindings are dropped rather than reassigned.
- Keep observation credentials host-side and expose only privacy-safe delivery counters in optional debug logs. Unsupported, offline and legacy unfrozen observations never block Git; ordinary server reconciliation remains available.
- Add actual-Pi scripted-provider conformance for root/amend/worktree commits and a connection change after Git runs. Reload/restart after updating; publishing source does not refresh a running process.

## 0.3.46

- Let memory reads request older change-history pages on supporting servers, keeping the complete memory text and continuation details available to the agent.
- Update the bundled tool catalogue with optional history page parameters. Update and reload/restart Pi to load the new schema; existing reads remain compatible.

## 0.3.45

- Keep established duplicate-MCP suppression quiet at startup. A visible notice appears only when the plugin newly writes the Pi-only override, not on later launches.
- Retain hidden agent context and on-demand help; explicitly tell the agent not to announce the explanation proactively. Suppression and shared-configuration boundaries are unchanged.
- Reload/restart after updating to load this correction.

## 0.3.44

- Explain a detected duplicate DevSpec MCP entry on each interactive startup, including when its Pi-only override was saved previously. Other agents' settings and foreign MCP servers remain untouched.
- Give the agent a one-time session explanation even before sign-in, so it does not try to re-enable the duplicate or mistake suppression for proof of a healthy connection. No repeated per-turn notice or system-prefix rewrite.
- Clarify installation and troubleshooting in the README. Update and reload/restart Pi to load this version.

## 0.3.43

- Remove the bundled DevSpec Launcher, its startup extension and login-time installation/pairing callback. Normal Pi authentication and automatic remote connection do not require the launcher.
- Remove launcher-specific commands, diagnostics and test setup. Document the independent optional app; no installed developer-machine helper or data is automatically removed.

## 0.3.42

- Tool and parameter guidance is preserved in full, without sentence extraction or per-description character ceilings. Catalogue footprint is reported diagnostically; actual result and protocol limits remain enforced.
- Matching servers keep tool-search indexes current automatically through worker startup, request-driven repair and periodic reconciliation. Keyword fallback stays available until a complete matching index is ready; the bundled index is a warm cache, not a required manual generation step.
- Strengthened long-text, complete-catalogue and paired server/native projection checks. Reload or restart Pi after updating to load the new guidance.

## 0.3.40

- Bundle launcher 0.3.1: fix Pi discovery under the desktop service's restricted PATH and avoid a second error tab for loopback failures. Reload the plugin to run the shared update check.

## 0.3.39

- First session startup now runs the shared launcher's installation, OS-registration and readiness flow instead of only copying files. Setup failures do not stop Pi, and deliberately disabled setup stays disabled.
- Added `/devspec.launcher status`, `repair`, `enable`, `disable` and `uninstall`. Copy commands remain usable without the launcher. Update/reload the installed plugin to load the new lifecycle integration.

## 0.3.38

- All safe tools available to the connection are now directly callable from startup, with authored guidance for choosing and maintaining work, memories and documents. Internal delivery tools remain private; session-only tools still require their connection context.
- Tool search is optional advice, not an unlocking step. Exact names stay local; intent queries use matching server-side hybrid search when available and explicitly fall back to local keyword search otherwise. Search never executes recommendations or changes the active tool set.
- Shared artifacts have positive capture and maintenance guidance. Related-document suggestions are labelled advisory rather than blocking gates. Existing write checks and authority outcomes remain intact.
- Update and reload/restart Pi to load the new surface. Older servers remain usable through the local fallback; semantic query usage follows the project's existing attributed search billing.

## 0.3.37

- Session attachment and connection recovery preserve refreshed project/machine rules and explicit cleared values. Valid canonical command responses also refresh the rule snapshot, including after a web-initiated room move.
- Rule changes append immutable model-context snapshots rather than rewriting the system prompt prefix. Repository facts remain associated with the selected project and refresh on recovered registration. Reload or restart to load the update.

## 0.3.36

- Agents receive the selected project's repository names, remote URLs and tracked/default branches on connection and project switching, without depending on the launch folder. Empty and unavailable repository information are distinct. Snapshots are factual model context, not cloning instructions, and do not rewrite earlier messages.
- Explicit project-summary reads preserve descriptions, all repositories, rules and other returned facts without fixed list or text caps. Security redactions and retired compatibility fields are named explicitly.
- Requires the server's additive repository-context response for automatic inventory. Older servers are reported as unavailable, not empty. Reload or restart Pi after updating; existing processes do not hot-load a repository merge.

## 0.3.35

- The DevSpec row now uses normal foreground for DevSpec, the agent, session, automation and action-item names. The project name, separators and supporting status text stay muted. Colours follow the current Pi theme, including theme changes, without altering layout or truncation priority. Reload or restart after updating.

## 0.3.34

- DevSpec has its own row below the editor, separate from BG/MCP statuses, without replacing Pi's native footer. It shows **DevSpec: agent · project · session · current work** and omits missing fields.
- Full titles use the available width. On narrower terminals, the project name shortens first, then the action item, then the session; the agent name stays intact. Project IDs, organisation and connection diagnostics remain in `/devspec.project` details. Reload or restart Pi after updating.

## 0.3.33

- The footer is back to agent, session and current work. Project IDs, connection-source diagnostics and routine successful-login identity no longer occupy permanent status space.
- `/devspec.project` opens a native menu with project details, choosing, remembering and forgetting. The full ID and selection source remain available under Project details; normal project choices show readable project and organisation names, with IDs only to disambiguate identical labels. Reload or restart existing Pi sessions to pick this up.

## 0.3.32

- Choose the DevSpec project for one Pi conversation with `pi --devspec-project <name-or-id>` or `/devspec.remote --project <name-or-id>`. Ambiguous connections on supporting servers offer a native project-and-organisation picker; ordinary unambiguous launches stay automatic.
- `/devspec.project` shows the current choice and offers choose, remember and forget. Remembering a folder default is explicit; changing or removing it does not redirect existing conversations. Choosing another project starts fresh local context after confirmation.
- Conversation scope survives resume and applies to ordinary DevSpec calls as well as the remote bond. Headless ambiguity does not hang awaiting a picker. Reload or restart to load this version.

## 0.3.31

- Registration and attachment now report the DevSpec plugin version loaded by the process, separately from the Pi host version. This lets staff find affected users when investigating a plugin release. Version reporting does not change connection identity, permissions, presence or message delivery; older servers may ignore it. Existing Pi sessions need a reload or restart to load the reporter.

## 0.3.30

- The DevSpec guidance Pi reads now draws one more line on knowledge capture: what shipped, which commit and what passed belong on the action item, not in project memory — and a memory should hold what a future decision needs that the existing record doesn't already preserve. Shared project knowledge stays free of per-task status reports. The DevSpec tool catalogue is refreshed to match. Reload or restart existing Pi sessions to pick this up.

## 0.3.29

- Refreshed the DevSpec tool catalogue: the old review claim loop (get_claimable_reviews, claim_review, record_review) is gone — nothing could ever offer a review into it any more. Asking for a review is unchanged: someone picks your agent on the item and you get the ask as a message, and checking work still means record_criterion_verdicts. Reload or restart existing Pi sessions to pick this up.


## 0.3.28

- Refreshed the DevSpec tool catalogue: the three create tools (action item, artifact, memory) now accept an optional retry key, and DevSpec dedupes a retried create — an agent that loses its response to a timeout and tries again gets the original record back instead of filing a duplicate. Reload or restart existing Pi sessions to pick this up.

## 0.3.27

- The README's install command now works: `pi install git:github.com/DevSpecAI/DevSpec-Pi`. It said `pi install npm:@devspec/pi-plugin`, but the package is not on the npm registry yet, so that command failed for everyone. DevSpec's own connect instructions already use the GitHub install.
- Refreshed the DevSpec tool catalogue: the help-search example no longer mentions Autopilot, and changing an item's lifecycle now says that finished work can't be parked as deferred or blocked (reopen it first). Reload or restart existing Pi sessions to pick this up.

## 0.3.26

- Pi now sends you to You → Coding agents (`/settings/coding-agents`) for your DevSpec token, in `/devspec.login`, `/devspec.status` and `/devspec.help`. That page used to be called Connections; the old address still redirects.
- Refreshed the DevSpec tool catalogue: personal agent rules and response style are now named where they live, You → Coding agents → Personal agent rules and You → Replies & voice → Response style, and automated reviews are under You → Coding agents. Reload or restart existing Pi sessions to pick this up.

## 0.3.25

- An answer typed in your own words to Pi's multiple-choice question now reaches Pi when it is longer than 200 characters. DevSpec accepts up to 1000, but Pi kept its own, older copy of that limit, so a longer answer was refused. Pi now leaves answer limits to DevSpec, so a future change to them needs no Pi update. Reload or restart existing Pi sessions to activate this fix.

## 0.3.24

- Background maintenance no longer causes an unchanged memory to be recalled again. Recall ignores the row's last-updated timestamp while still noticing new versions, state changes, proposals and disagreements.
- Automatic recall no longer displays that maintenance timestamp as revision context. Existing messages remain unchanged. Reload or restart existing Pi sessions to activate this fix.

## 0.3.23

- Keep proposal IDs, reasons, previews and operation receipts visible after formatting tool responses. An incomplete response never asks the agent to repeat a write.
- Recall changed memory revisions and disagreements as new context without rewriting earlier messages. Both sides remain visible, or the agent is told exactly what context is missing; unreadable records stay private.
- Separate retrieval suggestions, unfinished write checks and unresolved issues. Observations are isolated by account, project and session; different pairs cannot collapse merely because they share a record.
- Resolve exact tool names without substituting a related tool. Activity distinguishes unknown results, pending replacements and discussions from applied changes.
- Reload or restart an existing Pi session to activate this release. Memory revision detection uses the server's card revision fields when available; older servers cannot identify a body-only change that leaves all returned card fields unchanged.

## 0.3.22

- A write that comes back queued for review now tells you a maintainer accepts it on the project's Review page, under Proposed changes. It used to point at a "Review tab", which no longer exists.
- Refreshed the DevSpec tool catalogue: previewing a ruling on a staleness flag that names no other item no longer needs a counterpart.

## 0.3.21

- Room history now includes server-recorded item changes and memory/document events with their original timestamps and attribution. Read them with `read_room_context` (`view: "events"`); use live getters for current record status.
- Event history survives reloads, deduplicates by event ID, and reports unavailable or truncated reads without discarding earlier history. Requires a server advertising the optional events section; older servers keep their existing behavior.

## 0.3.20

- Messages waiting behind an active question can now request native interruption without prematurely replacing the question's authority. The matching server validates a non-executable availability offer, then performs an exact handoff only when Pi is ready.
- Preserve preempt-off, validate attachments before interruption, and request abort at most once per pending source. A non-settling abort stays pending rather than being reported as recovered.
- Background jobs and ordinary speech keep their existing ownership and delivery paths. Prepared files are reused only for the identical authorized manifest; stale offers cannot consume the command cursor.
- Requires the matching server handoff endpoint. Reload/restart to activate this release; it does not claim recovery from every historical unresponsive-agent incident.

## 0.3.19

- Observe owned background jobs through the provider's public terminal/status API, even when completion notices are disabled, lost or never consumed. Unknown provider state remains unresolved.
- Re-evaluate idle completion without a model wake, using exact command/interaction identity or a local activity receipt captured before execution. Late callbacks cannot complete a newer local activity.
- Local admission uses a capability/attachment-bound `report_pickup` variant and existing activity IDs; ordinary speech stays independent. Requires the matching server local-admission endpoint. Missing or failed admission never falls back to completing the latest unbound activity.
- Preserve 0.3.18's question ownership retirement and fair command polling. Runtime/API/browser qualification remain distinct; reload the plugin to activate these changes.

## 0.3.18

### Keep messages moving after questions

Fixes a client polling stall that could delay new messages while a question
answer was waiting to resume. Leaving a question also stops its old state from
suppressing Working updates on later work. Exact answer acknowledgements and
interruption preferences are preserved.

Reload existing Pi terminals to activate these fixes. This is a targeted client
repair, not the separate server-side change for interrupting an active question.

## 0.3.17

### Read room context locally

The native `read_room_context` tool reads and searches the saved room copy,
including older messages, observed state and file references. Exact reads have
lossless continuation; missing, partial and changed snapshots are explicit.
Current item, memory and resource facts still come from the existing live getters.

When the local copy is ready, a compact availability notice replaces repeated
background-history dumps. Current commands, their authority and response style
still arrive in full. The online transcript tool stays immediately available.
Prompt-size checks now allow useful growth rather than enforcing the old8k target;
no provider-cost saving is claimed without measurement.

Reload existing terminals to activate the new reader and delivery behavior.

## 0.3.16

### Keep large-file history references available

A historical file reference no longer prevents room history from synchronizing
just because the file exceeds Pi's automatic download budget. History stores only
the reference; current-command attachment and download limits remain unchanged.

## 0.3.15

### Recoverable local room history

Pi can retain room history across restarts, load older pages in the background,
and reconcile messages that finish or are deleted. Message data and recovery
positions commit together in private local storage. Switching rooms isolates the
copies; stopping or losing access invalidates the affected copy.

The activity index stores record IDs and relationships, not cached lifecycle or
supersession claims. Current action-item, memory and resource facts still come
from the existing online native tools. Other saved room views are timestamped
observations, not a guarantee of current state.

This is the storage slice: current command delivery, attachment hydration and the
single speech writer remain in place. Native local read/search and compact context
delivery follow separately. The feature requires the advertised room-context
contract and Node's SQLite support; older supported ingress lanes remain available.
Reload existing terminals after updating to activate the new code.

## 0.3.14

### Current memory editing and review tools

Pi now exposes the memory-editing tool through on-demand discovery, and an
out-of-date flag on one action item can be addressed without supplying a
second item. Tool guidance also reflects the current review queue, criterion
wording and testing-note contracts.

Memory-edit responses retain replacement-version identity, queued proposals,
exact previews and refusal details. The everyday tool set is unchanged; this
refresh does not add another posting path or change room-ingress negotiation.
Reload or restart an existing Pi session after updating to load the refreshed
tool schemas. Reconnect alone does not reload them.

## 0.3.13

### Keep Still to Discuss context current

Pi can read the current room's discussion points when the server updates its
explanatory wording. That wording is treated as data, not permission: Pi keeps
its own advisory guidance and still validates the projection's version,
identities and shape. Empty and unavailable snapshots now replace older lists
explicitly, so missing context is not mistaken for an empty room.

Optional room-state rejection is visible in privacy-safe debug metadata and
cannot swallow a valid command. Tests exercise the paired server's actual
projection producer as well as the Pi parser and delivery-tail transitions.
After updating, reload or restart Pi to load the changed extension; reconnect
alone does not load new code.

## 0.3.12

### Provider errors are visible in the room

When the model provider refuses a request — an exhausted balance, an expired
key, rate limits that outlast the automatic retries — the room now shows the
error and what to do next, instead of the agent simply going quiet. The turn
closes in an explicit error state, the Working indicator clears, and after
the cause is fixed in the terminal, the next message continues as normal.
Nothing is retried or replayed automatically. After updating, reload or
restart Pi to load the changed extension.

## 0.3.11

### Restore the configured interruption behaviour

Reverts the silence-based recovery introduced in 0.3.10. New messages again
respect the configured choice to interrupt or queue, including during long
operations that produce no intermediate output. Background work continues to
keep the agent marked Working until it finishes.

The reported unresponsive-turn problem remains under investigation; this
rollback does not claim to fix it. After updating, reload or restart Pi to
load the changed extension. `/devspec.remote reconnect` only retries the
existing connection and does not load new code.

## Unreleased

### A mistyped provenance ref dies at the door, with the way out named

Tool calls carrying `provenance_ref` or `work_claim_ref` are now checked
against the refs this process has actually been dealt — delivery refs from
validated ingress, claim refs observed in claim results — before the call
costs a server round-trip. A ref that was never dealt here (watched live on
2026-09-20: a model retyped a 36-char delivery UUID with a fabricated tail,
and the server rightly refused it) is refused locally with the current turn's
refs named and the safe path taught: omit the parameter and the server
attributes the write to the active turn by default. Refs are never silently
rewritten, dealt-but-old refs still pass (liveness is the server's call), and
omission is never checked. The typed-delivery text now says the omission rule
out loud, and the dealt set clears with the turn bindings on bond resets.
`test:core-paths` gains the new suite.


### One command for the lifecycle-critical test path

`npm run test:core-paths` runs the nine suites that pin the remote/lifecycle
contract — turn lifecycle, command-turn and canonical-ingress wiring, speech
delivery, post receipts, catalog drift, attach context, recovery wiring and
debug privacy — sequentially, so it is safe on the shared machine where the
full parallel suite is not. This exists because a real miss happened: a
turn-lifecycle change needed a new global in the speech harness's sandbox, and
the ad-hoc single-file habit skipped that file. When you touch the remote pump,
the turn tracker, or the speech/trail paths, run this.


### Speech posts can no longer wedge on a stale scope

Ordinary assistant speech now posts on the server's append-only v2 lane: the extension sends your
connection, the text and its idempotency key — and nothing about where the text
"belongs". The server lands it in the room you're attached to right now and
annotates the open attempt and turn afterwards, when they exist.

Before this, a speech post carried an exact pinned scope — the session, the
attachment stamp and the attempt — and the server refused the post when any of
it had moved. A reattach or reload at the wrong moment turned a finished answer
into a rejection. The words are the thing that must survive; where they belong
is the server's reading, not the client's memory.

What hasn't changed: speech still drops (with the same warning) if the bond
moves mid-turn, directed-question continuations keep their exact
claim-token-bound path, and every other host's posting path is untouched.


### Write attribution teaches omission as the default

The provenance_ref parameter's description now says plainly what has always
been the safe path: leave it out and the server attributes the write to your
connection's single current open turn — one server-owned pointer, not a choice
the model has to make — and send an explicit ref only for work caused by
another command in that same turn. A wrong ref fails closed, so when unsure,
omit. Catalog regenerated for the new wording.


### Working stops lying when the tracker wedges

Pi now sends an opaque progress marker with every working-lease beat (the poll
tick and the heartbeat): a plain count of the session events this process has
seen — turns, messages, tool calls, their streaming updates. Paired with the
DevSpec server change, a lease
renews only while that marker keeps changing. If the extension ever wedges
and the turn tracker freezes while idle, the marker freezes with it,
the server declines renewal after its staleness bound, and the attempt expires
through the ordinary lease path instead of lying.

Nothing changes when work is genuinely flowing: every turn, message, tool event
and streaming update moves the marker, so long quiet stretches inside a real
turn (a big build, a slow test suite) keep Working exactly as before. Hosts and
builds that never send a marker get the legacy behaviour untouched.


### The write check tells you which document it matched, on either corpus

DevSpec stops a knowledge write when something close already exists, and the
reply names the record it matched so you can go and read it. Pi previously described that
as a memory-only check; the server now returns matches across both memories and documents.

Three things were saying something untrue, and one was actively misleading:

- The flag the session keeps open said "memory write recall-gated" whatever you
  had been writing, and told you to re-call "with reason" — a demand DevSpec
  removed on 2026-09-18. It now says memory or document from the verb, names the
  match by **title** rather than only an id suffix, and asks for no reason.
- The result projection labelled the match "Closest memory match" and told you to
  fetch it with `get_memory` — which returns nothing for a document id, so a
  document refusal read as the gate matching a record that does not exist. It now
  names the right reader per corpus.
- The always-on instructions said only `record_memory` was gated. They now say
  every knowledge write is, and what to do when one is stopped.

The catalog is regenerated against that staging commit: `create_resource` gains
`confirm_new`, and a `register_connection` description that had drifted since
2026-09-19 is picked up in the same pass. Same 100 verbs, same projection
families. The initial model surface measures 7,480 tokens of the 8,000 ceiling,
up 24 — all of it the instructions line, none of it the catalog.

### Resumed sessions no longer brick on duplicate tool definitions

Loading a less-common tool with `search_devspec_tools`, then resuming or
reloading the session and loading the same tool again, could make some
providers reject every following request with "duplicate tool names are not
allowed" — the session could not continue. On resume, tools the conversation
had already loaded are active again exactly as before, so nothing is announced
twice. And if a provider ever does reject a request for a duplicated tool, the
extension now deactivates just that tool for the rest of the session and
continues working, instead of stopping.


### Auto-bond works when you have more than one project

Pi used to send `register_connection` with no folder identity, then retry with
this checkout's git remote if the server asked which project. A later fix stopped
closing the shared MCP client on application errors — and, by treating every
`isError` as "do not retry", also skipped that folder-scope retry. One-project
accounts kept working; a second project made auto-bond (and `/devspec.remote`)
fail with "this call needs a project", while Claude Code still connected because
it sends the git remote on the first register.

The host now sends the git remote and/or `.devspec/project.json` pin on the first
call when it knows the working directory, the same shape as Claude Code. A
project-scope `isError` still retries once with those facts on the same client —
not a reconnect. Other application errors are still one request. Auto-bond
toasts the register error instead of failing silently.

### Tool instructions are no longer cut off mid-sentence

Every DevSpec tool Pi offers carries a one-line description, and the line was
being trimmed to 140 characters (160 when the catalog was generated). That was
short enough to cut real sentences in half: 19 of 84 tool descriptions and 23
parameter descriptions ended in an ellipsis, so the model read half an
instruction and had to guess the rest. Both limits are 320 now, a test fails if
anything ever ships trimmed again, and the always-loaded surface grew from 6,933
to 7,130 tokens of its 8,000 budget to pay for it — a good trade for 42
instructions that now say what they mean.

The clearest example is the one that prompted this: the description for
recording a commit said only "Final commit SHA", while a neighbouring tool
demanded "the FULL 40-character sha". Three agents in one day filled in the
missing characters by inventing them. It now says a short SHA is fine and that
padding one out is wrong.

### The lowest project role is Viewer

DevSpec renamed the lowest project role from "guest" to Viewer (an organisation
Guest is now a different thing: how much of the organisation someone can see,
not what they can do on a project). Pi reads the served write-authority section
by its exact shape, so it now expects the 4.5.0 outcome key `viewer` — without
this, a newer DevSpec would have failed that section and Pi would have fallen
back to its generic rules. The generated MCP catalog is refreshed with it.

### A proposal against a memory now shows up when you search for it

DevSpec lets a colleague propose a change to a decided memory or artifact without
touching it, so what you recall is still the decided text. Searching for one used to
show no sign that a change was waiting on it — only opening the exact record did.
A search result now carries the same "⚠ … awaiting a maintainer" line the record
itself carries, so a proposed change cannot be missed by looking it up.

### A newer DevSpec no longer switches Pi back to its local rules

Pi verifies the product contract it is served. When DevSpec added a new section to
that contract, the whole document failed verification and Pi fell back to five
generic local rules — losing the work-entry, provenance and authority rules it could
read perfectly well. A section this version of Pi does not know about is now noted
("update the plugin to read it") and everything else stays in force. The sections Pi
does implement are still checked exactly, and the contract's own hash still has to
cover the part it cannot read. A contract that fails verification now says so, rather
than reporting DevSpec as unavailable.

### The write-authority summary says what it means for an unattended run

Pi shows the model the three write classes and their outcomes. It now shows the two
rules that qualify them, in DevSpec's own words: that a run nobody is watching
proposes its memories and artifacts rather than recording them, and that closing your
own item is a different act from closing a colleague's.

### The activity trail stops saying a queued write landed

Recording a memory or ruling on a conflict shows as "recorded" or "resolved" in the
trail. When the server queues the write for a maintainer instead of committing it,
the trail now says "proposed" — and "contested" for a conflict ruling, which is what
DevSpec calls a pair nobody has ruled on yet. Plugin 0.3.2.

### Instruction block: stop rationing sentences

The always-on instruction test now fails on genuine bloat (a dumped verb map or a
pasted contract), not on adding a needed sentence. The authority pointer and
queued-write relay are full sentences again, and the memory / record_implementation
wording that was trimmed to fit 2,200 characters on 0.3.0 is restored. Plugin 0.3.1.

### The served contract's authority section, and queued writes relayed

DevSpec contract 4.4.0 adds `authority_contract` — who may change the project's record,
judged per call by the server. Pi verifies the section exactly like the others (an older
Pi read the new document as invalid and fell back to its local safety rules), shows the
model the classes, outcomes, requester rule and proposal outcome, and when a write comes
back `queued_for_review` puts the proposal id and reason at the top of the tool result so
the model relays them and never reports the change as done. The MCP catalog is
regenerated (adds `get_pull_request`).

### Playbooks are now Automations

DevSpec has renamed Playbooks to Automations. This plugin now uses the renamed tools
(`claim_automation_run`, `record_automation_run`, `get_automations` and the rest) and reads
the renamed fields in what the server sends it. It needs a DevSpec server that carries the
same rename; against an older server, automation runs are not picked up.

### Fixed

- `/devspec.remote --session <id>` now ATTACHES an already-bonded agent to that
  session instead of refusing with "already bonded". Interactive Pi auto-bonds on
  session_start, so there was always a bond by the time the command ran, which made
  `--session` unreachable in practice — a resume command, a copied attach line, or a
  person typing it all hit the guard and the room was silently dropped. Naming a
  session is an explicit instruction to be in that room, not a duplicate connect.
  A bare `/devspec.remote` while bonded still says so and does nothing.

### Changed

- `npm test` caps `node --test` at two files at a time (`--test-concurrency=2`) so this suite cannot fork one worker per CPU next to a live agent.

### Added

- Deferred native `search_sessions`: wire-map catalog plus ordinary-language aliases, not in the hot set. Compact session cards, then `get_session_transcript` to read one room.
- Native, schema-complete `manage_poll` on the same attached-bond activation path as `manage_plan`. Votes are not commands and do not keep Working on.
- Strict top-level `session_polls` advisory projection on changed remote packages.

## 0.2.0 — 2026-08-22

### Added

- Native, schema-complete `manage_plan` backed by the generated DevSpec MCP wire map.
- Hidden connection-capability v1 negotiation and transport-header stamping; models never provide trusted connection, session, project, or capability identity.
- Strict canonical remote-ingress 1.3 active-session-plan parsing and deterministic delivery-tail projection for resume, handoff, adoption, completion, and abandonment.
- Narrow plan-tool activation for attached bonds while unrelated deferred schemas remain cold.
- Work-entry contract v2 validation so the canonical implementation contract owns action-item/session-plan selection and the high plan threshold.

### Validation

- Added strict parser, scope/capability, activation, prefix-budget, reconnect, handoff/adoption, no-plan, lossless result, and privacy-safe trail coverage.
- Regenerated and drift-checked the 91-verb server wire catalog.
