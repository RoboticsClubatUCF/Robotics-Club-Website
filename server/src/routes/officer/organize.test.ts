import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../../app.js'
import { hashPassword } from '../../auth/password.js'
import { createSession } from '../../auth/session.js'
import { prisma } from '../../core/db.js'
import { env } from '../../core/env.js'
import { ProjectMemberRank, ProjectStatus, Season, UserRole } from '../../generated/prisma/enums.js'
import { clearCalendarCache } from '../../membership/semester.js'

/** The projects desk's ORGANIZE page, and the history a project's lead and officers write. */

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

const PREFIX = 'test-organize-'
const CREW = '111111111111111111'

type Person = { id: string | null; name: string; title: string | null; rank: string; listed: boolean }
type Semester = {
  projectId: string
  termYear: number
  termSeason: Season
  update: string | null
  results: string | null
  added: boolean
  splits: boolean
  source: { id: string; title: string; slug: string } | null
  people: Person[]
}
type History = { id: string; title: string; slug: string; semesters: Semester[] }
type Listed = {
  id: string
  slug: string
  title: string
  status: ProjectStatus
  hidden: boolean
  pinned: boolean
  semesters: { termYear: number; termSeason: Season }[]
}
type List = { projects: Listed[]; suggestions: string[][] }

const clear = async () => {
  await prisma.rateLimit.deleteMany({
    where: {
      OR: ['organize:', 'officer:', 'manage:', 'join:', 'account:'].map((scope) => ({ key: { startsWith: scope } })),
    },
  })
  await prisma.project.deleteMany({ where: { title: { startsWith: PREFIX } } })
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } })
}

const person = (name: string, role: UserRole = UserRole.MEMBER, extra: object = {}) =>
  prisma.user.create({
    data: {
      fullName: `Organize ${name}`,
      email: `${PREFIX}${name.toLowerCase()}@ucf.edu`,
      role,
      duesPaidThrough: new Date(2099, 11, 31),
      ...extra,
    },
  })

/** One row, a semester of a build, the way the create route writes it. */
const row = async (
  slug: string,
  title: string,
  termYear: number,
  termSeason: Season,
  extra: { members?: string[]; discordRoleId?: string } = {},
) => {
  const project = await prisma.project.create({
    data: {
      slug: `${PREFIX}${slug}`,
      title: `${PREFIX}${title}`,
      termYear,
      termSeason,
      status: ProjectStatus.IN_PROGRESS,
      discordRoleId: extra.discordRoleId ?? null,
      semesters: { create: { termYear, termSeason } },
      members: { create: (extra.members ?? []).map((userId) => ({ userId })) },
    },
  })
  return project.id
}

let officer = ''
let member = ''

const send = (method: string, path: string, body?: unknown, cookie = officer) =>
  app.request(path, {
    method,
    headers: { cookie, origin: env.SITE_URL, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const call = (method: string, path = '', body?: unknown, cookie?: string) =>
  send(method, `/api/officer/organize${path}`, body, cookie)

const ok = async <T>(response: Response | Promise<Response>, status = 200) => {
  const answer = await response
  const body: unknown = await answer.json()
  expect(answer.status, JSON.stringify(body)).toBe(status)
  return body as T
}
const refused = async (response: Response | Promise<Response>, status: number) =>
  (await ok<{ error: string }>(response, status)).error

const read = () => ok<List>(call('GET'))
const history = (id: string) => ok<History>(send('GET', `/api/projects/${id}/history`))
/** A write to a semester, which a project's lead can make as well as an officer. */
const write = (method: string, path: string, body?: unknown, cookie?: string) =>
  send(method, `/api/projects${path}`, body, cookie)
const rejoins = (projectId: string) =>
  prisma.projectRejoin.findMany({
    where: { projectId },
    select: { userId: true, discordRoleId: true },
    orderBy: { user: { fullName: 'asc' } },
  })
const find = (list: List, id: string) => list.projects.find((project) => project.id === id)
const spans = (project: { semesters: { termYear: number; termSeason: Season }[] }) =>
  project.semesters.map((semester) => `${semester.termSeason} ${semester.termYear}`)
type Page = {
  id: string
  semesters: unknown[]
  history: { current: boolean; people: unknown[] }[]
}
const publicly = (slug: string) => ok<Page>(app.request(`/api/projects/${PREFIX}${slug}`))
const merge = (ids: string[], title = `${PREFIX}Rover`, slug = `${PREFIX}rover`) =>
  call('POST', '/merge', { ids, title, slug })

const cookieFor = async (userId: string) =>
  `${env.SESSION_COOKIE_NAME}=${(await createSession(userId)).token}`

beforeEach(async () => {
  await clear()
  // The fixed term dates, rather than a request to UCF.
  clearCalendarCache()
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))

  officer = await cookieFor((await person('Officer', UserRole.OFFICER)).id)
  member = await cookieFor((await person('Member')).id)
})

afterAll(async () => {
  vi.unstubAllGlobals()
  await clear()
  await prisma.$disconnect()
})

describe('who may use it', () => {
  it('refuses everybody but officers', async () => {
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)

    expect((await app.request('/api/officer/organize')).status).toBe(401)
    expect((await call('GET', '', undefined, member)).status).toBe(403)
    expect((await call('PATCH', `/${id}`, { hidden: true }, member)).status).toBe(403)
    expect((await call('POST', `/${id}/split`, undefined, member)).status).toBe(403)
  })
})

