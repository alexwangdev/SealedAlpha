import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createService, issueStorageKey } from '../src/service.js';
import { STORIES } from '../src/demo.js';
import { buildCertificate, certificateHtml, escapeHtml, CERTIFICATE_FOOTER } from '../src/certificate.js';

function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : undefined; },
    async set(k, v) { m.set(k, JSON.stringify(v)); },
  };
}

async function demo(story) {
  let t = 0;
  const store = memoryStore();
  const svc = createService({ store, now: () => new Date(Date.UTC(2026, 11, 13, 0, 0, t++)).toISOString() });
  await svc.loadDemo({ id: '101', key: 'SAG-1' }, 'viewer', STORIES[story]);
  return { svc, read: () => store.get(issueStorageKey('101')) };
}
const certOf = (state) => buildCertificate({ issueKey: 'SAG-1', state, generatedAt: '2026-12-20T12:00:00.000Z' });
const value = (cert, label) => (cert.rows.find((r) => r.label === label) || {}).value;

describe('audit certificate', () => {
  test('story B: PASS with its numbers, seal hash, chain head and holdout, in data and HTML', async () => {
    const state = await (await demo('B')).read();
    const cert = certOf(state);
    assert.equal(cert.verdict, 'PASS');
    assert.equal(value(cert, 'Tries logged'), '3');
    assert.equal(value(cert, 'Raw Sharpe'), '1.90');
    assert.equal(value(cert, 'Luck threshold'), '0.85');
    assert.equal(value(cert, 'Confidence it beats luck'), '96% (needs 95%)');
    assert.match(value(cert, 'Holdout Sharpe'), /^1\.35, entered 2026-12-13T/);
    assert.equal(value(cert, 'Stored hash chains'), 'Verified');
    const html = certificateHtml(cert);
    assert.match(html, /<strong>PASS<\/strong>/);
    for (const s of [state.seal.hash, state.trials.chainHead, '2026-12-20T12:00:00.000Z', CERTIFICATE_FOOTER]) assert.ok(html.includes(s), s);
  });

  test('story C: VOID, changed field shown, no confidence or threshold', async () => {
    const cert = certOf(await (await demo('C')).read());
    assert.equal(cert.verdict, 'VOID');
    assert.equal(value(cert, 'Luck threshold'), 'None');
    assert.equal(value(cert, 'Confidence it beats luck'), 'None');
    assert.match(value(cert, 'Changed after sealing: Parameters'), /lookback=60.*lookback=45/);
  });

  test('no override: says None and the banner is the verdict alone', async () => {
    const cert = certOf(await (await demo('A')).read());
    assert.deepEqual(cert.overrides, []);
    const html = certificateHtml(cert);
    assert.match(html, /<h2>Overrides<\/h2>\n<p>None\.<\/p>/);
    assert.match(html, /<strong>FAIL<\/strong>/);
  });

  test('override present: who, when, why and hash; FAIL stays visible; stale after a new trial', async () => {
    const { svc, read } = await demo('A');
    await svc.recordOverride('101', 'acct-bob', { reason: 'Paper trade only' });
    const state = await read();
    const html = certificateHtml(certOf(state));
    assert.match(html, /<strong>FAIL, OVERRIDDEN<\/strong>/);
    assert.match(html, /<strong>ACTIVE<\/strong>: verdict was FAIL, approved by Atlassian account acct-bob on 2026-12-13T/);
    assert.ok(html.includes('Paper trade only') && html.includes(state.override.hash));
    await svc.logTrial('101', 'acct-x', { params: 'p', dataWindow: 'w', sharpeAnn: 0.1, observations: 252, tradeCount: 40, costsIncluded: true });
    const stale = certOf(await read());
    assert.equal(stale.overridden, false);
    assert.equal(stale.overrides[0].status, 'STALE');
  });

  test('user text is escaped everywhere and the page has no scripts or external assets', async () => {
    assert.equal(escapeHtml(`<a href="x" title='y'>&`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;');
    const { svc, read } = await demo('A');
    const evil = '<img src=x onerror="alert(1)"><script>x</script>';
    await svc.recordOverride('101', 'acct-bob', { reason: evil });
    const state = await read();
    state.candidate.name = evil;
    state.candidate.effectiveTrials = 5;
    state.candidate.effectiveTrialsReason = evil;
    const html = certificateHtml(buildCertificate({ issueKey: evil, state, generatedAt: 'now' }));
    assert.doesNotMatch(html, /<img|<script|<link|https?:|url\(/i);
    assert.ok(html.split('&lt;script&gt;').length >= 5);
  });

  test('a tampered ledger is reported broken', async () => {
    const state = await (await demo('A')).read();
    state.trials.recent[0].params = 'rewritten';
    assert.equal(value(certOf(state), 'Stored hash chains'), 'BROKEN: trial #101');
  });

  test('no candidate: no verdict, no crash', async () => {
    const svc = createService({ store: memoryStore() });
    const cert = certOf(await svc.load('9'));
    assert.equal(cert.verdict, 'NO VERDICT');
    assert.match(certificateHtml(cert), /No candidate recorded/);
  });
});
