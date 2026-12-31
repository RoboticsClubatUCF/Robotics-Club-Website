import { HTTPException } from 'hono/http-exception'
import { prisma } from '../core/db.js'
import { desiredRoles } from '../discord/discordRoles.js'
import type { Prisma } from '../generated/prisma/client.js'
import type { Season } from '../generated/prisma/enums.js'
import { SEASONS } from '../membership/semester.js'
import { slugOf, slugTaken } from './projectSlug.js'

/**
 * Turning the club's one-row-per-semester projects into one project per build.
 *
 * A merge moves nothing. The older rows point at the newest one through `mergedIntoId` and keep
 * their own rosters, write-ups and pictures, so a project's history is its own semesters plus
 * those of every row pointing at it, and splitting a row out again is clearing the pointer.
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

/** What two rows of one build share: "Tape Measure" and "TapeMeasure" are the same name. */
const nameKey = (title: string) =>
  title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')

const terms = { select: { termYear: true, termSeason: true } } as const

const groupSelect = {
  id: true,
  slug: true,
  title: true,
  newSlug: true,
  newTitle: true,
  termYear: true,
  termSeason: true,
  mergedIntoId: true,
  semesters: terms,
  mergedFrom: { select: { id: true, slug: true, semesters: terms } },
} as const

type GroupRow = Prisma.ProjectGetPayload<{ select: typeof groupSelect }>

const semestersOf = (row: Pick<GroupRow, 'semesters' | 'mergedFrom'>) => [
  ...row.semesters,
  ...row.mergedFrom.flatMap((merged) => merged.semesters),
]

/** The term two projects both have, or null when their histories fit together. */
function sharedTerm(rows: Pick<GroupRow, 'semesters' | 'mergedFrom'>[]) {
  const seen = new Set<number>()
  for (const semester of rows.flatMap(semestersOf)) {
    if (seen.has(termOrder(semester))) return semester
    seen.add(termOrder(semester))
  }
  return null
}

/** The whole list as the page draws it, pinned first, then newest, with the merges it suggests. */
export async function readOrganizer() {
  const rows = await prisma.project.findMany({
    where: { mergedIntoId: null },
    select: { ...groupSelect, archived: true, hidden: true, pinned: true },
  })

  rows.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) || newestFirst(a, b) || a.title.localeCompare(b.title),
  )

  const byName = new Map<string, typeof rows>()
  for (const row of rows) {
    const key = nameKey(row.newTitle ?? row.title)
    if (key) byName.set(key, [...(byName.get(key) ?? []), row])
  }

  return {
    projects: rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.newTitle ?? row.title,
      newSlug: row.newSlug,
      archived: row.archived,
      hidden: row.hidden,
      pinned: row.pinned,
      semesters: semestersOf(row).sort(newestFirst),
    })),
    suggestions: [...byName.values()]
      .filter((group) => group.length > 1 && sharedTerm(group) === null)
      .map((group) => group.map((row) => row.id)),
  }
}

