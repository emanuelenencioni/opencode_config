#!/usr/bin/env bash
# agy-run.sh — Antigravity heavy-lane wrapper for opencode orchestration.
#
# READ-ONLY git only; never mutates git. The user owns commits/branches.
# Emits a compact JSON object on stdout. Diagnostics go to stderr.
#
# Usage:
#   agy-run.sh build  --ticket-id ID --repo DIR --prompt-file F \
#                     [--effort high|medium|low] [--verify-cmd CMD] [--target-files "MULTI\nLINE"]
#   agy-run.sh review --review-id ID --repo DIR --prompt-file F
#
set -uo pipefail

HOME_DIR="${HOME}"
GUARD_BIN="${HOME_DIR}/.local/agy-guard/bin"
AGY_SHIM="${GUARD_BIN}/agy"
PRIVACY_CHECK="${HOME_DIR}/.local/bin/agy-privacy-check"
MODEL_BASE="gemini-3.8-flash"

BUILD_PRINT_TIMEOUT="900s"
BUILD_OUTER_TIMEOUT=960
REVIEW_PRINT_TIMEOUT="600s"
REVIEW_OUTER_TIMEOUT=660
LOG_ROOT="${HOME_DIR}/.local/state/agy-logs"

log() { printf '%s\n' "$*" >&2; }
JSON_EMITTED=0
json_emit() { JSON_EMITTED=1; jq -n "$@"; }
have() { command -v "$1" >/dev/null 2>&1; }
user_systemd_ok() { [ -n "${XDG_RUNTIME_DIR:-}" ] && [ -d "${XDG_RUNTIME_DIR}/systemd" ] && have systemd-run; }

# Guarantee a JSON envelope on stdout even on a hard failure (set -u, syntax error, ...),
# so the planner always receives a structured result instead of empty output.
on_exit() {
  local rc=$?
  if [ "${JSON_EMITTED:-0}" != "1" ]; then
    json_emit --argjson rc "$rc" \
      '{status:"ERROR", message:("agy-run.sh exited unexpectedly (code "+($rc|tostring)+")"), agy_exit_code:$rc}'
  fi
}
trap on_exit EXIT

AGY_RC=""; AGY_OUT=""; AGY_ERR=""

# --- parse args ---
cmd="${1:-}"; shift || true
ticket_id=""; review_id=""; repo=""; prompt_file=""; verify_cmd=""; target_files=""; effort="high"
while [ $# -gt 0 ]; do
  case "$1" in
    --ticket-id)    ticket_id="${2:-}"; shift 2 ;;
    --review-id)    review_id="${2:-}"; shift 2 ;;
    --repo)         repo="${2:-}"; shift 2 ;;
    --prompt-file)  prompt_file="${2:-}"; shift 2 ;;
    --verify-cmd)   verify_cmd="${2:-}"; shift 2 ;;
    --target-files) target_files="${2:-}"; shift 2 ;;
    --effort)       effort="${2:-}"; shift 2 ;;
    *) log "agy-run.sh: ignoring unknown arg: $1"; shift ;;
  esac
done

[ -n "$repo" ] || repo="$(pwd)"
case "$repo" in
  /|"") json_emit '{status:"ERROR", message:"refusing to operate on filesystem root (/) — pass a real project directory"}'; exit 0 ;;
esac
cd "$repo" 2>/dev/null || { json_emit --arg m "cannot cd to repo: $repo" '{status:"ERROR", message:$m}'; exit 0; }

# --- privacy (fail-closed) ---
if ! "$PRIVACY_CHECK"; then
  json_emit '{status:"PRIVACY_BLOCKED", message:"Privacy mode ON — Antigravity disabled. Delegate to fallback_builder."}'
  exit 0
fi

# --- git precondition (the wrapper uses git as its read-only sensor) ---
if ! git rev-parse --git-dir >/dev/null 2>&1; then
  json_emit --arg m "not a git repository: $repo" '{status:"ERROR", message:$m}'
  exit 0
fi
repo_hash="$(printf '%s' "$repo" | sha256sum | cut -c1-16)"

# --- prompt ---
if [ -z "$prompt_file" ] || [ ! -r "$prompt_file" ]; then
  json_emit '{status:"ERROR", message:"missing or unreadable --prompt-file"}'; exit 0