describe('the list', () => {
  it('suggests merging rows with one name, however it was typed', async () => {
    const a = await row('tape-1', 'Tape Measure', 2001, Season.FALL)
    const b = await row('tape-2', '🌩TAPEMEASURE', 2002, Season.SPRING)
    await row('other', 'Tape Dispenser', 2002, Season.SPRING)

    const list = await read()
    const mine = list.suggestions.filter((ids) => ids.includes(a) || ids.includes(b))

    expect(mine).toHaveLength(1)
    expect(new Set(mine[0])).toEqual(new Set([a, b]))
  })

  it('suggests nothing for two rows from one semester', async () => {
    const a = await row('twin-1', 'Twin', 2001, Season.FALL)
    await row('twin-2', 'Twin', 2001, Season.FALL)

    expect((await read()).suggestions.flat()).not.toContain(a)
  })

  it('puts pinned projects first', async () => {
    const old = await row('old', 'Old', 2001, Season.SPRING)
    await row('new', 'New', 2003, Season.FALL)

    const list = await ok<List>(call('PATCH', `/${old}`, { pinned: true }))

    expect(list.projects[0]!.pinned).toBe(true)
    expect(find(list, old)!.pinned).toBe(true)
  })
})

describe('merging', () => {
  it('previews the newest row, a plain address and who would lose a Discord role', async () => {
    const [stays, leaves, unlinked] = await Promise.all([
      person('Stays', UserRole.MEMBER, { discordUsername: 'test_organize_stays' }),
      person('Leaves', UserRole.MEMBER, { discordUsername: 'test_organize_leaves' }),
      person('Unlinked'),
    ])
    const older = await row('rover-1', 'Rover', 2001, Season.FALL, {
      members: [stays.id, leaves.id, unlinked.id],
      discordRoleId: CREW,
    })
    const newer = await row('rover-2', 'Rover', 2002, Season.SPRING, {
      members: [stays.id],
      discordRoleId: CREW,
    })

    const preview = await ok<{
      title: string
      slug: string
      keeps: { id: string; term: string }
      semesters: { termYear: number; termSeason: Season }[]
      losesRole: string[]
    }>(call('POST', '/preview', { ids: [older, newer] }))

    expect(preview.keeps).toEqual({ id: newer, term: 'Spring 2002' })
    expect(preview.slug).toBe('test-organize-rover')
    expect(spans(preview)).toEqual(['SPRING 2002', 'FALL 2001'])
    expect(preview.losesRole).toEqual(['Organize Leaves'])
    // Looking changed nothing.
    expect(find(await read(), older)).toBeDefined()
  })

  it('makes one project with every semester, and splitting puts the row back', async () => {
    const somebody = await person('Somebody')
    const a = await row('rover-1', 'Rover', 2001, Season.FALL, { members: [somebody.id] })
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    const c = await row('rover-3', 'Rover', 2002, Season.FALL)

    const list = await ok<List>(merge([a, b, c], `${PREFIX}The Rover`))

    expect(find(list, a)).toBeUndefined()
    expect(find(list, c)).toMatchObject({
      title: `${PREFIX}The Rover`,
      slug: `${PREFIX}rover`,
    })
    expect(spans(find(list, c)!)).toEqual(['FALL 2002', 'SPRING 2002', 'FALL 2001'])

    const { semesters } = await history(c)
    expect(semesters.map((semester) => semester.source?.id ?? null)).toEqual([null, b, a])
    expect(semesters.map((semester) => semester.splits)).toEqual([false, true, true])
    expect(semesters[2]!.people.map((one) => one.name)).toEqual(['Organize Somebody'])

    const after = await ok<List>(call('POST', `/${a}/split`))
    // Archived, whatever it was: an old semester left running would be reset into this one.
    expect(find(after, a)).toMatchObject({
      title: `${PREFIX}Rover`,
      slug: `${PREFIX}rover-1`,
      status: ProjectStatus.ARCHIVED,
    })
    expect(spans(find(after, c)!)).toEqual(['FALL 2002', 'SPRING 2002'])
    expect(await prisma.projectMember.count({ where: { projectId: a } })).toBe(1)
  })

  it('swaps addresses with a row that has the one it wants', async () => {
    const a = await row('rover', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    const list = await ok<List>(merge([a, b]))
    expect(find(list, b)!.slug).toBe(`${PREFIX}rover`)

    // Both still find the project.
    for (const slug of ['rover', 'rover-2']) {
      expect(await publicly(slug)).toMatchObject({ id: b, slug: `${PREFIX}rover` })
    }
    const after = await ok<List>(call('POST', `/${a}/split`))
    expect(find(after, a)!.slug).toBe(`${PREFIX}rover-2`)
  })

  it('moves a merged project onto a newer semester whole, keeping its address', async () => {
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    const c = await row('rover-3', 'Rover', 2002, Season.FALL)
    await ok(merge([a, b]))

    const preview = await ok<{ slug: string }>(call('POST', '/preview', { ids: [b, c] }))
    expect(preview.slug).toBe(`${PREFIX}rover`)
    const list = await ok<List>(merge([b, c]))

    expect(spans(find(list, c)!)).toEqual(['FALL 2002', 'SPRING 2002', 'FALL 2001'])
    const rows = await prisma.project.findMany({
      where: { id: { in: [a, b] } },
      select: { mergedIntoId: true },
    })
    expect(rows).toEqual([{ mergedIntoId: c }, { mergedIntoId: c }])
    expect(await publicly('rover-1')).toMatchObject({ id: c })
  })

  it('refuses two rows from one semester, counting the ones already merged', async () => {
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    const other = await row('drone-1', 'Drone', 2001, Season.FALL)
    await ok(merge([a, b]))

    expect(await refused(call('POST', '/preview', { ids: [b, other] }), 409)).toContain('Fall 2001')
    expect(await refused(merge([b, other], undefined, `${PREFIX}drone`), 409)).toContain('Fall 2001')
    expect(find(await read(), other)).toBeDefined()
  })

  it('refuses a row that has already gone into another project', async () => {
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    const c = await row('rover-3', 'Rover', 2002, Season.FALL)
    await ok(merge([a, b]))

    expect(await refused(merge([a, c], undefined, `${PREFIX}again`), 409)).toContain('Reload')
    expect((await call('PATCH', `/${a}`, { hidden: true })).status).toBe(404)
    expect((await call('GET', `/${a}`)).status).toBe(404)
  })

  it('lets only one of two officers merging the same row win', async () => {
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    const c = await row('rover-3', 'Rover', 2002, Season.FALL)

    const answers = await Promise.all([
      merge([a, b], undefined, `${PREFIX}one`),
      merge([a, c], undefined, `${PREFIX}two`),
    ])

    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
    expect(await prisma.project.count({ where: { id: { in: [a, b, c] }, mergedIntoId: null } })).toBe(2)
  })

  it('refuses an address another project has or used to have', async () => {
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    const other = await row('taken', 'Taken', 2003, Season.FALL)
    await ok(call('PATCH', `/${other}`, { slug: `${PREFIX}moved` }))

    for (const slug of ['taken', 'moved']) {
      expect(await refused(merge([a, b], undefined, `${PREFIX}${slug}`), 409)).toContain('address')
    }
    // Its own old one it can have back.
    const back = await ok<List>(call('PATCH', `/${other}`, { slug: `${PREFIX}taken` }))
    expect(find(back, other)!.slug).toBe(`${PREFIX}taken`)
    expect(await publicly('moved')).toMatchObject({ id: other })
  })

  it('gives whoever was only on an older row two weeks to come back', async () => {
    const [older, both] = await Promise.all([person('Older'), person('Stays')])
    const a = await row('rover-1', 'Rover', 2001, Season.FALL, {
      members: [older.id, both.id],
      discordRoleId: CREW,
    })
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING, { members: [both.id] })
    await ok(merge([a, b]))

    expect(await rejoins(b)).toEqual([
      { userId: older.id, discordRoleId: CREW },
      { userId: both.id, discordRoleId: CREW },
    ])
    const asked = await ok<{ project: { id: string } }[]>(
      send('GET', '/api/me/rejoins', undefined, await cookieFor(older.id)),
    )
    expect(asked.map((one) => one.project.id)).toEqual([b])
    // Somebody still on it isn't asked.
    expect(await ok(send('GET', '/api/me/rejoins', undefined, await cookieFor(both.id)))).toEqual([])

    await ok(call('POST', `/${a}/split`))
    expect(await rejoins(b)).toEqual([])
  })

  it('takes the say over a project from whoever only led an older row', async () => {
    const [then, now] = await Promise.all([person('Then'), person('Now')])
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    const lead = ProjectMemberRank.PROJECT_LEAD
    await prisma.projectMember.createMany({
      data: [
        { projectId: a, userId: then.id, rank: lead },
        { projectId: b, userId: now.id, rank: lead },
      ],
    })
    await ok(merge([a, b]))
    const words = { update: 'Built it.', results: null }
    const put = async (userId: string) =>
      (await write('PUT', `/${a}/semesters/2001/FALL`, words, await cookieFor(userId))).status

    expect(await put(then.id)).toBe(403)
    // The old semester is this lead's to write now.
    expect(await put(now.id)).toBe(200)
    const patch = async (id: string, userId: string) =>
      (await send('PATCH', `/api/projects/${id}`, { summary: 'x' }, await cookieFor(userId))).status
    expect(await patch(b, then.id)).toBe(403)
    expect(await patch(b, now.id)).toBe(200)
    // Nobody edits the old row itself.
    expect(await patch(a, now.id)).toBe(404)
  })

  it('takes every semester when an officer deletes the project', async () => {
    const lead = await person('Lead')
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    await prisma.projectMember.create({
      data: { projectId: b, userId: lead.id, rank: ProjectMemberRank.PROJECT_LEAD },
    })
    await ok(merge([a, b]))

    expect((await send('DELETE', `/api/projects/${b}`, undefined, await cookieFor(lead.id))).status).toBe(403)
    expect((await send('DELETE', `/api/projects/${b}`)).status).toBe(200)

    expect(await prisma.project.count({ where: { id: { in: [a, b] } } })).toBe(0)
  })
})

