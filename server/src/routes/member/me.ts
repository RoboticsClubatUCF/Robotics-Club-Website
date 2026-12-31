import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { validate } from '../../core/validate.js'
import { isOfficer, membershipOf } from '../../auth/authz.js'
import { prisma } from '../../core/db.js'
import {
  asMemberEvent,
  expandMeetings,
  meetingProjectSelect,
} from '../../projects/meetings.js'
import { allowanceFor } from '../../printing/printAllowance.js'
import { projectAt, publicEvent, readProjectDetail } from '../../projects/projectDetail.js'
import { pastSeats } from '../../projects/semesters.js'
import { type AuthEnv, requireAuth } from '../../auth/session.js'
import { loanSelect } from './equipment.js'
import { managedProjectSelect } from '../officer/officer.js'
import { printSelect, withGrams } from './print.js'
import { PrintRequestStatus, ProjectStatus } from '../../generated/prisma/enums.js'

/**
 * The signed-in member's own view of the club — everything here is "mine".
 *
 *   GET /api/me/projects        -> my memberships: project, rank, team
 *   GET /api/me/projects/:slug  -> a project's page, hidden ones included when they're mine
 *   GET /api/me/history         -> the semesters I was on a project before this one
 *   GET /api/me/rejoins         -> projects asking whether I'm back
 *   GET /api/me/events?from&to  -> the calendar as I see it
 *   GET /api/me/print-requests  -> my 3D print requests, newest first
 *   GET /api/me/print-allowance -> grams left for my own prints this term
 *   GET /api/me/loans           -> what I have borrowed, and asked for
 *
 * Reads only, answered per-caller, so the router lives outside `publicApi`, and
 * nothing here is rate limited — the dashboard calls these on every visit.
 */
export const me = new Hono<AuthEnv>()

/**
 * Every project I'm on the roster of, running and archived, each one flagged.
 *
 * The dashboard reads this once for the whole section and hands it to the rail, the overview and
 * every project page under it, an archived project's manage page included. So the split is a flag
 * rather than a filter. Earlier semesters are `/history`.
 */
me.get('/projects', requireAuth, async (c) => {
  const memberships = await prisma.projectMember.findMany({
    where: { userId: c.get('user').id, project: { mergedIntoId: null } },
    orderBy: { project: { title: 'asc' } },
    select: {
      rank: true,
      title: true,
      publiclyListed: true,
      team: { select: { id: true, name: true } },
      // The managed select rather than the public one: the dashboard prints the
      // meeting line, which public listings have no use for.
      project: { select: managedProjectSelect },
    },
  })

  return c.json(
    memberships.map((membership) => ({
      ...membership,
      current: membership.project.status === ProjectStatus.IN_PROGRESS,
    })),
  )
})

/** A project's page, for a hidden one: its crew and the officers see what the public can't. */
me.get('/projects/:slug', requireAuth, async (c) => {
  const user = c.get('user')
  const project = await projectAt(c.req.param('slug'))
  // The same answer for a hidden project as for none, so the address gives nothing away.
  if (!project || (project.hidden && !isOfficer(user) && !(await membershipOf(user.id, project.id)))) {
    throw new HTTPException(404, { message: 'No such project' })
  }

  return c.json(await readProjectDetail(project.id))
})

/** Every semester I was on a project, newest first, except the ones I'm on now. */
me.get('/history', requireAuth, async (c) => {
  const seats = await pastSeats(c.get('user').id)

  return c.json(
    seats.map(({ listed: _listed, project: { slug, title }, ...seat }) => ({
      ...seat,
      project: { slug, title },
    })),
  )
})

/**
 * Projects a new semester took me off, while there's still time to say I'm back. Joining and
 * `DELETE /api/projects/:id/rejoin` are the two answers.
 */
me.get('/rejoins', requireAuth, async (c) => {
  const userId = c.get('user').id
  const rejoins = await prisma.projectRejoin.findMany({
    where: {
      userId,
      until: { gt: new Date() },
      project: {
        status: ProjectStatus.IN_PROGRESS,
        mergedIntoId: null,
        // Already back, or never off it: a merge leaves a row for everybody on an older semester.
        members: { none: { userId } },
      },
    },
    orderBy: { project: { title: 'asc' } },
    select: {
      until: true,
      discordRoleId: true,
      project: { select: { id: true, slug: true, title: true } },
    },
  })

  return c.json(
    rejoins.map(({ discordRoleId, ...rejoin }) => ({
      ...rejoin,
      /** Whether there's a Discord role to lose. */
      keepsRole: discordRoleId !== null,
    })),
  )
})

