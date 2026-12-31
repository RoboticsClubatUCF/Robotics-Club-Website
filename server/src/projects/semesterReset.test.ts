import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../app.js'
import { createSession } from '../auth/session.js'
import { prisma } from '../core/db.js'
import { env } from '../core/env.js'
import {
  MeetingRepeat,
  ProjectMemberRank,
  ProjectStatus,
  Season,
  UserRole,
} from '../generated/prisma/enums.js'
import { clearCalendarCache } from '../membership/semester.js'

/**
 * Every running project moving into a new semester.
 *
 * The reset is club-wide and takes people off rosters, so a prefix can't contain it. The clock
 * does: it's pinned to 2001 and the fixtures are older still, and a project is only due when the
 * semester it's on is before the clock's. No real one is.
 */
const CREW = '555555555555555555'

vi.mock('../discord/discord.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../discord/discord.js')>()),
  officerRoleId: null,
  memberRoleId: null,
  projectLeadRoleId: null,
  teamLeadRoleId: null,
  printCrewRoleId: null,
  roleSyncDryRun: false,
  addGuildRole: vi.fn(() => Promise.resolve({ status: 'done' as const })),
  removeGuildRole: vi.fn(() => Promise.resolve({ status: 'done' as const })),
  guildRoster: vi.fn(),
  guildMemberRoles: vi.fn(() => Promise.resolve({ status: 'unchecked' as const })),
  guildRoles: vi.fn(() => Promise.resolve({ status: 'unchecked' as const })),
  checkDiscordHandle: vi.fn(() => Promise.resolve({ status: 'unchecked' as const })),
}))

const { guildRoster, removeGuildRole } = await import('../discord/discord.js')
const { endRejoins, resetSemesters } = await import('./semesterReset.js')

const feed = (classesBegin: string, housingCloses: string, session = '1') => ({
  terms: [
    {
      events: [
        { summary: 'Classes Begin', dtstart: classesBegin, eventSession: session },
        { summary: 'On-Campus Housing Closes', dtstart: housingCloses, eventSession: session },
      ],
    },
  ],
})
const TERMS: Record<string, unknown> = {
  '2001/spring': feed('2001-01-08T08:00:00', '2001-05-04T09:00:00'),
  '2001/summer': feed('2001-05-14T08:00:00', '2001-08-03T09:00:00', 'c'),
  '2001/fall': feed('2001-08-20T08:00:00', '2001-12-12T09:00:00'),
  '2002/spring': feed('2002-01-07T08:00:00', '2002-05-02T09:00:00'),
}
const calendar = () =>
  vi.fn((input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : input.toString()
    const key = Object.keys(TERMS).find((term) => url.endsWith(term))
    return Promise.resolve(
      key
        ? new Response(JSON.stringify(TERMS[key]), { status: 200 })
        : new Response('no such term', { status: 404 }),
    )
  })

const PREFIX = 'test-reset-'
const FALL = new Date('2001-08-21T16:00:00Z')
const SUMMER = new Date('2001-05-20T16:00:00Z')
const DAY = 24 * 60 * 60 * 1000

const clearRows = async () => {
  await prisma.rateLimit.deleteMany({
    where: { OR: ['join:', 'manage:'].map((scope) => ({ key: { startsWith: scope } })) },
  })
  await prisma.project.deleteMany({ where: { slug: { startsWith: PREFIX } } })
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } })
}

const person = (name: string, extra: object = {}) =>
  prisma.user.create({
    data: {
      fullName: `Reset ${name}`,
      email: `${PREFIX}${name.toLowerCase()}@ucf.edu`,
      role: UserRole.MEMBER,
      duesPaidThrough: new Date(2099, 11, 31),
      ...extra,
    },
  })

let projectId = ''
let ids: Record<'lead' | 'team' | 'crew' | 'quiet', string>

