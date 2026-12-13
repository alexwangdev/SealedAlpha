# Video script (about 3 minutes)

Record on a clean Jira site with the production install. Prepare four work items in a company-managed project with the Sealed Alpha gate on the Done transition: empty, A, B and C. Use fresh work items: overrides are permanent.

| Time | On screen | Voice-over |
|---|---|---|
| 0:00–0:15 | Title card: "How many tries did it take?" | "Your coding agent tried 10,000 strategies last night. It showed you one. Sealed Alpha counts the other 9,999." |
| 0:15–0:40 | The simulation table from the README (10 → 1.48, 100 → 2.48, 10,000 → 3.85). | "These are pure-noise strategies with zero edge. Take the best of 100 independent tries and the median Sharpe is 2.48. Most desks would trade that. It's luck. The more you try, the higher the bar should be." |
| 0:40–0:55 | Empty work item, Apps icon → Sealed Alpha. "No trials logged. How many tries did it take?" | "Sealed Alpha lives on the Jira work item where the strategy is tracked. It asks one question." |
| 0:55–1:25 | Story A: 200 tries, the raw-Sharpe bar short of the luck-threshold bar, 18%, red FAIL. | "This is the agent's winner: a Sharpe of 1.85. But it took 200 tries, and luck alone would produce about 2.77. Confidence it beats luck: 18%, against a 95% bar. FAIL. The agent doesn't get a vote: the verdict is computed in code, using the Deflated Sharpe Ratio." |
| 1:25–1:40 | Move A to Done → "Sealed Alpha verdict is FAIL…" error. | "And the workflow gate holds. It can't go live." |
| 1:40–2:00 | Story B: 3 tries, SEALED, the seal-hash comment, 96%, green PASS. Move to Done → succeeds. | "Here's the honest one: three tries, criteria sealed before the holdout, and the hash posted in Jira's own history. 96%. It passes, and it moves." |
| 2:00–2:15 | Story C: VOID, SEAL BROKEN, changed fields listed. Move to Done → blocked. | "Move the goalposts after sealing and the hash no longer matches. VOID." |
| 2:15–2:30 | Back on A: Override…, type a reason, red OVERRIDDEN banner. Move to Done → succeeds. | "People can still decide: an independent approver, never the author, can override with a reason. It's hash-chained and stays red forever." |
| 2:30–2:50 | Coding agent terminal calling `log-trial`, then the panel's trial count going up. Then `check-strategy-ready` → "Not ready". | "Coding agents connect through MCP. Our skill tells them to log every trial, including the failures, and to check readiness before proposing anything goes live." |
| 2:50–3:00 | Rovo chat: "How many tries did this take?" → "It took 200 logged tries…" End card with repo URL. | "Rovo explains the verdict. It never approves. Sealed Alpha: the trial count, kept honestly." |

**Before recording**
- Switch the site language to English if you can, so the Jira errors match the captions.
- Enable the production install's MCP tools in Atlassian Administration, and connect the client in advance.
- Keep the honest-limitations slide ready in case of a Q&A: only logged trials count, and this is not investment advice.
