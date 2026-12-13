import { NextResponse } from 'next/server'
import { getApiUser } from '@/lib/api-auth'
import { z } from 'zod'
import { prisma } from '@/lib/db'

const registerDeviceSchema = z.object({
  token: z.string().min(1).max(255),
  platform: z.enum(['ios', 'android', 'web']),
})
const removeDeviceSchema = z.object({ token: z.string().min(1).max(255) })

export async function POST(request: Request) {
  const user = await getApiUser(request)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = registerDeviceSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'token and platform required' }, { status: 400 })
  }
  const { token, platform } = parsed.data

  await prisma.deviceToken.upsert({
    where: { token },
    create: { userId: user.id, token, platform },
    update: { userId: user.id, platform },
  })

  return NextResponse.json({ success: true })
}

export async function DELETE(request: Request) {
  const user = await getApiUser(request)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = removeDeviceSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'token required' }, { status: 400 })
  const { token } = parsed.data

  await prisma.deviceToken.deleteMany({ where: { userId: user.id, token } })
  return NextResponse.json({ success: true })
}
