#!/usr/bin/env bash
# Shared helpers, sourced by the other scripts (not executed directly).
# shellcheck shell=bash

log() {
  printf '[%s %s] %s\n' "${LOG_TAG:-linkly}" "$(date -u +%H:%M:%S)" "$*" >&2
}

die() {
  log "ERROR: $*"
  exit 1
}

require_cmd() {
  local cmd
  for cmd in "$@"; do
    command -v "$cmd" >/dev/null 2>&1 || die "required command '$cmd' not found"
  done
}

require_env() {
  local name
  for name in "$@"; do
    [[ -n "${!name:-}" ]] || die "environment variable $name must be set"
  done
}

# Appends markdown lines (one per argument) to the GitHub Actions job summary in CI.
summary() {
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf '%s\n' "$@" >>"$GITHUB_STEP_SUMMARY"
  fi
}
