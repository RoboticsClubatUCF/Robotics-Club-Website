import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../../app.js'
import { createSession } from '../../auth/session.js'
import { prisma } from '../../core/db.js'
import { env } from '../../core/env.js'
import { notifyPrintChannel } from '../../discord/printNotify.js'
import {
  FileKind,
  PrintRequestStatus,
  Season,
  SlicerJobState,
  SlicerProfileKind,
  UserRole,
} from '../../generated/prisma/enums.js'
import { sweepPrintDrafts } from '../../printing/printLifecycle.js'
import { writeBinaryStl } from '../../printing/stl.js'
import { OPTIONAL_CHAPTERS, REQUIRED_CHAPTERS } from '../../printing/trainingChapters.js'

/**
 * Filament drafts, slicing and submitting, against the database.
 *
 * Nothing here runs Orca. The worker's half is played by `finishSlice`, which writes a READY
 * result the way `publishSlice` does; the real CLI is covered by `sliceSmoke.ts` in the worker
 * image. A fake heartbeat row stands in for a running worker, and the printers, processes and
 * filaments are the suite's own READY rows, named with the prefix: the club's are only READY once a
 * worker has resolved them. A real worker on the same database would claim the jobs queued here,
 * so stop it (`docker compose stop slicer`) or point DATABASE_URL at a scratch database.
 *
 * Discord is stubbed twice over: real officers in the dev database have real Discord ids, and the
 * officer notice is counted at its own module so the count doesn't depend on who's an officer.
 */

vi.mock('../../discord/discord.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../discord/discord.js')>()),
  discordConfigured: true,
  sendDirectMessage: vi.fn(() =>
    Promise.resolve({ status: 'refused' as const, reason: 'privacy settings' }),
  ),
}))

vi.mock('../../discord/printNotify.js', () => ({
  notifyPrintChannel: vi.fn(() => Promise.resolve()),
  notifyPrintOwner: vi.fn(() => Promise.resolve()),
}))

/**
 * A stand-in for Stripe, off unless a case turns it on: the dev `.env` holds a key that can move
 * real money, and nothing here may reach it. Intents live in a map; a case marks one succeeded the
 * way a card would.
 */
const fakeStripe = vi.hoisted(() => {
  type Intent = { id: string; amount: number; status: string; client_secret: string; latest_charge: null }
  const intents = new Map<string, Intent>()
  let next = 0
  const client = {
    paymentIntents: {
      create: vi.fn((params: { amount: number }) => {
        next += 1
        const id = `pi_test_${String(next)}`
        const intent = { id, amount: params.amount, status: 'requires_payment_method', client_secret: `${id}_secret`, latest_charge: null }
        intents.set(id, intent)
        return Promise.resolve(intent)
      }),
      retrieve: vi.fn((id: string) => Promise.resolve(intents.get(id))),
      cancel: vi.fn((id: string) => {
        const intent = intents.get(id)!
        intent.status = 'canceled'
        return Promise.resolve(intent)
      }),
    },
    refunds: { create: vi.fn(() => Promise.resolve({ id: 're_test' })) },
  }
  return { on: false, client, intents }
})

vi.mock('../../payments/stripe.js', () => ({
  get stripe() {
    return fakeStripe.on ? fakeStripe.client : null
  },
  stripeConfigured: false,
  webhooksConfigured: false,
}))

const PREFIX = 'test-draft-'
const email = (name: string) => `${PREFIX}${name}@ucf.edu`
const PAID_UP = new Date('2035-12-31T23:59:59')
const SURVEYED = new Date('2035-09-01T00:00:00')
const TRAINED = new Date('2035-09-02T00:00:00')
const WORKER = `${PREFIX}worker`

const limits = {
  drafts: env.PRINT_DRAFT_MAX,
  slices: env.PRINT_SLICES_PER_HOUR,
}

const clearWindows = () =>
  prisma.rateLimit.deleteMany({
    where: {
      OR: ['print:', 'printDraft:', 'printUpload:', 'officer:', 'slice:'].map((key) => ({
        key: { startsWith: key },
      })),
    },
  })

async function clearRows() {
  const users = await prisma.user.findMany({
    where: { email: { startsWith: PREFIX } },
    select: { id: true },
  })
  const ids = users.map((user) => user.id)
  // Sliced files have no uploader, so they're named with the prefix and found by it.
  await prisma.storedFile.deleteMany({
    where: {
      OR: [{ createdById: { in: ids } }, { originalName: { startsWith: PREFIX } }],
    },
  })
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } })
  await prisma.project.deleteMany({ where: { slug: { startsWith: PREFIX } } })
  await prisma.slicerWorker.deleteMany({ where: { id: WORKER } })
  await prisma.slicerProfile.deleteMany({ where: { name: { startsWith: PREFIX } } })
}

const PRINTER_INFO = {
  model: 'Fixture Printer',
  stockName: 'Fixture Stock Printer 0.4 nozzle',
  nozzle: 0.4,
  bedType: 'Textured PEI Plate',
  bed: { width: 256, depth: 256, height: 256, exclude: { minX: 246, minY: 0, maxX: 256, maxY: 20 } },
  layerHeight: { min: 0.08, max: 0.28 },
}

const processInfo = (walls: number) => ({
  values: { wall_loops: walls, sparse_infill_density: 15, enable_support: true },
  summary: `${String(walls)} walls, 15% line`,
  compatiblePrinters: [],
  tested: true,
  testedWith: 'fixture',
})

/** A READY profile, as if the worker had resolved it. */
async function profile(
  kind: SlicerProfileKind,
  name: string,
  info: object,
  extra: { printerId?: string; position?: number; offered?: boolean } = {},
) {
  const row = await prisma.slicerProfile.create({
    data: {
      kind,
      name: `${PREFIX}${name}`,
      label: name,
      source: '{}',
      sourceFile: `${PREFIX}fixture`,
      state: SlicerJobState.READY,
      resolved: JSON.stringify({ name: `${PREFIX}${name}` }),
      sha256: `${name}-1`,
      orcaVersion: '2.4.2',
      info,
      ...extra,
    },
  })
  return row.id
}

let ids: {
  printer: string
  standard: string
  q: string
  qs: string
  pla: string
  petg: string
  otherPrinter: string
  otherProcess: string
  tpu: string
}

/** What a new plate is made with. */
const settings = (overrides: Record<string, unknown> = {}) => ({
  printerId: ids.printer,
  processId: ids.standard,
  filamentId: ids.pla,
  overrides: {},
  ...overrides,
})

const cookieFor = async (userId: string) =>
  `${env.SESSION_COOKIE_NAME}=${(await createSession(userId)).token}`

let memberCookie: string
let otherCookie: string
let officerCookie: string
let memberId: string
let projectId: string

