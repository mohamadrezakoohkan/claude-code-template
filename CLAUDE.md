# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Online Shop: a general-purpose online shop for humans and AI agents.

> If something is not decided here, ask before assuming an answer.

## Product definition

- **Purpose:** Get the fundamentals of a general-purpose online shop right. It does not target one specific problem. Bioscience is one category in it.
- **Customers:** Humans and AI agents.
- **What we sell:** Physical products, digital products, and services.
- **Core flow:** Find → cart → checkout → pay → receive, the same for humans and agents. "Receive" means shipping for physical products, a download for digital products, and a booking for services. "Pay" is always simulated.
- **Out of scope:** No marketplace with outside sellers, no subscriptions, no auctions. No real payments for now: no payment provider, no real cards, no real money. No hosting for now: the shop runs only on the owner's computer.
- **Success means:** A human or an agent can complete a purchase of every product type, from find to receive, without help.

### Shop pillars

Every buyer, human or AI agent, has these four questions in any shop. The landing page answers them first, in this order:

1. **Value: what can I get?** Physical products, digital products and services.
2. **Price: what does it cost?** The full price on every product, with nothing added later.
3. **Trust: what do I risk?** The terms come before the cart, not just before payment.
4. **Receiving: how do I get it?** Collect it, download it, or book a time.

**General purpose, no theme:** names, texts, sample products and pictures fit any shop. Never invent a brand, a niche or a story for it. If one seems needed, ask first. The only exception, asked for by the owner, is the category Bioscience: it still has no brand and no story, and the landing page never names it.

## Technology philosophy

- **Principles:**
  1. **One core for both:** humans and agents use the same API; the website is just one client of it.
  2. **Simple first:** choose the simplest design that works; add complexity only when a real need appears.
  3. **Boring tech:** prefer proven tools over new ones.
  4. **Easy to analyze:** anyone, human or agent, can read the structure and understand it quickly.
- **Trade-offs:**
  1. **Clarity over cleverness:** longer, obvious code beats short, tricky code.
  2. **Correctness over speed:** for money, stock, and orders, being right beats being fast.
  3. **One app over many services:** keep one codebase and one deployment until that really hurts.
  4. **Consistency over freedom:** solve the same kind of problem the same way everywhere.
- **Avoid:**
  1. **Microservices:** they contradict "one app over many services".
  2. **Website-only features:** if the API can't do it, agents can't either.
  3. **Building our own login security, or real payments later:** use proven providers; mistakes here are costly. Exception: an account is eight random words made by the shop, see "Account" in `PRODUCT_RULES.md`. As soon as buyers choose words, recover them by email or pay real money, use a proven provider.
  4. **Adding a dependency for something small:** each one is more to learn, update, and trust.

## Stack and structure

- **Interface:** A Claude artifact. It holds no business logic and calls the backend through a Claude connector (MCP). Its look, words and components follow `interface/DESIGN.md`.
- **Backend:** One small server that owns products, stock, orders, and simulated payments. The artifact and agents use the same connector.
- **Backend stack:** TypeScript, the official MCP TypeScript SDK, and PostgreSQL. Everything runs inside the project folder or a container.
- **Folders:** Create each one when it gets its first code. `connector/` is the only way in from outside.

```text
interface/      the artifact page
backend/
  catalog/      find: products, prices, stock
  cart/         cart
  orders/       checkout and order status
  payments/     pay: simulated, no real provider
  delivery/     receive: shipping, download, booking
  accounts/     eight words that open every purchase
  connector/    the MCP tools the artifact and agents call
database/       table definitions and changes
tests/          full purchases, from find to receive
```

## Commands

- **Before anything else after a restart:** `colima start` starts Docker, which runs the database container.
- **Run:** `npm run dev` starts the database container and the backend.
- **Shop page:** `npm run page` shows the page in a normal browser, while `npm run dev` runs. It also lists how to see each failure.
- **Claude app:** the Claude app starts `backend/start-stdio.ts` itself. "Add the shop to the Claude app" in `PRODUCT_RULES.md` says how to set that up.
- **Preview:** `npm run preview` builds the whole shop as static files in `tests/preview/built/`, to publish as a private Claude artifact and see the shop away from this computer. It serves one person on one device over one database connection, so it never proves that stock or payments are safe when buyers come at the same time, and agents cannot reach it.
- **Test:** `npm test` runs the full purchase tests. It needs Docker too, and never touches the development data.
- **Typecheck:** `npm run typecheck` checks the types.

## Claude Code setup in this repo

- `.claude/settings.json` – shared permissions, hooks, env. Personal overrides go in `.claude/settings.local.json` (git-ignored).
- `.claude/rules/` – topic rules, imported below.
- `.claude/commands/` – slash commands (`/first-principles-review`).
- `.claude/skills/` – skills Claude loads when relevant.
- `.claude/agents/` – subagents (`ux-designer`, `content-designer`, `software-engineer`, `qa-engineer`, `code-reviewer`, `test-runner`, `harness-engineer`).
- `.claude/hooks/` – scripts called by hooks in `settings.json`.
- `.claude/output-styles/` – custom output styles.
- `.mcp.json` – project MCP servers (`playwright`: a real browser, used by `qa-engineer`).
- `CLAUDE.local.md` – personal notes, git-ignored.

## Rules

@.claude/rules/workflow.md
