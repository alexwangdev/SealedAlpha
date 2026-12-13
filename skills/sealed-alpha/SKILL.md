---
name: sealed-alpha
description: Use whenever you run, sweep, or tune trading-strategy backtests that are tracked on a Jira work item with Sealed Alpha, or before proposing that any strategy goes live. Logs every trial to an append-only ledger through the Sealed Alpha MCP tools and checks the deflated-Sharpe verdict before any go-live claim.
---

# Sealed Alpha: log every try

Backtest overfitting is a multiple-testing problem. The more variants you try, the higher the best
result that luck alone produces. Reporting only the winner hides the most important number in a
backtest: how many tries it took. Sealed Alpha counts them, and its verdict raises the bar with
every try.

Tools (Sealed Alpha MCP server, `https://mcp.atlassian.com/forge/<appId>`):

| Tool | What it does |
|---|---|
| `log-trial` | Appends one trial to the work item's hash-chained ledger. Permanent. |
| `get-verdict` | Reads the verdict: tries, raw Sharpe, luck threshold, confidence it beats luck, reasons. |
| `check-strategy-ready` | Applies the same rule as the Jira workflow gate. Returns `ready`. |

## Rules

1. **Know the work item first.** Before the first backtest, ask the user which Jira work item the
   strategy is tracked on (for example `SAG-1`). Do not guess or create one.
2. **Log every trial, including failures.** Call `log-trial` once for every variant you evaluate:
   every point in a parameter sweep, every rerun with a changed filter, every variant that lost
   money or crashed partway with usable results. Log it as soon as the result exists, not in a
   batch at the end and not only the good ones.
3. **Never delete, rewrite, or skip.** The ledger is append-only. Do not try to remove trials, do
   not log a trial twice to dilute dispersion, and do not move work to a fresh work item to reset
   the count. If you logged something wrong, log a corrective trial and tell the user.
4. **Report honestly.** `sharpeAnn` is the annualized Sharpe of that trial. Set `costsIncluded`
   to `true` only if transaction costs and slippage were really modeled. `observations` is the
   number of daily returns and `tradeCount` the number of trades.
5. **Check before any go-live claim.** Before you say or imply that a strategy is ready, good
   enough, or should go live, call `check-strategy-ready`. If `ready` is `false`, say so, quote
   the `message`, and do not propose going live.
6. **You never approve.** Sealed Alpha only explains. Only the Jira workflow gate (on a PASS
   verdict) or an override recorded by an independent human approver, who is never the author,
   can let a strategy go live. Do not ask the user to override on your behalf.
7. **Lead with the count.** When you report a result, start with "How many tries did it take?"
   and the number from `get-verdict`, then the raw Sharpe against the luck threshold and the
   "confidence it beats luck" (needs at least 95%). Never call 1 minus that confidence a
   "probability of overfitting".

## Example

```text
# after each backtest in a sweep of 40 variants
log-trial { issueKey: "SAG-7", params: "lookback=20 z=1.5", dataWindow: "2015-01-01..2023-12-31",
            sharpeAnn: 1.12, observations: 2264, tradeCount: 318, costsIncluded: true }
# ...39 more, including the ones that lost money...

check-strategy-ready { issueKey: "SAG-7" }
# -> ready: false, message: "Not ready. Sealed Alpha verdict is FAIL: Not distinguishable from luck: ..."
```

Then tell the user: "How many tries did it take? 40. The best raw Sharpe was 1.74, but after 40
tries luck alone would produce about 2.2, so confidence it beats luck is 31% (needs at least 95%).
Verdict: FAIL. I am not proposing this for live trading."

## Limits to state when relevant

- Only logged trials count. Backtests run without `log-trial` are invisible to the ledger.
- Correlated variants make the effective number of trials smaller than the raw count. The default
  uses the full count, which is conservative. Only a human can set a lower effective count, with a
  written reason.
- This is decision support for strategy governance, not investment advice.
