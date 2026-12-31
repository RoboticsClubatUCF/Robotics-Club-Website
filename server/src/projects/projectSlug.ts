import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { prisma } from '../core/db.js'
import type { Prisma } from '../generated/prisma/client.js'

/** A project's address, as an officer types it. */
export const slugField = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'Slugs are lowercase words joined by hyphens, like "mars-rover".',
  )
  .max(60)

/** A title as an address: "🌩Project S.T.O.R.M." is `project-storm`. Empty when nothing survives. */
export const slugOf = (title: string) =>
  title
    .normalize('NFKD')
    // The accents NFKD split off, and the dots inside an acronym.
    .replace(/[\u0300-\u036f.]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .toLowerCase()
    .slice(0, 60)
    .replace(/^-+|-+$/g, '')

/**
 * Whether another project has this address, or used to: an old one still leads to its project.
 * `except` is the rows that make up one project, whose addresses are all its own.
 */
export async function slugTaken(
  slug: string,
  except: string[] = [],
  db: Prisma.TransactionClient = prisma,
): Promise<boolean> {
  const [holder, former] = await Promise.all([
    db.project.findFirst({ where: { slug, id: { notIn: except } }, select: { id: true } }),
    db.projectAddress.findFirst({
      where: { slug, projectId: { notIn: except } },
      select: { slug: true },
    }),
  ])
  return holder !== null || former !== null
}

/**
 * Moves a project to another address, keeping the old one working. `family` is its own id and
 * those of the rows merged into it.
 */
export async function moveAddress(
  tx: Prisma.TransactionClient,
  project: { id: string; slug: string },
  slug: string,
  family: string[],
) {
  if (slug === project.slug) return

  if (await slugTaken(slug, family, tx)) {
    throw new HTTPException(409, { message: 'Another project has that address.' })
  }

  // One of its own rows has it, and two rows can't, so they swap. The old address goes on
  // finding the project through that row.
  const row = await tx.project.findUnique({ where: { slug }, select: { id: true } })
  if (row) {
    await tx.project.update({ where: { id: row.id }, data: { slug: `moving-${row.id}` } })
    await tx.project.update({ where: { id: project.id }, data: { slug } })
    await tx.project.update({ where: { id: row.id }, data: { slug: project.slug } })
    return
  }

  // It may be going back to an address it had before.
  await tx.projectAddress.deleteMany({ where: { slug } })
  await tx.projectAddress.create({ data: { slug: project.slug, projectId: project.id } })
  await tx.project.update({ where: { id: project.id }, data: { slug } })
}
