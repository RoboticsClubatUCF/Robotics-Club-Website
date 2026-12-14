import type { ComponentProps } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OfficerFrontPagePage } from './OfficerFrontPagePage'
import type { DashboardContext } from '../../components/dashboard/DashboardLayout'
import type {
  ApiFaq,
  ApiFrontPage,
  ApiHeroSlide,
  ApiPartnerProgram,
  ApiTerm,
  UserRole,
} from '../../lib/api/api'
import { MAX_HERO_SLIDES } from '../../lib/heroSlides'
import { bodyOf, urlOf } from '../../test/stubFetch'

/**
 * The desk behind the front page.
 *
 * Two halves and two reads: the slideshow, and the words beside it — the headline, the FAQ and the
 * partner programs. They fetch separately so neither waits on the other, which is why the stub
 * answers two paths and why the unreachable case expects both halves to say so.
 *
 * What's worth pinning isn't the form plumbing:
 *
 * That the read asks for a fresh answer. The list it edits is the public endpoint, which is
 * `s-maxage=300` for everybody — so without a cache-skipping read an officer who adds a photograph
 * and reloads is handed the answer from before they did.
 *
 * `cache: 'reload'` rather than `'no-store'`, and the desk wants the difference: both skip the
 * cache on the way out, only `reload` replaces what's in it. With `no-store` this page would be
 * right while the landing page an officer checks next still drew the old slideshow.
 *
 * That deleting an upload asks first and deleting a link doesn't. The bytes are gone for good; a
 * link can be pasted back in.
 *
 * That an empty slideshow is described as a fine thing to leave, because an officer who thinks
 * removing the last photograph leaves a hole won't remove a bad one.
 *
 * That the headline is a form and the lists aren't: the two lines read as one sentence, so they're
 * written together by one SAVE; a question and its answer are independent facts.
 *
 * And that emptying the partner list is described as taking the section off the page.
 */

const term: ApiTerm = {
  year: 2035,
  season: 'FALL',
  startsAt: '2035-08-24T04:00:00.000Z',
  endsAt: '2035-12-14T04:59:59.999Z',
  fromCalendar: true,
}

const context = (
  role: UserRole = 'OFFICER',
  over: Partial<DashboardContext['membership']> = {},
): DashboardContext => ({
  user: {
    id: 'u1',
    fullName: 'Officer Test',
    email: null,
    slug: null,
    role,
    discordUsername: null,
    photoUrl: null,
    photoFocalX: 50,
    photoFocalY: 50,
    photoZoom: 1,
  },
  projects: { status: 'ready', data: [] },
  reloadProjects: () => Promise.resolve(),
  membership: {
    status: 'ready',
    data: {
      status: 'ACTIVE',
      hasAccess: true,
      duesRequired: false,
      paidThrough: term.endsAt,
      freeThrough: null,
      term,
      billable: term,
      freeActive: false,
      canActivate: false,
      surveyPending: false,
      surveyPromptDismissed: false,
      slicerTrained: true,
      printOperator: false,
    },
    ...over,
  } as DashboardContext['membership'],
  reloadMembership: () => Promise.resolve(),
})

const slide = (
  id: string,
  caption: string | null,
  url = `https://photos.invalid/${id}.jpg`,
): ApiHeroSlide => ({ id, url, caption, focalX: 50, focalY: 50, zoom: 1 })

const LINKED = slide('a', 'Rover on the field')
const UPLOADED = slide('b', 'Build night', '/api/files/f1')

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  )

const FAQ: ApiFaq = {
  id: 'q1',
  question: 'Do I need experience to join?',
  answer: 'No.',
  steps: [],
}

const PROGRAM: ApiPartnerProgram = {
  id: 'p1',
  name: 'VEX Robotics',
  audience: 'SCHOOL TEAMS',
  blurb: 'What RCCF does with VEX.',
  href: 'https://www.vexrobotics.com/',
  linkLabel: 'Visit VEX Robotics',
  imageUrl: null,
  imageCropped: false,
  focalX: 50,
  focalY: 50,
  zoom: 1,
}

const PAGE: ApiFrontPage = {
  headline: 'Building Our Future,',
  headlineAccent: 'One Robot at a Time.',
  lede: 'A paragraph under the headline.',
  partnersIntro: 'Club membership is UCF students only.',
  faqs: [FAQ],
  partners: [PROGRAM],
}

