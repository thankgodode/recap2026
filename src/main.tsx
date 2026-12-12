import { StrictMode, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { createRootRoute, createRoute, createRouter, Link, Outlet, RouterProvider } from '@tanstack/react-router'
import { Aperture } from 'lucide-react'
import { useSavedBackgroundExport } from './backgroundExport'
import { Home } from './Home'
import type { EditorLocation } from './Editor'
import './styles.css'

const Editor = lazy(() => import('./Editor'))

const rootRoute = createRootRoute({
  component: SiteLayout,
  notFoundComponent: () => (
    <main className="not-found">
      <h1>Page not found</h1>
      <Link to="/" className="button button--primary">Back to home</Link>
    </main>
  ),
})

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: LandingPage,
})

const editorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/create',
  validateSearch: (search: Record<string, unknown>): { step?: number; example?: boolean; view?: EditorLocation['view']; from?: 'memories' } => {
    const step = search.step
    const view = search.view
    return {
      step: typeof step === 'number' && Number.isSafeInteger(step) && step >= 0 ? step : undefined,
      example: search.example === true || undefined,
      view: view === 'memory' || view === 'memories' || view === 'reveal' || view === 'review' ? view : undefined,
      from: search.from === 'memories' ? 'memories' : undefined,
    }
  },
  pendingComponent: () => <main className="not-found" role="status">Opening the editor…</main>,
  component: EditorPage,
})

const router = createRouter({
  routeTree: rootRoute.addChildren([homeRoute, editorRoute]),
  defaultPreload: 'intent',
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

function SiteLayout() {
  const backgroundExport = useSavedBackgroundExport()
  return (
    <div className="site-shell">
      <header className="site-header">
        <Link to="/" className="wordmark" aria-label="2026 Recap home">
          <span className="brand-icon"><Aperture aria-hidden="true" size={22} strokeWidth={2.3} /></span>
          <span>recap<span className="brand-year"> ’26</span></span>
        </Link>
        {backgroundExport ? (
          <Link to="/create" search={(current) => ({ view: 'review', example: current.example })} className="header-domain header-export">
            Background export
          </Link>
        ) : <span className="header-domain">hornbbil.xyz</span>}
      </header>
      <Outlet />
    </div>
  )
}

function LandingPage() {
  const navigate = homeRoute.useNavigate()
  return (
    <Home
      onStart={() => void navigate({ to: '/create', search: {} })}
      onDemo={() => void navigate({ to: '/create', search: { view: 'reveal', example: true } })}
    />
  )
}

function EditorPage() {
  const { step = 0, example = false, view, from } = editorRoute.useSearch()
  const navigate = editorRoute.useNavigate()
  const currentView = view ?? (step === 3 ? 'review' : 'memory')
  const location: EditorLocation = currentView === 'memory'
    ? { view: currentView, index: step, fromMemories: from === 'memories' }
    : { view: currentView }

  function navigateEditor(next: EditorLocation) {
    const search = { example: example || undefined }
    if (next.view === 'memory') {
      void navigate({ search: { ...search, view: 'memory', step: next.index || undefined, from: next.fromMemories ? 'memories' : undefined } })
    } else {
      void navigate({ search: { ...search, view: next.view }, replace: currentView === 'reveal' && next.view === 'memories' })
    }
  }

  return (
    <Editor
      key={example ? 'example' : 'new'}
      location={location}
      example={example}
      onNavigate={navigateEditor}
      onMakeRecap={example ? () => void navigate({ search: {} }) : undefined}
    />
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><RouterProvider router={router} /></StrictMode>,
)
