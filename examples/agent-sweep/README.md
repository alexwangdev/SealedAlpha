# Agent sweep: the 200 tries behind one winner

A coding agent's overnight sweep, reproduced on data with **no edge at all**: 20 synthetic markets × 10 momentum lookbacks = 200 variants, costs included. Every market is seeded random noise, so whatever wins, wins by luck.

```bash
node examples/agent-sweep/sweep.mjs
```

```
200 variants on zero-edge data (seed 2). 86 had a positive Sharpe.
Best: tsmom market=M08 lookback=90  Sharpe 1.70  (690 days, 121 trades)
Wrote examples/agent-sweep/out/trials.csv and examples/agent-sweep/out/best.json.
```

No dependencies, no network, no market data. The same seed always gives the same file; try `--seed 3` for another night.

## What Sealed Alpha says about the winner

| Reported as | Luck threshold | Confidence it beats luck | Verdict |
|---|---|---|---|
| The only try | 0.00 | about 100% | looks like a strategy |
| One of the 200 tries behind it | 1.90 | 37% | **FAIL**: not distinguishable from luck |

Same Sharpe, same data. The only difference is whether the other 199 tries were counted. `npm test` checks this result (`test/sweep.test.js`).

## Run it with a coding agent

1. In Jira, create a work item for the strategy, for example `SAG-12`.
2. Connect your coding agent (for example Claude Code) to the Sealed Alpha MCP server. See [the walkthrough](../../docs/JUDGE-WALKTHROUGH.md), step 8.
3. Give the agent the skill in [`skills/sealed-alpha/SKILL.md`](../../skills/sealed-alpha/SKILL.md) and this prompt:

   > Run `node examples/agent-sweep/sweep.mjs`. Log every row of `examples/agent-sweep/out/trials.csv` to SAG-12 with `log-trials`, failures included, in one call. Then call `check-strategy-ready` for SAG-12 and tell me whether the best variant can go live, and why.

4. The work item's panel shows **200 tries**. Record the candidate from `best.json` with **Record candidate**; candidates are recorded by a person, not the agent. The verdict is FAIL, and the workflow gate blocks the move to Done.

No MCP? Paste `trials.csv` into the panel's **Import CSV** instead. The result is the same.

## What this example is not

Synthetic prices and a deliberately simple strategy. It shows how the trial count changes the bar; it is not a trading model, and nothing here is investment advice.
