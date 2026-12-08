import { useEffect, useMemo, useState } from 'react'
import { Search, UsersRound } from 'lucide-react'
import { Alert } from '../components/UI'
import { PageLoading } from '../components/Layout'
import CountryFlag from '../components/CountryFlag'
import { parseCsv, type CsvRow } from '../lib/csv'
import { formatCurrency } from '../lib/utils'
import { findCommonsPhoto, type CommonsPhoto } from '../services/commonsPhotos'
import { getLocalPlayerPhoto } from '../services/playerPhotos'

const filters = ['All', 'Opener', 'Batsman', 'WK', 'Bowler', 'Spinner', 'Fast bowler', 'All-rounder'] as const
const auctionCategories = ['All', 'A+', 'A', 'B', 'C'] as const
type PlayerFilter = typeof filters[number]
type PlayerRole = Exclude<PlayerFilter, 'All'>
type AuctionCategory = Exclude<typeof auctionCategories[number], 'All'>
interface Player {
  id: string
  name: string
  country: string
  photoSearchName: string
  primaryRole: string
  roles: PlayerRole[]
  battingHand: string
  battingPositions: string[]
  bowlingStyle: string
  paceOrSpin: string
  dataStatus: string
  auctionCategory: AuctionCategory
  minBidInr: number
  bidIncrementInr: number
}

interface PlayerT20Stats {
  matches: number
  batting: {
    runs: number
    fifties: number
    hundreds: number
    fours: number
    sixes: number
    average: number | null
  }
  bowling: {
    wickets: number
    best: string | null
    economy: number | null
    average: number | null
  }
  auctionCategory: AuctionCategory
  minBidInr: number
  bidIncrementInr: number
}

interface T20StatsDocument {
  metadata: {
    matchesIncluded: number
    asOf: string
    playerCount: number
  }
  players: Record<string, PlayerT20Stats>
}

function isT20StatsDocument(value: unknown): value is T20StatsDocument {
  return typeof value === 'object' && value !== null
    && 'metadata' in value && typeof value.metadata === 'object' && value.metadata !== null
    && 'players' in value && typeof value.players === 'object' && value.players !== null
}

function parseRoles(row: CsvRow): PlayerRole[] {
  const roles: PlayerRole[] = []
  const primary = row.primary_role.trim().toLowerCase()
  if (primary === 'batter' || primary === 'batsman') roles.push('Batsman')
  if (primary === 'wicketkeeper' || primary === 'wicket-keeper') roles.push('WK')
  if (primary === 'bowler') roles.push('Bowler')
  if (primary === 'all-rounder' || primary === 'allrounder') roles.push('All-rounder')

  const positions = row.batting_position_tags.split(/[;,|]/).map(value => value.trim().toLowerCase())
  if (positions.includes('opener')) roles.push('Opener')

  const bowling = `${row.bowling_style} ${row.pace_or_spin}`.toLowerCase()
  if (/\bspin\b|legbreak|offbreak|orthodox|wrist spin/.test(bowling)) roles.push('Spinner')
  if (/\bfast\b|fast-medium|\bpace\b/.test(bowling)) roles.push('Fast bowler')
  return [...new Set(roles)]
}

function parsePlayer(row: CsvRow): Player | null {
  const name = row.player_name?.trim()
  if (!name) return null
  return {
    id: row.player_id?.trim() || name,
    name,
    country: row.country?.trim() || '',
    photoSearchName: row.photo_search_name?.trim() || name,
    primaryRole: row.primary_role?.trim() || '',
    roles: parseRoles(row),
    battingHand: row.batting_hand?.trim() || '',
    battingPositions: row.batting_position_tags.split(/[;,|]/).map(value => value.trim()).filter(value => value && value !== '—' && value !== '-'),
    bowlingStyle: row.bowling_style?.trim() || '',
    paceOrSpin: row.pace_or_spin?.trim() || '',
    dataStatus: row.data_status?.trim() || '',
    auctionCategory: row.auction_category as AuctionCategory,
    minBidInr: Number(row.min_bid_inr),
    bidIncrementInr: Number(row.bid_increment_inr),
  }
}

