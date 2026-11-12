import { Plugin } from "@opencode/plugin"
import { spawn } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

/**
 * Antigravity heavy lane (OpenCode 2 plugin).
 *
 * Registers the `agy_build` / `agy_review` tools and the fail-closed privacy guard
 * that used to live in `tools/agy.ts` + `plugins/privacy-guard.ts` (V1 APIs that
 * OpenCode 2 no longer loads).
 *
 * Safety properties are unchanged:
 *  - the wrapper (`agy-run.sh`) runs git read-only and owns all snapshots;
 *  - every invocation first consults `agy-privacy-check` and fails closed;
 *  - the guard also blocks `agy` appearing in any shell command;
 *  - permission action `agy_build` / `agy_review` is asserted, so per-agent deny
 *    rules keep the builders away from the heavy lane.
 */

const HOME = process.env.HOME ?? ""
const AGY_RUN = join(HOME, ".local/bin/agy-run.sh")
const PRIVACY_CHECK = join(HOME, ".local/bin/agy-privacy-check")

// Matches shell commands that invoke agy / agy-run.sh / agy.real, anywhere on PATH.
const AGY_RE = /(^|[;&|()\s])([\w./-]*\/)?agy(-run\.sh|\.real)?(\s|$)/
const STDERR_TAIL = 4000

interface RunResult {
  code: number | null
  stdout: string
  stderr: string
  error?: string
}

/** The subset of the tool-execution context this plugin relies on. */
interface ExecuteContext {
  readonly sessionID: string
  readonly agent: string
  readonly messageID: string
  readonly id: string
  readonly signal: AbortSignal
}

/** The subset of the plugin context used to resolve the session's directory. */
interface SessionDirectoryContext {
  readonly session: {
    get: (input: { sessionID: string }) => Promise<unknown>
  }
}

function runProcess(command: string, args: string[], signal?: AbortSignal): Promise<RunResult> {
  return new Promise((resolve) => {
    let settled = false
    const settle = (result: RunResult) => {
      if (settled) return
      settled = true
      resolve(result)
    }

    let child
    try {
      child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], ...(signal ? { signal } : {}) })
    } catch (err) {
      settle({ code: null, stdout: "", stderr: "", error: err instanceof Error ? err.message : String(err) })
      return
    }

    let stdout = ""
    let stderr = ""
    child.stdout?.on("data", (chunk) => {
      stdout += String(chunk)
    })
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk)
    })
    child.on("error", (err) => settle({ code: null, stdout, stderr, error: err.message }))
    child.on("close", (code) => settle({ code, stdout, stderr }))
  })
}

/** Fail closed: any non-zero exit, missing binary or spawn error counts as "privacy ON". */
async function privacyBlocks(): Promise<boolean> {
  const result = await runProcess(PRIVACY_CHECK, [])
  return result.code !== 0
}

async function readSessionDirectory(
  ctx: SessionDirectoryContext,
  sessionID: string,
): Promise<string | undefined> {
  try {
    const session = (await ctx.session.get({ sessionID })) as { directory?: string } | undefined
    if (typeof session?.directory === "string" && session.directory && session.directory !== "/") {
      return session.directory
    }
  } catch {
    // fall through to the plugin location
  }
  return undefined
}

