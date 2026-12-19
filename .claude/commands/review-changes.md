---
description: Review the current uncommitted changes for bugs
allowed-tools: Bash(git diff:*), Bash(git status), Read, Grep
---

Review this diff for correctness bugs and broken rules from CLAUDE.md. List findings, most severe first.

!`git status --short`
!`git diff HEAD`

Extra focus: $ARGUMENTS
