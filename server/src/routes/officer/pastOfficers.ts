import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { validate } from '../../core/validate.js'
import { requireOfficer } from '../../auth/authz.js'
import { prisma } from '../../core/db.js'
import { env } from '../../core/env.js'
import { deleteIfStored, looksLikeImage, storeFile } from '../../files/files.js'
import { FileKind } from '../../generated/prisma/enums.js'
import { readSeats, seatName } from '../../membership/officerSeats.js'
import { inListOrder } from '../../membership/pastOfficers.js'
import { rateLimit } from '../../core/rateLimit.js'
import { type AuthEnv, originGuard, requireAuth } from '../../auth/session.js'

/**
 * Editing the past officers list on `/officers`. Kept entirely by hand: the board, the sweeps
 * and Discord never write it.
 *
 *   GET    /api/officer/past-officers           -> the whole list, as the editor needs it
 *   POST   /api/officer/past-officers           -> add somebody, at the end of their term
 *   PATCH  /api/officer/past-officers/:id       -> edit them; a new term puts them at its end
 *   DELETE /api/officer/past-officers/:id       -> remove them
 *   POST   /api/officer/past-officers/:id/move  -> up or down one place in their term
 *   POST   /api/officer/past-officers/:id/photo -> a headshot
 *   DELETE /api/officer/past-officers/:id/photo -> take it off
 *   PATCH  /api/officer/past-officers/terms     -> rename a term on every row that has it
 *
 * Every write answers with the whole list, so the page never works out what moved.
 */
export const pastOfficers = new Hono<AuthEnv>()

const writes = rateLimit('officer', 60)
const uploads = rateLimit('officer-photo', 20)

/**
 * The stored photo only, unlike the public read, so the remove button and an empty well mean
 * what they say. The account is sent separately for the editor to show.
 */
const editSelect = {
  id: true,
  term: true,
  position: true,
  fullName: true,
  photoUrl: true,
  sortOrder: true,
  createdAt: true,
  user: { select: { id: true, fullName: true, photoUrl: true } },
} as const

/** The list, and today's seat names for the position field to suggest. */
async function readList() {
  const [rows, seats] = await Promise.all([
    prisma.pastOfficer.findMany({ select: editSelect }),
    readSeats(),
  ])

  return {
    officers: inListOrder(rows).map(
      ({ sortOrder: _order, createdAt: _created, ...row }) => row,
    ),
    seats: seats.map(seatName),
  }
}

/** Trimmed, with runs of spaces collapsed, so "2024–2025 " and "2024–2025" are one term. */
const text = (max: number, empty: string) =>
  z
    .string()
    .trim()
    .transform((value) => value.replace(/\s+/g, ' '))
    .pipe(z.string().min(1, empty).max(max))

const fields = {
  term: text(60, 'Name the term.'),
  position: text(80, 'Name the position.'),
  fullName: text(120, 'Name the person.'),
  userId: z.string().min(1).nullable(),
}

const addBody = z.object({ ...fields, userId: fields.userId.default(null) })

/** Absent means unchanged. */
const editBody = z.object({
  term: fields.term.optional(),
  position: fields.position.optional(),
  fullName: fields.fullName.optional(),
  userId: fields.userId.optional(),
})

async function getRow(id: string) {
  const row = await prisma.pastOfficer.findUnique({
    where: { id },
    select: { id: true, term: true, photoUrl: true },
  })
  if (!row) throw new HTTPException(404, { message: 'No such past officer' })
  return row
}

async function requireAccount(userId: string | null | undefined) {
  if (userId === null || userId === undefined) return

  const exists = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true },
  })
  if (!exists) throw new HTTPException(404, { message: 'No such member' })
}

/**
 * A term spelled the way it's already spelled on the list, ignoring case, so typing
 * "fall 2019" next to an existing "Fall 2019" files them together instead of making a
 * second heading.
 */
async function existingSpelling(term: string): Promise<string> {
  const match = await prisma.pastOfficer.findFirst({
    where: { term: { equals: term, mode: 'insensitive' } },
    select: { term: true },
  })
  return match?.term ?? term
}

/** One past the last place in a term. */
async function endOf(term: string): Promise<number> {
  const last = await prisma.pastOfficer.aggregate({
    where: { term },
    _max: { sortOrder: true },
  })
  return (last._max.sortOrder ?? -1) + 1
}

pastOfficers.get('/', requireAuth, requireOfficer, async (c) => c.json(await readList()))

pastOfficers.post(
  '/',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  validate('json', addBody),
  async (c) => {
    const body = c.req.valid('json')
    await requireAccount(body.userId)
    const term = await existingSpelling(body.term)

    await prisma.pastOfficer.create({
      data: { ...body, term, sortOrder: await endOf(term) },
    })

    return c.json(await readList(), 201)
  },
)

