import { z } from 'zod'

export const userSchema = z.object({
  id: z.string().min(1),
  email: z.email(),
  username: z.string().min(1),
  displayName: z.string().nullable(),
  avatarUrl: z.url().nullable(),
  createdAt: z.iso.datetime(),
})
export type User = z.infer<typeof userSchema>