beforeEach(async () => {
  await clearWindows()
  await clearRows()
  env.PRINT_DRAFT_MAX = limits.drafts
  env.PRINT_SLICES_PER_HOUR = limits.slices
  vi.mocked(notifyPrintChannel).mockClear()

  const make = (name: string, role: UserRole) =>
    prisma.user.create({
      data: {
        fullName: `Draft ${name}`,
        email: email(name),
        role,
        duesPaidThrough: PAID_UP,
        surveyCompletedAt: SURVEYED,
        slicerTrainedAt: TRAINED,
        // Every chapter, so a case changing settings needn't think about the locks.
        slicerTraining: { create: { chapters: [...REQUIRED_CHAPTERS, ...OPTIONAL_CHAPTERS] } },
      },
    })
  const [member, other, officer] = await Promise.all([
    make('member', UserRole.MEMBER),
    make('other', UserRole.MEMBER),
    make('officer', UserRole.OFFICER),
  ])
  memberId = member.id
  memberCookie = await cookieFor(member.id)
  otherCookie = await cookieFor(other.id)
  officerCookie = await cookieFor(officer.id)

  const project = await prisma.project.create({
    data: {
      slug: `${PREFIX}rover`,
      title: 'Draft Fixture Rover',
      termYear: 2035,
      termSeason: Season.FALL,
      members: { create: { userId: member.id } },
    },
  })
  projectId = project.id

  await prisma.slicerWorker.create({
    data: { id: WORKER, orcaVersion: '2.4.2', seenAt: new Date() },
  })

  const printer = await profile(SlicerProfileKind.PRINTER, 'printer', PRINTER_INFO)
  const otherPrinter = await profile(SlicerProfileKind.PRINTER, 'other-printer', {
    ...PRINTER_INFO,
    stockName: 'Another Stock Printer',
  }, { position: 1 })
  ids = {
    printer,
    otherPrinter,
    standard: await profile(SlicerProfileKind.PROCESS, 'Standard', processInfo(2), { printerId: printer }),
    q: await profile(SlicerProfileKind.PROCESS, 'Q', processInfo(3), { printerId: printer, position: 1 }),
    qs: await profile(SlicerProfileKind.PROCESS, 'Q-S', processInfo(6), { printerId: printer, position: 2 }),
    otherProcess: await profile(SlicerProfileKind.PROCESS, 'Other', processInfo(2), { printerId: otherPrinter }),
    pla: await profile(
      SlicerProfileKind.FILAMENT,
      'PLA',
      { type: 'PLA', vendor: 'Generic', compatiblePrinters: [] },
      { printerId: printer },
    ),
    petg: await profile(
      SlicerProfileKind.FILAMENT,
      'PETG',
      { type: 'PETG', vendor: 'Elegoo', compatiblePrinters: ['Fixture Stock Printer 0.4 nozzle'] },
      { printerId: printer, position: 1 },
    ),
    // On the other printer only.
    tpu: await profile(
      SlicerProfileKind.FILAMENT,
      'TPU',
      { type: 'TPU', vendor: 'Overture', compatiblePrinters: ['Another Stock Printer'] },
      { printerId: otherPrinter },
    ),
  }
})

afterAll(async () => {
  env.PRINT_DRAFT_MAX = limits.drafts
  env.PRINT_SLICES_PER_HOUR = limits.slices
  await clearWindows()
  await clearRows()
  await prisma.$disconnect()
})

/** A 20 mm cube as binary STL. */
function cube(size = 20): Uint8Array<ArrayBuffer> {
  const v = [
    [0, 0, 0],
    [size, 0, 0],
    [size, size, 0],
    [0, size, 0],
    [0, 0, size],
    [size, 0, size],
    [size, size, size],
    [0, size, size],
  ]
  const faces = [
    [0, 2, 1],
    [0, 3, 2],
    [4, 5, 6],
    [4, 6, 7],
    [0, 1, 5],
    [0, 5, 4],
    [1, 2, 6],
    [1, 6, 5],
    [2, 3, 7],
    [2, 7, 6],
    [3, 0, 4],
    [3, 4, 7],
  ]
  return new Uint8Array(
    writeBinaryStl(
      Float32Array.from(faces.flatMap((face) => face.flatMap((i) => v[i]!))),
    ),
  )
}

const stepFile = () =>
  new TextEncoder().encode(
    'ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n',
  )

const objectId = () => `${PREFIX}${randomUUID()}`
const placed = (x = 128, y = 128) => ({
  id: objectId(),
  x,
  y,
  qx: 0,
  qy: 0,
  qz: 0,
  qw: 1,
  sx: 1,
  sy: 1,
  sz: 1,
})


interface Draft {
  id: string
  status: string
  revision: number
  printerId: string | null
  processId: string | null
  filamentId: string | null
  slicedWith: { printer: string; process: string; filament: string }
  overrides: Record<string, unknown>
  models: { id: string; fileName: string; meshState: string }[]
  objects: ({ modelId: string; name: string } & ReturnType<typeof placed>)[]
  slice: null | { state: string; current: boolean; estimatedGrams: number | null }
  expiresAt: string | null
}

function createDraft(
  cookie = memberCookie,
  options: { file?: Uint8Array<ArrayBuffer>; name?: string; settings?: unknown } = {},
) {
  const form = new FormData()
  form.append(
    'file',
    new File([options.file ?? cube()], options.name ?? `${PREFIX}cube.stl`),
  )
  form.append('settings', JSON.stringify(options.settings ?? settings()))
  form.append('object', JSON.stringify(placed()))
  return app.request('/api/print/drafts', {
    method: 'POST',
    body: form,
    headers: { cookie },
  })
}

async function newDraft(cookie = memberCookie): Promise<Draft> {
  const response = await createDraft(cookie)
  expect(response.status).toBe(201)
  return (await response.json()) as Draft
}

const send = (method: string, path: string, body: unknown, cookie = memberCookie) =>
  app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify(body),
  })

const read = async (id: string, cookie = memberCookie) =>
  (await (
    await app.request(`/api/print/drafts/${id}`, { headers: { cookie } })
  ).json()) as Draft

const slice = (draft: Draft, cookie = memberCookie) =>
  send(
    'POST',
    `/api/print/drafts/${draft.id}/slice`,
    { revision: draft.revision },
    cookie,
  )

/** The worker's half: a READY result with a .3mf and a preview. */
async function finishSlice(requestId: string, grams = 36.2) {
  const output = await prisma.storedFile.create({
    data: {
      kind: FileKind.PRINT_SLICE,
      mimeType: 'model/3mf',
      byteSize: 4,
      originalName: `${PREFIX}plate.3mf`,
      data: new Uint8Array([80, 75, 3, 4]),
    },
  })
  const preview = await prisma.storedFile.create({
    data: {
      kind: FileKind.PRINT_PREVIEW,
      mimeType: 'application/octet-stream',
      byteSize: 3,
      originalName: `${PREFIX}preview.rcpv`,
      data: new Uint8Array([1, 2, 3]),
    },
  })
  await prisma.printSlice.update({
    where: { requestId },
    data: {
      state: SlicerJobState.READY,
      outputFileId: output.id,
      previewFileId: preview.id,
      estimatedGrams: grams,
      estimatedSeconds: 3_600,
      layerCount: 100,
      finishedAt: new Date(),
    },
  })
  return { output: output.id, preview: preview.id }
}

