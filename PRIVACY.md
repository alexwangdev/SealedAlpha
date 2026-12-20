# Sealed Alpha — Privacy Policy

Last updated: 2026-12-20

Sealed Alpha is a Jira app built on Atlassian Forge. It records backtest trials, sealed
criteria, verdicts and overrides for Jira work items, and gates workflow transitions on the
verdict. This policy describes what the app stores and where.

## What the app stores

For each Jira work item where Sealed Alpha is used, in Atlassian Forge app storage:

- **Trial ledger:** an aggregate of every logged trial (count, running mean and variance, best
  Sharpe) and the most recent 100 trials (parameter summary, data window, Sharpe, observations,
  trade count, costs flag), linked by a SHA-256 hash chain.
- **Candidate and seal:** the strategy name, hypothesis, parameters, success bar, holdout window,
  maximum loss, kill-switch owner, and the seal hash and time.
- **Overrides:** the reason, time and hash of any override.
- **Agent checks:** the last 20 times an agent asked whether the strategy is ready: time, verdict,
  tries, confidence and the name the agent gave itself.
- **Atlassian account IDs** of the people who logged trials, sealed a candidate, entered a
  holdout result, recorded an override or ran an agent check. These are needed to enforce that an override's approver
  is never the author. The app does not store names, email addresses or other profile data.

When a candidate is sealed, the app posts the seal hash as a comment on the Jira work item.
When an agent checks readiness, the app posts a one-line comment with the result, if the person the
agent acts for may comment there.

## Where it goes

- All data stays in Atlassian Forge storage for the site where the app is installed, and in Jira
  itself (the seal and agent-check comments).
- The app makes **no calls to any external service**. It has no analytics, tracking or
  third-party processors, and it does not sell or share data.
- The Rovo agent and MCP tools read this data only for users who can see the Jira work item,
  checked as that user. Writing a trial through MCP also requires edit permission on the work item.

## Retention and deletion

Data is kept while the app is installed. Uninstalling the app removes its Forge storage
according to Atlassian's Forge data-retention rules. The ledger is append-only by design: users
cannot delete individual trials from inside the app.

## Contact

Questions or deletion requests: open an issue at
https://github.com/alexwangdev/SealedAlpha/issues

Sealed Alpha is decision-support software for strategy governance. It is not investment advice.
