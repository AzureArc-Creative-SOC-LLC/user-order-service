// order-emails.js
// Per-brand, theme-matched order-confirmation emails sent via TurboSMTP.
//
// The user-order-service is shared by several white-label storefronts. When a
// browser on one of those storefronts places an order, its cross-origin request
// carries an `Origin` header (e.g. https://luxenlabs.shop). We use that to pick
// the matching brand theme and render a confirmation email that looks like that
// specific site. A request that matches no storefront gets no email.
//
// Transport: TurboSMTP only (Resend, Mailjet and shared Gmail are no longer
// used). Each storefront domain is housed in one of up to three TurboSMTP
// accounts (TURBOSMTP_{n}_USER/PASS/DOMAINS in .env). A branded email is sent
// through the account whose *_DOMAINS lists theme.domain, as
// "<Brand> <orders@<domain>>" — that domain must be verified (SPF + DKIM) under
// Sender Domain Verification in that account or TurboSMTP rejects the send.
// A domain listed in no account uses TURBOSMTP_FALLBACK_ACCOUNT if set;
// otherwise the send is skipped ({ skipped: 'no-transport' }) — it never falls
// back to another provider or another sender.
//
// Security: all credentials come from process.env (never hard-coded).

import nodemailer from 'nodemailer'

// ── TurboSMTP account resolution ─────────────────────────────────────────────
const TURBOSMTP_MAX_ACCOUNTS = 3
const turboTransports = new Map()

function turboSmtpAccount(n) {
  const user = String(process.env[`TURBOSMTP_${n}_USER`] || '').trim()
  const pass = String(process.env[`TURBOSMTP_${n}_PASS`] || '').trim()
  if (!user || !pass) return null
  const domains = String(process.env[`TURBOSMTP_${n}_DOMAINS`] || '')
    .split(',').map(d => d.trim().toLowerCase().replace(/^www\./, '')).filter(Boolean)
  const port = Number(process.env.TURBOSMTP_PORT) || 587
  return { n, user, pass, domains, host: String(process.env.TURBOSMTP_HOST || 'pro.turbo-smtp.com').trim(), port }
}

// Returns the TurboSMTP account that houses `domain`, the fallback account if
// configured, or null (→ the send is skipped).
function resolveTurboSmtpAccount(domain) {
  const d = String(domain || '').trim().toLowerCase().replace(/^www\./, '')
  const accounts = []
  for (let n = 1; n <= TURBOSMTP_MAX_ACCOUNTS; n++) { const a = turboSmtpAccount(n); if (a) accounts.push(a) }
  if (!accounts.length) return null
  const hit = d && accounts.find(a => a.domains.includes(d))
  if (hit) return hit
  const fb = Number(process.env.TURBOSMTP_FALLBACK_ACCOUNT)
  return accounts.find(a => a.n === fb) || null
}

function turboSmtpTransport(account) {
  const key = `${account.n}:${account.host}:${account.port}:${account.user}`
  let t = turboTransports.get(key)
  if (!t) {
    t = nodemailer.createTransport({
      host: account.host,
      port: account.port,
      secure: account.port === 465,
      auth: { user: account.user, pass: account.pass },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    })
    turboTransports.set(key, t)
  }
  return t
}

async function sendViaTurboSmtp({ account, from, to, replyTo, subject, html, text, headers, attachments }) {
  try {
    const info = await turboSmtpTransport(account).sendMail({
      from, to, subject, html, text,
      ...(replyTo ? { replyTo } : {}),
      ...(headers && typeof headers === 'object' ? { headers } : {}),
      ...(Array.isArray(attachments) && attachments.length ? { attachments } : {}),
    })
    return { success: true, messageId: info?.messageId || null, transport: `turbosmtp:${account.n}` }
  } catch (e) {
    return { success: false, error: e?.response || e?.message || String(e), transport: `turbosmtp:${account.n}` }
  }
}

// Sends through the TurboSMTP account housing the sender's domain. Returns
// { skipped: 'no-transport' } when no account is configured for it, else
// { success, messageId, transport }. `from` ({ email, name }) overrides the
// default "<Brand> <orders@<theme.domain>>" sender (used by the main site).
export async function sendBrandedEmail({ theme, to, replyTo, subject, html, text, headers, attachments, from }) {
  const fromEmail = from?.email || `orders@${theme.domain}`
  const fromName = from?.name || theme.brand
  const senderDomain = String(fromEmail).split('@')[1] || theme.domain
  const account = resolveTurboSmtpAccount(senderDomain)
  if (!account) return { skipped: 'no-transport' }
  return sendViaTurboSmtp({ account, from: `${fromName} <${fromEmail}>`, to, replyTo: replyTo || fromEmail, subject, html, text, headers, attachments })
}

// Non-secret summary for startup logs / debugging.
function describeEmailTransports() {
  const accounts = []
  for (let n = 1; n <= TURBOSMTP_MAX_ACCOUNTS; n++) { const a = turboSmtpAccount(n); if (a) accounts.push({ account: n, domains: a.domains }) }
  return { turbosmtp: accounts, fallbackAccount: process.env.TURBOSMTP_FALLBACK_ACCOUNT || null }
}

