---
description: Decompose the spec or conversation into tracer-bullet tickets with blocking edges, lanes, and machine-checkable contracts
agent: architect
---

Break into tickets: $ARGUMENTS (a spec path, or the current conversation if empty). If `docs/agents/issue-tracker.md` is missing, tell the user to run `/dual-setup` first.

## Process

1. Gather context: conversation, spec file if referenced, repo exploration. Use GLOSSARY.md vocabulary; respect ADRs. Look for prefactoring opportunities ("make the change easy, then make the easy change").

2. Draft **tracer-bullet vertical slices**:
   - Each slice cuts a narrow but COMPLETE path through every layer it touches; it is demoable or verifiable on its own.
   - Sized to fit one fresh context window.
   - Prefactoring tickets come first.
   - **Wide refactors are the exception**: expand–contract. Add the new form beside the old, migrate call sites in batches (one ticket per batch, each blocked by the expand), then delete the old form in a contract ticket blocked by all batches.

3. Assign each ticket a **Lane**:
   - `local`: touches at most 2 files, clear input/output contract, boilerplate/tests/simple functions, verification command is obvious. Handled by `local_builder`.
   - `heavy`: cross-module refactors, concurrency, security-critical logic, ambiguous contracts, architectural decisions. Handled by `agy_build`; on failure or privacy mode, falls back to `fallback_builder`.
   When unsure, assign `heavy` — a strong builder is cheaper than a failed local run.

4. **Quiz the user**: present the breakdown as a numbered list (Title / Blocked by / What it delivers / Lane). Ask about granularity, blocking-edge correctness, merges/splits, and lane assignments. Iterate until approved.

5. Publish: one file per ticket under `.scratch/<feature-slug>/issues/NN-slug.md`, numbered in dependency order (blockers first), with YAML frontmatter:

```markdown
---
id: "03"
slug: parse-record
lane: local
blocked_by: ["01", "02"]
owns:
  - src/rtk/parse.py
  - tests/test_parse.py
may_read:
  - src/rtk/model.py
verify: "pytest tests/test_parse.py -q"
evidence: "3 passed"
---

# 03: Parse the record

## What to build

End-to-end behavior from the user's perspective, not a layer list.

## Contract

The exact interface, type, schema, or decision the implementer cannot infer.

## Acceptance

- [ ] Acceptance criterion 1
- [ ] Acceptance criterion 2

## Do not

- Touch files outside `owns`
- Change public APIs
```

Rules:

- `owns` is exhaustive: every file the builder may modify.
- `may_read` is pointers only, no prose duplicates.
- `verify` is one exact bash command proving the slice works.
- `evidence` is what a passing run looks like.
- No `status` field. Tickets are immutable once published; the orchestrator records state in `.scratch/<feature-slug>/run.md`. If the design changes after publishing, add a new ticket instead of editing the old one.
- No file paths in prose; paths belong in `owns`/`may_read`, commands in `verify`. The `Contract` section may contain one signature, schema, or type shape that the implementer cannot infer.

Report the ticket directory and suggest `/implement` in a fresh session.