/** A draft sliced and ready to send. */
async function slicedDraft(): Promise<Draft> {
  const draft = await newDraft()
  expect((await slice(draft)).status).toBe(200)
  await finishSlice(draft.id)
  return read(draft.id)
}

const submit = (draft: Draft, body: Record<string, unknown> = {}) =>
  send('POST', `/api/print/drafts/${draft.id}/submit`, {
    revision: draft.revision,
    ...body,
  })

const settle = (id: string, body: unknown) =>
  send('PATCH', `/api/officer/print/${id}`, body, officerCookie)

type Workspace = {
  profiles: {
    printers: {
      id: string
      label: string
      bed: { width: number }
      processes: { id: string; label: string; description: string; values: Record<string, unknown> }[]
    }[]
    filaments: { id: string; label: string; printers: string[] }[]
  }
  workerOnline: boolean
}

const workspace = async () => {
  const response = await app.request('/api/print/workspace', {
    headers: { cookie: memberCookie },
  })
  expect(response.status).toBe(200)
  return (await response.json()) as Workspace
}

describe('the workspace', () => {
  it('names the printers with their processes and bed, the filaments, and whether the slicer is up', async () => {
    const body = await workspace()
    const printer = body.profiles.printers.find((p) => p.id === ids.printer)!
    expect(printer.processes.map((process) => process.label)).toEqual(['Standard', 'Q', 'Q-S'])
    expect(printer.processes[0]!.values['wall_loops']).toBe(2)
    // Nobody described it, so it's described from its walls and infill.
    expect(printer.processes[0]!.description).toBe('2 walls, 15% line')
    expect(printer.bed.width).toBe(256)
    const fits = (id: string) => body.profiles.filaments.find((f) => f.id === id)?.printers
    expect(fits(ids.pla)).toEqual([ids.printer])
    expect(fits(ids.petg)).toEqual([ids.printer])
    expect(fits(ids.tpu)).toEqual([ids.otherPrinter])
    expect(body.workerOnline).toBe(true)
    // Names and numbers only.
    expect(JSON.stringify(body)).not.toContain('sha256')
    expect(JSON.stringify(body)).not.toContain('"resolved"')
  })

  it('leaves out what members can’t use', async () => {
    await prisma.slicerProfile.update({ where: { id: ids.q }, data: { offered: false } })
    await prisma.slicerProfile.update({ where: { id: ids.qs }, data: { state: SlicerJobState.QUEUED } })
    // Nothing to slice the other printer with, so it isn't a choice, and neither is its filament.
    await prisma.slicerProfile.delete({ where: { id: ids.otherProcess } })
    const body = await workspace()
    const printer = body.profiles.printers.find((p) => p.id === ids.printer)!
    expect(printer.processes.map((process) => process.label)).toEqual(['Standard'])
    expect(body.profiles.printers.some((p) => p.id === ids.otherPrinter)).toBe(false)
    expect(body.profiles.filaments.some((f) => f.id === ids.tpu)).toBe(false)
  })
})

describe('the training gate', () => {
  const untrain = () =>
    prisma.user.update({ where: { id: memberId }, data: { slicerTrainedAt: null } })

  it('keeps the slicer shut until the training is finished, officers included', async () => {
    const draft = await newDraft()
    await untrain()
    await prisma.user.update({
      where: { email: email('officer') },
      data: { slicerTrainedAt: null },
    })
    const refused = [
      await app.request('/api/print/workspace', { headers: { cookie: memberCookie } }),
      await app.request('/api/print/workspace', { headers: { cookie: officerCookie } }),
      await createDraft(),
      await send('PATCH', `/api/print/drafts/${draft.id}`, { revision: draft.revision, overrides: {} }),
      await slice(draft),
      await send('POST', `/api/print/drafts/${draft.id}/submit`, { revision: draft.revision }),
      await send('POST', `/api/print/${draft.id}/unsubmit`, {}),
    ]
    for (const response of refused) {
      expect(response.status).toBe(403)
      expect(((await response.json()) as { error: string }).error).toMatch(/slicer training/)
    }
    // Reading and throwing away a plate already made still work.
    expect((await app.request('/api/print/drafts', { headers: { cookie: memberCookie } })).status).toBe(200)
    expect(
      (await app.request(`/api/print/drafts/${draft.id}`, { method: 'DELETE', headers: { cookie: memberCookie } }))
        .status,
    ).toBe(200)
  })

  it('records the training once, without dues, and opens the slicer', async () => {
    await untrain()
    await prisma.user.update({ where: { id: memberId }, data: { duesPaidThrough: null } })
    const first = await send('POST', '/api/print/training', {})
    expect(first.status).toBe(200)
    const { trainedAt } = (await first.json()) as { trainedAt: string }
    expect(Date.now() - new Date(trainedAt).getTime()).toBeLessThan(60_000)
    const again = (await (await send('POST', '/api/print/training', {})).json()) as { trainedAt: string }
    expect(again.trainedAt).toBe(trainedAt)

    const status = (await (
      await app.request('/api/dues/status', { headers: { cookie: memberCookie } })
    ).json()) as { membership: { slicerTrained: boolean } }
    expect(status.membership.slicerTrained).toBe(true)

    await prisma.user.update({ where: { id: memberId }, data: { duesPaidThrough: PAID_UP } })
    expect((await createDraft()).status).toBe(201)
  })

  it('counts the required chapters as done once the training is', async () => {
    await untrain()
    await prisma.slicerTraining.delete({ where: { userId: memberId } })
    const body = (await (await send('POST', '/api/print/training', {})).json()) as {
      chapters: string[]
    }
    expect(body.chapters).toEqual([...REQUIRED_CHAPTERS])
  })
})

