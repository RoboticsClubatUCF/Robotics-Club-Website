import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../../app.js'
import { createSession } from '../../auth/session.js'
import { prisma } from '../../core/db.js'
import { env } from '../../core/env.js'
import { ProjectMemberRank, ProjectStatus, Season, UserRole } from '../../generated/prisma/enums.js'
import { clearCalendarCache } from '../../membership/semester.js'

/** The projects desk's ORGANIZE page. */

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
  recorded: boolean
  source: { id: string; title: string; slug: string } | null
  people: Person[]
}
type History = { id: string; title: string; slug: string; semesters: Semester[] }
type Listed = {
  id: string
  slug: string
  title: string
  newSlug: string | null
  archived: boolean | null
  hidden: boolean
  pinned: boolean
  semesters: { termYear: number; termSeason: Season }[]
}
type List = { projects: Listed[]; suggestions: string[][] }

const clear = async () => {
  await prisma.rateLimit.deleteMany({
    where: {
      OR: ['organize:', 'officer:', 'manage:'].map((scope) => ({ key: { startsWith: scope } })),
    },
  })
  await prisma.project.deleteMany({ where: { slug: { startsWith: PREFIX } } })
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
const history = (id: string) => ok<History>(call('GET', `/${id}`))
const find = (list: List, id: string) => list.projects.find((project) => project.id === id)
const spans = (project: { semesters: { termYear: number; termSeason: Season }[] }) =>
  project.semesters.map((semester) => `${semester.termSeason} ${semester.termYear}`)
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
      slug: `${PREFIX}rover-3`,
      newSlug: `${PREFIX}rover`,
    })
    expect(spans(find(list, c)!)).toEqual(['FALL 2002', 'SPRING 2002', 'FALL 2001'])

    const { semesters } = await history(c)
    expect(semesters.map((semester) => semester.source?.id ?? null)).toEqual([null, b, a])
    expect(semesters[2]!.people.map((one) => one.name)).toEqual(['Organize Somebody'])

    const after = await ok<List>(call('POST', `/${a}/split`))
    expect(find(after, a)).toMatchObject({ title: `${PREFIX}Rover`, slug: `${PREFIX}rover-1` })
    expect(spans(find(after, c)!)).toEqual(['FALL 2002', 'SPRING 2002'])
    expect(await prisma.projectMember.count({ where: { projectId: a } })).toBe(1)
  })

  it('gives a split row its address back', async () => {
    const a = await row('rover', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    await ok(merge([a, b]))

    const list = await ok<List>(call('POST', `/${a}/split`))

    expect(find(list, a)!.slug).toBe(`${PREFIX}rover`)
    expect(find(list, b)!.newSlug).toBeNull()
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
      select: { mergedIntoId: true, newSlug: true },
    })
    expect(rows).toEqual([
      { mergedIntoId: c, newSlug: null },
      { mergedIntoId: c, newSlug: null },
    ])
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

  it('refuses an address another project has, and holds the one it was given', async () => {
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    const other = await row('taken', 'Taken', 2003, Season.FALL)

    expect(await refused(merge([a, b], undefined, `${PREFIX}taken`), 409)).toContain('address')
    await ok(merge([a, b]))

    // Nobody can start a project on it before the merged one moves in.
    const copy = await send('POST', `/api/officer/projects/${other}/duplicate`, {
      slug: `${PREFIX}rover`,
    })
    expect(copy.status).toBe(409)
  })

  it('gives the older semesters back when the project is deleted', async () => {
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    await ok(merge([a, b]))

    expect((await send('DELETE', `/api/projects/${b}`)).status).toBe(200)

    expect(find(await read(), a)).toMatchObject({ title: `${PREFIX}Rover` })
  })
})

describe('deciding', () => {
  it('archives, hides and renames, and follows the row when the name is put back', async () => {
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)
    expect(find(await read(), id)!.archived).toBeNull()

    const list = await ok<List>(
      call('PATCH', `/${id}`, {
        archived: true,
        hidden: true,
        title: `${PREFIX}Moon Rover`,
        slug: `${PREFIX}moon`,
      }),
    )
    expect(find(list, id)).toMatchObject({
      archived: true,
      hidden: true,
      title: `${PREFIX}Moon Rover`,
      newSlug: `${PREFIX}moon`,
    })

    const back = await ok<List>(
      call('PATCH', `/${id}`, {
        archived: false,
        title: `${PREFIX}Rover`,
        slug: `${PREFIX}rover-1`,
      }),
    )
    expect(find(back, id)).toMatchObject({ archived: false, title: `${PREFIX}Rover`, newSlug: null })
    expect(await prisma.project.findUnique({ where: { id }, select: { newTitle: true } })).toEqual({
      newTitle: null,
    })
  })

  it('changes nothing the public site reads', async () => {
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    const publicly = async () => ({
      list: ((await (await app.request('/api/projects?limit=100')).json()) as { id: string }[]).filter(
        (project) => [a, b].includes(project.id),
      ),
      pages: await Promise.all(
        ['rover-1', 'rover-2'].map(async (slug) =>
          (await app.request(`/api/projects/${PREFIX}${slug}`)).json(),
        ),
      ),
      stats: await (await app.request('/api/stats')).json(),
    })
    const before = await publicly()

    await ok(merge([a, b], `${PREFIX}Renamed`))
    await ok(call('PATCH', `/${b}`, { archived: true, hidden: true, pinned: true }))
    await ok(call('POST', `/${b}/semesters`, { termYear: 2000, termSeason: Season.FALL }), 201)

    expect(await publicly()).toEqual(before)
    expect(before.list).toHaveLength(2)
  })
})

