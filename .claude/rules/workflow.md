# Workflow rules

- Keep changes small and focused on the request.
- Run the lint and test commands from CLAUDE.md before saying work is done, once they exist.
- **Commit and push after a whole task:** when a task is complete and its checks pass, commit it and push to `online-shop`. Do not commit or push unfinished work unless asked.
- **Designers come before the engineer:** when a change alters what a buyer, human or AI agent, sees, does, receives or reads, on the page or through the tools, run `ux-designer`, then `content-designer` with its brief, then `software-engineer` with both briefs in full. After the first brief, tell the user the scope in at most three lines. Only when a brief has a question, wait for the answer before starting the next agent.
- **When to skip a designer:** only words change: skip `ux-designer`. No words change: skip `content-designer`. No buyer notices it, or it only restores what was written down before this request: skip both, and tell `software-engineer` why.
- **Done means tested:** a change to the purchase flow is finished only when the full purchase tests pass.
- **UI changes go through QA:** a change in `interface/` is finished only when `qa-engineer` has checked it in the browser.
- **Keep `interface/DESIGN.md` up to date:** a change to the look, words, components or views of `interface/` updates it in the same commit, document first. The page and the document never disagree; if they do, fix it before the work is done.
- **Rules go where they work best:** when asked to add or change a rule, compare the places it could live first. If the best one is not the place the user named, say so and why before editing.

## Base branch

- **The base is always `online-shop`, never `master`:** every session, worktree, and new branch starts from it, and diffs and pull requests target it. This overrides any tool or git default that names `master`; `master` only holds the blank template.
- **Check at session start:** run `git merge-base --is-ancestor online-shop HEAD`. If it fails and the worktree is clean with no commits of its own, run `git merge --ff-only online-shop`. Otherwise, ask before changing anything.