fi
PROMPT="$(cat "$prompt_file")"
[ -n "$PROMPT" ] || { json_emit '{status:"ERROR", message:"empty prompt"}'; exit 0; }

# --- run agy ---
run_agy() {
  # $1 = accept-edits|plan ; $2 = print-timeout ; $3 = outer timeout seconds
  local exec_mode="$1" ptimeout="$2" outer="$3"
  # Gemini 3.8 Flash encodes reasoning effort in the model slug (…-high/-medium/-low)
  # and does NOT accept --effort, so map effort -> model slug instead of passing the flag.
  local model="${MODEL_BASE}-${effort}"
  local -a agyargs=(-p "$PROMPT" --output-format json --model "$model")
  if [ "$exec_mode" = "plan" ]; then
    agyargs+=(--mode plan --print-timeout "$ptimeout")
  else
    agyargs+=(--mode accept-edits --dangerously-skip-permissions --print-timeout "$ptimeout")
  fi

  local -a runner
  if user_systemd_ok; then
    runner=(systemd-run --user --scope --quiet timeout --kill-after=10s "${outer}s")
  else
    log "agy-run.sh: user systemd unavailable — falling back to plain timeout"
    runner=(timeout --kill-after=10s "${outer}s")
  fi

  local out err; out="$(mktemp)"; err="$(mktemp)"
  PATH="${GUARD_BIN}:$PATH" \
  GIT_SSH_COMMAND=/bin/false GIT_TERMINAL_PROMPT=0 NPM_CONFIG_YES=true PIP_NO_INPUT=1 \
    "${runner[@]}" "$AGY_SHIM" "${agyargs[@]}" >"$out" 2>"$err"
  AGY_RC=$?
  AGY_OUT="$(cat "$out")"

  # Non-TTY fallback (historical bug #76): empty stdout → retry under a pty via `script`.
  if [ -z "$(printf '%s' "$AGY_OUT" | tr -d '[:space:]')" ] && have script; then
    log "agy-run.sh: empty stdout — retrying under a pty"
    local cmdstr
    cmdstr="$(printf '%q ' env "PATH=${GUARD_BIN}:$PATH" GIT_SSH_COMMAND=/bin/false \
              GIT_TERMINAL_PROMPT=0 NPM_CONFIG_YES=true PIP_NO_INPUT=1 \
              "${runner[@]}" "$AGY_SHIM" "${agyargs[@]}")"
    script -qefc "$cmdstr" /dev/null >"$out" 2>"$err"
    AGY_RC=$?
    AGY_OUT="$(sed -e 's/\x1b\[[0-9;?]*[a-zA-Z]//g' -e 's/\r/\n/g' "$out")"
  fi

  AGY_ERR="$(tail -c 4000 "$err" 2>/dev/null)"
  rm -f "$out" "$err"
}

extract_summary() {
  local raw="$1" s
  s="$(printf '%s' "$raw" | jq -r '.response // .result.response // .structured_output // .message // empty' 2>/dev/null)"
  [ -n "$s" ] || s="$(printf '%s' "$raw" | jq -r '.error.message // .error // empty' 2>/dev/null)"
  [ -n "$s" ] || s="$(printf '%s' "$raw" | head -c 2000)"
  printf '%s' "$s"
}

checksums() {
  git ls-files --modified --others --exclude-standard -z 2>/dev/null \
    | while IFS= read -r -d '' f; do
        [ -f "$f" ] && printf '%s\t%s\n' "$(sha256sum "$f" | cut -d' ' -f1)" "$f"
      done
}

