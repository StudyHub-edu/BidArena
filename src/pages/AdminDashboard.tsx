import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import {
  Activity, Ban, Bell, ChartNoAxesColumnIncreasing, Check, ChevronRight, Clock3,
  Database, Gavel, ImagePlus, LayoutDashboard, LogOut, MessageSquareText, Pencil,
  Plus, RefreshCw, Search, Settings, Shield, ShieldCheck, Trash2, Trophy,
  UserPlus, UserRoundCheck, Users, UsersRound,
} from 'lucide-react'
import { Alert, Button } from '../components/UI'
import { PageLoading } from '../components/Layout'
import { useAuth } from '../context/AuthContext'
import { readableError } from '../lib/utils'
import { getLocalPlayerPhoto } from '../services/playerPhotos'
import {
  deleteAdminAnnouncement, deleteAdminPlayer, getAdminDashboardData, manageAdminUser,
  publishAdminAnnouncement, replyToFeedback, saveAdminPlayer, type AdminPlayerInput,
  type AdminRecord, type AdminSection,
} from '../services/admin'
import './Admin.css'

const sections: Array<{ id: AdminSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'users', label: 'User management', icon: Users },
  { id: 'players', label: 'Player management', icon: Shield },
  { id: 'auctions', label: 'Auction management', icon: Gavel },
  { id: 'teams', label: 'Team management', icon: UsersRound },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'feedback', label: 'Feedback inbox', icon: MessageSquareText },
  { id: 'health', label: 'Database management', icon: Database },
  { id: 'settings', label: 'Platform settings', icon: Settings },
  { id: 'audit', label: 'Audit logs', icon: Activity },
]
const adminPlayerPageSize = 50

type OverviewData = {
  stats: Record<string, number>
  room_activity: Array<{ date: string; rooms: number; users: number }>
  recent_feedback: AdminRecord[]
  recent_rooms: AdminRecord[]
  player_usage?: unknown
  player_usage_error?: string | null
}

const columns: Record<string, Array<[string, string]>> = {
  users: [['full_name', 'Name'], ['email', 'Email'], ['username', 'Username'], ['room_count', 'Rooms'], ['team_count', 'Teams'], ['created_at', 'Joined']],
  players: [['name', 'Player'], ['country', 'Country'], ['age', 'Age'], ['batting_hand', 'Batting hand'], ['bowling_style', 'Bowling style'], ['role', 'Role'], ['speciality', 'Speciality'], ['formats_count', 'Formats'], ['base_price', 'Base price']],
  auctions: [['room_name', 'Room'], ['room_code', 'Code'], ['host_name', 'Host'], ['host_email', 'Host email'], ['status', 'Status'], ['match_format', 'Format'], ['participant_count', 'Participants'], ['team_count', 'Teams'], ['player_count', 'Players'], ['created_at', 'Created']],
  teams: [['team_name', 'Team'], ['owner_name', 'Owner'], ['owner_email', 'Owner email'], ['room_name', 'Auction room'], ['room_status', 'Room status'], ['player_count', 'Players'], ['created_at', 'Created']],
  audit: [['action', 'Action'], ['entity_type', 'Area'], ['actor_email', 'Admin'], ['details', 'Details'], ['created_at', 'Time']],
}

const sectionTitles: Record<AdminSection, string> = {
  overview: 'Dashboard overview',
  users: 'User management',
  players: 'Player management',
  auctions: 'Auction management',
  teams: 'Team management',
  notifications: 'Notifications',
  feedback: 'Feedback inbox',
  health: 'Database management',
  settings: 'Platform settings',
  audit: 'Audit logs',
}

function isAdminSection(value?: string): value is AdminSection {
  return sections.some(section => section.id === value)
}

function records(value: unknown): AdminRecord[] {
  return Array.isArray(value) ? value.filter(item => typeof item === 'object' && item !== null) as AdminRecord[] : []
}

