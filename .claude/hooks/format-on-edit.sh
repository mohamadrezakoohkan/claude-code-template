#!/usr/bin/env bash
# PostToolUse hook: format the edited file with the project's Prettier.
file=$(jq -r '.tool_input.file_path // ""')
[ -z "$file" ] && exit 0
prettier="$CLAUDE_PROJECT_DIR/node_modules/.bin/prettier"
[ -x "$prettier" ] || exit 0
case "$file" in
  *.ts|*.tsx|*.js|*.css|*.json|*.md) "$prettier" --write --log-level silent "$file" >/dev/null 2>&1 ;;
  *) ;;
esac
exit 0
