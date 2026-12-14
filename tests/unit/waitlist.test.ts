import { waitlistSchema } from '@/lib/waitlist'

describe('waitlistSchema', () => {
  it('normalises email', () => {
    expect(waitlistSchema.parse({ email: '  Husky@UConn.edu ' }).email).toBe('husky@uconn.edu')
  })

  it('rejects bad email and a filled honeypot', () => {
    expect(waitlistSchema.safeParse({ email: 'nope' }).success).toBe(false)
    expect(waitlistSchema.safeParse({ email: 'a@b.co', website: 'spam' }).success).toBe(false)
  })
})
