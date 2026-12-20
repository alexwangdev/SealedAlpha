// Forge resolvers for the Jira issue panel. Thin layer over src/service.js:
// identity and issue come from the Forge invocation context, never from the client payload.

import ResolverModule from '@forge/resolver';

// @forge/resolver is CommonJS with `exports.default = Resolver`. Under "type": "module" the default
// import is the whole exports object, so take `.default` when present (works with either interop).
const Resolver = ResolverModule.default ?? ResolverModule;
import { ValidationError } from './service.js';
import { forgeService, publishSeal } from './forge-service.js';
import { STORIES } from './demo.js';
import { parseTrialBatch } from './batch.js';
import { buildReceipt } from './receipt.js';
import { buildCertificate, certificateHtml } from './certificate.js';

const service = forgeService();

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

const resolver = new Resolver();

resolver.define('getView', handle(async (req, c) => ({ view: await service.getView(c.issueId, c.accountId) })));

resolver.define('logTrial', handle(async (req, c, p) => ({ view: await service.logTrial(c.issueId, c.accountId, p) })));

resolver.define('getReceipt', handle(async (req, c) => {
  const state = await service.load(c.issueId);
  return { receipt: buildReceipt({ issueKey: c.issueId.key ?? c.issueId.id, state, policy: await service.policy(), generatedAt: new Date().toISOString() }) };
}));

resolver.define('getCertificate', handle(async (req, c) => {
  const certificate = buildCertificate({
    issueKey: c.issueId.key ?? c.issueId.id, state: await service.load(c.issueId), policy: await service.policy(), generatedAt: new Date().toISOString(),
  });
  return { certificate, html: certificateHtml(certificate) };
}));

resolver.define('importTrials', handle(async (req, c, p) => {
  const trials = parseTrialBatch(p.csv);
  const view = await service.logTrials(c.issueId, c.accountId, trials);
  return { view, notice: `Imported ${trials.length} ${trials.length === 1 ? 'trial' : 'trials'} in order. ${view.trials.count} logged in total.` };
}));

resolver.define('saveCandidate', handle(async (req, c, p) => ({ view: await service.saveCandidate(c.issueId, c.accountId, p) })));

resolver.define('seal', handle(async (req, c) => {
  const { seal } = await service.seal(c.issueId, c.accountId);
  const posted = await publishSeal(service, c.issueId, seal, false);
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
  if (seal) await publishSeal(service, c.issueId, seal, true);
  return { view: await service.getView(c.issueId, c.accountId), notice: `Demo story ${p.story} loaded.` };
}));

export const handler = resolver.getDefinitions();
