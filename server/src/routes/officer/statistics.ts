import { Hono } from 'hono'
import { requireOfficer } from '../../auth/authz.js'
import { type AuthEnv, requireAuth } from '../../auth/session.js'
import { statistics } from '../../stats/statistics.js'

/**
 * The statistics desk.
 *
 *   GET /api/officer/statistics -> every tab's figures, by semester
 *
 * One read for every tab: the page keeps them all mounted, and the figures come from the same
 * semester windows. Its own file because it owns a path under `/api/officer` and is mounted
 * before `officer.ts`.
 */
export const statisticsDesk = new Hono<AuthEnv>()

statisticsDesk.get('/', requireAuth, requireOfficer, async (c) => c.json(await statistics()))
