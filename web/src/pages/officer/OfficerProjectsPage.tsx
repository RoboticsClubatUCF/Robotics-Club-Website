import { InfoTip } from '../../components/shared/InfoTip'
import { useId, useState } from 'react'
import { Link, useOutletContext } from 'react-router'
import { DuesLocked } from '../../components/dashboard/DuesLocked'
import { OfficerOnly } from '../../components/dashboard/OfficerOnly'
import { isOfficer } from '../../lib/auth/session'
import { duesLocked } from '../../lib/dues/dues'
import type { DashboardContext } from '../../components/dashboard/DashboardLayout'
import {
  FormEyebrow,
  FormHeading,
  FormPanel,
  fieldClass,
  labelClass,
} from '../../components/shared/formChrome'
import { DiscordRoleHelp } from '../../components/shared/DiscordRoleHelp'
import { DraftGallery } from '../../components/projects/DraftGallery'
import { LinkRows } from '../../components/projects/LinkRows'
import { ProjectEditor } from '../../components/projects/ProjectEditor'
import { useUnsavedGuard } from '../../components/projects/useUnsavedGuard'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { deleteJson, postJson } from '../../lib/api/api'
import type {
  ApiManagedProject,
  ApiOrganizedProject,
  ApiOrganizer,
  ApiProjectDetail,
  ApiProjectImage,
  ApiProjectLink,
  ApiTermDates,
} from '../../lib/api/api'
import { explainApiError } from '../../lib/api/apiErrors'
import {
  EMPTY_DRAFT,
  draftBody,
  draftProblem,
} from '../../lib/events/meetingDraft'
import { MeetingScheduleFields } from '../../components/projects/MeetingScheduleFields'
import {
  publishDraft,
  usableLinks,
  type DraftLink,
  type NewImage,
} from '../../lib/projects/projectDraft'
import { spanOf } from '../../lib/projects/semesters'
import { useApi } from '../../lib/api/useApi'
import { SubNav } from '../../components/dashboard/SubNav'
import { SubPage } from '../../components/dashboard/SubPage'
import { OrganizeProjects } from '../../components/organize/OrganizeProjects'
import { PROJECTS_DESK_PAGES } from '../../lib/dashboard/subPages'

/**
 * The projects desk: starting one, sorting the list, and reaching the management page of any
 * of them.
 *
 * All of it is here rather than on a project's own manage page because it stays with the
 * board — which projects the club runs. Everything after that belongs to the lead.
 *
 * Appointing that lead used to be here and isn't any more. It sat on this page twice over,
 * as a field inside the create form and as a panel underneath it, and it's a decision about
 * a person rather than a project. It's one panel on the roles desk now.
 *
 * Officers and admins, and nobody else. It briefly had a second audience: somebody carrying
 * a `PROJECT_LEAD` roster label could start one project of their own. That label isn't a
 * role any more, and the delegation went with it. Authority inside a project and permission
 * to make another are different things, and the second is the board's.
 *
 * Every role check here is presentation only.
 */

const explain = (error: unknown) =>
  explainApiError(error, {
    forbidden: 'The server does not agree you are an officer.',
  })

type Part = 'all' | 'new' | 'organize'

const EYEBROW: Record<Part, string> = {
  all: '/ MANAGE · PROJECTS',
  new: '/ MANAGE · PROJECTS · NEW PROJECT',
  organize: '/ MANAGE · PROJECTS · ORGANIZE',
}