/** A running spring project: a lead, a team lead, and two members, one of them unlisted. */
beforeEach(async () => {
  await clearRows()
  clearCalendarCache()
  vi.stubGlobal('fetch', calendar())
  vi.mocked(guildRoster).mockReset()
  vi.mocked(removeGuildRole).mockClear()

  const [lead, team, crew, quiet] = await Promise.all([
    person('Lead'),
    person('Team'),
    person('Crew', { discordId: '7100000000000000001' }),
    person('Quiet'),
  ])
  ids = { lead: lead.id, team: team.id, crew: crew.id, quiet: quiet.id }

  const project = await prisma.project.create({
    data: {
      slug: `${PREFIX}rover`,
      title: 'Reset Rover',
      termYear: 2001,
      termSeason: Season.SPRING,
      discordRoleId: CREW,
      semesters: { create: { termYear: 2001, termSeason: Season.SPRING } },
      teams: { create: { name: 'Drive' } },
      meetingRepeat: MeetingRepeat.WEEKLY,
      meetingWeekdays: [2],
      meetingStartTime: '18:00',
      meetingEndTime: '20:00',
      meetingCancellations: { create: { date: '2001-04-10' } },
    },
    select: { id: true, teams: { select: { id: true } } },
  })
  projectId = project.id
  const teamId = project.teams[0]!.id
  await prisma.projectMember.createMany({
    data: [
      { projectId, userId: ids.lead, rank: ProjectMemberRank.PROJECT_LEAD, publiclyListed: true },
      { projectId, userId: ids.team, rank: ProjectMemberRank.TEAM_LEAD, teamId, publiclyListed: true },
      { projectId, userId: ids.crew, teamId, title: 'Wiring', publiclyListed: true },
      { projectId, userId: ids.quiet },
    ],
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  clearCalendarCache()
})

afterAll(async () => {
  await clearRows()
  await prisma.$disconnect()
})

const roster = async () =>
  (
    await prisma.projectMember.findMany({
      where: { projectId },
      select: { user: { select: { fullName: true } } },
    })
  )
    .map((row) => row.user.fullName)
    .sort()
const read = () =>
  prisma.project.findUniqueOrThrow({
    where: { id: projectId },
    include: { meetingCancellations: true, rejoins: true },
  })
const cookieFor = async (userId: string) =>
  `${env.SESSION_COOKIE_NAME}=${(await createSession(userId)).token}`
const call = async (method: string, path: string, userId: string) => {
  const response = await app.request(path, {
    method,
    headers: { cookie: await cookieFor(userId), origin: env.SITE_URL },
  })
  return { status: response.status, body: (await response.json()) as unknown }
}

describe('a new semester', () => {
  it('files the roster, keeps the leads and asks everybody else back', async () => {
    expect(await resetSemesters(FALL)).toEqual({ projects: 1, cleared: 2 })

    expect(await roster()).toEqual(['Reset Lead', 'Reset Team'])
    const project = await read()
    expect([project.termYear, project.termSeason]).toEqual([2001, Season.FALL])
    expect(project.rejoins.map((row) => row.userId).sort()).toEqual([ids.crew, ids.quiet].sort())
    expect(project.rejoins[0]).toMatchObject({
      until: new Date(FALL.getTime() + 14 * DAY),
      discordRoleId: CREW,
    })

    const spring = await prisma.projectSemester.findFirstOrThrow({
      where: { projectId, termSeason: Season.SPRING },
      include: { people: { orderBy: { name: 'asc' } } },
    })
    expect(
      spring.people.map(({ name, rank, title, teamName, listed }) => [name, rank, title, teamName, listed]),
    ).toEqual([
      ['Reset Crew', 'MEMBER', 'Wiring', 'Drive', true],
      ['Reset Lead', 'PROJECT_LEAD', null, null, true],
      ['Reset Quiet', 'MEMBER', null, null, false],
      ['Reset Team', 'TEAM_LEAD', null, 'Drive', true],
    ])
    expect(await prisma.projectSemester.count({ where: { projectId } })).toBe(2)
    // Real, so nobody can press it away.
    const gone = await call('DELETE', `/api/projects/${projectId}/semesters/2001/SPRING`, ids.lead)
    expect(gone.status).toBe(409)
  })

  it('does it once, however many ticks come round', async () => {
    await Promise.all([resetSemesters(FALL), resetSemesters(FALL)])
    expect(await resetSemesters(new Date(FALL.getTime() + DAY))).toEqual({ projects: 0, cleared: 0 })

    expect(await prisma.projectSemesterPerson.count({ where: { semester: { projectId } } })).toBe(4)
    expect(await roster()).toHaveLength(2)
  })

  it('waits for the first day of term', async () => {
    // After summer ends and before fall starts, when `currentTerm` already says fall.
    const between = new Date('2001-08-10T16:00:00Z')
    expect(await resetSemesters(between)).toMatchObject({ skipped: 'between-semesters' })
    expect(await roster()).toHaveLength(4)
  })

  it('moves into summer with everybody still on it', async () => {
    expect(await resetSemesters(SUMMER)).toEqual({ projects: 1, cleared: 0 })

    expect(await roster()).toHaveLength(4)
    const project = await read()
    expect(project.termSeason).toBe(Season.SUMMER)
    expect(project.rejoins).toEqual([])

    // And fall clears the summer roster, with spring's still filed.
    expect(await resetSemesters(FALL)).toEqual({ projects: 1, cleared: 2 })
    expect(await prisma.projectSemesterPerson.count({ where: { semester: { projectId } } })).toBe(8)
  })

  it('leaves archived projects and merged rows as they are', async () => {
    await prisma.project.update({
      where: { id: projectId },
      data: { status: ProjectStatus.ARCHIVED },
    })
    const row = await prisma.project.create({
      data: { slug: `${PREFIX}row`, title: 'Row', termYear: 2000, termSeason: Season.FALL, mergedIntoId: projectId },
    })

    expect(await resetSemesters(FALL)).toEqual({ projects: 0, cleared: 0 })
    expect(await roster()).toHaveLength(4)
    expect((await prisma.project.findUniqueOrThrow({ where: { id: row.id } })).termYear).toBe(2000)
  })

  it('stands down when UCF’s dates can’t be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    clearCalendarCache()
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))

    expect(await resetSemesters(new Date('2001-10-01T16:00:00Z'))).toMatchObject({
      skipped: 'calendar-unreadable',
    })
    expect(await roster()).toHaveLength(4)
  })

  it('holds the meeting times until the lead keeps them', async () => {
    await resetSemesters(FALL)
    expect(await read()).toMatchObject({
      meetingRepeat: MeetingRepeat.WEEKLY,
      meetingsCarried: true,
      meetingCancellations: [],
    })

    expect((await call('POST', `/api/projects/${projectId}/meetings/keep`, ids.crew)).status).toBe(403)
    expect((await call('POST', `/api/projects/${projectId}/meetings/keep`, ids.lead)).status).toBe(200)
    expect((await read()).meetingsCarried).toBe(false)
  })

  it('drops a list of dates, which were the old semester’s', async () => {
    await prisma.project.update({
      where: { id: projectId },
      data: { meetingRepeat: MeetingRepeat.DATES, meetingWeekdays: [], meetingDates: ['2001-04-10'] },
    })
    await resetSemesters(FALL)
    expect(await read()).toMatchObject({ meetingRepeat: null, meetingDates: [], meetingsCarried: false })
  })
})

