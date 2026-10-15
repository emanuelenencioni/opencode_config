import type { Plugin } from "@opencode-ai/plugin"

// Path to the centralized fail-closed privacy resolver.
const CHECK = `${process.env.HOME}/.local/bin/agy-privacy-check`

// Matches bash commands that invoke agy / agy-run.sh / agy.real, anywhere on PATH.
const AGY_RE = /(^|[;&|()\s])([\w./-]*\/)?agy(-run\.sh|\.real)?(\s|$)/

/**
 * Layer 3 of the fail-closed privacy guard.
 *
 * Blocks `agy_build` / `agy_review` tool calls (and bash commands that invoke `agy`)
 * when privacy mode is ON. Returns immediately, in memory, for any unrelated tool call
 * so there is no per-call process overhead.
 */
export const PrivacyGuard: Plugin = async ({ $ }) => {
  return {
    "tool.execute.before": async (input, output) => {
      const tool = input.tool
      let relevant = false

      if (tool === "agy_build" || tool === "agy_review") {
        relevant = true
      } else if (tool === "bash") {
        const cmd = String((output as { args?: { command?: unknown } })?.args?.command ?? "")
        if (AGY_RE.test(cmd)) relevant = true
      }

      if (!relevant) return

      let code = 1
      try {
        const res = await $`${CHECK}`.quiet().nothrow()
        code = res.exitCode
      } catch {
        code = 1 // missing/erroring checker → fail closed
      }

      if (code !== 0) {
        throw new Error(
          "Privacy mode ON (or privacy check failed) — Antigravity disabled. " +
            "Delegate to fallback_builder.",
        )
      }
    },
  }
}
