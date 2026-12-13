import { NextResponse } from 'next/server'
import { getApiUser } from '@/lib/api-auth'
import { prisma } from '@/lib/db'
import { storage } from '@/lib/storage'
import { resolveProofMimeType, extensionForMimeType, contentMatchesMimeType } from '@/lib/proof-files'
import { checkRateLimit, rateLimitKey } from '@/lib/rate-limit'
import { getModeratorUserIds } from '@/lib/moderators'
import { createNotification } from '@/lib/notifications'
import { getFriendIds } from '@/lib/friends'

export async function POST(request: Request) {
  try {
    const user = await getApiUser(request)

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!(await checkRateLimit(rateLimitKey('upload-proof-user', user.id), 30, 60 * 60 * 1000))) {
      return NextResponse.json({ error: 'Too many uploads. Please try again later' }, { status: 429 })
    }

    const formData = await request.formData()
    const file = formData.get('file')
    const attemptId = formData.get('attemptId')

    if (!(file instanceof File) || typeof attemptId !== 'string' || !attemptId) {
      return NextResponse.json(
        { error: 'Missing file or attemptId' },
        { status: 400 }
      )
    }

    // Verify attempt ownership
    const attempt = await prisma.attempt.findUnique({
      where: { id: attemptId },
      include: { challenge: { select: { title: true } } },
    })

    if (!attempt || attempt.userId !== user.id) {
      return NextResponse.json(
        { error: 'Attempt not found or unauthorized' },
        { status: 404 }
      )
    }

    if (attempt.status !== 'DRAFT') {
      return NextResponse.json(
        { error: 'Cannot upload proof for this attempt' },
        { status: 400 }
      )
    }

    const mimeType = resolveProofMimeType(file.name, file.type)
    if (!mimeType) {
      return NextResponse.json(
        { error: 'Invalid file type. Please upload a JPG, PNG, GIF, WebP, MP4, MOV, or WebM file.' },
        { status: 400 }
      )
    }

    if (file.size > 50 * 1024 * 1024) {
      return NextResponse.json(
        { error: 'File too large. Maximum size is 50MB' },
        { status: 400 }
      )
    }

    const buffer = Buffer.from(await file.arrayBuffer())

    if (buffer.length > 50 * 1024 * 1024) {
      return NextResponse.json(
        { error: 'File too large. Maximum size is 50MB' },
        { status: 400 }
      )
    }

    // Declared type / extension are client-controlled: check the actual bytes.
    if (!contentMatchesMimeType(buffer, mimeType)) {
      return NextResponse.json(
        { error: 'File content does not match its type.' },
        { status: 400 }
      )
    }

    // Upload file (extension comes from the validated type, never the client file name)
    const ext = extensionForMimeType(mimeType)
    const filePath = `${attempt.userId}/${attemptId}${ext}`
    
    const storageProvider = storage()
    const proofUrl = await storageProvider.uploadFile(buffer, filePath, mimeType)

    const taggedUsernames = (formData.get('taggedUsernames') as string | null)
      ?.split(',')
      .map((s) => s.trim().replace(/^@/, ''))
      .filter(Boolean)
      .slice(0, 10) ?? []

    // Update attempt (conditional on DRAFT so a concurrent submit cannot be applied twice)
    const submitted = await prisma.attempt.updateMany({
      where: { id: attemptId, userId: user.id, status: 'DRAFT' },
      data: {
        proofUrl,
        proofType: mimeType,
        proofMetadata: {
          originalName: file.name,
          size: buffer.length,
          mimeType,
        },
        status: 'PENDING',
      },
    })
    if (submitted.count !== 1) {
      return NextResponse.json({ error: 'Cannot upload proof for this attempt' }, { status: 409 })
    }

    if (taggedUsernames.length > 0) {
      const friends = await prisma.user.findMany({
        where: {
          username: { in: taggedUsernames },
          OR: [
            { id: { in: await getFriendIds(user.id) } },
            { isPrivate: false },
          ],
        },
        select: { id: true },
      })
      await prisma.attemptTag.createMany({
        data: friends.map((f) => ({ attemptId, taggedUserId: f.id })),
        skipDuplicates: true,
      })
      await Promise.all(
        friends.map((f) =>
          createNotification({
            userId: f.id,
            type: 'FRIEND_ACTIVITY',
            referenceType: 'ATTEMPT',
            referenceId: attemptId,
            title: 'You were tagged in a proof',
            body: `${user.username} tagged you in "${attempt.challenge.title}"`,
          })
        )
      )
    }

    const moderatorIds = await getModeratorUserIds()
    await Promise.all(
      moderatorIds.map((moderatorId) =>
        createNotification({
          userId: moderatorId,
          type: 'VERIFICATION_REQUEST',
          referenceType: 'ATTEMPT',
          referenceId: attemptId,
          title: 'Attempt needs review',
          body: `${user.username} submitted proof for "${attempt.challenge.title}"`,
        })
      )
    )

    // TODO: AI proof verification hook can be called here
    // await verifyProofWithAI(proofUrl, attempt.challengeId)

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Proof upload error:', error)
    const message =
      error instanceof Error && process.env.NODE_ENV !== 'production'
        ? error.message
        : 'Internal server error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
