#!/usr/bin/env bash
# PostToolUse hook: format the edited file. Add the project formatter when the stack is chosen.
file=$(jq -r '.tool_input.file_path // ""')
[ -z "$file" ] && exit 0
case "$file" in
  # *.ts|*.tsx|*.js) npx prettier --write "$file" >/dev/null 2>&1 ;;
  # *.py) ruff format "$file" >/dev/null 2>&1 ;;
  # *.swift) swiftformat "$file" >/dev/null 2>&1 ;;
  *) ;;
esac
exit 0
