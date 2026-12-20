import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Stack, Inline, Heading, Text, Strong, Em, Lozenge, Button, SectionMessage, Textfield, Label,
  Spinner, DynamicTable, Link, Tabs, Tab, TabList, TabPanel,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const VERDICT_APPEARANCE = { PASS: 'success', FAIL: 'removed', VOID: 'moved', INCONCLUSIVE: 'inprogress' };
const SEAL_LABEL = { missing: 'NOT SEALED', valid: 'SEALED', mismatch: 'SEAL BROKEN', 'trials-after-seal': 'SEAL STALE' };
const pct = (x) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`);
const fx = (x, d = 2) => (x === null || x === undefined ? '—' : Number(x).toFixed(d));

function Register({ data }) {
  const rows = data.rows;
  if (!rows.length) {
    return (
      <SectionMessage appearance="information" title="No strategies yet">
        <Text>Use Set up demo above to create the three demo stories in one click. Or open any work item, click the Apps icon under its title and choose Sealed Alpha, then log your first trial. Strategies appear here, worst first.</Text>
      </SectionMessage>
    );
  }
  const head = {
    cells: ['Work item', 'Candidate', 'Tries', 'Raw Sharpe', 'Luck threshold', 'Sharpe needed', 'Max tries', 'Confidence', 'Verdict', 'Seal', 'Override']
      .map((c) => ({ key: c, content: c })),
  };
  const body = rows.map((r) => ({
    key: r.issueId,
    cells: [
      { key: 'k', content: r.issueKey ? <Link href={`/browse/${r.issueKey}`}>{r.issueKey}</Link> : r.issueId },
      { key: 'n', content: r.demo ? <Stack space="space.025"><Text>{r.name ?? '—'}</Text><Inline><Lozenge>DEMO</Lozenge></Inline></Stack> : (r.name ?? '—') },
      { key: 't', content: String(r.tries) },
      { key: 'r', content: fx(r.rawSharpeAnn) },
      { key: 'h', content: r.verdict === 'VOID' ? '—' : fx(r.threshold) },
      { key: 'q', content: r.verdict === 'VOID' ? '—' : fx(r.requiredSharpe) },
      { key: 'm', content: r.maxTries === null || r.maxTries === undefined || r.verdict === 'VOID' ? '—' : `${r.maxTries.toLocaleString('en-US')}${r.maxTriesUnlimited ? '+' : ''}` },
      { key: 'c', content: pct(r.confidence) },
      { key: 'v', content: r.verdict ? <Lozenge appearance={VERDICT_APPEARANCE[r.verdict]} isBold>{r.verdict}</Lozenge> : <Lozenge>NO CANDIDATE</Lozenge> },
      { key: 's', content: SEAL_LABEL[r.sealState] },
      { key: 'o', content: r.overrideActive ? <Lozenge appearance="removed" isBold>OVERRIDDEN</Lozenge> : r.overridePending ? `${r.overridePending} approvers` : (r.overrideCount ? 'stale' : '—') },
    ],
  }));
  return (
    <Stack space="space.100">
      <Text>Sorted by confidence it beats luck, worst first. Numbers are computed live, the same way as on each work item's panel. Sharpe needed: the lowest Sharpe that would pass after this many tries. Max tries: the most tries after which this Sharpe would still pass.</Text>
      {data.policy && <Text><Em>{data.policy}</Em></Text>}
      <DynamicTable head={head} rows={body} />
      {data.capped && <Text><Em>Showing the first 200 of {data.totalRecords} records.</Em></Text>}
      {data.hidden > 0 && <Text><Em>{data.hidden} record(s) are on work items you can't see and are not shown.</Em></Text>}
    </Stack>
  );
}

function Audit({ rows }) {
  if (!rows.length) return <Text>No records to verify yet.</Text>;
  const broken = rows.filter((r) => !r.audit.ok);
  const head = { cells: ['Work item', 'Trial chain', 'Entries verified', 'Checkpoint', 'Override chain'].map((c) => ({ key: c, content: c })) };
  const body = rows.map((r) => {
    const t = r.audit.trials;
    return {
      key: r.issueId,
      cells: [
        { key: 'k', content: r.issueKey ?? r.issueId },
        { key: 't', content: t.ok ? <Lozenge appearance="success">VERIFIED</Lozenge> : <Lozenge appearance="removed" isBold>BROKEN at #{t.brokenAt}</Lozenge> },
        { key: 'n', content: t.ok ? `#${t.checkpointCount + 1}–#${t.lastIndex}` : t.reason },
        { key: 'c', content: t.checkpointCount ? `after #${t.checkpointCount} (${t.checkpointHash.slice(0, 12)}…)` : 'genesis' },
        { key: 'o', content: r.audit.overrides.ok ? `${r.audit.overrides.count} verified` : <Lozenge appearance="removed" isBold>BROKEN</Lozenge> },
      ],
    };
  });
  return (
    <Stack space="space.100">
      <SectionMessage appearance={broken.length ? 'error' : 'success'}>
        <Text>
          {broken.length
            ? `${broken.length} of ${rows.length} record(s) failed chain verification.`
            : `All ${rows.length} record(s) verified: each stored trial segment links to its checkpoint and to the ledger head.`}
        </Text>
      </SectionMessage>
      <DynamicTable head={head} rows={body} />
      <Text><Em>Storage keeps the latest 100 trials per work item plus a checkpoint hash. Trials before the checkpoint can't be re-verified from storage; the seal and override hashes in Jira comments are the external anchors.</Em></Text>
    </Stack>
  );
}