in_scope() {
  local f="$1" t
  while IFS= read -r t; do
    [ -n "$t" ] || continue
    case "$f" in
      "$t"|"$t"/*) return 0 ;;
    esac
  done <<< "$target_files"
  return 1
}

# =====================================================================
if [ "$cmd" = "build" ]; then
  [ -n "$ticket_id" ] || { json_emit '{status:"ERROR", message:"--ticket-id required for build"}'; exit 0; }
  LOGDIR="${LOG_ROOT}/${repo_hash}/${ticket_id}"
  if ! mkdir_err="$(mkdir -p "${LOGDIR}/pre" 2>&1)"; then
    json_emit --arg m "cannot create log dir ${LOGDIR}: ${mkdir_err}" '{status:"ERROR", message:$m}'
    exit 0
  fi
  git status --porcelain > "${LOGDIR}/pre/status.txt"
  git diff HEAD > "${LOGDIR}/pre/tracked.diff"
  checksums > "${LOGDIR}/pre/checksums.txt"

  run_agy accept-edits "$BUILD_PRINT_TIMEOUT" "$BUILD_OUTER_TIMEOUT"

  checksums > "${LOGDIR}/post-checksums.txt"

  # Files whose checksum changed or that are new this iteration.
  changed_this_iter="$(awk -F'\t' 'NR==FNR{pre[$2]=$1;next}{if(!($2 in pre)||pre[$2]!=$1)print $2}' \
                       "${LOGDIR}/pre/checksums.txt" "${LOGDIR}/post-checksums.txt")"
  untracked_files="$(git ls-files --others --exclude-standard 2>/dev/null)"
  changed_files="$(git ls-files --modified 2>/dev/null)"
  diffstat="$(git diff --stat HEAD 2>/dev/null | tail -n 1)"

  # Scope audit over this iteration's touched files.
  out_of_scope=""
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    in_scope "$f" || out_of_scope+="${f}"$'\n'
  done <<< "$changed_this_iter"

  # Trusted verification (ground truth — never trust agy's own report).
  if [ -n "$verify_cmd" ]; then
    vout="$(mktemp)"
    ( cd "$repo" && eval "$verify_cmd" ) >"$vout" 2>&1
    vrc=$?
    if [ $vrc -eq 0 ]; then test_status="PASS"; else test_status="FAIL"; fi
    test_tail="$(tail -n 40 "$vout")"
    rm -f "$vout"
  else
    test_status="SKIPPED"; test_tail=""
  fi

  status="OK"; [ "$AGY_RC" -eq 0 ] || status="AGY_ERROR"
  summary="$(extract_summary "$AGY_OUT")"

  json_emit \
    --arg status "$status" \
    --argjson rc "${AGY_RC:-1}" \
    --arg test_status "$test_status" \
    --arg test_tail "$test_tail" \
    --arg changed "$changed_files" \
    --arg untracked "$untracked_files" \
    --arg oos "$out_of_scope" \
    --arg diffstat "$diffstat" \
    --arg summary "$summary" \
    --arg stderr "$AGY_ERR" \
    '{status:$status, agy_exit_code:$rc, test_status:$test_status,
      test_output_tail:$test_tail,
      changed_files:($changed|split("\n")|map(select(length>0))),
      untracked_files:($untracked|split("\n")|map(select(length>0))),
      out_of_scope_files:($oos|split("\n")|map(select(length>0))),
      iteration_diffstat:$diffstat, summary:$summary,
      agy_stderr:(if $stderr=="" then null else $stderr end)}'
  exit 0
fi

# =====================================================================
if [ "$cmd" = "review" ]; then
  [ -n "$review_id" ] || { json_emit '{status:"ERROR", message:"--review-id required for review"}'; exit 0; }
  REVIEW_DIR="${LOG_ROOT}/${repo_hash}"
  mkdir -p "${REVIEW_DIR}" 2>/dev/null || true
  run_agy plan "$REVIEW_PRINT_TIMEOUT" "$REVIEW_OUTER_TIMEOUT"
  status="OK"; [ "$AGY_RC" -eq 0 ] || status="AGY_ERROR"
  summary="$(extract_summary "$AGY_OUT")"
  printf '%s\n' "$AGY_OUT" > "${REVIEW_DIR}/review-${review_id}.json" 2>/dev/null || true
  json_emit \
    --arg status "$status" \
    --argjson rc "${AGY_RC:-1}" \
    --arg summary "$summary" \
    --arg stderr "$AGY_ERR" \
    '{status:$status, agy_exit_code:$rc, summary:$summary,
      agy_stderr:(if $stderr=="" then null else $stderr end)}'
  exit 0
fi

json_emit --arg c "$cmd" '{status:"ERROR", message:("unknown subcommand: "+$c)}'
exit 0
