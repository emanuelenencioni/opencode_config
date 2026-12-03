# opencode-config

Personal [OpenCode](https://opencode.ai) configuration: agents, commands, and skills implementing an **architect + orchestrator, three-lane build workflow** (frontier architect → local builder / Antigravity heavy builder / fallback), with **user-owned Git** and a fail-closed **privacy toggle**. Inspired by some of [mattpocock/skills](https://github.com/mattpocock/skills).

## Layout

```
opencode.json                       providers + agent definitions (native OpenCode 2 shape)
agents/                             custom markdown agents
commands/                           slash commands (workflow entry points)
skills/                             reusable agent skills (model-invoked)
plugins/antigravity/                agy_build + agy_review tools and the privacy guard (OpenCode 2 plugin)
agy_bin/                            Antigravity guard scripts + install.sh (source of truth)
```

## Workflow (three lanes)

The `architect` designs and the `orchestrator` executes. They are separate agents on purpose: design needs judgment, dispatch is mechanical.

- **`architect`** — grills, writes the spec, decomposes it into immutable tickets with machine-checkable contracts, and reviews the result. Never writes code, never dispatches builders.
- **`orchestrator`** — `/implement` only. Reads the ticket DAG, dispatches one builder at a time, runs every `verify` command itself, audits changed files against `owns`, escalates, and appends to `run.md`. No design authority.
- **`local_builder`** (hidden subagent, local model) — `Lane: local` tickets.
- **`agy_build`** (custom tool that launches Antigravity) — `Lane: heavy` tickets, and escalations when a local ticket fails or loops.
- **`fallback_builder`** (hidden subagent, same Go model) — used only when privacy mode is ON, or `agy` fails or hits quota.

Invariants:

- The architect **never writes code**; the orchestrator **never decides what to build**.
- **Tickets are immutable once published.** The only status record is `.scratch/<feature>/run.md`, owned by the orchestrator.
- **Verification is ground truth.** The orchestrator re-runs every verification command; a builder's PASS is not accepted on faith.
- **Sequential**: one builder call at a time (parallel disjoint tickets are a later step).
- **User owns Git**: agents use git read-only and never commit, branch, or push.
- **Privacy toggle** blocks all `agy` and routes work to `fallback_builder`.
- Run `/implement` in a **fresh session** so the orchestrator does not inherit the planning conversation.

## Ticket contract

One Markdown file per ticket under `.scratch/<feature>/issues/NN-slug.md`:

```markdown
---
id: "03"
slug: parse-record
lane: local          # local | heavy
blocked_by: ["01"]
owns: [src/a.py, tests/test_a.py]
may_read: [src/model.py]
verify: "pytest tests/test_a.py -q"
evidence: "3 passed"
---
```

The body adds What to build / Contract / Acceptance / Do not. There is no `status` field: the orchestrator appends one row per attempt to `.scratch/<feature>/run.md`:

```
| 03 | local | PASS | exit=0 | src/a.py, tests/test_a.py | none | - |
```

Slash commands (run in any repo):

| Command | Purpose |
|---|---|
| `/dual-setup` | (TODO rename this) Scaffold the repo (ticket dirs, domain docs, build/test commands) and verify the Antigravity install |
| `/grill` | Socratic interview that also builds the project domain model |
| `/to-spec` | Turn the conversation into an engineering spec (seam analysis first) |
| `/to-tickets` | Decompose the spec into vertical-slice tickets with a machine-checkable contract and `Lane: local\|heavy` |
| `/implement` | Orchestrator: work the ticket DAG via `local_builder` / `agy_build` / `fallback_builder`, verify every result, record `run.md` |
| `/review` | Two-axis code review (Standards + Spec) as parallel subagents, plus the full test suite and an optional read-only Antigravity second opinion |

Supporting skills: `grilling`, `domain-modeling`, `tdd`, `code-review` (look at them if you feel curios).

## Agents

Primary agents:

| Agent | Purpose |
|---|---|
| `build` | Default daily driver — full tool access |
| `architect` | Lead Architect — grills, specs, tickets, review; never implements or dispatches |
| `orchestrator` | Implementation driver — dispatches builders, verifies results, audits scope, records `run.md`; no design authority |
| `deep-researcher` | Deep research orchestrator: two-phase workflow (approved outline → sub-agent scraping → verified matrix → `report.md` with cited sources) |

Each workflow agent is a Markdown file in `agents/` — YAML frontmatter holds the config, the body is the system prompt. `build` stays a one-line model overlay in `opencode.json` so the built-in prompt and permissions are untouched.

Subagents: `local_builder` and `fallback_builder` (both hidden — dispatched by `orchestrator`, never user-facing), plus OpenCode's built-in `general` and `explore`.

## Heavy lane (Antigravity)

The heavy lane delegates `Lane: heavy` tickets to Google's Antigravity CLI, driven by two custom tools:

- **`agy_build`** — runs `~/.local/bin/agy-run.sh`, which invokes `agy` in the main working tree and returns a compact JSON result (`status`, `test_status`, `changed_files`, `out_of_scope_files`, `iteration_diffstat`, `summary`, …).
- **`agy_review`** — a read-only second opinion on a spec or diff.

Safety properties:

- The wrapper runs the ticket's **verification command itself** and reports ground truth — it never trusts `agy`'s self-reported success. 
- **Read-only Git**: the wrapper uses git as a sensor only. A `git` shim blocks mutating subcommands for `agy`, and the agents' shell permissions allow only read-only git commands.
- Pre/post snapshots live under `~/.local/state/agy-logs/` — never inside the repo.
- **Privacy toggle**: if `<repo>/.privacy` or `~/.config/opencode/.privacy` exists, or `OPENCODE_PRIVACY` is set, every `agy` surface is blocked at three layers (PATH shim, wrapper, OpenCode plugin hook) and work is routed to `fallback_builder`.
- Guard scripts: `~/.local/agy-guard/bin/agy` (privacy shim), `~/.local/agy-guard/bin/git` (read-only git shim), `~/.local/bin/agy-privacy-check` (resolver), `~/.local/bin/agy-run.sh` (wrapper). The repo copy under `agy_bin/` is the source of truth.
- **Privacy / ZDR**: the standard lane runs on **OpenCode Go**, whose retention and training policy is configured once per workspace in the Console under **Settings › Privacy** (there is no per-request ZDR switch). If a repo is routed to OpenRouter instead, `/dual-setup` can pin that project by writing `.opencode/opencode.json` with `providers.openrouter.body.provider = { zdr: true, data_collection: "deny" }`, merged into every OpenRouter request for that repo only. It is deliberately not global: OpenRouter treats request-level ZDR as an OR with the account setting, so a global pin could never be relaxed per project.

## Skills

| Skill | Description |
|---|---|
| `grilling` | Relentless Socratic interview that resolves every branch of a design before any code is written |
| `domain-modeling` | Maintains the project's ubiquitous language (`GLOSSARY.md`) and records hard decisions as ADRs |
| `tdd` | Red-green-refactor loop with strict scope guards — smallest failing test first |
| `code-review` | Two-axis review (Standards + Spec) run as parallel subagents, with a Fowler smell baseline |
| `active-mentor` | Programming mentor for active learning: Socratic guidance, graduated hints, katas and TDD exercises |
| `research` | Conducts preliminary research against primary sources and generates a validated research outline |
| `research-add-fields` / `research-add-items` | Extend an existing research outline with new field definitions or research objects |
| `research-deep` | Fans out one independent agent per research item for deep investigation |
| `research-report` | Condenses the deep-research results into a cited markdown report |
| `technical-writer-helper` | Dual-layered critique co-pilot (tone/style + logic/structure) for technical reports, aligned to publisher templates (IEEE, ACM, ...) — never edits without permission |
| `frontend-slides` | Generates zero-dependency, animation-rich HTML presentations (or converts PPTX) via visual style discovery |
| `openscad` | Creates versioned OpenSCAD (`.scad`) models for 3D printing, renders previews, and iterates visually — entry point of the CAD pipeline |
| `preview-scad` | Renders any `.scad` file to a PNG for visual inspection and self-correction |
| `export-stl` | Converts a finalized `.scad` file to STL with geometry validation (non-manifold, self-intersection, degenerate faces) |

## Setup

Requires **OpenCode 2** (`opencode --version` → `2.x`). Plugins use the V2 `Plugin.define` API; the V1 `@opencode-ai/plugin` SDK is no longer used and `@opencode/plugin` is provided by the runtime, so this directory needs no `node_modules`.

1. Install [opencode](https://opencode.ai), then copy this directory to `~/.config/opencode/`.
2. **Local model**: point `providers.llamacpp.settings.baseURL` at your llama.cpp OpenAI-compatible endpoint (currently `http://turing:8080/v1`).
3. **Frontier model**: connect **OpenCode Go** via `/connect` and select a Go model — the architect's and orchestrator's model is one line each in `agents/architect.md` and `agents/orchestrator.md` (`opencode-go/deepseek-v4.1-flash`). Any other provider works too; keep the model reference in sync in the root `model` (`opencode.json`), `agents/architect.md`, `agents/orchestrator.md`, and `agents/fallback_builder.md`.
4. **Antigravity**: install and authenticate the `agy` CLI once (interactive `agy` sign-in). Then install the guard scripts as symlinks from this repo:
   ```
   ~/.config/opencode/agy_bin/install.sh
   ```
   and put the shim dir ahead of `~/.local/bin` in your shell profile:
   ```
   export PATH="$HOME/.local/agy-guard/bin:$PATH"
   ```
   Toggle privacy with `touch .privacy` (per repo) or `touch ~/.config/opencode/.privacy` (global).
5. In a target repo, run `/dual-setup` once, then follow the command chain above.