function Explorer() {
  const [n, setN] = useState('100');
  const [sd, setSd] = useState('1.0');
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  const run = async () => {
    setErr(null);
    const r = await invoke('explore', { n: Number(n), sd: Number(sd) });
    if (r && r.ok) setRes(r); else { setRes(null); setErr((r && r.error) || 'Could not compute.'); }
  };
  useEffect(() => { run(); }, []);
  const head = { cells: [{ key: 'n', content: 'Tries (N)' }, { key: 't', content: 'Luck threshold (annualized Sharpe)' }] };
  return (
    <Stack space="space.150">
      <Text>The best Sharpe that pure luck produces after N independent tries, given how spread out the tries' Sharpes are. A real result has to clear this bar, not zero.</Text>
      <Inline space="space.200" alignBlock="end">
        <Stack space="space.050"><Label labelFor="sa-n">Tries N (1–100000)</Label><Textfield id="sa-n" value={n} onChange={(e) => setN(e.target.value)} /></Stack>
        <Stack space="space.050"><Label labelFor="sa-sd">Trial-Sharpe SD</Label><Textfield id="sa-sd" value={sd} onChange={(e) => setSd(e.target.value)} /></Stack>
        <Button appearance="primary" onClick={run}>Compute</Button>
      </Inline>
      {err && <SectionMessage appearance="error"><Text>{err}</Text></SectionMessage>}
      {res && (
        <Stack space="space.100">
          <Heading size="small">After {res.n} {res.n === 1 ? 'try' : 'tries'}, luck alone reaches about {fx(res.threshold)}</Heading>
          <DynamicTable head={head} rows={res.table.map((r) => ({ key: String(r.n), cells: [{ key: 'n', content: String(r.n) }, { key: 't', content: fx(r.threshold) }] }))} />
          <Text><Em>Independent tries. Correlated variants have a lower effective N.</Em></Text>
        </Stack>
      )}
    </Stack>
  );
}