describe('the training chapters', () => {
  /** Only the required chapters, as somebody who has just finished them. */
  const basicsOnly = (...more: string[]) =>
    prisma.slicerTraining.update({
      where: { userId: memberId },
      data: { chapters: [...REQUIRED_CHAPTERS, ...more] },
    })
  const errorOf = async (response: Response) =>
    ((await response.json()) as { error: string }).error
  const edit = (draft: Draft, body: Record<string, unknown>) =>
    send('PATCH', `/api/print/drafts/${draft.id}`, { revision: draft.revision, ...body })
  const place = (body: Record<string, unknown>) =>
    send('PUT', '/api/print/training', { steps: [], at: null, restarted: [], chapters: [], ...body })

  it('keeps where somebody is, and only ever adds chapters', async () => {
    await prisma.slicerTraining.delete({ where: { userId: memberId } })
    const empty = await app.request('/api/print/training', { headers: { cookie: memberCookie } })
    expect(await empty.json()).toEqual({
      steps: [],
      at: null,
      restarted: [],
      chapters: [],
      trainedAt: TRAINED.toISOString(),
    })

    const saved = await place({
      steps: ['what-slicing-is', 'try-camera', 'what-slicing-is'],
      at: 'try-placing',
      restarted: ['try-camera'],
      chapters: ['basics', 'no-such-chapter'],
    })
    expect(saved.status).toBe(200)
    expect(await saved.json()).toMatchObject({
      steps: ['what-slicing-is', 'try-camera'],
      at: 'try-placing',
      restarted: ['try-camera'],
      chapters: ['basics'],
    })

    // A tab left open from before moves the place back, but can't take a chapter away.
    const stale = await place({ steps: ['what-slicing-is'], at: 'what-slicing-is' })
    expect(await stale.json()).toMatchObject({
      steps: ['what-slicing-is'],
      at: 'what-slicing-is',
      restarted: [],
      chapters: ['basics'],
    })
    expect((await place({ at: 'Not a step!' })).status).toBe(400)
  })

  it('tells the workspace which chapters are done', async () => {
    await basicsOnly('adhesion')
    const response = await app.request('/api/print/workspace', { headers: { cookie: memberCookie } })
    expect(((await response.json()) as { chapters: string[] }).chapters).toEqual([
      ...REQUIRED_CHAPTERS,
      'adhesion',
    ])
  })

  it('locks every setting outside the basics until its chapter is done', async () => {
    const draft = await newDraft()
    await basicsOnly()
    const walls = await edit(draft, { overrides: { wall_loops: 4 } })
    expect(walls.status).toBe(403)
    expect(await errorOf(walls)).toBe('To change Walls, take its chapter of the slicer training first.')
    // Placing parts needs nothing more.
    const moved = await edit(draft, { objects: draft.objects.map((o) => ({ ...o, x: 100 })) })
    expect(moved.status).toBe(200)

    expect((await place({ chapters: ['strength'] })).status).toBe(200)
    expect((await edit(await read(draft.id), { overrides: { wall_loops: 4 } })).status).toBe(200)
    // The brim is another chapter's.
    const brim = await edit(await read(draft.id), {
      overrides: { wall_loops: 4, brim_type: 'outer_only' },
    })
    expect(brim.status).toBe(403)
    expect((await read(draft.id)).overrides).toEqual({ wall_loops: 4 })
  })

  it('lets a locked setting go back to the process, and leaves one already changed alone', async () => {
    const draft = await newDraft()
    await prisma.printRequest.update({
      where: { id: draft.id },
      data: { overrides: { wall_loops: 4, sparse_infill_density: 30 } },
    })
    await basicsOnly()
    expect((await edit(draft, { overrides: { wall_loops: 4 } })).status).toBe(200)
    expect((await read(draft.id)).overrides).toEqual({ wall_loops: 4 })
  })

  it('lets vase mode’s chapter switch supports off, and nothing else of theirs', async () => {
    const draft = await newDraft()
    await basicsOnly('others')
    expect((await edit(draft, { overrides: { spiral_mode: true, enable_support: false } })).status).toBe(200)
    const type = await edit(await read(draft.id), {
      overrides: { spiral_mode: true, enable_support: false, support_type: 'normal(auto)' },
    })
    expect(type.status).toBe(403)
  })

  it('keeps the printer, filament and process to their chapter, unless an officer took one away', async () => {
    const draft = await newDraft()
    await basicsOnly()
    const petg = await edit(draft, { filamentId: ids.petg })
    expect(petg.status).toBe(403)
    expect(await errorOf(petg)).toBe('To choose the filament, take its chapter of the slicer training first.')
    // Naming the one it has already isn't a change.
    expect((await edit(draft, { filamentId: ids.pla })).status).toBe(200)

    await prisma.slicerProfile.update({ where: { id: ids.pla }, data: { offered: false } })
    expect((await edit(await read(draft.id), { filamentId: ids.petg })).status).toBe(200)
    // The process is still offered, so it still can't change.
    expect((await edit(await read(draft.id), { processId: ids.q })).status).toBe(403)

    await basicsOnly('materials')
    expect((await edit(await read(draft.id), { processId: ids.q })).status).toBe(200)
  })

  it('starts a new plate on the defaults, without locked settings', async () => {
    await basicsOnly()
    const brim = await createDraft(memberCookie, {
      settings: settings({ overrides: { brim_type: 'outer_only' } }),
    })
    expect(brim.status).toBe(403)

    // The first offered printer may be one of the club's, so the defaults are read, not assumed.
    const offered = (await workspace()).profiles
    const first = offered.printers[0]!
    const response = await createDraft(memberCookie, {
      settings: settings({ processId: ids.q, filamentId: ids.petg }),
    })
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({
      printerId: first.id,
      processId: first.processes[0]!.id,
      filamentId: offered.filaments.find((f) => f.printers.includes(first.id))!.id,
    })
  })
})

describe('drafts', () => {
  it('starts a private draft with one model and one copy', async () => {
    const draft = await newDraft()
    expect(draft).toMatchObject({
      status: 'DRAFT',
      revision: 1,
      printerId: ids.printer,
      processId: ids.standard,
      filamentId: ids.pla,
      slicedWith: { printer: 'printer', process: 'Standard', filament: 'PLA' },
    })
    expect(draft.models).toHaveLength(1)
    expect(draft.models[0]!.meshState).toBe('READY')
    expect(draft.objects).toHaveLength(1)
    expect(draft.objects[0]!.name).toBe(`${PREFIX}cube`)
    expect(draft.expiresAt).not.toBeNull()

    // Not in the member's history, and nowhere an officer can see.
    const history = (await (
      await app.request('/api/me/print-requests', { headers: { cookie: memberCookie } })
    ).json()) as { id: string }[]
    expect(history.some((row) => row.id === draft.id)).toBe(false)
    const queue = (await (
      await app.request('/api/officer/print-queue?all=1', {
        headers: { cookie: officerCookie },
      })
    ).json()) as { id: string }[]
    expect(queue.some((row) => row.id === draft.id)).toBe(false)
    expect((await settle(draft.id, { status: 'PRINTING' })).status).toBe(404)
  })

  it('keeps a member to their draft limit', async () => {
    env.PRINT_DRAFT_MAX = 2
    await newDraft()
    await newDraft()
    const third = await createDraft()
    expect(third.status).toBe(409)
  })

  it.each([
    [
      'a file that isn’t a model',
      () => ({ file: new TextEncoder().encode('%PDF-1.4'), name: 'x.stl' }),
    ],
    [
      'settings out of bounds',
      () => ({ settings: settings({ overrides: { layer_height: 0.5 } }) }),
    ],
    [
      'a setting members can’t change',
      () => ({ settings: settings({ overrides: { nozzle_temperature: 260 } }) }),
    ],
    ['the old way of naming a preset', () => ({ settings: { material: 'PLA', preset: 'STANDARD', overrides: {} } })],
  ])('refuses %s', async (_case, options) => {
    const response = await createDraft(memberCookie, options())
    expect(response.status).toBe(400)
  })

  it.each([
    ['a process for another printer', () => settings({ processId: ids.otherProcess })],
    ['a filament set up for another printer', () => settings({ filamentId: ids.tpu })],
    ['a filament named as the process', () => settings({ processId: ids.pla })],
    ['a profile that doesn’t exist', () => settings({ filamentId: 'nope' })],
  ])('refuses %s', async (_case, choice) => {
    const response = await createDraft(memberCookie, { settings: choice() })
    expect(response.status).toBe(409)
  })

  it('refuses a hidden filament, or one still being set up', async () => {
    await prisma.slicerProfile.update({ where: { id: ids.pla }, data: { offered: false } })
    const hidden = await createDraft()
    expect(hidden.status).toBe(409)
    expect(((await hidden.json()) as { error: string }).error).toContain("isn't offered any more")
    await prisma.slicerProfile.update({
      where: { id: ids.pla },
      data: { offered: true, state: SlicerJobState.RUNNING },
    })
    expect((await createDraft()).status).toBe(409)
  })

  it('is invisible to everybody else', async () => {
    const draft = await newDraft()
    expect(
      (
        await app.request(`/api/print/drafts/${draft.id}`, {
          headers: { cookie: otherCookie },
        })
      ).status,
    ).toBe(404)
    expect(
      (await send('PATCH', `/api/print/drafts/${draft.id}`, { revision: 1 }, otherCookie))
        .status,
    ).toBe(404)
    const mesh = await app.request(`/api/print/models/${draft.models[0]!.id}/mesh`, {
      headers: { cookie: otherCookie },
    })
    expect(mesh.status).toBe(404)
    const own = await app.request(`/api/print/models/${draft.models[0]!.id}/mesh`, {
      headers: { cookie: memberCookie },
    })
    expect(own.status).toBe(200)
    expect(new Uint8Array(await own.arrayBuffer())).toEqual(cube())
  })
})

