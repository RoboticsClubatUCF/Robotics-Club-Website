import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { requireOfficer } from '../../auth/authz.js'
import { type AuthEnv, originGuard, requireAuth } from '../../auth/session.js'
import { prisma } from '../../core/db.js'
import { rateLimit } from '../../core/rateLimit.js'
import { validate } from '../../core/validate.js'
import { ProjectStatus } from '../../generated/prisma/enums.js'
import {
  lockProjects,
  mergeProjects,
  previewMerge,
  readOrganizer,
  splitProject,
} from '../../projects/organize.js'
import { moveAddress, slugField } from '../../projects/projectSlug.js'

/**
 * The officers' list of projects: which rows are one build, which builds are over, and which the
 * public doesn't see. It shows on the site at once.
 *
 *   GET    /api/officer/organize                -> every project, hidden ones included, and the
 *                                                  merges their names suggest
 *   POST   /api/officer/organize/preview        -> what a merge would make
 *   POST   /api/officer/organize/merge          -> make it
 *   PATCH  /api/officer/organize/:id            -> archive or restore, hide, pin, rename, move
 *   POST   /api/officer/organize/:id/split      -> take a merged row back out
 *
 * Every write answers with the list, so the page never works out what moved. A project's
 * semesters are `routes/projects/projectHistory.ts`, which its lead uses too.
 */
export const organize = new Hono<AuthEnv>()

const writes = rateLimit('organize', 200)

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

organize.patch(
  '/:id',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  validate(
    'json',
    z.object({
      status: z.enum(ProjectStatus).optional(),
      hidden: z.boolean().optional(),
      pinned: z.boolean().optional(),
      title: title.optional(),
      slug: slugField.optional(),
    }),
  ),
  async (c) => {
    const { slug, ...change } = c.req.valid('json')

    await prisma.$transaction(async (tx) => {
      await lockProjects(tx, [c.req.param('id')])
      const project = await tx.project.findFirst({
        where: { id: c.req.param('id'), mergedIntoId: null },
        select: { id: true, slug: true, mergedFrom: { select: { id: true } } },
      })
      if (!project) throw new HTTPException(404, { message: 'No such project' })

      await tx.project.update({ where: { id: project.id }, data: change })
      if (slug !== undefined) {
        const family = [project.id, ...project.mergedFrom.map((row) => row.id)]
        await moveAddress(tx, project, slug, family)
      }
    })

    return c.json(await readOrganizer())
  },
)

organize.post('/:id/split', originGuard, requireAuth, requireOfficer, writes, async (c) => {
  await splitProject(c.req.param('id'))
  return c.json(await readOrganizer())
})
