import { tool } from "@opencode-ai/plugin"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { unlink } from "node:fs/promises"
import { randomUUID } from "node:crypto"

const AGY_RUN = `${process.env.HOME}/.local/bin/agy-run.sh`

// Resolve the target repo. opencode sets `worktree` to "/" when the session is not
// inside a git repo, so never trust "/" — fall back to the session directory instead.
function resolveRepo(context: { directory?: string; worktree?: string }): string {
  const wt = context.worktree
  const dir = context.directory
  if (wt && wt !== "/") return wt
  if (dir && dir !== "/") return dir
  return dir || wt || process.cwd()
}

async function callWrapper(extraArgs: string[], prompt: string): Promise<string> {
  const pf = join(tmpdir(), `agy-prompt-${randomUUID()}.txt`)
  await Bun.write(pf, prompt)
  try {
    const proc = Bun.spawn([AGY_RUN, ...extraArgs, "--prompt-file", pf], {
      stdout: "pipe",
      stderr: "pipe",
    })
    const [out, err] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ])
    const code = await proc.exited
    // Never write to process.stderr/stdout: that IS the opencode TUI terminal.
    // Surface the wrapper's stderr to the planner through the tool result instead.
    const errTail = err.trim().slice(-4000)
    const trimmed = out.trim()
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed)
        if (errTail && parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          parsed.wrapper_stderr = errTail
        }
        return JSON.stringify(parsed)
      } catch {
        return JSON.stringify({
          status: "ERROR",
          message: "wrapper produced non-JSON output",
          wrapper_exit_code: code,
          wrapper_stdout_tail: trimmed.slice(-4000),
          wrapper_stderr: errTail || undefined,
        })
      }
    }
    return JSON.stringify({
      status: "ERROR",
      message: "wrapper produced no output",
      wrapper_exit_code: code,
      wrapper_stderr: errTail || undefined,
    })
  } finally {
    await unlink(pf).catch(() => {})
  }
}

export const build = tool({
  description:
    "Run the Antigravity (agy) heavy-lane builder on a ticket in the main working tree. " +
    "Read-only git; the user owns commits. Returns compact JSON " +
    "{status, agy_exit_code, test_status, test_output_tail, changed_files, untracked_files, " +
    "out_of_scope_files, iteration_diffstat, summary}.",
  args: {
    ticket_id: tool.schema
      .string()
      .describe("Ticket identifier (used for logs and iteration-diff tracking)."),
    prompt: tool.schema
      .string()
      .describe("Full ticket spec, acceptance criteria, and (on escalation) the prior error summary."),
    target_files: tool.schema
      .array(tool.schema.string())
      .describe("Expected files/dirs to be created or modified (used for the scope audit)."),
    verify_cmd: tool.schema
      .string()
      .describe("Exact test/lint command to run for ground-truth verification after agy exits."),
    effort: tool.schema
      .enum(["high", "medium", "low"])
      .optional()
      .describe("Reasoning effort level (default: high)."),
  },
  async execute(args, context) {
    const repo = resolveRepo(context)
    return callWrapper(
      [
        "build",
        "--ticket-id", args.ticket_id,
        "--effort", args.effort ?? "high",
        "--verify-cmd", args.verify_cmd,
        "--target-files", args.target_files.join("\n"),
        "--repo", repo,
      ],
      args.prompt,
    )
  },
})

export const review = tool({
  description:
    "Read-only second opinion from Antigravity (agy --mode plan) on a spec or plan. " +
    "Returns compact JSON {status, agy_exit_code, summary}.",
  args: {
    review_id: tool.schema.string().describe("Identifier for the review log."),
    prompt: tool.schema
      .string()
      .describe("Review instructions and paths to the specs/plans/diffs to critique."),
  },
  async execute(args, context) {
    const repo = resolveRepo(context)
    return callWrapper(["review", "--review-id", args.review_id, "--repo", repo], args.prompt)
  },
})