describe('editing the plate', () => {
  it('refuses an edit made against an old revision', async () => {
    const draft = await newDraft()
    const first = await send('PATCH', `/api/print/drafts/${draft.id}`, {
      revision: 1,
      processId: ids.q,
    })
    expect(first.status).toBe(200)
    expect(((await first.json()) as Draft).revision).toBe(2)

    const stale = await send('PATCH', `/api/print/drafts/${draft.id}`, {
      revision: 1,
      processId: ids.qs,
    })
    expect(stale.status).toBe(409)
    expect((await read(draft.id)).processId).toBe(ids.q)
  })

  it('moves to another printer with its process, and keeps the labels in step', async () => {
    const draft = await newDraft()
    const lonely = await send('PATCH', `/api/print/drafts/${draft.id}`, {
      revision: 1,
      printerId: ids.otherPrinter,
    })
    expect(lonely.status).toBe(409)
    const moved = await send('PATCH', `/api/print/drafts/${draft.id}`, {
      revision: 1,
      printerId: ids.otherPrinter,
      processId: ids.otherProcess,
      filamentId: ids.tpu,
    })
    expect(moved.status).toBe(200)
    expect(((await moved.json()) as Draft).slicedWith).toEqual({
      printer: 'other-printer',
      process: 'Other',
      filament: 'TPU',
    })
  })

  it('lets a member change the rest of a plate whose filament was hidden, but not slice it', async () => {
    const draft = await newDraft()
    await prisma.slicerProfile.update({ where: { id: ids.pla }, data: { offered: false } })
    const edited = await send('PATCH', `/api/print/drafts/${draft.id}`, {
      revision: 1,
      processId: ids.q,
    })
    expect(edited.status).toBe(200)
    const blocked = await slice((await edited.json()) as Draft)
    expect(blocked.status).toBe(409)
    expect(((await blocked.json()) as { error: string }).error).toContain('PLA')
  })

  it('asks for another filament once the one it had is deleted', async () => {
    const draft = await slicedDraft()
    await prisma.slicerProfile.delete({ where: { id: ids.pla } })
    const after = await read(draft.id)
    expect(after.filamentId).toBeNull()
    // The record keeps the name it had.
    expect(after.slicedWith.filament).toBe('PLA')
    expect(after.slice?.current).toBe(false)
    expect((await slice(after)).status).toBe(409)
    const fixed = await send('PATCH', `/api/print/drafts/${draft.id}`, {
      revision: after.revision,
      filamentId: ids.petg,
    })
    expect(fixed.status).toBe(200)
    expect(((await fixed.json()) as Draft).slicedWith.filament).toBe('PETG')
  })

  it('copies share one model, and a model with no copies left waits for undo', async () => {
    const draft = await newDraft()
    const model = draft.models[0]!
    const original = draft.objects[0]!
    const copy = {
      ...original,
      ...placed(60, 60),
      modelId: model.id,
      name: original.name,
    }

    const doubled = (await (
      await send('PATCH', `/api/print/drafts/${draft.id}`, {
        revision: 1,
        objects: [original, copy],
      })
    ).json()) as Draft
    expect(doubled.objects).toHaveLength(2)
    expect(doubled.models).toHaveLength(1)

    const fileId = (
      await prisma.printModel.findUniqueOrThrow({ where: { id: model.id } })
    ).fileId!
    const emptied = await send('PATCH', `/api/print/drafts/${draft.id}`, {
      revision: 2,
      objects: [],
    })
    expect(emptied.status).toBe(200)
    expect(await prisma.storedFile.findUnique({ where: { id: fileId } })).not.toBeNull()

    // Undo: the copy comes back on the model that was kept.
    const restored = await send('PATCH', `/api/print/drafts/${draft.id}`, {
      revision: 3,
      objects: [original],
    })
    expect(restored.status).toBe(200)
    expect(((await restored.json()) as Draft).objects).toHaveLength(1)
  })

  it('sends a plate without the models nothing on it uses', async () => {
    const draft = await newDraft()
    const form = new FormData()
    form.append('file', new File([cube()], `${PREFIX}second.stl`))
    form.append('revision', '1')
    form.append('object', JSON.stringify(placed(60, 60)))
    const added = (await (
      await app.request(`/api/print/drafts/${draft.id}/models`, {
        method: 'POST',
        body: form,
        headers: { cookie: memberCookie },
      })
    ).json()) as Draft & { fileName: string }
    const second = added.models[1]!
    const secondFile = (
      await prisma.printModel.findUniqueOrThrow({ where: { id: second.id } })
    ).fileId!

    const kept = (await (
      await send('PATCH', `/api/print/drafts/${draft.id}`, {
        revision: 2,
        objects: [draft.objects[0]!],
      })
    ).json()) as Draft & { fileName: string }
    expect(kept.models).toHaveLength(2)
    expect(kept.fileName).toBe(`${PREFIX}cube.stl`)

    expect((await slice(kept)).status).toBe(200)
    await finishSlice(draft.id)
    expect((await submit(kept)).status).toBe(200)
    expect(await prisma.printModel.findUnique({ where: { id: second.id } })).toBeNull()
    expect(await prisma.storedFile.findUnique({ where: { id: secondFile } })).toBeNull()
  })

  it('stores only the settings that were changed, and refuses one out of bounds', async () => {
    const draft = await newDraft()
    const edited = (await (
      await send('PATCH', `/api/print/drafts/${draft.id}`, {
        revision: 1,
        overrides: { wall_loops: 4, sparse_infill_pattern: 'gyroid' },
      })
    ).json()) as Draft
    expect(edited.overrides).toEqual({ wall_loops: 4, sparse_infill_pattern: 'gyroid' })

    const bad = await send('PATCH', `/api/print/drafts/${draft.id}`, {
      revision: 2,
      overrides: { wall_loops: 40 },
    })
    expect(bad.status).toBe(400)
  })

  it('won’t let one plate take over another plate’s object', async () => {
    const mine = await newDraft()
    const theirs = await newDraft(otherCookie)
    const stolen = { ...theirs.objects[0]!, modelId: mine.models[0]!.id }
    const response = await send('PATCH', `/api/print/drafts/${mine.id}`, {
      revision: 1,
      objects: [mine.objects[0]!, stolen],
    })
    expect(response.status).toBe(409)
  })

  it('adds a STEP model that waits for the worker before the plate can slice', async () => {
    const draft = await newDraft()
    const form = new FormData()
    form.append('file', new File([stepFile()], `${PREFIX}bracket.step`))
    form.append('revision', '1')
    form.append('object', JSON.stringify(placed(60, 60)))
    const added = await app.request(`/api/print/drafts/${draft.id}/models`, {
      method: 'POST',
      body: form,
      headers: { cookie: memberCookie },
    })
    expect(added.status).toBe(200)
    const body = (await added.json()) as Draft
    expect(body.models.map((model) => model.meshState)).toEqual(['READY', 'QUEUED'])
    expect(body.revision).toBe(2)

    const refused = await slice(body)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ error: expect.stringContaining('STEP') })
  })
})

