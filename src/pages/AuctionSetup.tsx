import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowDown, ArrowLeft, ArrowUp, Download, Pencil, Plus, Search, Shield, Trash2 } from 'lucide-react'
import { Alert, Button, Input, Select } from '../components/UI'
import { PageLoading } from '../components/Layout'
import { useAuth } from '../context/AuthContext'
import { formatAuctionCurrency, readableError } from '../lib/utils'
import { addPlayerToAuction, getAuctionSnapshot, getPopularAuctionPlayers, importPlayerCatalog, removePlayerFromAuction, reorderAuctionPlayer, saveCustomAuctionPlayer, searchAuctionCatalog, type PopularAuctionPlayer } from '../services/auction'
import { loadBundledPlayerCatalog } from '../services/playerCatalog'
import { getLocalPlayerPhoto } from '../services/playerPhotos'
import { getRoomDetails } from '../services/data'
import type { AuctionPlayer, PlayerCatalogEntry } from '../types/auction'
import type { AuctionRoom } from '../types'
import './Auction.css'

const roles = ['Batter', 'Bowler', 'Wicketkeeper-batter', 'All-rounder']
const specialities = ['Opener', 'Middle-order batter', 'Finisher', 'Spin bowler', 'Fast bowler', 'Medium-fast bowler', 'Wicketkeeper', 'Batting all-rounder', 'Bowling all-rounder']

type CustomPlayerFields = {
  id?: string
  name: string
  country: string
  age: string
  batting_hand: string
  bowling_style: string
  role: string
  speciality: string
  base_price: string
  photo_url: string
  format: 'T20' | 'ODI' | 'Test'
  matches: string
  batting_innings: string
  runs: string
  fours: string
  sixes: string
  highest_score: string
  batting_average: string
  strike_rate: string
  centuries: string
  half_centuries: string
  wickets: string
  bowling_innings: string
  overs: string
  bowling_average: string
  economy_rate: string
  best_bowling: string
  catches: string
  stumpings: string
}

const emptyPlayer: CustomPlayerFields = {
  name: '', country: '', age: '', batting_hand: '', bowling_style: '', role: 'Batter',
  speciality: 'Middle-order batter', base_price: '500000', photo_url: '', format: 'T20',
  matches: '', batting_innings: '', runs: '', fours: '', sixes: '', highest_score: '', batting_average: '', strike_rate: '',
  centuries: '', half_centuries: '', wickets: '', bowling_average: '', economy_rate: '', best_bowling: '',
  bowling_innings: '', overs: '', catches: '', stumpings: '',
}

