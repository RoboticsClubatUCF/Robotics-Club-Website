import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { requireOfficer } from '../../auth/authz.js'
import { type AuthEnv, originGuard, requireAuth } from '../../auth/session.js'
import { prisma } from '../../core/db.js'
import { rateLimit } from '../../core/rateLimit.js'
import { validate } from '../../core/validate.js'
import { ProjectMemberRank, Season } from '../../generated/prisma/enums.js'
import { currentTerm } from '../../membership/semester.js'
import {
  assertFree,
  lockProjects,
  mergeProjects,
  previewMerge,
  readHistory,
  readOrganizer,
  renamed,
  splitProject,
  termName,
  termOrder,
} from '../../projects/organize.js'
import { slugField } from '../../projects/projectSlug.js'

/**
 * The projects desk's ORGANIZE page: which rows are one build, which builds are over or hidden,
 * and what the site never recorded about a past semester.
 *
 *   GET    /api/officer/organize                -> every project, and the merges it suggests
 *   POST   /api/officer/organize/preview        -> what a merge would make
 *   POST   /api/officer/organize/merge          -> make it
 *   GET    /api/officer/organize/:id            -> one project's semesters and who was on them
 *   PATCH  /api/officer/organize/:id            -> archive, hide, pin, or pick a name and address
 *   POST   /api/officer/organize/:id/split      -> take a merged row back out
 *   POST   /api/officer/organize/:id/semesters  -> add a semester the site never had
 *   PUT    /api/officer/organize/:id/semesters/:year/:season            -> write what happened
 *   DELETE /api/officer/organize/:id/semesters/:year/:season            -> remove an added one
 *   POST   /api/officer/organize/:id/semesters/:year/:season/people     -> add somebody
 *   DELETE /api/officer/organize/:id/semesters/:year/:season/people/:person
 *
 * None of it shows on the public site yet. These answers are the only thing that reads what it
 * writes, and nothing here touches a project's own `status`, `title` or `slug`.
 *
 * Writes to the list answer with the list and writes to a semester with the project's history,
 * so the page never works out what moved.
 */
export const organize = new Hono<AuthEnv>()

/** Its own budget, and a large one: filling in a semester is one write per person on it. */
const writes = rateLimit('organize', 200)

/** Emptied fields are stored as null. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => value || null)

const ids = z.array(z.string().min(1)).min(2).max(50)
const title = z.string().trim().min(1).max(160)

organize.get('/', requireAuth, requireOfficer, async (c) => c.json(await readOrganizer()))

// A POST because the ids are a list, but it writes nothing.
organize.post(
  '/preview',
  originGuard,
  requireAuth,
  requireOfficer,
  validate('json', z.object({ ids })),
  async (c) => c.json(await previewMerge(c.req.valid('json').ids)),
)

organize.post(
  '/merge',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  validate('json', z.object({ ids, title, slug: slugField })),
  async (c) => {
    const { ids: rows, ...name } = c.req.valid('json')
    await mergeProjects(rows, name)
    return c.json(await readOrganizer())
  },
)

organize.get('/:id', requireAuth, requireOfficer, async (c) =>
  c.json(await readHistory(c.req.param('id'))),
)

organize.patch(
  '/:id',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  validate(
    'json',
    z.object({
      archived: z.boolean().optional(),
      hidden: z.boolean().optional(),
      pinned: z.boolean().optional(),
      title: title.optional(),
      slug: slugField.optional(),
    }),
  ),
  async (c) => {
    const { title: name, slug, ...decided } = c.req.valid('json')

    await prisma.$transaction(async (tx) => {
      await lockProjects(tx, [c.req.param('id')])
      const project = await tx.project.findFirst({
        where: { id: c.req.param('id'), mergedIntoId: null },
        select: { id: true, title: true, slug: true, mergedFrom: { select: { id: true } } },
      })
      if (!project) throw new HTTPException(404, { message: 'No such project' })

      if (slug !== undefined) {
        await assertFree(slug, [project.id, ...project.mergedFrom.map((row) => row.id)], tx)
      }
      await tx.project.update({
        where: { id: project.id },
        data: { ...decided, ...renamed(project, { title: name, slug }) },
      })
    })

    return c.json(await readOrganizer())
  },
)

organize.post('/:id/split', originGuard, requireAuth, requireOfficer, writes, async (c) => {
  await splitProject(c.req.param('id'))
  return c.json(await readOrganizer())
})

// ---------------------------------------------------------------- semesters

const semesterParams = z.object({
  id: z.string().min(1),
  year: z.coerce.number().int().min(2000).max(2100),
  season: z.enum(Season),
  person: z.string().optional(),
})

/** The semester a URL names, and the project whose history it's part of, or a 404. */
async function getSemester({ id, year, season }: z.infer<typeof semesterParams>) {
  const semester = await prisma.projectSemester.findUnique({
    where: {
      projectId_termYear_termSeason: { projectId: id, termYear: year, termSeason: season },
    },
    select: {
      id: true,
      termYear: true,
      termSeason: true,
      project: { select: { termYear: true, termSeason: true, mergedIntoId: true } },
    },
  })
  if (!semester) throw new HTTPException(404, { message: 'No such semester' })
  return { ...semester, belongsTo: semester.project.mergedIntoId ?? id }
}