// ── Per-brand themes (extracted from each site's design tokens) ──────────────
// Keyed by bare domain (no www). Each storefront is matched by its Origin host.
const BRAND_THEMES = {
  'luxenlabs.shop': {
    key: 'luxen', brand: 'Luxen', domain: 'luxenlabs.shop',
    tagline: 'Reclaim Your Results.', currency: '$',
    bg: '#ffffff', surface: '#faf8f4', heading: '#14202a', body: '#14202a',
    muted: '#5f6c6c', accent: '#4e493e', accentText: '#ffffff', border: '#e1e9e8',
    fontHeading: "'Space Grotesk', Arial, sans-serif",
    fontBody: "'Space Grotesk', Arial, sans-serif",
  },
  'peptiqlabs.io': {
    key: 'peptiq', brand: 'Peptiq', domain: 'peptiqlabs.io',
    tagline: 'Driven by Science, Proven by You.', currency: '$',
    bg: '#ffffff', surface: '#faf8f4', heading: '#14202a', body: '#14202a',
    muted: '#5f6c6c', accent: '#4e493e', accentText: '#ffffff', border: '#e1e9e8',
    fontHeading: "'Space Grotesk', Arial, sans-serif",
    fontBody: "'Space Grotesk', Arial, sans-serif",
  },
  'zyrahealthcare.com': {
    key: 'zyra', brand: 'Zyra Healthcare', domain: 'zyrahealthcare.com',
    tagline: 'Unlock Your Ultimate Self.', currency: '$',
    bg: '#ffffff', surface: '#faf8f4', heading: '#14202a', body: '#14202a',
    muted: '#5f6c6c', accent: '#4e493e', accentText: '#ffffff', border: '#e1e9e8',
    fontHeading: "'Space Grotesk', Arial, sans-serif",
    fontBody: "'Space Grotesk', Arial, sans-serif",
  },
    'jupyterlabs.net': {
    key: 'jupyterlabs', brand: 'Jupyter Labs', domain: 'jupyterlabs.net',
    tagline: 'Transform From the Inside Out.', currency: '$',
    bg: '#ffffff', surface: '#faf8f4', heading: '#14202a', body: '#14202a',
    muted: '#5f6c6c', accent: '#4e493e', accentText: '#ffffff', border: '#e1e9e8',
    fontHeading: "'Space Grotesk', Arial, sans-serif",
    fontBody: "'Space Grotesk', Arial, sans-serif",
  },

  'vyralabs.co': {
    key: 'vyra', brand: 'Vyra Labs', domain: 'vyralabs.co',
    tagline: 'Fuel the Change.', currency: '$',
    bg: '#ffffff', surface: '#faf8f4', heading: '#14202a', body: '#14202a',
    muted: '#5f6c6c', accent: '#4e493e', accentText: '#ffffff', border: '#e1e9e8',
    fontHeading: "'Space Grotesk', Arial, sans-serif",
    fontBody: "'Space Grotesk', Arial, sans-serif",
  },
  'lumivexlabs.co': {
    key: 'lumivex', brand: 'Lumivex Labs', domain: 'lumivexlabs.co',
    tagline: 'Modern Science for Modern Wellness.', currency: '$',
    bg: '#ffffff', surface: '#faf8f4', heading: '#14202a', body: '#14202a',
    muted: '#5f6c6c', accent: '#4e493e', accentText: '#ffffff', border: '#e1e9e8',
    fontHeading: "'Space Grotesk', Arial, sans-serif",
    fontBody: "'Space Grotesk', Arial, sans-serif",
  },
  'noverafitness.com': {
    key: 'novera', brand: 'Novera', domain: 'noverafitness.com',
    tagline: 'Target the Change.', currency: '$',
    bg: '#ffffff', surface: '#faf8f4', heading: '#14202a', body: '#14202a',
    muted: '#5f6c6c', accent: '#4e493e', accentText: '#ffffff', border: '#e1e9e8',
    fontHeading: "'Space Grotesk', Arial, sans-serif",
    fontBody: "'Space Grotesk', Arial, sans-serif",
  },
  // 'jupyterlabs.net': {
  //   key: 'jupyterlabs', brand: 'Jupyter Labs', domain: 'jupyterlabs.net',
  //   tagline: 'Pharmaceutical rigor, in every vial.', currency: '£',
  //   bg: '#ffffff', surface: '#eef5f4', heading: '#14202a', body: '#14202a',
  //   muted: '#5f6c6c', accent: '#14b8a6', accentText: '#ffffff', border: '#e1e9e8',
  //   fontHeading: "'Space Grotesk', Arial, sans-serif",
  //   fontBody: "'Space Grotesk', Arial, sans-serif",
  // },
  
  'vorahealthcare.com': {
    key: 'vora', brand: 'Vora Healthcare', domain: 'vorahealthcare.com',
    tagline: 'Your Body, Upgraded.', currency: '$',
    bg: '#ffffff', surface: '#faf8f4', heading: '#14202a', body: '#14202a',
    muted: '#5f6c6c', accent: '#4e493e', accentText: '#ffffff', border: '#e1e9e8',
    fontHeading: "'Space Grotesk', Arial, sans-serif",
    fontBody: "'Space Grotesk', Arial, sans-serif",
  },
  'liorahealthcare.com': {
    key: 'liora', brand: 'Liora Healthcare', domain: 'liorahealthcare.com',
    tagline: 'Redefining the Standard.', currency: '$',
    bg: '#ffffff', surface: '#faf8f4', heading: '#14202a', body: '#14202a',
    muted: '#5f6c6c', accent: '#4e493e', accentText: '#ffffff', border: '#e1e9e8',
    fontHeading: "'Space Grotesk', Arial, sans-serif",
    fontBody: "'Space Grotesk', Arial, sans-serif",
  },
  'peptivalabs.uk': {
    key: 'peptiva', brand: 'Peptiva Labs', domain: 'peptivalabs.uk',
    tagline: 'Designed for the Dedicated.', currency: '$',
    bg: '#ffffff', surface: '#faf8f4', heading: '#14202a', body: '#14202a',
    muted: '#5f6c6c', accent: '#4e493e', accentText: '#ffffff', border: '#e1e9e8',
    fontHeading: "'Space Grotesk', Arial, sans-serif",
    fontBody: "'Space Grotesk', Arial, sans-serif",
  },
}

// Aliases so a frontend can also pass an explicit `brand` key if it wants to.
const BRAND_BY_KEY = Object.fromEntries(
  Object.values(BRAND_THEMES).map((t) => [t.key, t])
)

// Unbranded look for pages that must render without a storefront (e.g. an
// invalid unsubscribe link). Never used to send email: a request that matches no
// storefront gets no email at all.
const NEUTRAL_THEME = {
  key: '', brand: '', domain: '',
  tagline: '', currency: '£',
    bg: '#ffffff', surface: '#faf8f4', heading: '#14202a', body: '#14202a',
    muted: '#5f6c6c', accent: '#4e493e', accentText: '#ffffff', border: '#e1e9e8',
    fontHeading: "'Space Grotesk', Arial, sans-serif",
    fontBody: "'Space Grotesk', Arial, sans-serif",
}

