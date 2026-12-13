import { NextResponse } from 'next/server'
import { readJsonBody } from '@/lib/http'
import { getApiUser } from '@/lib/api-auth'
import { prisma } from '@/lib/db'
import { sendFriendRequestSchema } from '@/lib/validations'
import { createNotification } from '@/lib/notifications'

export async function POST(request: Request) {
  try {
    const user = await getApiUser(request)

    if (!user) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      )
    }

    const body = await readJsonBody(request)
    
    const validation = sendFriendRequestSchema.safeParse(body)
    if (!validation.success) {
      return NextResponse.json(
        { error: validation.error.issues[0].message },
        { status: 400 }
      )
    }

    const { username } = validation.data
    const userId = user.id

    // Find user by username
    const targetUser = await prisma.user.findUnique({
      where: { username },
    })

    if (!targetUser) {
      return NextResponse.json(
        { error: 'User not found' },
        { status: 404 }
      )
    }

    if (targetUser.id === userId) {
      return NextResponse.json(
        { error: 'Cannot send friend request to yourself' },
        { status: 400 }
      )
    }

    // Check if friendship already exists
    const existing = await prisma.friendship.findFirst({
      where: {
        OR: [
          { requesterId: userId, addresseeId: targetUser.id },
          { requesterId: targetUser.id, addresseeId: userId },
        ],
      },
    })

    if (existing) {
      if (existing.status === 'ACCEPTED') {
        return NextResponse.json(
          { error: 'Already friends' },
          { status: 400 }
        )
      }
      if (existing.status === 'PENDING') {
        return NextResponse.json(
          { error: 'Friend request already sent' },
          { status: 400 }
        )
      }
    }

    // A previously declined request can be re-sent by the original requester
    // (re-using the row avoids a unique-constraint 500).
    if (existing?.status === 'DECLINED' && existing.requesterId === userId) {
      await prisma.friendship.update({ where: { id: existing.id }, data: { status: 'PENDING' } })
      await createNotification({
        userId: targetUser.id,
        type: 'FRIEND_REQUEST',
        referenceType: 'FRIENDSHIP',
        referenceId: existing.id,
        title: 'New friend request',
        body: `${user.username} sent you a friend request`,
      })
      return NextResponse.json({ success: true }, { status: 201 })
    }
    if (existing?.status === 'DECLINED') {
      // We declined their earlier request; replace that row with a request in our direction.
      await prisma.friendship.delete({ where: { id: existing.id } })
    }

    // Create friend request
    const friendship = await prisma.friendship.create({
      data: {
        requesterId: userId,
        addresseeId: targetUser.id,
        status: 'PENDING',
      },
    })

    // Notify target user
    await createNotification({
      userId: targetUser.id,
      type: 'FRIEND_REQUEST',
      referenceType: 'FRIENDSHIP',
      referenceId: friendship.id,
      title: 'New friend request',
      body: `${user.username} sent you a friend request`,
    })

    return NextResponse.json({ success: true }, { status: 201 })
  } catch (error) {
    console.error('Friend request error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
