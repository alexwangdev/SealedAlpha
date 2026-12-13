// Forge resolvers for the Jira issue panel. Thin layer over src/service.js:
// identity and issue come from the Forge invocation context, never from the client payload.

import ResolverModule from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { asApp, route } from '@forge/api';

// @forge/resolver is CommonJS with `exports.default = Resolver`. Under "type": "module" the default
// import is the whole exports object, so take `.default` when present (works with either interop).
const Resolver = ResolverModule.default ?? ResolverModule;
import { createService, ValidationError, issueRef } from './service.js';
import { STORIES } from './demo.js';
import { parseTrialBatch } from './batch.js';
import { buildReceipt } from './receipt.js';

const store = {
  get: (key) => kvs.get(key),
  set: (key, value) => kvs.set(key, value),
};
const service = createService({ store });

function contextOf(req) {
  const issue = req.context && req.context.extension && req.context.extension.issue;
  const accountId = req.context && req.context.accountId;
  if (!issue || !issue.id) throw new ValidationError('Sealed Alpha must be opened from a Jira issue.');
  if (!accountId) throw new ValidationError('Sealed Alpha could not identify the current user.');
  // issueId carries the key too, so the register can link to it; the service accepts { id, key }.
  return { issueId: { id: String(issue.id), key: issue.key ? String(issue.key) : null }, accountId };
}

/** Wrap a handler so the panel always gets { ok, view?, error?, notice? }. */
function handle(fn) {
  return async (req) => {
    try {
      return { ok: true, ...(await fn(req, contextOf(req), req.payload || {})) };
    } catch (e) {
      if (e instanceof ValidationError) return { ok: false, error: e.message };
      console.error('Sealed Alpha resolver error', e);
      return { ok: false, error: 'Sealed Alpha hit an unexpected error. Nothing was changed if this was a write.' };
    }
  };
}

function sealCommentBody(seal, demo) {
  return {
    body: {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: `${demo ? '[Demo] ' : ''}Sealed Alpha seal (SHA-256): ` },
            { type: 'text', text: seal.hash, marks: [{ type: 'code' }] },
          ],
        },
        {
          type: 'paragraph',
          content: [{
            type: 'text',
            text: `Trials logged at seal: ${seal.trialCountAtSeal}. Sealed fields: name, hypothesis, parameters, success bar, holdout window, max loss, kill-switch owner. This comment's timestamp dates the seal.`,
          }],
        },
      ],
    },
  };
}

/** Post the seal hash as a Jira comment; record the result. Never throws. */
async function publishSeal(issueId, seal, demo) {
  try {
    const res = await asApp().requestJira(route`/rest/api/3/issue/${issueRef(issueId).id}/comment`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(sealCommentBody(seal, demo)),
    });
    if (!res.ok) {
      console.error('Seal comment failed', res.status);
      await service.recordSealComment(issueId, seal.hash, { ok: false, status: res.status });
      return false;
    }
    const json = await res.json();
    await service.recordSealComment(issueId, seal.hash, { ok: true, id: json.id, created: json.created });
    return true;
  } catch (e) {
    console.error('Seal comment error', e);
    await service.recordSealComment(issueId, seal.hash, { ok: false });
    return false;
  }
}

const resolver = new Resolver();

resolver.define('getView', handle(async (req, c) => ({ view: await service.getView(c.issueId, c.accountId) })));

resolver.define('logTrial', handle(async (req, c, p) => ({ view: await service.logTrial(c.issueId, c.accountId, p) })));

resolver.define('getReceipt', handle(async (req, c) => {
  const state = await service.load(c.issueId);
  return { receipt: buildReceipt({ issueKey: c.issueId.key ?? c.issueId.id, state, generatedAt: new Date().toISOString() }) };
}));

resolver.define('importTrials', handle(async (req, c, p) => {
  const trials = parseTrialBatch(p.csv);
  const view = await service.logTrials(c.issueId, c.accountId, trials);
  return { view, notice: `Imported ${trials.length} ${trials.length === 1 ? 'trial' : 'trials'} in order. ${view.trials.count} logged in total.` };
}));

resolver.define('saveCandidate', handle(async (req, c, p) => ({ view: await service.saveCandidate(c.issueId, c.accountId, p) })));

resolver.define('seal', handle(async (req, c) => {
  const { seal } = await service.seal(c.issueId, c.accountId);
  const posted = await publishSeal(c.issueId, seal, false);
  return {
    view: await service.getView(c.issueId, c.accountId),
    notice: posted
      ? 'Sealed. The hash was posted as a comment on this issue, so Jira dates the seal.'
      : 'Sealed, but the Jira comment could not be posted. The seal is recorded; reseal later to publish it.',
  };
}));

resolver.define('enterHoldout', handle(async (req, c, p) => ({ view: await service.enterHoldout(c.issueId, c.accountId, p) })));

resolver.define('recordOverride', handle(async (req, c, p) => ({ view: await service.recordOverride(c.issueId, c.accountId, p) })));

resolver.define('loadDemo', handle(async (req, c, p) => {
  const build = STORIES[p.story];
  if (!build) throw new ValidationError('Unknown demo story.');
  const { seal } = await service.loadDemo(c.issueId, c.accountId, build);
  if (seal) await publishSeal(c.issueId, seal, true);
  return { view: await service.getView(c.issueId, c.accountId), notice: `Demo story ${p.story} loaded.` };
}));

export const handler = resolver.getDefinitions();
