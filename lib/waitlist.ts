import { z } from 'zod'

export const waitlistSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  campus: z.string().trim().max(80).optional(),
  // Honeypot: real users never fill this in.
  website: z.string().max(0).optional(),
})