function escapeHtml(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function bareHost(value) {
  if (!value) return ''
  try {
    const u = new URL(String(value))
    return u.host.replace(/^www\./i, '').toLowerCase()
  } catch {
    return String(value).replace(/^www\./i, '').trim().toLowerCase()
  }
}

// Resolve the brand theme for an order. Priority: explicit payload brand/domain,
// then the request Origin, then Referer. Returns null if no storefront matches.
function resolveBrandTheme(req, payload = {}) {
  const explicit = payload.brand || payload.store || payload.storeKey
  if (explicit && BRAND_BY_KEY[String(explicit).toLowerCase()]) {
    return BRAND_BY_KEY[String(explicit).toLowerCase()]
  }
  const explicitDomain = bareHost(payload.storeDomain || payload.storeUrl)
  if (explicitDomain && BRAND_THEMES[explicitDomain]) return BRAND_THEMES[explicitDomain]

  const headers = (req && req.headers) || {}
  const originHost = bareHost(headers['origin'])
  if (originHost && BRAND_THEMES[originHost]) return BRAND_THEMES[originHost]
  const refHost = bareHost(headers['referer'] || headers['referrer'])
  if (refHost && BRAND_THEMES[refHost]) return BRAND_THEMES[refHost]
  // Store resolved by domainMiddleware (incl. a validated X-Storefront header
  // from localhost / Vercel test hosts).
  const reqDomain = bareHost(req && req.domain)
  if (reqDomain && BRAND_THEMES[reqDomain]) return BRAND_THEMES[reqDomain]
  return null
}

// Build the { items, subtotal, discount, shipping, total, address } view model
// from a raw checkout payload.
function orderViewFromPayload(payload = {}, orderNumber = '', customerName = '') {
  const rawItems = Array.isArray(payload.itemsArray)
    ? payload.itemsArray
    : Array.isArray(payload.items) ? payload.items : []
  const items = rawItems
    .map((it) => {
      const name = String(it.name || it.title || '').trim()
      const quantity = Math.max(Number(it.quantity || it.qty || 1), 1)
      const unitPrice = Number(it.unitPrice ?? it.price ?? 0) || 0
      return { name, quantity, unitPrice, lineTotal: Number((unitPrice * quantity).toFixed(2)) }
    })
    .filter((it) => it.name)

  const subtotal = Number(payload.subtotal) || items.reduce((s, it) => s + it.lineTotal, 0)
  const discount = Number(payload.discountAmount ?? payload.discount ?? 0) || 0
  const total = Number(payload.total)
  const totalSafe = Number.isFinite(total) ? total : Math.max(subtotal - discount, 0)
  // Shipping: the value the storefront sent, else whatever's left once subtotal
  // and discount are accounted for.
  const sentShipping = Number(payload.shipping ?? payload.shippingCost)
  const shipping = Number.isFinite(sentShipping)
    ? sentShipping
    : Number((totalSafe - subtotal + discount).toFixed(2))

  const address = {
    line: String(payload.address || payload.shippingAddress || '').trim(),
    city: String(payload.city || payload.shippingCity || '').trim(),
    postcode: String(payload.postcode || payload.shippingZip || '').trim(),
    country: String(payload.country || payload.shippingCountry || '').trim(),
  }

  return {
    orderNumber,
    customerName: customerName || 'Customer',
    firstName: (customerName || '').trim().split(/\s+/)[0] || 'there',
    items,
    subtotal,
    discount,
    shipping: shipping > 0.009 ? shipping : 0,
    tax: Number(payload.tax) || 0,
    total: totalSafe,
    // Orders are stored in GBP (see persistOrderFromCheckout).
    currency: String(payload.currency || 'GBP').trim().toUpperCase() || 'GBP',
    createdAt: new Date(),
    promoCode: payload.promoCode || payload.promo_code || null,
    address,
    shippingAddress: [address.line, address.city, address.postcode, address.country].filter(Boolean).join(', '),
  }
}

// ── Order confirmation: same template as /var/www/shared-email ────────────────
// Brand name, header colour and support address per storefront, copied from
// shared-email/brand-config.js so the backend's email looks exactly like the
// one the storefronts used to send themselves.
const ORDER_EMAIL_BRANDS = {
  'zyrahealthcare.com': { name: 'Zyra Healthcare', fromName: 'Zyra Healthcare', primaryColor: '#e5462bf2', supportEmail: 'support@zyrahealthcare.com' },
  'vyralabs.co': { name: 'Vyra Labs', fromName: 'Vyra Labs', primaryColor: '#f4866e', supportEmail: 'support@vyralabs.co' },
  'luxenlabs.shop': { name: 'Luxen', fromName: 'Luxen', primaryColor: '#0083c3', supportEmail: 'support@luxenlabs.shop' },
  'noverafitness.com': { name: 'Novera', fromName: 'Novera', primaryColor: '#1a1a1a', supportEmail: 'support@noverafitness.com' },
  'lumivexlabs.co': { name: 'Lumivex Labs', fromName: 'Lumivex Labs', primaryColor: '#1d1b18', supportEmail: 'support@lumivexlabs.co' },
  'peptiqlabs.io': { name: 'Peptiq', fromName: 'Peptiq', primaryColor: '#229ada', supportEmail: 'support@peptiqlabs.io' },
  'vorahealthcare.com': { name: 'Vora Healthcare', fromName: 'Vora Healthcare', primaryColor: '#043460', supportEmail: 'support@vorahealthcare.com' },
  'jupyterlabs.net': { name: 'Jupyter Labs', fromName: 'Jupyter Labs', primaryColor: '#0f766e', supportEmail: 'support@jupyterlabs.net' },
  'liorahealthcare.com': { name: 'Liora healthcare', fromName: 'Liora Healthcare', primaryColor: '#080808', supportEmail: 'support@liorahealthcare.com' },
  'peptivalabs.uk': { name: 'Peptiva Labs', fromName: 'Peptiva Labs', primaryColor: '#4e493e', supportEmail: 'support@peptivalabs.uk' },
}

function orderEmailBrand(theme) {
  const b = ORDER_EMAIL_BRANDS[theme.domain] || {}
  return {
    name: b.name || theme.brand,
    fromName: b.fromName || b.name || theme.brand,
    primaryColor: b.primaryColor || '#111827',
    supportEmail: b.supportEmail || `support@${theme.domain}`,
  }
}

// Same as shared-email/helpers/format.js formatCurrency / formatDate.
function formatCurrency(amount, currency = 'USD') {
  const value = Number(amount) || 0
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value)
  } catch {
    return `${currency} ${value.toFixed(2)}`
  }
}

function formatDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date)
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
}

