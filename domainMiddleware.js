// Resolves which storefront (public.domains row) an incoming request belongs
// to, and attaches req.domain / req.domainId for every downstream handler.
//
// Reads Origin, then Referer, then Host - in that priority order, matching
// the one other place this codebase already does domain detection
// (resolveBrandTheme in order-emails.js). Host is checked last only for
// completeness: this API sits behind a single shared nginx hostname
// (micoservices.tech) for every storefront, so Host will not actually carry
// the real brand domain in this deployment - Origin/Referer are what matter.
//
// Never rejects a request. Anything that can't be resolved (no header, an
// unknown host, an inactive domain) gets the optional default domain, or no
// domain at all (req.domain = null, req.domainId = null) when none is set, so
// server-to-server calls, webhooks, and health checks keep working.

function bareHost(value) {
  if (!value) return null;
  try {
    const url = value.includes('://') ? new URL(value) : new URL(`https://${value}`);
    return url.hostname.replace(/^www./, '').toLowerCase();
  } catch {
    return null;
  }
}

const CACHE_TTL_MS = 60_000;

function createDomainMiddleware({ lookupDomain, defaultDomainName = '' }) {
  const cache = new Map(); // domain_name -> { id, status, cachedAt }
  let defaultId; // undefined until looked up; null if the default isn't in domains

  async function resolve(name) {
    const hit = cache.get(name);
    if (hit && Date.now() - hit.cachedAt < CACHE_TTL_MS) return hit;
    const row = await lookupDomain(name);
    if (row) cache.set(name, { ...row, cachedAt: Date.now() });
    return row || null;
  }

  return async function domainMiddleware(req, res, next) {
    try {
      const headers = req.headers || {};
      const candidate =
        bareHost(headers['origin']) ||
        bareHost(headers['referer'] || headers['referrer']) ||
        bareHost(headers['host']);

      const record = candidate ? await resolve(candidate) : null;

      if (record && record.status === 'active') {
        req.domain = candidate;
        req.domainId = record.id;
      } else if (defaultDomainName) {
        if (defaultId === undefined) {
          const def = await resolve(defaultDomainName);
          defaultId = def ? def.id : null;
          if (defaultId == null) {
            console.warn(`[domainMiddleware] default domain "${defaultDomainName}" is not in domains - req.domainId is null`);
          }
        }
        req.domain = defaultDomainName;
        req.domainId = defaultId;
      } else {
        req.domain = null;
        req.domainId = null;
      }
    } catch (err) {
      console.error('[domainMiddleware] resolution failed:', err.message);
      req.domain = defaultDomainName || null;
      req.domainId = req.domainId ?? null;
    }
    next();
  };
}

export { createDomainMiddleware };
