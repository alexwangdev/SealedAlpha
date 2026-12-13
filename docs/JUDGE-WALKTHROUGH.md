# Judge walkthrough (about 5 minutes)

You need a Jira Cloud site where you're an admin. A free site works.

## 1. Install (1 minute)

1. Open the installation link from the Devpost submission: `INSTALL_LINK_HERE`.
2. Click **Get app**, choose your site, and click **Install**. The app asks for three permissions: app storage, reading Jira work, and writing Jira work (used only to post seal-hash comments).

## 2. Open the panel (30 seconds)

1. Open any work item in any project.
2. Under the title, click the **Apps** icon (the second icon in the row of buttons) and choose **Sealed Alpha**.
3. You'll see: **"No trials logged. How many tries did it take?"**

New work items don't show the panel until you add it this way once.

## 3. The three stories (2 minutes)

Use a separate work item for each story. Demo data only overwrites the work item you load it on.

| Click | What you should see |
|---|---|
| **Load demo A: agent's winner** | **200 tries.** Raw Sharpe 1.85 against a luck threshold of 2.77. "Confidence it beats luck: 18% (needs ≥ 95%)". Red **FAIL**. "NOT SEALED". |
| **Load demo B: honest one** | **3 tries**, sealed before the holdout. Raw 1.90 against a threshold of 0.85, holdout 1.35. **96%**, green **PASS**. A "[Demo] Sealed Alpha seal" comment with the SHA-256 hash appears on the work item. |
| **Load demo C: goalpost move** | **VOID**, "SEAL BROKEN". The panel lists the sealed fields that changed after sealing (lookback 60 → 45, vol target 10% → 12%). |

Same idea, different trial counts: the bar moves with N, not with how good the result looks.

## 4. The gate (2 minutes, optional)

The gate needs a **company-managed** project. Team-managed projects don't offer app validators.

1. Create a company-managed project (for example the Scrum or Kanban template, "company-managed").
2. Go to **Project settings → Workflows**, edit the workflow, and select the transition into **Done**.
3. Under **Rules**, find **Validate details** and click **+**. Choose **Sealed Alpha gate** (listed under the sealed-alpha Marketplace rules), click **Add**, then **Update workflow**.
4. In that project, create three work items, load stories A, B and C, and move each one to Done:
   - **A:** blocked with "Sealed Alpha verdict is FAIL: Not distinguishable from luck: confidence 18% is below the 95% bar."
   - **B:** moves to Done.
   - **C:** blocked with "Sealed Alpha verdict is VOID: Seal hash does not match the current parameters…"
5. On A, click **Override…**, type a reason and click **Record override**. A red **OVERRIDDEN** banner appears; the verdict stays FAIL. Now A moves to Done.

The demo author is fictional, so you count as an independent approver. In real use the author can't override their own strategy, and the override is permanent.

## 5. Rovo agent (optional, needs Rovo on the site)

Open Rovo chat on a demo work item, pick the **Sealed Alpha** agent, and try the starter **"How many tries did this strategy take?"** or **"Is this strategy ready to go live?"**. The agent reads the verdict through the app's read-only actions and explains it. It can't approve anything.

Everything in steps 2 to 4 works without Rovo.

## 6. MCP for coding agents (optional, admin setup)

1. In **Atlassian Administration → Apps → Sites →** your site **→ Connected apps → Sealed Alpha**, enable the MCP tools `log-trial`, `check-strategy-ready` and `get-verdict`.
2. Point an MCP client (for example Claude Code) at `https://mcp.atlassian.com/forge/7be389f2-2a3c-45ec-8415-5389b9c069a9` and approve the Atlassian sign-in.
3. Ask the agent to log a trial on a work item. It appears in that work item's panel, and the trial count goes up. Then ask it whether the strategy is ready to go live: it calls `check-strategy-ready`, which applies the same rule as the gate.

See [`skills/sealed-alpha/SKILL.md`](../skills/sealed-alpha/SKILL.md) for the instructions coding agents follow.