export default function AuctionSetup() {
  const { id = '' } = useParams()
  const { user } = useAuth()
  const [room, setRoom] = useState<AuctionRoom | null>(null)
  const [pool, setPool] = useState<AuctionPlayer[]>([])
  const [catalog, setCatalog] = useState<PlayerCatalogEntry[]>([])
  const [recommendedPlayers, setRecommendedPlayers] = useState<PopularAuctionPlayer[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [recommendationError, setRecommendationError] = useState('')
  const [search, setSearch] = useState('')
  const [role, setRole] = useState('')
  const [country, setCountry] = useState('')
  const [speciality, setSpeciality] = useState('')
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null)
  const [playerForm, setPlayerForm] = useState<CustomPlayerFields>(emptyPlayer)

  const load = useCallback(async () => {
    setError('')
    try {
      const roomData = await getRoomDetails(id)
      const auction = await getAuctionSnapshot(id)
      setRoom(roomData.room)
      setPool(auction.lots)
      if (roomData.room.host_id === user?.id) {
        try {
          setRecommendedPlayers(await getPopularAuctionPlayers(8))
          setRecommendationError('')
        } catch (reason) {
          setRecommendedPlayers([])
          setRecommendationError(`Popular player recommendations are unavailable: ${readableError(reason)}`)
        }
      } else {
        setRecommendedPlayers([])
        setRecommendationError('')
      }
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setLoading(false)
    }
  }, [id, user])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!room || room.status !== 'waiting') return
    const timer = window.setTimeout(() => {
      void searchAuctionCatalog(id, search, role, country, speciality).then(setCatalog).catch(reason => setError(readableError(reason)))
    }, 250)
    return () => window.clearTimeout(timer)
  }, [id, room, search, role, country, speciality])

  const isHost = room?.host_id === user?.id
  const queued = pool.filter(player => player.status === 'queued')
  const importBundled = async () => {
    setBusy(true)
    setError('')
    try {
      const rows = await loadBundledPlayerCatalog()
      setImportProgress({ done: 0, total: rows.length })
      await importPlayerCatalog(id, rows, (done, total) => setImportProgress({ done, total }))
      await searchAuctionCatalog(id, search, role, country, speciality).then(setCatalog)
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setBusy(false)
      setImportProgress(null)
    }
  }

  const addPlayer = async (player: PlayerCatalogEntry) => {
    setBusy(true)
    setError('')
    try {
      await addPlayerToAuction(id, player.id, player.base_price)
      await load()
      await searchAuctionCatalog(id, search, role, country, speciality).then(setCatalog)
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setBusy(false)
    }
  }

  const addRecommendedPlayer = async (player: PopularAuctionPlayer) => {
    setBusy(true)
    setError('')
    try {
      await addPlayerToAuction(id, player.player_id, player.base_price)
      await load()
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setBusy(false)
    }
  }

  const removePlayer = async (player: AuctionPlayer) => {
    setBusy(true)
    setError('')
    try {
      await removePlayerFromAuction(id, player.id)
      await load()
      await searchAuctionCatalog(id, search, role, country, speciality).then(setCatalog)
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setBusy(false)
    }
  }

  const movePlayer = async (player: AuctionPlayer, newOrder: number) => {
    setBusy(true)
    setError('')
    try {
      await reorderAuctionPlayer(id, player.id, newOrder)
      await load()
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setBusy(false)
    }
  }

  const savePlayer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const value = (key: keyof CustomPlayerFields) => playerForm[key]?.trim() ?? ''
      const optionalNumber = (key: keyof CustomPlayerFields) => value(key) ? Number(value(key)) : null
      const player = {
        ...(playerForm.id ? { id: playerForm.id } : {}),
        name: value('name'),
        country: value('country'),
        age: value('age'),
        batting_hand: value('batting_hand'),
        bowling_style: value('bowling_style'),
        role: value('role'),
        speciality: value('speciality'),
        base_price: value('base_price'),
        photo_url: value('photo_url'),
      }
      const stats = {
        [playerForm.format]: {
          matches: optionalNumber('matches'),
          batting_innings: optionalNumber('batting_innings'),
          highest_score: value('highest_score') || null,
          batting: {
            runs: optionalNumber('runs'),
            fours: optionalNumber('fours'),
            sixes: optionalNumber('sixes'),
            average: optionalNumber('batting_average'),
            strike_rate: optionalNumber('strike_rate'),
            hundreds: optionalNumber('centuries'),
            fifties: optionalNumber('half_centuries'),
          },
          bowling: {
            wickets: optionalNumber('wickets'),
            average: optionalNumber('bowling_average'),
            economy: optionalNumber('economy_rate'),
            best: value('best_bowling') || null,
          },
          bowling_innings: optionalNumber('bowling_innings'),
          overs: optionalNumber('overs'),
          catches: optionalNumber('catches'),
          stumpings: optionalNumber('stumpings'),
        },
      }
      await saveCustomAuctionPlayer(id, player, stats)
      setPlayerForm(emptyPlayer)
      await load()
      await searchAuctionCatalog(id, search, role, country, speciality).then(setCatalog)
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setBusy(false)
    }
  }

  const editPlayer = (player: PlayerCatalogEntry) => {
    const stats = player.player_format_stats[0]
    setPlayerForm({
      ...emptyPlayer,
      id: player.id,
      name: player.name,
      country: player.country ?? '',
      age: player.age?.toString() ?? '',
      batting_hand: player.batting_hand ?? '',
      bowling_style: player.bowling_style ?? '',
      role: player.role,
      speciality: player.speciality ?? 'Middle-order batter',
      base_price: player.base_price.toString(),
      photo_url: player.photo_url ?? '',
      format: stats?.format ?? 'T20',
      matches: stats?.matches?.toString() ?? '',
      batting_innings: stats?.batting_innings?.toString() ?? '',
      runs: stats?.runs?.toString() ?? '',
      fours: stats?.fours?.toString() ?? '',
      sixes: stats?.sixes?.toString() ?? '',
      highest_score: stats?.highest_score ?? '',
      batting_average: stats?.batting_average?.toString() ?? '',
      strike_rate: stats?.strike_rate?.toString() ?? '',
      centuries: stats?.centuries?.toString() ?? '',
      half_centuries: stats?.half_centuries?.toString() ?? '',
      wickets: stats?.wickets?.toString() ?? '',
      bowling_innings: stats?.bowling_innings?.toString() ?? '',
      overs: stats?.overs?.toString() ?? '',
      bowling_average: stats?.bowling_average?.toString() ?? '',
      economy_rate: stats?.economy_rate?.toString() ?? '',
      best_bowling: stats?.best_bowling ?? '',
      catches: stats?.catches?.toString() ?? '',
      stumpings: stats?.stumpings?.toString() ?? '',
    })
    document.querySelector('.auction-custom-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  if (loading) return <PageLoading label="Loading the auction player pool..." />
  if (!room) return <div className="narrow-page"><Alert>{error || 'Room not found or you do not have access.'}</Alert></div>
  if (!isHost) return <section className="panel auction-message"><Alert>Only the room host can manage the auction player pool.</Alert><Link className="button button-secondary" to={`/rooms/${id}`}>Back to room</Link></section>

  return (
    <div className="page-stack auction-page">
      <Link className="back-link" to={`/rooms/${id}`}><ArrowLeft size={15} /> Back to room</Link>
      <header className="page-heading">
        <span className="eyebrow">AUCTION SETUP</span>
        <h1>Choose your <span>player pool.</span></h1>
        <p>Only players in this list can be auctioned. Imported Cricsheet totals are kept separate from ODI and Test statistics.</p>
      </header>
      {error && <Alert>{error}</Alert>}
      <section className="auction-setup-summary panel">
        <div><span className="eyebrow">FINAL PLAYER POOL</span><strong>{queued.length} players selected</strong><small>Room purse {formatAuctionCurrency(room.team_purse)} · {room.match_format} statistics</small></div>
        <Button variant="secondary" onClick={() => void importBundled()} loading={busy}><Download size={15} />{importProgress ? `Importing ${importProgress.done}/${importProgress.total}` : 'Import/refresh bundled catalog'}</Button>
      </section>
      <section className="panel auction-pool-panel">
        <div className="panel-heading"><div><span className="eyebrow">AUCTION ORDER</span><h2>Selected players <span className="count-badge">{queued.length}</span></h2></div></div>
        {queued.length === 0
          ? <div className="compact-empty"><strong>Your auction list is empty</strong><p>Import the bundled catalog or add a player, then select players below.</p></div>
          : <ol className="auction-player-list">
              {queued.map((player, index) => (
                <li className="auction-player-row" key={player.id}>
                  <span className="auction-order">{index + 1}</span>
                  <div className="auction-player-main"><strong>{player.player.name}</strong><small>{player.player.country || 'Country not set'} · {player.player.role}</small></div>
                  <strong className="auction-price">{formatAuctionCurrency(player.base_price)}</strong>
                  <div className="auction-row-actions">
                    <button className="icon-button" disabled={busy || index === 0} title="Move player up" aria-label={`Move ${player.player.name} up`} onClick={() => void movePlayer(player, index)}><ArrowUp size={15} /></button>
                    <button className="icon-button" disabled={busy || index === queued.length - 1} title="Move player down" aria-label={`Move ${player.player.name} down`} onClick={() => void movePlayer(player, index + 2)}><ArrowDown size={15} /></button>
                    <button className="icon-button danger-icon" disabled={busy} title="Remove player" aria-label={`Remove ${player.player.name}`} onClick={() => void removePlayer(player)}><Trash2 size={15} /></button>
                  </div>
                </li>
              ))}
            </ol>}
      </section>
      {(recommendedPlayers.length > 0 || recommendationError) && <section className="panel auction-recommendations">
        <div className="panel-heading"><div><span className="eyebrow">COMMUNITY PICKS</span><h2>Popular auction players</h2><p>Frequently selected in completed BidArena auctions.</p></div></div>
        {recommendationError && <Alert>{recommendationError}</Alert>}
        <div className="auction-recommendation-list">{recommendedPlayers.map(player => {
          const inPool = pool.some(lot => lot.player_id === player.player_id)
          const photo = player.photo_url || getLocalPlayerPhoto(player.name)
          return <article className="auction-recommendation-row" key={player.player_id}>
            <span className="auction-recommendation-photo">{photo ? <img src={photo} alt="" loading="lazy" /> : <Shield size={15} />}</span>
            <span className="auction-recommendation-info"><strong>{player.name}</strong><small>{player.country || 'Country not set'} · {player.role} · used in {player.auction_count} auctions · bought {player.sold_count} times</small></span>
            <Button className="button-small" variant={inPool ? 'secondary' : 'primary'} disabled={busy || inPool} onClick={() => void addRecommendedPlayer(player)}>
              <Plus size={14} />{inPool ? 'Added' : 'Add'}
            </Button>
          </article>
        })}</div>
      </section>}
      <section className="panel auction-catalog-panel">
        <div className="panel-heading"><div><span className="eyebrow">PLAYER CATALOG</span><h2>Find players</h2></div></div>
        <div className="auction-catalog-filters">
          <label className="auction-search"><Search size={16} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by full name" aria-label="Search players" /></label>
          <Select label="Role" value={role} onChange={event => setRole(event.target.value)}><option value="">All roles</option>{roles.map(item => <option key={item}>{item}</option>)}</Select>
          <Select label="Speciality" value={speciality} onChange={event => setSpeciality(event.target.value)}><option value="">All specialities</option>{specialities.map(item => <option key={item}>{item}</option>)}</Select>
          <Input label="Country" value={country} onChange={event => setCountry(event.target.value)} placeholder="Filter by country" />
        </div>
        <div className="auction-catalog-list">
          {catalog.length === 0
            ? <div className="compact-empty"><strong>No matching players</strong><p>Import the bundled catalog first or adjust your filters.</p></div>
            : catalog.map(player => (
              <article className="auction-catalog-row" key={player.id}>
                <div className="auction-player-main"><strong>{player.name}</strong><small>{player.country || 'Country not set'} · {player.role}{player.speciality ? ` · ${player.speciality}` : ''}</small></div>
                <strong className="auction-price">{formatAuctionCurrency(player.base_price)}</strong>
                <div className="auction-catalog-actions">
                  {player.created_by === user?.id && <Button className="button-small" variant="secondary" disabled={busy} onClick={() => editPlayer(player)}><Pencil size={14} />Edit</Button>}
                  <Button className="button-small" variant={player.inPool ? 'secondary' : 'primary'} disabled={busy || player.inPool} onClick={() => void addPlayer(player)}>
                    <Plus size={14} />{player.inPool ? 'Added' : 'Add'}
                  </Button>
                </div>
              </article>
            ))}
        </div>
      </section>
      <details className="panel auction-custom-panel">
        <summary>{playerForm.id ? 'Edit your custom player' : 'Add a custom player'}</summary>
        <form className="auction-custom-form" onSubmit={event => void savePlayer(event)}>
          <div className="auction-custom-grid">
            <Input label="Player name" required maxLength={120} value={playerForm.name} onChange={event => setPlayerForm({ ...playerForm, name: event.target.value })} />
            <Input label="Country" value={playerForm.country} onChange={event => setPlayerForm({ ...playerForm, country: event.target.value })} />
            <Input label="Age" type="number" min="1" max="100" value={playerForm.age} onChange={event => setPlayerForm({ ...playerForm, age: event.target.value })} />
            <Input label="Base price (INR)" type="number" min="1" value={playerForm.base_price} onChange={event => setPlayerForm({ ...playerForm, base_price: event.target.value })} required />
            <Select label="Player role" value={playerForm.role} onChange={event => setPlayerForm({ ...playerForm, role: event.target.value })}>{roles.map(item => <option key={item}>{item}</option>)}</Select>
            <Select label="Speciality" value={playerForm.speciality} onChange={event => setPlayerForm({ ...playerForm, speciality: event.target.value })}>{specialities.map(item => <option key={item}>{item}</option>)}</Select>
            <Input label="Batting hand" value={playerForm.batting_hand} onChange={event => setPlayerForm({ ...playerForm, batting_hand: event.target.value })} />
            <Input label="Bowling style" value={playerForm.bowling_style} onChange={event => setPlayerForm({ ...playerForm, bowling_style: event.target.value })} />
            <Input label="Portrait URL" type="url" value={playerForm.photo_url} onChange={event => setPlayerForm({ ...playerForm, photo_url: event.target.value })} />
            <Select label="Statistics format" value={playerForm.format} onChange={event => setPlayerForm({ ...playerForm, format: event.target.value as CustomPlayerFields['format'] })}><option>T20</option><option>ODI</option><option>Test</option></Select>
            <Input label="Matches" type="number" min="0" value={playerForm.matches} onChange={event => setPlayerForm({ ...playerForm, matches: event.target.value })} />
            <Input label="Batting innings" type="number" min="0" value={playerForm.batting_innings} onChange={event => setPlayerForm({ ...playerForm, batting_innings: event.target.value })} />
            <Input label="Runs" type="number" min="0" value={playerForm.runs} onChange={event => setPlayerForm({ ...playerForm, runs: event.target.value })} />
            <Input label="Fours" type="number" min="0" value={playerForm.fours} onChange={event => setPlayerForm({ ...playerForm, fours: event.target.value })} />
            <Input label="Sixes" type="number" min="0" value={playerForm.sixes} onChange={event => setPlayerForm({ ...playerForm, sixes: event.target.value })} />
            <Input label="Highest score" value={playerForm.highest_score} onChange={event => setPlayerForm({ ...playerForm, highest_score: event.target.value })} />
            <Input label="Batting average" type="number" min="0" step="0.01" value={playerForm.batting_average} onChange={event => setPlayerForm({ ...playerForm, batting_average: event.target.value })} />
            <Input label="Strike rate" type="number" min="0" step="0.01" value={playerForm.strike_rate} onChange={event => setPlayerForm({ ...playerForm, strike_rate: event.target.value })} />
            <Input label="Centuries" type="number" min="0" value={playerForm.centuries} onChange={event => setPlayerForm({ ...playerForm, centuries: event.target.value })} />
            <Input label="Half-centuries" type="number" min="0" value={playerForm.half_centuries} onChange={event => setPlayerForm({ ...playerForm, half_centuries: event.target.value })} />
            <Input label="Wickets" type="number" min="0" value={playerForm.wickets} onChange={event => setPlayerForm({ ...playerForm, wickets: event.target.value })} />
            <Input label="Bowling innings" type="number" min="0" value={playerForm.bowling_innings} onChange={event => setPlayerForm({ ...playerForm, bowling_innings: event.target.value })} />
            <Input label="Overs" type="number" min="0" step="0.1" value={playerForm.overs} onChange={event => setPlayerForm({ ...playerForm, overs: event.target.value })} />
            <Input label="Bowling average" type="number" min="0" step="0.01" value={playerForm.bowling_average} onChange={event => setPlayerForm({ ...playerForm, bowling_average: event.target.value })} />
            <Input label="Economy rate" type="number" min="0" step="0.01" value={playerForm.economy_rate} onChange={event => setPlayerForm({ ...playerForm, economy_rate: event.target.value })} />
            <Input label="Best bowling" value={playerForm.best_bowling} onChange={event => setPlayerForm({ ...playerForm, best_bowling: event.target.value })} />
            <Input label="Catches" type="number" min="0" value={playerForm.catches} onChange={event => setPlayerForm({ ...playerForm, catches: event.target.value })} />
            <Input label="Stumpings" type="number" min="0" value={playerForm.stumpings} onChange={event => setPlayerForm({ ...playerForm, stumpings: event.target.value })} />
          </div>
          <div className="auction-custom-actions">
            <Button type="submit" loading={busy}><Plus size={15} />{playerForm.id ? 'Save player changes' : 'Save player and add to pool'}</Button>
            {playerForm.id && <Button type="button" variant="secondary" onClick={() => setPlayerForm(emptyPlayer)}>Cancel edit</Button>}
          </div>
        </form>
      </details>
    </div>
  )
}
