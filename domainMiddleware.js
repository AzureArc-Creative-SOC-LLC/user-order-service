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
//
// Store key (X-Storefront header) - lets localhost / Vercel test sites say which
// store they are, since their address isn't in `domains`. Three rules:
//   1. The header must name an active row in `domains`, otherwise it's ignored.
//   2. If Origin/Referer/Host already resolves to an active domain (a live
//      site), that wins and the header is ignored - a live site can't be
//      made to act as another store.
//   3. The header is only read when the request's Origin/Referer is a test host
//      (localhost, 127.0.0.1, or a host in `testHosts`, i.e. STOREFRONT_CORS_HOSTS).

const STOREFRONT_HEADER = 'x-storefront';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

function bareHost(value) {
  if (!value) return null;
  try {
    const url = value.includes('://') ? new URL(value) : new URL(`https://${value}`);
    return url.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
}

const CACHE_TTL_MS = 60_000;

function createDomainMiddleware({ lookupDomain, defaultDomainName = '', testHosts = [] }) {
  const testHostSet = new Set(testHosts.map((h) => bareHost(h)).filter(Boolean));
  const isTestHost = (host) => !!host && (LOCAL_HOSTS.has(host) || testHostSet.has(host));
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
      const callerHost =
        bareHost(headers['origin']) ||
        bareHost(headers['referer'] || headers['referrer']);
      const candidate = callerHost || bareHost(headers['host']);

      const record = candidate ? await resolve(candidate) : null;

      // Rules 1 + 3: only from a test host, and only if it names an active store.
      let keyName = null;
      let keyRecord = null;
      if (!(record && record.status === 'active') && isTestHost(callerHost)) {
        keyName = bareHost(String(headers[STOREFRONT_HEADER] || '').trim());
        keyRecord = keyName ? await resolve(keyName) : null;
        if (keyName && !(keyRecord && keyRecord.status === 'active')) {
          console.warn(`[domainMiddleware] ignoring X-Storefront "${keyName}" from ${callerHost}: not an active domain`);
        }
      }

      if (record && record.status === 'active') {
        // Rule 2: a live site's own address always wins.
        req.domain = candidate;
        req.domainId = record.id;
      } else if (keyRecord && keyRecord.status === 'active') {
        req.domain = keyName;
        req.domainId = keyRecord.id;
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
