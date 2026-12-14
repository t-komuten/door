# Development workflow

## Sources of truth

| Subject | Source |
|---|---|
| Product decisions and request status | Private product ledger |
| Code, public specifications, tests, and procedures | This GitHub repository |
| Scope and completion criteria for one change | Its task or issue |
| Change, checks, and review findings | Its pull request |
| Current database, authentication, and function state | Supabase |
| Personal data, internal reviews, and business-confidential material | Private systems only |

Do not maintain the same specification independently in several places. Link to the source instead.

## Roles

- The product owner decides purpose, priority, visible direction, spending, and production approval.
- Tony owns the task packet, source reconciliation, acceptance checks, and records.
- An implementation agent works within one bounded task and opens a pull request.
- A different reviewer checks the change. The author is never the final reviewer.
- CI is the mechanical gate for tests, types, and builds.

## One change

1. Register the request in the private ledger.
2. Lock the goal, non-goals, references, risk class, and completion criteria.
3. For UI work, attach the prototype reference and difference list before implementation.
4. Implement on a small branch and add or update tests.
5. Run the required checks in `AGENTS.md`.
6. Open a pull request using the template.
7. Require CI success and independent review.
8. Check the actual screen, including empty and failure states when relevant.
9. Merge only after the approval required by the risk class.
10. Verify the deployment and delivered files, then record the result and unverified items.

## Risk classes

| Class | Examples | Required gate |
|---|---|---|
| R0 | Documentation, typo, test-only change | CI and Tony check |
| R1 | UI, calculation, ordinary feature | CI, independent review, actual-screen check |
| R2 | Authentication, database, personal data, AI limits, billing, production settings | Locked scope, independent review, rollback plan, product-owner approval, production read-back |

Agents do not operate production for R2 changes. They prepare code, migrations, tests, and review evidence.

## Deployment notes

- Merging frontend code to `main` starts the GitHub Pages workflow. A merge is not proof that the new frontend has been delivered.
- Supabase migrations and Edge Functions are not deployed by the frontend workflow. State their production status separately.
- When replacing cached images, use a versioned filename. Raise the service-worker cache version when delivery requires it.
- Never place secrets in this repository, task text, pull requests, logs, or screenshots.

## Proposed branch protection

This is a proposal, not a statement that the settings are already enabled:

- Require a pull request before merging to `main`.
- Require the `CI / verify` status check.
- Require the branch to be up to date before merging.
- Block force pushes and branch deletion.
- Prefer squash merges.
- Do not require an approving GitHub review until a second human or a reliable review identity exists; independent AI review evidence remains required in the pull request.
- Keep an emergency administrator path, and record any use of it in the private ledger.

Enable these settings only after the CI check has run successfully on a pull request, so the required check name is known to exist.
