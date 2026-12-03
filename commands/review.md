---
description: Two-axis code review (Standards + Spec) of the diff since a fixed point, plus full test suite and an optional read-only Antigravity second opinion
agent: architect
---

Review the changes since: $ARGUMENTS (a commit SHA, branch, tag, or `main` — if empty, ask for the fixed point).

1. Load the `code-review` skill and follow it exactly: pin the fixed point, find spec/standards sources, run the Standards and Spec subagents **in parallel**, aggregate per-axis without reranking.
2. Then run the repo's full test suite (from `docs/agents/coding-standards.md` if present) and report pass/fail counts.
3. Optional second opinion: call the `agy_review` tool (read-only, `--mode plan`) on the diff and spec, and include its output as a clearly-labelled `## Antigravity` section. Skip this entirely if privacy mode is ON or agy is unavailable — never block the review on it.
4. Present: `## Standards` findings, `## Spec` findings, `## Test suite` result, optional `## Antigravity`, and a one-line summary per axis.
5. Do not fix anything and do not run git mutations — wait for the user's decision. Only the user commits, branches, and pushes.
