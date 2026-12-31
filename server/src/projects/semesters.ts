import { HTTPException } from 'hono/http-exception'
import { prisma } from '../core/db.js'
import type { Prisma } from '../generated/prisma/client.js'
import { ProjectMemberRank, ProjectStatus, type Season } from '../generated/prisma/enums.js'
import { SEASONS } from '../membership/semester.js'

/**
 * A project's semesters and who was on each.
 *
 * A project is one row plus the older rows merged into it, and each row carries the roster of its
 * own term as `ProjectMember`. Everything else, the semesters the reset has filed and the ones
 * somebody added, is a `ProjectSemester` with its people. Reading a history is reading all of it.
 */

export interface SemesterTerm {
  termYear: number
  termSeason: Season
}

const SEASON_NAME: Record<Season, string> = { SPRING: 'Spring', SUMMER: 'Summer', FALL: 'Fall' }

export const termName = (term: SemesterTerm) =>
  `${SEASON_NAME[term.termSeason]} ${String(term.termYear)}`

/** A term as a number that sorts by date. */
export const termOrder = (term: SemesterTerm) =>
  term.termYear * SEASONS.length + SEASONS.indexOf(term.termSeason)

export const newestFirst = (a: SemesterTerm, b: SemesterTerm) => termOrder(b) - termOrder(a)

const terms = { select: { termYear: true, termSeason: true } } as const

/** The semesters of a project and of every row merged into it. Spread into a project select. */
export const familyTerms = {
  semesters: terms,
  mergedFrom: { select: { semesters: terms } },
} as const

export const semestersOf = (row: {
  semesters: SemesterTerm[]
  mergedFrom: { semesters: SemesterTerm[] }[]
}): SemesterTerm[] =>
  [...row.semesters, ...row.mergedFrom.flatMap((merged) => merged.semesters)].sort(newestFirst)

