import { Hono, type MiddlewareHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { requireProjectLead } from '../../auth/authz.js'
import { type AuthEnv, originGuard, requireAuth } from '../../auth/session.js'
import { prisma } from '../../core/db.js'
import { rateLimit } from '../../core/rateLimit.js'
import { validate } from '../../core/validate.js'
import { ProjectMemberRank, ProjectStatus, Season } from '../../generated/prisma/enums.js'
import { currentTerm } from '../../membership/semester.js'
import { lockProjects } from '../../projects/organize.js'
import { readHistory, termName, termOrder } from '../../projects/semesters.js'

/**
 * A project's semesters, written by its lead and by officers.
 *
 *   GET    /api/projects/:id/history                                 -> every one, and who was on it
 *   POST   /api/projects/:id/semesters                               -> add one the site never had
 *   PUT    /api/projects/:id/semesters/:year/:season                 -> write what happened
 *   DELETE /api/projects/:id/semesters/:year/:season                 -> remove an added one
 *   POST   /api/projects/:id/semesters/:year/:season/people          -> add somebody
 *   DELETE /api/projects/:id/semesters/:year/:season/people/:person
 *
 * `:id` is the row that holds the semester, which for one that came in with a merge isn't the
 * project's own. `requireProjectLead` reads through to the project either way. Every write answers
 * with the whole history.
 */
export const projectHistory = new Hono<AuthEnv>()

/** Its own budget, and a large one: filling in a semester is one write per person on it. */
const writes = rateLimit('organize', 200)

const lead: MiddlewareHandler<AuthEnv> = async (c, next) => {
  await requireProjectLead(c.get('user'), c.req.param('id') ?? '')
  await next()
}

/** Emptied fields are stored as null. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => value || null)

projectHistory.get('/projects/:id/history', requireAuth, lead, async (c) =>
  c.json(await readHistory(c.req.param('id'))),
)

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
      added: true,
      project: {
        select: { termYear: true, termSeason: true, mergedIntoId: true, status: true },
      },
    },
  })
  if (!semester) throw new HTTPException(404, { message: 'No such semester' })
  return { ...semester, belongsTo: semester.project.mergedIntoId ?? id }
}

/**
 * Adding one the site never recorded. Apart from editing on purpose: an add that landed on a
 * semester already there would empty what somebody had written on it.
 */
projectHistory.post(
  '/projects/:id/semesters',
  originGuard,
  requireAuth,
  lead,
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

      await tx.projectSemester.create({ data: { projectId: id, ...term, added: true } })
    })

    return c.json(await readHistory(id), 201)
  },
)

projectHistory.put(
  '/projects/:id/semesters/:year/:season',
  originGuard,
  requireAuth,
  lead,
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

projectHistory.delete(
  '/projects/:id/semesters/:year/:season',
  originGuard,
  requireAuth,
  lead,
  writes,
  validate('param', semesterParams),
  async (c) => {
    const semester = await getSemester(c.req.valid('param'))

    // The project really ran it, and its roster would go too.
    if (!semester.added) {
      throw new HTTPException(409, { message: "Only a semester somebody added can be removed." })
    }

    await prisma.projectSemester.delete({ where: { id: semester.id } })
    return c.json(await readHistory(semester.belongsTo))
  },
)

projectHistory.post(
  '/projects/:id/semesters/:year/:season/people',
  originGuard,
  requireAuth,
  lead,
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

    // A name typed on the semester that's running would read as somebody on the project who
    // isn't: no access, no role, and not on the roster its page prints.
    if (
      semester.project.mergedIntoId === null &&
      semester.project.status === ProjectStatus.IN_PROGRESS &&
      termOrder(semester) === termOrder(semester.project)
    ) {
      throw new HTTPException(409, {
        message: 'That semester is still running. People join it from the project’s page.',
      })
    }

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

projectHistory.delete(
  '/projects/:id/semesters/:year/:season/people/:person',
  originGuard,
  requireAuth,
  lead,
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
