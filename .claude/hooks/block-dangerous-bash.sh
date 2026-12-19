#!/usr/bin/env bash
# PreToolUse hook: blocks clearly destructive shell commands.
# Input: JSON on stdin. Exit 2 = block, message on stderr goes to Claude.
cmd=$(jq -r '.tool_input.command // ""')
if echo "$cmd" | grep -Eq 'rm -rf (/|~|\$HOME)( |$)|git push (-f|--force)'; then
  echo "Blocked by .claude/hooks/block-dangerous-bash.sh: $cmd" >&2
  exit 2
fi
exit 0