/**
 * Both lists, each read from its public path and written to its officer one — so
 * the stub branches on the method as well as the path, and a write is answered
 * with the row the server would have sent back.
 */
const stubApi = (
  slides: ApiHeroSlide[] = [LINKED, UPLOADED],
  written: unknown = slide('new', null, 'https://photos.invalid/new.jpg'),
  page: ApiFrontPage = PAGE,
  wrote?: unknown,
) =>
  vi.fn((input: string | URL | Request, init?: RequestInit) => {
    const url = urlOf(input)
    const writing = init?.method !== undefined && init.method !== 'GET'

    if (url.includes('/hero-slides')) return json(writing ? written : slides)

    if (url.includes('/front-page')) {
      if (!writing) return json(page)
      if (wrote !== undefined) return json(wrote)

      // A write is answered with the whole row, not with what was sent. These routes answer with
      // the full shape, and a stub that echoed the patch would hand the desk a question with no
      // `steps` on it — which throws where the real thing doesn't.
      const sent = bodyOf(init) as Record<string, unknown>
      if (url.includes('/order')) return json(url.includes('/faqs') ? page.faqs : page.partners)
      if (url.includes('/faqs')) return json({ ...FAQ, ...sent })
      if (url.includes('/partners')) return json({ ...PROGRAM, ...sent })
      return json({ ...page, ...sent })
    }

    return Promise.reject(new Error(`no stub for ${url}`))
  })