// Same markup as shared-email/templates/order-confirmation.html, rendered with
// the same values shared-email/order-email.js passes in.
function renderOrderEmailHtml(theme, order) {
  const brand = orderEmailBrand(theme)
  const currency = order.currency || 'GBP'
  const color = brand.primaryColor
  const brandName = escapeHtml(brand.name)
  const supportEmail = escapeHtml(brand.supportEmail)

  const itemRows = order.items.map((item) => `
        <tr>
          <td style="padding:12px 0;border-bottom:1px solid #e5e7eb;">${escapeHtml(item.name)}</td>
          <td style="padding:12px 0;border-bottom:1px solid #e5e7eb;text-align:center;">${Number(item.quantity) || 0}</td>
          <td style="padding:12px 0;border-bottom:1px solid #e5e7eb;text-align:right;">${formatCurrency((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), currency)}</td>
        </tr>`).join('')

  const discountRow = order.discount > 0
    ? `<tr><td style="padding:4px 0;">Discount</td><td align="right" style="padding:4px 0;">-${formatCurrency(order.discount, currency)}</td></tr>`
    : ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Order Confirmation</title>
</head>
<body style="margin:0;padding:0;background-color:#f3f4f6;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f3f4f6;padding:24px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:8px;overflow:hidden;">

          <!-- Header -->
          <tr>
            <td style="background-color:${color};padding:24px 32px;text-align:center;">
              <span style="font-size:22px;font-weight:bold;color:#ffffff;font-family:Arial,Helvetica,sans-serif;">${brandName}</span>
            </td>
          </tr>

          <!-- Intro -->
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 8px;font-size:20px;color:#111827;">Thanks for your order, ${escapeHtml(order.customerName)}!</h1>
              <p style="margin:0;color:#4b5563;font-size:14px;">
                Your order <strong>#${escapeHtml(order.orderNumber)}</strong> was placed on ${formatDate(order.createdAt)}. We'll let you know as soon as it ships.
              </p>
            </td>
          </tr>

          <!-- Items -->
          <tr>
            <td style="padding:0 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;color:#111827;">
                <thead>
                  <tr>
                    <th align="left" style="padding-bottom:8px;border-bottom:2px solid ${color};">Item</th>
                    <th align="center" style="padding-bottom:8px;border-bottom:2px solid ${color};">Qty</th>
                    <th align="right" style="padding-bottom:8px;border-bottom:2px solid ${color};">Total</th>
                  </tr>
                </thead>
                <tbody>
                  ${itemRows}
                </tbody>
              </table>
            </td>
          </tr>

          <!-- Totals -->
          <tr>
            <td style="padding:24px 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;color:#4b5563;">
                <tr>
                  <td style="padding:4px 0;">Subtotal</td>
                  <td align="right" style="padding:4px 0;">${formatCurrency(order.subtotal, currency)}</td>
                </tr>
                <tr>
                  <td style="padding:4px 0;">Shipping</td>
                  <td align="right" style="padding:4px 0;">${formatCurrency(order.shipping, currency)}</td>
                </tr>
                <tr>
                  <td style="padding:4px 0;">Tax</td>
                  <td align="right" style="padding:4px 0;">${formatCurrency(order.tax, currency)}</td>
                </tr>
                ${discountRow}
                <tr>
                  <td style="padding:12px 0 0;font-size:16px;font-weight:bold;color:#111827;border-top:1px solid #e5e7eb;">Total</td>
                  <td align="right" style="padding:12px 0 0;font-size:16px;font-weight:bold;color:#111827;border-top:1px solid #e5e7eb;">${formatCurrency(order.total, currency)}</td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Shipping address -->
          <tr>
            <td style="padding:0 32px 32px;">
              <h2 style="font-size:14px;color:#111827;margin:0 0 8px;">Shipping to</h2>
              <p style="margin:0;color:#4b5563;font-size:14px;line-height:1.5;">${escapeHtml(order.shippingAddress)}</p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:24px 32px;background-color:#f9fafb;text-align:center;">
              <p style="margin:0 0 4px;color:#6b7280;font-size:12px;">
                Questions about your order? Contact us at <a href="mailto:${supportEmail}" style="color:${color};">${supportEmail}</a>
              </p>
              <p style="margin:0;color:#9ca3af;font-size:12px;">&copy; ${new Date().getFullYear()} ${brandName}. All rights reserved.</p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`
}

// Plain-text part with the same content as the HTML above.
function renderOrderEmailText(theme, order) {
  const brand = orderEmailBrand(theme)
  const currency = order.currency || 'GBP'
  const lines = [
    brand.name,
    ``,
    `Thanks for your order, ${order.customerName}!`,
    `Your order #${order.orderNumber} was placed on ${formatDate(order.createdAt)}. We'll let you know as soon as it ships.`,
    ``,
    ...order.items.map((it) => `- ${it.name} x${it.quantity} — ${formatCurrency((Number(it.quantity) || 0) * (Number(it.unitPrice) || 0), currency)}`),
    ``,
    `Subtotal: ${formatCurrency(order.subtotal, currency)}`,
    `Shipping: ${formatCurrency(order.shipping, currency)}`,
    `Tax: ${formatCurrency(order.tax, currency)}`,
    ...(order.discount > 0 ? [`Discount: -${formatCurrency(order.discount, currency)}`] : []),
    `Total: ${formatCurrency(order.total, currency)}`,
    ``,
    `Shipping to: ${order.shippingAddress}`,
    ``,
    `Questions about your order? Contact us at ${brand.supportEmail}`,
    `© ${new Date().getFullYear()} ${brand.name}. All rights reserved.`,
  ]
  return lines.join('\n')
}

// Main entry: send a brand-themed order confirmation.
// Returns { skipped } when no storefront matches (caller should fall back to the
// generic email) or when no TurboSMTP account is configured for the storefront. Returns { success } on send.
export async function sendBrandedOrderConfirmation({ req, to, payload, orderNumber, customerName }) {
  const theme = resolveBrandTheme(req, payload || {})
  if (!theme) return { skipped: 'no-brand-match' }

  if (!to || !String(to).includes('@')) return { skipped: 'no-recipient', brand: theme.key }

  const order = orderViewFromPayload(payload || {}, String(orderNumber || '').trim(), customerName)
  // Like shared-email: no confirmation for an order with no items.
  if (!order.items.length) return { skipped: 'no-items', brand: theme.key }

  const brand = orderEmailBrand(theme)
  const subject = `Your ${brand.name} order #${order.orderNumber} is confirmed`

  const result = await sendBrandedEmail({
    theme,
    // Sender name as in shared-email/brand-config.js (e.g. "Zyra Healthcare").
    from: { email: `orders@${theme.domain}`, name: brand.fromName },
    to,
    subject,
    html: renderOrderEmailHtml(theme, order),
    text: renderOrderEmailText(theme, order),
  })
  return { ...result, brand: theme.key }
}

