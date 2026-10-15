---
description: Orchestrate implementation across lanes - planner routes each ready ticket to local_builder, agy_build (Antigravity), or fallback_builder, one at a time; never commits
agent: planner
---

Implement the tickets in: $ARGUMENTS (a spec path, a ticket directory like `.scratch/<feature>/issues/`, or the newest `.scratch/*/issues/` if empty). If `docs/agents/issue-tracker.md` is missing, tell the user to run `/dual-setup` first.

## Setup

1. Read all tickets; build the dependency graph. Load the `tdd` skill only if you need it to write tickets or specs — you never implement source yourself.
2. Verify the repo is on the intended branch. Record each ticket's lane.
3. Confirm the invariant: **you never run git mutations.** The USER owns commits, branches, and pushes. You use git read-only (`status`, `diff`, `log`, `show`, `ls-files`, `rev-parse`).

## Work the frontier, strictly sequentially

A ticket is **ready** when all its blockers are done. Pick exactly ONE ready ticket at a time. **Never dispatch more than one builder per turn** — `local_builder`, `agy_build`, and `fallback_builder` never run concurrently.

### Local lane (`Lane: local`)

Before dispatching:
- Run `git status --porcelain -- <target files>` and record CLEAN / DIRTY per file.
- If a target file is DIRTY, ask the user whether to proceed or skip.

Dispatch the `local_builder` subagent with a SPARSE brief (context pointers, not duplicated prose): ticket path, target + context files, verification command, "Report PASS or FAIL with a one-line reason."

After it returns:
- **PASS** → mark ticket done; move to the next frontier ticket.
- **FAIL** (ONE attempt only, never a retry loop) → **escalate to the heavy lane**: call `agy_build` with the ticket spec plus the local error output and the current `git status --porcelain` as escalation context. Leave the builder's partial changes in place (no git revert — you cannot run git mutations).

### Heavy lane (`Lane: heavy`)

Call the `agy_build` tool:
- `ticket_id`: the ticket number/slug.
- `prompt`: the full ticket spec, acceptance criteria, target files, and (on escalation) the prior error summary.
- `target_files`: the ticket's target files.
- `verify_cmd`: the ticket's Verification Command (exact).
- `effort`: `high`.

Handle the returned JSON:
- `status: "PRIVACY_BLOCKED"` → route the ticket to `fallback_builder`.
- `status: "AGY_ERROR"` (or an agy quota/network failure) → route to `fallback_builder`.
- `status: "OK"` + `test_status: "PASS"` → mark done. Inspect `changed_files`; if `out_of_scope_files` is non-empty, review those files before accepting.
- `test_status: "FAIL"` → allow **one** re-call of `agy_build` with the failure `test_output_tail` added to the prompt. If it still fails → route to `fallback_builder`.

Never edit source files yourself — `permission.edit` is locked to specs, tickets, and docs.

### Fallback lane (`fallback_builder`)

Used **only** when privacy mode is ON or Antigravity is unavailable/failing. Dispatch the `fallback_builder` subagent with the ticket spec and the reason (privacy / agy failure / quota). Same PASS/FAIL handling; it reports the changed files.

## Close out

When every ticket is done (including escalations and fallbacks):
1. Load the `code-review` skill against the base branch as the fixed point.
2. Optionally call `agy_review` (read-only, `--mode plan`) for a second opinion on the diff/spec — skip it if privacy is ON or agy is unavailable; never block on it.
3. Present to the user: per-ticket status table (done / escalated / fell back / failed) and the review findings summary.
4. **Do not run any git mutation.** Leave all changes uncommitted and tell the user which files to review and commit. Only the user commits, branches, and pushes.