describe('a project’s semesters', () => {
  const words = { update: 'Rebuilt the arm.', results: 'Third at the regional.' }
  const add = (id: string, termYear: number, termSeason: Season) =>
    call('POST', `/${id}/semesters`, { termYear, termSeason })

  it('adds one the site never had, edits it and removes it', async () => {
    const id = await row('rover-1', 'Rover', 2002, Season.SPRING)

    const added = await ok<History>(add(id, 2001, Season.FALL), 201)
    expect(spans(added)).toEqual(['SPRING 2002', 'FALL 2001'])
    expect(added.semesters[1]).toMatchObject({ update: null, recorded: false, source: null })
    const written = await ok<History>(call('PUT', `/${id}/semesters/2001/FALL`, words))
    expect(written.semesters[1]).toMatchObject(words)

    const edited = await ok<History>(
      call('PUT', `/${id}/semesters/2001/FALL`, { update: '  ', results: 'Second.' }),
    )
    expect(edited.semesters[1]).toMatchObject({ update: null, results: 'Second.' })

    const removed = await ok<History>(call('DELETE', `/${id}/semesters/2001/FALL`))
    expect(spans(removed)).toEqual(['SPRING 2002'])
  })

  it('writes to a merged row’s semester, and won’t add it twice', async () => {
    const a = await row('rover-1', 'Rover', 2001, Season.FALL)
    const b = await row('rover-2', 'Rover', 2002, Season.SPRING)
    await ok(merge([a, b]))

    const edited = await ok<History>(call('PUT', `/${a}/semesters/2001/FALL`, words))
    expect(edited.id).toBe(b)
    expect(edited.semesters[1]).toMatchObject(words)

    expect(await refused(add(b, 2001, Season.FALL), 409)).toContain('Fall 2001')
    expect((await call('PUT', `/${b}/semesters/2001/FALL`, words)).status).toBe(404)
  })

  it('keeps what was written when somebody adds the semester again', async () => {
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)
    await ok(call('PUT', `/${id}/semesters/2001/FALL`, words))

    expect(await refused(add(id, 2001, Season.FALL), 409)).toContain('Fall 2001')

    expect((await history(id)).semesters[0]).toMatchObject(words)
  })

  it('refuses a semester that hasn’t come yet, and removing the project’s own', async () => {
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)

    expect(await refused(add(id, 2099, Season.FALL), 400)).toContain('Fall 2099')
    expect((await call('DELETE', `/${id}/semesters/2001/FALL`)).status).toBe(409)
    expect((await call('DELETE', `/${id}/semesters/2001/SPRING`)).status).toBe(404)
  })

  it('adds people by name or account, once each, and takes them off', async () => {
    const [crew, past] = await Promise.all([person('Crew'), person('Past')])
    const id = await row('rover-1', 'Rover', 2001, Season.FALL, { members: [crew.id] })
    const people = `/${id}/semesters/2001/FALL/people`

    await ok(call('POST', people, { name: 'Never Signed Up', title: 'Wiring' }), 201)
    const added = await ok<History>(
      call('POST', people, {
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
      expect(await refused(call('POST', people, { name: 'Again', userId }), 409)).toContain('already')
    }

    const gone = added.semesters[0]!.people[2]!.id!
    expect(names(await ok<History>(call('DELETE', `${people}/${gone}`)))).toEqual([
      'Organize Crew',
      'Organize Past',
    ])
    expect((await call('DELETE', `${people}/${gone}`)).status).toBe(404)
  })

  it('keeps the name of somebody whose account goes', async () => {
    const past = await person('Past')
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)
    await ok(
      call('POST', `/${id}/semesters/2001/FALL/people`, { name: 'Organize Past', userId: past.id }),
      201,
    )

    await prisma.user.delete({ where: { id: past.id } })

    expect((await history(id)).semesters[0]!.people.map((one) => one.name)).toEqual(['Organize Past'])
  })
})

describe('the other project routes', () => {
  it('gives a copied project its semester and marks it running', async () => {
    const source = await row('rover-1', 'Rover', 2001, Season.FALL)
    const copy = await ok<{ id: string }>(
      send('POST', `/api/officer/projects/${source}/duplicate`, {
        slug: `${PREFIX}copy`,
        termYear: 2002,
        termSeason: Season.SPRING,
      }),
      201,
    )

    const listed = find(await read(), copy.id)!
    expect(listed.archived).toBe(false)
    expect(spans(listed)).toEqual(['SPRING 2002'])
  })

  it('keeps the old semester when a project is rolled into a new one', async () => {
    const id = await row('rover-1', 'Rover', 2001, Season.FALL)

    await ok(send('PATCH', `/api/projects/${id}`, { termYear: 2002, termSeason: Season.SPRING }))

    expect(spans(find(await read(), id)!)).toEqual(['SPRING 2002', 'FALL 2001'])
  })
})