describe('coming back', () => {
  /** The rows the reset writes, dated so a real clock still has time on them. */
  const reset = async () => {
    await resetSemesters(FALL)
    await prisma.projectRejoin.updateMany({
      where: { projectId },
      data: { until: new Date(Date.now() + DAY) },
    })
  }

  it('asks whoever came off, and gives them their seat back', async () => {
    await reset()
    const asked = await call('GET', '/api/me/rejoins', ids.crew)
    expect(asked.body).toMatchObject([{ keepsRole: true, project: { title: 'Reset Rover' } }])
    expect((await call('GET', '/api/me/rejoins', ids.lead)).body).toEqual([])

    expect((await call('POST', `/api/projects/${projectId}/join`, ids.crew)).status).toBe(201)

    const seat = await prisma.projectMember.findUniqueOrThrow({
      where: { projectId_userId: { projectId, userId: ids.crew } },
      include: { team: true },
    })
    expect(seat).toMatchObject({ title: 'Wiring', publiclyListed: true, team: { name: 'Drive' } })
    expect((await call('GET', '/api/me/rejoins', ids.crew)).body).toEqual([])
  })

  it('doesn’t list somebody who never was, or hand back a lead', async () => {
    await prisma.projectMember.update({
      where: { projectId_userId: { projectId, userId: ids.team } },
      data: { title: 'Drive Lead' },
    })
    await reset()
    await prisma.projectMember.delete({
      where: { projectId_userId: { projectId, userId: ids.team } },
    })

    await call('POST', `/api/projects/${projectId}/join`, ids.quiet)
    await call('POST', `/api/projects/${projectId}/join`, ids.team)

    const seats = await prisma.projectMember.findMany({
      where: { projectId, userId: { in: [ids.quiet, ids.team] } },
      select: { userId: true, rank: true, title: true, publiclyListed: true },
    })
    expect(seats.find((seat) => seat.userId === ids.quiet)!.publiclyListed).toBe(false)
    expect(seats.find((seat) => seat.userId === ids.team)).toMatchObject({
      rank: ProjectMemberRank.MEMBER,
      title: null,
    })
  })

  it('takes no for an answer', async () => {
    await reset()
    expect((await call('DELETE', `/api/projects/${projectId}/rejoin`, ids.crew)).status).toBe(200)
    expect((await call('GET', '/api/me/rejoins', ids.crew)).body).toEqual([])
    expect((await read()).rejoins).toHaveLength(1)
  })

  it('drops the grace of whoever leaves or is taken off', async () => {
    await reset()
    // Both back on it with a place still held, the way a merge leaves people.
    const userIds = [ids.crew, ids.quiet]
    await prisma.projectMember.createMany({ data: userIds.map((userId) => ({ projectId, userId })) })
    expect((await read()).rejoins).toHaveLength(2)

    expect((await call('DELETE', `/api/projects/${projectId}/members/me`, ids.crew)).status).toBe(200)
    expect((await call('DELETE', `/api/projects/${projectId}/members/${ids.quiet}`, ids.lead)).status).toBe(200)
    expect((await read()).rejoins).toEqual([])
  })

  it('counts the semesters somebody was on it as theirs', async () => {
    await reset()
    expect((await call('GET', '/api/me/history', ids.crew)).body).toMatchObject([
      { termYear: 2001, termSeason: 'SPRING', title: 'Wiring', teamName: 'Drive' },
    ])
  })
})

