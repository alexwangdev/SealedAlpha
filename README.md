# Sealed Alpha

[![CI](https://github.com/alexwangdev/SealedAlpha/actions/workflows/ci.yml/badge.svg)](https://github.com/alexwangdev/SealedAlpha/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Your coding agent tried 10,000 strategies last night. It showed you one. Sealed Alpha counts the other 9,999.**

Sealed Alpha is a Jira app (Atlassian Forge) for strategy governance in quantitative finance. It keeps an append-only, hash-chained ledger of every backtest trial on a Jira work item. It seals the success criteria before the holdout. It computes a Deflated Sharpe Ratio verdict. Its workflow gate keeps a strategy from moving to Done unless it passes, or unless an independent approver records an override that stays visible in red.

The question it puts everywhere: **How many tries did it take?**

> Decision support for strategy governance. Not investment advice.

## The one-minute path

1. **Set up the demo.** Install from the [install link](https://developer.atlassian.com/console/install/7be389f2-2a3c-45ec-8415-5389b9c069a9?signature=AYABeKdyw0GXAsxReGebZQHa9r4AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBfEpAoqGJfh32BPvvOaFWiwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNvNhzfv64VtuBfoSwIBEIA7LSUAs1QtdQZ4OoucUso2lxI0DP1IJJCCd9WZxUy9fTIP%2BpnE6IHAD37n7bAlbvv9tPArKUC9OHNraMwAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFLoLEZk74YGWBMylH1WKN4AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMD0HrSEDayxRrSfdYAgEQgDvza6sBLZRn2l7NZy3vrn%2FDN0pKlsZrax6JnET5tylXSJCq5cqaDySDnkBjT0ZEubIzktbeoGzc4mtjvwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEATYY8GGWRPOclcqfjPAAlbcAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzAHQb7IYoqO4SRDcECARCAO%2FYTqLvHobnJHrmAxCbiEFlJkp0v8LDaX16ebHaz2aT6rnQPdOrH38g3Yn%2BUQnRdK%2BvhOVJhSUJg6vxzAgAAAAAMAAAQAAAAAAAAAAAAAAAAAE%2FsQZ6pHNm3IixyDikjFkT%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADL2vd80tF8OpnQb%2FYSZ4Nw9%2BLU8pZwZPNIGEYVKUVqfZjaUqPq05h9tRl0P4Ol%2FeYip6TM6fn2bcbTeaFe5v0QmIbQ%3D&product=jira), open **Apps → Sealed Alpha** in the Jira sidebar, enter a project key and click **Set up demo**. It creates one work item per story. On each, click the **Apps** icon under the title and choose **Sealed Alpha**.
2. **Story A, the agent's winner.** 200 tries, raw Sharpe 1.85 against a luck threshold of 2.77, confidence 18%: **FAIL**. With the gate on the project's workflow ([setup](docs/JUDGE-WALKTHROUGH.md#5-the-gate-2-minutes-optional)), the move to Done is blocked.
3. **Story B, the honest one.** 3 tries, sealed before the holdout, confidence 96%: **PASS**. The move to Done goes through.
4. **Story C, the goalpost move.** The parameters were edited after the seal: **VOID**, with the changed fields listed.

### No Jira? Judge in 60 seconds

**In the browser:** open the [sandbox](https://alexwangdev.github.io/SealedAlpha/sandbox/). Move the number of tries, load the three stories, then edit a sealed plan and watch it turn VOID. No login.

**In a terminal:** you need Node 22 or later and a clone of this repo. Nothing to install.

`node scripts/simulate.js` shows how good pure luck looks (about 20 seconds):

```
N trials | nights | median best Sharpe | P(best > 2.0)
      10 |   4000 |               1.48 | 20%
     100 |   2000 |               2.48 | 90%
   10000 |    200 |               3.85 | 100%
```

`node examples/agent-sweep/sweep.mjs` runs an agent's 200-variant sweep on data with no edge:

```
200 variants on zero-edge data (seed 2). 86 had a positive Sharpe.
Best: tsmom market=M08 lookback=90  Sharpe 1.70  (690 days, 121 trades)
Wrote examples/agent-sweep/out/trials.csv and examples/agent-sweep/out/best.json.
Log ALL of trials.csv to Sealed Alpha, not just the best line.
```

That winner is about 100% likely to beat luck if reported as the only try. With all 200 logged it gets 37% and **FAIL** ([details](examples/agent-sweep)).

| The issue panel: 200 tries behind the winner | The gate: a broken seal can't reach Done |
|---|---|
| ![Sealed Alpha panel on story A: 200 tries, raw Sharpe 1.85 against a luck threshold of 2.77, confidence 18%, FAIL](docs/img/panel-story-a.png) | ![Jira refusing the move to Done: Sealed Alpha verdict is VOID because the seal hash no longer matches the parameters](docs/img/gate-blocked.png) |

![The register: every strategy worst first, with tries, raw Sharpe, luck threshold, Sharpe needed, max tries, confidence, verdict, seal and override](docs/img/register.png)

## Why this exists (model-risk framing)

A backtest is a model, and model-risk practice already says how to treat one. Sealed Alpha turns three of those habits into something Jira enforces.

| Practice | Where it comes from | What Sealed Alpha records |
|---|---|---|
| Independent validation | "Effective challenge" by people independent enough to be objective: SR 11-7 (2011), carried into SR 26-2, which replaced it in April 2026 | The verdict comes from code, not the author. Only someone other than the author can override it |
| Assumptions recorded before results | Documented design choices, assumptions and limitations: SR 11-7 and SR 26-2 | Hypothesis, parameters, success bar and windows are sealed before the holdout. A later edit gives VOID |
| Audit trail | Documentation that lets others follow the decision: SR 11-7 and SR 26-2 | Hash-chained trials and overrides, the seal hash in a Jira comment, an exportable receipt |
| Disclosure for hypothetical performance | SEC marketing rule, 17 CFR 275.206(4)-1(d)(6): enough information to understand the criteria, assumptions, risks and limitations. Backtests count as hypothetical performance | The number of tries, the luck threshold, costs, the windows and the policy used, on one receipt |

These are references, not a claim of scope. SR 26-2 is supervisory guidance aimed mainly at larger banking organizations, it sets no enforceable standards, and it leaves generative and agentic AI models out of scope. The marketing rule covers investment advisers' advertisements and needs policies and procedures this app does not provide. Sources: [SR 26-2](https://www.federalreserve.gov/supervisionreg/srletters/sr2602.htm), [17 CFR 275.206(4)-1](https://www.ecfr.gov/current/title-17/chapter-II/part-275/section-275.206(4)-1).

Sealed Alpha collects evidence; it does not make anyone compliant.

## The problem

Backtest overfitting is a multiple-testing problem. The more variants you try, the higher the best result that luck alone produces. Reporting the winner as if it were the only trial is selection bias. Coding agents now sweep thousands of parameter combinations overnight. The trial count is the most important number in a backtest, and it is now larger and easier to hide than ever.

### Simulation: pure noise, zero edge

Each strategy is 252 daily returns of pure noise, so its true Sharpe is zero. The trials are independent. For each N we ran many "nights", kept the best annualized Sharpe from each night, and report the median.

| Trials tried | Median best Sharpe | Nights where the best beat 2.0 |
|---|---|---|
| 10 | 1.48 | 20% |
| 100 | 2.48 | 90% |
| 10,000 | 3.85 | 100% |

A Sharpe of 2.48 after 100 tries can be pure luck. You can reproduce the table with `node scripts/simulate.js` (seeded, no dependencies, about 20 seconds).

These are **independent** trials. Real parameter sweeps are correlated, so their effective number of trials is lower. See [Honest limitations](#honest-limitations).

## How often does luck pass?

The same engine that runs in Jira, judging simulated strategies:

| Strategy | Tries made | Tries logged | Runs | Clears the 95% luck bar | Verdict PASS |
|---|---|---|---|---|---|
| Pure noise, all logged | 1 | 1 | 4000 | 4.9% | 2.5% |
| Pure noise, all logged | 10 | 10 | 4000 | 0.1% | 0.1% |
| Pure noise, all logged | 100 | 100 | 2000 | 0.0% | 0.0% |
| Pure noise, all logged | 1000 | 1000 | 1000 | 0.0% | 0.0% |
| Pure noise, only the winner logged | 1 | 1 | 4000 | 4.9% | 2.5% |
| Pure noise, only the winner logged | 10 | 1 | 4000 | 39.9% | 19.7% |
| Pure noise, only the winner logged | 100 | 1 | 2000 | 99.2% | 51.9% |
| Pure noise, only the winner logged | 1000 | 1 | 1000 | 100.0% | 50.6% |
| Honest edge (true Sharpe 1.0), 3 years | 3 | 3 | 4000 | 60.9% | 50.5% |
| Honest edge (true Sharpe 1.0), 10 years | 3 | 3 | 4000 | 99.7% | 84.0% |

- **Method:** seeded normal daily returns, independent tries, costs included. The best of N over 3 years (10 in the last row) is sealed, then gets a 1-year holdout from the same process. Reproduce with `node scripts/false-pass.js` (about a minute).
- **Why two columns:** PASS also needs a holdout Sharpe above zero, which pure noise manages about half the time. The luck-bar column shows what counting the tries does on its own.
- **Limits:** real returns have fat tails and real sweeps are correlated, so real rates will differ. The bar is strict: with 3 years of data, a genuine Sharpe of 1.0 fails about half the time.

## Where it fits

There are good open-source tools for backtest overfitting already. Sealed Alpha does a different job.

| | DSR / PBO calculators | Local research ledgers and agent audit kits | Sealed Alpha |
|---|---|---|---|
| Who supplies the trial count | You type it in | The agent or researcher records it | A hash-chained ledger on the Jira work item counts every logged try |
| Pre-registration | No | Sometimes, by convention | Criteria sealed with SHA-256; the hash is a Jira comment, dated by Jira |
| Changing the goalposts | Not detected | Not detected | Any sealed field changes: VOID, with the changed fields listed |
| Who can say "ship it" | Whoever runs the script | Whoever runs the script | The workflow gate. Only PASS, or an independent approver's override that stays red |
| Where people see it | A notebook or report | A local dashboard | The Jira work item, the register page and JQL |
| Methods | DSR, often PBO and other haircuts | Varies | DSR, plus a Harvey–Liu haircut as a second method, required Sharpe, tries budget, minimum track record. No PBO: it needs every trial's daily returns (see limitations) |

**DSR calculators trust the number of tries you give them. Sealed Alpha counts the tries itself, and enforces the result where the approval happens.**

To see it end to end, [`examples/agent-sweep`](examples/agent-sweep) runs a 200-variant sweep on zero-edge data. Its winner (Sharpe 1.70) looks about 100% likely to beat luck if reported as the only try, and gets 37% and FAIL once all 200 tries are logged.

## How it works

1. **Log every trial.** Each backtest variant goes into the work item's ledger: parameters, data window, annualized Sharpe, observations, trade count, and whether costs were included. You log through the issue panel or through the MCP tool `log-trial`. Coding agents are told to log failures too. The ledger is append-only and hash-chained (`hash = sha256(prevHash + canonicalJSON(trial))`), and there is no delete.
2. **Seal the candidate.** The hypothesis, parameters, success bar, in-sample and holdout windows, maximum loss and kill-switch owner are hashed with SHA-256. The hash is posted as a Jira comment, so Jira's own history dates the seal.
3. **Code computes the verdict.** The bar is not zero. It is the best Sharpe that luck alone would produce after N trials. The engine is pure, deterministic and unit-tested. The Rovo agent only explains; it never decides.
4. **The workflow gate holds.** A Jira workflow validator blocks the move to Done unless the verdict is PASS, or an independent approver (never the author) records an override with a reason. Overrides are hash-chained and shown in red permanently.

## The math

**Luck threshold** (annualized), from Bailey & López de Prado (2014), *The Deflated Sharpe Ratio*:

```
SR0 = sd · [ (1 − γ) · Φ⁻¹(1 − 1/N) + γ · Φ⁻¹(1 − 1/(N·e)) ]      γ = 0.5772156649
```

`sd` is the standard deviation of the logged trial Sharpes, computed with Welford's running variance. With fewer than 2 trials it falls back to 1.0, and the panel labels it "assumed dispersion". With N = 1 the threshold is 0, and DSR reduces to the Probabilistic Sharpe Ratio.

**Deflated Sharpe Ratio**, on per-period Sharpe (`sr = SRann/√252`, `sr0 = SR0/√252`), with T daily observations:

```
DSR = Φ( (sr − sr0) · √(T − 1) / √(1 − skew·sr + ((kurt − 1)/4)·sr²) )
```

The UI calls DSR **"Confidence it beats luck"** and shows the bar as **"needs ≥ 95%"**. It never describes 1 − DSR as a "probability of overfitting".

**Verdicts**, checked in this order:

| Verdict | When |
|---|---|
| **VOID** | The seal hash no longer matches the current parameters, or trials were logged after sealing. Reseal required. |
| **FAIL** | A failure that no holdout can fix: costs not included, fewer than 30 trades, a holdout Sharpe ≤ 0 (once entered), DSR < 0.95 with at least 60 observations, or a broken holdout: its window overlaps the in-sample window, or its result was entered before the seal or before the holdout window ended. |
| **INCONCLUSIVE** | Not sealed, fewer than 60 observations, or holdout not entered yet. An unsealed candidate can FAIL but can never PASS. |
| **PASS** | Sealed, every gate above clear, DSR ≥ 0.95. |

The 95% bar, 30 trades and 60 observations are defaults; a Jira admin can change them on the policy page. Every verdict comes with a list of plain-language reasons.

**Effective trials.** For correlated variants you can enter an effective trial count, with a written reason. It is used only when 1 ≤ effective ≤ N and the reason is present; otherwise the engine uses N. The panel shows both numbers.

### What it would take to pass

Every verdict also runs the test backwards, using the same DSR function:

- **Sharpe needed:** the lowest Sharpe that reaches the confidence bar after this many tries. Story A needs 4.45 after 200 tries; it has 1.85.
- **Tries budget:** the most tries after which this Sharpe would still pass. Story A would pass only as the only try; story B passes up to 3.
- **Minimum track record:** the days of history this Sharpe needs to reach the bar against the luck threshold (Bailey & López de Prado, 2012): `T* = 1 + (1 - skew·sr + ((kurt-1)/4)·sr²) · (Φ⁻¹(bar) / (sr - sr0))²`. Below the luck threshold no length is enough, and the panel says so.

- **Second method, Harvey–Liu haircut** (Harvey & Liu, 2015): the best try's p-value, `p = 2·(1 − Φ(SR·√years))`, is adjusted for N tries (Holm, which equals Bonferroni for the smallest p-value, so the other trials aren't needed) and turned back into a Sharpe. Story A keeps nothing of 1.85 after 200 tries; story B keeps about 1.71 of 1.90 (a 10% haircut). Two independent methods agreeing is harder to argue with than one.

These appear on the panel, in the register (Sharpe needed, Max tries), in the receipt and in the agent's summary. They never change the verdict: DSR decides.

### Test vectors (skew 0, kurtosis 3, sd 1.0)

| Case | Threshold | DSR | Verdict |
|---|---|---|---|
| N = 200, raw 1.85, T = 252 | 2.77 | 0.18 | FAIL |
| N = 3, raw 1.90, T = 756 | 0.85 | 0.96 | PASS (sealed, holdout 1.35) |
| N = 100, raw 2.45, T = 252 | 2.53 | 0.47 | FAIL |

## What's in the app

| Surface | Forge module | What it does |
|---|---|---|
| Issue panel | `jira:issuePanel` (UI Kit) | Hero trial count, raw Sharpe bar against the luck-threshold bar, confidence, verdict badge, reasons, seal status (and which sealed fields changed when a seal breaks), recent trials, and forms to log a trial, import a CSV sweep, record a candidate, seal, enter the holdout and override. **Copy audit receipt** gives a Markdown record of the verdict and everything it rests on. Three one-click demo stories. |
| Register page | `jira:globalPage` (UI Kit) | Sidebar → Apps → Sealed Alpha. Every strategy the viewer can see, worst first by confidence: tries, raw Sharpe, luck threshold, confidence, verdict, seal and override. A luck-threshold explorer (any N from 1 to 100,000 and any trial-Sharpe SD), and an audit tab that re-verifies each stored hash chain. |
| JQL | `jira:entityProperty` | Each work item carries a `sealed-alpha` property indexed as `sealedAlphaVerdict`, `sealedAlphaTries` and `sealedAlphaConfidence` (whole percent). |
| Policy | `jira:adminPage` | Jira admins set the confidence bar, minimum trades and minimum observations. Every change is kept with who and when. |
| Workflow gate | `jira:workflowValidator` | Blocks the transition unless PASS or a current override. The error names the verdict and its top reason. Fails closed if the record cannot be read. |
| Rovo agent | `rovo:agent` + `action` | "Sealed Alpha" explains a verdict and answers "how many tries did this take?". It cannot change a strategy or approve one; a readiness check leaves a receipt. |
| MCP server | `rovo:mcp` | Tools `log-trial` and `log-trials` (create), `check-strategy-ready` and `get-verdict` (read), for coding agents. |
| Agent skill | [`skills/sealed-alpha/SKILL.md`](skills/sealed-alpha/SKILL.md) | Tells coding agents to log every trial including failures, never delete, and call `check-strategy-ready` before proposing a strategy goes live. |

**Rules the service enforces** on top of the verdict:

- A holdout can be entered only under a valid seal, and only once per seal. Resealing clears the holdout and keeps the old seal in the history.
- An override applies only to the exact record it was granted on: the same seal hash and the same trial count. Any later change makes it stale. A stale override stays visible in red but no longer opens the gate.
- The author can't override their own strategy, and an override needs a reason.
- **Two approvers after a big search.** After more than 500 tries, an override needs two different approvers, neither of them the author. Until the second one approves, the gate stays closed and the panel shows "Override 1/2". A Jira admin can change the 500 on the policy page. The rule covers FAIL, VOID and INCONCLUSIVE alike, so breaking the seal on a FAIL doesn't make it easier to override.
- **Agent checks leave a receipt.** Each `check-strategy-ready` call is stored (the last 20) and shown on the panel (the last 5), with a one-line Jira comment if the caller may comment. The agent's name is what it calls itself; the account it ran as comes from Atlassian.
- **Certificate.** The panel can show the record as one printable page, and as standalone HTML to save or file.
- **Bulk import is all-or-nothing.** The panel's CSV import and MCP `log-trials` validate every row first, report each bad row by line number, and import nothing if any row fails. At most 1000 rows per import. Rows append to the hash chain in order, so an import and the same rows logged one by one give the same ledger head.
- **Policy changes never rewrite history silently.** Verdicts are always computed live under the current policy. A change only refreshes cached register entries and JQL values; no ledger, seal or override changes. The panel, register and receipt all state the policy in force.
- MCP `log-trial` and `log-trials` require the caller to have edit permission on the work item. Read tools check that the caller can see it. The caller's identity comes from Forge, never from the request body.

**Data and permissions.** Everything is stored in Forge storage. There are no external calls and no analytics. Scopes: `storage:app`, `read:jira-work`, `write:jira-work` (for the seal and agent-check comments). Each work item keeps aggregates, the most recent 100 trials and the hash-chain head, which keeps it under the 128 KB storage value limit. See [PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md).

## Install and try it

See **[docs/JUDGE-WALKTHROUGH.md](docs/JUDGE-WALKTHROUGH.md)** for a 5-minute click-by-click walkthrough. In short:

1. Install from the [install link](https://developer.atlassian.com/console/install/7be389f2-2a3c-45ec-8415-5389b9c069a9?signature=AYABeKdyw0GXAsxReGebZQHa9r4AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBfEpAoqGJfh32BPvvOaFWiwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNvNhzfv64VtuBfoSwIBEIA7LSUAs1QtdQZ4OoucUso2lxI0DP1IJJCCd9WZxUy9fTIP%2BpnE6IHAD37n7bAlbvv9tPArKUC9OHNraMwAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFLoLEZk74YGWBMylH1WKN4AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMD0HrSEDayxRrSfdYAgEQgDvza6sBLZRn2l7NZy3vrn%2FDN0pKlsZrax6JnET5tylXSJCq5cqaDySDnkBjT0ZEubIzktbeoGzc4mtjvwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEATYY8GGWRPOclcqfjPAAlbcAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzAHQb7IYoqO4SRDcECARCAO%2FYTqLvHobnJHrmAxCbiEFlJkp0v8LDaX16ebHaz2aT6rnQPdOrH38g3Yn%2BUQnRdK%2BvhOVJhSUJg6vxzAgAAAAAMAAAQAAAAAAAAAAAAAAAAAE%2FsQZ6pHNm3IixyDikjFkT%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADL2vd80tF8OpnQb%2FYSZ4Nw9%2BLU8pZwZPNIGEYVKUVqfZjaUqPq05h9tRl0P4Ol%2FeYip6TM6fn2bcbTeaFe5v0QmIbQ%3D&product=jira) on a Jira Cloud site.
2. Open the sidebar's **Apps → Sealed Alpha**, enter a project key and click **Set up demo**. It creates three work items with stories A, B and C. **Clear demo records** removes them again (admins only); real records are never touched.
3. Open each work item, click the **Apps** icon under the title, and choose **Sealed Alpha**.
4. To see the gate, add the **Sealed Alpha gate** validator to the Done transition of a **company-managed** project's workflow.
5. Open the sidebar's **Apps → Sealed Alpha** for the register, or search with JQL:

   ```
   sealedAlphaVerdict = FAIL ORDER BY sealedAlphaTries DESC
   ```

## Develop

```
npm install
npm test            # 245 tests: engine, sandbox, certificate, two-approver override, pass diagnostics, demo setup, holdout windows, agent-sweep example, service, gate, actions, register, import, receipt, JQL property, policy
forge lint
forge deploy -e development
forge install --site <your-site>.atlassian.net --product jira -e development
```

Requires Node `^22.23.4 || ^24.22.1 || >=26.12.1` for the Forge CLI. The engine lives in `src/engine/` (pure, no Forge imports). `src/service.js` holds the storage-backed rules, `src/gate.js` the gate decision, `src/actions.js` the shared Rovo and MCP handlers, and `src/frontend/panel.jsx` the UI.

## Honest limitations

- **Only logged trials count.** The ledger can't see backtests that were never logged. SKILL.md and the MCP tool make logging the default path for coding agents, but a person or agent determined to hide trials can still do so.
- **Effective N is an approximation.** The default uses the full trial count, which is conservative for correlated variants. Lowering it needs a written reason, and the panel shows both numbers.
- **Dispersion comes from the ledger.** DSR assumes the spread of logged trial Sharpes represents the trials. With fewer than 2 trials it uses an assumed SD of 1.0 and says so.
- **Partial chain verification.** Storage keeps the most recent 100 trials plus a checkpoint (`baseHash`, `baseCount`). Verification proves those 100 link to the checkpoint and to the head, but trials before the checkpoint can't be re-verified from storage alone. The seal and override hashes posted as Jira comments are the external anchors.
- **The gate needs company-managed projects.** Jira only offers app workflow validators in company-managed project workflows. In team-managed projects the panel, Rovo agent and MCP tools work, but there is no gate.
- **Rovo may filter approval requests.** In testing, Rovo's own content filter blocked prompts asking the agent to approve or override before the agent saw them. Nothing was approved either way, but you won't always see the agent's own refusal.
- **MCP is a preview.** A site admin has to enable the app's MCP tools in Atlassian Administration, and each client signs in with OAuth.
- **JQL values are a cache.** The verdict property is written after each change to a record (and for every record when the policy changes). If a write fails it is logged and the save still succeeds, so a JQL result can lag the panel until the next change. The panel, gate and register always compute live.
- **The register shows at most 200 records**, filtered to work items the viewer can see in Jira.
- **No PBO (Probability of Backtest Overfitting).** PBO needs the daily returns of every trial, to re-rank them across sample splits. The ledger stores one Sharpe per trial, so it stays small enough for Forge storage and tools can log a sweep in one call. DSR, the tries budget and the minimum track record need only those numbers.
- **Not built:** real market data, charts libraries, Marketplace listing and live trading were out of scope.

Decision support for strategy governance, not investment advice.
