import { getJson } from '../api/api'

/**
 * The two reads behind `/projects`, and the one thing an editor has to do to them.
 *
 * They live here because a second page cares about the exact strings. The public content routes
 * are cached for a minute and served stale for ten while they refetch, which is right for
 * everybody except whoever has just changed the thing. So the editor tells the cache instead of
 * the whole site paying for a shorter one: see `refreshProjectListing`.
 */

/** "All of them", with room: the club has about two dozen projects. */
const LIMIT = 100

/**
 * What's running, with the one picture each card shows. `cover=true` rather than `images=true`: a
 * card is a still, not a slideshow. And no `description=true`, since the list prints `summary`.
 */
export const RUNNING_PROJECTS = `/projects?status=IN_PROGRESS&cover=true&limit=${LIMIT}`

/** What's over, by the last semester each one ran. No pictures: it's a list to read down. */
export const ARCHIVED_PROJECTS = `/projects?status=ARCHIVED&limit=${LIMIT}`

/**
 * Re-reads both listings past the browser's cache, and leaves the answers in it.
 *
 * Called after a save in the project editor. `reload` rather than `no-store`: both skip the cache
 * on the way out, and only `reload` writes what comes back into it. Nothing is done with the
 * answers and nothing is thrown, since a failed warm-up leaves the cache as it was.
 */
export async function refreshProjectListing(): Promise<void> {
  await Promise.allSettled([
    getJson(RUNNING_PROJECTS, undefined, true),
    getJson(ARCHIVED_PROJECTS, undefined, true),
  ])
}
