# Devpost submission copy

**Name:** Sealed Alpha

**Tagline:** Your coding agent tried 10,000 strategies last night. It showed you one. Sealed Alpha counts the other 9,999.

**Category:** Apps for Specialized Industries (financial services)
**Bonus:** Best app with Atlassian MCP

**Installation link:** [Install Sealed Alpha on a Jira Cloud site](https://developer.atlassian.com/console/install/7be389f2-2a3c-45ec-8415-5389b9c069a9?signature=AYABeKdyw0GXAsxReGebZQHa9r4AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBfEpAoqGJfh32BPvvOaFWiwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNvNhzfv64VtuBfoSwIBEIA7LSUAs1QtdQZ4OoucUso2lxI0DP1IJJCCd9WZxUy9fTIP%2BpnE6IHAD37n7bAlbvv9tPArKUC9OHNraMwAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFLoLEZk74YGWBMylH1WKN4AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMD0HrSEDayxRrSfdYAgEQgDvza6sBLZRn2l7NZy3vrn%2FDN0pKlsZrax6JnET5tylXSJCq5cqaDySDnkBjT0ZEubIzktbeoGzc4mtjvwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEATYY8GGWRPOclcqfjPAAlbcAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzAHQb7IYoqO4SRDcECARCAO%2FYTqLvHobnJHrmAxCbiEFlJkp0v8LDaX16ebHaz2aT6rnQPdOrH38g3Yn%2BUQnRdK%2BvhOVJhSUJg6vxzAgAAAAAMAAAQAAAAAAAAAAAAAAAAAE%2FsQZ6pHNm3IixyDikjFkT%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADL2vd80tF8OpnQb%2FYSZ4Nw9%2BLU8pZwZPNIGEYVKUVqfZjaUqPq05h9tRl0P4Ol%2FeYip6TM6fn2bcbTeaFe5v0QmIbQ%3D&product=jira)
**Code:** https://github.com/alexwangdev/SealedAlpha

---

## Inspiration

In quant finance the most important number in a backtest is rarely shown: how many tries it took. Try enough variants and luck alone produces a great-looking Sharpe ratio. We simulated pure-noise strategies with zero edge and 252 days of data. The median best Sharpe was 1.48 after 10 independent tries, 2.48 after 100, and 3.85 after 10,000. Coding agents now run sweeps like that overnight and report the winner. We wanted the trial count to be impossible to lose, and the decision to go live to depend on it.

## What it does

Sealed Alpha turns a Jira work item into a strategy's governance record. It asks one question everywhere: **how many tries did it take?**

- **Trial ledger.** Every backtest variant is logged, failures included, in an append-only, hash-chained ledger. Coding agents log through the MCP tool `log-trial`; people log through the issue panel.
- **Seal.** Before the holdout, the hypothesis, parameters, success bar, in-sample and holdout windows, maximum loss and kill-switch owner are hashed. A holdout that overlaps the in-sample window, or whose result is entered before the seal or before its window ends, fails. The hash is posted as a Jira comment, so Jira's own history dates the seal. Change a parameter afterwards and the verdict becomes VOID, with the changed fields listed.
- **Verdict computed in code.** The bar isn't zero. It's the best Sharpe luck alone would produce after N trials (the Deflated Sharpe Ratio, Bailey & López de Prado 2014). The panel shows the raw Sharpe against that luck threshold, and "Confidence it beats luck" against a 95% bar. Verdicts are VOID, FAIL, INCONCLUSIVE or PASS, each with plain-language reasons, plus what it would take to pass: the Sharpe needed at this many tries, the most tries this result survives, and how many more days of track record it needs. A second, independent method (the Harvey–Liu haircut) shows how much of the Sharpe survives the multiple-testing adjustment.
- **Workflow gate.** A Jira workflow validator blocks the move to Done unless the verdict is PASS, or an independent approver (never the author) records an override with a reason. Overrides are hash-chained and stay red forever. After more than 500 tries, an override needs two approvers.
- **Rovo agent.** Explains a verdict and answers "how many tries did this take?". It can't change a strategy or approve one. Every readiness check an agent makes leaves a receipt on the work item.
- **Register, receipts, JQL and policy.** A register page sets up the three demo stories in one click (and clears them again, never touching real records), and lists every strategy worst first, with a luck-threshold explorer and a chain audit. Each panel exports a Markdown audit receipt. The verdict is searchable in JQL (`sealedAlphaVerdict = FAIL ORDER BY sealedAlphaTries DESC`). Admins set the confidence bar and minimums, and every change is recorded.
- **MCP server and agent skill.** `log-trial`, `log-trials` (a whole sweep in one call, all-or-nothing), `check-strategy-ready` and `get-verdict`, plus a SKILL.md that tells coding agents to log every trial, never delete one, and check readiness before proposing a strategy goes live.

## How we built it

- Atlassian Forge with five module types: `jira:issuePanel` (UI Kit), `jira:workflowValidator`, `rovo:agent`, `action` and `rovo:mcp`.
- A pure, dependency-free JavaScript engine for the normal CDF and inverse, Welford variance, luck threshold, DSR, verdict order, canonical JSON, the SHA-256 hash chain with a checkpoint, and seals.
- Forge storage only: aggregates, the latest 100 trials and the chain head per work item, under the 128 KB value limit. No external calls, no analytics, and three scopes (`storage:app`, `read:jira-work`, `write:jira-work`).
- Rovo and MCP share one set of handlers. The caller's identity comes from Forge, never from the request. Reads check that the caller can see the work item; `log-trial` requires edit permission. Everything fails closed.
- 108 automated tests, including the spec's test vectors (N = 200 → threshold 2.77, confidence 18%; N = 3 → 0.85, 96%; N = 100 → 2.53, 47%), tamper detection, and every fail-closed path in the gate.

## Challenges we ran into

- **Verdict order.** A DSR failure shouldn't hide behind "holdout not entered yet". We moved definitive failures ahead of INCONCLUSIVE, except when there are fewer than 60 observations, where the estimate itself isn't reliable.
- **128 KB storage limit.** You can't keep 10,000 trials in one value. We keep aggregates and the latest 100, plus a checkpoint hash, so the stored segment can still be proven to link to the chain.
- **Overrides that outlive their record.** An override now binds to the exact seal hash and trial count it was granted on. Log one more trial and it goes stale, though it stays visible.
- **Platform edges.** App workflow validators only appear in company-managed projects, and Rovo's own content filter can block "approve this" prompts before the agent sees them.

## Accomplishments that we're proud of

- All three demo stories and the gate behave as specified on a production install from the sharing link.
- A coding agent logged trials into Jira through MCP, and the panel's trial count went up in front of us.
- The agent never decides. Code computes the verdict, a person overrides it, and the override is permanent.

## What we learned

The honest number is usually available; it just isn't kept anywhere. The real work was making it the default: the ledger, the seal and the gate all ask the same question, and the MCP path makes logging cheaper for an agent than skipping it.

## Honest limitations

- Only logged trials count. The ledger can't see backtests nobody logged.
- Effective N for correlated variants is an approximation. The default uses the full count, and lowering it requires a written reason.
- DSR estimates trial dispersion from the logged trials.
- Only the latest 100 trials can be re-verified from storage. The Jira comments are the external anchor for seals and overrides.
- This is decision support for strategy governance, not investment advice.

## What's next

- Estimating effective N from the correlation of logged trial returns.
- Jira Service Management approvals for overrides.

## Built with

Atlassian Forge, Jira, Rovo, Atlassian MCP (rovo:mcp), UI Kit, JavaScript, Node.js
