import { useCallback, useEffect, useState } from 'react'
import { ApiError, getJson } from '../api/api'
import type { ApiProjectDetail } from '../api/api'
import type { ApiState } from '../api/useApi'
import { useSession } from '../auth/session'

/**
 * A project's page, wherever it's read.
 *
 * Its own loader rather than `useApi` for two things. It can refetch: the editor changes the page,
 * and `fresh` reads past the browser's cache, which would otherwise answer with the copy from
 * before the save. And a hidden project is a 404 to the public, so somebody signed in asks again
 * as themselves. A signed-out visitor still makes one request.
 *
 * `moved` is the address the project has now, when this was one it used to have.
 */
export function useProjectDetail(slug: string) {
  const { session } = useSession()
  // Tagged with the address asked for, so one project's answer never stands in for the next.
  const [answer, setAnswer] = useState<{
    slug: string
    state: ApiState<ApiProjectDetail>
    /** The public route had nothing here, and who's asking isn't settled yet. */
    unlisted: boolean
  } | null>(null)

  const load = useCallback(
    async (fresh = false) => {
      try {
        const data = await getJson<ApiProjectDetail>(`/projects/${slug}`, undefined, fresh)
        setAnswer({ slug, state: { status: 'ready', data }, unlisted: false })
      } catch (error) {
        const code = error instanceof ApiError ? error.status : 0
        setAnswer({ slug, state: { status: 'error', code }, unlisted: code === 404 })
      }
    },
    [slug],
  )

  const loadMine = useCallback(async () => {
    try {
      const data = await getJson<ApiProjectDetail>(`/me/projects/${slug}`)
      setAnswer({ slug, state: { status: 'ready', data }, unlisted: false })
    } catch (error) {
      const code = error instanceof ApiError ? error.status : 0
      setAnswer({ slug, state: { status: 'error', code }, unlisted: false })
    }
  }, [slug])

  useEffect(() => {
    void load()
  }, [load])

  const asked = answer?.slug === slug ? answer : null
  const askAgain = asked?.unlisted === true && session.status === 'signed-in'

  useEffect(() => {
    if (askAgain) void loadMine()
  }, [askAgain, loadMine])

  const waiting = asked?.unlisted === true && (askAgain || session.status === 'loading')
  const state: ApiState<ApiProjectDetail> =
    asked && !waiting ? asked.state : { status: 'loading' }

  return {
    state,
    reload: load,
    apply: (data: ApiProjectDetail) => {
      setAnswer({ slug, state: { status: 'ready', data }, unlisted: false })
    },
    moved: state.status === 'ready' && state.data.slug !== slug ? state.data.slug : null,
  }
}