describe('running out of time', () => {
  const LATE = new Date(FALL.getTime() + 14 * DAY)
  const guild = () =>
    vi.mocked(guildRoster).mockResolvedValue({
      status: 'ok',
      roster: { byId: new Map([['7100000000000000001', [CREW]]]), idByHandle: new Map() },
    })

  it('takes the role from whoever didn’t come back, and only then', async () => {
    await resetSemesters(FALL)
    guild()

    expect(await endRejoins(new Date(LATE.getTime() - 1))).toBe(0)
    expect(removeGuildRole).not.toHaveBeenCalled()

    expect(await endRejoins(LATE)).toBe(2)
    expect(removeGuildRole).toHaveBeenCalledTimes(1)
    expect(vi.mocked(removeGuildRole).mock.calls[0]!.slice(0, 2)).toEqual(['7100000000000000001', CREW])
    expect((await read()).rejoins).toEqual([])
  })

  it('tries again when Discord can’t be read', async () => {
    await resetSemesters(FALL)
    vi.mocked(guildRoster).mockResolvedValueOnce({ status: 'unavailable', reason: 'down' })
    expect(await endRejoins(LATE)).toBe(0)
    expect((await read()).rejoins).toHaveLength(2)

    guild()
    expect(await endRejoins(LATE)).toBe(2)
  })
})