// ── Payment reminder — same template/style as the order confirmation above ────
// Same layout, font, header colour, footer and sender as renderOrderEmailHtml;
// content is the payment-reminder wording from emailService.js 'payment_reminder'.
function renderPaymentReminderEmailHtml(theme, { customerName, orderNumber, paymentLink, total, currency = 'GBP' }) {
  const brand = orderEmailBrand(theme)
  const color = brand.primaryColor
  const brandName = escapeHtml(brand.name)
  const supportEmail = escapeHtml(brand.supportEmail)
  const domain = escapeHtml(theme.domain)
  const link = escapeHtml(paymentLink)
  const hasTotal = Number.isFinite(Number(total)) && Number(total) > 0

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Payment Reminder</title>
</head>
<body style="margin:0;padding:0;background-color:#f3f4f6;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f3f4f6;padding:24px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:8px;overflow:hidden;">

          <!-- Header -->
          <tr>
            <td style="background-color:${color};padding:24px 32px;text-align:center;">
              <span style="font-size:22px;font-weight:bold;color:#ffffff;font-family:Arial,Helvetica,sans-serif;">${brandName}</span>
            </td>
          </tr>

          <!-- Intro -->
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 8px;font-size:20px;color:#111827;">Final step: complete your payment</h1>
              <p style="margin:0 0 12px;color:#4b5563;font-size:14px;">Hi ${escapeHtml(customerName || 'there')},</p>
              <p style="margin:0;color:#4b5563;font-size:14px;line-height:1.5;">
                Your order is still awaiting payment. Once payment is completed, we can move your order straight into processing.
              </p>
            </td>
          </tr>

          <!-- Order details -->
          <tr>
            <td style="padding:0 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;color:#4b5563;">
                <tr>
                  <td style="padding:12px 0;border-top:2px solid ${color};border-bottom:1px solid #e5e7eb;">Order number</td>
                  <td align="right" style="padding:12px 0;border-top:2px solid ${color};border-bottom:1px solid #e5e7eb;color:#111827;font-weight:bold;">#${escapeHtml(orderNumber)}</td>
                </tr>
                ${hasTotal ? `<tr>
                  <td style="padding:12px 0 0;font-size:16px;font-weight:bold;color:#111827;">Amount due</td>
                  <td align="right" style="padding:12px 0 0;font-size:16px;font-weight:bold;color:#111827;">${formatCurrency(total, currency)}</td>
                </tr>` : ''}
              </table>
            </td>
          </tr>

          <!-- Pay button -->
          <tr>
            <td style="padding:28px 32px 8px;text-align:center;">
              <a href="${link}" style="display:inline-block;background-color:${color};color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:6px;font-size:16px;font-weight:bold;font-family:Arial,Helvetica,sans-serif;">Complete payment</a>
            </td>
          </tr>
          <tr>
            <td style="padding:0 32px 24px;text-align:center;">
              <p style="margin:0;color:#6b7280;font-size:12px;">Or copy this link into your browser:<br><a href="${link}" style="color:${color};word-break:break-all;">${link}</a></p>
            </td>
          </tr>

          <!-- Notes -->
          <tr>
            <td style="padding:0 32px 32px;">
              <h2 style="font-size:14px;color:#111827;margin:0 0 8px;">Good to know</h2>
              <p style="margin:0 0 8px;color:#4b5563;font-size:14px;line-height:1.5;">Orders are typically processed within 2 working days. Once your order is dispatched, you'll receive a separate email with your tracking details.</p>
              <p style="margin:0 0 8px;color:#4b5563;font-size:14px;line-height:1.5;">For your security, only use the official ${brandName} payment page from <strong>${domain}</strong>.</p>
              <p style="margin:0;color:#4b5563;font-size:14px;line-height:1.5;">If you've already paid, you can ignore this message. Your order will update automatically once payment is verified.</p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:24px 32px;background-color:#f9fafb;text-align:center;">
              <p style="margin:0 0 4px;color:#6b7280;font-size:12px;">
                Questions about your order? Contact us at <a href="mailto:${supportEmail}" style="color:${color};">${supportEmail}</a>
              </p>
              <p style="margin:0;color:#9ca3af;font-size:12px;">&copy; ${new Date().getFullYear()} ${brandName}. All rights reserved.</p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`
}

function renderPaymentReminderEmailText(theme, { customerName, orderNumber, paymentLink, total, currency = 'GBP' }) {
  const brand = orderEmailBrand(theme)
  const hasTotal = Number.isFinite(Number(total)) && Number(total) > 0
  const lines = [
    brand.name,
    ``,
    `Final step: complete your payment`,
    `Hi ${customerName || 'there'},`,
    `Your order is still awaiting payment. Once payment is completed, we can move your order straight into processing.`,
    ``,
    `Order number: #${orderNumber}`,
    ...(hasTotal ? [`Amount due: ${formatCurrency(total, currency)}`] : []),
    ``,
    `Complete payment: ${paymentLink}`,
    ``,
    `Orders are typically processed within 2 working days. Once your order is dispatched, you'll receive a separate email with your tracking details.`,
    `For your security, only use the official ${brand.name} payment page from ${theme.domain}.`,
    `If you've already paid, you can ignore this message.`,
    ``,
    `Questions about your order? Contact us at ${brand.supportEmail}`,
    `© ${new Date().getFullYear()} ${brand.name}. All rights reserved.`,
  ]
  return lines.join('\n')
}

// Send the payment reminder with the order-confirmation look and sender.
// Returns { skipped } when no storefront matches / no transport, { success, messageId } on send.
export async function sendBrandedPaymentReminder({ req, to, payload, orderNumber, customerName, paymentLink }) {
  const theme = resolveBrandTheme(req, payload || {})
  if (!theme) return { skipped: 'no-brand-match' }
  if (!to || !String(to).includes('@')) return { skipped: 'no-recipient', brand: theme.key }
  if (!paymentLink) return { skipped: 'no-payment-link', brand: theme.key }

  const order = orderViewFromPayload(payload || {}, String(orderNumber || '').trim(), customerName)
  const brand = orderEmailBrand(theme)
  const view = { customerName: order.customerName, orderNumber: order.orderNumber, paymentLink, total: order.total, currency: order.currency }

  const result = await sendBrandedEmail({
    theme,
    from: { email: `orders@${theme.domain}`, name: brand.fromName },
    to,
    subject: `Complete your ${brand.name} payment for order #${order.orderNumber}`,
    html: renderPaymentReminderEmailHtml(theme, view),
    text: renderPaymentReminderEmailText(theme, view),
  })
  return { ...result, brand: theme.key }
}

// ── Password reset email — same light, card-based look as order confirmations ──

