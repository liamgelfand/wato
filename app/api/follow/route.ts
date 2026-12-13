import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getApiUser } from '@/lib/api-auth'
import { followUser, unfollowUser } from '@/lib/follows'

const followSchema = z.object({
  userId: z.string().min(1).max(64),
  action: z.enum(['follow', 'unfollow']).optional(),
})

export async function POST(request: Request) {
  const user = await getApiUser(request)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = followSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'userId required' }, { status: 400 })
  const { userId, action } = parsed.data

  try {
    if (action === 'unfollow') {
      await unfollowUser(user.id, userId)
    } else {
      await followUser(user.id, userId)
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed' },
      { status: 400 }
    )
  }
}
