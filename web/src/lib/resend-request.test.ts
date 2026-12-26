// Tests the shared Resend helper (plan 131) by importing the Deno edge
// function module directly by relative path. The module has no imports of
// its own, so it loads cleanly under Vitest too (see that file's header
// comment).
import { describe, expect, it, vi } from 'vitest'
import { buildResendRequest, sendEmail, sendEmails } from '../../../supabase/functions/_shared/resend.ts'

const email = { subject: 'Riksbanken ändrade styrräntan till 2,75 %', text: 'body text', html: '<p>body text</p>' }

describe('buildResendRequest', () => {
  it('throws when the API key is missing', () => {
    expect(() => buildResendRequest({ from: 'Hemma OS <notiser@mail.vardon-family.se>' }, ['a@example.com'], email)).toThrow(
      /RESEND_API_KEY/,
    )
  })

  it('throws when the sender is missing', () => {
    expect(() => buildResendRequest({ apiKey: 're_123' }, ['a@example.com'], email)).toThrow(/RESEND_FROM/)
  })

  it('throws when there are no recipients', () => {
    expect(() =>
      buildResendRequest({ apiKey: 're_123', from: 'Hemma OS <notiser@mail.vardon-family.se>' }, [], email),
    ).toThrow(/no recipients/)
  })

  it('builds a body with exactly {from, to, subject, text, html} — no tracking or reply_to', () => {
    const { url, init } = buildResendRequest(
      { apiKey: 're_123', from: 'Hemma OS <notiser@mail.vardon-family.se>' },
      ['a@example.com', 'b@example.com'],
      email,
    )
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({
      Authorization: 'Bearer re_123',
      'Content-Type': 'application/json',
    })
    const body = JSON.parse(init.body as string)
    expect(Object.keys(body).sort()).toEqual(['from', 'html', 'subject', 'text', 'to'])
    expect(body).toEqual({
      from: 'Hemma OS <notiser@mail.vardon-family.se>',
      to: ['a@example.com', 'b@example.com'],
      subject: email.subject,
      text: email.text,
      html: email.html,
    })
  })
})

describe('sendEmail', () => {
  it('in dry-run mode never calls fetchImpl and logs neither addresses, body nor subject', async () => {
    const fetchImpl = vi.fn()
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    await sendEmail(
      { apiKey: 're_123', from: 'Hemma OS <notiser@mail.vardon-family.se>', dryRun: true },
      ['secret-person@example.com'],
      email,
      fetchImpl,
    )

    expect(fetchImpl).not.toHaveBeenCalled()
    expect(logSpy).toHaveBeenCalledTimes(1)
    const logged = logSpy.mock.calls[0].join(' ')
    expect(logged).not.toContain('@')
    expect(logged).not.toContain(email.text)
    expect(logged).not.toContain(email.html)
    // Plan 172: a subject can carry a name and an amount, so it is not logged.
    expect(logged).not.toContain(email.subject)
    expect(logged).toBe('[email dry-run] would send an email to 1 recipient(s)')

    logSpy.mockRestore()
  })

  it('in dry-run mode does not throw even without an API key or sender', async () => {
    const fetchImpl = vi.fn()
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    await expect(sendEmail({ dryRun: true }, ['a@example.com'], email, fetchImpl)).resolves.toBeUndefined()
    expect(fetchImpl).not.toHaveBeenCalled()

    logSpy.mockRestore()
  })

  it('throws (including the status) when fetchImpl returns non-2xx', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 422, text: () => Promise.resolve('bad request') })

    await expect(
      sendEmail({ apiKey: 're_123', from: 'Hemma OS <notiser@mail.vardon-family.se>' }, ['a@example.com'], email, fetchImpl),
    ).rejects.toThrow(/422/)
  })

  // Plan 147: Resend's reply can repeat the recipient's address, and callers log
  // the message. The salary functions match on `^Resend send failed: (\d+)`.
  it('throws only the status, never the reply Resend sent', async () => {
    const reply = JSON.stringify({ name: 'validation_error', message: 'Invalid `to` field: fictional-person@example.com' })
    const fetchImpl = vi.fn().mockResolvedValue(new Response(reply, { status: 422 }))

    const error: unknown = await sendEmail(
      { apiKey: 're_123', from: 'Hemma OS <notiser@mail.vardon-family.se>' },
      ['fictional-person@example.com'],
      email,
      fetchImpl,
    ).catch((err: unknown) => err)

    expect(error).toBeInstanceOf(Error)
    const { message } = error as Error
    expect(message).toContain('422')
    expect(message).not.toContain('fictional-person@example.com')
    expect(message).not.toContain('validation_error')
    expect(message).not.toContain('Invalid')
    expect(message).toBe('Resend send failed: 422')
  })

  it('resolves when fetchImpl returns 2xx', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve('{}') })

    await expect(
      sendEmail({ apiKey: 're_123', from: 'Hemma OS <notiser@mail.vardon-family.se>' }, ['a@example.com'], email, fetchImpl),
    ).resolves.toBeUndefined()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})