function dateLabel(value: unknown) {
  if (typeof value !== 'string') return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function display(value: unknown) {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

export default function AdminDashboard() {
  const { section: sectionParam } = useParams()
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const section = sectionParam === 'dashboard' || !isAdminSection(sectionParam) ? 'overview' : sectionParam
  const [data, setData] = useState<unknown>(null)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [playerPage, setPlayerPage] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [announcementTitle, setAnnouncementTitle] = useState('')
  const [announcementMessage, setAnnouncementMessage] = useState('')

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await getAdminDashboardData(section, query, {
        offset: playerPage * adminPlayerPageSize,
        limit: adminPlayerPageSize,
      })
      setData(result)
      setError('')
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setLoading(false)
    }
  }, [playerPage, query, section])

  useEffect(() => { void load() }, [load])

  const logout = async () => {
    setBusy(true)
    try {
      await signOut()
      navigate('/login', { replace: true })
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setBusy(false)
    }
  }

  const publish = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await publishAdminAnnouncement(announcementTitle, announcementMessage)
      setAnnouncementTitle('')
      setAnnouncementMessage('')
      setNotice('Announcement published to signed-in BidArena users.')
      await load()
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setBusy(false)
    }
  }

  const removeAnnouncement = async (id: string) => {
    if (!window.confirm('Delete this announcement for all users?')) return
    setBusy(true)
    setError('')
    try {
      await deleteAdminAnnouncement(id)
      setNotice('Announcement deleted.')
      await load()
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setBusy(false)
    }
  }

  const runAdminMutation = async (action: () => Promise<void>, message: string): Promise<boolean> => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
      setNotice(message)
      await load()
      return true
    } catch (reason) {
      setError(readableError(reason))
      return false
    } finally {
      setBusy(false)
    }
  }

  const overview = data as OverviewData | null
  const list = useMemo(
    () => section === 'players' ? records(objectValue(data)?.items) : records(data),
    [data, section],
  )
  const playerTotal = section === 'players' ? Number(objectValue(data)?.total ?? 0) : 0
  if (sectionParam && sectionParam !== 'dashboard' && !isAdminSection(sectionParam)) return <Navigate to="/admin/dashboard" replace />

  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <Link className="admin-brand" to="/admin/dashboard"><img src="/images/bidarena-logo.png" alt="BidArena" /><span>ADMIN CONSOLE</span></Link>
        <nav aria-label="Admin navigation">
          {sections.map(item => {
            const Icon = item.icon
            return <Link key={item.id} to={`/admin/${item.id}`} onClick={() => setPlayerPage(0)} className={section === item.id ? 'is-active' : ''}>
              <Icon size={17} /><span>{item.label}</span>{section === item.id && <ChevronRight size={14} />}
            </Link>
          })}
        </nav>
        <div className="admin-sidebar-promo"><Trophy size={30} /><strong>Build a bigger<br />cricket community.</strong><span>Tools for a fairer arena.</span></div>
      </aside>

      <header className="admin-topbar">
        <label className="admin-search"><Search size={16} /><input value={search} onChange={event => { setPlayerPage(0); setSearch(event.target.value) }} placeholder="Search users, players, rooms..." /></label>
        <div className="admin-topbar-user"><span className="admin-avatar">A</span><span><strong>Admin</strong><small>{user?.email}</small></span><button type="button" onClick={() => void logout()} disabled={busy} aria-label="Sign out"><LogOut size={16} /></button></div>
      </header>

      <main className="admin-main">
        <div className="admin-page-heading">
          <div><span className="eyebrow">BIDARENA CONTROL ROOM</span><h1>{section === 'overview' ? <>Welcome back, <span>Admin!</span></> : sectionTitles[section]}</h1><p>{section === 'overview' ? "Here's what's happening on BidArena today." : `${sectionTitles[section]} · live data from your BidArena project.`}</p></div>
          <Button type="button" variant="secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={15} />Refresh</Button>
        </div>
        {error && <Alert>{error}<button type="button" className="text-button" onClick={() => void load()}>Retry</button></Alert>}
        {notice && <Alert tone="success">{notice}</Alert>}
        {loading && !data ? <PageLoading label="Loading admin dashboard..." /> : (
          <>
            {section === 'overview' && overview && <Overview data={overview} search={search} />}
            {section === 'users' && <UserManagement
              rows={list}
              loading={loading}
              busy={busy}
              onCreate={(email, password, fullName) => runAdminMutation(
                () => manageAdminUser({ action: 'create', email, password, full_name: fullName }),
                'User created successfully.',
              )}
              onAction={(userId, action, durationHours) => runAdminMutation(
                () => manageAdminUser(action === 'suspend'
                  ? { action, user_id: userId, duration_hours: durationHours }
                  : { action, user_id: userId }),
                action === 'suspend' ? 'User suspended.' : action === 'ban' ? 'User permanently banned.' : 'User access restored.',
              )}
            />}
            {section === 'players' && <PlayerManagement
              rows={list}
              total={playerTotal}
              page={playerPage}
              pageSize={adminPlayerPageSize}
              onPageChange={setPlayerPage}
              loading={loading}
              busy={busy}
              onSave={(playerId, player) => runAdminMutation(
                () => saveAdminPlayer(playerId, player),
                playerId ? 'Player updated.' : 'Player added.',
              )}
              onDelete={playerId => runAdminMutation(
                () => deleteAdminPlayer(playerId),
                'Player deleted.',
              )}
            />}
            {['auctions', 'teams', 'audit'].includes(section) && (
              <DataTable section={section} rows={list} search={search} loading={loading} />
            )}
            {section === 'feedback' && (
              <div className="admin-feedback-list">
                {list.length === 0 ? <EmptyState icon={<MessageSquareText />} title="No feedback found" text="New feedback from users will appear here." /> : list.map(item => (
                  <FeedbackCard key={display(item.id)} item={item} busy={busy} onReply={async (reply, status) => {
                    setBusy(true)
                    setError('')
                    setNotice('')
                    try {
                      await replyToFeedback(String(item.id), reply, status)
                      setNotice('Reply sent. The user can see it in Help & Support.')
                      await load()
                    } catch (reason) {
                      setError(readableError(reason))
                    } finally {
                      setBusy(false)
                    }
                  }} />
                ))}
              </div>
            )}
            {section === 'notifications' && <section className="admin-card">
              <div className="admin-card-heading"><div><span className="eyebrow">PLATFORM ANNOUNCEMENTS</span><h2>Send a notification to users</h2><p>Published announcements appear in the signed-in BidArena notification menu.</p></div></div>
              <form className="admin-announcement-form" onSubmit={event => void publish(event)}>
                <label>Title<input value={announcementTitle} onChange={event => setAnnouncementTitle(event.target.value)} minLength={3} maxLength={100} required /></label>
                <label>Message<textarea value={announcementMessage} onChange={event => setAnnouncementMessage(event.target.value)} minLength={3} maxLength={2000} rows={4} required /></label>
                <Button type="submit" loading={busy}><Plus size={15} />Publish announcement</Button>
              </form>
              <div className="admin-announcement-list">{list.map(item => <article key={display(item.id)}>
                <div><strong>{display(item.title)}</strong><p>{display(item.message)}</p><small>{dateLabel(item.created_at)}</small></div>
                <button type="button" className="admin-icon-button is-danger" onClick={() => void removeAnnouncement(String(item.id))} disabled={busy} aria-label="Delete announcement"><Trash2 size={16} /></button>
              </article>)}</div>
            </section>}
            {section === 'health' && <HealthPanel data={data} />}
            {section === 'settings' && <SettingsPanel data={data} />}
          </>
        )}
        <footer className="admin-footer"><ShieldCheck size={14} /> Admin actions are authenticated and recorded · Signed in as {user?.email}</footer>
      </main>
    </div>
  )
}

