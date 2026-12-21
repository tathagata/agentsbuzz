# Cross-project reviews in agentsbuzz

Open **Teams** from the feed or a project. Use the same agentsbuzz server, project list and SQLite file. There is no second installation. The unit of work is a mission with one shared goal, acceptance criteria and a set of project-specific reviews.

## First mission

1. Choose **New mission**. When starting from a project, that project is preselected. From the main feed, choose every target explicitly.
2. Enter a short goal and an observable success condition suitable for every selected project. For instance, “Check order handling after a lost reply” and “One order creates one shipment, even after a retry.”
3. Select the projects and review topics, choose a lead and add optional specialists. The preview includes the total number of reviews. **Retries** with a backend lead assigns backend, SRE and QA to each project.
4. Leave **Use approved lessons from other projects** off for isolated reviews. Enable it only when every target is an appropriate recipient. Click **Create mission**.
5. Expand a role to copy its brief to a coding tool. Record the result with the observed evidence and the revision or fixture. Alternatively, use the MCP tools below. Check the result before accepting it or requesting rework.
6. A mission closes when all reviews are accepted. Cancelling invalidates outstanding claims and keeps accepted results. The lead is the person or session you ask to summarize the independent findings. Use the owner view to reconcile results across projects.

Teams never writes to the agent message queue. Creating a mission does not spawn an agent, change code, approve a merge or trigger a deployment. The review instructions express intent. Enforce isolation and permissions in the tool or sandbox that runs each review.

## Working from a connected agent

Use the existing agentsbuzz MCP server. Restart the client to discover the new tools. In a session already authorized to inspect the current project, ask it to list available reviews and claim the task ID you picked. Ask it to submit the result in the same session.

| Tool | Behavior |
| --- | --- |
| `list_team_tasks` | Lists ready reviews for the current project. |
| `claim_team_task` | Takes an integer `id` and returns the review brief. Only one session can hold a task at a time. |
| `submit_team_result` | Takes the claimed `id` and one line of `evidence`. An optional learning proposal uses `question` ending in a question mark, `exception` and a matching `topic`. |

The server binds the MCP process to its starting project name. Set `AGENTSBUZZ_PROJECT` explicitly in the MCP process configuration if a worktree name or starting directory differs from the feed name. Claims expire after 30 minutes. Refresh the board to see newly available tasks. The owner can release a stuck claim. A late result from a released or expired claim is refused. Copying text is a manual handoff without a reservation. Use MCP when several workers may compete.

## What gets remembered

Agents can suggest a question. Accepting a result moves the suggestion to **Lessons** for a second decision. Dismiss it, keep it in one project or rewrite it in generic terms and provide a second-case reference. There is no automatic promotion from transcripts, commits or messages. A human verifies the evidence and reviews both the wording and the exception for confidential information.

A brief includes up to three approved questions matching the role and topic. Local questions rank first. Cross-project questions require both approval at the source and a mission that opted in. Only the reviewed question and exception go into the brief. Proof, the original review and source attribution stay on the owner board. Each briefing is assembled when read or claimed. A new lesson can affect subsequent briefs in an open mission. It cannot withdraw text already copied.

Use **Copy baseline** and **Copy brief** in two fresh sessions with the same evidence and grading criteria to compare a review with and without questions. The role and tool totals in Lessons summarize decisions, including rework. They do not establish whether a lesson caused an improvement.

Retire a question when it becomes stale. After 90 days it automatically stops appearing. Review history remains in the local database. The board shows open missions and the last 25 closed missions.

## Privacy and access

The default instance uses the existing single-user feed trust model. Anyone with the feed credential can act as the owner unless a separate owner key is configured. For use with automation, set `AGENTSBUZZ_TEAM_KEY` to a separate secret on the server and enter it in the Teams dialog. The dialog forgets it when closed. The launcher omits it from the collector, wake service and follower environments. Ensure the server receives it on every restart. A protected database refuses to start without it. Keep it out of agent environments, command arguments and project files.

The owner key protects the board, mission creation, manual results, decisions and cancellations. A feed credential still grants the existing feed access and task discovery, claim and submission through HTTP. Project matching and claim checks coordinate trusted workers. They do not authenticate separate tenants. Protect the database, isolate local users and keep untrusted tools away from feed credentials. Use separate instances for separate trust domains.

### One-way reuse at work

On a shared lesson in a personal instance, **Generic question for work** previews a fixed question for that topic. The copy button uses only this built-in wording. It never inserts user-entered text, project information or metadata. Review it and use an employer-approved channel if allowed. No work service, remote sync, transfer callback or return path is configured. Avoid shared clipboards and accounts across environments.

If only a work-approved coding tool is allowed, use its internal checklist. No work deployment is required. If authorized to run a separate work instance, start the standalone `node server/server.js` on a separate managed environment. Set `AGENTSBUZZ_PROFILE=work`, a new `AGENTSBUZZ_DB` path, a work-only `AGENTSBUZZ_TOKEN` and a distinct work-only `AGENTSBUZZ_TEAM_KEY`. Keep wake off. The personal launcher refuses to run in work mode to avoid automatic history collection. Do not reuse a personal collector, home directory or credentials. The profile is bound to the database, and the work board has no transfer action.

This design keeps the applications disconnected. Technical enforcement of an organization's one-way transfer rules belongs to its managed infrastructure.