describe('deciding', () => {
  it('archives, renames and moves a project, and the site follows', async () => {
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)

    const list = await ok<List>(
      call('PATCH', `/${id}`, {
        status: ProjectStatus.ARCHIVED,
        title: `${PREFIX}Moon Rover`,
        slug: `${PREFIX}moon`,
      }),
    )
    const after = { status: 'ARCHIVED', title: `${PREFIX}Moon Rover`, slug: `${PREFIX}moon` }
    expect(find(list, id)).toMatchObject(after)
    expect(await publicly('moon')).toMatchObject(after)
    expect(await publicly('rover-1')).toMatchObject(after)
  })

  it('hides a project from everybody but its crew and the officers', async () => {
    const crew = await person('Crew')
    const id = await row('rover-1', 'Rover', 2001, Season.FALL, { members: [crew.id] })
    await prisma.event.create({
      data: {
        slug: `${PREFIX}demo`,
        title: `${PREFIX}Demo`,
        startsAt: new Date('2001-10-01T16:00:00Z'),
        published: true,
        projectId: id,
      },
    })
    const listed = async () =>
      (await ok<{ id: string }[]>(app.request('/api/projects?limit=100'))).some((one) => one.id === id)
    const event = async () => (await app.request(`/api/events/${PREFIX}demo`)).status
    const count = async () => (await ok<{ projects: number }>(app.request('/api/stats'))).projects
    expect([await listed(), await event()]).toEqual([true, 200])
    const before = await count()

    await ok(call('PATCH', `/${id}`, { hidden: true }))

    expect([await listed(), await event(), await count()]).toEqual([false, 404, before - 1])
    expect((await app.request(`/api/projects/${PREFIX}rover-1`)).status).toBe(404)
    // Still on the officers' list, and on its crew's dashboard.
    expect(find(await read(), id)!.hidden).toBe(true)
    const mine = `/api/me/projects/${PREFIX}rover-1`
    expect((await send('GET', mine, undefined, await cookieFor(crew.id))).status).toBe(200)
    expect((await send('GET', mine)).status).toBe(200)
    expect((await send('GET', mine, undefined, member)).status).toBe(404)
    expect((await send('POST', `/api/projects/${id}/join`, undefined, member)).status).toBe(404)
  })

  it('lets a lead archive, and only an officer bring it back', async () => {
    const lead = await person('Lead')
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)
    await prisma.projectMember.create({
      data: { projectId: id, userId: lead.id, rank: ProjectMemberRank.PROJECT_LEAD },
    })
    const cookie = await cookieFor(lead.id)
    const set = async (status: ProjectStatus, by?: string) =>
      (await send('PATCH', `/api/projects/${id}`, { status }, by)).status

    expect(await set(ProjectStatus.ARCHIVED, cookie)).toBe(200)
    expect((await send('POST', `/api/projects/${id}/join`, undefined, member)).status).toBe(409)
    expect(await set(ProjectStatus.IN_PROGRESS, cookie)).toBe(403)
    expect(await set(ProjectStatus.IN_PROGRESS)).toBe(200)
  })
})