export default Plugin.define({
  id: "antigravity",

  async setup(ctx) {
    const errorEnvelope = (message: string, extra: Record<string, unknown> = {}) =>
      JSON.stringify({ status: "ERROR", message, ...extra })

    const callWrapper = async (args: string[], prompt: string, signal?: AbortSignal) => {
      const dir = await mkdtemp(join(tmpdir(), "agy-prompt-"))
      const promptFile = join(dir, "prompt.txt")
      try {
        await writeFile(promptFile, prompt, "utf8")
        const result = await runProcess(AGY_RUN, [...args, "--prompt-file", promptFile], signal)

        if (result.error) {
          return errorEnvelope("agy-run.sh could not be started", {
            spawn_error: result.error,
            wrapper_exit_code: result.code,
            wrapper_stderr: result.stderr.trim().slice(-STDERR_TAIL) || undefined,
          })
        }

        const trimmed = result.stdout.trim()
        if (!trimmed) {
          return errorEnvelope("wrapper produced no output", {
            wrapper_exit_code: result.code,
            wrapper_stderr: result.stderr.trim().slice(-STDERR_TAIL) || undefined,
          })
        }

        const stderrTail = result.stderr.trim().slice(-STDERR_TAIL)
        try {
          const parsed = JSON.parse(trimmed) as Record<string, unknown>
          if (stderrTail && parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            parsed.wrapper_stderr = stderrTail
          }
          return JSON.stringify(parsed)
        } catch {
          return errorEnvelope("wrapper produced non-JSON output", {
            wrapper_exit_code: result.code,
            wrapper_stdout_tail: trimmed.slice(-STDERR_TAIL),
            wrapper_stderr: stderrTail || undefined,
          })
        }
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
      }
    }

    const resolveRepo = async (sessionID: string): Promise<string> => {
      const sessionDir = await readSessionDirectory(ctx, sessionID)
      if (sessionDir) return sessionDir
      const location = ctx.location?.directory
      if (location && location !== "/") return location
      return ctx.location.project.canonical
    }

    const guard = async (action: "agy_build" | "agy_review", context: ExecuteContext) => {
      await ctx.permission.assert({
        sessionID: context.sessionID,
        agent: context.agent,
        action,
        resources: ["*"],
        save: ["*"],
        source: { type: "tool", messageID: context.messageID, id: context.id },
      })

      if (await privacyBlocks()) {
        throw new Error(
          "Privacy mode ON (or privacy check failed) — Antigravity disabled. " +
            "Delegate to fallback_builder.",
        )
      }
    }

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "agy_build",
        description:
          "Run the Antigravity (agy) heavy-lane builder on a ticket in the main working tree. " +
          "Read-only git; the user owns commits. Returns compact JSON " +
          "{status, agy_exit_code, test_status, test_output_tail, changed_files, untracked_files, " +
          "out_of_scope_files, iteration_diffstat, summary}.",
        input: {
          type: "object",
          properties: {
            ticket_id: { type: "string", description: "Ticket identifier (used for logs and iteration-diff tracking)." },
            prompt: {
              type: "string",
              description: "Full ticket spec, acceptance criteria, and (on escalation) the prior error summary.",
            },
            target_files: {
              type: "array",
              items: { type: "string" },
              description: "Expected files/dirs to be created or modified (used for the scope audit).",
            },
            verify_cmd: {
              type: "string",
              description: "Exact test/lint command to run for ground-truth verification after agy exits.",
            },
            effort: {
              type: "string",
              enum: ["high", "medium", "low"],
              description: "Reasoning effort level (default: high).",
            },
          },
          required: ["ticket_id", "prompt", "target_files", "verify_cmd"],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const args = input as {
            ticket_id: string
            prompt: string
            target_files: string[]
            verify_cmd: string
            effort?: "high" | "medium" | "low"
          }

          await guard("agy_build", context)

          const repo = await resolveRepo(context.sessionID)
          const result = await callWrapper(
            [
              "build",
              "--ticket-id", args.ticket_id,
              "--effort", args.effort ?? "high",
              "--verify-cmd", args.verify_cmd,
              "--target-files", args.target_files.join("\n"),
              "--repo", repo,
            ],
            args.prompt,
            context.signal,
          )

          return { content: result, metadata: { tool: "agy_build", ticket: args.ticket_id } }
        },
      })

      editor.add({
        name: "agy_review",
        description:
          "Read-only second opinion from Antigravity (agy --mode plan) on a spec or plan. " +
          "Returns compact JSON {status, agy_exit_code, summary}.",
        input: {
          type: "object",
          properties: {
            review_id: { type: "string", description: "Identifier for the review log." },
            prompt: {
              type: "string",
              description: "Review instructions and paths to the specs/plans/diffs to critique.",
            },
          },
          required: ["review_id", "prompt"],
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const args = input as { review_id: string; prompt: string }

          await guard("agy_review", context)

          const repo = await resolveRepo(context.sessionID)
          const result = await callWrapper(
            ["review", "--review-id", args.review_id, "--repo", repo],
            args.prompt,
            context.signal,
          )

          return { content: result, metadata: { tool: "agy_review", review: args.review_id } }
        },
      })
    })

    // Layer 3 of the fail-closed privacy guard: block `agy` whenever it is reached
    // through our own tools or through any shell command.
    await ctx.tool.hook("execute.before", async (event) => {
      let relevant = false

      if (event.tool === "agy_build" || event.tool === "agy_review") {
        relevant = true
      } else if (event.tool === "shell") {
        const command = String((event.input as { command?: unknown } | undefined)?.command ?? "")
        if (AGY_RE.test(command)) relevant = true
      }

      if (!relevant) return

      if (await privacyBlocks()) {
        throw new Error(
          "Privacy mode ON (or privacy check failed) — Antigravity disabled. " +
            "Delegate to fallback_builder.",
        )
      }
    })

    return () => {
      // Hook and tool registrations are disposed with the plugin.
    }
  },
})