export function OfficerProjectsPage({ part }: { part: Part }) {
  const { user, membership } = useOutletContext<DashboardContext>()

  // Dues before role, because a lapsed officer is an officer and the sentence they need is
  // about a payment rather than about the board.
  if (duesLocked(membership, user.role)) {
    return <DuesLocked eyebrow={EYEBROW[part]} />
  }

  if (!isOfficer(user.role)) {
    return (
      <OfficerOnly
        eyebrow={EYEBROW[part]}
        why="Deciding which projects the club runs is board business."
      />
    )
  }

  return (
    <>
      <FormEyebrow>{EYEBROW[part]}</FormEyebrow>
      <FormHeading>Projects.</FormHeading>
      <SubNav label="Projects pages" pages={PROJECTS_DESK_PAGES} />

      {/* The list first, since that's how an officer reaches a project to fix. Creating one is
          its own sub-page: the form grows into the whole project editor, and beside the list it
          made the page four screens long. Both stay mounted, so a half-built project survives a
          look at the list. */}
      <div className="max-w-[46rem]">
        <SubPage shown={part === 'all'}>
          <EveryProject />
        </SubPage>
        <SubPage shown={part === 'new'}>
          <CreateProject />
        </SubPage>
      </div>

      {/* Mounted only while it's open, unlike the two above: a project just made has to be on
          this list. */}
      {part === 'organize' && <OrganizeProjects />}
    </>
  )
}

/**
 * Creating a project, then setting its page up without leaving the desk.
 *
 * Two steps rather than one form, because the second half genuinely can't happen first: a
 * picture and a link hang off a project id, and there's no id until the project exists.
 *
 * So the split is drawn as narrowly as that constraint actually is. Everything typeable
 * before the project exists is on the page from the start and goes up with it — the
 * description included, which is why `POST /officer/projects` takes that column. Only the
 * gallery and the resource links are gated, drawn in place under their own eyebrows while
 * they wait, each saying in one line what it's waiting for.
 *
 * The repository is one of those links now rather than a column of its own.
 *
 * The panel after that is `ProjectEditor` — the same editor the public page carries — laid
 * out in the same order under the same labels, so what changes is that two sections come
 * alive and the button reads SAVE CHANGES. Nothing moves.
 *
 * It says the project is already live, and offers to delete it. That's the price of the one
 * seam that's left: somebody who walks away mid-setup would otherwise leave an empty project
 * on the public site with nothing to say so.
 */
function CreateProject() {
  const [created, setCreated] = useState<Created | null>(null)

  if (created) {
    return (
      <SetUpProject
        created={created}
        onFinished={() => {
          setCreated(null)
        }}
      />
    )
  }

  return <CreateForm onCreated={setCreated} />
}

/**
 * What the create press produced: the project, plus the parts of it the create response
 * doesn't carry back.
 *
 * `description` is here because it's deliberately not in `managedProjectSelect` — that
 * shape feeds `/me/projects`, which every dashboard page loads. The form sent it, so the
 * form hands it over. `images` and `links` are what `publishDraft` landed, and `failures` is
 * what it couldn't — named rather than swallowed, because by then the project exists and
 * silence would read as everything having worked.
 */
type Created = {
  project: ApiManagedProject
  description: string | null
  mine: boolean
  images: ApiProjectImage[]
  links: ApiProjectLink[]
  failures: string[]
}

