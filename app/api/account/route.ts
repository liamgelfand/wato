import { NextResponse } from 'next/server'
import { getApiUser } from '@/lib/api-auth'
import { prisma } from '@/lib/db'
import { revokeUserRefreshTokens } from '@/lib/mobile-tokens'
import { storage, storageKeyFromUrl } from '@/lib/storage'

export async function DELETE(request: Request) {
  const user = await getApiUser(request)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  if (body.confirm !== user.username) {
    return NextResponse.json(
      { error: 'Type your username to confirm deletion' },
      { status: 400 }
    )
  }

  // Collect stored files before the cascade removes the rows that point at them: the user's own
  // avatar/proofs, plus proofs of attempts on challenges they created (those cascade too).
  const [profile, ownAttempts, attemptsOnOwnChallenges] = await Promise.all([
    prisma.user.findUnique({ where: { id: user.id }, select: { avatarUrl: true } }),
    prisma.attempt.findMany({ where: { userId: user.id }, select: { proofUrl: true } }),
    prisma.attempt.findMany({
      where: { challenge: { creatorId: user.id } },
      select: { proofUrl: true },
    }),
  ])
  const keys = new Set<string>()
  for (const url of [
    profile?.avatarUrl,
    ...ownAttempts.map((a) => a.proofUrl),
    ...attemptsOnOwnChallenges.map((a) => a.proofUrl),
  ]) {
    const key = storageKeyFromUrl(url)
    if (key) keys.add(key)
  }

  await revokeUserRefreshTokens(user.id)
  await prisma.user.delete({ where: { id: user.id } })

  // Best effort: the account is already gone, a storage failure must not fail the request.
  const results = await Promise.allSettled([...keys].map((key) => storage().deleteFile(key)))
  for (const r of results) {
    if (r.status === 'rejected') console.error('Failed to delete stored file for deleted account:', r.reason)
  }

  return NextResponse.json({ success: true })
}
