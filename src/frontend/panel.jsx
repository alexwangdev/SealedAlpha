import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Stack, Inline, Heading, Text, Strong, Em, Lozenge, Button, ButtonGroup, ProgressBar,
  SectionMessage, Textfield, TextArea, Label, Checkbox, Spinner, DynamicTable, Code, User,
  Modal, ModalHeader, ModalTitle, ModalBody, ModalFooter, ModalTransition,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const DEMO_PREFIX = 'demo:';

const VERDICT_APPEARANCE = { PASS: 'success', FAIL: 'removed', VOID: 'moved', INCONCLUSIVE: 'inprogress' };
// Short lozenge labels (lozenges truncate); the explanation goes in the line below.
const SEAL_LABEL = {
  missing: ['NOT SEALED', 'default', 'Seal the criteria before the holdout.'],
  valid: ['SEALED', 'success', null],
  mismatch: ['SEAL BROKEN', 'removed', 'Sealed fields changed after sealing. Reseal to get a verdict.'],
  'trials-after-seal': ['SEAL STALE', 'removed', 'Trials were logged after sealing. Reseal to get a verdict.'],
};

const barText = (bar) => `${Math.round(bar * 1000) / 10}%`;
const policyText = (p) => (p ? `Policy: confidence ≥ ${barText(p.confidenceBar)} · trades ≥ ${p.minTrades} · observations ≥ ${p.minObservations} · 2 approvers to override a FAIL above ${p.quorumThreshold} tries` : null);