/** One project's semesters, newest first, with everybody on each. */
export async function readHistory(id: string) {
  const semesters = {
    select: {
      projectId: true,
      termYear: true,
      termSeason: true,
      update: true,
      results: true,
      people: {
        orderBy: [{ rank: 'asc' }, { name: 'asc' }],
        select: { id: true, userId: true, name: true, title: true, rank: true },
      },
    },
  } as const satisfies Prisma.Project$semestersArgs
  const row = {
    id: true,
    slug: true,
    title: true,
    termYear: true,
    termSeason: true,
    semesters,
    members: {
      orderBy: [{ rank: 'asc' }, { user: { fullName: 'asc' } }],
      select: {
        rank: true,
        title: true,
        publiclyListed: true,
        user: { select: { fullName: true } },
      },
    },
  } as const satisfies Prisma.ProjectSelect

  const project = await prisma.project.findFirst({
    where: { id, mergedIntoId: null },
    select: { ...row, newTitle: true, newSlug: true, mergedFrom: { select: row } },
  })
  if (!project) throw new HTTPException(404, { message: 'No such project' })

  const { mergedFrom, ...own } = project

  return {
    id: own.id,
    title: own.newTitle ?? own.title,
    slug: own.newSlug ?? own.slug,
    semesters: [own, ...mergedFrom]
      .flatMap((from) =>
        from.semesters.map(({ people, ...semester }) => {
          const recorded = termOrder(semester) === termOrder(from)
          return {
            ...semester,
            /** The row it was filed as, for a semester that came in with a merge. */
            source: from.id === own.id ? null : { id: from.id, title: from.title, slug: from.slug },
            /** The row's own semester, which goes with the row and can't be removed by itself. */
            recorded,
            people: [
              ...(recorded
                ? from.members.map((member) => ({
                    id: null,
                    name: member.user.fullName,
                    title: member.title,
                    rank: member.rank,
                    listed: member.publiclyListed,
                  }))
                : []),
              ...people.map(({ userId: _account, ...person }) => ({ ...person, listed: true })),
            ],
          }
        }),
      )
      .sort(newestFirst),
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

const familyOf = (rows: GroupRow[]) =>
  rows.flatMap((row) => [row.id, ...row.mergedFrom.map((merged) => merged.id)])

/**
 * Who would lose a Discord role. Once a project is one row, only the newest roster is the crew,
 * so somebody who was only on an older one drops out. Measured by `desiredRoles` itself.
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
        // A row merged earlier has already stopped counting.
        where: { project: { mergedIntoId: null } },
        select: { projectId: true, rank: true, project: { select: { discordRoleId: true } } },
      },
    },
  })

  const now = new Date()
  return people
    .filter((person) => {
      const after = desiredRoles(
        {
          ...person,
          projects: person.projects.filter((seat) => !absorbed.includes(seat.projectId)),
        },
        now,
      )
      return [...desiredRoles(person, now)].some((role) => !after.has(role))
    })
    .map((person) => person.fullName)
}

/** What merging these would make, before anybody commits to it. */
export async function previewMerge(ids: string[]) {
  const rows = await mergeable(prisma, ids)
  const [newest, ...older] = rows as [GroupRow, ...GroupRow[]]
  const family = familyOf(rows)

  const title = newest.newTitle ?? newest.title
  // An address already picked for one of them wins, then the plain one, then what it has now.
  const picked = rows.find((row) => row.newSlug !== null)?.newSlug
  const plain = slugOf(title)
  const slug = picked ?? (plain && !(await slugTaken(plain, family)) ? plain : newest.slug)

  return {
    title,
    slug,
    keeps: { id: newest.id, term: termName(newest) },
    semesters: rows
      .flatMap((row) => semestersOf(row).map((semester) => ({ ...semester, title: row.title })))
      .sort(newestFirst),
    losesRole: await losesRole(older.map((row) => row.id)),
  }
}

export async function mergeProjects(ids: string[], name: { title: string; slug: string }) {
  await prisma.$transaction(async (tx) => {
    await lockProjects(tx, ids)
    const rows = await mergeable(tx, ids)
    const newest = rows[0]!
    const family = familyOf(rows)
    await assertFree(name.slug, family, tx)

    // The older rows give up any address picked for them first, so the project can take it.
    await tx.project.updateMany({
      where: { id: { in: family.filter((id) => id !== newest.id) } },
      data: { mergedIntoId: newest.id, newTitle: null, newSlug: null },
    })
    await tx.project.update({ where: { id: newest.id }, data: renamed(newest, name) })
  })
}

export async function assertFree(slug: string, except: string[], db?: Prisma.TransactionClient) {
  if (await slugTaken(slug, except, db)) {
    throw new HTTPException(409, { message: 'Another project has that address.' })
  }
}

/** Only what differs from the row is kept, so a project nobody renamed follows its own title. */
export const renamed = (
  row: { title: string; slug: string },
  name: { title?: string | undefined; slug?: string | undefined },
) => ({
  ...(name.title === undefined ? {} : { newTitle: name.title === row.title ? null : name.title }),
  ...(name.slug === undefined ? {} : { newSlug: name.slug === row.slug ? null : name.slug }),
})

/** Takes one merged row back out as a project of its own. Answers with the one it left. */
export async function splitProject(id: string): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const found = await tx.project.findUnique({ where: { id }, select: { mergedIntoId: true } })
    if (found?.mergedIntoId) await lockProjects(tx, [found.mergedIntoId])

    // Read again under the lock: somebody else may have split it in the meantime.
    const row = await tx.project.findUnique({
      where: { id },
      select: { slug: true, mergedInto: { select: { id: true, newSlug: true } } },
    })
    if (!row?.mergedInto) {
      throw new HTTPException(409, { message: 'That one is already a project of its own.' })
    }

    await tx.project.update({ where: { id }, data: { mergedIntoId: null } })
    // The project may have been using this row's address, and the row needs it back.
    if (row.mergedInto.newSlug === row.slug) {
      await tx.project.update({ where: { id: row.mergedInto.id }, data: { newSlug: null } })
    }
    return row.mergedInto.id
  })
}
