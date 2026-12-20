import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Stack, Inline, Heading, Text, Strong, Em, Button, SectionMessage, Textfield, Label, Spinner, DynamicTable, User,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const pctText = (bar) => `${Math.round(bar * 1000) / 10}%`;

function Field({ id, label, value, onChange, help }) {
  return (
    <Stack space="space.050">
      <Label labelFor={id}>{label}</Label>
      <Textfield id={id} value={value} onChange={(e) => onChange(e.target.value)} />
      {help && <Text><Em>{help}</Em></Text>}
    </Stack>
  );
}

const App = () => {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  const accept = (r) => {
    setData(r);
    setForm({ confidencePct: String(Math.round(r.policy.confidenceBar * 1000) / 10), minTrades: String(r.policy.minTrades), minObservations: String(r.policy.minObservations), quorumThreshold: String(r.policy.quorumThreshold) });
  };

  useEffect(() => {
    invoke('getPolicy').then((r) => (r && r.ok ? accept(r) : setError((r && r.error) || 'Could not load the policy.')))
      .catch(() => setError('Sealed Alpha could not reach its backend.'));
  }, []);

  const save = (values) => submit('setPolicy', values);
  const submit = async (name, payload) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const r = await invoke(name, payload);
      if (r && r.ok) {
        accept(r);
        setNotice(`Saved. ${r.line}. Verdicts are recomputed live; ${r.refreshed} of ${r.totalRecords} record(s) had their register entry and JQL property refreshed. No trial, seal or override was changed.`);
      } else setError((r && r.error) || 'Could not save the policy.');
    } catch (e) {
      setError('Sealed Alpha could not reach its backend.');
    } finally {
      setBusy(false);
    }
  };

  if (!data && !error) return <Spinner label="Loading policy" />;
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const historyHead = { cells: ['When', 'By', 'Confidence', 'Min trades', 'Min observations', 'Second approver above', 'Was'].map((c) => ({ key: c, content: c })) };
  const historyRows = data ? data.history.map((h, i) => ({
    key: String(i),
    cells: [
      { key: 'w', content: h.at.slice(0, 16).replace('T', ' ') },
      { key: 'b', content: <User accountId={h.by} /> },
      { key: 'c', content: pctText(h.confidenceBar) },
      { key: 't', content: String(h.minTrades) },
      { key: 'o', content: String(h.minObservations) },
      { key: 'q', content: h.quorumThreshold === undefined ? 'None' : `${h.quorumThreshold} tries` },
      { key: 'p', content: `${pctText(h.previous.confidenceBar)} · ${h.previous.minTrades} · ${h.previous.minObservations}${h.previous.quorumThreshold === undefined ? '' : ` · ${h.previous.quorumThreshold}`}` },
    ],
  })) : [];

  return (
    <Stack space="space.200">
      <Heading size="large">Sealed Alpha policy</Heading>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {notice && <SectionMessage appearance="success"><Text>{notice}</Text></SectionMessage>}
      {data && (
        <>
          <Text><Strong>{data.line}</Strong>{data.isDefault ? ' (default)' : ''}</Text>
          <SectionMessage appearance="warning" title="Changing the policy changes verdicts">
            <Text>Verdicts are always computed live under the current policy, so a change applies to every strategy at once, including ones that already passed or failed. Every change is recorded below with who made it, and each audit receipt states the policy it was computed under.</Text>
          </SectionMessage>
          <Stack space="space.100">
            <Heading size="small">Presets</Heading>
            <Text>One click sets and saves the policy. A sealed candidate and a holdout result are always required for a PASS. Presets leave the second-approver threshold as it is.</Text>
            {data.presets.map((p) => (
              <Inline key={p.id} space="space.150" alignBlock="center">
                <Button isDisabled={busy} onClick={() => submit('applyPreset', { preset: p.id })}>{p.label}</Button>
                <Text>{p.note}</Text>
              </Inline>
            ))}
          </Stack>
          {form && (
            <Stack space="space.150">
              <Inline space="space.200">
                <Field id="sa-bar" label="Confidence bar (%)" value={form.confidencePct} onChange={set('confidencePct')} help="50–99.9. Default 95." />
                <Field id="sa-trades" label="Minimum trades" value={form.minTrades} onChange={set('minTrades')} help="Default 30." />
                <Field id="sa-obs" label="Minimum observations (days)" value={form.minObservations} onChange={set('minObservations')} help="Default 60." />
                <Field id="sa-quorum" label="Second approver above (tries)" value={form.quorumThreshold} onChange={set('quorumThreshold')} help="An override on a record with more tries needs two approvers. Default 500." />
              </Inline>
              <Inline space="space.100">
                <Button appearance="primary" isDisabled={busy} onClick={() => save(form)}>Save policy</Button>
                <Button isDisabled={busy || data.isDefault} onClick={() => save({ confidencePct: String(data.defaults.confidenceBar * 100), minTrades: String(data.defaults.minTrades), minObservations: String(data.defaults.minObservations), quorumThreshold: String(data.defaults.quorumThreshold) })}>Restore defaults</Button>
              </Inline>
            </Stack>
          )}
          <Heading size="small">Recent changes</Heading>
          {historyRows.length ? <DynamicTable head={historyHead} rows={historyRows} /> : <Text>No changes yet: the default policy is in force.</Text>}
        </>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
