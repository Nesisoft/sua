# Sua — Claude Code build prompts

Use these with **Claude Code** (not Cowork), run from inside the `sua/` folder.
One phase per session. The CLAUDE.md in the repo root carries the standing rules,
so these prompts can stay short.

---

## Step 0 — one-time setup (do this first, by hand)
1. Create `sua/docs/` and move the design files into it:
   - `SUA-DEVELOPMENT-PLAN.md`, `SUA-ARCHITECTURE.md`, `sua_engine_init.sql`,
     `Sua_Business_Proposal.docx`, and the SVGs into `docs/journey/`.
2. Put `CLAUDE.md` at the repo root (`sua/CLAUDE.md`).
3. `git init` and commit the docs + CLAUDE.md as the baseline.
4. Open Claude Code in `sua/`. Optionally run `/permissions` to set how autonomous it can be.

---

## Prompt A — Phase 0 kickoff (paste once)

> You are building Sua. First read `CLAUDE.md`, then read every file in `docs/` in full —
> especially `SUA-DEVELOPMENT-PLAN.md`, `SUA-ARCHITECTURE.md`, and `sua_engine_init.sql`.
> Do not write any code yet.
>
> Then enter plan mode and produce a detailed implementation plan for **Phase 0 (Foundations) only**.
> The plan must cover:
> - scaffolding the monorepo (`api` / `mobile` / `admin` / `packages/shared`) per CLAUDE.md;
> - the NestJS API skeleton with PostgreSQL 16 + Redis 7, and a migration runner that applies
>   `docs/sua_engine_init.sql` as migration 0001 and seeds the reference data;
> - phone-OTP auth (request → verify → JWT access + refresh) with role guards;
> - object storage with signed URLs + an app-layer encryption helper for Ghana Card / KYC fields;
> - Act 843 consent capture at registration (`consents` table);
> - CI, linting, test harness, structured logging, error tracking.
>
> List the Phase 0 exit criteria from the development plan and state how each will be verified.
> **Stop after presenting the plan and wait for my approval.** When I approve, implement Phase 0
> only, write and run tests, and stop at the Phase 0 exit criteria. Do not begin Phase 1.

---

## Prompt B — per-phase template (reuse for Phases 1 → 9)

> Phase <N> is approved and complete. Run `/clear`.
>
> Read `CLAUDE.md` and the **Phase <N+1>** section of `docs/SUA-DEVELOPMENT-PLAN.md`, plus the
> relevant parts of `docs/SUA-ARCHITECTURE.md` and the tables that phase touches in
> `docs/sua_engine_init.sql`.
>
> Enter plan mode and propose an implementation plan for **Phase <N+1> only**. Map every scope
> item and exit criterion to concrete work and tests. Flag anything ambiguous about money, auth,
> payments, disputes, or safeguarding and **ask before coding**.
>
> Stop for my approval. Then implement that phase only, with tests, and stop at its exit criteria.
> Commit with Conventional Commits at each criterion met.

---

## The phase sequence (your "skip nothing" checklist)
| Phase | Theme | Tier(s) touched |
|------|-------|-----------------|
| 0 | Foundations (auth, DB engine, CI, consent) | api |
| 1 | Teacher onboarding & verification | api + admin + mobile |
| 2 | Discovery & booking | api + mobile + admin |
| 3 | Session lifecycle (mutual scan) | api + mobile |
| 4 | Money engine (escrow, wallet, payouts) | api + mobile |
| 5 | Trust & operations (reviews, disputes, safeguarding) | api + admin |
| 6 | Communications (chat, push, **SMS + USSD** = tier 3) | api + mobile |
| 7 | Virtual sessions & amendments | api + mobile |
| 8 | Hardening, Act 843 compliance, pilot | all |
| 9 | Future (automation, expansion) | as needed |

Completing Phases 0–8 against their exit criteria = the full system, all three tiers,
every feature in the documents. Nothing is skipped; it is sequenced.

---

## Session hygiene (prevents the agent from drifting)
- **One phase per session.** `/clear` between phases so old context does not bleed in.
- `/context` to watch the window; `/compact` at a milestone if a phase runs long.
- Always review the plan before saying "implement". Plan mode is your checkpoint.
- `git` from the start; commit per exit criterion. `/rewind` or `git reset` if a phase goes wrong.
- If Claude Code offers to "do all phases at once", decline — the per-phase exit criteria are
  what make "nothing skipped" verifiable.
- Use `/agents` (subagents) for side tasks like exploring the docs or reviewing a diff, to keep
  the main context clean.