describe('the public page', () => {
  it('counts an archived project’s last semester as history, added names and all', async () => {
    const crew = await person('Crew')
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)
    await prisma.projectMember.create({
      data: { projectId: id, userId: crew.id, publiclyListed: true },
    })
    expect((await publicly('rover-1')).history[0]).toMatchObject({ current: true, people: [] })

    await ok(call('PATCH', `/${id}`, { status: ProjectStatus.ARCHIVED }))
    await ok(write('POST', `/${id}/semesters/2001/FALL/people`, { name: 'Never Signed Up' }), 201)

    expect((await publicly('rover-1')).history[0]).toMatchObject({
      current: false,
      people: [{ name: 'Organize Crew' }, { name: 'Never Signed Up' }],
    })
  })

  it('tells a project’s history, with only the names the club may print', async () => {
    const [listed, unlisted] = await Promise.all([person('Listed'), person('Unlisted')])
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    await prisma.projectMember.createMany({
      data: [
        { projectId: a, userId: listed.id, publiclyListed: true },
        { projectId: a, userId: unlisted.id },
      ],
    })
    await prisma.project.update({ where: { id: a }, data: { description: 'The first one.' } })
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    await ok(merge([a, b]))
    await ok(
      write('PUT', `/${a}/semesters/2001/FALL`, { update: 'Built it.', results: 'Third.' }),
    )

    const page = await publicly('rover')
    expect(page.semesters).toEqual([
      { termYear: 2002, termSeason: 'SPRING' },
      { termYear: 2001, termSeason: 'FALL' },
    ])
    expect(page.history[0]).toMatchObject({ current: true, people: [] })
    expect(page.history[1]).toMatchObject({
      current: false,
      update: 'Built it.',
      results: 'Third.',
      writeUp: 'The first one.',
      people: [{ name: 'Organize Listed', rank: 'MEMBER' }],
    })
    expect(JSON.stringify(page)).not.toContain('Unlisted')
  })

  it('keeps a listed name when its account goes, and no other', async () => {
    const password = 'a-long-test-password'
    const passwordHash = await hashPassword(password)
    const [listed, unlisted] = await Promise.all([
      person('Listed', UserRole.MEMBER, { passwordHash }),
      person('Unlisted', UserRole.MEMBER, { passwordHash }),
    ])
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)
    await prisma.projectMember.createMany({
      data: [
        { projectId: id, userId: listed.id, publiclyListed: true },
        { projectId: id, userId: unlisted.id },
      ],
    })

    for (const user of [listed, unlisted]) {
      const cookie = await cookieFor(user.id)
      expect((await send('DELETE', '/api/account', { password }, cookie)).status).toBe(200)
    }

    const [semester] = (await history(id)).semesters
    expect(semester!.people.map((one) => one.name)).toEqual(['Organize Listed'])
  })
})