/**
 * The member's calendar: everything the public sees, plus the unpublished events of the
 * projects they're on. Officers see everything.
 *
 * The window semantics are the public route's exactly, so the same month grid can sit
 * on either endpoint without events shifting between the two.
 */
me.get(
  '/events',
  requireAuth,
  validate(
    'query',
    z.object({
      from: z.iso.datetime().optional(),
      to: z.iso.datetime().optional(),
      limit: z.coerce.number().int().min(1).max(200).default(200),
    }),
  ),
  async (c) => {
    const user = c.get('user')
    const { from, to, limit } = c.req.valid('query')

    const events = await prisma.event.findMany({
      where: {
        AND: [
          ...(from
            ? [
                {
                  OR: [
                    { endsAt: { gte: new Date(from) } },
                    { endsAt: null, startsAt: { gte: new Date(from) } },
                  ],
                },
              ]
            : []),
          ...(isOfficer(user)
            ? []
            : [
                {
                  OR: [
                    publicEvent,
                    { project: { mergedIntoId: null, members: { some: { userId: user.id } } } },
                    // And its earlier semesters', for whoever is on the project now.
                    { project: { mergedInto: { members: { some: { userId: user.id } } } } },
                  ],
                },
              ]),
        ],
        ...(to ? { startsAt: { lt: new Date(to) } } : {}),
      },
      orderBy: { startsAt: 'asc' },
      take: limit,
      select: {
        id: true,
        slug: true,
        title: true,
        description: true,
        type: true,
        location: true,
        startsAt: true,
        endsAt: true,
        allDay: true,
        registrationUrl: true,
        published: true,
        projectId: true,
        teamId: true,
        createdById: true,
        googleId: true,
        project: { select: { slug: true, title: true } },
        team: { select: { name: true } },
      },
    })

    if (!from || !to) return c.json(events)

    /**
     * The meetings this person should see, on the same rule the stored rows follow:
     * everything public, plus everything on a project of theirs. The union is what stops
     * the two calendars disagreeing.
     *
     * Officers are not given every project's meetings here, unlike the stored rows.
     * Those they see because publishing is their decision and an unpublished event is
     * awaiting it; a meeting on a project switched off the public calendar is a settled
     * answer, and forty projects' Tuesdays would bury their own.
     */
    const projects = await prisma.project.findMany({
      where: {
        meetingRepeat: { not: null },
        mergedIntoId: null,
        status: ProjectStatus.IN_PROGRESS,
        OR: [
          { meetingsPublic: true, hidden: false },
          { members: { some: { userId: user.id } } },
        ],
      },
      select: meetingProjectSelect,
    })

    const meetings = (
      await expandMeetings(projects, new Date(from), new Date(to))
    ).map(asMemberEvent)

    return c.json(
      [...events, ...meetings].sort(
        (a, b) =>
          new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
      ),
    )
  },
)

/**
 * My print requests, settled ones included — `fileName`/`fileSize` survive the file's
 * deletion, so the history stays readable after the bytes go. `fileId` is null once a
 * job settles, which is how the page knows to stop offering the download.
 */
me.get('/print-requests', requireAuth, async (c) => {
  const requests = await prisma.printRequest.findMany({
    // Drafts list themselves on the slicer's own route.
    where: { userId: c.get('user').id, status: { not: PrintRequestStatus.DRAFT } },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: printSelect,
  })

  return c.json(requests.map(withGrams))
})

/**
 * What I have left to print with this term.
 *
 * Its own endpoint rather than a field on the list above, because the two answer
 * different questions and change at different moments: the list is history, this is a
 * budget, and the page reloads this after every submission.
 *
 * Not dues-gated, unlike the print router. Somebody whose dues have lapsed can't submit
 * anything, but "how much do I have left" is worth reading on the way to paying.
 */
me.get('/print-allowance', requireAuth, async (c) => {
  return c.json(await allowanceFor(c.get('user').id))
})

/** My borrowing, live asks and history together, newest first. */
me.get('/loans', requireAuth, async (c) => {
  const loans = await prisma.equipmentLoan.findMany({
    where: { userId: c.get('user').id },
    orderBy: { requestedAt: 'desc' },
    take: 50,
    select: loanSelect,
  })

  return c.json(loans)
})
