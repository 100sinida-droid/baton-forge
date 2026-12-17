# Baton

**Hand over work with context, not guesswork.**

Baton is an Atlassian Forge app for Jira that turns a person's open work into a
handover brief you can actually rely on: what is in flight, what has already been
decided, what nobody answered, what is blocked, and what to do on your first day.

Built for **Codegeist 2026** — *Build with context. Ship with confidence.*

- Category: **Apps for Software Teams**
- Bonus prizes: **Best Agents (Rovo)**, **Best app with Atlassian MCP**, **Best Marketplace published app**

---

## The problem

Every team has someone who is about to be on leave, on call, or gone. The work
does not stop, but the context does. The reasons behind a design, the question
nobody answered, the dependency nobody drew — it all lives in the head of the
person leaving, and in a comment thread from four months ago.

Existing tools summarise *tickets*. A handover needs something narrower and
harder: **who is doing what, what has already been decided, and what has to
happen next** — which is exactly the context Atlassian's Teamwork Graph is about.

## What Baton does

Open the Baton page in Jira, choose a person, press one button:

1. **Where things stand** — open work by status, in flight, blocked, overdue,
   going quiet.
2. **Do these first** — a first-day plan ordered by risk, not by recency.
3. **In flight, highest risk first** — every issue with a risk score and the
   reasons behind it.
4. **Decisions already made** — *quotes*, with author and age, so nobody
   relitigates a call that was already taken.
5. **Questions still open** — comments that ask something nobody ever answered.
6. **Gaps to close before the handover** — no due date, going stale, blocked,
   thin description.
7. **People to ask** — ranked by who actually wrote about this work.
8. **Keep this brief** — writes the whole thing into a Jira issue so it outlives
   the handover.

The same analysis is available where the work happens: open any issue and the
Baton panel shows its decision trail, unanswered questions, blockers and the
people who know it.

## Why this is not another "AI summary" app

A handover document is something a person relies on when the owner is
unreachable. If it is wrong, it is worse than nothing. So Baton makes a
deliberate design choice:

- **No generated prose in the brief.** Every line is traceable to an issue or a
  comment, and decisions are quoted rather than paraphrased.
- **Rules, not vibes.** Comment classification, question detection, risk scoring
  and coverage gaps are deterministic functions with unit tests
  (`src/lib/analysis.js`, `tests/analysis.test.js`, 19 tests).
- **Language independent.** Workflow names differ per site, so status is read
  through its category key, and decision/blocker phrases are recognised in both
  English and Korean.
- **Permission-safe.** Every call runs `asUser()`: if a teammate cannot open an
  issue in Jira, Baton cannot leak it into a brief either.

## Architecture

```
manifest.yml                     Forge modules: global page, issue panel, Rovo agent, MCP, actions
src/index.js                     Forge entry point (resolver + action handlers)
src/lib/jira.js                  Jira REST access (search, comments, links, projects, users)
src/lib/adf.js                   Atlassian Document Format <-> plain text
src/lib/analysis.js              Pure analysis: decisions, questions, risk, gaps, plan
src/lib/brief.js                 Brief assembly + Markdown rendering
src/lib/handover.js              Orchestration shared by the UI and the agents
src/resolvers/index.js           UI resolver definitions
src/actions/index.js             Rovo agent actions / MCP tools
src/frontend/main-ui-kit/*.jsx   UI Kit 2 surfaces (global page, issue panel)
src/frontend/main-ui-kit/assets  Agent prompt + icon
tools/seed-demo.py               Demo data seeder for a development site
```

The UI, the Rovo agent and the MCP server share one implementation
(`src/lib/*`), so a judge sees the same answer whether they open the page, ask
Rovo, or call the tool from Claude or Cursor.

### Atlassian surfaces used

| Surface | Module | What it shows |
| --- | --- | --- |
| Jira global page | `jira:globalPage` (UI Kit 2) | The full handover brief |
| Jira issue panel | `jira:issuePanel` (UI Kit 2) | Context for one issue |
| Rovo agent | `rovo:agent` + `action` | "Draft a handover brief for my work" |
| MCP server | `rovo:mcp` + `action` | `baton-build-brief`, `baton-issue-context`, `baton-coverage-gaps` |

The MCP server is also reachable from third-party AI clients at
`https://mcp.atlassian.com/forge/<appId>` once a site admin enables the tools in
Atlassian Administration.

## Try it

**One-click install link (Jira site admin required):**
[Install Baton on your Jira site](https://developer.atlassian.com/console/install/acdc68bf-c5ff-4f1e-aedd-9fa884eabe70?signature=AYABeBJorYDzxvELkySiZvC2KIcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBlTijy%2F3EwsWVvsLwzrNB%2FgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDLNYRnQAbD%2B%2Fx%2B2dMgIBEIA7rjzYxLRwcmCJE6eFL3qOlHuNSqeLeC9viHhV8SBnfeZzc3c7yAdY4Lcce6N5VIQaVOAZtYNTdVojkDcAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgH4hIOGsKIeHTp72TmTiJhzAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMseqT96KXPI7vAPq7AgEQgDt2pVJFTtwbwW%2FnyRLnlKnWERaTiYJLhDvYoqDEn16Y6AGQwiEzRJbIKUngTuCIDlgr8vljDljGm3ao%2BQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAc8G0CFmN%2FFvsXvdJeLigZkAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAztFolamSoQEu3gWb4CARCAO3X3JSMnaMNMmfCsLy%2F4T0xlhsAYkkUa1KixJvKHXfontJsEWZSBJWMF26m0Q%2BZl9VqXpv2KXat4BOE6AgAAAAAMAAAQAAAAAAAAAAAAAAAAAN7D%2FCMwMncz%2FwAqTzSlOdb%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADI6DN3qL1eNFZYifMZuPewj%2Brnc9paUsptCwN%2FBkhZ2AZ3vKvISTIoXh6EsGguCN9x9dhqYWo3KGrRHwQY737Q7mQY%3D&product=jira)

1. Open the install link above (a Jira site admin has to approve the install),
   or install from the Marketplace listing once it is published.
2. In Jira, open **Apps → Baton**, keep the person picker on yourself and press
   **Build handover brief**.

No configuration, no API keys, no external services. If the person has no open
issues, Baton says so instead of inventing work.

## Run it locally

```bash
npm install
npm test                        # unit tests for the analysis rules
forge lint
forge deploy -e development
forge install --site your-site.atlassian.net --product jira --environment development
```

## Limits (stated, not hidden)

- Baton reads issues and comments only. It does not call an LLM, so it will not
  paraphrase a decision it cannot find — that is intentional.
- Comment reading is capped (14 issues, 50 comments each) to stay inside the
  Forge function budget on large accounts. The brief says how many comments it
  read.
- Decision and question detection is pattern based. It errs towards silence: a
  decision phrased in a way the patterns do not know is simply not reported.
- Teamwork Graph is not used in this version. The data Baton needs is Jira work
  plus its comment trail; Teamwork Graph integration is the natural next step for
  cross-product context (Confluence decisions, Teams/Slack threads).

## License

MIT. See [LICENSE](LICENSE).