describe('slicing', () => {
  it('queues one job with the plate frozen in it, and reuses it for the same plate', async () => {
    const draft = await newDraft()
    expect((await slice(draft)).status).toBe(200)
    const job = await prisma.printSlice.findUniqueOrThrow({
      where: { requestId: draft.id },
    })
    expect(job.state).toBe('QUEUED')
    expect(job.spec).toMatchObject({
      profiles: {
        printer: { id: ids.printer, sha256: 'printer-1' },
        process: { id: ids.standard, sha256: 'Standard-1' },
        filament: { id: ids.pla, sha256: 'PLA-1' },
      },
      objects: [{ x: 128, y: 128 }],
    })

    expect((await slice(draft)).status).toBe(200)
    const again = await prisma.printSlice.findUniqueOrThrow({
      where: { requestId: draft.id },
    })
    expect(again.requestedAt).toEqual(job.requestedAt)
  })

  it('makes a READY slice stale on an edit, and current again when the edit is undone', async () => {
    const draft = await slicedDraft()
    expect(draft.slice).toMatchObject({
      state: 'READY',
      current: true,
      estimatedGrams: 36.2,
    })

    const moved = { ...draft.objects[0]!, x: 100 }
    const edited = (await (
      await send('PATCH', `/api/print/drafts/${draft.id}`, {
        revision: draft.revision,
        objects: [moved],
      })
    ).json()) as Draft
    expect(edited.slice?.current).toBe(false)
    expect((await submit(edited)).status).toBe(409)

    const back = (await (
      await send('PATCH', `/api/print/drafts/${draft.id}`, {
        revision: edited.revision,
        objects: [draft.objects[0]!],
      })
    ).json()) as Draft
    expect(back.slice?.current).toBe(true)
  })

  it('makes a slice stale when a profile on it is replaced, but not when one is renamed', async () => {
    const draft = await slicedDraft()
    await prisma.slicerProfile.update({ where: { id: ids.pla }, data: { label: 'Silk PLA' } })
    expect((await read(draft.id)).slice?.current).toBe(true)
    await prisma.slicerProfile.update({ where: { id: ids.pla }, data: { sha256: 'PLA-2' } })
    const replaced = await read(draft.id)
    expect(replaced.slice?.current).toBe(false)
    expect((await submit(replaced)).status).toBe(409)
  })

  it('refuses vase mode Orca won’t slice, saying what to change, before anything is queued', async () => {
    const draft = await newDraft()
    const vase = async (revision: number, overrides: Record<string, unknown>) =>
      (await (
        await send('PATCH', `/api/print/drafts/${draft.id}`, { revision, overrides })
      ).json()) as Draft

    // The fixture processes have supports on, like the club's.
    const supported = await slice(await vase(1, { spiral_mode: true }))
    expect(supported.status).toBe(409)
    expect(((await supported.json()) as { error: string }).error).toMatch(/can't have supports/)

    const walls = await slice(await vase(2, { spiral_mode: true, enable_support: false, wall_loops: 4 }))
    expect(walls.status).toBe(409)
    expect(((await walls.json()) as { error: string }).error).toContain('Reset Walls')
    expect(await prisma.printSlice.count({ where: { requestId: draft.id } })).toBe(0)

    expect((await slice(await vase(3, { spiral_mode: true, enable_support: false }))).status).toBe(200)
  })

  it('refuses while another of the member’s plates is slicing', async () => {
    const first = await newDraft()
    const second = await newDraft()
    expect((await slice(first)).status).toBe(200)
    expect((await slice(second)).status).toBe(409)
  })

  it('counts presses against the hourly budget', async () => {
    env.PRINT_SLICES_PER_HOUR = 1
    const draft = await newDraft()
    expect((await slice(draft)).status).toBe(200)
    await finishSlice(draft.id)
    const edited = (await (
      await send('PATCH', `/api/print/drafts/${draft.id}`, { revision: 1, processId: ids.q })
    ).json()) as Draft
    expect((await slice(edited)).status).toBe(429)
  })

  it('refuses when no worker has been heard from', async () => {
    const live = await prisma.slicerWorker.count({
      where: { id: { not: WORKER }, seenAt: { gte: new Date(Date.now() - 90_000) } },
    })
    // A real worker heartbeating into this database would answer for itself.
    if (live > 0) return
    await prisma.slicerWorker.deleteMany({ where: { id: WORKER } })
    const draft = await newDraft()
    expect((await slice(draft)).status).toBe(503)
  })

  it('serves the preview to its owner only', async () => {
    const draft = await slicedDraft()
    const own = await app.request(`/api/print/drafts/${draft.id}/preview`, {
      headers: { cookie: memberCookie },
    })
    expect(own.status).toBe(200)
    expect(new Uint8Array(await own.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    const other = await app.request(`/api/print/drafts/${draft.id}/preview`, {
      headers: { cookie: otherCookie },
    })
    expect(other.status).toBe(404)
  })
})

describe('submitting', () => {
  it('needs a current slice', async () => {
    const draft = await newDraft()
    expect((await submit(draft)).status).toBe(409)
  })

  it('sends the plate to the queue with its estimate, once', async () => {
    const draft = await slicedDraft()
    const response = await submit(draft, { projectId, notes: 'Black please' })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      status: 'PENDING',
      estimatedGrams: 36.2,
      estimatedSeconds: 3_600,
      notes: 'Black please',
      project: { id: projectId },
    })
    const row = await prisma.printRequest.findUniqueOrThrow({ where: { id: draft.id } })
    expect(row.submittedAt).not.toBeNull()
    expect(notifyPrintChannel).toHaveBeenCalledTimes(1)
    expect(vi.mocked(notifyPrintChannel).mock.calls[0]![0]).toContain('about 37 g')
    expect(vi.mocked(notifyPrintChannel).mock.calls[0]![0]).toContain('PLA, Standard on the printer')

    const queue = (await (
      await app.request('/api/officer/print-queue', {
        headers: { cookie: officerCookie },
      })
    ).json()) as { id: string; sliceFile: unknown; slicedWith: unknown }[]
    expect(queue.find((item) => item.id === draft.id)).toMatchObject({
      slicedWith: { printer: 'printer', process: 'Standard', filament: 'PLA' },
      sliceFile: { layers: 100 },
    })

    // Not a draft any more, so it can't be sent twice.
    expect((await submit({ ...draft, revision: row.revision })).status).toBe(404)
  })

  it('refuses a filament hidden since the slice, the way the spool ran out', async () => {
    const draft = await slicedDraft()
    await prisma.slicerProfile.update({ where: { id: ids.pla }, data: { offered: false } })
    // The slice stops being current, so nothing offers to send it.
    expect((await read(draft.id)).slice?.current).toBe(false)
    expect((await submit(draft)).status).toBe(409)
    const drafts = (await (
      await app.request('/api/print/drafts', { headers: { cookie: memberCookie } })
    ).json()) as { id: string; missing: string | null }[]
    expect(drafts.find((row) => row.id === draft.id)?.missing).toBe('filament')

    await prisma.slicerProfile.update({ where: { id: ids.pla }, data: { offered: true } })
    expect((await read(draft.id)).slice?.current).toBe(true)
    expect((await submit(draft)).status).toBe(200)
  })

  it('records the labels it was sent under, whatever happens to the profiles after', async () => {
    const draft = await slicedDraft()
    expect((await submit(draft)).status).toBe(200)
    await prisma.slicerProfile.delete({ where: { id: ids.printer } })
    const history = (await (
      await app.request('/api/me/print-requests', { headers: { cookie: memberCookie } })
    ).json()) as { id: string; slicedWith: unknown }[]
    expect(history.find((row) => row.id === draft.id)?.slicedWith).toEqual({
      printer: 'printer',
      process: 'Standard',
      filament: 'PLA',
    })
  })

  it('refuses a project the member isn’t on', async () => {
    const draft = await slicedDraft()
    const other = await prisma.project.create({
      data: {
        slug: `${PREFIX}other`,
        title: 'Not Theirs',
        termYear: 2035,
        termSeason: Season.FALL,
      },
    })
    expect((await submit(draft, { projectId: other.id })).status).toBe(403)
  })

  it('can be taken back to edit until an officer starts it', async () => {
    const draft = await slicedDraft()
    await submit(draft)
    const back = await send('POST', `/api/print/${draft.id}/unsubmit`, {})
    expect(back.status).toBe(200)
    expect(await back.json()).toMatchObject({ status: 'DRAFT' })

    const again = await read(draft.id)
    await submit(again)
    await settle(draft.id, { status: 'PRINTING' })
    expect((await send('POST', `/api/print/${draft.id}/unsubmit`, {})).status).toBe(409)
  })
})

describe('the officer’s side', () => {
  it('downloads the .3mf, for officers only', async () => {
    const draft = await slicedDraft()
    // A draft's file is its owner's business.
    expect(
      (
        await app.request(`/api/officer/print/${draft.id}/slice-file`, {
          headers: { cookie: officerCookie },
        })
      ).status,
    ).toBe(404)

    await submit(draft)
    const file = await app.request(`/api/officer/print/${draft.id}/slice-file`, {
      headers: { cookie: officerCookie },
    })
    expect(file.status).toBe(200)
    expect(file.headers.get('content-type')).toBe('model/3mf')
    expect(file.headers.get('content-disposition')).toMatch(
      /^attachment; filename=".+\.3mf"$/,
    )
    expect(
      (
        await app.request(`/api/officer/print/${draft.id}/slice-file`, {
          headers: { cookie: memberCookie },
        })
      ).status,
    ).toBe(403)
  })

  it('charges the estimate, to the hundredth, when MARK DONE names no figure', async () => {
    const draft = await slicedDraft()
    await submit(draft)
    const files = await prisma.printSlice.findUniqueOrThrow({
      where: { requestId: draft.id },
    })
    const modelFile = (
      await prisma.printModel.findFirstOrThrow({ where: { requestId: draft.id } })
    ).fileId!

    const done = await settle(draft.id, { status: 'DONE' })
    expect(done.status).toBe(200)
    expect(await done.json()).toMatchObject({ status: 'DONE', gramsUsed: 36.2 })

    // Every byte goes with the settle; the row stays as the record.
    const gone = await prisma.storedFile.count({
      where: { id: { in: [modelFile, files.outputFileId!, files.previewFileId!] } },
    })
    expect(gone).toBe(0)
    const allowance = (await (
      await app.request('/api/me/print-allowance', { headers: { cookie: memberCookie } })
    ).json()) as { usedGrams: number }
    expect(allowance.usedGrams).toBe(36.2)
  })

  it('takes the officer’s figure over the estimate', async () => {
    const draft = await slicedDraft()
    await submit(draft)
    const done = await settle(draft.id, { status: 'DONE', gramsUsed: 52.47 })
    expect(await done.json()).toMatchObject({ gramsUsed: 52.47 })
  })

  it('still stops a personal print past the allowance unless told to go over', async () => {
    const draft = await newDraft()
    await slice(draft)
    await finishSlice(draft.id, env.PERSONAL_PRINT_GRAMS + 10)
    await submit(await read(draft.id))
    expect((await settle(draft.id, { status: 'DONE' })).status).toBe(409)
    expect((await settle(draft.id, { status: 'DONE', overAllowance: true })).status).toBe(
      200,
    )
  })

  it('refuses settings corrections on a plate its owner sliced', async () => {
    const draft = await slicedDraft()
    await submit(draft)
    const response = await settle(draft.id, {
      status: 'DONE',
      printed: {
        process: 'FDM',
        material: 'PETG',
        infillPattern: 'GRID',
        infillDensity: 20,
      },
    })
    expect(response.status).toBe(400)
  })
})

describe('fees past the allowance', () => {
  beforeEach(() => {
    fakeStripe.on = true
    fakeStripe.client.refunds.create.mockClear()
  })
  afterAll(() => {
    fakeStripe.on = false
  })

  /** A plate sent 10 g past a fresh allowance: $5. */
  async function overDraft() {
    const draft = await newDraft()
    await slice(draft)
    await finishSlice(draft.id, env.PERSONAL_PRINT_GRAMS + 10)
    return read(draft.id)
  }

  async function payFor(draft: Draft) {
    const checkout = await send('POST', `/api/print/drafts/${draft.id}/checkout`, { revision: draft.revision })
    expect(checkout.status).toBe(200)
    const { paymentIntentId, amountCents } = (await checkout.json()) as { paymentIntentId: string; amountCents: number }
    expect(amountCents).toBe(500)
    fakeStripe.intents.get(paymentIntentId)!.status = 'succeeded'
    const synced = await send('POST', '/api/print/payments/sync', { paymentIntentId })
    expect(((await synced.json()) as { status: string }).status).toBe('PAID')
  }

  it('quotes the grams over and refuses to send until they are paid', async () => {
    const draft = await overDraft()
    const quote = await send('POST', `/api/print/drafts/${draft.id}/quote`, { revision: draft.revision })
    expect(await quote.json()).toMatchObject({ overGrams: 10, feeCents: 500, dueCents: 500, paymentsEnabled: true })
    expect((await submit(draft)).status).toBe(402)
  })

  it('counts plates already sent before charging the next', async () => {
    const first = await newDraft()
    await slice(first)
    await finishSlice(first.id, env.PERSONAL_PRINT_GRAMS - 100)
    expect((await submit(await read(first.id))).status).toBe(200)

    const second = await slicedDraft()
    const quote = await send('POST', `/api/print/drafts/${second.id}/quote`, { revision: second.revision })
    expect(await quote.json()).toMatchObject({ committedGrams: env.PERSONAL_PRINT_GRAMS - 100, dueCents: 0 })
  })

  it('sends a paid plate, which needs no officer override', async () => {
    const draft = await overDraft()
    await payFor(draft)
    expect((await submit(draft)).status).toBe(200)
    expect((await settle(draft.id, { status: 'DONE' })).status).toBe(200)
  })

  it('refunds a paid plate the officer declines', async () => {
    const draft = await overDraft()
    await payFor(draft)
    expect((await submit(draft)).status).toBe(200)
    expect((await settle(draft.id, { status: 'REJECTED' })).status).toBe(200)
    await vi.waitFor(async () => {
      expect(fakeStripe.client.refunds.create).toHaveBeenCalledTimes(1)
      expect(await prisma.printPayment.findFirst({ where: { requestId: draft.id } })).toMatchObject({
        status: 'REFUNDED',
        refundedCents: 500,
      })
    })
  })

  /** Takes a sent plate back, reslices it at `grams` and reads it again. */
  async function editTo(draft: Draft, grams: number) {
    expect((await send('POST', `/api/print/${draft.id}/unsubmit`, {})).status).toBe(200)
    const back = await read(draft.id)
    await slice(back)
    await finishSlice(draft.id, grams)
    return read(draft.id)
  }

  it('lets a paid plate be edited and sent again without paying twice', async () => {
    const draft = await overDraft()
    await payFor(draft)
    expect((await submit(draft)).status).toBe(200)

    const again = await editTo(draft, env.PERSONAL_PRINT_GRAMS + 20)
    const quote = await send('POST', `/api/print/drafts/${draft.id}/quote`, { revision: again.revision })
    expect(await quote.json()).toMatchObject({ feeCents: 500, paidCents: 500, dueCents: 0 })
    expect((await submit(again)).status).toBe(200)
  })

  it('charges only the difference when an edit makes it heavier', async () => {
    const draft = await overDraft()
    await payFor(draft)
    expect((await submit(draft)).status).toBe(200)

    // 300 g over is $6, and $5 is paid.
    const heavier = await editTo(draft, env.PERSONAL_PRINT_GRAMS + 300)
    expect((await submit(heavier)).status).toBe(402)
    const checkout = await send('POST', `/api/print/drafts/${draft.id}/checkout`, { revision: heavier.revision })
    expect(await checkout.json()).toMatchObject({ amountCents: 100 })
  })

  it('lets go of a difference too small for Stripe to charge', async () => {
    const draft = await overDraft()
    await payFor(draft)
    expect((await submit(draft)).status).toBe(200)

    // 260 g over is $5.20: 20 cents more than paid.
    const heavier = await editTo(draft, env.PERSONAL_PRINT_GRAMS + 260)
    expect((await submit(heavier)).status).toBe(200)
  })

  it('refunds the fee when an edit brings it back under the allowance', async () => {
    const draft = await overDraft()
    await payFor(draft)
    expect((await submit(draft)).status).toBe(200)

    const lighter = await editTo(draft, 100)
    expect((await submit(lighter)).status).toBe(200)
    await vi.waitFor(() => {
      expect(fakeStripe.client.refunds.create).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 500 }),
        expect.anything(),
      )
    })
  })

  it('refunds a paid draft that is discarded', async () => {
    const draft = await overDraft()
    await payFor(draft)
    expect((await send('DELETE', `/api/print/drafts/${draft.id}`, {})).status).toBe(200)
    await vi.waitFor(() => {
      expect(fakeStripe.client.refunds.create).toHaveBeenCalledTimes(1)
    })
  })
})

