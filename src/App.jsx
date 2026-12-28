import { Component, useEffect, useState } from 'react'
import {
  ArrowLeftRight,
  Boxes,
  Building2,
  CalendarClock,
  ChevronDown,
  Clock,
  Database,
  FileCheck2,
  FileText,
  Folder,
  FolderTree,
  Home,
  Kanban,
  Layers,
  ListChecks,
  LoaderCircle,
  LogOut,
  Menu,
  Package,
  Plus,
  Receipt,
  Ruler,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  UserCheck,
  Users,
  Warehouse,
  X,
} from 'lucide-react'
import { isSupabaseConfigured, supabase } from './lib/supabase.js'
import { checkExtendedSchemaReady, fetchMemberships } from './lib/erpApi.js'
import { capitalize, displayError } from './lib/format.js'
import { CenteredLoader, InlineMessage, Modal } from './components/UiKit.jsx'
import { DashboardModule } from './components/DashboardModule.jsx'
import { ActivitiesModule, MasterDataEntityView } from './components/MasterDataModule.jsx'
import { CrmKanbanModule } from './components/CrmKanbanModule.jsx'
import { DocumentModule } from './components/SalesPurchaseModule.jsx'
import { InventoryModule } from './components/InventoryModule.jsx'
import {
  ProjectsListModule,
  ShiftScheduleModule,
  TasksModule,
  TimeEntriesModule,
} from './components/ProjectsModule.jsx'
import './App.css'

const FORMS = {
  dashboard: { id: 'dashboard', label: 'Dashboard', icon: Home, requiresExtended: false },
  leads: { id: 'leads', label: 'Leads', icon: Kanban, requiresExtended: true },
  sales_orders: { id: 'sales_orders', label: 'Sales orders', icon: ShoppingBag, requiresExtended: true },
  sales_invoices: { id: 'sales_invoices', label: 'Sales invoices', icon: FileText, requiresExtended: false },
  purchase_orders: { id: 'purchase_orders', label: 'Purchase orders', icon: ShoppingCart, requiresExtended: true },
  vendor_bills: { id: 'vendor_bills', label: 'Vendor bills', icon: Receipt, requiresExtended: true },
  stock_balances: { id: 'stock_balances', label: 'Stock balances', icon: Boxes, requiresExtended: true },
  stock_movements: { id: 'stock_movements', label: 'Stock movements', icon: ArrowLeftRight, requiresExtended: true },
  warehouses: { id: 'warehouses', label: 'Warehouses', icon: Warehouse, requiresExtended: true },
  projects: { id: 'projects', label: 'Projects', icon: Folder, requiresExtended: true },
  tasks: { id: 'tasks', label: 'Tasks', icon: ListChecks, requiresExtended: true },
  time_entries: { id: 'time_entries', label: 'Time entries', icon: Clock, requiresExtended: true },
  shifts: { id: 'shifts', label: 'Shift schedule', icon: FileCheck2, requiresExtended: true },
  partners: { id: 'partners', label: 'Partners', icon: Users, requiresExtended: false },
  items: { id: 'items', label: 'Items', icon: Package, requiresExtended: false },
  categories: { id: 'categories', label: 'Categories', icon: FolderTree, requiresExtended: false },
  units: { id: 'units', label: 'Units of measure', icon: Ruler, requiresExtended: false },
  employees: { id: 'employees', label: 'Employees', icon: UserCheck, requiresExtended: true },
  activities: { id: 'activities', label: 'Activities', icon: CalendarClock, requiresExtended: true },
}

const NAVIGATION = [
  { label: 'Workspace', items: ['dashboard'] },
  { label: 'CRM', items: ['leads', 'activities'] },
  { label: 'Sales', items: ['sales_orders', 'sales_invoices'] },
  { label: 'Purchase', items: ['purchase_orders', 'vendor_bills'] },
  { label: 'Inventory', items: ['stock_balances', 'stock_movements', 'warehouses'] },
  { label: 'Projects', items: ['projects', 'tasks', 'time_entries', 'shifts'] },
  { label: 'Master data', items: ['partners', 'items', 'categories', 'units', 'employees'] },
]

class AppErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="setup-screen">
          <div className="setup-card">
            <p className="eyebrow">APPLICATION ERROR</p>
            <h1>Something went wrong</h1>
            <p className="setup-copy">{displayError(this.state.error)}</p>
            <button
              type="button"
              className="button button-primary"
              onClick={() => window.location.reload()}
            >
              Reload workspace
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