/** Each test names the sub-page its section lives on. */
const renderPage = (
  dashboard = context(),
  part: ComponentProps<typeof OfficerFrontPagePage>['part'] = 'photos',
) =>
  render(
    <MemoryRouter>
      <Routes>
        <Route element={<Outlet context={dashboard} />}>
          <Route path="/" element={<OfficerFrontPagePage part={part} />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )

const callsOf = (stub: ReturnType<typeof stubApi>, method: string) =>
  stub.mock.calls.filter(([, init]) => init?.method === method)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('OfficerFrontPagePage', () => {
  it('lists the photos, with a caption box for each', async () => {
    vi.stubGlobal('fetch', stubApi())

    renderPage(context(), 'photos')

    expect(
      await screen.findByLabelText('Caption for photo 1'),
    ).toHaveValue('Rover on the field')
    expect(screen.getByLabelText('Caption for photo 2')).toHaveValue('Build night')
    expect(screen.getByText(`2 / ${MAX_HERO_SLIDES} PHOTOS`)).toBeInTheDocument()
  })

  it('keeps a zoomed photo inside its thumbnail', async () => {
    vi.stubGlobal('fetch', stubApi([{ ...LINKED, zoom: 1.8 }]))

    const { container } = renderPage(context(), 'photos')
    await screen.findByLabelText('Caption for photo 1')

    const thumb = container.querySelector('img')
    expect(thumb).toHaveStyle({ transform: 'scale(1.8)' })
    expect(thumb?.parentElement).toHaveClass('h-14', 'w-20', 'overflow-hidden')
  })

  it('sends nothing when a caption is left unchanged', async () => {
    const stub = stubApi()
    vi.stubGlobal('fetch', stub)
    renderPage(context(), 'photos')

    const box = await screen.findByLabelText('Caption for photo 1')
    fireEvent.focus(box)
    fireEvent.blur(box)
    await act(async () => {})

    expect(callsOf(stub, 'PATCH')).toHaveLength(0)
  })

  it('saves a changed caption once, and not again on the next blur', async () => {
    const stub = stubApi()
    vi.stubGlobal('fetch', stub)
    renderPage(context(), 'photos')

    const box = await screen.findByLabelText('Caption for photo 1')
    fireEvent.change(box, { target: { value: 'Rover at dusk' } })
    fireEvent.blur(box)
    await waitFor(() => {
      expect(callsOf(stub, 'PATCH')).toHaveLength(1)
    })
    await act(async () => {})
    fireEvent.blur(box)
    await act(async () => {})

    expect(callsOf(stub, 'PATCH')).toHaveLength(1)
    expect(bodyOf(callsOf(stub, 'PATCH')[0]![1])).toEqual({ caption: 'Rover at dusk' })
  })

  it('retries a failed caption, and drops the error once the text changes', async () => {
    const stub = stubApi()
    const real = stub.getMockImplementation()!
    let failing = true
    stub.mockImplementation((input, init) =>
      init?.method === 'PATCH' && failing ? json({ error: 'Server broke' }, 500) : real(input, init),
    )
    vi.stubGlobal('fetch', stub)
    renderPage(context(), 'photos')

    const box = await screen.findByLabelText('Caption for photo 1')
    fireEvent.change(box, { target: { value: 'Rover at dusk' } })
    fireEvent.blur(box)
    expect(await screen.findByText('Server broke')).toBeInTheDocument()

    failing = false
    fireEvent.blur(box)
    await waitFor(() => {
      expect(callsOf(stub, 'PATCH')).toHaveLength(2)
    })
    await waitFor(() => {
      expect(screen.queryByText('Server broke')).not.toBeInTheDocument()
    })

    failing = true
    fireEvent.change(box, { target: { value: 'Rover at noon' } })
    fireEvent.blur(box)
    expect(await screen.findByText('Server broke')).toBeInTheDocument()
    fireEvent.change(box, { target: { value: 'Rover at dusk' } })
    expect(screen.queryByText('Server broke')).not.toBeInTheDocument()
  })

  it('sends one caption at a time, ending on the newest', async () => {
    const stub = stubApi()
    const real = stub.getMockImplementation()!
    const release: (() => void)[] = []
    stub.mockImplementation((input, init) =>
      init?.method === 'PATCH'
        ? new Promise<Response>((resolve) => {
            release.push(() => {
              resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }))
            })
          })
        : real(input, init),
    )
    vi.stubGlobal('fetch', stub)
    renderPage(context(), 'photos')

    const box = await screen.findByLabelText('Caption for photo 1')
    fireEvent.change(box, { target: { value: 'Old A' } })
    fireEvent.blur(box)
    fireEvent.change(box, { target: { value: 'New B' } })
    fireEvent.blur(box)
    await act(async () => {})
    expect(callsOf(stub, 'PATCH')).toHaveLength(1)

    await act(async () => { release[0]!() })
    await waitFor(() => {
      expect(callsOf(stub, 'PATCH')).toHaveLength(2)
    })
    expect(bodyOf(callsOf(stub, 'PATCH')[1]![1])).toEqual({ caption: 'New B' })
    await act(async () => { release[1]!() })
  })

  it('keeps a typed caption when a framing save answers with the old one', async () => {
    vi.stubGlobal('fetch', stubApi([LINKED], LINKED))
    renderPage(context(), 'photos')

    const box = await screen.findByLabelText('Caption for photo 1')
    fireEvent.change(box, { target: { value: 'Rover at dusk' } })
    fireEvent.click(screen.getByRole('button', { name: 'Frame photo 1' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'DONE' }))
    })

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'DONE' })).not.toBeInTheDocument()
    })
    expect(screen.getByLabelText('Caption for photo 1')).toHaveValue('Rover at dusk')
  })

  it('leaves a reorder error up while a caption is typed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const stub = stubApi()
      const real = stub.getMockImplementation()!
      stub.mockImplementation((input, init) =>
        urlOf(input).includes('/order') ? json({ error: 'Order failed' }, 500) : real(input, init),
      )
      vi.stubGlobal('fetch', stub)
      renderPage(context(), 'photos')
      await vi.waitFor(() => {
        expect(screen.getByLabelText('Caption for photo 2')).toBeInTheDocument()
      })

      fireEvent.click(screen.getByRole('button', { name: 'Move photo 2 earlier' }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(700)
      })
      expect(screen.getByText('Order failed')).toBeInTheDocument()

      fireEvent.change(screen.getByLabelText('Caption for photo 1'), { target: { value: 'New' } })
      expect(screen.getByText('Order failed')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps one photo’s caption error when another photo recovers', async () => {
    const stub = stubApi()
    const real = stub.getMockImplementation()!
    let failing = true
    stub.mockImplementation((input, init) =>
      init?.method === 'PATCH' && (failing || urlOf(input).includes('/hero-slides/a'))
        ? json({ error: 'Server broke' }, 500)
        : real(input, init),
    )
    vi.stubGlobal('fetch', stub)
    renderPage(context(), 'photos')

    const first = await screen.findByLabelText('Caption for photo 1')
    const second = screen.getByLabelText('Caption for photo 2')
    fireEvent.change(first, { target: { value: 'One' } })
    fireEvent.blur(first)
    fireEvent.change(second, { target: { value: 'Two' } })
    fireEvent.blur(second)
    expect(await screen.findByText('Server broke')).toBeInTheDocument()
    await waitFor(() => {
      expect(callsOf(stub, 'PATCH')).toHaveLength(2)
    })
    await act(async () => {})

    failing = false
    fireEvent.blur(second)
    await waitFor(() => {
      expect(callsOf(stub, 'PATCH')).toHaveLength(3)
    })
    await act(async () => {})

    expect(screen.getByText('Server broke')).toBeInTheDocument()
  })

  it('leaves the row usable while a caption saves', async () => {
    const stub = stubApi()
    const real = stub.getMockImplementation()!
    stub.mockImplementation((input, init) =>
      init?.method === 'PATCH' ? new Promise<Response>(() => {}) : real(input, init),
    )
    vi.stubGlobal('fetch', stub)
    renderPage(context(), 'photos')

    const box = await screen.findByLabelText('Caption for photo 1')
    fireEvent.change(box, { target: { value: 'Rover at dusk' } })
    fireEvent.blur(box)
    await act(async () => {})

    expect(screen.getByRole('button', { name: 'Move photo 1 later' })).toBeEnabled()
    expect(screen.getByLabelText('Caption for photo 2')).toBeEnabled()
  })

  it('keeps a caption typed while a reorder is on its way', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const stub = stubApi()
      vi.stubGlobal('fetch', stub)
      renderPage(context(), 'photos')
      await vi.waitFor(() => {
        expect(screen.getByLabelText('Caption for photo 2')).toBeInTheDocument()
      })

      fireEvent.click(screen.getByRole('button', { name: 'Move photo 2 earlier' }))
      fireEvent.change(screen.getByLabelText('Caption for photo 1'), {
        target: { value: 'Typed just now' },
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(700)
      })

      expect(screen.getByLabelText('Caption for photo 1')).toHaveValue('Typed just now')
    } finally {
      vi.useRealTimers()
    }
  })

  it('asks the server not to answer that read from a cache', async () => {
    const stub = stubApi()
    vi.stubGlobal('fetch', stub)

    renderPage(context(), 'photos')

    await screen.findByLabelText('Caption for photo 1')

    const [, init] = stub.mock.calls[0]
    expect(init?.cache).toBe('reload')
  })

  it('adds a photo by link and puts it on the end', async () => {
    const stub = stubApi([LINKED])
    vi.stubGlobal('fetch', stub)

    renderPage(context(), 'photos')

    await screen.findByLabelText('Caption for photo 1')

    fireEvent.change(screen.getByLabelText('OR ADD BY LINK'), {
      target: { value: 'https://photos.invalid/new.jpg' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'ADD' }))

    await waitFor(() => {
      expect(callsOf(stub, 'POST')).toHaveLength(1)
    })

    const [path, init] = callsOf(stub, 'POST')[0]
    expect(urlOf(path)).toContain('/officer/hero-slides')
    expect(bodyOf(init)).toEqual({ url: 'https://photos.invalid/new.jpg' })
    expect(await screen.findByLabelText('Caption for photo 2')).toBeInTheDocument()
  })

  /** A link can be pasted back in. The bytes cannot, which is the whole rule. */
  it('deletes a linked photo outright and asks before deleting an upload', async () => {
    const stub = stubApi()
    vi.stubGlobal('fetch', stub)

    renderPage(context(), 'photos')

    await screen.findByLabelText('Caption for photo 1')

    fireEvent.click(screen.getByRole('button', { name: 'Remove photo 1' }))
    await waitFor(() => {
      expect(callsOf(stub, 'DELETE')).toHaveLength(1)
    })
    expect(screen.queryByText('Delete this photo?')).toBeNull()

    // The upload is photo 1 once the linked one is off the list.
    await waitFor(() => {
      expect(screen.queryByLabelText('Caption for photo 2')).toBeNull()
      expect(screen.getByRole('button', { name: 'Remove photo 1' })).toBeEnabled()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo 1' }))
    expect(screen.getByText('Delete this photo?')).toBeInTheDocument()
    // Still one: the dialog is up and nothing has been sent yet.
    expect(callsOf(stub, 'DELETE')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'DELETE IT' }))
    await waitFor(() => {
      expect(callsOf(stub, 'DELETE')).toHaveLength(2)
    })
  })

  it('moves a photo without waiting for the server to say so', async () => {
    vi.stubGlobal('fetch', stubApi())

    renderPage(context(), 'photos')

    await screen.findByLabelText('Caption for photo 1')

    fireEvent.click(screen.getByRole('button', { name: 'Move photo 2 earlier' }))

    // The list is the officer's to arrange; the write is debounced behind it,
    // because five arrow presses are one order and not five of them.
    expect(screen.getByLabelText('Caption for photo 1')).toHaveValue('Build night')
    expect(screen.getByLabelText('Caption for photo 2')).toHaveValue(
      'Rover on the field',
    )
  })

  it('says that an empty slideshow is a fine thing to leave', async () => {
    vi.stubGlobal('fetch', stubApi([]))

    renderPage(context(), 'photos')

    expect(await screen.findByText('[ NO PHOTOS YET ]')).toBeInTheDocument()
    expect(screen.getByText(/rings and the wireframe mark/)).toBeInTheDocument()
  })

  it('stops offering to add once the slideshow is full', async () => {
    const full = Array.from({ length: MAX_HERO_SLIDES }, (_, at) =>
      slide(`s${at}`, `Photo ${at}`),
    )
    vi.stubGlobal('fetch', stubApi(full))

    renderPage(context(), 'photos')

    await screen.findByLabelText('Caption for photo 1')

    expect(screen.getByText(/REMOVE ONE TO ADD ANOTHER/)).toBeInTheDocument()
    expect(screen.getByLabelText('OR ADD BY LINK')).toBeDisabled()
    expect(screen.getByLabelText('ADD FROM YOUR COMPUTER')).toBeDisabled()
  })

  it('says so rather than blanking when a section will not load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    )

    renderPage(context(), 'photos')

    // Both halves, because both read and both failed. Each says so on its own sub-page.
    expect(
      await screen.findAllByText("We couldn't reach the server."),
    ).toHaveLength(2)
  })

  it('writes the headline as one sentence, on a SAVE', async () => {
    const stub = stubApi()
    vi.stubGlobal('fetch', stub)

    renderPage(context(), 'headline')

    const first = await screen.findByLabelText('FIRST LINE')
    fireEvent.change(first, { target: { value: 'Building Something,' } })

    // Nothing goes out until SAVE: the second line is still the old one, and a
    // headline written half way is a headline on the front page.
    expect(callsOf(stub, 'PUT')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'SAVE THE WORDS' }))

    await waitFor(() => {
      expect(callsOf(stub, 'PUT')).toHaveLength(1)
    })

    const [, init] = callsOf(stub, 'PUT')[0]!
    expect(bodyOf(init)).toMatchObject({
      headline: 'Building Something,',
      headlineAccent: 'One Robot at a Time.',
      lede: 'A paragraph under the headline.',
    })
  })

  /** The preview is the one thing the two boxes cannot show on their own. */
  /**
   * Sub-pages are routes, and the router can't stop a navigation, so the siblings stay
   * mounted. Typing a headline and glancing at the FAQ must not throw the headline away.
   */
  it('keeps an unsaved headline through a look at the FAQ', async () => {
    vi.stubGlobal('fetch', stubApi())
    render(
      <MemoryRouter initialEntries={['/dashboard/officer/front-page/headline']}>
        <Routes>
          <Route element={<Outlet context={context()} />}>
            <Route
              path="/dashboard/officer/front-page/headline"
              element={<OfficerFrontPagePage part="headline" />}
            />
            <Route
              path="/dashboard/officer/front-page/faq"
              element={<OfficerFrontPagePage part="faq" />}
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.change(await screen.findByLabelText('FIRST LINE'), {
      target: { value: 'Half a rewrite' },
    })
    fireEvent.click(screen.getByRole('link', { name: 'FAQ' }))
    expect(await screen.findByLabelText('Question 1')).toBeVisible()

    fireEvent.click(screen.getByRole('link', { name: 'HEADLINE' }))
    expect(screen.getByLabelText('FIRST LINE')).toBeVisible()
    expect(screen.getByLabelText('FIRST LINE')).toHaveValue('Half a rewrite')
  })

  it('shows where the headline breaks and which half is gold', async () => {
    vi.stubGlobal('fetch', stubApi())

    renderPage(context(), 'headline')

    const accent = await screen.findByText('One Robot at a Time.')
    expect(accent.tagName).toBe('EM')
    expect(accent.className).toContain('text-primary')
  })

  it('saves a question when the box is left, not as it is typed', async () => {
    const stub = stubApi()
    vi.stubGlobal('fetch', stub)

    renderPage(context(), 'faq')

    const question = await screen.findByLabelText('Question 1')
    fireEvent.change(question, { target: { value: 'Do I need any experience?' } })
    expect(callsOf(stub, 'PATCH')).toHaveLength(0)

    fireEvent.blur(question)

    await waitFor(() => {
      expect(callsOf(stub, 'PATCH')).toHaveLength(1)
    })
    expect(bodyOf(callsOf(stub, 'PATCH')[0]![1])).toEqual({
      question: 'Do I need any experience?',
    })
  })

  /** A blank box is a mistake rather than an edit, and the row is put back
      instead of a question being wiped off the front page. */
  it('will not save an emptied question', async () => {
    const stub = stubApi()
    vi.stubGlobal('fetch', stub)

    renderPage(context(), 'faq')

    const question = await screen.findByLabelText('Question 1')
    fireEvent.change(question, { target: { value: '   ' } })
    fireEvent.blur(question)

    expect(callsOf(stub, 'PATCH')).toHaveLength(0)
    expect(question).toHaveValue(FAQ.question)
  })

  it('asks before deleting a question, because the answer goes with it', async () => {
    const stub = stubApi()
    vi.stubGlobal('fetch', stub)

    renderPage(context(), 'faq')

    fireEvent.click(await screen.findByRole('button', { name: 'Remove question 1' }))

    expect(screen.getByText('Delete this question?')).toBeInTheDocument()
    expect(callsOf(stub, 'DELETE')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'DELETE IT' }))

    await waitFor(() => {
      expect(callsOf(stub, 'DELETE')).toHaveLength(1)
    })
  })

  it('shows the partner editor without a standing explanation', async () => {
    vi.stubGlobal('fetch', stubApi())

    renderPage(context(), 'partners')

    expect(await screen.findByText('/ PARTNER PROGRAMS')).toBeInTheDocument()
    expect(screen.queryByText(/comes off the front page altogether/i)).not.toBeInTheDocument()
  })

  it('holds the artwork well open for a program that has none', async () => {
    vi.stubGlobal('fetch', stubApi())

    renderPage(context(), 'partners')

    expect(await screen.findByText('[ IMAGE ]')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'TAKE THE ARTWORK OFF' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /crop/i })).not.toBeInTheDocument()
  })

  it('offers a crop only once there is artwork, and saves it as a crop', async () => {
    const withArt = { ...PROGRAM, imageUrl: '/api/files/logo' }
    const stub = stubApi(undefined, undefined, { ...PAGE, partners: [withArt] })
    vi.stubGlobal('fetch', stub)

    renderPage(context(), 'partners')

    fireEvent.click(
      await screen.findByRole('button', { name: 'Crop the artwork for program 1' }),
    )
    expect(
      screen.getByRole('application', { name: /drag to choose/i }),
    ).toHaveClass('aspect-[5/2]')

    fireEvent.click(screen.getByRole('button', { name: 'DONE' }))

    await waitFor(() => {
      expect(callsOf(stub, 'PATCH')).toHaveLength(1)
    })
    expect(bodyOf(callsOf(stub, 'PATCH')[0]![1])).toEqual({
      focalX: 50,
      focalY: 50,
      zoom: 1,
      imageCropped: true,
    })
    await waitFor(() => {
      expect(screen.queryByRole('application')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'SHOW IT WHOLE' })).toBeInTheDocument()
  })

  it('is closed to anybody who is not an officer', () => {
    vi.stubGlobal('fetch', stubApi())

    renderPage(context('MEMBER'), 'photos')

    expect(screen.getByText('This desk belongs to the officers.')).toBeInTheDocument()
  })

  /** Dues before role, the order every other desk uses: a lapsed officer is
      still an officer, and the sentence they need is about a payment. */
  it('sends a lapsed officer to dues before it mentions the desk', () => {
    vi.stubGlobal('fetch', stubApi())

    renderPage(
      context('OFFICER', {
        data: {
          status: 'LAPSED',
          hasAccess: false,
          duesRequired: true,
          paidThrough: null,
          freeThrough: null,
          term,
          billable: term,
          freeActive: false,
          canActivate: false,
          surveyPending: false,
          surveyPromptDismissed: false,
          slicerTrained: true,
          printOperator: false,
        },
      } as Partial<DashboardContext['membership']>),
    )

    expect(screen.getByText('Your dues have lapsed.')).toBeInTheDocument()
  })
})
