# Release checklist

Things that were changed temporarily and must be undone before a production release.

## Restore the per-email limit on forgot-password

- [ ] Put `forgotEmailLimiter` back on `POST /api/auth/forgot-password`.

**Why it was removed:** it was disabled on 2026-12-14 while testing the password-reset flow, because the limit of 3 requests per email per hour kept returning `429 Too Many Requests`.

**Why it must come back:** without it, anyone can send unlimited reset emails to any address. Only the per-IP limit (10/hour) remains, and spreading requests across IPs gets around that. This floods victims' inboxes and hurts the sending domain's reputation, which makes reset emails more likely to land in spam.

**How to restore it** (`index.js`):

1. In the route (search for `app.post('/api/auth/forgot-password'`), change:
   ```js
   app.post('/api/auth/forgot-password', forgotIpLimiter, async (req, res) => {
   ```
   back to:
   ```js
   app.post('/api/auth/forgot-password', forgotIpLimiter, forgotEmailLimiter, async (req, res) => {
   ```
2. Delete the two `TEMP` comment lines above that route.
3. Delete the `// eslint-disable-next-line no-unused-vars -- TEMP: ...` line above `const forgotEmailLimiter`.
4. Run `node --check index.js`, deploy, then `pm2 restart user-order-service`.
5. To verify, send 4 forgot-password requests for the same email within an hour. The 4th should return `429`.

Searching `index.js` for `TEMP` finds every line to change.