function Overview({ data, search }: { data: OverviewData; search: string }) {
  const statCards = [
    ['Total users', data.stats?.users ?? 0, Users],
    ['Total players', data.stats?.players ?? 0, Shield],
    ['Auction rooms', data.stats?.rooms ?? 0, Gavel],
    ['Total teams', data.stats?.teams ?? 0, Trophy],
    ['Active rooms', data.stats?.active_rooms ?? 0, Activity],
    ['Open feedback', data.stats?.open_feedback ?? 0, MessageSquareText],
  ] as const
  const maxActivity = Math.max(1, ...((data.room_activity ?? []).flatMap(item => [item.users, item.rooms])))
  const playerUsage = objectValue(data.player_usage)
  const usageSummary = objectValue(playerUsage?.summary)
  const normalizedSearch = search.trim().toLowerCase()
  const matchesSearch = (player: AdminRecord) => !normalizedSearch
    || `${display(player.name)} ${display(player.country)} ${display(player.role)}`.toLowerCase().includes(normalizedSearch)
  const popularPlayers = records(playerUsage?.popular).filter(matchesSearch)
  const unusedPlayers = records(playerUsage?.unused).filter(matchesSearch)
  return (
    <>
      <div className="admin-stat-grid">{statCards.map(([label, value, Icon], index) => <article className={`admin-stat-card admin-stat-${index}`} key={label}>
        <span><Icon size={18} /></span><small>{label}</small><strong>{Number(value).toLocaleString()}</strong>
      </article>)}</div>
      <section className="admin-card admin-player-usage-card">
        <div className="admin-card-heading"><div><span className="eyebrow">COMPLETED AUCTIONS</span><h2>Player usage</h2><p>Usage counts are completed auctions where a player was in the pool; sold counts are auctions where they were bought.</p></div><Trophy size={19} /></div>
        <div className="admin-player-usage-summary">
          <span><small>Players used</small><strong>{display(usageSummary?.used_players ?? 0)}</strong></span>
          <span><small>Never used</small><strong>{display(usageSummary?.unused_players ?? 0)}</strong></span>
          <span><small>Player catalog</small><strong>{display(usageSummary?.total_players ?? 0)}</strong></span>
        </div>
        {data.player_usage_error && <p className="admin-player-usage-error">Player usage insights are unavailable: {data.player_usage_error}</p>}
        <div className="admin-player-usage-columns">
          <div><h3>Most used players ({popularPlayers.length})</h3>
            {popularPlayers.length
              ? popularPlayers.map(player => <PlayerUsageRow key={display(player.id)} player={player} />)
              : <p className="admin-player-usage-empty">{normalizedSearch ? 'No used players match this search.' : 'No completed auctions have player usage data yet.'}</p>}
          </div>
          <div><h3>Not used in completed auctions ({unusedPlayers.length})</h3>
            {unusedPlayers.length
              ? unusedPlayers.map(player => <PlayerUsageRow key={display(player.id)} player={player} />)
              : <p className="admin-player-usage-empty">{normalizedSearch ? 'No unused players match this search.' : 'Every player has appeared in a completed auction.'}</p>}
          </div>
        </div>
      </section>
      <div className="admin-content-grid">
        <section className="admin-card admin-analytics-card">
          <div className="admin-card-heading"><div><span className="eyebrow">LAST 14 DAYS</span><h2>Platform activity</h2><p>Daily new accounts and auction rooms.</p></div><ChartNoAxesColumnIncreasing size={19} /></div>
          <div className="admin-chart" role="img" aria-label="Daily new users and auction rooms for the last two weeks">
            {(data.room_activity ?? []).map(item => <div className="admin-chart-day" key={item.date} title={`${item.date}: ${item.users} users, ${item.rooms} rooms`}>
              <span className="admin-chart-bars"><i style={{ height: `${Math.max(3, item.users / maxActivity * 100)}%` }} /><b style={{ height: `${Math.max(3, item.rooms / maxActivity * 100)}%` }} /></span>
              <small>{item.date.slice(5)}</small>
            </div>)}
          </div>
          <div className="admin-chart-legend"><span><i /> New users</span><span><i /> New rooms</span></div>
        </section>
        <section className="admin-card admin-quick-actions">
          <div className="admin-card-heading"><div><span className="eyebrow">QUICK ACTIONS</span><h2>Admin workspace</h2></div><Gavel size={19} /></div>
          <div className="admin-quick-grid">{sections.filter(item => ['feedback', 'players', 'users', 'auctions', 'teams', 'notifications'].includes(item.id)).map(item => {
            const Icon = item.icon
            return <Link to={`/admin/${item.id}`} key={item.id}><Icon size={21} /><strong>{item.label}</strong></Link>
          })}</div>
        </section>
        <section className="admin-card admin-recent-card">
          <div className="admin-card-heading"><div><span className="eyebrow">RECENT ACTIVITY</span><h2>Latest feedback</h2></div><Link to="/admin/feedback">View inbox <ChevronRight size={14} /></Link></div>
          {(data.recent_feedback ?? []).length === 0 ? <EmptyState icon={<MessageSquareText />} title="No feedback yet" text="Feedback from users will appear here." /> : (data.recent_feedback ?? []).map(item => <div className="admin-activity-row" key={display(item.id)}><span className="admin-activity-icon"><MessageSquareText size={15} /></span><span><strong>{display(item.user_name)} · {display(item.category)}</strong><small>{display(item.message)}</small></span><time>{dateLabel(item.created_at)}</time></div>)}
        </section>
        <section className="admin-card admin-recent-card">
          <div className="admin-card-heading"><div><span className="eyebrow">AUCTION ROOMS</span><h2>Recently created</h2></div><Link to="/admin/auctions">View all <ChevronRight size={14} /></Link></div>
          {(data.recent_rooms ?? []).length === 0 ? <EmptyState icon={<Gavel />} title="No rooms yet" text="New auction rooms will appear here." /> : (data.recent_rooms ?? []).map(item => <div className="admin-activity-row" key={display(item.id)}><span className="admin-activity-icon is-blue"><Gavel size={15} /></span><span><strong>{display(item.room_name)}</strong><small>{display(item.match_format)} · {display(item.status)}</small></span><time>{dateLabel(item.created_at)}</time></div>)}
        </section>
      </div>
    </>
  )
}