describe('sendEmails', () => {
  const env = { apiKey: 're_123', from: 'Hemma OS <notiser@mail.vardon-family.se>' }
  const other = { subject: 'other subject', text: 'other text', html: '<p>other</p>' }
  const ok = () => vi.fn().mockResolvedValue({ ok: true, status: 200 })

  it('sends several emails in ONE request, so they go out together or not at all', async () => {
    const fetchImpl = ok()
    await sendEmails(env, [{ to: ['a@example.com'], email }, { to: ['b@example.com'], email: other }], fetchImpl)

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://api.resend.com/emails/batch')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ Authorization: 'Bearer re_123', 'Content-Type': 'application/json' })
    // Each person's address appears on their own email only.
    expect(JSON.parse(init.body)).toEqual([
      { from: env.from, to: ['a@example.com'], ...email },
      { from: env.from, to: ['b@example.com'], ...other },
    ])
  })

  it('sends a single email through the ordinary endpoint', async () => {
    const fetchImpl = ok()
    await sendEmails(env, [{ to: ['a@example.com', 'b@example.com'], email }], fetchImpl)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl.mock.calls[0]).toEqual(Object.values(buildResendRequest(env, ['a@example.com', 'b@example.com'], email)))
  })

  it('throws on no emails, an email without recipients and missing config, before any request', async () => {
    const fetchImpl = ok()
    await expect(sendEmails(env, [], fetchImpl)).rejects.toThrow(/no emails/)
    await expect(sendEmails(env, [{ to: ['a@example.com'], email }, { to: [], email: other }], fetchImpl)).rejects.toThrow(/no recipients/)
    await expect(sendEmails({}, [{ to: ['a@example.com'], email }, { to: ['b@example.com'], email: other }], fetchImpl))
      .rejects.toThrow('RESEND_API_KEY / RESEND_FROM are not set')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('throws only the status when Resend refuses the request', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('Invalid `to`: fictional-person@example.com', { status: 422 }))
    const error: unknown = await sendEmails(env, [{ to: ['a@example.com'], email }, { to: ['b@example.com'], email: other }], fetchImpl)
      .catch((err: unknown) => err)
    expect((error as Error).message).toBe('Resend send failed: 422')
  })

  it('in dry-run mode never calls fetchImpl and logs only how many people each email has', async () => {
    const fetchImpl = vi.fn()
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    await sendEmails({ dryRun: true }, [{ to: ['a@example.com'], email }, { to: ['b@example.com'], email: other }], fetchImpl)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(logSpy.mock.calls).toEqual([
      ['[email dry-run] would send an email to 1 recipient(s)'],
      ['[email dry-run] would send an email to 1 recipient(s)'],
    ])
    logSpy.mockRestore()
  })
})