function DemoTools({ onChanged }) {
  const [projectKey, setProjectKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const run = async (name, payload) => {
    setBusy(true);
    setResult(null);
    try {
      const r = await invoke(name, payload);
      setResult(r);
      if (r && r.ok) await onChanged();
    } catch (e) {
      setResult({ ok: false, error: 'Sealed Alpha could not reach its backend. Refresh and try again.' });
    } finally {
      setBusy(false);
      setConfirmClear(false);
    }
  };
  return (
    <Stack space="space.100">
      <Heading size="small">Try it in one click</Heading>
      <Text>Creates three work items in a project you choose and loads the demo stories: A, the agent's winner (FAIL); B, the honest one (PASS); C, the goalpost move (VOID). Then open each one and choose Sealed Alpha from its Apps icon.</Text>
      <Inline space="space.200" alignBlock="end">
        <Stack space="space.050">
          <Label labelFor="sa-project">Project key</Label>
          <Textfield id="sa-project" placeholder="SAG" value={projectKey} onChange={(e) => setProjectKey(e.target.value)} />
        </Stack>
        <Button appearance="primary" isDisabled={busy || !projectKey.trim()} onClick={() => run('setupDemo', { projectKey })}>Set up demo</Button>
        {!confirmClear && <Button isDisabled={busy} onClick={() => setConfirmClear(true)}>Clear demo records…</Button>}
        {confirmClear && <Button appearance="warning" isDisabled={busy} onClick={() => run('clearDemo', {})}>Confirm: clear demo records</Button>}
        {confirmClear && <Button appearance="subtle" isDisabled={busy} onClick={() => setConfirmClear(false)}>Cancel</Button>}
      </Inline>
      {confirmClear && <Text><Em>Removes the Sealed Alpha records of demo stories only (marked DEMO). Real ledgers are never touched. The work items themselves and their seal comments stay in Jira. Jira administrators only.</Em></Text>}
      {busy && <Spinner label="Working" />}
      {result && !result.ok && <SectionMessage appearance="error"><Text>{result.error}</Text></SectionMessage>}
      {result && result.ok && result.created && (
        <SectionMessage appearance="success" title="Demo ready">
          <Text>Created {result.created.map((c) => `${c.key} (story ${c.story})`).join(', ')} as {result.issueType}. Open each, click the Apps icon under the title and choose Sealed Alpha.</Text>
          <Inline space="space.150">{result.created.map((c) => <Link key={c.key} href={`/browse/${c.key}`}>{c.key}</Link>)}</Inline>
        </SectionMessage>
      )}
      {result && result.ok && result.cleared && (
        <SectionMessage appearance="success">
          <Text>{result.cleared.length ? `Cleared ${result.cleared.length} demo record(s): ${result.cleared.map((c) => c.key || c.id).join(', ')}. Their work items now show an empty Sealed Alpha panel and can take a demo again.` : 'There were no demo records to clear.'}</Text>
        </SectionMessage>
      )}
    </Stack>
  );
}

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = async () => {
    setError(null);
    try {
      const r = await invoke('getRegister');
      if (r && r.ok) setData(r); else setError((r && r.error) || 'Could not load the register.');
    } catch (e) {
      setError('Sealed Alpha could not reach its backend. Reload the page and try again.');
    }
  };
  useEffect(() => { load(); }, []);

  return (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="center" spread="space-between">
        <Heading size="large">Sealed Alpha — How many tries did it take?</Heading>
        <Button onClick={load}>Refresh</Button>
      </Inline>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      <DemoTools onChanged={load} />
      <Tabs id="sa-tabs">
        <TabList>
          <Tab>Register</Tab>
          <Tab>Luck-threshold explorer</Tab>
          <Tab>Audit</Tab>
        </TabList>
        <TabPanel>{data ? <Register data={data} /> : (!error && <Spinner label="Loading register" />)}</TabPanel>
        <TabPanel><Explorer /></TabPanel>
        <TabPanel>{data ? <Audit rows={data.rows} /> : (!error && <Spinner label="Loading audit" />)}</TabPanel>
      </Tabs>
      <Text><Strong>Decision support for strategy governance, not investment advice.</Strong></Text>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