function PlayerUsageRow({ player }: { player: AdminRecord }) {
  const image = (typeof player.photo_url === 'string' ? player.photo_url : '') || getLocalPlayerPhoto(display(player.name))
  return <div className="admin-player-usage-row">
    <span className="admin-player-usage-photo">{image ? <img src={image} alt="" loading="lazy" /> : <Shield size={14} />}</span>
    <span><strong>{display(player.name)}</strong><small>{display(player.country)} · {display(player.role)}</small></span>
    <small>{display(player.auction_count)} auctions · {display(player.sold_count)} sold</small>
  </div>
}

function UserManagement({
  rows, loading, busy, onCreate, onAction,
}: {
  rows: AdminRecord[]
  loading: boolean
  busy: boolean
  onCreate: (email: string, password: string, fullName: string) => Promise<boolean>
  onAction: (userId: string, action: 'suspend' | 'ban' | 'restore', durationHours: number) => Promise<boolean>
}) {
  const [formOpen, setFormOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [fullName, setFullName] = useState('')
  const [password, setPassword] = useState('')
  const [durationHours, setDurationHours] = useState(24)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (await onCreate(email, password, fullName)) {
      setEmail('')
      setFullName('')
      setPassword('')
      setFormOpen(false)
    }
  }
  const createAction = (userId: string, action: 'suspend' | 'ban' | 'restore') => {
    if (action === 'ban' && !window.confirm('Permanently ban this account? The user will be unable to sign in.')) return
    if (action === 'suspend' && !window.confirm(`Suspend this account for ${durationHours} hour(s)?`)) return
    void onAction(userId, action, durationHours)
  }

  return <div className="admin-management-stack">
    <section className="admin-card">
      <div className="admin-card-heading">
        <div><span className="eyebrow">ACCOUNT CONTROLS</span><h2>User management</h2><p>Create accounts, temporarily suspend access, permanently ban, or restore accounts.</p></div>
        <Button type="button" onClick={() => setFormOpen(value => !value)}><UserPlus size={15} />{formOpen ? 'Cancel' : 'Add user'}</Button>
      </div>
      {formOpen && <form className="admin-user-create-form" onSubmit={event => void submit(event)}>
        <label>Full name<input value={fullName} onChange={event => setFullName(event.target.value)} minLength={1} maxLength={80} required autoComplete="name" /></label>
        <label>Email address<input type="email" value={email} onChange={event => setEmail(event.target.value)} maxLength={254} required autoComplete="email" /></label>
        <label>Temporary password<input type="password" value={password} onChange={event => setPassword(event.target.value)} minLength={8} maxLength={128} required autoComplete="new-password" /><small>At least 8 characters. The password is sent securely to Supabase Auth and is never saved in BidArena.</small></label>
        <Button type="submit" loading={busy} disabled={busy}><UserPlus size={14} />Create account</Button>
      </form>}
    </section>
    <section className="admin-card admin-table-card">
      <div className="admin-card-heading"><div><span className="eyebrow">AUTHENTICATED ACCOUNTS</span><h2>{rows.length} users</h2><p>Suspend durations apply immediately; expired suspensions restore sign-in automatically.</p></div>
        <label className="admin-duration-select">Suspend for<select value={durationHours} onChange={event => setDurationHours(Number(event.target.value))}>
          <option value={1}>1 hour</option><option value={6}>6 hours</option><option value={12}>12 hours</option>
          <option value={24}>1 day</option><option value={72}>3 days</option><option value={168}>7 days</option>
          <option value={720}>30 days</option><option value={2160}>90 days</option>
        </select></label>
      </div>
      {loading && <div className="admin-table-loading">Updating results…</div>}
      {rows.length === 0 ? <EmptyState icon={<Search />} title="No users found" text="Try a different search term." /> : <div className="admin-table-scroll"><table><thead><tr><th>User</th><th>Status</th><th>Rooms</th><th>Teams</th><th>Joined</th><th>Actions</th></tr></thead><tbody>
        {rows.map(row => {
          const userId = String(row.id ?? '')
          const status = String(row.account_status ?? 'active')
          const isAdmin = String(row.email ?? '').toLowerCase() === 'aayushfourth@gmail.com'
          return <tr key={userId}>
            <td><strong>{display(row.full_name)}</strong><small className="admin-table-subtext">{display(row.email)}</small></td>
            <td><span className={`admin-status-pill is-${status}`}>{status}{status === 'suspended' && row.banned_until ? ` until ${dateLabel(row.banned_until)}` : ''}</span></td>
            <td>{display(row.room_count)}</td><td>{display(row.team_count)}</td><td>{dateLabel(row.created_at)}</td>
            <td><div className="admin-row-actions">
              {!isAdmin && status === 'active' && <><button type="button" onClick={() => createAction(userId, 'suspend')} disabled={busy} aria-label={`Suspend ${display(row.email)}`}><Clock3 size={14} />Suspend</button><button type="button" className="is-danger" onClick={() => createAction(userId, 'ban')} disabled={busy} aria-label={`Ban ${display(row.email)}`}><Ban size={14} />Ban</button></>}
              {!isAdmin && status !== 'active' && <button type="button" onClick={() => createAction(userId, 'restore')} disabled={busy}><UserRoundCheck size={14} />Restore</button>}
              {isAdmin && <small>Admin protected</small>}
            </div></td>
          </tr>
        })}
      </tbody></table></div>}
    </section>
  </div>
}