function renderPasswordResetEmailHtml(theme, { userName, resetLink }) {
  const t = theme
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting"><title>Reset Your ${escapeHtml(t.brand)} Password</title></head>
<body style="margin:0;padding:0;background:${t.bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Reset your ${escapeHtml(t.brand)} password — this link expires in 1 hour.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${t.bg};padding:32px 12px;">
  <tr><td align="center">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background:${t.surface};border:1px solid ${t.border};border-radius:14px;overflow:hidden;">
      <!-- Header -->
      <tr><td style="padding:34px 40px 24px;text-align:center;border-bottom:1px solid ${t.border};">
        <div style="font-family:${t.fontHeading};font-size:24px;letter-spacing:3px;font-weight:700;color:${t.heading};text-transform:uppercase;">${escapeHtml(t.brand)}</div>
        <div style="font-family:${t.fontBody};font-size:13px;color:${t.muted};margin-top:8px;">${escapeHtml(t.tagline)}</div>
      </td></tr>
      <!-- Message -->
      <tr><td style="padding:36px 40px 8px;">
        <h1 style="font-family:${t.fontHeading};font-size:26px;line-height:1.25;color:${t.heading};margin:0 0 12px;font-weight:700;">Hi ${escapeHtml(userName)},</h1>
        <p style="font-family:${t.fontBody};font-size:15px;line-height:1.6;color:${t.muted};margin:0;">We received a request to reset your password for your ${escapeHtml(t.brand)} account. Click the button below to create a new password:</p>
      </td></tr>
      <!-- CTA -->
      <tr><td style="padding:26px 40px 0;text-align:center;">
        <a href="${resetLink}" style="display:inline-block;background:${t.accent};color:${t.accentText};font-family:${t.fontBody};font-size:15px;font-weight:700;text-decoration:none;text-align:center;padding:15px 36px;border-radius:10px;">Reset Password</a>
      </td></tr>
      <tr><td style="padding:22px 40px 0;">
        <p style="font-family:${t.fontBody};font-size:13px;line-height:1.6;color:${t.muted};margin:0;">This link will expire in 1 hour for security reasons.</p>
      </td></tr>
      <!-- Security notice -->
      <tr><td style="padding:20px 40px 0;">
        <div style="background:${t.bg};border:1px solid ${t.border};border-left:4px solid ${t.accent};border-radius:8px;padding:14px 16px;">
          <p style="margin:0;font-family:${t.fontBody};font-size:13px;line-height:1.5;color:${t.body};"><strong>Security notice:</strong> If you didn't request this password reset, you can safely ignore this email — your account is safe and no changes have been made.</p>
        </div>
      </td></tr>
      <!-- Fallback link -->
      <tr><td style="padding:20px 40px 0;">
        <p style="font-family:${t.fontBody};font-size:12px;line-height:1.6;color:${t.muted};margin:0 0 4px;">If the button doesn't work, copy and paste this link into your browser:</p>
        <p style="font-family:${t.fontBody};font-size:12px;word-break:break-all;color:${t.accent};margin:0;">${escapeHtml(resetLink)}</p>
      </td></tr>
      <!-- Footer -->
      <tr><td style="padding:30px 40px 34px;text-align:center;">
        <div style="font-family:${t.fontBody};font-size:12px;color:${t.muted};line-height:1.6;border-top:1px solid ${t.border};padding-top:20px;">
          ${escapeHtml(t.brand)} &middot; <a href="https://${escapeHtml(t.domain)}" style="color:${t.muted};">${escapeHtml(t.domain)}</a><br>
          &copy; ${new Date().getFullYear()} ${escapeHtml(t.brand)}. All rights reserved.
        </div>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`
}

function renderPasswordResetEmailText(theme, { userName, resetLink }) {
  const lines = [
    `${theme.brand} — Reset your password`,
    ``,
    `Hi ${userName},`,
    `We received a request to reset your password for your ${theme.brand} account.`,
    ``,
    `Reset your password: ${resetLink}`,
    ``,
    `This link will expire in 1 hour for security reasons.`,
    `If you didn't request this, you can safely ignore this email.`,
    ``,
    `${theme.brand} · ${theme.domain}`,
  ]
  return lines.join('\n')
}

// Main entry: send a brand-themed password reset email. Resolves the storefront
// the same way order confirmations do — explicit payload brand/store/domain
// first, then the request Origin/Referer — and sends from that storefront's own
// domain (orders@<domain>) so the "From" address matches the site the user
// actually signed up on.
// Returns { skipped: 'no-brand-match' } when no storefront matches (no email is
// sent), { skipped } when no TurboSMTP account is configured, { success } on send.
export async function sendBrandedPasswordResetEmail({ req, to, resetLink, userName, payload }) {
  const theme = resolveBrandTheme(req, payload || {})
  if (!theme) return { skipped: 'no-brand-match' }

  if (!to || !String(to).includes('@')) return { skipped: 'no-recipient', brand: theme.key, theme }

  const subject = `Reset Your ${theme.brand} Password`
  const view = { userName: userName || 'there', resetLink }

  const result = await sendBrandedEmail({
    theme,
    to,
    subject,
    html: renderPasswordResetEmailHtml(theme, view),
    text: renderPasswordResetEmailText(theme, view),
  })
  return { ...result, brand: theme.key, theme }
}

// ── Bench Programme waitlist email — same light, card-based look ─────────────
// Sent when a visitor registers interest via the "Join the programme" form
// (POST /api/newsletter/subscribe with source=bench_programme). Email-collection
// only: deliberately quotes no programme terms, since none are confirmed yet.

