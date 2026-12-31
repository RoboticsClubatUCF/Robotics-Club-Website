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
 * Whether another project has this address, or is due to take it once the merged projects go
 * live. `except` is the rows that are becoming one project, whose addresses are all its own.
 */
export async function slugTaken(
  slug: string,
  except: string[] = [],
  db: Prisma.TransactionClient = prisma,
): Promise<boolean> {
  const holder = await db.project.findFirst({
    where: { OR: [{ slug }, { newSlug: slug }], id: { notIn: except } },
    select: { id: true },
  })
  return holder !== null
}