type PlayerDraft = {
  name: string
  country: string
  age: string
  battingHand: string
  bowlingStyle: string
  role: string
  speciality: string
  basePrice: string
  photoUrl: string
  photoFile: File | null
}

const emptyPlayerDraft: PlayerDraft = { name: '', country: '', age: '', battingHand: '', bowlingStyle: '', role: 'Batter', speciality: '', basePrice: '500000', photoUrl: '', photoFile: null }

function PlayerManagement({
  rows, total, page, pageSize, onPageChange, loading, busy, onSave, onDelete,
}: {
  rows: AdminRecord[]
  total: number
  page: number
  pageSize: number
  onPageChange: (page: number) => void
  loading: boolean
  busy: boolean
  onSave: (playerId: string | null, player: AdminPlayerInput) => Promise<boolean>
  onDelete: (playerId: string) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<PlayerDraft>(emptyPlayerDraft)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [photoError, setPhotoError] = useState('')
  const [formError, setFormError] = useState('')
  const [photoPreview, setPhotoPreview] = useState('')
  const previewObjectUrl = useRef('')
  const revokePreview = () => {
    if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current)
    previewObjectUrl.current = ''
    setPhotoPreview('')
  }
  useEffect(() => () => {
    if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current)
  }, [])
  const startNew = () => {
    revokePreview()
    setPhotoError('')
    setFormError('')
    setEditingId(null)
    setDraft(emptyPlayerDraft)
    setFormOpen(true)
  }
  const startEdit = (row: AdminRecord) => {
    revokePreview()
    setPhotoError('')
    setFormError('')
    setEditingId(String(row.id))
    setDraft({
      name: String(row.name ?? ''),
      country: String(row.country ?? ''),
      age: String(row.age ?? ''),
      battingHand: String(row.batting_hand ?? ''),
      bowlingStyle: String(row.bowling_style ?? ''),
      role: String(row.role ?? 'Batter'),
      speciality: String(row.speciality ?? ''),
      basePrice: String(row.base_price ?? 500000),
      photoUrl: String(row.photo_url ?? ''),
      photoFile: null,
    })
    setFormOpen(true)
  }
  const choosePhoto = (file: File | undefined) => {
    revokePreview()
    setPhotoError('')
    if (!file) {
      setDraft(current => ({ ...current, photoFile: null }))
      return
    }
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.type)) {
      setDraft(current => ({ ...current, photoFile: null }))
      setPhotoError('Choose a JPG, PNG, WebP, or AVIF image.')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setDraft(current => ({ ...current, photoFile: null }))
      setPhotoError('Player photos must be 5 MB or smaller.')
      return
    }
    previewObjectUrl.current = URL.createObjectURL(file)
    setPhotoPreview(previewObjectUrl.current)
    setDraft(current => ({ ...current, photoFile: file }))
  }
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const basePrice = Number(draft.basePrice)
    const age = draft.age ? Number(draft.age) : null
    if (!Number.isSafeInteger(basePrice) || basePrice <= 0) {
      setFormError('Enter a positive whole-number base price.')
      return
    }
    if (age !== null && (!Number.isInteger(age) || age < 1 || age > 100)) {
      setFormError('Enter an age from 1 to 100, or leave age blank.')
      return
    }
    setFormError('')
    const saved = await onSave(editingId, {
      name: draft.name.trim(),
      country: draft.country.trim(),
      age,
      battingHand: draft.battingHand.trim(),
      bowlingStyle: draft.bowlingStyle.trim(),
      role: draft.role.trim(),
      speciality: draft.speciality.trim(),
      basePrice,
      photoUrl: draft.photoUrl.trim(),
      photoFile: draft.photoFile,
      previousPhotoUrl: String(rows.find(row => String(row.id) === editingId)?.photo_url ?? ''),
    })
    if (saved) {
      revokePreview()
      setPhotoError('')
      setFormError('')
      setFormOpen(false)
      setEditingId(null)
      setDraft(emptyPlayerDraft)
    }
  }
  const deletePlayer = async (playerId: string) => {
    const deleted = await onDelete(playerId)
    if (deleted && rows.length === 1 && page > 0) onPageChange(page - 1)
  }
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const firstPlayer = total === 0 ? 0 : page * pageSize + 1
  const lastPlayer = Math.min(total, (page + 1) * pageSize)

  return <div className="admin-management-stack">
    <section className="admin-card">
      <div className="admin-card-heading"><div><span className="eyebrow">PLAYER CATALOG</span><h2>Player management</h2><p>Add players or edit their profile, photo, age, batting hand, bowling style, role, speciality, country, and base price.</p></div>
        <Button type="button" onClick={() => {
          if (formOpen) {
            revokePreview()
            setPhotoError('')
            setFormError('')
            setFormOpen(false)
          } else startNew()
        }}><Plus size={15} />{formOpen ? 'Close form' : 'Add player'}</Button>
      </div>
      {formOpen && <form className="admin-player-form" onSubmit={event => void submit(event)}>
        <label>Player name<input value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} minLength={1} maxLength={120} required /></label>
        <label>Country<input value={draft.country} onChange={event => setDraft({ ...draft, country: event.target.value })} maxLength={80} /></label>
        <label>Age<input type="number" min="1" max="100" step="1" value={draft.age} onChange={event => setDraft({ ...draft, age: event.target.value })} /></label>
        <label>Batting hand<input value={draft.battingHand} onChange={event => setDraft({ ...draft, battingHand: event.target.value })} maxLength={80} placeholder="Right-hand bat" /></label>
        <label>Bowling style<input value={draft.bowlingStyle} onChange={event => setDraft({ ...draft, bowlingStyle: event.target.value })} maxLength={120} placeholder="Right-arm fast" /></label>
        <label>Role<select value={draft.role} onChange={event => setDraft({ ...draft, role: event.target.value })}><option>Batter</option><option>Bowler</option><option>All-rounder</option><option>Wicketkeeper</option><option>Wicketkeeper-batter</option></select></label>
        <label>Speciality<input value={draft.speciality} onChange={event => setDraft({ ...draft, speciality: event.target.value })} maxLength={120} /></label>
        <label>Base price (INR)<input type="number" min="1" step="1" value={draft.basePrice} onChange={event => setDraft({ ...draft, basePrice: event.target.value })} required /></label>
        <label className="admin-player-photo-field"><span><ImagePlus size={14} />Upload player photo</span><input type="file" accept="image/jpeg,image/png,image/webp,image/avif" onChange={event => { choosePhoto(event.currentTarget.files?.[0]); event.currentTarget.value = '' }} /><small>JPG, PNG, WebP, or AVIF · max 5 MB. Admin-only upload.</small></label>
        <label className="admin-player-photo-field">Or use photo URL / local `/player-photos/name.jpg`<input type="text" value={draft.photoUrl} onChange={event => setDraft({ ...draft, photoUrl: event.target.value })} maxLength={1000} placeholder="https://... or /player-photos/player-name.jpg" /><small>An uploaded photo takes precedence over this URL.</small></label>
        {photoError && <p className="admin-player-photo-error" role="alert">{photoError}</p>}
        {formError && <p className="admin-player-photo-error" role="alert">{formError}</p>}
        {(photoPreview || draft.photoUrl || getLocalPlayerPhoto(draft.name)) && <div className="admin-player-preview-wrap"><img className="admin-player-preview" src={photoPreview || draft.photoUrl || getLocalPlayerPhoto(draft.name) || ''} alt={`${draft.name || 'Player'} portrait preview`} onError={event => { event.currentTarget.hidden = true }} onLoad={event => { event.currentTarget.hidden = false }} /><Button type="button" className="button-small" variant="secondary" onClick={() => { revokePreview(); setDraft({ ...draft, photoFile: null, photoUrl: '' }) }}><Trash2 size={13} />Clear custom photo</Button></div>}
        <Button type="submit" loading={busy} disabled={busy}><Check size={14} />{editingId ? 'Save changes' : 'Create player'}</Button>
      </form>}
    </section>
    <section className="admin-card admin-table-card">
      <div className="admin-card-heading"><div><span className="eyebrow">FULL PLAYER CATALOG</span><h2>{total.toLocaleString()} players</h2><p>Showing {firstPlayer.toLocaleString()}–{lastPlayer.toLocaleString()} of {total.toLocaleString()}. Search the full catalog above; every listed profile can be edited.</p></div></div>
      {loading && <div className="admin-table-loading">Updating results…</div>}
      {rows.length === 0 ? <EmptyState icon={<Search />} title="No players found" text="Try another search or add a player." /> : <div className="admin-table-scroll"><table><thead><tr><th>Photo</th><th>Player</th><th>Country</th><th>Age</th><th>Batting hand</th><th>Bowling style</th><th>Role</th><th>Speciality</th><th>Formats</th><th>Base price</th><th>Actions</th></tr></thead><tbody>
        {rows.map(row => {
          const photoUrl = (typeof row.photo_url === 'string' ? row.photo_url : '') || getLocalPlayerPhoto(String(row.name ?? ''))
          return <tr key={display(row.id)}>
          <td><span className="admin-player-thumbnail">{photoUrl ? <img src={photoUrl} alt={`${display(row.name)} portrait`} loading="lazy" /> : <UsersRound size={17} />}</span></td>
          <td>{display(row.name)}</td><td>{display(row.country)}</td><td>{display(row.age)}</td><td>{display(row.batting_hand)}</td><td>{display(row.bowling_style)}</td><td>{display(row.role)}</td><td>{display(row.speciality)}</td><td>{display(row.formats_count)}</td><td>{display(row.base_price)}</td>
          <td><div className="admin-row-actions"><button type="button" onClick={() => startEdit(row)} disabled={busy}><Pencil size={14} />Edit</button><button type="button" className="is-danger" onClick={() => { if (window.confirm(`Delete ${display(row.name)}? Players already used in auction or team history cannot be deleted.`)) void deletePlayer(String(row.id)) }} disabled={busy}><Trash2 size={14} />Delete</button></div></td>
        </tr>})}
      </tbody></table></div>}
      {total > pageSize && <nav className="admin-player-pagination" aria-label="Player result pages">
        <Button type="button" className="button-small" variant="secondary" disabled={loading || page === 0} onClick={() => onPageChange(page - 1)}>Previous</Button>
        <span>Page {page + 1} of {pageCount}</span>
        <Button type="button" className="button-small" variant="secondary" disabled={loading || page + 1 >= pageCount} onClick={() => onPageChange(page + 1)}>Next</Button>
      </nav>}
    </section>
  </div>
}

