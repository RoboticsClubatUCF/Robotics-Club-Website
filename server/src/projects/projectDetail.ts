import { prisma } from '../core/db.js'
import type { Prisma } from '../generated/prisma/client.js'
import { type ProjectMemberRank, ProjectStatus } from '../generated/prisma/enums.js'
import { documentSelect, wireDocument } from './projectDocuments.js'
import { familyTerms, newestFirst, type SemesterTerm, semestersOf, termOrder } from './semesters.js'

/**
 * A project as the public pages read it, whichever route is answering: the listing, the page, and
 * the same page for the crew of a hidden project.
 */

/** A project somebody visiting may see. Merged rows are earlier semesters, not projects. */
export const visibleProject = {
  mergedIntoId: null,
  hidden: false,
} as const satisfies Prisma.ProjectWhereInput

/** Published, and not a hidden project's. An event with no project is the club's own. */
export const publicEvent = {
  published: true,
  OR: [
    { projectId: null },
    { project: { hidden: false, mergedIntoId: null } },
    // An earlier semester's event is as public as the project it's part of now.
    { project: { mergedInto: { hidden: false } } },
  ],
} satisfies Prisma.EventWhereInput

export const projectSelect = {
  id: true,
  slug: true,
  title: true,
  summary: true,
  competition: true,
  status: true,
  // The cover, its framing, and the switch saying whether either is read. Six
  // scalars sent unconditionally: `coverOf` is one rule over all of them, and
  // sending half would make the listing and the project's page disagree.
  coverUrl: true,
  coverFromGallery: true,
  coverFocalX: true,
  coverFocalY: true,
  coverZoom: true,
  // What this project calls its sections. Null almost everywhere, and the pages
  // fall back to the standing label.
  galleryHeading: true,
  resourcesHeading: true,
  teamHeading: true,
  startedAt: true,
  completedAt: true,
  ...familyTerms,
} as const satisfies Prisma.ProjectSelect

/** The row with its semesters gathered into one list, newest first. */
export const wireProject = <
  T extends { semesters: SemesterTerm[]; mergedFrom: { semesters: SemesterTerm[] }[] },
>({
  mergedFrom,
  ...project
}: T) => ({ ...project, semesters: semestersOf({ semesters: project.semesters, mergedFrom }) })

/**
 * A project's gallery, in the order its lead arranged it.
 *
 * One declaration for two readers — the detail route and the listing under
 * `images=true` — because they must answer with the same object: a framing column
 * on one and missing from the other is a picture that silently reverts to a
 * centred crop on one page.
 */
export const gallerySelect = {
  orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  select: {
    id: true,
    url: true,
    caption: true,
    // How the picture sits in the frame. Public because the public page draws it
    // — without these every gallery reverts to a plain centred crop.
    focalX: true,
    focalY: true,
    zoom: true,
  },
} as const satisfies Prisma.ProjectSelect['images']

/**
 * The project at an address, today's or one it used to have. A merged row's address is an old
 * address of the project it went into. Null for an address nothing has had.
 */
export async function projectAt(slug: string) {
  const known = { id: true, slug: true, hidden: true } as const
  const row = await prisma.project.findUnique({
    where: { slug },
    select: { ...known, mergedInto: { select: known } },
  })
  if (row) {
    const { mergedInto, ...own } = row
    return mergedInto ?? own
  }

  const old = await prisma.projectAddress.findUnique({
    where: { slug },
    select: { project: { select: { ...known, mergedInto: { select: known } } } },
  })
  if (!old) return null
  const { mergedInto, ...own } = old.project
  return mergedInto ?? own
}

const links = {
  orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  select: { id: true, label: true, url: true },
} as const satisfies Prisma.ProjectSelect['links']

const documents = {
  // Upload order, with no sort column to override it. `id` breaks the tie
  // because uuid7 is time-ordered, so two documents published in the same
  // millisecond still come back in a stable order.
  orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }],
  select: documentSelect,
} as const satisfies Prisma.ProjectSelect['documents']

const semesters = {
  select: {
    termYear: true,
    termSeason: true,
    update: true,
    results: true,
    people: {
      where: { listed: true },
      orderBy: [{ rank: 'asc' }, { name: 'asc' }],
      select: { name: true, title: true, rank: true, teamName: true },
    },
  },
} as const satisfies Prisma.ProjectSelect['semesters']

