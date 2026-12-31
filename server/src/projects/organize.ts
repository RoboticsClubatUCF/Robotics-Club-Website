import { HTTPException } from 'hono/http-exception'
import { prisma } from '../core/db.js'
import { desiredRoles } from '../discord/discordRoles.js'
import type { Prisma } from '../generated/prisma/client.js'
import { ProjectStatus } from '../generated/prisma/enums.js'
import { currentTerm } from '../membership/semester.js'
import { moveAddress, slugOf, slugTaken } from './projectSlug.js'
import { rejoinUntil } from './semesterReset.js'
import {
  familyTerms,
  newestFirst,
  type SemesterTerm,
  semestersOf,
  termName,
  termOrder,
} from './semesters.js'

/**
 * Merging rows into one project, and taking them back out.
 *
 * The club used to file a build as a row per semester, and two projects can still turn out to be
 * one. A merge moves next to nothing: the older rows point at the newest through `mergedIntoId`
 * and keep their own rosters, write-ups and pictures, so splitting a row out again is clearing
 * the pointer.
 */

/** What two rows of one build share: "Tape Measure" and "TapeMeasure" are the same name. */
const nameKey = (title: string) =>
  title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')

const groupSelect = {
  id: true,
  slug: true,
  title: true,
  status: true,
  termYear: true,
  termSeason: true,
  semesters: familyTerms.semesters,
  mergedFrom: { select: { id: true, semesters: familyTerms.semesters } },
} as const

type GroupRow = Prisma.ProjectGetPayload<{ select: typeof groupSelect }>

/** The term two projects both have, or null when their histories fit together. */
function sharedTerm(rows: Pick<GroupRow, 'semesters' | 'mergedFrom'>[]): SemesterTerm | null {
  const seen = new Set<number>()
  for (const semester of rows.flatMap(semestersOf)) {
    if (seen.has(termOrder(semester))) return semester
    seen.add(termOrder(semester))
  }
  return null
}

/** Every project, hidden ones included, pinned first, and the merges their names suggest. */
export async function readOrganizer() {
  const rows = await prisma.project.findMany({
    where: { mergedIntoId: null },
    select: { ...groupSelect, hidden: true, pinned: true },
  })

  rows.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) || newestFirst(a, b) || a.title.localeCompare(b.title),
  )

  const byName = new Map<string, typeof rows>()
  for (const row of rows) {
    const key = nameKey(row.title)
    if (key) byName.set(key, [...(byName.get(key) ?? []), row])
  }

  return {
    projects: rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      status: row.status,
      hidden: row.hidden,
      pinned: row.pinned,
      semesters: semestersOf(row),
    })),
    suggestions: [...byName.values()]
      .filter((group) => group.length > 1 && sharedTerm(group) === null)
      .map((group) => group.map((row) => row.id)),
  }
}

/**
 * Takes the rows about to change, and everything merged into them, until the transaction ends.
 * Two officers sorting the list at once queue here instead of merging one row two ways.
 */
export async function lockProjects(tx: Prisma.TransactionClient, ids: string[]) {
  await tx.$executeRaw`
    SELECT id FROM projects
    WHERE id = ANY(${ids}) OR merged_into_id = ANY(${ids})
    ORDER BY id FOR UPDATE`
}

/** The rows as they'd merge, newest first, or the reason they can't. */
async function mergeable(db: Prisma.TransactionClient, ids: string[]) {
  const rows = await db.project.findMany({
    where: { id: { in: ids }, mergedIntoId: null },
    select: groupSelect,
  })
  if (rows.length !== new Set(ids).size) {
    throw new HTTPException(409, {
      message: 'The list has changed since you opened it. Reload and try again.',
    })
  }

  const clash = sharedTerm(rows)
  if (clash) {
    throw new HTTPException(409, {
      message: `Two of these have a ${termName(clash)} semester, so they can't be one project.`,
    })
  }

  return rows.sort(newestFirst)
}

const familyOf = (rows: Pick<GroupRow, 'id' | 'mergedFrom'>[]) =>
  rows.flatMap((row) => [row.id, ...row.mergedFrom.map((merged) => merged.id)])

/**
 * Who would lose a Discord role. Only the newest roster is the crew, so somebody who was only on
 * an older one drops out unless they rejoin. Measured by `desiredRoles` itself.
 */
