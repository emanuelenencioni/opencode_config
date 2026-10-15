---
description: Scaffold this repo for the dual-engine workflow (dirs, tracker doc, standards, test commands) and verify the Antigravity orchestration install
agent: planner
---

Configure THIS repo for the dual-engine workflow. Explore first, confirm with the user, then write.

## 1. Explore

- `git remote -v`, existing `AGENTS.md` / `GLOSSARY.md` / `docs/agents/` / `.scratch/`
- Build and test commands: read `package.json`, `Cargo.toml`, `pyproject.toml`, `CMakeLists.txt`, `colcon` markers, Makefile — infer how to build and how to run tests. Ask the user only if inference fails.

## 2. Ask (one question per turn, recommended answer first)

- Issue tracker: local markdown under `.scratch/<feature>/issues/` (default) or something else?
- Confirm the inferred build + test commands.

## 3. Write

- `.scratch/specs/` and `.scratch/<feature>/issues/` conventions (dirs created on demand, no empty dirs in git)
- `docs/agents/issue-tracker.md`: location `.scratch/<feature>/issues/`, format = one markdown file per ticket (`NN-slug.md`), blocking edges listed as "Blocked by"
- `docs/agents/domain.md`: glossary lives in `GLOSSARY.md` (repo root), ADRs in `docs/adr/`
- `docs/agents/coding-standards.md`: the confirmed build/test commands + any standards the repo already documents
- No log gitignore needed: Antigravity snapshots live under `~/.local/state/agy-logs/` (global), never inside the repo.
- If an `AGENTS.md` exists at repo root, append/refresh an `## Agent skills` block with one-line pointers to those three docs. If none exists, ask before creating one.

## 4. Verify the Antigravity orchestration install

Check that the global guard components exist and are executable, and report any that are missing:

- `~/.local/bin/agy-privacy-check` — fail-closed privacy resolver
- `~/.local/bin/agy-run.sh` — Antigravity heavy-lane wrapper
- `~/.local/agy-guard/bin/agy` — privacy PATH shim
- `~/.local/agy-guard/bin/git` — read-only git shim
- `~/.config/opencode/tools/agy.ts` — `agy_build` / `agy_review` tools
- `~/.config/opencode/plugins/privacy-guard.ts` — privacy plugin

Then:
- Confirm `~/.local/agy-guard/bin` is prepended to `PATH` ahead of `~/.local/bin` (this is a **manual shell-profile step**, not something `/dual-setup` can automate safely — report whether it is set and instruct the user if not).
- Run `~/.local/bin/agy-privacy-check` and report the privacy state (exit `0` = privacy OFF / `agy` allowed; exit `77` = privacy ON / `agy` blocked). To enable privacy for this repo, run `touch .privacy`; globally, `touch ~/.config/opencode/.privacy`.

## 5. Report

Finish by telling the user:
- the bash globs that correspond to the test commands (e.g. `pytest*`, `colcon test*`) so they can allowlist them,
- the current privacy state,
- and that `agy` and the heavy lane are available (or blocked) accordingly.
