import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getApiUser } from '@/lib/api-auth'
import { createTeam, getUserTeams } from '@/lib/teams'

const createTeamSchema = z.object({
  name: z.string().trim().min(1, 'Team name required').max(80),
  description: z.string().trim().max(300).optional(),
})

export async function GET(request: Request) {
  const user = await getApiUser(request)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const teams = await getUserTeams(user.id)
  return NextResponse.json({ teams })
}

export async function POST(request: Request) {
  const user = await getApiUser(request)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = createTeamSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }

  const team = await createTeam(user.id, parsed.data.name, parsed.data.description)
  return NextResponse.json({ team }, { status: 201 })
}