// `unsubscribeUrl` is the signed one-click link built by the subscribe route
// (GET /api/newsletter/unsubscribe?id=&t=). Falls back to a mailto only if the
// caller couldn't build one.
function renderBenchWaitlistEmailHtml(theme, { unsubscribeUrl } = {}) {
  const t = theme
  const unsubscribeHref = unsubscribeUrl || `mailto:orders@${t.domain}?subject=Unsubscribe`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting"><title>Welcome to the ${escapeHtml(t.brand)} Bench Programme</title></head>
<body style="margin:0;padding:0;background:${t.bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">The ${escapeHtml(t.brand)} Bench Programme is launching soon — you're on the early list.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${t.bg};padding:32px 12px;">
  <tr><td align="center">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background:${t.surface};border:1px solid ${t.border};border-radius:14px;overflow:hidden;">
      <!-- Header -->
      <tr><td style="padding:34px 40px 24px;text-align:center;border-bottom:1px solid ${t.border};">
        <div style="font-family:${t.fontHeading};font-size:24px;letter-spacing:3px;font-weight:700;color:${t.heading};text-transform:uppercase;">${escapeHtml(t.brand)}</div>
        <div style="font-family:${t.fontBody};font-size:13px;color:${t.muted};margin-top:8px;">${escapeHtml(t.tagline)}</div>
      </td></tr>
      <!-- Message -->
      <tr><td style="padding:36px 40px 8px;">
        <h1 style="font-family:${t.fontHeading};font-size:26px;line-height:1.25;color:${t.heading};margin:0 0 12px;font-weight:700;">Welcome aboard!</h1>
        <p style="font-family:${t.fontBody};font-size:15px;line-height:1.6;color:${t.body};margin:0 0 14px;">Our <strong>Bench Programme</strong> is launching soon, and we're thrilled to have you with us from day one.</p>
        <p style="font-family:${t.fontBody};font-size:15px;line-height:1.6;color:${t.body};margin:0;">Expect early access and special benefits delivered straight to your inbox before public release.</p>
      </td></tr>
      <tr><td style="padding:22px 40px 0;">
        <p style="font-family:${t.fontBody};font-size:13px;line-height:1.6;color:${t.muted};margin:0;">There's nothing you need to do right now — we'll email you here as soon as it's time.</p>
      </td></tr>
      <tr><td style="padding:26px 40px 0;">
        <p style="font-family:${t.fontBody};font-size:15px;line-height:1.6;color:${t.body};margin:0;">Kind regards,<br>The ${escapeHtml(t.brand)} team</p>
      </td></tr>
      <!-- Footer -->
      <tr><td style="padding:30px 40px 34px;text-align:center;">
        <div style="font-family:${t.fontBody};font-size:12px;color:${t.muted};line-height:1.6;border-top:1px solid ${t.border};padding-top:20px;">
          ${escapeHtml(t.brand)} &middot; <a href="https://${escapeHtml(t.domain)}" style="color:${t.muted};">${escapeHtml(t.domain)}</a><br>
          &copy; ${new Date().getFullYear()} ${escapeHtml(t.brand)}. All rights reserved.<br>
          You're receiving this because you registered interest in the Bench Programme at ${escapeHtml(t.domain)}.
          <a href="${escapeHtml(unsubscribeHref)}" style="color:${t.muted};">Unsubscribe</a>
        </div>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`
}

function renderBenchWaitlistEmailText(theme, { unsubscribeUrl } = {}) {
  const lines = [
    `${theme.brand} — Welcome to the Bench Programme`,
    ``,
    `Welcome aboard! Our Bench Programme is launching soon, and we're thrilled`,
    `to have you with us from day one.`,
    ``,
    `Expect early access and special benefits delivered straight to your inbox`,
    `before public release.`,
    ``,
    `There's nothing you need to do right now — we'll email you here as soon`,
    `as it's time.`,
    ``,
    `Kind regards,`,
    `The ${theme.brand} team`,
    ``,
    `${theme.brand} · ${theme.domain}`,
    `You're receiving this because you registered interest in the Bench Programme at ${theme.domain}.`,
    unsubscribeUrl ? `Unsubscribe: ${unsubscribeUrl}` : `To opt out, reply with "unsubscribe".`,
  ]
  return lines.join('\n')
}