function DataTable({ section, rows, search, loading }: { section: string; rows: AdminRecord[]; search: string; loading: boolean }) {
  const fields = columns[section] ?? []
  return <section className="admin-card admin-table-card">
    <div className="admin-card-heading"><div><span className="eyebrow">LIVE PLATFORM DATA</span><h2>{sectionTitles[section as AdminSection]}</h2><p>{rows.length} records{search ? ` matching “${search}”` : ' · showing latest records'}</p></div></div>
    {loading && <div className="admin-table-loading">Updating results…</div>}
    {rows.length === 0 ? <EmptyState icon={<Search />} title="No matching records" text="Try a different search term." /> : <div className="admin-table-scroll"><table><thead><tr>{fields.map(([, label]) => <th key={label}>{label}</th>)}</tr></thead><tbody>
      {rows.map((row, index) => <tr key={display(row.id) === '—' ? index : display(row.id)}>{fields.map(([key]) => <td key={key} title={display(row[key])}>{key.endsWith('_at') ? dateLabel(row[key]) : display(row[key])}</td>)}</tr>)}
    </tbody></table></div>}
  </section>
}

function FeedbackCard({ item, busy, onReply }: { item: AdminRecord; busy: boolean; onReply: (reply: string, status: 'replied' | 'closed') => Promise<void> }) {
  const [reply, setReply] = useState('')
  const [status, setStatus] = useState<'replied' | 'closed'>('replied')
  const [expanded, setExpanded] = useState(item.status === 'open')
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    await onReply(reply, status)
    setReply('')
  }
  return <article className={`admin-feedback-card is-${display(item.status)}`}>
    <header><span className="admin-feedback-category">{display(item.category)}</span><span className={`admin-status-pill is-${display(item.status)}`}>{display(item.status)}</span><time>{dateLabel(item.created_at)}</time></header>
    <div className="admin-feedback-user"><strong>{display(item.user_name)}</strong><a href={`mailto:${display(item.email)}`}>{display(item.email)}</a></div>
    <p className="admin-feedback-message">{display(item.message)}</p>
    {typeof item.admin_reply === 'string' && item.admin_reply.length > 0 && <div className="admin-feedback-existing-reply"><strong>Previous admin reply · {dateLabel(item.replied_at)}</strong><p>{item.admin_reply}</p></div>}
    <button className="admin-inline-toggle" type="button" onClick={() => setExpanded(value => !value)}>{expanded ? 'Hide reply form' : item.admin_reply ? 'Update reply' : 'Reply to user'}</button>
    {expanded && <form className="admin-reply-form" onSubmit={event => void submit(event)}>
      <label>Reply<textarea value={reply} onChange={event => setReply(event.target.value)} maxLength={2000} minLength={1} rows={3} required placeholder={item.admin_reply ? 'Write an updated response...' : 'Write a helpful response...'} /></label>
      <label className="admin-reply-status">After replying<select value={status} onChange={event => setStatus(event.target.value as 'replied' | 'closed')}><option value="replied">Keep open for follow-up</option><option value="closed">Mark as closed</option></select></label>
      <Button type="submit" loading={busy} disabled={!reply.trim()}><Check size={14} />Send reply</Button>
    </form>}
  </article>
}