function CreateForm({ onCreated }: { onCreated: (created: Created) => void }) {
  const id = useId()
  const [links, setLinks] = useState<DraftLink[]>([])
  // `NewImage` rather than `DraftImage`: the editor's version of this list can also hold
  // pictures that are already on the server, and there's no project for one to be on yet.
  const [images, setImages] = useState<NewImage[]>([])
  /**
   * The meeting schedule, the one part of this form held in state rather than read out of
   * `FormData`: which fields it draws depends on the pattern chosen, and it's the same editor
   * the manage page uses.
   */
  const [meeting, setMeeting] = useState(EMPTY_DRAFT)
  // The term the create route will stamp, for the date picker's greyed days.
  const term = useApi<ApiTermDates>('/terms/current')
  const [fault, setFault] = useState('')
  const [state, setState] = useState<
    | { status: 'idle' }
    | { status: 'sending'; step: string }
    | { status: 'failed'; message: string }
  >({ status: 'idle' })

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    const form = event.currentTarget
    const data = new FormData(form)
    const value = (name: string) => {
      const raw = data.get(name)
      return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined
    }

    const description = value('description')
    const ready = usableLinks(links)

    // Refused here as well as on the server, so somebody who has just typed a page of
    // write-up isn't told about a missing checkbox by a round trip.
    const problem = draftProblem(meeting)
    setFault(problem ?? '')
    if (problem) return

    setState({ status: 'sending', step: 'CREATING…' })
    postJson<ApiManagedProject>('/officer/projects', {
      slug: value('slug'),
      title: value('title'),
      summary: value('summary'),
      competition: value('competition'),
      description,
      discordRoleId: value('discordRoleId'),
      // Required by the route, unlike everything above it but the title, slug and summary. A
      // project's meeting time is the one thing a prospective member needs and the one thing
      // nobody ever came back to fill in.
      ...draftBody(meeting),
      // No lead. Appointing one is the roles desk's job now, and the term is left off so the
      // server stamps the one we're in — which is what an officer creating a project today
      // means every time.
    })
      .then(async (project) => {
        // Past this line the project exists and is public, so nothing below may throw:
        // `publishDraft` catches its own failures and reports them, and the panel drops into
        // the editor either way with whatever landed.
        if (ready.length > 0 || images.length > 0) {
          setState({ status: 'sending', step: 'ADDING THE REST…' })
        }
        const published = await publishDraft(project.id, {
          links: ready,
          images,
        })

        form.reset()
        setMeeting(EMPTY_DRAFT)
        setLinks([])
        // Not released: the object URLs belong to the editor's rows now, and `DraftGallery`
        // unmounting is what hands back any that never landed.
        setImages([])
        setState({ status: 'idle' })

        onCreated({
          project,
          description: description ?? null,
          // Nobody is on a new project now, so the editor below always shows the officer
          // banner. It only decides which sentence is printed.
          mine: false,
          ...published,
        })
      })
      .catch((error: unknown) => {
        // Only the create request reaches here. Deliberately no `form.reset()`: the fields
        // keep what was typed, and so do the links and the pictures, so a taken slug is one
        // word to change rather than the whole page again.
        setState({ status: 'failed', message: explain(error) })
      })
  }

  const sending = state.status === 'sending'

  return (
    <FormPanel>
      <p className="text-faint mb-4 font-mono text-[10px] font-medium tracking-[0.16em]">
        CREATE A PROJECT
      </p>

      <form onSubmit={submit} className="space-y-4">
        <div className="grid-fluid gap-4 [--col-min:14rem]">
          <div>
            <label htmlFor={`${id}-title`} className={labelClass}>
              TITLE
            </label>
            <input
              id={`${id}-title`}
              name="title"
              required
              maxLength={160}
              placeholder="Title of Project"
              className={fieldClass}
              disabled={sending}
            />
          </div>
          <div>
            <label htmlFor={`${id}-slug`} className={labelClass}>
              SLUG — THE URL, /projects/…
            </label>
            <input
              id={`${id}-slug`}
              name="slug"
              required
              maxLength={60}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              title="Lowercase words joined by hyphens"
              placeholder="Project slug"
              className={fieldClass}
              disabled={sending}
            />
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center gap-1 [&>label]:mb-0">
            <label htmlFor={`${id}-summary`} className={labelClass}>
              ONE-LINE SUMMARY
            </label>
            <InfoTip label="Summary">Printed under the title on the projects list.</InfoTip>
          </div>
          <input
            id={`${id}-summary`}
            name="summary"
            required
            maxLength={500}
            placeholder="Summary of Project"
            className={fieldClass}
            disabled={sending}
          />
          {/* Required, and the only one of these four that is: this is the line the projects
              list prints under the title, so a project without one is an empty row on the
              page people browse before joining. */}
        </div>

        <div className="grid-fluid gap-4 [--col-min:14rem]">
          <div>
            <div className="mb-1.5 flex items-center gap-1 [&>label]:mb-0">
              <label htmlFor={`${id}-competition`} className={labelClass}>
                COMPETITION
              </label>
              <InfoTip label="Competition">Optional.</InfoTip>
            </div>
            <input
              id={`${id}-competition`}
              name="competition"
              maxLength={160}
              placeholder="Competition name"
              className={fieldClass}
              disabled={sending}
            />
            {/* The placeholder reads as an example to follow rather than as one option, and
                plenty of what the club builds isn't entered into anything. Blank sends
                nothing at all, which keeps the create route's optional field optional. */}
          </div>
        </div>

        {/* The schedule, and the one block on this form that refuses to be skipped. It sits
            above the write-up because it's a fact somebody already knows when they open this
            page, and the write-up is the part they'll go away and come back to. */}
        <div className="border-rule border-t pt-5">
          <p className="text-faint mb-4 font-mono text-[10px] font-medium tracking-[0.16em]">
            MEETING SCHEDULE
          </p>
          <MeetingScheduleFields
            draft={meeting}
            disabled={sending}
            term={term.status === 'ready' ? term.data : null}
            onChange={(next) => {
              setMeeting(next)
              setFault('')
            }}
          />

          {fault && <p className="text-error mt-2 text-[13px]">{fault}</p>}
        </div>

        <div>
          <label htmlFor={`${id}-description`} className={labelClass}>
            DESCRIPTION
          </label>
          <textarea
            id={`${id}-description`}
            name="description"
            placeholder="Markdown: # for a heading, - for a list, **bold**, [text](link). Leave a blank line between paragraphs."
            maxLength={20_000}
            rows={8}
            className="textarea border-rule bg-base-200 w-full text-sm"
            disabled={sending}
          />
        </div>

        <div>
          <label htmlFor={`${id}-discord`} className={labelClass}>
            DISCORD ROLE
          </label>
          <input
            id={`${id}-discord`}
            name="discordRoleId"
            inputMode="numeric"
            pattern="\d{17,20}"
            placeholder="Discord role ID"
            className={fieldClass}
            disabled={sending}
          />
          {/* Worth spelling out that this one does something, because every other field on
              this form is a label. The server checks the id against the guild's real roles
              before saving it — a wrong snowflake isn't an error at Discord and would
              otherwise match nobody for ever — and refuses the club's own roles outright. */}
          {/* The four steps that end in "Copy Role ID" used to be that one sentence, which
              was the last of them. */}
          <DiscordRoleHelp />
        </div>

        {/* Same eyebrow the editor uses, over the same list, so this section doesn't appear
            to arrive from somewhere else once the project exists. It sat above a SOURCE CODE
            box until the repository stopped being a column of its own; the links are the
            whole section now, and leaving it empty is an ordinary answer. */}
        <p className="pt-2 font-mono text-[13px] font-bold tracking-[0.2em] text-faint">
          / RESOURCES
        </p>

        <LinkRows links={links} disabled={sending} onChange={setLinks} />

        {/* The gallery, inside the form and above the button, because it's part of what the
            button sends. Pictures are held in the browser until then — see `DraftGallery`,
            the same section the editor draws once the project exists. */}
        <div className="mt-8">
          <DraftGallery
            images={images}
            disabled={sending}
            onChange={(next) => {
              // Narrowed on the way in. The shared component's list may contain stored rows;
              // this page can't produce one, and the create call below has nowhere to put one.
              setImages(next.filter((image): image is NewImage => image.kind !== 'stored'))
            }}
          />
        </div>

        <div className="border-rule mt-8 border-t pt-6">
          <button
            type="submit"
            disabled={sending}
            className="btn btn-primary btn-cta px-6 py-3 text-[13px] font-semibold disabled:opacity-60"
          >
            {sending ? state.step : 'CREATE PROJECT'}
          </button>

          {state.status === 'failed' && (
            <p role="status" className="text-[13px]">
              {state.status === 'failed' && (
                <span className="text-error">{state.message}</span>
              )}
            </p>
          )}
        </div>
      </form>
    </FormPanel>
  )
}