// Landing page shown after the unsubscribe link is followed. `status` is one of
// 'done' (just unsubscribed), 'already' (was already off the list) or
// 'invalid' (bad/forged link).
function renderUnsubscribePageHtml(theme, { status, email } = {}) {
  const t = theme || NEUTRAL_THEME
  // Without a storefront (invalid link, unknown subscriber) the page is unbranded.
  const branded = !!(t.brand && t.domain)
  const listName = branded ? `the ${escapeHtml(t.brand)} email list` : 'our email list'
  const contact = branded
    ? `, or contact us at <a href="mailto:orders@${escapeHtml(t.domain)}" style="color:${t.accent};">orders@${escapeHtml(t.domain)}</a>`
    : ''
  const copy = {
    done: { title: "You've been unsubscribed", body: `${email ? `<strong>${escapeHtml(email)}</strong> has` : 'This address has'} been removed from ${listName}. You won't receive any further emails from it.` },
    already: { title: "You're already unsubscribed", body: `This address was already removed from ${listName}. No further action is needed.` },
    invalid: { title: 'This link is not valid', body: `We couldn't verify this unsubscribe link. Please use the link from the most recent email we sent you${contact}.` },
  }[status] || { title: 'Something went wrong', body: 'Please try again later.' }
  const header = branded
    ? `<tr><td style="padding:34px 40px 24px;text-align:center;border-bottom:1px solid ${t.border};">
        <div style="font-family:${t.fontHeading};font-size:24px;letter-spacing:3px;font-weight:700;color:${t.heading};text-transform:uppercase;">${escapeHtml(t.brand)}</div>
        <div style="font-family:${t.fontBody};font-size:13px;color:${t.muted};margin-top:8px;">${escapeHtml(t.tagline)}</div>
      </td></tr>`
    : ''
  const backButton = branded
    ? `<tr><td style="padding:26px 40px 36px;text-align:center;">
        <a href="https://${escapeHtml(t.domain)}" style="display:inline-block;background:${t.accent};color:${t.accentText};font-family:${t.fontBody};font-size:14px;font-weight:700;text-decoration:none;padding:13px 28px;border-radius:10px;">Back to ${escapeHtml(t.brand)}</a>
      </td></tr>`
    : '<tr><td style="padding:0 0 36px;"></td></tr>'

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${escapeHtml(copy.title)}${branded ? ` — ${escapeHtml(t.brand)}` : ''}</title></head>
<body style="margin:0;padding:0;background:${t.bg};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${t.bg};padding:48px 12px;min-height:100vh;">
  <tr><td align="center">
    <table role="presentation" width="520" cellpadding="0" cellspacing="0" style="width:520px;max-width:520px;background:${t.surface};border:1px solid ${t.border};border-radius:14px;overflow:hidden;">
      ${header}
      <tr><td style="padding:36px 40px 8px;">
        <h1 style="font-family:${t.fontHeading};font-size:24px;line-height:1.25;color:${t.heading};margin:0 0 12px;font-weight:700;">${escapeHtml(copy.title)}</h1>
        <p style="font-family:${t.fontBody};font-size:15px;line-height:1.6;color:${t.body};margin:0;">${copy.body}</p>
      </td></tr>
      ${backButton}
    </table>
  </td></tr>
</table>
</body></html>`
}

// Main entry: send the brand-themed Bench Programme waitlist email. Resolves the
// storefront the same way password resets do (explicit payload brand/store/
// domain, then Origin/Referer) and sends as that brand from orders@<domain>.
// Returns { skipped: 'no-brand-match' } when no storefront matches, { skipped }
// when no TurboSMTP account is configured for the storefront.
// RFC 8058 one-click headers: Gmail/Apple Mail show a native "Unsubscribe"
// button and POST to the URL without the user opening the page.
function benchUnsubscribeHeaders(theme, unsubscribeUrl) {
  const mailto = `mailto:orders@${theme.domain}?subject=Unsubscribe`
  return {
    'List-Unsubscribe': unsubscribeUrl ? `<${unsubscribeUrl}>, <${mailto}>` : `<${mailto}>`,
    ...(unsubscribeUrl ? { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {}),
  }
}

export async function sendBrandedBenchWaitlistEmail({ req, to, payload, unsubscribeUrl }) {
  const theme = resolveBrandTheme(req, payload || {})
  if (!theme) return { skipped: 'no-brand-match' }

  if (!to || !String(to).includes('@')) return { skipped: 'no-recipient', brand: theme.key, theme }

  const subject = `Welcome aboard — the ${theme.brand} Bench Programme is coming soon`

  const result = await sendBrandedEmail({
    theme,
    to,
    subject,
    html: renderBenchWaitlistEmailHtml(theme, { unsubscribeUrl }),
    text: renderBenchWaitlistEmailText(theme, { unsubscribeUrl }),
    headers: benchUnsubscribeHeaders(theme, unsubscribeUrl),
  })
  return { ...result, brand: theme.key, theme }
}

// ── Giveaway entry confirmation — same card-based look, branded per storefront ─
// Sent when a visitor enters the giveaway on a white-label storefront
// (POST /api/newsletter/subscribe, any source other than bench_programme).

function renderGiveawayEntryEmailHtml(theme, { productName, unsubscribeUrl } = {}) {
  const t = theme
  const prize = escapeHtml(productName || 'prize')
  const unsubscribeHref = unsubscribeUrl || `mailto:orders@${t.domain}?subject=Unsubscribe`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting"><title>You're in the ${escapeHtml(t.brand)} draw</title></head>
<body style="margin:0;padding:0;background:${t.bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">We've got you down for this month's draw.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${t.bg};padding:32px 12px;">
  <tr><td align="center">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background:${t.surface};border:1px solid ${t.border};border-radius:14px;overflow:hidden;">
      <!-- Header -->
      <tr><td style="padding:34px 40px 24px;text-align:center;border-bottom:1px solid ${t.border};">
        <div style="font-family:${t.fontHeading};font-size:24px;letter-spacing:3px;font-weight:700;color:${t.heading};text-transform:uppercase;">${escapeHtml(t.brand)}</div>
        <div style="font-family:${t.fontBody};font-size:13px;color:${t.muted};margin-top:8px;">${escapeHtml(t.tagline)}</div>
      </td></tr>
      <!-- Message -->
      <tr><td style="padding:36px 40px 8px;">
        <h1 style="font-family:${t.fontHeading};font-size:26px;line-height:1.25;color:${t.heading};margin:0 0 12px;font-weight:700;">Thanks for entering</h1>
        <p style="font-family:${t.fontBody};font-size:15px;line-height:1.6;color:${t.body};margin:0 0 14px;">We've got you down for this month's draw. The prize is a free <strong>${prize}</strong>, picked at the end of the month.</p>
        <p style="font-family:${t.fontBody};font-size:15px;line-height:1.6;color:${t.body};margin:0;">If your email is the one drawn, you'll hear from us directly at this address. There's nothing else you need to do right now.</p>
      </td></tr>
      <tr><td style="padding:26px 40px 0;">
        <p style="font-family:${t.fontBody};font-size:15px;line-height:1.6;color:${t.body};margin:0;">Good luck,<br>The ${escapeHtml(t.brand)} team</p>
      </td></tr>
      <!-- Footer -->
      <tr><td style="padding:30px 40px 34px;text-align:center;">
        <div style="font-family:${t.fontBody};font-size:12px;color:${t.muted};line-height:1.6;border-top:1px solid ${t.border};padding-top:20px;">
          ${escapeHtml(t.brand)} &middot; <a href="https://${escapeHtml(t.domain)}" style="color:${t.muted};">${escapeHtml(t.domain)}</a><br>
          &copy; ${new Date().getFullYear()} ${escapeHtml(t.brand)}. All rights reserved.<br>
          You're receiving this because you entered the giveaway at ${escapeHtml(t.domain)}.
          <a href="${escapeHtml(unsubscribeHref)}" style="color:${t.muted};">Unsubscribe</a>
        </div>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`
}

function renderGiveawayEntryEmailText(theme, { productName, unsubscribeUrl } = {}) {
  return [
    `${theme.brand} — Thanks for entering`,
    ``,
    `We've got you down for this month's draw.`,
    `The prize is a free ${productName || 'prize'}, picked at the end of the month.`,
    ``,
    `If your email is the one drawn, you'll hear from us directly at this`,
    `address. Nothing else for you to do right now.`,
    ``,
    `Good luck,`,
    `The ${theme.brand} team`,
    ``,
    `${theme.brand} · ${theme.domain}`,
    `You're receiving this because you entered the giveaway at ${theme.domain}.`,
    unsubscribeUrl ? `Unsubscribe: ${unsubscribeUrl}` : `To opt out, reply with "unsubscribe".`,
  ].join('\n')
}

// Returns { skipped: 'no-brand-match' } (no email sent) when the request isn't
// from a storefront. Otherwise sends as that brand from orders@<domain> and
// returns { success, ... }.
export async function sendBrandedGiveawayEntryEmail({ req, to, payload, productName, unsubscribeUrl }) {
  const theme = resolveBrandTheme(req, payload || {})
  if (!theme) return { skipped: 'no-brand-match' }

  if (!to || !String(to).includes('@')) return { skipped: 'no-recipient', brand: theme.key }

  const result = await sendBrandedEmail({
    theme,
    to,
    // Conversational subject avoids classic promo triggers ("free", "giveaway", "win")
    subject: 'Got your entry',
    html: renderGiveawayEntryEmailHtml(theme, { productName, unsubscribeUrl }),
    text: renderGiveawayEntryEmailText(theme, { productName, unsubscribeUrl }),
    headers: benchUnsubscribeHeaders(theme, unsubscribeUrl),
  })
  return { ...result, brand: theme.key }
}

export { BRAND_THEMES, NEUTRAL_THEME, resolveBrandTheme, resolveTurboSmtpAccount, describeEmailTransports, renderOrderEmailHtml, renderPasswordResetEmailHtml, renderPasswordResetEmailText, renderBenchWaitlistEmailHtml, renderBenchWaitlistEmailText, renderUnsubscribePageHtml, benchUnsubscribeHeaders }