const historyRow = {
  id: true,
  slug: true,
  title: true,
  status: true,
  termYear: true,
  termSeason: true,
  semesters: {
    select: {
      projectId: true,
      termYear: true,
      termSeason: true,
      added: true,
      update: true,
      results: true,
      people: {
        orderBy: [{ rank: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          title: true,
          rank: true,
          teamName: true,
          listed: true,
        },
      },
    },
  },
  members: {
    orderBy: [{ rank: 'asc' }, { user: { fullName: 'asc' } }],
    select: {
      rank: true,
      title: true,
      publiclyListed: true,
      team: { select: { name: true } },
      user: { select: { fullName: true } },
    },
  },
} as const satisfies Prisma.ProjectSelect

/** One project's semesters, newest first, with everybody on each. For its lead and officers. */
export async function readHistory(id: string) {
  const project = await prisma.project.findFirst({
    where: { id, mergedIntoId: null },
    select: { ...historyRow, mergedFrom: { select: historyRow } },
  })
  if (!project) throw new HTTPException(404, { message: 'No such project' })

  const { mergedFrom, ...own } = project

  return {
    id: own.id,
    title: own.title,
    slug: own.slug,
    semesters: [own, ...mergedFrom]
      .flatMap((from) =>
        from.semesters.map(({ people, ...semester }) => {
          // The semester the row is on: its roster is the row's members.
          const latest = termOrder(semester) === termOrder(from)
          return {
            ...semester,
            /** The row it came with, for one a merge brought in. */
            source: from.id === own.id ? null : { id: from.id, title: from.title, slug: from.slug },
            /** Whether it's still going, so its people are whoever is on the project. */
            current: from.id === own.id && latest && own.status === ProjectStatus.IN_PROGRESS,
            /** Whether the row can be split out from here: once a row, on its latest semester. */
            splits: from.id !== own.id && latest,
            people: [
              ...(latest
                ? from.members.map((member) => ({
                    id: null,
                    name: member.user.fullName,
                    title: member.title,
                    rank: member.rank,
                    teamName: member.team?.name ?? null,
                    listed: member.publiclyListed,
                  }))
                : []),
              ...people,
            ],
          }
        }),
      )
      .sort(newestFirst),
  }
}

export interface PastSeat extends SemesterTerm {
  project: { id: string; slug: string; title: string; hidden: boolean }
  rank: ProjectMemberRank
  title: string | null
  teamName: string | null
  listed: boolean
}

const seatProject = {
  id: true,
  slug: true,
  title: true,
  hidden: true,
  status: true,
  termYear: true,
  termSeason: true,
} as const

/**
 * Every semester somebody was on a project, newest first, leaving out the one they're on now.
 * With `projectId`, only that project's.
 */
export async function pastSeats(userId: string, projectId?: string): Promise<PastSeat[]> {
  const ofProject = projectId ? { OR: [{ id: projectId }, { mergedIntoId: projectId }] } : {}

  const [rows, people] = await Promise.all([
    prisma.projectMember.findMany({
      where: { userId, project: ofProject },
      select: {
        rank: true,
        title: true,
        publiclyListed: true,
        team: { select: { name: true } },
        project: { select: { ...seatProject, mergedInto: { select: seatProject } } },
      },
    }),
    prisma.projectSemesterPerson.findMany({
      where: { userId, semester: { project: ofProject } },
      select: {
        rank: true,
        title: true,
        teamName: true,
        listed: true,
        semester: {
          select: {
            termYear: true,
            termSeason: true,
            project: { select: { ...seatProject, mergedInto: { select: seatProject } } },
          },
        },
      },
    }),
  ])

  const named = ({ id, slug, title, hidden }: (typeof rows)[number]['project']) => ({
    id,
    slug,
    title,
    hidden,
  })

  return [
    ...rows
      // A row nothing was merged over, still running, is what they're on now.
      .filter(({ project }) => project.mergedInto !== null || project.status !== ProjectStatus.IN_PROGRESS)
      .map(({ project, team, publiclyListed, ...seat }) => ({
        ...seat,
        teamName: team?.name ?? null,
        listed: publiclyListed,
        termYear: project.termYear,
        termSeason: project.termSeason,
        project: project.mergedInto ? { ...named({ ...project, ...project.mergedInto }) } : named(project),
      })),
    ...people.map(({ semester, ...seat }) => ({
      ...seat,
      termYear: semester.termYear,
      termSeason: semester.termSeason,
      project: semester.project.mergedInto
        ? named({ ...semester.project, ...semester.project.mergedInto })
        : named(semester.project),
    })),
  ].sort(newestFirst)
}

/**
 * What somebody rejoining gets back: the team, title and public listing they last had on the
 * project. Never the rank. A title from when they led something may claim a lead they no longer
 * hold, so it only comes back to somebody who was a member.
 */
export async function returningSeat(userId: string, projectId: string) {
  const [last] = await pastSeats(userId, projectId)
  if (!last) return {}

  const team = last.teamName
    ? await prisma.team.findUnique({
        where: { projectId_name: { projectId, name: last.teamName } },
        select: { id: true },
      })
    : null

  return {
    publiclyListed: last.listed,
    title: last.rank === ProjectMemberRank.MEMBER ? last.title : null,
    teamId: team?.id ?? null,
  }
}

/**
 * Files a row's roster under its own semester, for when the roster is about to change hands.
 * Somebody already added there by hand keeps the entry they have.
 */
export async function fileRoster(
  tx: Prisma.TransactionClient,
  project: { id: string } & SemesterTerm,
) {
  const { id, termYear, termSeason } = project
  const semester = await tx.projectSemester.upsert({
    where: { projectId_termYear_termSeason: { projectId: id, termYear, termSeason } },
    create: { projectId: id, termYear, termSeason },
    update: {},
    select: { id: true },
  })
  const members = await tx.projectMember.findMany({
    where: { projectId: id },
    select: {
      userId: true,
      rank: true,
      title: true,
      publiclyListed: true,
      team: { select: { name: true } },
      user: { select: { fullName: true } },
    },
  })

  await tx.projectSemesterPerson.createMany({
    data: members.map((member) => ({
      semesterId: semester.id,
      userId: member.userId,
      name: member.user.fullName,
      title: member.title,
      rank: member.rank,
      teamName: member.team?.name ?? null,
      listed: member.publiclyListed,
    })),
    skipDuplicates: true,
  })

  return members
}