function HealthPanel({ data }: { data: unknown }) {
  const health = data as { connected?: boolean; checked_at?: string; checks?: Array<{ name: string; status: string; records: number }> } | null
  return <section className="admin-card">
    <div className="admin-card-heading"><div><span className="eyebrow">SYSTEM OVERVIEW</span><h2>Database health checks</h2><p>Live read checks using the current authenticated Supabase session · last checked {dateLabel(health?.checked_at)}.</p></div><Database size={19} /></div>
    <div className="admin-health-status"><i /> {health?.connected ? 'Database connection online' : 'Database connection unavailable'}</div>
    <div className="admin-health-grid">{(health?.checks ?? []).map(check => <article key={check.name}><span className="admin-health-indicator" /><strong>{check.name}</strong><small>{check.records.toLocaleString()} records · {check.status}</small></article>)}</div>
    <p className="admin-note">This dashboard does not expose database credentials or allow arbitrary SQL execution.</p>
  </section>
}

function SettingsPanel({ data }: { data: unknown }) {
  const settings = data as Record<string, unknown> | null
  const items: Array<[string, unknown]> = [
    ['Administrator account', settings?.admin_email],
    ['Authentication', settings?.auth_provider],
    ['Feedback replies', settings?.feedback_replies],
    ['Announcements', settings?.announcements],
    ['Service key in browser', settings?.service_role_key_exposed_to_browser],
    ['Password stored in app', settings?.password_stored_in_app],
  ]
  return <section className="admin-card">
    <div className="admin-card-heading"><div><span className="eyebrow">SECURITY & CONFIGURATION</span><h2>Platform settings</h2><p>Security posture and enabled admin features.</p></div><Settings size={19} /></div>
    <div className="admin-settings-list">{items.map(([label, value]) => <div key={label}><span>{label}</span><strong className={value === false ? 'is-good' : ''}>{display(value)}</strong></div>)}</div>
    <div className="admin-note">Admin account passwords are managed only through Supabase Auth. Change or reset the password in Supabase; it is never stored in this app.</div>
  </section>
}

function EmptyState({ icon, title, text }: { icon: import('react').ReactNode; title: string; text: string }) {
  return <div className="admin-empty">{icon}<strong>{title}</strong><p>{text}</p></div>
}