export default function Players() {
  const [players, setPlayers] = useState<Player[]>([])
  const [filter, setFilter] = useState<PlayerFilter>('All')
  const [categoryFilter, setCategoryFilter] = useState<typeof auctionCategories[number]>('All')
  const [countryFilter, setCountryFilter] = useState('All')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [playerStats, setPlayerStats] = useState<Record<string, PlayerT20Stats>>({})

  useEffect(() => {
    const controller = new AbortController()
    const loadPlayers = async () => {
      try {
        const [playersResponse, statsResponse] = await Promise.all([
          fetch('/data/cricket-players.csv', { signal: controller.signal }),
          fetch('/data/cricket-player-stats-t20.json', { signal: controller.signal }),
        ])
        if (!playersResponse.ok) throw new Error(`Unable to load the player index (HTTP ${playersResponse.status}).`)
        if (!statsResponse.ok) throw new Error(`Unable to load T20 statistics (HTTP ${statsResponse.status}).`)
        const [csv, statsValue] = await Promise.all([playersResponse.text(), statsResponse.json() as Promise<unknown>])
        if (!isT20StatsDocument(statsValue)) throw new Error('The T20 statistics file has an invalid format.')
        const loadedPlayers = parseCsv(csv).map(parsePlayer).filter((player): player is Player => player !== null)
        if (!loadedPlayers.length) throw new Error('The player index does not contain any valid player names.')
        setPlayers(loadedPlayers)
        setPlayerStats(statsValue.players)
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return
        setError(e instanceof Error ? e.message : 'Unable to load the player index.')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void loadPlayers()
    return () => controller.abort()
  }, [])

  const visiblePlayers = useMemo(() => {
    const search = query.trim().toLocaleLowerCase()
    return players.filter(player => {
      const matchesFilter = filter === 'All' || player.roles.includes(filter)
      const matchesCategory = categoryFilter === 'All' || player.auctionCategory === categoryFilter
      const matchesCountry = countryFilter === 'All' || player.country === countryFilter
      const matchesSearch = !search || `${player.name} ${player.country}`.toLocaleLowerCase().includes(search)
      return matchesFilter && matchesCategory && matchesCountry && matchesSearch
    })
  }, [categoryFilter, countryFilter, filter, players, query])

  const countries = useMemo(() => [...new Set(players.map(player => player.country))].sort((a, b) => a.localeCompare(b)), [players])
  const pageSize = 10
  const totalPages = Math.max(1, Math.ceil(visiblePlayers.length / pageSize))
  const pagePlayers = visiblePlayers.slice((page - 1) * pageSize, page * pageSize)

  if (loading) return <PageLoading label="Loading the player directory..." />

  return (
    <div className="page-stack content-page players-page">
      <header className="page-heading players-heading">
        <span className="eyebrow">SCOUT YOUR SQUAD</span>
        <h1>Cricket <span>players.</span></h1>
        <p>A total of {players.length.toLocaleString()} players from around the world, including historic cricket legends, are included in this list.</p>
      </header>

      {error && <Alert>{error}</Alert>}

      <section className="players-filter-panel" aria-label="Filter players">
        <label className="players-search">
          <Search size={17} />
          <input value={query} onChange={event => { setQuery(event.target.value); setPage(1) }} placeholder="Search player name or country" aria-label="Search player name or country" />
        </label>
        <label className="players-country-select">
          <span>Country</span>
          <select value={countryFilter} onChange={event => { setCountryFilter(event.target.value); setPage(1) }} aria-label="Filter by country">
            <option value="All">All countries</option>
            {countries.map(country => <option value={country} key={country}>{country}</option>)}
          </select>
        </label>
        <div className="players-role-filters" role="group" aria-label="Filter by player role">
          {filters.map(role => (
            <button type="button" className={filter === role ? 'active' : ''} key={role} onClick={() => { setFilter(role); setPage(1) }}>
              {role}
              {role === 'All' && <span>{players.length.toLocaleString()}</span>}
            </button>
          ))}
        </div>
        <div className="players-category-filters" role="group" aria-label="Filter by auction category">
          {auctionCategories.map(category => {
            const count = category === 'All' ? players.length : players.filter(player => player.auctionCategory === category).length
            return <button type="button" className={categoryFilter === category ? 'active' : ''} key={category} onClick={() => { setCategoryFilter(category); setPage(1) }}>{category === 'All' ? 'All tiers' : category}<span>{count.toLocaleString()}</span></button>
          })}
        </div>
        <p className="players-result-count">Showing {visiblePlayers.length.toLocaleString()} of {players.length.toLocaleString()} players</p>
      </section>

      {visiblePlayers.length
        ? <>
          <section className="players-grid" aria-label="Player results">
            {pagePlayers.map(player => <PlayerCard key={player.id} player={player} stats={playerStats[player.id]} />)}
          </section>
          <nav className="players-pagination" aria-label="Player result pages">
            <button type="button" disabled={page <= 1} onClick={() => setPage(current => Math.max(1, current - 1))}>Previous</button>
            <span>Page {page} of {totalPages}</span>
            <button type="button" disabled={page >= totalPages} onClick={() => setPage(current => Math.min(totalPages, current + 1))}>Next</button>
          </nav>
        </>
        : <section className="players-empty-state">
          <span><UsersRound size={25} /></span>
          <h2>No players match your search</h2>
          <p>Try a different player name, country, or role filter.</p>
        </section>}
    </div>
  )
}

function PlayerCard({ player, stats }: { player: Player; stats?: PlayerT20Stats }) {
  const [showSecondaryStats, setShowSecondaryStats] = useState(false)
  const battingAvailable = stats !== undefined && stats.batting.runs > 0
  const bowlingAvailable = stats !== undefined && stats.bowling.wickets > 0
  const primaryRole = player.primaryRole.toLocaleLowerCase()
  const isBowlingSpecialist = primaryRole === 'bowler'
  const isBattingSpecialist = ['batter', 'batsman', 'wicketkeeper', 'wicket-keeper'].includes(primaryRole)
  const showBattingStats = battingAvailable && (!isBowlingSpecialist || showSecondaryStats)
  const showBowlingStats = bowlingAvailable && (!isBattingSpecialist || showSecondaryStats)
  const secondaryStatsType = isBowlingSpecialist ? 'batting' : 'bowling'
  const hasSecondaryStats = isBowlingSpecialist ? battingAvailable : isBattingSpecialist && bowlingAvailable
  const bowlingType = [player.paceOrSpin, player.bowlingStyle].filter(value => value && value !== '—').join(' · ')

  return (
    <article className="player-card">
      <header className="player-card-header">
        <PlayerPhoto name={player.name} searchName={player.photoSearchName} />
        <div className="player-card-identity">
          <h2>{player.name}</h2>
          <p><CountryFlag country={player.country} />{player.country || 'Country not provided'}{player.primaryRole ? ` · ${player.primaryRole}` : ''}</p>
        </div>
      </header>
      <div className={`player-auction-tier player-auction-tier-${player.auctionCategory.replace('+', 'plus')}`}>
        <strong>{player.auctionCategory}</strong>
        <span>Min bid {formatCurrency(player.minBidInr)}</span>
        <span>Raise by {formatCurrency(player.bidIncrementInr)}</span>
      </div>
      <div className="player-role-tags">
        {player.roles.length ? player.roles.map(role => <span key={role}>{role}</span>) : <span>Role not provided</span>}
      </div>
      {(player.battingHand !== '—' || player.battingPositions.length > 0 || bowlingType) && (
        <div className="player-details">
          {player.battingHand && player.battingHand !== '—' && <span>Batting: {player.battingHand}</span>}
          {player.battingPositions.length > 0 && <span>Position: {player.battingPositions.join(', ')}</span>}
          {bowlingType && <span>Bowling: {bowlingType}</span>}
        </div>
      )}
      {hasSecondaryStats && (
        <button
          type="button"
          className="player-stat-toggle"
          aria-expanded={showSecondaryStats}
          onClick={() => setShowSecondaryStats(visible => !visible)}
        >
          {showSecondaryStats ? 'Hide' : 'Show'} {secondaryStatsType} stats
        </button>
      )}
      {(showBattingStats || showBowlingStats) && <div className={`player-stat-groups ${showBattingStats && showBowlingStats ? 'player-stat-groups-both' : 'player-stat-groups-single'}`}>
        {showBattingStats && stats && <section className="player-stat-group">
          <h3>T20 batting</h3>
          <div className="player-stats">
            <Stat label="Matches" value={stats.matches} />
            <Stat label="Runs" value={stats.batting.runs} />
            <Stat label="50s" value={stats.batting.fifties} />
            <Stat label="100s" value={stats.batting.hundreds} />
            <Stat label="4s" value={stats.batting.fours} />
            <Stat label="6s" value={stats.batting.sixes} />
            <Stat label="Average" value={stats.batting.average} />
          </div>
        </section>}
        {showBowlingStats && stats && <section className="player-stat-group">
          <h3>T20 bowling</h3>
          <div className="player-stats">
            <Stat label="Matches" value={stats.matches} />
            <Stat label="Wickets" value={stats.bowling.wickets} />
            <Stat label="Best" value={stats.bowling.best} />
            <Stat label="Economy" value={stats.bowling.economy} />
            <Stat label="Average" value={stats.bowling.average} />
          </div>
        </section>}
      </div>}
      {!stats && /historic profile/i.test(player.dataStatus) && <p className="player-no-t20-stats">Historic player profile · no T20 statistics available</p>}
    </article>
  )
}

function PlayerPhoto({ name, searchName }: { name: string; searchName: string }) {
  const [photo, setPhoto] = useState<CommonsPhoto | null>(null)
  const [element, setElement] = useState<HTMLSpanElement | null>(null)
  const localPhoto = getLocalPlayerPhoto(name)
  const [firstName, secondName] = name.split(/\s+/)
  const initials = /^[A-Z]{2,3}$/.test(firstName)
    ? firstName
    : `${firstName?.[0] ?? ''}${secondName?.[0] ?? ''}`.toUpperCase()

  useEffect(() => {
    if (!element || localPhoto) return
    let active = true
    const load = () => {
      void findCommonsPhoto(name, searchName).then(result => {
        if (active) setPhoto(result)
      })
    }
    if (!('IntersectionObserver' in window)) {
      load()
      return () => { active = false }
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      load()
    }, { rootMargin: '250px' })
    observer.observe(element)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [element, localPhoto, name, searchName])

  return (
    <span className="player-photo-wrap">
      <span className="player-photo" ref={setElement} aria-label={localPhoto || photo ? `${name} photo` : `${name} photo unavailable`}>
        {localPhoto || photo
          ? <img src={localPhoto || photo?.imageUrl} alt={`${name}`} loading="lazy" />
          : <span>{initials}</span>}
      </span>
      {!localPhoto && photo && <a className="player-photo-credit" href={photo.sourceUrl} target="_blank" rel="noreferrer">Photo: {photo.artist} · {photo.license}</a>}
    </span>
  )
}

function Stat({ label, value }: { label: string; value: number | string | null }) {
  if (value === null || value === 0) return null
  const formatted = typeof value === 'number' && !Number.isInteger(value) ? value.toFixed(2) : value
  return <div className="player-stat"><small>{label}</small><strong>{formatted ?? '—'}</strong></div>
}