const pct = (x) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`);
const fx = (x, d = 2) => (x === null || x === undefined ? '—' : Number(x).toFixed(d));

function Person({ id }) {
  if (!id) return <Text>—</Text>;
  if (id.startsWith(DEMO_PREFIX)) return <Text><Em>Overnight sweep agent (demo)</Em></Text>;
  return <User accountId={id} />;
}

function Field({ id, label, value, onChange, placeholder, multiline }) {
  return (
    <Stack space="space.050">
      <Label labelFor={id}>{label}</Label>
      {multiline ? (
        <TextArea id={id} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <Textfield id={id} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </Stack>
  );
}

function useFormState(initial) {
  const [values, setValues] = useState(initial);
  const bind = (key) => ({ id: `sa-${key}`, value: values[key], onChange: (v) => setValues((s) => ({ ...s, [key]: v })) });
  return [values, bind, setValues];
}

// ---------- forms ----------

function TrialForm({ onSubmit, busy }) {
  const [v, bind, set] = useFormState({ params: '', dataWindow: '', sharpeAnn: '', observations: '252', tradeCount: '', costsIncluded: true });
  return (
    <Stack space="space.100">
      <Heading size="xsmall">Log a trial (failures too — trials cannot be deleted)</Heading>
      <Field label="Parameters summary" placeholder="lookback=20 z=1.5" {...bind('params')} />
      <Field label="Data window" placeholder="2021-01-04..2021-12-31" {...bind('dataWindow')} />
      <Inline space="space.100">
        <Field label="Annualized Sharpe" placeholder="0.84" {...bind('sharpeAnn')} />
        <Field label="Observations (days)" {...bind('observations')} />
        <Field label="Trades" {...bind('tradeCount')} />
      </Inline>
      <Checkbox label="Costs included" isChecked={v.costsIncluded} onChange={(e) => set((s) => ({ ...s, costsIncluded: !!e.target.checked }))} />
      <Button appearance="primary" isDisabled={busy} onClick={() => onSubmit(v)}>Log trial</Button>
    </Stack>
  );
}

const CSV_HEADER = 'params,dataWindow,sharpeAnn,observations,tradeCount,costsIncluded';

function ImportForm({ onSubmit, busy }) {
  const [csv, setCsv] = useState('');
  return (
    <Stack space="space.100">
      <Heading size="xsmall">Import a sweep (CSV, up to 1000 rows)</Heading>
      <Text>Paste rows with this header. Every row is checked first: one bad row imports nothing. Include the failures.</Text>
      <Code>{CSV_HEADER}</Code>
      <TextArea id="sa-csv" value={csv} placeholder={`${CSV_HEADER}\n"lookback=20, z=1.5",2021-01-04..2021-12-31,0.84,252,140,true`} onChange={(e) => setCsv(e.target.value)} />
      <Button appearance="primary" isDisabled={busy || !csv.trim()} onClick={() => onSubmit({ csv })}>Import trials</Button>
    </Stack>
  );
}

function CandidateForm({ initial, onSubmit, busy }) {
  const c = initial || {};
  const [v, bind, set] = useFormState({
    name: c.name ?? '', hypothesis: c.hypothesis ?? '', params: c.params ?? '', successBar: c.successBar ?? 'Confidence it beats luck ≥ 95% and holdout Sharpe > 0',
    inSampleWindow: c.inSampleWindow ?? '', holdoutWindow: c.holdoutWindow ?? '', maxLoss: c.maxLoss ?? '', killSwitchOwner: c.killSwitchOwner ?? '',
    rawSharpeAnn: c.rawSharpeAnn ?? '', observations: c.observations ?? '', skew: c.skew ?? 0, kurtosis: c.kurtosis ?? 3,
    tradeCount: c.tradeCount ?? '', costsIncluded: c.costsIncluded ?? true,
    effectiveTrials: c.effectiveTrials ?? '', effectiveTrialsReason: c.effectiveTrialsReason ?? '',
  });
  return (
    <Stack space="space.100">
      <Heading size="xsmall">Candidate</Heading>
      <Text>Name, hypothesis, parameters, success bar, in-sample and holdout windows, max loss and kill-switch owner are sealed. Changing them after sealing voids the verdict.</Text>
      <Field label="Strategy name" {...bind('name')} />
      <Field label="Hypothesis" multiline {...bind('hypothesis')} />
      <Field label="Parameters" {...bind('params')} />
      <Field label="Success bar" {...bind('successBar')} />
      <Inline space="space.100">
        <Field label="In-sample window (fitted on)" placeholder="2021-01-04..2023-12-29" {...bind('inSampleWindow')} />
        <Field label="Holdout window (not fitted on)" placeholder="2024-01-02..2024-12-31" {...bind('holdoutWindow')} />
      </Inline>
      <Text><Em>Two dates each. The holdout must not overlap the in-sample window, and its result can only be entered after the seal and after the holdout window ends.</Em></Text>
      <Inline space="space.100">
        <Field label="Max loss" {...bind('maxLoss')} />
        <Field label="Kill-switch owner" {...bind('killSwitchOwner')} />
      </Inline>
      <Inline space="space.100">
        <Field label="Raw annualized Sharpe" {...bind('rawSharpeAnn')} />
        <Field label="Observations (days)" {...bind('observations')} />
        <Field label="Trades" {...bind('tradeCount')} />
      </Inline>
      <Inline space="space.100">
        <Field label="Skew" {...bind('skew')} />
        <Field label="Kurtosis" {...bind('kurtosis')} />
      </Inline>
      <Checkbox label="Costs included" isChecked={v.costsIncluded} onChange={(e) => set((s) => ({ ...s, costsIncluded: !!e.target.checked }))} />
      <Inline space="space.100">
        <Field label="Effective trials (optional, ≤ trials logged)" {...bind('effectiveTrials')} />
        <Field label="Reason (required with effective trials)" {...bind('effectiveTrialsReason')} />
      </Inline>
      <Button appearance="primary" isDisabled={busy} onClick={() => onSubmit(v)}>Save candidate</Button>
    </Stack>
  );
}

function HoldoutForm({ onSubmit, busy }) {
  const [v, bind] = useFormState({ holdoutSharpeAnn: '' });
  return (
    <Stack space="space.100">
      <Heading size="xsmall">Enter holdout result</Heading>
      <Field label="Holdout annualized Sharpe" {...bind('holdoutSharpeAnn')} />
      <Button appearance="primary" isDisabled={busy} onClick={() => onSubmit(v)}>Record holdout</Button>
    </Stack>
  );
}

function OverrideForm({ onSubmit, busy, required }) {
  const [v, bind] = useFormState({ reason: '' });
  return (
    <Stack space="space.100">
      <SectionMessage appearance="error" title="Override the gate">
        <Text>An override is recorded permanently, hash-chained, and shown in red on this issue forever. It does not change the verdict. You cannot override a strategy you authored.</Text>
        {required > 1 && <Text>After this many tries, a FAIL needs two different approvers. The gate stays closed until both have recorded an override.</Text>}
      </SectionMessage>
      <Field label="Reason (required)" multiline {...bind('reason')} />
      <Button appearance="danger" isDisabled={busy} onClick={() => onSubmit(v)}>Record override</Button>
    </Stack>
  );
}

// ---------- sections ----------

function Bars({ verdict, policy }) {
  const raw = Math.max(0, verdict.rawSharpeAnn);
  const bar = Math.max(0, verdict.threshold);
  const scale = Math.max(raw, bar, 0.1) * 1.15;
  return (
    <Stack space="space.100">
      <Text>Raw Sharpe <Strong>{fx(verdict.rawSharpeAnn)}</Strong></Text>
      <ProgressBar value={raw / scale} appearance={raw >= bar ? 'success' : 'default'} ariaLabel="Raw Sharpe" />
      <Text>
        Luck threshold after {verdict.effectiveTrials} {verdict.effectiveTrials === 1 ? 'try' : 'tries'}{' '}
        <Strong>{fx(verdict.threshold)}</Strong>{' '}
        <Em>({verdict.dispersionLabel}, SD {fx(verdict.dispersion)})</Em>
      </Text>
      <ProgressBar value={bar / scale} ariaLabel="Luck threshold" />
      <Text>
        Confidence it beats luck: <Strong>{pct(verdict.confidence)}</Strong> (needs ≥ {barText(policy ? policy.confidenceBar : 0.95)})
      </Text>
      {verdict.diagnostics && verdict.diagnostics.lines.map((l) => <Text key={l}>{l}</Text>)}
    </Stack>
  );
}

function SealStatus({ view }) {
  const [label, appearance, explanation] = SEAL_LABEL[view.sealState];
  const s = view.seal;
  const changes = view.sealChanges || [];
  return (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={appearance} isBold>{label}</Lozenge>
        {s && <Code>{s.hash.slice(0, 16)}…</Code>}
      </Inline>
      {explanation && <Text>{explanation}</Text>}
      {changes.map((c) => (
        <Text key={c.label}>
          <Strong>{c.label}</Strong> sealed as <Code>{String(c.was)}</Code>, now <Code>{String(c.now)}</Code>
        </Text>
      ))}
      {s && (
        <Inline space="space.050" alignBlock="center">
          <Text>Sealed with {s.trialCountAtSeal} trials logged by</Text>
          <Person id={s.sealedBy} />
        </Inline>
      )}
      {s && s.comment && (
        <Text>{s.comment.ok ? 'Seal hash posted as a Jira comment on this issue.' : 'Jira comment failed; the seal is still recorded.'}</Text>
      )}
      {view.holdout && <Text>Holdout Sharpe <Strong>{fx(view.holdout.sharpeAnn)}</Strong> entered after seal.</Text>}
    </Stack>
  );
}

function Overrides({ view }) {
  if (!view.overrideLog || view.overrideLog.length === 0) return null;
  return (
    <Stack space="space.100">
      {view.overrideLog.map((o) => {
        const title = {
          ACTIVE: `OVERRIDDEN — gate opened by ${view.overrideRequired > 1 ? 'two independent approvers' : 'an independent approver'}`,
          PENDING: view.overrideLine,
          STALE: 'OVERRIDE (stale: record changed since)',
        }[o.status];
        return (
          <SectionMessage key={o.hash} appearance="error" title={title}>
            <Inline space="space.050" alignBlock="center">
              <Text>Verdict was {o.verdict}. Approved by</Text>
              <Person id={o.by} />
              <Text>on {o.at.slice(0, 10)}.</Text>
            </Inline>
            <Text>Reason: {o.reason}</Text>
            <Code>{o.hash.slice(0, 16)}…</Code>
          </SectionMessage>
        );
      })}
    </Stack>
  );
}

function RecentTrials({ trials }) {
  if (!trials.recent.length) return null;
  const head = { cells: [{ key: 'n', content: '#' }, { key: 's', content: 'Sharpe' }, { key: 'p', content: 'Parameters' }, { key: 'c', content: 'Costs' }] };
  const rows = trials.recent.map((t) => ({
    key: String(t.index),
    cells: [
      { key: 'n', content: String(t.index) },
      { key: 's', content: fx(t.sharpeAnn) },
      { key: 'p', content: t.params },
      { key: 'c', content: t.costsIncluded ? 'yes' : 'no' },
    ],
  }));
  return (
    <Stack space="space.050">
      <Heading size="xsmall">Most recent trials</Heading>
      <DynamicTable head={head} rows={rows} />
      <Text>Ledger head <Code>{trials.chainHead.slice(0, 16)}…</Code></Text>
    </Stack>
  );
}

function AgentChecks({ checks }) {
  if (!checks || !checks.length) return null;
  const head = { cells: ['When', 'Agent (self-reported)', 'Run as', 'Answer', 'Verdict', 'Tries', 'Confidence'].map((c) => ({ key: c, content: c })) };
  const rows = checks.map((c, i) => ({
    key: `${c.at}-${i}`,
    cells: [
      { key: 'w', content: `${c.at.slice(0, 16).replace('T', ' ')} UTC` },
      { key: 'a', content: c.label || 'Not given' },
      { key: 'b', content: <Person id={c.by} /> },
      { key: 'r', content: c.ready ? 'Ready' : 'Not ready' },
      { key: 'v', content: c.verdict ?? 'None' },
      { key: 't', content: String(c.tries) },
      { key: 'c', content: c.confidencePct === null ? 'None' : `${c.confidencePct}%` },
    ],
  }));
  return (
    <Stack space="space.050">
      <Heading size="xsmall">Agent checks</Heading>
      <DynamicTable head={head} rows={rows} />
    </Stack>
  );
}

function Receipt({ onClose }) {
  const [text, setText] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    invoke('getReceipt')
      .then((r) => (r && r.ok ? setText(r.receipt) : setErr((r && r.error) || 'Could not build the receipt.')))
      .catch(() => setErr('Sealed Alpha could not reach its backend.'));
  }, []);
  return (
    <Stack space="space.100">
      <Inline spread="space-between" alignBlock="center">
        <Heading size="xsmall">Audit receipt (Markdown)</Heading>
        <Button appearance="subtle" onClick={onClose}>Close</Button>
      </Inline>
      {err && <SectionMessage appearance="error"><Text>{err}</Text></SectionMessage>}
      {!text && !err && <Spinner label="Building receipt" />}
      {text && <Text>Select all in the box and copy it into a ticket, an email or the strategy's file.</Text>}
      {text && <TextArea id="sa-receipt" value={text} isReadOnly resize="vertical" minimumRows={16} />}
    </Stack>
  );
}

function Certificate({ onClose }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [showHtml, setShowHtml] = useState(false);
  useEffect(() => {
    invoke('getCertificate')
      .then((r) => (r && r.ok ? setData(r) : setErr((r && r.error) || 'Could not build the certificate.')))
      .catch(() => setErr('Sealed Alpha could not reach its backend.'));
  }, []);
  const c = data && data.certificate;
  return (
    <Modal onClose={onClose} width="large">
      <ModalHeader><ModalTitle>Certificate</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          {err && <SectionMessage appearance="error"><Text>{err}</Text></SectionMessage>}
          {!c && !err && <Spinner label="Building certificate" />}
          {c && showHtml && (
            <Stack space="space.100">
              <Text>Click in the box, select all and copy. Save it as an .html file, then open it to print or file it.</Text>
              <TextArea id="sa-certificate-html" value={data.html} isReadOnly resize="vertical" minimumRows={16} />
            </Stack>
          )}
          {c && !showHtml && (
            <Stack space="space.200">
              <Heading size="medium">{c.candidate}</Heading>
              <Text>{c.issueKey}{c.demo ? ' (demo data)' : ''}</Text>
              <SectionMessage appearance={c.verdict === 'PASS' ? 'success' : 'error'} title={c.overridden ? `${c.verdict}, OVERRIDDEN` : c.verdict}>
                <Text>{c.reason}</Text>
              </SectionMessage>
              <DynamicTable rows={c.rows.map((r) => ({
                key: r.label,
                cells: [
                  { key: 'l', content: <Strong>{r.label}</Strong> },
                  { key: 'v', content: r.code ? <Code>{r.value}</Code> : r.value },
                ],
              }))} />
              <Heading size="small">Overrides</Heading>
              {!c.overrides.length && <Text>None.</Text>}
              {c.overrideSummary && <Text>{c.overrideSummary}</Text>}
              {c.overrides.map((o) => (
                <SectionMessage key={o.hash} appearance="error" title={o.status}>
                  <Text>Verdict was {o.verdict}, approved by {o.by} on {o.at}.</Text>
                  <Text>Reason: {o.reason}</Text>
                  <Code>{o.hash}</Code>
                </SectionMessage>
              ))}
              <Text>Generated {c.generatedAt} by {c.generatedBy}</Text>
              <Text><Strong>{c.footer}</Strong></Text>
            </Stack>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>Close</Button>
        <Button appearance="primary" isDisabled={!c} onClick={() => setShowHtml(!showHtml)}>{showHtml ? 'Back to certificate' : 'Copy as HTML'}</Button>
      </ModalFooter>
    </Modal>
  );
}

function DemoButtons({ onLoad, busy }) {
  return (
    <ButtonGroup>
      <Button isDisabled={busy} onClick={() => onLoad('A')}>Load demo A: agent's winner</Button>
      <Button isDisabled={busy} onClick={() => onLoad('B')}>Load demo B: honest one</Button>
      <Button isDisabled={busy} onClick={() => onLoad('C')}>Load demo C: goalpost move</Button>
    </ButtonGroup>
  );
}

// ---------- app ----------

const App = () => {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(null);

  const call = async (name, payload, after) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await invoke(name, payload);
      if (!res || !res.ok) {
        setError((res && res.error) || 'Something went wrong.');
      } else {
        setView(res.view);
        if (res.notice) setNotice(res.notice);
        if (after) after();
      }
    } catch (e) {
      setError('Sealed Alpha could not reach its backend. Reload the issue and try again.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => { call('getView'); }, []);

  if (!view && !error) return <Spinner label="Loading Sealed Alpha" />;

  const closeForm = () => setForm(null);
  const forms = (
    <>
      {form === 'trial' && <TrialForm busy={busy} onSubmit={(v) => call('logTrial', v, closeForm)} />}
      {form === 'import' && <ImportForm busy={busy} onSubmit={(v) => call('importTrials', v, closeForm)} />}
      {form === 'candidate' && <CandidateForm busy={busy} initial={view && view.candidate} onSubmit={(v) => call('saveCandidate', v, closeForm)} />}
      {form === 'holdout' && <HoldoutForm busy={busy} onSubmit={(v) => call('enterHoldout', v, closeForm)} />}
      {form === 'override' && <OverrideForm busy={busy} required={view.overrideRequired} onSubmit={(v) => call('recordOverride', v, closeForm)} />}
      {form === 'receipt' && <Receipt onClose={closeForm} />}
      <ModalTransition>{form === 'certificate' && <Certificate onClose={closeForm} />}</ModalTransition>
    </>
  );
  const messages = (
    <>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {notice && <SectionMessage appearance="information"><Text>{notice}</Text></SectionMessage>}
    </>
  );

  if (!view) return messages;

  if (view.empty) {
    return (
      <Stack space="space.200">
        {messages}
        <Heading size="medium">No trials logged. How many tries did it take?</Heading>
        <Text>Log every backtest variant, including the failures. The bar is not zero: it is the best Sharpe that luck alone would produce after that many tries.</Text>
        <ButtonGroup>
          <Button appearance="primary" onClick={() => setForm(form === 'trial' ? null : 'trial')}>Log a trial</Button>
          <Button onClick={() => setForm(form === 'import' ? null : 'import')}>Import CSV</Button>
          <Button onClick={() => setForm(form === 'candidate' ? null : 'candidate')}>Record candidate</Button>
        </ButtonGroup>
        {forms}
        <Text><Strong>Or load a demo story:</Strong></Text>
        <DemoButtons busy={busy} onLoad={(story) => call('loadDemo', { story })} />
      </Stack>
    );
  }

  const v = view.verdict;
  const toggle = (name) => setForm(form === name ? null : name);

  return (
    <Stack space="space.200">
      {messages}
      <Inline space="space.200" alignBlock="center" spread="space-between">
        <Stack space="space.0">
          <Text>How many tries did it take?</Text>
          <Heading size="xlarge">{view.trials.count} {view.trials.count === 1 ? 'try' : 'tries'}</Heading>
        </Stack>
        {v ? (
          <Lozenge appearance={VERDICT_APPEARANCE[v.verdict]} isBold>{v.verdict}</Lozenge>
        ) : (
          <Lozenge>NO CANDIDATE</Lozenge>
        )}
      </Inline>

      {view.candidate && (
        <Inline space="space.050" alignBlock="center">
          <Text><Strong>{view.candidate.name}</Strong> · author</Text>
          <Person id={view.author} />
        </Inline>
      )}

      {v && v.verdict !== 'VOID' && <Bars verdict={v} policy={view.policy} />}
      {view.policy && <Text><Em>{policyText(view.policy)}</Em></Text>}

      {v && (
        <Stack space="space.050">
          {v.reasons.map((r, i) => <Text key={i}>• {r}</Text>)}
        </Stack>
      )}
      {!v && <Text>Record the candidate you want judged to get a verdict.</Text>}

      <SealStatus view={view} />
      <Overrides view={view} />

      <ButtonGroup>
        <Button onClick={() => toggle('trial')}>Log trial</Button>
        <Button onClick={() => toggle('import')}>Import CSV</Button>
        <Button onClick={() => toggle('candidate')}>{view.candidate ? 'Edit candidate' : 'Record candidate'}</Button>
        <Button isDisabled={busy || !view.candidate} onClick={() => call('seal')}>
          {view.seal ? 'Reseal' : 'Seal candidate'}
        </Button>
        <Button isDisabled={view.sealState !== 'valid' || !!view.holdout} onClick={() => toggle('holdout')}>Enter holdout</Button>
        <Button onClick={() => toggle('receipt')}>Copy audit receipt</Button>
        <Button onClick={() => setForm('certificate')}>Certificate</Button>
        {view.canOverride && <Button appearance="danger" onClick={() => toggle('override')}>Override…</Button>}
      </ButtonGroup>
      {forms}

      <AgentChecks checks={view.agentChecks} />
      <RecentTrials trials={view.trials} />
      <Stack space="space.050">
        {view.demo && <Text><Em>This is demo data. Swap in another demo story:</Em></Text>}
        {view.demo && <DemoButtons busy={busy} onLoad={(story) => call('loadDemo', { story })} />}
      </Stack>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