pastOfficers.patch(
  '/terms',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  validate('json', z.object({ from: z.string().min(1), to: fields.term })),
  async (c) => {
    const { from, to } = c.req.valid('json')

    await prisma.$transaction(async (tx) => {
      const moving = await tx.pastOfficer.findMany({
        where: { term: from },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: { id: true },
      })
      if (moving.length === 0) throw new HTTPException(404, { message: 'No such term' })

      // Renaming onto another term merges them, so the moved rows go after its own.
      const target = await tx.pastOfficer.findFirst({
        where: { term: { equals: to, mode: 'insensitive' }, NOT: { term: from } },
        select: { term: true },
      })
      const name = target?.term ?? to
      const start = target
        ? ((
            await tx.pastOfficer.aggregate({
              where: { term: name },
              _max: { sortOrder: true },
            })
          )._max.sortOrder ?? -1) + 1
        : 0

      for (const [index, row] of moving.entries()) {
        await tx.pastOfficer.update({
          where: { id: row.id },
          data: { term: name, sortOrder: start + index },
        })
      }
    })

    return c.json(await readList())
  },
)

pastOfficers.patch(
  '/:id',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  validate('json', editBody),
  async (c) => {
    const row = await getRow(c.req.param('id'))
    const { term, ...rest } = c.req.valid('json')
    await requireAccount(rest.userId)

    let placement = {}
    if (term !== undefined && term !== row.term) {
      const name = await existingSpelling(term)
      if (name !== row.term) placement = { term: name, sortOrder: await endOf(name) }
    }

    await prisma.pastOfficer.update({
      where: { id: row.id },
      data: { ...rest, ...placement },
    })

    return c.json(await readList())
  },
)

pastOfficers.delete(
  '/:id',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  async (c) => {
    const row = await getRow(c.req.param('id'))

    await prisma.pastOfficer.delete({ where: { id: row.id } })
    await deleteIfStored(row.photoUrl)

    return c.json(await readList())
  },
)

pastOfficers.post(
  '/:id/move',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  validate('json', z.object({ direction: z.enum(['up', 'down']) })),
  async (c) => {
    const row = await getRow(c.req.param('id'))
    const { direction } = c.req.valid('json')

    await prisma.$transaction(async (tx) => {
      const ids = (
        await tx.pastOfficer.findMany({
          where: { term: row.term },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          select: { id: true },
        })
      ).map((other) => other.id)

      const from = ids.indexOf(row.id)
      const to = direction === 'up' ? from - 1 : from + 1
      if (from < 0 || to < 0 || to >= ids.length) return
      ;[ids[from], ids[to]] = [ids[to]!, ids[from]!]

      // Every place is rewritten, which also mends gaps and ties left by earlier writes.
      for (const [sortOrder, id] of ids.entries()) {
        await tx.pastOfficer.update({ where: { id }, data: { sortOrder } })
      }
    })

    return c.json(await readList())
  },
)

pastOfficers.post(
  '/:id/photo',
  originGuard,
  requireAuth,
  requireOfficer,
  bodyLimit({
    maxSize: env.MAX_IMAGE_FILE_MB * 1024 * 1024 + 64 * 1024,
    onError: () => {
      throw new HTTPException(413, {
        message: `That image is too big — the cap is ${env.MAX_IMAGE_FILE_MB} MB.`,
      })
    },
  }),
  uploads,
  async (c) => {
    const user = c.get('user')
    const row = await getRow(c.req.param('id'))

    const body = await c.req.parseBody()
    const file = body['file']

    if (!(file instanceof File) || file.size === 0) {
      throw new HTTPException(400, { message: 'Attach the photo itself.' })
    }

    const bytes = new Uint8Array(await file.arrayBuffer())
    if (!looksLikeImage(bytes)) {
      throw new HTTPException(400, {
        message: 'That file is not an image the site can show. PNG, JPEG, GIF or WebP.',
      })
    }

    const { url } = await storeFile(FileKind.IMAGE, file, user.id)

    // The row points at the new bytes before the old ones go, so a failure costs an orphaned
    // file rather than a card with a broken picture.
    await prisma.pastOfficer.update({ where: { id: row.id }, data: { photoUrl: url } })
    await deleteIfStored(row.photoUrl)

    return c.json(await readList())
  },
)

pastOfficers.delete(
  '/:id/photo',
  originGuard,
  requireAuth,
  requireOfficer,
  writes,
  async (c) => {
    const row = await getRow(c.req.param('id'))

    await prisma.pastOfficer.update({ where: { id: row.id }, data: { photoUrl: null } })
    await deleteIfStored(row.photoUrl)

    return c.json(await readList())
  },
)
