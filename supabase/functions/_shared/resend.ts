// Shared Resend sender for Edge Functions (plan 131). Fail loud: every
// misconfiguration and non-2xx throws; callers decide per-recipient handling.
// A non-2xx throws the status only: Resend's reply can repeat the recipient's
// address, and callers log the message (plan 147).
//
// No imports, so both Deno (edge functions) and Vitest (web/) can load this
// file directly — same rule plan 132's shared logic modules follow.

export interface Email { subject: string; text: string; html: string }

export function buildResendRequest(
  env: { apiKey?: string; from?: string },
  to: string[],
  email: Email,
): { url: string; init: RequestInit } {
  if (!env.apiKey || !env.from) throw new Error('RESEND_API_KEY / RESEND_FROM are not set')
  if (to.length === 0) throw new Error('sendEmail called with no recipients')
  return {
    url: 'https://api.resend.com/emails',
    init: {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.from, to, subject: email.subject, text: email.text, html: email.html }),
    },
  }
}

export function sendEmail(
  env: { apiKey?: string; from?: string; dryRun?: boolean },
  to: string[],
  email: Email,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  return sendEmails(env, [{ to, email }], fetchImpl)
}

/**
 * Several different emails in ONE request. Resend's batch endpoint refuses the
 * whole batch if any email in it is invalid, so a caller that retries never
 * has some of them sent and some not. At most 100 emails.
 */
export async function sendEmails(
  env: { apiKey?: string; from?: string; dryRun?: boolean },
  messages: ReadonlyArray<{ to: string[]; email: Email }>,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (messages.length === 0) throw new Error('sendEmails called with no emails')
  if (env.dryRun) {
    // Never log addresses, bodies or subjects — they are household data (a
    // subject can carry a name and, since plan 172, an amount).
    for (const { to } of messages) console.log(`[email dry-run] would send an email to ${to.length} recipient(s)`)
    return
  }
  const requests = messages.map(({ to, email }) => buildResendRequest(env, to, email))
  const { url, init } = requests.length === 1
    ? requests[0]
    : {
        url: `${requests[0].url}/batch`,
        init: { ...requests[0].init, body: `[${requests.map((r) => r.init.body).join(',')}]` },
      }
  const res = await fetchImpl(url, init)
  if (!res.ok) throw new Error(`Resend send failed: ${res.status}`)
}
