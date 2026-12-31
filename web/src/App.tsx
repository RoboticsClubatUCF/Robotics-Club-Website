import { lazy, useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router'
import { SiteLayout } from './components/layout/SiteLayout'
import { SessionProvider } from './lib/auth/auth'
import { DashboardLayout } from './components/dashboard/DashboardLayout'
import { AboutPage } from './pages/public/AboutPage'
import { CookiesPage } from './pages/public/CookiesPage'
import { EventsPage } from './pages/public/EventsPage'
import { HomePage } from './pages/public/HomePage'
import { JoinPage } from './pages/auth/JoinPage'
import { LoginPage } from './pages/auth/LoginPage'
import { MembersPage } from './pages/public/MembersPage'
import { NotFoundPage } from './pages/public/NotFoundPage'
import { PastOfficersPage } from './pages/public/PastOfficersPage'
import { ProjectDocsPage } from './pages/public/ProjectDocsPage'
import { ProjectPage } from './pages/public/ProjectPage'
import { ProjectsPage } from './pages/public/ProjectsPage'
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage'
import { SponsorsPage } from './pages/public/SponsorsPage'

/**
 * Everything under `/dashboard`, fetched when somebody first opens it.
 *
 * Twenty pages, nine of them officer desks, and none reachable without a session — so
 * shipping them in the bundle meant every visitor who read the front page and left
 * downloaded the print queue, the survey editor and the sponsor desk to do it. That was
 * most of one 874 kB chunk.
 *
 * Split here rather than per page, because the boundary that matters is signed-in / not:
 * a member who opens the dashboard goes on to open several of these. The `<Suspense>`
 * that catches them is around the layout's `<Outlet />`, so the rail stays on screen.
 *
 * `lazy` wants a default export and these are all named, hence the unwrap. The public
 * pages are deliberately not split: they're what a first-time visitor gets, and a second
 * round trip before the front page paints is the opposite of the trade being made here.
 */
const DashboardPage = lazy(async () => ({
  default: (await import('./pages/dashboard/DashboardPage')).DashboardPage,
}))
const DuesPage = lazy(async () => ({
  default: (await import('./pages/dashboard/DuesPage')).DuesPage,
}))
const EquipmentPage = lazy(async () => ({
  default: (await import('./pages/dashboard/EquipmentPage')).EquipmentPage,
}))
const EventsManagePage = lazy(async () => ({
  default: (await import('./pages/dashboard/EventsManagePage')).EventsManagePage,
}))
const MemberSurveyPage = lazy(async () => ({
  default: (await import('./pages/dashboard/MemberSurveyPage')).MemberSurveyPage,
}))
const OfficerEquipmentPage = lazy(async () => ({
  default: (await import('./pages/officer/OfficerEquipmentPage')).OfficerEquipmentPage,
}))
const OfficerFrontPagePage = lazy(async () => ({
  default: (await import('./pages/officer/OfficerFrontPagePage')).OfficerFrontPagePage,
}))
const OfficerPrintQueuePage = lazy(async () => ({
  default: (await import('./pages/officer/OfficerPrintQueuePage')).OfficerPrintQueuePage,
}))
const OfficerPrintOperatorsPage = lazy(async () => ({
  default: (await import('./pages/officer/OfficerPrintOperatorsPage')).OfficerPrintOperatorsPage,
}))
const OfficerSlicerProfilesPage = lazy(async () => ({
  default: (await import('./pages/officer/OfficerSlicerProfilesPage')).OfficerSlicerProfilesPage,
}))
const OfficerProjectsPage = lazy(async () => ({
  default: (await import('./pages/officer/OfficerProjectsPage')).OfficerProjectsPage,
}))
const OfficerRolesPage = lazy(async () => ({
  default: (await import('./pages/officer/OfficerRolesPage')).OfficerRolesPage,
}))
const OfficerSemestersPage = lazy(async () => ({
  default: (await import('./pages/officer/OfficerSemestersPage')).OfficerSemestersPage,
}))
const OfficerSponsorsPage = lazy(async () => ({
  default: (await import('./pages/officer/OfficerSponsorsPage')).OfficerSponsorsPage,
}))
const OfficerStatisticsPage = lazy(async () => ({
  default: (await import('./pages/officer/OfficerStatisticsPage')).OfficerStatisticsPage,
}))
const OfficerSurveyPage = lazy(async () => ({
  default: (await import('./pages/officer/OfficerSurveyPage')).OfficerSurveyPage,
}))
const OfficerSurveyQuestionsPage = lazy(async () => ({
  default: (await import('./pages/officer/OfficerSurveyQuestionsPage')).OfficerSurveyQuestionsPage,
}))
const PastProjectsPage = lazy(async () => ({
  default: (await import('./pages/dashboard/PastProjectsPage')).PastProjectsPage,
}))
const PrintRequestPage = lazy(async () => ({
  default: (await import('./pages/dashboard/PrintRequestPage')).PrintRequestPage,
}))
// Its own chunk, apart from the rest of the dashboard: it's the only page carrying three.js.
const PrintSlicerPage = lazy(async () => ({
  default: (await import('./pages/dashboard/PrintSlicerPage')).PrintSlicerPage,
}))
const ProfilePage = lazy(async () => ({
  default: (await import('./pages/dashboard/ProfilePage')).ProfilePage,
}))
// The slicer training runs the workspace on a practice plate, so it carries three.js as well.
const SlicerTrainingPage = lazy(async () => ({
  default: (await import('./pages/dashboard/SlicerTrainingPage')).SlicerTrainingPage,
}))
const ProjectDashboardPage = lazy(async () => ({
  default: (await import('./pages/dashboard/ProjectDashboardPage')).ProjectDashboardPage,
}))
const ProjectManagePage = lazy(async () => ({
  default: (await import('./pages/dashboard/ProjectManagePage')).ProjectManagePage,
}))

/**
 * The router.
 *
 * `BrowserRouter` rather than a data router: nothing here loads through a route loader,
 * so the data APIs would be machinery for nothing. Real paths rather than hashes,
 * because the signup verification link goes in an email and `/join?token=…` is a URL
 * somebody might have to read out.
 *
 * `/members`, `/events`, `/about` and `/sponsors` were four addresses the stat strip and
 * two section headers pointed at with nothing behind them. They're pages now.
 *
 * `/events` is the public schedule and is a different thing from `/dashboard/events`,
 * which is the desk it's written from.
 *
 * A dev server hands any path back to `index.html` and so does a static host once it's
 * told to; without that rewrite rule, `/join` 404s before React ever runs.
 */
function App() {
  return (
    <BrowserRouter>
      {/* Outside the routes, and inside the router. Outside, because the nav and three
          pages all want the same answer and asking per component would flicker; inside,
          because signing in navigates. */}
      <SessionProvider>
        <ScrollToTop />
        <Routes>
          <Route element={<SiteLayout />}>
            <Route index element={<HomePage />} />
            <Route path="join" element={<JoinPage />} />
            <Route path="login" element={<LoginPage />} />
            {/* Its own route rather than a screen of the login page, because the address
                goes in an email: the page posts the token back, so a mail scanner
                following the link can't spend it. Both halves live there, keyed on the
                token, the same way `/join` holds signup's four screens. */}
            <Route path="reset-password" element={<ResetPasswordPage />} />
            {/* The dashboard is a section, not a page: the layout holds the session gate
                and the sidebar, the children assume both. */}
            <Route path="dashboard" element={<DashboardLayout />}>
              <Route index element={<DashboardPage />} />
              {/* Sub-pages are routes rather than tabs, so the rail's dropdowns can link
                  straight to one. The lists live in `lib/dashboard/subPages.ts`. */}
              <Route path="profile" element={<ProfilePage part="profile" />} />
              <Route path="profile/account" element={<ProfilePage part="account" />} />
              <Route path="profile/standing" element={<ProfilePage part="standing" />} />
              {/* Reached from the profile page. The layout drops its rail for it, as for the slicer. */}
              <Route path="profile/training" element={<SlicerTrainingPage />} />
              {/* Ahead of dues in the rail as well as in the gate: this is the one page
                  nothing can lock. */}
              <Route path="survey" element={<MemberSurveyPage />} />
              <Route path="dues" element={<DuesPage />} />
              <Route path="print" element={<PrintRequestPage />} />
              {/* A new plate, and one being worked on. The layout drops its rail for both. */}
              <Route path="print/slicer" element={<PrintSlicerPage />} />
              <Route path="print/slicer/:id" element={<PrintSlicerPage />} />
              <Route path="equipment" element={<EquipmentPage />} />
              {/* Under `/dashboard` rather than `/dashboard/officer`, unlike every other
                  `/ MANAGE` row: project leads open this one too, and `officer` in a URL
                  they're entitled to would be a lie in the address bar. The page gates on
                  membership rank, which is where project authority lives. */}
              <Route path="events" element={<EventsManagePage />} />
              {/* Before the `:slug` routes below. React Router ranks a static segment
                  above a dynamic one whatever the order here, so this is for the reader
                  — and a reminder that a project slugged `past` would be unreachable. */}
              <Route path="projects/past" element={<PastProjectsPage />} />
              <Route path="projects/:slug" element={<ProjectDashboardPage />} />
              <Route path="projects/:slug/manage" element={<ProjectManagePage part="members" />} />
              <Route path="projects/:slug/manage/teams" element={<ProjectManagePage part="teams" />} />
              <Route path="projects/:slug/manage/events" element={<ProjectManagePage part="events" />} />
              <Route path="projects/:slug/manage/meetings" element={<ProjectManagePage part="meetings" />} />
              <Route path="projects/:slug/manage/calendars" element={<ProjectManagePage part="calendars" />} />
              <Route path="projects/:slug/manage/history" element={<ProjectManagePage part="history" />} />
              <Route path="projects/:slug/manage/settings" element={<ProjectManagePage part="settings" />} />
              <Route path="officer" element={<Navigate to="/dashboard/officer/board" replace />} />
              <Route path="officer/board" element={<OfficerRolesPage part="board" />} />
              <Route path="officer/board/handover" element={<OfficerRolesPage part="handover" />} />
              <Route path="officer/leads" element={<OfficerRolesPage part="leads" />} />
              <Route path="officer/grant" element={<OfficerRolesPage part="grant" />} />
              <Route path="officer/titles" element={<OfficerRolesPage part="titles" />} />
              <Route path="officer/roles" element={<Navigate to="/dashboard/officer/board" replace />} />
              <Route path="officer/roles/handover" element={<Navigate to="/dashboard/officer/board/handover" replace />} />
              <Route path="officer/roles/leads" element={<Navigate to="/dashboard/officer/leads" replace />} />
              <Route path="officer/roles/grant" element={<Navigate to="/dashboard/officer/grant" replace />} />
              <Route path="officer/roles/titles" element={<Navigate to="/dashboard/officer/titles" replace />} />
              <Route path="officer/officers" element={<Navigate to="/officers" replace />} />
              <Route
                path="officer/semesters"
                element={<OfficerSemestersPage />}
              />
              <Route path="officer/survey" element={<OfficerSurveyPage />} />
              {/* Under the survey desk rather than beside it: it's the same desk, and the
                  rail lists both under SURVEY. */}
              <Route
                path="officer/survey/questions"
                element={<OfficerSurveyQuestionsPage />}
              />
              {/* The photographs beside the landing page's headline. Under `officer/`
                  like the rest of the desks — what the club leads with is a board
                  decision, and unlike EVENTS there's no per-project half of it. */}
              <Route path="officer/front-page" element={<OfficerFrontPagePage part="photos" />} />
              <Route path="officer/front-page/headline" element={<OfficerFrontPagePage part="headline" />} />
              <Route path="officer/front-page/faq" element={<OfficerFrontPagePage part="faq" />} />
              <Route path="officer/front-page/partners" element={<OfficerFrontPagePage part="partners" />} />
              {/* Beside FRONT PAGE rather than PROJECTS, because it's the same kind of
                  thing: what the club says about itself on a public page. It writes all
                  three of `/sponsors`, which is why there's one desk and not three. */}
              <Route path="officer/sponsors" element={<OfficerSponsorsPage part="sponsors" />} />
              <Route path="officer/sponsors/tiers" element={<OfficerSponsorsPage part="tiers" />} />
              <Route path="officer/sponsors/contributions" element={<OfficerSponsorsPage part="contributions" />} />
              <Route path="officer/projects" element={<OfficerProjectsPage part="all" />} />
              <Route path="officer/projects/new" element={<OfficerProjectsPage part="new" />} />
              {/* Where a build used to be copied into the next semester. Projects carry on by
                  themselves now, and what an officer wants from a bookmark here is ORGANIZE. */}
              <Route path="officer/projects/again" element={<Navigate to="/dashboard/officer/projects/organize" replace />} />
              <Route path="officer/projects/organize" element={<OfficerProjectsPage part="organize" />} />
              <Route path="officer/print" element={<OfficerPrintQueuePage />} />
              {/* Under the queue, like the survey's questions under the survey: the same
                  officers, and PRINT QUEUE stays lit while either is open. */}
              <Route path="officer/print/profiles" element={<OfficerSlicerProfilesPage />} />
              <Route path="officer/print/usage" element={<Navigate to="/dashboard/officer/statistics/filament" replace />} />
              <Route path="officer/print/operators" element={<OfficerPrintOperatorsPage />} />
              <Route path="officer/equipment" element={<OfficerEquipmentPage />} />
              <Route path="officer/statistics" element={<Navigate to="/dashboard/officer/statistics/members" replace />} />
              <Route path="officer/statistics/members" element={<OfficerStatisticsPage part="members" />} />
              <Route path="officer/statistics/lab" element={<OfficerStatisticsPage part="lab" />} />
              <Route path="officer/statistics/money" element={<OfficerStatisticsPage part="money" />} />
              <Route path="officer/statistics/printing" element={<OfficerStatisticsPage part="printing" />} />
              <Route path="officer/statistics/borrowing" element={<OfficerStatisticsPage part="borrowing" />} />
              <Route path="officer/statistics/filament" element={<OfficerStatisticsPage part="filament" />} />
              <Route path="officer/statistics/activity" element={<OfficerStatisticsPage part="activity" />} />
              <Route path="officer/statistics/survey" element={<OfficerStatisticsPage part="survey" />} />
            </Route>
            {/* Dues moved inside the dashboard. This stays because the address is out in
                the world: it's in browser histories, and it was the Stripe `return_url`
                for every payment started before the move. */}
            <Route path="dues" element={<MovedToDashboardDues />} />
            {/* `/officers` is the archive, and the sitting board stays a section of the
                front page at `/#officers`. Two different things under one word, so the
                page says which it is in its heading — somebody arriving from a search
                engine has no nav trail to tell them. */}
            <Route path="officers" element={<PastOfficersPage />} />
            <Route path="members" element={<MembersPage />} />
            {/* The public schedule. `/dashboard/events` is the desk it's written from,
                and the two are deliberately different words in different sections rather
                than one page that changes shape depending on who is looking. */}
            <Route path="events" element={<EventsPage />} />
            <Route path="sponsors" element={<SponsorsPage />} />
            <Route path="about" element={<AboutPage />} />
            <Route path="cookies" element={<CookiesPage />} />
            <Route path="projects" element={<ProjectsPage />} />
            <Route path="projects/:slug" element={<ProjectPage />} />
            {/* A section of the project rather than a page of its own: it reads the same
                `/projects/:slug` and is reachable from that page's `/ RESOURCES` list.
                Public for the reason the project is — a judge asking for documentation
                should get a link, not an invitation to a Drive folder. */}
            <Route path="projects/:slug/docs" element={<ProjectDocsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </SessionProvider>
    </BrowserRouter>
  )
}

/**
 * `/dues` -> `/dashboard/dues`, keeping the query string.
 *
 * The query string is the whole reason this is a component rather than a bare
 * `<Navigate />`. A payment method that bounces through a bank returns to
 * `?payment_intent=…`, and that parameter is the only thing the dues page has to go on —
 * dropping it would leave somebody who has just been charged looking at a page that
 * says they still owe $25.
 */
function MovedToDashboardDues() {
  const { search, hash } = useLocation()

  return <Navigate to={{ pathname: '/dashboard/dues', search, hash }} replace />
}

/**
 * Start a new page at the top of it.
 *
 * A history push doesn't move the scroll position, so following the join button from the
 * bottom of the FAQ otherwise lands you on the signup form already scrolled past its
 * heading.
 *
 * Two details keep it from breaking what was already right. It sits out when there's a
 * hash, because that URL is asking for a particular section. And it scrolls instantly
 * rather than inheriting the page's smooth behaviour — smooth is for a click that says
 * where it's going.
 */
function ScrollToTop() {
  const { pathname, hash } = useLocation()

  useEffect(() => {
    if (!hash) window.scrollTo({ top: 0, behavior: 'instant' })
  }, [pathname, hash])

  return null
}

export default App