const members = {
  where: { publiclyListed: true },
  // Leads first, then alphabetical — the same order `GET /projects/:id/team`
  // uses, for a reason the private route doesn't have: this list is re-read
  // in place when somebody joins or leaves, and an unordered read lets the
  // planner reshuffle every name on a refetch meant to add one.
  orderBy: [{ rank: 'asc' }, { user: { fullName: 'asc' } }],
  /**
   * `rank` is on the wire and `User.title` is off it. That one is the club-wide title for
   * `/members`, and has no bearing on what somebody does on a rover. `ProjectMember.title` is
   * project-scoped free text and grants nothing.
   */
  select: {
    title: true,
    rank: true,
    team: { select: { name: true } },
    user: { select: { slug: true, fullName: true, photoUrl: true } },
  },
} as const satisfies Prisma.ProjectSelect['members']

const cover = {
  coverUrl: true,
  coverFromGallery: true,
  coverFocalX: true,
  coverFocalY: true,
  coverZoom: true,
} as const

/**
 * Everything on a project's page, its history included.
 *
 * The gallery, the resource links and the documentation ride here and nowhere else: the listing
 * answers up to a hundred rows and renders none of them. `sortOrder` doesn't go on the wire. The
 * array order is the order, and sending both invites the client to disagree with itself.
 */
export async function readProjectDetail(id: string) {
  const { mergedFrom, semesters: own, ...project } = await prisma.project.findUniqueOrThrow({
    where: { id },
    select: {
      ...projectSelect,
      termYear: true,
      termSeason: true,
      description: true,
      members,
      images: gallerySelect,
      links,
      documents,
      semesters,
      mergedFrom: {
        // Newest first, so a link two old rows share stays with the later one.
        orderBy: [{ termYear: 'desc' }, { termSeason: 'desc' }],
        select: {
          termYear: true,
          termSeason: true,
          description: true,
          ...cover,
          images: { ...gallerySelect, take: 1 },
          members,
          links,
          documents,
          semesters,
        },
      },
    },
  })

  const { termYear, termSeason, ...page } = project

  // Most semesters were copied from the one before with the words and the picture untouched, and
  // the same paragraph six times down a page isn't history. Each thing shows once, on the newest
  // semester that had it, and not at all if the page above still says it.
  const seen = new Set([
    project.description?.trim(),
    pictureOf(project)?.url,
    ...project.links.map((link) => link.url),
  ])
  const firstTime = (thing: string) => {
    if (seen.has(thing)) return false
    seen.add(thing)
    return true
  }

  const history = [
    ...own.map((semester) => {
      const latest = termOrder(semester) === termOrder({ termYear, termSeason })
      // While it's running its people are `members` above. Once the project is archived it's one
      // more semester, with whoever was added to it since.
      const current = latest && project.status === ProjectStatus.IN_PROGRESS
      return {
        ...semester,
        current,
        people: current
          ? []
          : [...(latest ? project.members.map(asPast) : []), ...semester.people],
        writeUp: null,
        cover: null,
        links: [],
        documents: [],
      }
    }),
    ...mergedFrom.flatMap((row) =>
      row.semesters.map(({ people, ...semester }) => {
        // The row's own semester has its roster, its write-up and its picture. Another one
        // somebody added to it has only what they typed.
        const filed = termOrder(semester) === termOrder(row)
        const writeUp = filed ? row.description?.trim() || null : null
        const picture = filed ? pictureOf(row) : null
        return {
          ...semester,
          current: false,
          people: [
            ...(filed ? row.members.map(asPast) : []),
            ...people,
          ],
          writeUp: writeUp && firstTime(writeUp) ? writeUp : null,
          cover: picture && firstTime(picture.url) ? picture : null,
          links: filed ? row.links.filter((link) => firstTime(link.url)) : [],
          documents: filed ? row.documents.map(wireDocument) : [],
        }
      }),
    ),
  ].sort(newestFirst)

  return {
    ...page,
    semesters: history.map(({ termYear: year, termSeason: season }) => ({
      termYear: year,
      termSeason: season,
    })),
    history,
    documents: project.documents.map(wireDocument),
  }
}

/** Somebody on a live roster, as the history prints them. */
const asPast = (member: {
  title: string | null
  rank: ProjectMemberRank
  team: { name: string } | null
  user: { fullName: string }
}) => ({
  name: member.user.fullName,
  title: member.title,
  rank: member.rank,
  teamName: member.team?.name ?? null,
})

/** A row's one picture, by the rule `coverOf` draws a card with in `web/`. */
function pictureOf(row: {
  coverUrl: string | null
  coverFromGallery: boolean
  coverFocalX: number
  coverFocalY: number
  coverZoom: number
  images: { url: string; focalX: number; focalY: number; zoom: number }[]
}) {
  if (row.coverFromGallery) {
    const [first] = row.images
    return first
      ? { url: first.url, focalX: first.focalX, focalY: first.focalY, zoom: first.zoom }
      : null
  }
  return row.coverUrl
    ? { url: row.coverUrl, focalX: row.coverFocalX, focalY: row.coverFocalY, zoom: row.coverZoom }
    : null
}