/**
 * What the panel becomes once the press has landed: the project's own page, in place, with
 * everything that was filled in already on it.
 *
 * `ProjectEditor` is reused wholesale rather than reassembled here — the same fields under
 * the same labels in the same order — so the page doesn't rearrange itself around the moment
 * of creation. `writingFirst` keeps the writing where the form's fields were. What changes
 * is that the slug stops being editable and CREATE PROJECT becomes SAVE CHANGES.
 *
 * It isn't a second step to complete. Everything was sent by the press; this is where
 * corrections go, and where the undo lives.
 */
function SetUpProject({
  created,
  onFinished,
}: {
  created: Created
  onFinished: () => void
}) {
  // The desk's own context, for the one thing the editor below needs a person for: a
  // document's credit has to start on somebody, and here that's the officer who just made
  // the project.
  const { user } = useOutletContext<DashboardContext>()
  const { project, images, links, failures } = created

  // Assembled rather than re-read. Everything but the write-up comes back in the create
  // response, the write-up comes from the form that sent it, and the gallery and links are
  // what the publish just landed — so a read here would be a round trip to be told what this
  // component was handed.
  const [detail, setDetail] = useState<ApiProjectDetail>({
    ...project,
    description: created.description,
    members: [],
    images,
    links,
    // Always empty here, and deliberately not part of the draft: a document needs a title, a
    // credit and a project to hang off, and this component is the editor that has all three.
    documents: [],
    semesters: [{ termYear: project.termYear, termSeason: project.termSeason }],
    history: [],
  })
  const [dirty, setDirty] = useState(false)
  const { guard, dialog } = useUnsavedGuard(dirty)
  const [doomed, setDoomed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const discard = () => {
    setBusy(true)
    setMessage('')
    deleteJson(`/projects/${project.id}`)
      .then(() => {
        setDoomed(false)
        onFinished()
      })
      .catch((error: unknown) => {
        setMessage(explain(error))
        setDoomed(false)
      })
      .finally(() => {
        setBusy(false)
      })
  }

  return (
    <FormPanel>
      <p className="text-faint mb-4 font-mono text-[10px] font-medium tracking-[0.16em]">
        SET UP · {project.title.toUpperCase()}
      </p>

      {/* Said plainly, because it's the one thing about this page that isn't obvious from
          looking at it: the project is on the public site already, not once somebody presses
          something else. */}
      <div className="border-primary/35 bg-primary/5 mb-6 border p-4">
        <p className="text-dim text-sm leading-[1.7] text-pretty">
          <strong className="text-base-content">{project.title} is live</strong>
          . It is on the projects list, and changes below appear as you save
          — from here or from{' '}
          <Link
            to={`/projects/${project.slug}`}
            className="text-primary underline underline-offset-2"
          >
            its own page
          </Link>
          , which edits itself.
        </p>
      </div>

      {/* The project was made before these failed, so the panel can't simply show a red line
          and let somebody assume nothing happened. Named one by one, above the editor that
          can fix them. */}
      {failures.length > 0 && (
        <div className="border-error/40 bg-error/5 mb-6 border p-4">
          <p className="text-base-content mb-2 text-sm leading-[1.7]">
            The project was created, but not all of it went up:
          </p>
          <ul className="text-dim list-disc space-y-1 pl-5 text-[13px] leading-[1.6]">
            {failures.map((failure) => (
              <li key={failure}>{failure}</li>
            ))}
          </ul>
        </div>
      )}

      <ProjectEditor
        project={detail}
        asOfficer={!created.mine}
        me={user}
        writingFirst
        apply={setDetail}
        onDone={guard(onFinished)}
        onDirtyChange={setDirty}
        doneLabel="FINISH — CREATE ANOTHER"
      />

      <div className="border-rule mt-8 border-t pt-5">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setDoomed(true)
          }}
          className="text-faint hover:text-error cursor-pointer font-mono text-[10px] font-medium tracking-[0.14em] transition-colors duration-200 disabled:opacity-50"
        >
          DELETE THIS PROJECT
        </button>
        <p className="text-faint mt-1.5 text-[11px] leading-[1.5]">
          If it was made by mistake.
        </p>
        {message && (
          <p role="status" className="text-error mt-2 text-[12px]">
            {message}
          </p>
        )}
      </div>

      {dialog}

      {doomed && (
        <ConfirmDialog
          title={`Delete ${project.title}?`}
          confirmLabel="DELETE IT"
          busy={busy}
          onConfirm={discard}
          onDismiss={() => {
            setDoomed(false)
          }}
        >
          <p>
            The project comes off the public list, and its lead loses the seat
            they were just given.
          </p>
          <p>Any picture uploaded to it is deleted with it.</p>
        </ConfirmDialog>
      )}
    </FormPanel>
  )
}