describe('a project’s semesters', () => {
  const words = { update: 'Rebuilt the arm.', results: 'Third at the regional.' }
  const add = (id: string, termYear: number, termSeason: Season) =>
    write('POST', `/${id}/semesters`, { termYear, termSeason })

  it('adds one the site never had, edits it and removes it', async () => {
    const id = await row('rover-1', 'Rover', 2002, Season.SPRING)

    const added = await ok<History>(add(id, 2001, Season.FALL), 201)
    expect(spans(added)).toEqual(['SPRING 2002', 'FALL 2001'])
    expect(added.semesters[1]).toMatchObject({ update: null, added: true, source: null })
    const written = await ok<History>(write('PUT', `/${id}/semesters/2001/FALL`, words))
    expect(written.semesters[1]).toMatchObject(words)

    const edited = await ok<History>(
      write('PUT', `/${id}/semesters/2001/FALL`, { update: '  ', results: 'Second.' }),
    )
    expect(edited.semesters[1]).toMatchObject({ update: null, results: 'Second.' })

    const removed = await ok<History>(write('DELETE', `/${id}/semesters/2001/FALL`))
    expect(spans(removed)).toEqual(['SPRING 2002'])
  })

  it('writes to a merged row’s semester, and won’t add it twice', async () => {
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    await ok(merge([a, b]))

    const edited = await ok<History>(write('PUT', `/${a}/semesters/2001/FALL`, words))
    expect(edited.id).toBe(b)
    expect(edited.semesters[1]).toMatchObject(words)

    expect(await refused(add(b, 2001, Season.FALL), 409)).toContain('Fall 2001')
    expect((await write('PUT', `/${b}/semesters/2001/FALL`, words)).status).toBe(404)
  })

  it('keeps what was written when somebody adds the semester again', async () => {
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)
    await ok(write('PUT', `/${id}/semesters/2001/FALL`, words))

    expect(await refused(add(id, 2001, Season.FALL), 409)).toContain('Fall 2001')

    expect((await history(id)).semesters[0]).toMatchObject(words)
  })

  it('refuses a semester that hasn’t come yet, and removing the project’s own', async () => {
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)

    expect(await refused(add(id, 2099, Season.FALL), 400)).toContain('Fall 2099')
    expect((await write('DELETE', `/${id}/semesters/2001/FALL`)).status).toBe(409)
    expect((await write('DELETE', `/${id}/semesters/2001/SPRING`)).status).toBe(404)
  })

  it('adds people by name or account, once each, and takes them off', async () => {
    const [crew, past] = await Promise.all([person('Crew'), person('Past')])
    const id = await row('rover-1', 'Rover', 2001, Season.FALL, { members: [crew.id] })
    const people = `/${id}/semesters/2001/FALL/people`

    // Not while it's running, when the roster is whoever has joined.
    expect(await refused(write('POST', people, { name: 'Too Soon' }), 409)).toContain('still running')
    await ok(call('PATCH', `/${id}`, { status: ProjectStatus.ARCHIVED }))

    await ok(write('POST', people, { name: 'Never Signed Up', title: 'Wiring' }), 201)
    const added = await ok<History>(
      write('POST', people, {
        name: 'Organize Past',
        userId: past.id,
        rank: ProjectMemberRank.PROJECT_LEAD,
      }),
      201,
    )
    const names = (from: History) => from.semesters[0]!.people.map((one) => one.name)
    expect(names(added)).toEqual(['Organize Crew', 'Organize Past', 'Never Signed Up'])
    // The live roster is the manage page's, so it has no id to remove it by.
    expect(added.semesters[0]!.people[0]!.id).toBeNull()

    for (const userId of [crew.id, past.id]) {
      expect(await refused(write('POST', people, { name: 'Again', userId }), 409)).toContain('already')
    }

    const gone = added.semesters[0]!.people[2]!.id!
    expect(names(await ok<History>(write('DELETE', `${people}/${gone}`)))).toEqual([
      'Organize Crew',
      'Organize Past',
    ])
    expect((await write('DELETE', `${people}/${gone}`)).status).toBe(404)
  })

  it('keeps the name of somebody whose account goes', async () => {
    const past = await person('Past')
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)
    await ok(call('PATCH', `/${id}`, { status: ProjectStatus.ARCHIVED }))
    await ok(
      write('POST', `/${id}/semesters/2001/FALL/people`, { name: 'Organize Past', userId: past.id }),
      201,
    )

    await prisma.user.delete({ where: { id: past.id } })

    expect((await history(id)).semesters[0]!.people.map((one) => one.name)).toEqual(['Organize Past'])
  })
})