/**
 * Adding one the site never recorded. Apart from editing on purpose: an add that landed on a
 * semester already there would empty what somebody had written on it.
 */
organize.post(
  '/:id/semesters',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  validate(
    'json',
    z.object({ termYear: z.number().int().min(2000).max(2100), termSeason: z.enum(Season) }),
  ),
  async (c) => {
    const id = c.req.param('id')
    const term = c.req.valid('json')

    const now = await currentTerm()
    if (termOrder(term) > termOrder({ termYear: now.year, termSeason: now.season })) {
      throw new HTTPException(400, { message: `${termName(term)} hasn't happened yet.` })
    }

    await prisma.$transaction(async (tx) => {
      await lockProjects(tx, [id])
      const project = await tx.project.findFirst({
        where: { id, mergedIntoId: null },
        select: { id: true },
      })
      if (!project) throw new HTTPException(404, { message: 'No such project' })

      // Across the merged rows too, or the project would have the semester twice.
      const taken = await tx.projectSemester.findFirst({
        where: { ...term, project: { OR: [{ id }, { mergedIntoId: id }] } },
        select: { id: true },
      })
      if (taken) {
        throw new HTTPException(409, { message: `It already has a ${termName(term)} semester.` })
      }

      await tx.projectSemester.create({ data: { projectId: id, ...term } })
    })

    return c.json(await readHistory(id), 201)
  },
)

organize.put(
  '/:id/semesters/:year/:season',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  validate('param', semesterParams),
  validate('json', z.object({ update: text(5000), results: text(2000) })),
  async (c) => {
    const semester = await getSemester(c.req.valid('param'))
    await prisma.projectSemester.update({
      where: { id: semester.id },
      data: c.req.valid('json'),
    })
    return c.json(await readHistory(semester.belongsTo))
  },
)

organize.delete(
  '/:id/semesters/:year/:season',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  validate('param', semesterParams),
  async (c) => {
    const semester = await getSemester(c.req.valid('param'))

    // The row is still that semester's roster and write-up, so it would come back on its own.
    if (termOrder(semester) === termOrder(semester.project)) {
      throw new HTTPException(409, {
        message: "That semester came with the project, so it can't be removed by itself.",
      })
    }

    await prisma.projectSemester.delete({ where: { id: semester.id } })
    return c.json(await readHistory(semester.belongsTo))
  },
)

organize.post(
  '/:id/semesters/:year/:season/people',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  validate('param', semesterParams),
  validate(
    'json',
    z.object({
      name: z.string().trim().min(1).max(120),
      userId: z.string().min(1).nullable().default(null),
      title: text(80).default(null),
      rank: z.enum(ProjectMemberRank).default(ProjectMemberRank.MEMBER),
    }),
  ),
  async (c) => {
    const params = c.req.valid('param')
    const semester = await getSemester(params)
    const person = c.req.valid('json')

    if (person.userId !== null) {
      const { userId } = person
      const account = await prisma.user.findUnique({
        where: { id: userId },
        select: { fullName: true },
      })
      if (!account) throw new HTTPException(404, { message: 'No such member' })

      const [added, onRoster] = await Promise.all([
        prisma.projectSemesterPerson.count({ where: { semesterId: semester.id, userId } }),
        termOrder(semester) === termOrder(semester.project)
          ? prisma.projectMember.count({ where: { projectId: params.id, userId } })
          : 0,
      ])
      if (added + onRoster > 0) {
        throw new HTTPException(409, {
          message: `${account.fullName} is already on ${termName(semester)}.`,
        })
      }
    }

    await prisma.projectSemesterPerson.create({ data: { ...person, semesterId: semester.id } })
    return c.json(await readHistory(semester.belongsTo), 201)
  },
)

organize.delete(
  '/:id/semesters/:year/:season/people/:person',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  validate('param', semesterParams),
  async (c) => {
    const params = c.req.valid('param')
    const semester = await getSemester(params)

    const { count } = await prisma.projectSemesterPerson.deleteMany({
      where: { id: params.person ?? '', semesterId: semester.id },
    })
    if (count === 0) throw new HTTPException(404, { message: 'They are not on that semester' })

    return c.json(await readHistory(semester.belongsTo))
  },
)