/**
 * The way into any project's manage page, for an officer who isn't on it.
 *
 * It points at the lead's own URL rather than an officer-only copy: they're doing the same thing
 * to the same project. What's running, and the archive behind a button with its count on it.
 *
 * ORGANIZE's list rather than the public one, since a hidden project is on this one only.
 */
function EveryProject() {
  const list = useApi<ApiOrganizer>('/officer/organize')
  const [pastOpen, setPastOpen] = useState(false)

  const all = list.status === 'ready' ? list.data.projects : []
  const running = all.filter((project) => project.status === 'IN_PROGRESS')
  const archived = all.filter((project) => project.status === 'ARCHIVED')

  return (
    <FormPanel>
      <p className="text-faint mb-4 font-mono text-[10px] font-medium tracking-[0.16em]">
        EVERY PROJECT
      </p>

      {list.status === 'loading' ? (
        <div aria-busy="true" className="bg-base-300 h-24 animate-pulse" />
      ) : list.status === 'error' ? (
        <p className="text-dim text-sm leading-[1.7]">
          We couldn&rsquo;t load the projects just now. Try again in a moment.
        </p>
      ) : (
        <>
          {running.length === 0 ? (
            <p className="text-dim text-sm leading-[1.7] text-pretty">
              {all.length === 0
                ? 'There are no projects yet. Start one under NEW PROJECT.'
                : 'Nothing is running right now.'}
            </p>
          ) : (
            <ProjectRows projects={running} />
          )}

          {archived.length > 0 && (
            <div className="border-rule mt-4 border-t pt-4">
              {/* One button in both states, so pressing it doesn't take the focus with it. */}
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                {pastOpen && (
                  <p className="text-faint font-mono text-[10px] font-medium tracking-[0.16em]">
                    ARCHIVED
                  </p>
                )}
                <PastButton
                  key="toggle"
                  open={pastOpen}
                  onClick={() => {
                    setPastOpen(!pastOpen)
                  }}
                >
                  {pastOpen
                    ? 'HIDE PAST PROJECTS'
                    : `SHOW PAST PROJECTS (${String(archived.length)})`}
                </PastButton>
              </div>
              {pastOpen && <ProjectRows projects={archived} />}
            </div>
          )}
        </>
      )}
    </FormPanel>
  )
}

function ProjectRows({ projects }: { projects: ApiOrganizedProject[] }) {
  return (
    <ul className="divide-rule divide-y">
      {projects.map((project) => (
        <li key={project.id} className="flex items-center justify-between gap-4 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{project.title}</p>
            <p className="text-faint text-[12px]">
              {spanOf(project.semesters)}
              {project.hidden && ' · Hidden'}
            </p>
          </div>
          <Link
            to={`/dashboard/projects/${project.slug}/manage`}
            aria-label={`Manage ${project.title}`}
            className="text-faint hover:text-primary shrink-0 font-mono text-[10px] font-medium tracking-[0.14em] transition-colors duration-200"
          >
            MANAGE
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** Drawn the same way in both of its states, like the archive control on `/projects` that
    this borrows its wording from. */
function PastButton({
  open,
  children,
  onClick,
}: {
  open: boolean
  children: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onClick}
      className="border-rule text-faint hover:text-primary hover:border-primary cursor-pointer border px-4 py-2 font-mono text-[10px] font-medium tracking-[0.14em] transition-colors duration-200"
    >
      {children}
    </button>
  )
}
