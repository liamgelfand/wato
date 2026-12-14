import type { Env } from '../config/env.js'
import { maskEmail } from '../lib/crypto.js'

export interface EmailMessage {
  to: string
  subject: string
  text: string
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>
}

/** Development only: prints the message (including the code) to stdout. Refused in production by env validation. */
export class ConsoleEmailSender implements EmailSender {
  async send(message: EmailMessage) {
    console.log(`[email] to=${maskEmail(message.to)} subject="${message.subject}"\n${message.text}`)
  }
}

export class ResendEmailSender implements EmailSender {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(message: EmailMessage) {
    const res = await this.fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: this.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`Resend responded ${res.status}`)
  }
}

export function createEmailSender(env: Env): EmailSender {
  if (env.EMAIL_PROVIDER === 'resend' && env.RESEND_API_KEY && env.EMAIL_FROM) {
    return new ResendEmailSender(env.RESEND_API_KEY, env.EMAIL_FROM)
  }
  return new ConsoleEmailSender()
}
