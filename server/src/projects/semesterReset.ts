import { prisma } from '../core/db.js'
import { syncUsersRoles } from '../discord/discordRoles.js'
import {
  MeetingRepeat,
  ProjectMemberRank,
  ProjectStatus,
  Season,
} from '../generated/prisma/enums.js'
import { currentTerm, type Term } from '../membership/semester.js'
import { NO_SCHEDULE, scheduleUpdate } from './projectMeeting.js'
import { fileRoster, termOrder } from './semesters.js'

/**
 * Moving every running project into a new semester.
 *
 * On the first day of a term the old roster is filed in the project's history and everybody but
 * the project's leads comes off it. They have two weeks to say they're back, and keep the crew's
 * Discord role until then. Summer moves the projects on without clearing anybody, the way dues
 * skip it, so spring's crew carries through to fall.
 *
 * Runs on the ten-minute tick. A project says which semester it's on, so a tick that finds it
 * already there does nothing, and one the server was down for is made up by the next.
 */

const REJOIN_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000

/** Two weeks from now, or from the start of a term that hasn't begun. */
export const rejoinUntil = (term: Pick<Term, 'startsAt'>, now: Date) =>
  new Date(Math.max(now.getTime(), term.startsAt.getTime()) + REJOIN_DAYS * DAY_MS)

export interface ResetReport {
  projects: number
  cleared: number
  skipped?: 'between-semesters' | 'calendar-unreadable'
}

export async function resetSemesters(now: Date = new Date()): Promise<ResetReport> {
  const term = await currentTerm(now)

  // Between terms `currentTerm` names the next one, and the last crew is still the crew.
  if (now < term.startsAt) return { projects: 0, cleared: 0, skipped: 'between-semesters' }

  const next = { termYear: term.year, termSeason: term.season }
  const running = await prisma.project.findMany({
    where: { status: ProjectStatus.IN_PROGRESS, mergedIntoId: null, NOT: next },
    select: { id: true, termYear: true, termSeason: true },
  })
  const due = running.filter((project) => termOrder(project) < termOrder(next))
  if (due.length === 0) return { projects: 0, cleared: 0 }

  // A guessed start date could clear every roster in the club a week early.
  if (!term.fromCalendar && !term.overridden) {
    console.warn(
      'semester reset: standing down — calendar.ucf.edu could not be read, and a fallback date is not good enough to clear a roster on',
    )
    return { projects: 0, cleared: 0, skipped: 'calendar-unreadable' }
  }

  const report = { projects: 0, cleared: 0 }
  for (const { id } of due) {
    // One at a time and each on its own, so a project that fails leaves the rest done.
    try {
      const cleared = await resetProject(id, term, now)
      if (cleared === null) continue
      report.projects++
      report.cleared += cleared
    } catch (error) {
      console.error(`semester reset: ${id} failed`, error)
    }
  }
  return report
}

/** How many people came off the roster, or null if somebody else got to the project first. */
async function resetProject(id: string, term: Term, now: Date): Promise<number | null> {
  const next = { termYear: term.year, termSeason: term.season }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM projects WHERE id = ${id} FOR UPDATE`
    const project = await tx.project.findUnique({ where: { id } })
    if (
      !project ||
      project.mergedIntoId !== null ||
      project.status !== ProjectStatus.IN_PROGRESS ||
      termOrder(project) >= termOrder(next)
    ) {
      return null
    }

    const roster = await fileRoster(tx, project)

    const leaving =
      term.season === Season.SUMMER
        ? []
        : roster.filter((member) => member.rank === ProjectMemberRank.MEMBER)

    if (leaving.length > 0) {
      const userId = { in: leaving.map((member) => member.userId) }
      await tx.projectMember.deleteMany({ where: { projectId: id, userId } })
      await tx.projectRejoin.deleteMany({ where: { projectId: id, userId } })
      await tx.projectRejoin.createMany({
        data: leaving.map((member) => ({
          projectId: id,
          userId: member.userId,
          until: rejoinUntil(term, now),
          discordRoleId: project.discordRoleId,
        })),
      })
    }

    // Dates picked for the old term are over, and so is any meeting called off in it. A pattern
    // stays, unconfirmed.
    const dated = project.meetingRepeat === MeetingRepeat.DATES
    await tx.projectMeetingCancellation.deleteMany({ where: { projectId: id } })
    await tx.project.update({
      where: { id },
      data: {
        ...next,
        ...(dated ? scheduleUpdate(NO_SCHEDULE) : {}),
        meetingsCarried: project.meetingRepeat !== null && !dated,
        semesters: {
          connectOrCreate: {
            where: { projectId_termYear_termSeason: { projectId: id, ...next } },
            create: next,
          },
        },
      },
    })

    return leaving.length
  })
}

/**
 * Taking the Discord role back from whoever didn't return in time.
 *
 * Pushed person by person rather than left to the role sweep. That sweep refuses to take a role
 * off more than a quarter of its holders at once, which is what most of a crew not coming back
 * looks like. The rows go only once Discord has been read, so an outage means trying again.
 */
export async function endRejoins(now: Date = new Date()): Promise<number> {
  const late = await prisma.projectRejoin.findMany({
    where: { until: { lte: now } },
    select: { projectId: true, userId: true },
  })
  if (late.length === 0) return 0

  const userIds = [...new Set(late.map((row) => row.userId))]
  if (!(await syncUsersRoles(userIds, 'did not rejoin this semester', now))) return 0

  const { count } = await prisma.projectRejoin.deleteMany({
    where: { until: { lte: now }, userId: { in: userIds } },
  })
  return count
}