function App() {
  if (!isSupabaseConfigured) {
    return <SetupScreen />
  }
  return (
    <AppErrorBoundary>
      <ConnectedApp />
    </AppErrorBoundary>
  )
}

function SetupScreen() {
  return (
    <div className="setup-screen">
      <div className="setup-card">
        <div className="brand-mark">
          <Building2 size={22} />
        </div>
        <p className="eyebrow">MYCOMPANYDEMO WORKSPACE</p>
        <h1>Connect your Supabase project</h1>
        <p className="setup-copy">
          Add your project URL and public anon/publishable key to <code>.env.local</code>, then restart the dev server.
        </p>
        <div className="setup-steps">
          <div>
            <span>1</span>
            <p>
              Run both SQL migrations in <code>supabase/migrations</code> in the Supabase SQL Editor.
            </p>
          </div>
          <div>
            <span>2</span>
            <p>
              Copy <code>.env.example</code> to <code>.env.local</code>.
            </p>
          </div>
          <div>
            <span>3</span>
            <p>
              Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>.
            </p>
          </div>
        </div>
        <div className="security-note">
          <ShieldCheck size={18} />
          <span>Never use a Supabase service-role key in the browser app.</span>
        </div>
      </div>
    </div>
  )
}

function ConnectedApp() {
  const [session, setSession] = useState(undefined)
  const [authError, setAuthError] = useState('')

  useEffect(() => {
    let active = true
    const loadSession = async () => {
      const { data, error } = await supabase.auth.getSession()
      if (!active) return
      if (error) setAuthError(displayError(error))
      setSession(data.session || null)
    }

    loadSession().catch((error) => {
      if (active) {
        setAuthError(displayError(error))
        setSession(null)
      }
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setAuthError('')
      setSession(nextSession)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  if (session === undefined) {
    return <CenteredLoader label="Checking your session" />
  }

  if (!session) {
    return <AuthScreen authError={authError} setAuthError={setAuthError} />
  }

  return <OrganizationWorkspace session={session} />
}

function AuthScreen({ authError, setAuthError }) {
  const [mode, setMode] = useState('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const isSignUp = mode === 'sign-up'

  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setAuthError('')
    setNotice('')
    try {
      const result = isSignUp
        ? await supabase.auth.signUp({ email: email.trim(), password })
        : await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (result.error) throw result.error
      if (isSignUp && !result.data.session) {
        setNotice('Check your email to confirm the new account, then sign in.')
      }
    } catch (error) {
      setAuthError(displayError(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-screen">
      <div className="auth-aside">
        <div className="brand-lockup">
          <span className="brand-mark">
            <Building2 size={21} />
          </span>
          <span>MyCompanyDemo</span>
        </div>
        <div className="auth-aside-copy">
          <span className="eyebrow">ERP &amp; CRM WORKSPACE</span>
          <h1>One platform for your business.</h1>
          <p>
            Unified CRM pipelines, sales orders &amp; invoicing, purchasing, warehouse inventory, projects, Gantt tasks,
            shift scheduling, and activity calendar.
          </p>
        </div>
        <div className="auth-aside-foot">lsFusion-inspired ERP workspace on Supabase</div>
      </div>
      <main className="auth-main">
        <div className="auth-card">
          <div className="mobile-brand">
            <span className="brand-mark">
              <Building2 size={21} />
            </span>{' '}
            MyCompanyDemo
          </div>
          <span className="eyebrow">{isSignUp ? 'GET STARTED' : 'WELCOME BACK'}</span>
          <h2>{isSignUp ? 'Create your account' : 'Sign in to your account'}</h2>
          <p className="muted">
            {isSignUp ? 'Use your work email to create a new workspace.' : 'Enter your credentials to continue.'}
          </p>
          {authError && <InlineMessage tone="error" message={authError} />}
          {notice && <InlineMessage tone="success" message={notice} />}
          <form onSubmit={submit} className="form-stack">
            <label className="field">
              <span>Email address</span>
              <input
                autoComplete="email"
                type="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label className="field">
              <span>Password</span>
              <input
                autoComplete={isSignUp ? 'new-password' : 'current-password'}
                type="password"
                minLength="8"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              {isSignUp && <small>Use at least 8 characters.</small>}
            </label>
            <button className="button button-primary full-width" type="submit" disabled={busy}>
              {busy ? <LoaderCircle className="spin" size={17} /> : null}
              {busy ? 'Please wait…' : isSignUp ? 'Create account' : 'Sign in'}
            </button>
          </form>
          <p className="auth-switch">
            {isSignUp ? 'Already have an account?' : 'New to MyCompanyDemo?'}
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setMode(isSignUp ? 'sign-in' : 'sign-up')
                setAuthError('')
                setNotice('')
              }}
            >
              {isSignUp ? 'Sign in' : 'Create an account'}
            </button>
          </p>
        </div>
      </main>
    </div>
  )
}

function OrganizationWorkspace({ session }) {
  const [memberships, setMemberships] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [createMode, setCreateMode] = useState(false)
  const [organizationName, setOrganizationName] = useState('')
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    let active = true
    fetchMemberships(session.user.id)
      .then((normalized) => {
        if (!active) return
        setError('')
        setMemberships(normalized)
        const storageKey = `mycompany-org:${session.user.id}`
        const savedId = window.localStorage.getItem(storageKey)
        setSelectedId(normalized.some((org) => org.id === savedId) ? savedId : normalized[0]?.id || '')
        setBusy(false)
      })
      .catch((loadError) => {
        if (!active) return
        setError(displayError(loadError))
        setMemberships([])
        setBusy(false)
      })
    return () => {
      active = false
    }
  }, [session.user.id])

  const createOrganization = async (event) => {
    event.preventDefault()
    setCreating(true)
    setError('')
    try {
      const { data, error: rpcError } = await supabase.rpc('create_organization', {
        p_name: organizationName.trim(),
      })
      if (rpcError) throw rpcError
      setOrganizationName('')
      setCreateMode(false)
      const next = await fetchMemberships(session.user.id)
      setMemberships(next)
      if (data) {
        window.localStorage.setItem(`mycompany-org:${session.user.id}`, data)
        setSelectedId(data)
      }
    } catch (rpcError) {
      setError(displayError(rpcError))
    } finally {
      setCreating(false)
    }
  }

  const selectedOrganization = memberships.find((org) => org.id === selectedId)
  const selectOrganization = (organizationId) => {
    setSelectedId(organizationId)
    window.localStorage.setItem(`mycompany-org:${session.user.id}`, organizationId)
  }

  if (busy) return <CenteredLoader label="Loading your organizations" />

  if (memberships.length === 0) {
    return (
      <div className="onboarding-screen">
        <div className="onboarding-card">
          <div className="brand-mark">
            <Building2 size={22} />
          </div>
          <span className="eyebrow">YOUR WORKSPACE</span>
          <h1>Create your organization</h1>
          <p className="muted">Business records are isolated by organization. Your new organization starts empty.</p>
          {error && <InlineMessage tone="error" message={error} />}
          <form onSubmit={createOrganization} className="form-stack">
            <label className="field">
              <span>Organization name</span>
              <input
                required
                minLength="2"
                maxLength="120"
                value={organizationName}
                onChange={(event) => setOrganizationName(event.target.value)}
              />
            </label>
            <button className="button button-primary full-width" disabled={creating}>
              {creating ? <LoaderCircle className="spin" size={17} /> : null}
              Create workspace
            </button>
          </form>
          <button className="text-button sign-out-link" type="button" onClick={() => supabase.auth.signOut()}>
            Sign out
          </button>
        </div>
      </div>
    )
  }

  if (!selectedOrganization) return <CenteredLoader label="Opening your workspace" />

  return (
    <WorkspaceShell
      session={session}
      organization={selectedOrganization}
      organizations={memberships}
      onSelectOrganization={selectOrganization}
      onSignOut={() => supabase.auth.signOut()}
      error={error}
      clearError={() => setError('')}
      onOpenCreateOrganization={() => setCreateMode(true)}
      createMode={createMode}
      organizationName={organizationName}
      setOrganizationName={setOrganizationName}
      createOrganization={createOrganization}
      creating={creating}
      cancelCreate={() => setCreateMode(false)}
    />
  )
}

function WorkspaceShell({
  session,
  organization,
  organizations,
  onSelectOrganization,
  onSignOut,
  error: workspaceError,
  clearError,
  onOpenCreateOrganization,
  createMode,
  organizationName,
  setOrganizationName,
  createOrganization,
  creating,
  cancelCreate,
}) {
  const [openTabs, setOpenTabs] = useState(['dashboard'])
  const [activeTab, setActiveTab] = useState('dashboard')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [extendedReady, setExtendedReady] = useState(true)
  const [migrationDismissed, setMigrationDismissed] = useState(false)

  useEffect(() => {
    let active = true
    checkExtendedSchemaReady(organization.id).then((ready) => {
      if (active) setExtendedReady(ready)
    })
    return () => {
      active = false
    }
  }, [organization.id])

  const openFormTab = (formId) => {
    if (!FORMS[formId]) return
    setOpenTabs((cur) => (cur.includes(formId) ? cur : [...cur, formId]))
    setActiveTab(formId)
    setSidebarOpen(false)
  }

  const closeFormTab = (formId, event) => {
    event.stopPropagation()
    setOpenTabs((cur) => {
      const next = cur.filter((id) => id !== formId)
      if (next.length === 0) {
        setActiveTab('dashboard')
        return ['dashboard']
      }
      if (activeTab === formId) {
        setActiveTab(next[next.length - 1])
      }
      return next
    })
  }

  const activeForm = FORMS[activeTab] || FORMS.dashboard

  const renderFormContent = (formId) => {
    const def = FORMS[formId]
    if (def?.requiresExtended && !extendedReady) {
      return (
        <div className="panel migration-panel">
          <div className="empty-icon">
            <Database size={22} />
          </div>
          <h2>Run the ERP modules migration</h2>
          <p className="muted">
            To use <strong>{def.label}</strong>, run{' '}
            <code>supabase/migrations/20261228150000_erp_modules.sql</code> in your Supabase SQL Editor, then click
            Recheck below.
          </p>
          <button
            type="button"
            className="button button-primary"
            onClick={async () => {
              const ready = await checkExtendedSchemaReady(organization.id)
              setExtendedReady(ready)
            }}
          >
            Recheck database schema
          </button>
        </div>
      )
    }

    switch (formId) {
      case 'dashboard':
        return (
          <DashboardModule
            key={`dashboard:${organization.id}`}
            organization={organization}
            extendedReady={extendedReady}
            onOpenTab={openFormTab}
          />
        )
      case 'leads':
        return (
          <CrmKanbanModule
            key={`leads:${organization.id}`}
            organization={organization}
            onOpenTab={openFormTab}
          />
        )
      case 'activities':
        return <ActivitiesModule key={`activities:${organization.id}`} organization={organization} />
      case 'sales_orders':
      case 'sales_invoices':
      case 'purchase_orders':
      case 'vendor_bills':
        return (
          <DocumentModule
            key={`${formId}:${organization.id}`}
            docType={formId}
            organization={organization}
            extendedReady={extendedReady}
            onOpenTab={openFormTab}
          />
        )
      case 'stock_balances':
      case 'stock_movements':
        return <InventoryModule key={`${formId}:${organization.id}`} mode={formId} organization={organization} />
      case 'projects':
        return <ProjectsListModule key={`projects:${organization.id}`} organization={organization} />
      case 'tasks':
        return <TasksModule key={`tasks:${organization.id}`} organization={organization} />
      case 'time_entries':
        return <TimeEntriesModule key={`time:${organization.id}`} organization={organization} />
      case 'shifts':
        return <ShiftScheduleModule key={`shifts:${organization.id}`} organization={organization} />
      case 'partners':
      case 'items':
      case 'categories':
      case 'units':
      case 'employees':
      case 'warehouses':
        return (
          <MasterDataEntityView
            key={`${formId}:${organization.id}`}
            entityKey={formId}
            organization={organization}
          />
        )
      default:
        return null
    }
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
        <div className="sidebar-brand">
          <span className="brand-mark">
            <Layers size={19} />
          </span>
          <span className="brand-name">MyCompanyDemo</span>
        </div>

        <div className="sidebar-org">
          <div className="org-avatar">{organization.name.slice(0, 1).toUpperCase()}</div>
          <div className="org-label">
            <strong>{organization.name}</strong>
            <span>{capitalize(organization.role)}</span>
          </div>
          <ChevronDown size={14} />
        </div>

        <nav className="side-nav" aria-label="Main navigation">
          {NAVIGATION.map((section) => (
            <div className="nav-section" key={section.label}>
              <div className="nav-section-label">{section.label}</div>
              {section.items.map((formId) => {
                const form = FORMS[formId]
                const Icon = form.icon
                return (
                  <button
                    className={`nav-link ${activeTab === formId ? 'nav-link-active' : ''}`}
                    key={formId}
                    type="button"
                    onClick={() => openFormTab(formId)}
                  >
                    <Icon size={16} />
                    <span>{form.label}</span>
                  </button>
                )
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <button type="button" className="user-button" onClick={onSignOut}>
            <div className="user-avatar">{session.user.email?.slice(0, 1).toUpperCase() || 'U'}</div>
            <span className="user-details">
              <strong>{session.user.email}</strong>
              <small>Sign out</small>
            </span>
            <LogOut size={15} />
          </button>
        </div>
      </aside>

      {sidebarOpen && (
        <button className="sidebar-scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />
      )}

      <main className="main-shell">
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            type="button"
            aria-label="Open navigation"
            onClick={() => setSidebarOpen(true)}
          >
            <Menu size={19} />
          </button>
          <div className="breadcrumbs">
            <span>MyCompanyDemo</span>
            <span className="breadcrumb-separator">/</span>
            <strong>{activeForm.label}</strong>
          </div>
          <div className="topbar-actions">
            {organizations.length > 1 && (
              <select
                aria-label="Organization"
                className="organization-select"
                value={organization.id}
                onChange={(event) => onSelectOrganization(event.target.value)}
              >
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            )}
            {organizations.length === 1 && (
              <span className="topbar-org">
                <Building2 size={15} />
                {organization.name}
              </span>
            )}
            <button
              className="button button-secondary button-small add-org-button"
              type="button"
              onClick={onOpenCreateOrganization}
            >
              <Plus size={14} />
              Add organization
            </button>
          </div>
        </header>

        <div className="lsf-tabbar" role="tablist" aria-label="Open forms">
          {openTabs.map((tabId) => {
            const form = FORMS[tabId]
            if (!form) return null
            const Icon = form.icon
            const isActive = activeTab === tabId
            return (
              <div
                key={tabId}
                role="tab"
                aria-selected={isActive}
                tabIndex={0}
                className={`lsf-tab ${isActive ? 'active' : ''}`}
                onClick={() => setActiveTab(tabId)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') setActiveTab(tabId)
                }}
              >
                <Icon size={13} />
                <span>{form.label}</span>
                {openTabs.length > 1 && (
                  <button
                    type="button"
                    className="lsf-tab-close"
                    aria-label={`Close ${form.label}`}
                    onClick={(e) => closeFormTab(tabId, e)}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            )
          })}
        </div>

        <div className="main-content">
          {workspaceError && <InlineMessage tone="error" message={workspaceError} onClose={clearError} />}
          {!extendedReady && !migrationDismissed && (
            <InlineMessage
              tone="error"
              message="Extended ERP tables are not applied yet. Run supabase/migrations/20261228150000_erp_modules.sql in Supabase SQL Editor to enable CRM, Sales Orders, Purchase, Inventory, Projects, Shifts, and Activities."
              onClose={() => setMigrationDismissed(true)}
            />
          )}
          {createMode && (
            <OrganizationDialog
              name={organizationName}
              setName={setOrganizationName}
              error={workspaceError}
              onSubmit={createOrganization}
              onCancel={cancelCreate}
              busy={creating}
            />
          )}
          {renderFormContent(activeTab)}
        </div>
      </main>
    </div>
  )
}

function OrganizationDialog({ name, setName, error, onSubmit, onCancel, busy }) {
  return (
    <Modal title="Add organization" onClose={onCancel}>
      <form className="form-stack" onSubmit={onSubmit}>
        <p className="muted">Each organization has its own isolated partners, items, orders, projects, and invoices.</p>
        {error && <InlineMessage tone="error" message={error} />}
        <label className="field">
          <span>Name</span>
          <input
            required
            minLength="2"
            maxLength="120"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <div className="dialog-actions">
          <button className="button button-secondary" type="button" onClick={onCancel}>
            Cancel
          </button>
          <button className="button button-primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create organization'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default App
