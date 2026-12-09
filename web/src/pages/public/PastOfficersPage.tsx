import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { PastOfficerForm } from '../../components/pastOfficers/PastOfficerForm'
import type { FormOutcome } from '../../components/pastOfficers/PastOfficerForm'
import { TermHeading } from '../../components/pastOfficers/TermHeading'
import { FilterChips } from '../../components/shared/FilterChips'
import { OfficerCard, officerGridClass } from '../../components/shared/OfficerCard'
import { FormEyebrow, FormHeading, fieldClass } from '../../components/shared/formChrome'
import { getJson, postJson } from '../../lib/api/api'
import type {
  ApiPastOfficerList,
  ApiPastOfficerRow,
  ApiPastOfficers,
} from '../../lib/api/api'
import { explainApiError } from '../../lib/api/apiErrors'
import { isOfficer, useSession } from '../../lib/auth/session'
import {
  ANY,
  filterPast,
  groupByTerm,
  positionsIn,
  termsIn,
} from '../../lib/officerTerms'

/**
 * `/officers`: everybody who has run this club, by term. Officers keep the list by hand on
 * this page: EDIT LIST turns on adding, editing, reordering and renaming terms. Nothing on the
 * board or anywhere else writes it.
 *
 * Search and both chip rows work the same while editing, so an officer can find somebody in a
 * long list before changing them.
 */

/** A card as either mode draws it. */
type Card = {
  id: string
  term: string
  position: string
  fullName: string
  photoUrl: string | null
  profileUrl: string | null
}

/** The editing shape drawn as a card: the account's photo wins, as it does for visitors. */
const asCard = (row: ApiPastOfficerRow): Card => ({
  id: row.id,
  term: row.term,
  position: row.position,
  fullName: row.fullName,
  photoUrl: row.user?.photoUrl ?? row.photoUrl,
  profileUrl: null,
})

const moveClass =
  'text-faint hover:text-primary aria-expanded:text-primary min-h-11 flex-1 cursor-pointer font-mono text-[11px] transition-colors duration-200 disabled:cursor-default disabled:opacity-30 wide:min-h-8 focus-visible:outline-primary focus-visible:outline-2 focus-visible:-outline-offset-2'

/** 44px for a thumb below `wide`, with the height taken back so the eyebrow row doesn't grow. */
const toggleClass =
  '-my-3.5 min-h-11 cursor-pointer font-mono text-[10px] font-medium tracking-[0.16em] text-faint transition-colors duration-200 hover:text-primary wide:my-0 wide:min-h-0 focus-visible:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2'

/**
 * Focus an element by its `data-focus` key once the list has redrawn, trying each key in turn
 * and skipping disabled ones. Keys are `edit:<id>`, `up:<id>`, `down:<id>`, `add:<term>`,
 * `rename:<term>` and `top-add`.
 */
function focusFirst(keys: string[]) {
  for (const key of keys) {
    const element = document.querySelector<HTMLElement>(
      `[data-focus="${CSS.escape(key)}"]`,
    )
    if (element && !(element as HTMLButtonElement).disabled) {
      element.focus()
      return
    }
  }
}

