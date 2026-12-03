---
description: Execute the published ticket DAG - one builder at a time, verify every result, audit scope, record run.md; never designs and never commits
agent: orchestrator
---

Implement the tickets in: $ARGUMENTS (a ticket directory like `.scratch/<feature>/issues/`, or the newest `.scratch/*/issues/` if empty).

This command is meant for a **fresh session**. If the conversation already contains the planning discussion, stop and ask the user to run `/implement` in a new session.

## Preflight

1. Read every ticket in the directory. Each ticket must have YAML frontmatter with `id`, `slug`, `lane`, `blocked_by`, `owns`, `may_read`, `verify`, `evidence`. If any field is missing, stop and report it to the architect.
2. Build the dependency graph. Stop on a cycle or a reference to a missing ticket.
3. Read `.scratch/<feature>/run.md` if it exists. A ticket is ready when the latest run.md row for every blocker is PASS.
4. For each ready ticket, run `git status --porcelain -- <owns>`. If an owned file is dirty, ask the user whether to proceed or skip.
5. Before dispatch, record the full output of `git status --porcelain`. After the build, diff against that snapshot so pre-existing changes are not attributed to the ticket.
6. Never fill a gap in a ticket, never change an acceptance criterion, never invent a new slice.

## Work the frontier, one ticket at a time

Pick exactly ONE ready ticket. Never dispatch more than one builder. Subagents run in the background; after dispatching one, end your turn and resume when its report arrives.

### Local lane (`lane: local`)

Dispatch `local_builder` with a sparse brief: ticket path, `owns`, `may_read`, `verify`, and the required RESULT format. Do not paraphrase the ticket.

On RESULT: FAIL, escalate the same ticket to `agy_build` with the local error as context. Never retry local.

### Heavy lane (`lane: heavy`)

Call `agy_build` with `ticket_id`, the full ticket, `target_files` = `owns`, `verify_cmd` = `verify`, `effort` = `high`.

- `PRIVACY_BLOCKED` or `AGY_ERROR` → route to `fallback_builder`.
- `test_status: FAIL` → one re-call with `test_output_tail`; still failing → `fallback_builder`.
- `test_status: PASS` → inspect `changed_files` and `out_of_scope_files`.

### Fallback lane

Only for privacy mode or `agy` failure/quota. Dispatch `fallback_builder` with the ticket and the reason. Same PASS/FAIL handling.

## Verify the result yourself

After every local or fallback return, and after every heavy build:

1. Run the ticket's `verify` command. Exit code 0 is PASS; anything else is FAIL, even if the builder reported PASS.
2. Run `git status --porcelain` and diff against the pre-dispatch snapshot. If a newly changed file is not in `owns`, do not accept the ticket: record it as out-of-scope, leave the changes in place, and stop for user review.
3. Append one row per attempt to `.scratch/<feature>/run.md`, creating the file with a header if needed:

```
| ticket | lane | result | verify | files | out-of-scope | note |
|---|---|---|---|---|---|---|
| 03 | local | PASS | exit=0 | src/a.py, tests/test_a.py | none | - |
```

Never edit a ticket.

## Stop conditions

Stop and report to the architect when: a contract field is missing, the DAG is cyclic, a change is out of scope, the same failure repeats, verify still fails after escalation, or a decision is not answered by the tickets. Do not improvise.

## Close out

Report a table with ticket, lane, attempts, verify exit, changed files, and out-of-scope files. List exactly which files the user should review and commit. Do not run any git mutation. Tell the user to run `/review` in a fresh session.