describe('when drafts go', () => {
  it('discards a draft with its files', async () => {
    const draft = await slicedDraft()
    const response = await send('DELETE', `/api/print/drafts/${draft.id}`, {})
    expect(response.status).toBe(200)
    expect(await prisma.printRequest.findUnique({ where: { id: draft.id } })).toBeNull()
    expect(
      await prisma.storedFile.count({ where: { originalName: { startsWith: PREFIX } } }),
    ).toBe(0)
  })

  it('expires drafts left alone, and leaves ones still in use', async () => {
    const old = await newDraft()
    const fresh = await newDraft()
    await prisma.printRequest.update({
      where: { id: old.id },
      data: { createdAt: new Date('1999-12-01'), draftActiveAt: new Date('1999-12-01') },
    })
    await prisma.printRequest.update({
      where: { id: fresh.id },
      data: { createdAt: new Date('1999-12-30'), draftActiveAt: new Date('1999-12-31') },
    })

    // A 2000 clock, so no real draft is old enough to be in the window.
    await sweepPrintDrafts(new Date('2000-01-01T12:00:00'))
    expect(await prisma.printRequest.findUnique({ where: { id: old.id } })).toBeNull()
    expect(
      await prisma.printRequest.findUnique({ where: { id: fresh.id } }),
    ).not.toBeNull()
    expect(
      await prisma.storedFile.count({
        where: { createdById: memberId, kind: FileKind.PRINT_MODEL },
      }),
    ).toBe(1)
  })

  it('keeps a submitted request out of the sweep', async () => {
    const draft = await slicedDraft()
    await submit(draft)
    await prisma.printRequest.update({
      where: { id: draft.id },
      data: { createdAt: new Date('1999-12-01') },
    })
    await sweepPrintDrafts(new Date('2000-01-01T12:00:00'))
    expect(
      (await prisma.printRequest.findUniqueOrThrow({ where: { id: draft.id } })).status,
    ).toBe(PrintRequestStatus.PENDING)
  })
})
