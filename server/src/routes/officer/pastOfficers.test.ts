import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../../app.js'
import { prisma } from '../../core/db.js'
import { env } from '../../core/env.js'
import { UserRole } from '../../generated/prisma/enums.js'
import { createSession } from '../../auth/session.js'

/** Editing the past officers list on `/officers`. */

// Shares the officer router's app with routes that push roles, and the dev `.env` carries a
// live bot token.
vi.mock('../../discord/discord.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../discord/discord.js')>()),
  officerRoleId: null,
  memberRoleId: null,
  projectLeadRoleId: null,
  teamLeadRoleId: null,
  printCrewRoleId: null,
  addGuildRole: vi.fn(() => Promise.resolve({ status: 'done' as const })),
  removeGuildRole: vi.fn(() => Promise.resolve({ status: 'done' as const })),
  guildRoster: vi.fn(() => Promise.resolve({ status: 'unchecked' as const })),
  guildRoles: vi.fn(() => Promise.resolve({ status: 'unchecked' as const })),
}))

const PREFIX = 'test-past-officers-'
const email = (name: string) => `${PREFIX}${name}@ucf.edu`
/** Terms named off the prefix, with a year far in the past so they sort last on the list. */
const TERM = `1901–1902 ${PREFIX}a`
const OTHER = `1900–1901 ${PREFIX}b`

type Row = {
  id: string
  term: string
  position: string
  fullName: string
  photoUrl: string | null
  user: { id: string; fullName: string; photoUrl: string | null } | null
}
type List = { officers: Row[]; seats: string[] }

const clearRows = async () => {
  await prisma.rateLimit.deleteMany({ where: { key: { startsWith: 'officer:' } } })
  await prisma.pastOfficer.deleteMany({
    where: { term: { contains: PREFIX, mode: 'insensitive' } },
  })
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } })
}

async function cookieFor(userId: string): Promise<string> {
  const { token } = await createSession(userId)
  return `${env.SESSION_COOKIE_NAME}=${token}`
}

