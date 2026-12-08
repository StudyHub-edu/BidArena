import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowDown, ArrowLeft, ArrowUp, Check, Clock3, Crown, LockKeyhole, Save, Shield, UserRound, UsersRound } from 'lucide-react'
import { Alert, Button } from '../components/UI'
import { PageLoading } from '../components/Layout'
import { useAuth } from '../context/AuthContext'
import { formatCurrency, readableError } from '../lib/utils'
import { supabase } from '../lib/supabase'
import { getLocalPlayerPhoto } from '../services/playerPhotos'
import CountryFlag from '../components/CountryFlag'
import { configureAnalysisWeights, configurePlayingXISettings, loadPlayingXI, requestTeamAnalysis, savePlayingXI } from '../services/playingXI'
import type { PlayingXIData, XIPlayer } from '../types/playingXI'
import './PlayingXI.css'

const categories: Array<[string, string]> = [
  ['opening', 'Opening combination'],
  ['middle_order', 'Middle order'],
  ['finishing', 'Finishing'],
  ['all_rounders', 'All-rounders'],
  ['bowling_attack', 'Bowling attack'],
  ['spin_bowling', 'Spin bowling'],
  ['pace_bowling', 'Pace bowling'],
  ['wicketkeeping', 'Wicketkeeping'],
  ['team_balance', 'Team balance'],
  ['squad_depth', 'Squad depth'],
]

