# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

<PROJECT_NAME>: one-line description. New project: there is no source code, build system or tests yet. Update this file as soon as they exist.

## Commands

<!-- Fill in when the stack is chosen. Keep only commands that are real. -->
- Build: `TODO`
- Lint / format: `TODO`
- All tests: `TODO`
- One test: `TODO`

## Architecture

<!-- Describe the big picture: main modules, how data flows between them, and anything that needs several files to understand. -->
TODO

## Claude Code setup in this repo

- `.claude/settings.json` – shared permissions, hooks, env. Personal overrides go in `.claude/settings.local.json` (git-ignored).
- `.claude/rules/` – topic rules, imported below.
- `.claude/commands/` – slash commands (`/review-changes`, `/plan-feature`).
- `.claude/skills/` – skills Claude loads when relevant.
- `.claude/agents/` – subagents (`code-reviewer`, `test-runner`).
- `.claude/hooks/` – scripts called by hooks in `settings.json`.
- `.claude/output-styles/` – custom output styles.
- `.mcp.json` – project MCP servers (none yet).
- `CLAUDE.local.md` – personal notes, git-ignored.

## Rules

@.claude/rules/workflow.md
