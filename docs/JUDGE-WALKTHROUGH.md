# Judge walkthrough (about 5 minutes)

You need a Jira Cloud site where you're an admin. A free site works.

## 1. Install (1 minute)

1. Open the [install link](https://developer.atlassian.com/console/install/7be389f2-2a3c-45ec-8415-5389b9c069a9?signature=AYABeKdyw0GXAsxReGebZQHa9r4AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBfEpAoqGJfh32BPvvOaFWiwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNvNhzfv64VtuBfoSwIBEIA7LSUAs1QtdQZ4OoucUso2lxI0DP1IJJCCd9WZxUy9fTIP%2BpnE6IHAD37n7bAlbvv9tPArKUC9OHNraMwAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFLoLEZk74YGWBMylH1WKN4AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMD0HrSEDayxRrSfdYAgEQgDvza6sBLZRn2l7NZy3vrn%2FDN0pKlsZrax6JnET5tylXSJCq5cqaDySDnkBjT0ZEubIzktbeoGzc4mtjvwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEATYY8GGWRPOclcqfjPAAlbcAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzAHQb7IYoqO4SRDcECARCAO%2FYTqLvHobnJHrmAxCbiEFlJkp0v8LDaX16ebHaz2aT6rnQPdOrH38g3Yn%2BUQnRdK%2BvhOVJhSUJg6vxzAgAAAAAMAAAQAAAAAAAAAAAAAAAAAE%2FsQZ6pHNm3IixyDikjFkT%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADL2vd80tF8OpnQb%2FYSZ4Nw9%2BLU8pZwZPNIGEYVKUVqfZjaUqPq05h9tRl0P4Ol%2FeYip6TM6fn2bcbTeaFe5v0QmIbQ%3D&product=jira).
2. Click **Get app**, choose your site, and click **Install**. The app asks for three permissions: app storage, reading Jira work, and writing Jira work (used only to post seal-hash and agent-check comments).

## 2. Set up the demo and open the panel (1 minute)

1. In the left sidebar, open **Apps → Sealed Alpha**. Under **Try it in one click**, enter a project key (for example `SAG`) and click **Set up demo**. Three work items are created: demo A, B and C.
2. Open one of them. Under the title, click the **Apps** icon (the second icon in the row of buttons) and choose **Sealed Alpha**.
3. You'll see its story right away. On a work item without a record you'd see **"No trials logged. How many tries did it take?"** instead.

New work items don't show the panel until you add it this way once. To start over, click **Clear demo records…** on the register (Jira admins): it removes demo records only, never real ones.

## 3. The three stories (2 minutes)

**Set up demo** already loaded these. You can also load them by hand on an empty work item; demo stories never replace a real ledger.

| Story | What you should see |
|---|---|
| **Load demo A: agent's winner** | **200 tries.** Raw Sharpe 1.85 against a luck threshold of 2.77. "Confidence it beats luck: 18% (needs ≥ 95%)". Red **FAIL**. "NOT SEALED". |
| **Load demo B: honest one** | **3 tries**, sealed before the holdout. Raw 1.90 against a threshold of 0.85, holdout 1.35. **96%**, green **PASS**. A "[Demo] Sealed Alpha seal" comment with the SHA-256 hash appears on the work item. |
| **Load demo C: goalpost move** | **VOID**, "SEAL BROKEN". The panel lists the sealed fields that changed after sealing (lookback 60 → 45, vol target 10% → 12%). |

Same idea, different trial counts: the bar moves with N, not with how good the result looks.

Under the confidence line, each panel says what it would take to pass. Story A: "Sharpe needed to pass after 200 tries: 4.45 (you have 1.85)", "This result would pass only if tries ≤ 1", and no track record is long enough below the luck threshold. Story B needs 1.81, passes up to 3 tries and already has a long enough record.

The last line is a second, independent method (Harvey–Liu). Story A: "after 200 tries, nothing of the 1.85 Sharpe survives the multiple-testing adjustment." Story B: "1.90 is worth about 1.71 (a 10% haircut)."

## 4. Register, receipt, JQL and bulk import (2 minutes)

1. **Register:** expand the left sidebar, open **Apps** and choose **Sealed Alpha**. Stories C (VOID), A (FAIL, 18%) and B (PASS, 96%) are listed worst first, with the same numbers as their panels. The **Luck-threshold explorer** tab shows the bar for any N; the **Audit** tab re-verifies each stored hash chain.
2. **Audit receipt:** on story C's panel, click **Copy audit receipt**. The Markdown shows VOID and the sealed field that changed (lookback 60 → 45, vol target 10% → 12%).
   **Certificate** shows the same facts on one page. **Copy as HTML** gives a standalone page to save, print or file.
3. **JQL:** in the issue search, switch to JQL and run `sealedAlphaVerdict = FAIL ORDER BY sealedAlphaTries DESC`. Try `sealedAlphaVerdict in (FAIL, VOID)` to see both blocked stories. On our test site the results were up to date as soon as a panel changed.
4. **Bulk import:** on a new work item, click **Import CSV**, paste rows with the header `params,dataWindow,sharpeAnn,observations,tradeCount,costsIncluded` and click **Import trials**. Change one row's `costsIncluded` to `maybe` and nothing is imported; the error names the line.
5. **Holdout overlap:** on that work item, click **Record candidate** and set the in-sample window to `2021-01-04..2023-12-29` and the holdout window to `2023-10-02..2024-09-30`. The verdict is FAIL with "Holdout window … overlaps the in-sample window … (shared 2023-10-02..2023-12-29)", and the gate would block it.

## 5. The gate (2 minutes, optional)

The gate needs a **company-managed** project. Team-managed projects don't offer app validators.

1. Create a company-managed project (for example the Scrum or Kanban template, "company-managed").
2. Go to **Project settings → Workflows**, edit the workflow, and select the transition into **Done**.
3. Under **Rules**, find **Validate details** and click **+**. Choose **Sealed Alpha gate** (listed under the sealed-alpha Marketplace rules), click **Add**, then **Update workflow**.
4. In that project, create three work items, load stories A, B and C, and move each one to Done:
   - **A:** blocked with "Sealed Alpha verdict is FAIL: Not distinguishable from luck: confidence 18% is below the 95% bar."
   - **B:** moves to Done.
   - **C:** blocked with "Sealed Alpha verdict is VOID: Seal hash does not match the current parameters…"
5. On A, click **Override…**, type a reason and click **Record override**. A red **OVERRIDDEN** banner appears; the verdict stays FAIL. Now A moves to Done.

The demo author is fictional, so you count as an independent approver. In real use the author can't override their own strategy, and the override is permanent. After more than 500 tries, an override needs two different approvers. To see that with one account, set **Second approver above (tries)** to 100 on the policy page first: the panel then shows "Override 1/2" and the gate stays closed.

## 6. Policy (optional, Jira admins)

The page has three one-click presets: **Prop firm** (90% bar), **Bank model risk** (95%, the default) and **Research** (the lowest bars allowed, for recording only).

Open **Settings** (the gear) **→ Marketplace apps**, then **Sealed Alpha policy** in the left menu. Raise the minimum trades to 500 and save: story B turns FAIL on its panel, in the register and at the gate, because verdicts are computed live. Click **Restore defaults** to put it back. Both changes stay in the history with who made them.

## 7. Rovo agent (optional, needs Rovo on the site)

Open Rovo chat on a demo work item, pick the **Sealed Alpha** agent, and try the starter **"How many tries did this strategy take?"** or **"Is this strategy ready to go live?"**. The agent reads the verdict through the app's actions and explains it. It can't approve anything.

Everything in steps 2 to 6 works without Rovo.

## 8. MCP for coding agents (optional, admin setup)

1. In **Atlassian Administration → Apps → Sites →** your site **→ Connected apps → Sealed Alpha**, enable the MCP tools `log-trial`, `log-trials`, `check-strategy-ready` and `get-verdict`.
2. Point an MCP client (for example Claude Code) at `https://mcp.atlassian.com/forge/7be389f2-2a3c-45ec-8415-5389b9c069a9` and approve the Atlassian sign-in.
3. Ask the agent to log a trial on a work item. It appears in that work item's panel, and the trial count goes up. Then ask it whether the strategy is ready to go live: it calls `check-strategy-ready`, which applies the same rule as the gate. The check appears under **Agent checks** on the panel and as a one-line Jira comment.

See [`skills/sealed-alpha/SKILL.md`](../skills/sealed-alpha/SKILL.md) for the instructions coding agents follow.