function localDateTime(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

function playerHas(player: XIPlayer, role: string) {
  return `${player.role} ${player.speciality ?? ''}`.toLowerCase().includes(role)
}

export default function PlayingXI() {
  const { id = '' } = useParams()
  const { user } = useAuth()
  const [data, setData] = useState<PlayingXIData | null>(null)
  const [teamId, setTeamId] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [captainId, setCaptainId] = useState('')
  const [viceCaptainId, setViceCaptainId] = useState('')
  const [wicketkeeperId, setWicketkeeperId] = useState('')
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [minimumPlayers, setMinimumPlayers] = useState(11)
  const [maximumPlayers, setMaximumPlayers] = useState(11)
  const [deadline, setDeadline] = useState('')
  const [minBatters, setMinBatters] = useState(0)
  const [minBowlingOptions, setMinBowlingOptions] = useState(0)
  const [minKeepers, setMinKeepers] = useState(1)
  const [maxOverseas, setMaxOverseas] = useState('')
  const [homeCountry, setHomeCountry] = useState('')
  const [allowCaptainWicketkeeper, setAllowCaptainWicketkeeper] = useState(true)
  const [allowViceKeeper, setAllowViceKeeper] = useState(true)
  const [allowChanges, setAllowChanges] = useState(false)
  const [weights, setWeights] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    if (!user || !id) return
    try {
      const result = await loadPlayingXI(id, user.id, teamId || undefined)
      setData(result)
      setTeamId(current => current || result.selectedTeam?.id || '')
      setError('')
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setLoading(false)
    }
  }, [id, teamId, user])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!supabase || !id) return
    const db = supabase
    const channel = db.channel(`playing-xi-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'playing_xi_submissions', filter: `room_id=eq.${id}` }, () => void load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trading_windows', filter: `room_id=eq.${id}` }, () => void load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trade_proposals', filter: `room_id=eq.${id}` }, () => void load())
      .subscribe()
    return () => { void db.removeChannel(channel) }
  }, [id, load])
  useEffect(() => {
    if (!data) return
    setWeights(Object.fromEntries(data.weights.map(weight => [weight.category, Number(weight.weight)])))
  }, [data?.room.match_format, data?.weights])
  useEffect(() => {
    if (!data?.settings) return
    const settings = data.settings
    setMinimumPlayers(settings.minimum_players)
    setMaximumPlayers(settings.maximum_players)
    setDeadline(localDateTime(settings.deadline))
    setMinBatters(settings.role_requirements.min_batters ?? 0)
    setMinBowlingOptions(settings.role_requirements.min_bowling_options ?? 0)
    setMinKeepers(settings.role_requirements.min_wicketkeepers ?? 0)
    setMaxOverseas(settings.role_requirements.max_overseas_players?.toString() ?? '')
    setHomeCountry(settings.role_requirements.home_country ?? '')
    setAllowCaptainWicketkeeper(settings.role_requirements.allow_captain_wicketkeeper ?? true)
    setAllowViceKeeper(settings.role_requirements.allow_vice_captain_wicketkeeper ?? true)
    setAllowChanges(settings.allow_post_submission_changes)
  }, [data?.settings])
  useEffect(() => {
    if (!data?.selectedTeam) return
    setSelectedIds(data.lineup.map(player => player.player_id))
    setCaptainId(data.lineup.find(player => player.is_captain)?.player_id ?? '')
    setViceCaptainId(data.lineup.find(player => player.is_vice_captain)?.player_id ?? '')
    setWicketkeeperId(data.lineup.find(player => player.is_wicketkeeper)?.player_id ?? '')
  }, [data?.selectedTeam?.id, data?.submission?.updated_at])

  const isHost = data?.room.host_id === user?.id
  const selectedTeam = data?.selectedTeam ?? null
  const selectedPlayers = useMemo(() => selectedIds
    .map(playerId => data?.purchases.find(player => player.player_id === playerId))
    .filter((player): player is XIPlayer => Boolean(player)), [data?.purchases, selectedIds])
  const filteredPlayers = useMemo(() => {
    const term = search.trim().toLocaleLowerCase()
    return (data?.purchases ?? []).filter(player => {
      const matchesSearch = !term || `${player.name} ${player.country ?? ''} ${player.role} ${player.speciality ?? ''}`.toLocaleLowerCase().includes(term)
      const matchesRole = roleFilter === 'all' || playerHas(player, roleFilter)
      return matchesSearch && matchesRole
    })
  }, [data?.purchases, roleFilter, search])
  const locked = Boolean(data?.submission?.status === 'submitted' && !data.settings?.allow_post_submission_changes)
  const weightsTotal = Object.values(weights).reduce((sum, weight) => sum + (Number.isFinite(weight) ? weight : 0), 0)

  const refresh = () => { setLoading(true); void load() }
  const run = async (action: () => Promise<void>, success?: string) => {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await action()
      if (success) setNotice(success)
      await load()
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setSaving(false)
    }
  }
  const togglePlayer = (playerId: string) => setSelectedIds(current => current.includes(playerId)
    ? current.filter(idValue => idValue !== playerId)
    : [...current, playerId])
  const movePlayer = (index: number, direction: -1 | 1) => {
    setSelectedIds(current => {
      const next = [...current]
      const target = index + direction
      if (target < 0 || target >= next.length) return current
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }
  const save = async (submit: boolean) => {
    if (!selectedTeam) return
    if (submit && !window.confirm(`Submit this Playing XI for ${selectedTeam.team_name}?\n\n${selectedPlayers.map((player, index) => `${index + 1}. ${player.name}`).join('\n')}\n\nCaptain: ${data?.purchases.find(player => player.player_id === captainId)?.name ?? 'Not selected'}\nVice-captain: ${data?.purchases.find(player => player.player_id === viceCaptainId)?.name ?? 'Not selected'}`)) return
    await run(async () => {
      await savePlayingXI({
        roomId: id,
        teamId: selectedTeam.id,
        playerIds: selectedIds,
        captainId: captainId || null,
        viceCaptainId: viceCaptainId || null,
        wicketkeeperId: wicketkeeperId || null,
        submit,
      })
      if (submit) await requestTeamAnalysis(selectedTeam.id)
    }, submit ? 'Playing XI submitted and deterministic analysis generated.' : 'Playing XI draft saved.')
  }
  const saveSettings = async (status: 'open' | 'closed') => {
    const roleRequirements = {
      min_batters: minBatters,
      min_bowling_options: minBowlingOptions,
      min_wicketkeepers: minKeepers,
      max_overseas_players: maxOverseas === '' ? null : Number(maxOverseas),
      home_country: homeCountry.trim() || null,
      allow_captain_wicketkeeper: allowCaptainWicketkeeper,
      allow_vice_captain_wicketkeeper: allowViceKeeper,
    }
    await run(async () => configurePlayingXISettings({
      roomId: id,
      deadline: deadline ? new Date(deadline).toISOString() : null,
      minimumPlayers,
      maximumPlayers,
      roleRequirements,
      allowPostSubmissionChanges: allowChanges,
      status,
    }), `Playing XI selection ${status}.`)
  }
  const saveWeights = async () => {
    await run(() => configureAnalysisWeights(id, data?.room.match_format ?? 'T20', weights), 'Analysis weights saved.')
  }

  if (loading && !data) return <PageLoading label="Loading Playing XI selection..." />
  if (!data) return <div className="narrow-page"><Alert>{error || 'Room not found or you do not have access.'}</Alert><Link className="back-link" to="/teams"><ArrowLeft size={15} /> My teams</Link></div>

  return (
    <div className="page-stack xi-page">
      <Link className="back-link" to={`/rooms/${id}`}><ArrowLeft size={15} /> Room lobby</Link>
      <header className="xi-heading">
        <div><span className="eyebrow">PHASE 5 · FINAL TEAM</span><h1>Playing <span>XI.</span></h1><p>{data.room.room_name} · {data.room.match_format} · Select your final side and review its analysis.</p></div>
        <Link className="button button-secondary" to={`/rooms/${id}/analysis`}><UsersRound size={16} /> Squad rankings</Link>
      </header>
      {error && <Alert>{error}<button type="button" className="text-button" onClick={refresh}>Retry</button></Alert>}
      {notice && <div className="xi-notice" role="status"><Check size={16} />{notice}</div>}
      {data.teams.length === 0
        ? <section className="panel xi-empty"><UsersRound /><h2>No teams in this room</h2><p>Create a team before making a Playing XI.</p></section>
        : <>
          <section className="panel xi-team-summary">
            <label><span>Team</span><select value={selectedTeam?.id ?? ''} onChange={event => setTeamId(event.target.value)} aria-label="Select team">
              {data.teams.filter(team => isHost || data.authorizedTeamIds.includes(team.id)).map(team => <option value={team.id} key={team.id}>{team.team_name}</option>)}
            </select></label>
            <div className="xi-summary-metrics">
              <span><small>SQUAD</small><strong>{data.purchases.length}</strong></span>
              <span><small>SELECTED</small><strong>{selectedIds.length} / {maximumPlayers}</strong></span>
              <span><small>STATUS</small><strong>{data.submission?.status === 'submitted' ? 'Submitted' : 'Draft'}</strong></span>
            </div>
            {data.submission?.submitted_at && <p className="xi-submitted-at">Submitted {new Date(data.submission.submitted_at).toLocaleString()}</p>}
          </section>

          {!data.readyForSelection && <section className="panel xi-gate"><LockKeyhole size={18} /><div><strong>Selection is waiting for trading to close</strong><p>Finish the auction with all players sold, close the trading window, and resolve or expire pending offers first.</p></div></section>}

          {isHost && <section className="panel xi-host-settings">
            <div className="xi-section-heading"><div><span className="eyebrow">HOST CONTROLS</span><h2>Selection rules</h2></div><Shield size={18} /></div>
            <div className="xi-settings-grid">
              <label><span>Minimum XI size</span><input type="number" min={1} max={18} value={minimumPlayers} onChange={event => setMinimumPlayers(Number(event.target.value))} /></label>
              <label><span>Maximum XI size</span><input type="number" min={1} max={18} value={maximumPlayers} onChange={event => setMaximumPlayers(Number(event.target.value))} /></label>
              <label><span>Minimum batters</span><input type="number" min={0} max={18} value={minBatters} onChange={event => setMinBatters(Number(event.target.value))} /></label>
              <label><span>Minimum bowling options</span><input type="number" min={0} max={18} value={minBowlingOptions} onChange={event => setMinBowlingOptions(Number(event.target.value))} /></label>
              <label><span>Minimum wicketkeepers</span><input type="number" min={0} max={18} value={minKeepers} onChange={event => setMinKeepers(Number(event.target.value))} /></label>
              <label><span>Maximum overseas</span><input type="number" min={0} max={18} value={maxOverseas} onChange={event => setMaxOverseas(event.target.value)} placeholder="No limit" /></label>
              <label><span>Home country for overseas rule</span><input value={homeCountry} onChange={event => setHomeCountry(event.target.value)} placeholder="Optional" /></label>
              <label><span>Submission deadline</span><input type="datetime-local" value={deadline} onChange={event => setDeadline(event.target.value)} /></label>
            </div>
            <label className="xi-check"><input type="checkbox" checked={allowChanges} onChange={event => setAllowChanges(event.target.checked)} /> Allow edits after submission and deadline</label>
            <label className="xi-check"><input type="checkbox" checked={allowCaptainWicketkeeper} onChange={event => setAllowCaptainWicketkeeper(event.target.checked)} /> Captain may also be wicketkeeper</label>
            <label className="xi-check"><input type="checkbox" checked={allowViceKeeper} onChange={event => setAllowViceKeeper(event.target.checked)} /> Vice-captain may also be wicketkeeper</label>
            <div className="xi-actions">
              <Button variant="secondary" disabled={saving || (data.settings?.status !== 'open' && !data.readyForSelection)} onClick={() => void saveSettings(data.settings?.status === 'open' ? 'closed' : 'open')}>{data.settings?.status === 'open' ? 'Close selection' : 'Open selection'}</Button>
              <Button disabled={saving} onClick={() => void run(async () => {
                await configurePlayingXISettings({
                  roomId: id,
                  deadline: deadline ? new Date(deadline).toISOString() : null,
                  minimumPlayers,
                  maximumPlayers,
                  roleRequirements: {
                    min_batters: minBatters,
                    min_bowling_options: minBowlingOptions,
                    min_wicketkeepers: minKeepers,
                    max_overseas_players: maxOverseas === '' ? null : Number(maxOverseas),
                    home_country: homeCountry.trim() || null,
                    allow_captain_wicketkeeper: allowCaptainWicketkeeper,
                    allow_vice_captain_wicketkeeper: allowViceKeeper,
                  },
                  allowPostSubmissionChanges: allowChanges,
                  status: data.settings?.status ?? 'closed',
                })
              }, 'Selection rules saved.')}><Save size={15} />Save rules</Button>
            </div>
            {isHost && data.submissions.length > 0 && <div className="xi-status-list"><strong>Team submission status</strong>{data.submissions.map(submission => <span key={submission.id}>{submission.team?.team_name}: {submission.status}</span>)}</div>}
          </section>}

          {isHost && <section className="panel xi-host-settings">
            <div className="xi-section-heading"><div><span className="eyebrow">SCORING METHOD</span><h2>{data.room.match_format} category weights</h2></div><strong className={Math.abs(weightsTotal - 100) < 0.001 ? 'xi-weight-total valid' : 'xi-weight-total'}>{weightsTotal}% / 100%</strong></div>
            <div className="xi-weight-grid">{categories.map(([key, label]) => <label key={key}><span>{label}</span><input type="number" min={0} max={100} step={0.5} value={weights[key] ?? 0} onChange={event => setWeights(current => ({ ...current, [key]: Number(event.target.value) }))} /></label>)}</div>
            <p className="xi-helper">Changes are stored per format. The values shown in each analysis are the exact weights used.</p>
            <Button disabled={saving || Math.abs(weightsTotal - 100) > 0.001} onClick={() => void saveWeights()}><Save size={15} />Save weights</Button>
          </section>}

          <section className="panel xi-selection">
            <div className="xi-section-heading"><div><span className="eyebrow">YOUR SQUAD</span><h2>{selectedTeam?.team_name ?? 'Team'} Playing XI</h2></div><span className={`xi-state ${data.submission?.status === 'submitted' ? 'is-submitted' : ''}`}>{data.submission?.status === 'submitted' ? 'Submitted' : 'Draft selection'}</span></div>
            {data.settings?.status !== 'open' && <p className="xi-helper">The host has not opened Playing XI selection yet.</p>}
            <div className="xi-progress"><span style={{ width: `${Math.min(100, selectedIds.length / Math.max(1, maximumPlayers) * 100)}%` }} /><small>{selectedIds.length} selected · {Math.max(0, maximumPlayers - selectedIds.length)} slots left</small></div>
            <div className="xi-lineup-controls">
              <label><span>Captain</span><select value={captainId} onChange={event => setCaptainId(event.target.value)}><option value="">Choose captain</option>{selectedPlayers.map(player => <option key={player.player_id} value={player.player_id}>{player.name}</option>)}</select></label>
              <label><span>Vice-captain</span><select value={viceCaptainId} onChange={event => setViceCaptainId(event.target.value)}><option value="">Choose vice-captain</option>{selectedPlayers.map(player => <option key={player.player_id} value={player.player_id}>{player.name}</option>)}</select></label>
              <label><span>Wicketkeeper</span><select value={wicketkeeperId} onChange={event => setWicketkeeperId(event.target.value)}><option value="">Choose wicketkeeper</option>{selectedPlayers.filter(player => playerHas(player, 'wicketkeeper') || playerHas(player, 'keeper')).map(player => <option key={player.player_id} value={player.player_id}>{player.name}</option>)}</select></label>
            </div>
            <div className="xi-formation" aria-label="Playing XI batting order formation">
              {selectedPlayers.map((player, index) => <article className="xi-formation-player" key={player.player_id}>
                <span className="xi-position">{index + 1}</span>
                <span className="xi-player-badges">{player.player_id === captainId && <b><Crown size={12} /> C</b>}{player.player_id === viceCaptainId && <b>VC</b>}{player.player_id === wicketkeeperId && <b>WK</b>}</span>
                <strong>{player.name}</strong><small>{index < 2 ? 'Opening' : index < 5 ? 'Middle order' : index < 7 ? 'Finishing' : 'Bowling / reserves'} · {player.role}</small>
                <span className="xi-order-actions"><button type="button" title="Move up" aria-label={`Move ${player.name} up`} disabled={index === 0 || locked} onClick={() => movePlayer(index, -1)}><ArrowUp size={14} /></button><button type="button" title="Move down" aria-label={`Move ${player.name} down`} disabled={index === selectedPlayers.length - 1 || locked} onClick={() => movePlayer(index, 1)}><ArrowDown size={14} /></button></span>
              </article>)}
              {selectedPlayers.length === 0 && <div className="xi-formation-empty"><UserRound size={18} />Select squad members to create your formation.</div>}
            </div>
            <div className="xi-player-tools">
              <label className="xi-search"><span>Search your squad</span><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Player name, country, role..." /></label>
              <label className="xi-filter"><span>Role</span><select value={roleFilter} onChange={event => setRoleFilter(event.target.value)}><option value="all">All roles</option><option value="batter">Batters</option><option value="bowler">Bowlers</option><option value="all-rounder">All-rounders</option><option value="wicketkeeper">Wicketkeepers</option></select></label>
            </div>
            <div className="xi-squad-list">{filteredPlayers.map(player => {
              const checked = selectedIds.includes(player.player_id)
              const stats = player.format_stats
              return <button type="button" className={`xi-squad-player${checked ? ' is-selected' : ''}`} key={player.player_id} aria-pressed={checked} disabled={locked || (!checked && selectedIds.length >= maximumPlayers)} onClick={() => togglePlayer(player.player_id)}>
                <span className="xi-photo">{player.photo_url || getLocalPlayerPhoto(player.name) ? <img src={player.photo_url || getLocalPlayerPhoto(player.name) || ''} alt="" loading="lazy" /> : <UserRound size={22} />}</span>
                <span className="xi-player-copy"><strong>{player.name}</strong><small><CountryFlag country={player.country} />{[player.country, player.role, player.speciality].filter(Boolean).join(' · ')}</small><small>{data.room.match_format} · {stats ? `${stats.matches ?? '—'} matches · ${stats.runs ?? 0} runs · ${stats.wickets ?? 0} wickets` : 'No verified stats for this format'}</small><small>Auction price {formatCurrency(player.purchase_price)}</small></span>
                <span className="xi-checkmark">{checked ? <Check size={15} /> : '+'}</span>
              </button>
            })}</div>
            <div className="xi-actions">
              <Button variant="secondary" disabled={saving || locked || !data.readyForSelection || data.settings?.status !== 'open'} onClick={() => void save(false)}><Save size={15} />Save draft</Button>
              <Button disabled={saving || locked || !data.readyForSelection || data.settings?.status !== 'open' || selectedIds.length < minimumPlayers || selectedIds.length > maximumPlayers || !captainId || !viceCaptainId || captainId === viceCaptainId || (minKeepers > 0 && !wicketkeeperId) || (!allowCaptainWicketkeeper && captainId === wicketkeeperId) || (!allowViceKeeper && viceCaptainId === wicketkeeperId)} onClick={() => void save(true)}><Check size={15} />Review and submit XI</Button>
            </div>
            <p className="xi-helper"><Clock3 size={13} /> Role rules are host-configured guidance. The database validates the final XI, player ownership, deadline, and captain selections.</p>
          </section>
        </>}
    </div>
  )
}