const send = (method: string, path: string, cookie: string, body?: unknown) =>
  app.request(`/api/officer/past-officers${path}`, {
    method,
    headers: { cookie, origin: env.SITE_URL, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

const mine = (list: List) => list.officers.filter((row) => row.term.includes(PREFIX))
const names = (list: List, term = TERM) =>
  mine(list)
    .filter((row) => row.term === term)
    .map((row) => row.fullName)

let officerCookie = ''
let memberCookie = ''
let memberId = ''

const add = async (fullName: string, term = TERM, extra: object = {}) => {
  const response = await send('POST', '', officerCookie, {
    term,
    position: 'President',
    fullName,
    ...extra,
  })
  expect(response.status).toBe(201)
  return (await response.json()) as List
}

const idOf = (list: List, fullName: string) =>
  mine(list).find((row) => row.fullName === fullName)!.id

beforeEach(async () => {
  await clearRows()

  const [officer, member] = await Promise.all([
    prisma.user.create({
      data: {
        fullName: 'Past Officer Desk',
        email: email('officer'),
        role: UserRole.OFFICER,
        duesPaidThrough: new Date(2099, 11, 31),
      },
    }),
    prisma.user.create({
      data: {
        fullName: 'Past Member',
        email: email('member'),
        role: UserRole.MEMBER,
        duesPaidThrough: new Date(2099, 11, 31),
      },
    }),
  ])
  officerCookie = await cookieFor(officer.id)
  memberCookie = await cookieFor(member.id)
  memberId = member.id
})

afterAll(async () => {
  await clearRows()
  await prisma.$disconnect()
})

describe('/api/officer/past-officers', () => {
  it('is for officers only', async () => {
    expect((await send('GET', '', memberCookie)).status).toBe(403)
    expect(
      (await send('POST', '', memberCookie, { term: TERM, position: 'X', fullName: 'Y' }))
        .status,
    ).toBe(403)
  })

  it('adds people to the end of their term, and offers the board seats as positions', async () => {
    await add('First')
    const list = await add('Second')

    expect(names(list)).toEqual(['First', 'Second'])
    expect(list.seats).toContain('President')
  })

  it('files a term typed in another case under the existing spelling', async () => {
    await add('First')
    const list = await add('Second', TERM.toUpperCase())

    expect(names(list)).toEqual(['First', 'Second'])
  })

  it('refuses blank fields and tidies spaces', async () => {
    const blank = await send('POST', '', officerCookie, {
      term: ' ',
      position: 'P',
      fullName: 'N',
    })
    expect(blank.status).toBe(400)

    const list = await add('  Spaced   Name ', TERM, { position: ' Vice   President ' })
    const row = mine(list)[0]!
    expect(row.fullName).toBe('Spaced Name')
    expect(row.position).toBe('Vice President')
  })

  it('links an account, and refuses one that does not exist', async () => {
    const missing = await send('POST', '', officerCookie, {
      term: TERM,
      position: 'P',
      fullName: 'N',
      userId: '00000000-0000-0000-0000-000000000000',
    })
    expect(missing.status).toBe(404)

    const list = await add('Linked', TERM, { userId: memberId })
    expect(mine(list)[0]!.user?.id).toBe(memberId)

    const unlinked = (await (
      await send('PATCH', `/${idOf(list, 'Linked')}`, officerCookie, { userId: null })
    ).json()) as List
    expect(mine(unlinked)[0]!.user).toBeNull()
  })

  it('edits a row, and moving it to another term puts it at the end there', async () => {
    await add('Stays', OTHER)
    const list = await add('Moves')

    const edited = (await (
      await send('PATCH', `/${idOf(list, 'Moves')}`, officerCookie, {
        term: OTHER,
        position: 'Treasurer',
      })
    ).json()) as List

    expect(names(edited, OTHER)).toEqual(['Stays', 'Moves'])
    expect(names(edited, TERM)).toEqual([])
    expect(mine(edited).find((row) => row.fullName === 'Moves')!.position).toBe(
      'Treasurer',
    )
  })

  it('moves a row up and down inside its term, and stops at the ends', async () => {
    await add('A')
    await add('B')
    const list = await add('C')

    const up = (await (
      await send('POST', `/${idOf(list, 'C')}/move`, officerCookie, { direction: 'up' })
    ).json()) as List
    expect(names(up)).toEqual(['A', 'C', 'B'])

    const stuck = (await (
      await send('POST', `/${idOf(list, 'A')}/move`, officerCookie, { direction: 'up' })
    ).json()) as List
    expect(names(stuck)).toEqual(['A', 'C', 'B'])
  })

  it('renames a term on every row, merging into one that already exists', async () => {
    await add('Old one', OTHER)
    await add('A')
    await add('B')

    const response = await send('PATCH', '/terms', officerCookie, {
      from: TERM,
      to: OTHER,
    })
    const list = (await response.json()) as List

    expect(response.status).toBe(200)
    expect(names(list, OTHER)).toEqual(['Old one', 'A', 'B'])
    expect(names(list, TERM)).toEqual([])
  })

  it('404s renaming a term nobody is in', async () => {
    const response = await send('PATCH', '/terms', officerCookie, {
      from: TERM,
      to: OTHER,
    })
    expect(response.status).toBe(404)
  })

  it('deletes a row', async () => {
    await add('Keep')
    const list = await add('Drop')

    const after = (await (
      await send('DELETE', `/${idOf(list, 'Drop')}`, officerCookie)
    ).json()) as List
    expect(names(after)).toEqual(['Keep'])
    expect((await send('DELETE', `/${idOf(list, 'Drop')}`, officerCookie)).status).toBe(
      404,
    )
  })

  it('files a linked account under ALUMNI on /members', async () => {
    await prisma.user.update({
      where: { id: memberId },
      data: { slug: `${PREFIX}member` },
    })
    await add('Past Member', TERM, { userId: memberId })

    const alumni = (await (
      await app.request('/api/members?status=alumni&limit=1000')
    ).json()) as {
      id: string
      officerAlumnus: boolean
    }[]
    expect(alumni.find((row) => row.id === memberId)?.officerAlumnus).toBe(true)
  })
})