export function PastOfficersPage() {
  const id = useId()
  const { session } = useSession()
  const officer = session.status === 'signed-in' && isOfficer(session.user.role)

  const [query, setQuery] = useState('')
  const [position, setPosition] = useState<string>(ANY)
  const [term, setTerm] = useState<string>(ANY)

  const [list, setList] = useState<ApiPastOfficers | null>(null)
  const [failed, setFailed] = useState(false)
  const [widening, setWidening] = useState(false)
  const [all, setAll] = useState(false)
  /** Bumped after editing, so the public read runs again and skips the browser cache. */
  const [version, setVersion] = useState(0)

  const [editing, setEditing] = useState(false)
  const [rows, setRows] = useState<ApiPastOfficerList | null>(null)
  const [editError, setEditError] = useState('')
  /** Which form is open: a row's id, a term to add under, or nothing. */
  const [open, setOpen] = useState<
    { kind: 'edit'; id: string } | { kind: 'add'; term: string } | null
  >(null)
  const [moving, setMoving] = useState(false)
  /** A move's error, shown under its term's heading where the press was. */
  const [rowError, setRowError] = useState<{ term: string; text: string } | null>(null)
  /** Read out after each change, since the list redraws around the control pressed. */
  const [announcement, setAnnouncement] = useState('')
  const pendingFocus = useRef<string[] | null>(null)

  useEffect(() => {
    if (pendingFocus.current === null) return
    const keys = pendingFocus.current
    pendingFocus.current = null
    focusFirst(keys)
  })

  const load = useCallback(() => {
    setFailed(false)
    getJson<ApiPastOfficers>(
      `/officers/past${all ? '?all=1' : ''}`,
      undefined,
      version > 0,
    )
      .then(setList)
      .catch((error: unknown) => {
        console.error(error)
        setFailed(true)
      })
      .finally(() => {
        setWidening(false)
      })
  }, [all, version])

  useEffect(load, [load])

  const startEditing = () => {
    setEditing(true)
    setEditError('')
    setRows(null)
    getJson<ApiPastOfficerList>('/officer/past-officers', undefined, true)
      .then(setRows)
      .catch((error: unknown) => {
        setEditError(explainApiError(error))
      })
  }

  const stopEditing = () => {
    setEditing(false)
    setOpen(null)
    setRows(null)
    setRowError(null)
    setAnnouncement('')
    setVersion((current) => current + 1)
  }

  /** Where focus goes when a form closes without saving: back to what opened it. */
  const closeForm = () => {
    if (open?.kind === 'edit') pendingFocus.current = [`edit:${open.id}`]
    else if (open?.kind === 'add') pendingFocus.current = [`add:${open.term}`, 'top-add']
    setOpen(null)
  }

  const formSaved = (updated: ApiPastOfficerList, outcome: FormOutcome) => {
    const before = rows?.officers ?? []
    setRows(updated)
    setRowError(null)

    if (outcome === 'photo') {
      setAnnouncement('Photo saved.')
      return
    }

    if (outcome === 'added') {
      // Reopened on the new row, so a photo can go on straight away.
      const added = updated.officers.find(
        (row) => !before.some((old) => old.id === row.id),
      )
      setAnnouncement(added ? `Added ${added.fullName}.` : 'Added.')
      setOpen(added ? { kind: 'edit', id: added.id } : null)
      return
    }

    if (open?.kind !== 'edit') return
    const id = open.id
    const row = before.find((old) => old.id === id)
    setOpen(null)

    if (outcome === 'saved') {
      setAnnouncement(`Saved ${row?.fullName ?? ''}.`)
      pendingFocus.current = [`edit:${id}`]
      return
    }

    // Deleted: the next person in the term, else the one before, else the term's + ADD.
    const inTerm = before.filter((old) => old.term === row?.term)
    const at = inTerm.findIndex((old) => old.id === id)
    const neighbour = inTerm[at + 1] ?? inTerm[at - 1]
    setAnnouncement(`Removed ${row?.fullName ?? ''}.`)
    pendingFocus.current = [
      ...(neighbour ? [`edit:${neighbour.id}`] : []),
      `add:${row?.term ?? ''}`,
      'top-add',
    ]
  }

  const termRenamed = (updated: ApiPastOfficerList, from: string, to: string) => {
    setRows(updated)
    setOpen(null)
    // Renaming onto an existing term files it under that spelling.
    const name =
      termsIn(updated.officers).find(
        (t) => t.toLowerCase() === to.trim().toLowerCase(),
      ) ?? to
    if (term === from) setTerm(name)
    setAnnouncement(`Renamed ${from} to ${name}.`)
    pendingFocus.current = [`rename:${name}`]
  }

  const move = (row: Card, direction: 'up' | 'down') => {
    // Not `disabled` while a move is in flight: that would drop focus from the pressed arrow.
    if (moving) return
    setMoving(true)
    setRowError(null)
    postJson<ApiPastOfficerList>(`/officer/past-officers/${row.id}/move`, { direction })
      .then((updated) => {
        setRows(updated)
        const inTerm = updated.officers.filter((other) => other.term === row.term)
        const place = inTerm.findIndex((other) => other.id === row.id) + 1
        setAnnouncement(
          `${row.fullName} is now ${String(place)} of ${String(inTerm.length)}.`,
        )
        pendingFocus.current = [`${direction}:${row.id}`, `edit:${row.id}`]
      })
      .catch((error: unknown) => {
        setRowError({ term: row.term, text: explainApiError(error) })
      })
      .finally(() => {
        setMoving(false)
      })
  }

  const cards: Card[] | null = editing
    ? (rows?.officers.map(asCard) ?? null)
    : (list?.officers ?? null)

  const everything = cards ?? []
  const allTerms = termsIn(everything)
  const allPositions = positionsIn(everything)
  // A chip whose value has gone (renamed, edited away, deleted) falls back to ALL rather than
  // leaving an empty page with no chip pressed.
  const activeTerm = allTerms.includes(term) ? term : ANY
  const activePosition = allPositions.includes(position) ? position : ANY
  const filtered = query.trim() !== '' || activeTerm !== ANY || activePosition !== ANY
  const shown = groupByTerm(
    filterPast(everything, { query, position: activePosition, term: activeTerm }),
  )

  /** Place inside the term on the unfiltered list, so the arrows mean what they'd mean there. */
  const placeOf = (card: Card) => {
    const inTerm = everything.filter((other) => other.term === card.term)
    return { first: inTerm[0]?.id === card.id, last: inTerm.at(-1)?.id === card.id }
  }

  const editRow = (cardId: string) =>
    rows?.officers.find((row) => row.id === cardId) ?? null

  const form = (defaultTerm: string, row: ApiPastOfficerRow | null) => (
    <PastOfficerForm
      key={row?.id ?? `new-${defaultTerm}`}
      row={row}
      defaultTerm={defaultTerm}
      terms={allTerms}
      positions={[...new Set([...(rows?.seats ?? []), ...allPositions])]}
      onSaved={formSaved}
      onCancel={closeForm}
    />
  )

  const loading = editing ? rows === null && !editError : list === null && !failed

  return (
    <section className="px-page py-12 wide:py-18">
      <div className="mb-9">
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
          <FormEyebrow>/ OFFICERS</FormEyebrow>
          {officer && (
            <button
              type="button"
              onClick={editing ? stopEditing : startEditing}
              className={toggleClass}
            >
              {editing ? 'DONE EDITING' : 'EDIT LIST'}
            </button>
          )}
        </div>
        <FormHeading>Past Officers</FormHeading>
      </div>

      {announcement && (
        <p role="status" className="sr-only">
          {announcement}
        </p>
      )}

      {editing && (
        <div className="mb-6">
          {open?.kind === 'add' && open.term === '' && form('', null)}
          {/* Hidden while any form is open: one gold action at a time. */}
          {rows !== null && open === null && (
            <button
              type="button"
              data-focus="top-add"
              className="btn h-11 min-h-11 px-6 text-[13px] font-semibold btn-primary"
              onClick={() => {
                setOpen({ kind: 'add', term: '' })
              }}
            >
              ADD A PAST OFFICER
            </button>
          )}
          {editError && (
            <>
              <p role="alert" className="text-sm text-error">
                {editError}
              </p>
              <button
                type="button"
                className={`${toggleClass} mt-3`}
                onClick={startEditing}
              >
                TRY AGAIN
              </button>
            </>
          )}
        </div>
      )}

      {loading && <ListSkeleton />}

      {!editing && failed && (
        <p className="border-t border-rule py-6.5 text-sm text-faint">
          Couldn&rsquo;t load past officers just now. Please try again later.
        </p>
      )}

      {cards && everything.length === 0 && (
        <p className="border-t border-rule py-6.5 text-sm text-faint">
          No past officers have been recorded yet.
        </p>
      )}

      {cards && everything.length > 0 && (
        <>
          <div className="mb-9 space-y-2.5">
            <div>
              <label htmlFor={`${id}-search`} className="sr-only">
                Search past officers by name
              </label>
              <input
                id={`${id}-search`}
                type="search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                }}
                placeholder="Search by name…"
                className={`${fieldClass} max-w-[22rem]`}
              />
            </div>

            <FilterChips
              label="POSITION"
              options={[
                { value: ANY, label: 'ALL' },
                ...allPositions.map((value) => ({ value, label: value.toUpperCase() })),
              ]}
              value={activePosition}
              onChange={setPosition}
            />
            <FilterChips
              label="TERM"
              options={[
                { value: ANY, label: 'ALL' },
                ...allTerms.map((value) => ({ value, label: value.toUpperCase() })),
              ]}
              value={activeTerm}
              onChange={setTerm}
            />
          </div>

          {/* Live, because on a phone the chip that was pressed and the cards it changed are
              rarely on screen together. */}
          <p
            className="mb-5 font-mono text-[10px] font-medium tracking-[0.16em] text-faint"
            aria-live="polite"
          >
            {shown.length === 0
              ? 'NO MATCHES'
              : `${String(shown.reduce((total, group) => total + group.rows.length, 0))} SHOWN OF ${String(everything.length)}`}
          </p>

          {editing && filtered && (
            <p className="-mt-3 mb-5 text-xs text-faint">
              Clear the search and filters to reorder.
            </p>
          )}

          {shown.length === 0 ? (
            <p className="border-t border-rule py-6.5 text-sm leading-[1.7] text-dim">
              Nobody on the list matches that.
            </p>
          ) : (
            <div className="space-y-9">
              {shown.map((group) => {
                // The form opens under the heading of the term it belongs to.
                const editingRow =
                  open?.kind === 'edit' && group.rows.some((row) => row.id === open.id)
                    ? editRow(open.id)
                    : null
                const addingHere = open?.kind === 'add' && open.term === group.term

                return (
                  <div key={group.term}>
                    <TermHeading
                      term={group.term}
                      editing={editing}
                      adding={addingHere}
                      onSaved={(updated, to) => {
                        termRenamed(updated, group.term, to)
                      }}
                      onAdd={() => {
                        setOpen({ kind: 'add', term: group.term })
                      }}
                    />

                    {rowError?.term === group.term && (
                      <p role="alert" className="mb-4 text-sm text-error">
                        {rowError.text}
                      </p>
                    )}

                    {editing &&
                      (editingRow !== null || addingHere) &&
                      form(group.term, editingRow)}

                    <ul className={officerGridClass}>
                      {group.rows.map((row) => {
                        const { first, last } = placeOf(row)
                        return (
                          <li key={row.id} className="flex flex-col">
                            <OfficerCard
                              seat={row.position}
                              name={row.fullName}
                              photoUrl={row.photoUrl}
                              profileUrl={row.profileUrl}
                            />
                            {editing && (
                              <div className="flex border-t border-rule bg-base-100">
                                <button
                                  type="button"
                                  className={moveClass}
                                  data-focus={`up:${row.id}`}
                                  aria-label={`Move ${row.fullName} up`}
                                  disabled={first || filtered}
                                  aria-disabled={moving}
                                  onClick={() => {
                                    move(row, 'up')
                                  }}
                                >
                                  ↑
                                </button>
                                <button
                                  type="button"
                                  className={`${moveClass} border-x border-rule font-mono text-[10px] tracking-[0.14em]`}
                                  data-focus={`edit:${row.id}`}
                                  aria-label={`Edit ${row.fullName}`}
                                  aria-expanded={
                                    open?.kind === 'edit' && open.id === row.id
                                  }
                                  onClick={() => {
                                    setOpen({ kind: 'edit', id: row.id })
                                  }}
                                >
                                  EDIT
                                </button>
                                <button
                                  type="button"
                                  className={moveClass}
                                  data-focus={`down:${row.id}`}
                                  aria-label={`Move ${row.fullName} down`}
                                  disabled={last || filtered}
                                  aria-disabled={moving}
                                  onClick={() => {
                                    move(row, 'down')
                                  }}
                                >
                                  ↓
                                </button>
                              </div>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )
              })}
            </div>
          )}

          {/* Visitors get the two newest terms first: every card asks for a headshot. */}
          {!editing && list && list.older > 0 && (
            <div className="mt-9 border-t border-rule pt-6 text-center">
              <p className="mb-3 text-[13px] text-faint">
                {list.older} more {list.older === 1 ? 'officer' : 'officers'} from earlier
                terms.
              </p>
              <button
                type="button"
                className="cursor-pointer border border-rule px-4 py-2 font-mono text-[10px] font-medium tracking-[0.14em] text-faint transition-colors duration-200 hover:border-primary hover:text-primary disabled:opacity-50"
                disabled={widening}
                onClick={() => {
                  setWidening(true)
                  setAll(true)
                }}
              >
                {widening ? 'LOADING…' : 'SHOW EVERY YEAR'}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

/** One term of empty cards at the real card height, so the page doesn't jump on load. */
function ListSkeleton() {
  return (
    <div aria-hidden>
      <div className="mb-4 h-3.5 w-24 animate-pulse rounded-[2px] bg-base-300" />
      <ul className={officerGridClass}>
        {Array.from({ length: 4 }, (_, index) => (
          <li key={index} className="flex">
            <OfficerCard seat="" name={null} photoUrl={null} loading />
          </li>
        ))}
      </ul>
    </div>
  )
}
