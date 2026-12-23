# AGENTS.md

This file is the entry point for AI coding agents working in this repository.

## Read first

1. `README.md`
2. `docs/development-workflow.md`
3. The task or issue supplied for the current change
4. `docs/architecture.md` and `docs/prototype-parity.md` as historical design context
5. `docs/design-implementation-excerpt.md` as the repository's source of truth for numeric design tokens, prohibited patterns, and the component registry. If the excerpt conflicts with `design-guidelines.md` outside this repository, `design-guidelines.md` takes precedence.

If older documents conflict with this file or the current task, this file and the current task win. Do not silently revive superseded decisions.

## Product invariants

- The product is D.O.O.R.: career design that starts from the life a person wants.
- Do not make the user work hard to provide data. Prefer choices, defaults, examples, and approval over blank writing.
- Every meaningful choice needs an escape hatch such as “not decided” or “none of these” where applicable.
- Numbers are calculated by deterministic rules. AI may draft or improve words, but must not invent financial results.
- Do not instruct the user to raise an amount. Show the gap as a fact and help the user decide how to respond.
- Do not show required income until age has been explicitly entered. Never substitute an assumed age.
- “Not decided” and “keep living in the current home” budgets are excluded from lifetime calculations.
- Asset projections use the displayed true annual rate consistently. A displayed 5% means 5% per year.
- An empty first run starts with choices and deferrable writing. A returning user with saved input starts at the summary and can return to input.
- Illustrations are original project assets. D.O.O.R. is a shape-changing collection of points: sometimes a roundish non-human partner, sometimes the road itself, never both in one scene. Do not draw a physical door, frame, arch, or gate, and do not redesign the chosen logo without an explicit task.

## UI reproduction

The approved prototype is the source of truth for existing screens, wording, and flow. It is not contained in this public repository.

- For UI work, the task must supply the relevant prototype reference, screenshots, or an explicit difference list.
- If that reference is missing, stop and report what is missing. Do not fill visual or wording details from memory or taste.
- Separate intentional changes from reproduction gaps in the pull request.
- Check the empty first run as well as populated and failure states.

## Scope and safety

- Work only within the supplied task. Do not invent specifications, values, targets, or adjacent features.
- Do not commit personal data, credentials, API keys, production exports, or internal reviews. Use synthetic fixtures only.
- Do not change authentication, database policies, AI limits, privacy behavior, billing, or production settings unless the task explicitly classifies the change as R2 and states the approved scope.
- Agents prepare migrations, functions, tests, and pull requests. They do not operate production databases or secrets.
- Do not merge your own pull request or act as its final reviewer.
- Preserve unrelated work. Avoid broad rewrites when a small change will do.

## Required checks

Run all of these before requesting review:

```sh
npm test
npm run typecheck
npm run typecheck:functions
npm run build
git diff --check
```

Report the exact results and anything not verified. A successful build does not prove the screen or production behavior is correct.

## Pull requests

Use `.github/pull_request_template.md`. State the goal, non-goals, risk class, changed areas, tests, visual or empty-state checks, production impact, rollback, and unverified items.

## Code Review Rules

- Lead with correctness, data loss, authentication, authorization, privacy, and scope drift.
- Check empty, loading, failure, conflict, logout, and user-switch states when relevant.
- Verify that deterministic calculations and displayed assumptions agree.
- Flag personal data, secrets, production credentials, and internal material in the public repository.
- Flag UI changes made without the supplied prototype reference or an explicit difference list.
- Give each finding a severity, file and line, reproduction condition, and expected behavior.
- Do not request cosmetic rewrites that are outside the task.