async function losesRole(absorbed: string[]): Promise<string[]> {
  const people = await prisma.user.findMany({
    where: {
      projects: { some: { projectId: { in: absorbed } } },
      OR: [{ discordId: { not: null } }, { discordUsername: { not: null } }],
    },
    orderBy: { fullName: 'asc' },
    select: {
      id: true,
      fullName: true,
      discordId: true,
      discordUsername: true,
      duesPaidThrough: true,
      printQueueGrantedAt: true,
      projects: {
        where: { project: { mergedIntoId: null } },
        select: { projectId: true, rank: true, project: { select: { discordRoleId: true } } },
      },
    },
  })

  const now = new Date()
  return people
    .filter((person) => {
      // Without the two weeks of grace, which end.
      const standing = { ...person, projectRejoins: [] }
      const after = desiredRoles(
        {
          ...standing,
          projects: person.projects.filter((seat) => !absorbed.includes(seat.projectId)),
        },
        now,
      )
      return [...desiredRoles(standing, now)].some((role) => !after.has(role))
    })
    .map((person) => person.fullName)
}

/** What merging these would make, before anybody commits to it. */
export async function previewMerge(ids: string[]) {
  const rows = await mergeable(prisma, ids)
  const [newest, ...older] = rows as [GroupRow, ...GroupRow[]]

  const plain = slugOf(newest.title)

  return {
    title: newest.title,
    slug: plain && !(await slugTaken(plain, familyOf(rows))) ? plain : newest.slug,
    keeps: { id: newest.id, term: termName(newest) },
    semesters: rows
      .flatMap((row) => semestersOf(row).map((semester) => ({ ...semester, title: row.title })))
      .sort(newestFirst),
    losesRole: await losesRole(older.map((row) => row.id)),
  }
}

export async function mergeProjects(ids: string[], name: { title: string; slug: string }) {
  const now = new Date()
  const until = rejoinUntil(await currentTerm(now), now)

  await prisma.$transaction(async (tx) => {
    await lockProjects(tx, ids)
    const rows = await mergeable(tx, ids)
    const newest = rows[0]!
    const older = rows.slice(1).map((row) => row.id)
    const family = familyOf(rows)

    await tx.project.updateMany({
      where: { id: { in: family.filter((id) => id !== newest.id) } },
      data: { mergedIntoId: newest.id },
    })
    await tx.project.update({ where: { id: newest.id }, data: { title: name.title } })
    await moveAddress(tx, newest, name.slug, family)

    // Its crew is the newest roster now. Everybody else gets the two weeks a new semester gives.
    const [seats, waiting] = await Promise.all([
      tx.projectMember.findMany({
        where: { projectId: { in: older } },
        select: { projectId: true, userId: true, project: { select: { discordRoleId: true } } },
      }),
      tx.projectRejoin.findMany({ where: { projectId: { in: older } } }),
    ])
    await tx.projectRejoin.deleteMany({ where: { projectId: { in: older } } })
    await tx.projectRejoin.createMany({
      data: [
        // In the order the rows merged, so the newest row somebody was on names their role.
        ...older.flatMap((id) =>
          seats
            .filter((seat) => seat.projectId === id)
            .map((seat) => ({
              projectId: newest.id,
              userId: seat.userId,
              until,
              discordRoleId: seat.project.discordRoleId,
            })),
        ),
        ...waiting.map((row) => ({ ...row, projectId: newest.id })),
      ],
      skipDuplicates: true,
    })

    // Left behind, a Google Calendar would go on publishing with nobody able to manage it.
    const moved = { projectId: { in: older } }
    await tx.googleCalendar.updateMany({ where: moved, data: { projectId: newest.id } })
    await tx.event.updateMany({
      where: { ...moved, googleId: { not: null } },
      data: { projectId: newest.id },
    })
  })
}

/**
 * Takes one merged row back out as a project of its own, archived: it's an old semester, and one
 * left running would be moved into this one and cleared by the next reset.
 */
export async function splitProject(id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const found = await tx.project.findUnique({ where: { id }, select: { mergedIntoId: true } })
    if (found?.mergedIntoId) await lockProjects(tx, [found.mergedIntoId])

    // Read again under the lock: somebody else may have split it in the meantime.
    const row = await tx.project.findUnique({
      where: { id },
      select: { mergedIntoId: true, members: { select: { userId: true } } },
    })
    if (!row?.mergedIntoId) {
      throw new HTTPException(409, { message: 'That one is already a project of its own.' })
    }

    await tx.project.update({
      where: { id },
      data: { mergedIntoId: null, status: ProjectStatus.ARCHIVED },
    })
    // They're on its roster again, so nobody has to ask whether they're back.
    await tx.projectRejoin.deleteMany({
      where: {
        projectId: row.mergedIntoId,
        userId: { in: row.members.map((member) => member.userId) },
      },
    })
  })
}
