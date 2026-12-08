import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Pause, Play, Shield, StopCircle, Trophy, UsersRound, Volume2, Zap } from 'lucide-react'
import { Alert, Button } from '../components/UI'
import { PageLoading } from '../components/Layout'
import AuctionCommunication from '../components/AuctionCommunication'
import CountryFlag from '../components/CountryFlag'
import { useAuth } from '../context/AuthContext'
import { formatAuctionCurrency, readableError } from '../lib/utils'
import { supabase } from '../lib/supabase'
import { getAuctionSnapshot, controlAuction, placeAuctionBid, settleExpiredAuction, startAuctionCountdown } from '../services/auction'
import { getRoomDetails } from '../services/data'
import { findCommonsPhoto } from '../services/commonsPhotos'
import { getLocalPlayerPhoto } from '../services/playerPhotos'
import type { AuctionBudget, AuctionPurchase, AuctionSnapshot } from '../types/auction'
import type { AuctionRoom, RoomParticipant, Team } from '../types'
import './Auction.css'

type PlayerListFilter = 'upcoming' | 'sold' | 'unsold' | 'other-teams' | 'mine'
const playerListFilters: { id: PlayerListFilter; label: string }[] = [
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'sold', label: 'Sold' },
  { id: 'unsold', label: 'Unsold' },
  { id: 'other-teams', label: 'Other teams bought' },
  { id: 'mine', label: 'Your players' },
]
const compactStatLabels: Record<string, string> = {
  Matches: 'Mat',
  'Batting innings': 'Bat Inn',
  Runs: 'Runs',
  'Highest score': 'HS',
  'Bat avg': 'Avg',
  'Strike rate': 'SR',
  '50s': '50s',
  '100s': '100s',
  '4s': '4s',
  '6s': '6s',
  'Bowling innings': 'Bowl Inn',
  Overs: 'Ov',
  Wickets: 'Wkts',
  'Bowl avg': 'B Avg',
  Economy: 'Econ',
  'Best bowling': 'Best',
  Catches: 'Ct',
  Stumpings: 'St',
}

function isDesktopByDefault(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(min-width: 981px)').matches
}

export default function LiveAuction() {
  const { id = '' } = useParams()
  const { user, profile } = useAuth()
  const [room, setRoom] = useState<AuctionRoom | null>(null)
  const [teams, setTeams] = useState<Team[]>([])
  const [participants, setParticipants] = useState<RoomParticipant[]>([])
  const [snapshot, setSnapshot] = useState<AuctionSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [bidFeedback, setBidFeedback] = useState<{ playerId: string; message: string } | null>(null)
  const [connected, setConnected] = useState(false)
  const [serverOffset, setServerOffset] = useState(0)
  const [clock, setClock] = useState(Date.now())
  const [audioEnabled, setAudioEnabled] = useState(false)
  const [aPlusPlayerIds, setAPlusPlayerIds] = useState<Set<string> | null>(null)
  const [gradeError, setGradeError] = useState('')
  const [playerListFilter, setPlayerListFilter] = useState<PlayerListFilter>('upcoming')
  const [playerListLimit, setPlayerListLimit] = useState(50)
  const [teamPanelOpen, setTeamPanelOpen] = useState(isDesktopByDefault)
  const settlingKey = useRef('')
  const refreshVersion = useRef(0)
  const audioContext = useRef<AudioContext | null>(null)
  const soldAudioGain = useRef<GainNode | null>(null)
  const audioEnabledRef = useRef(false)
  const audioUnlockInProgress = useRef(false)
  const lastTickCountdown = useRef<number | null>(null)
  const lastIntroducedPlayerId = useRef<string | null>(null)
  const soldAudio = useRef<HTMLAudioElement | null>(null)
  const aPlusAudio = useRef<HTMLAudioElement | null>(null)
  const soldAudioTimeout = useRef<number | null>(null)
  const aPlusAudioTimeout = useRef<number | null>(null)
  const previousLotStatuses = useRef<Map<string, AuctionSnapshot['lots'][number]['status']> | null>(null)
  const pendingSoldSound = useRef<string | null>(null)

  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current
    try {
      const [roomData, auction] = await Promise.all([getRoomDetails(id), getAuctionSnapshot(id)])
      if (version !== refreshVersion.current) return
      setRoom(roomData.room)
      setTeams(roomData.teams)
      setParticipants(roomData.participants)
      setSnapshot(auction)
      setServerOffset(Date.parse(auction.serverNow) - Date.now())
      setError('')
    } catch (reason) {
      if (version !== refreshVersion.current) return
      setConnected(false)
      setError(readableError(reason))
    } finally {
      if (version === refreshVersion.current) setLoading(false)
    }
  }, [id])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    let active = true
    void fetch('/data/cricket-player-stats-t20.json')
      .then(async response => {
        if (!response.ok) throw new Error(`Unable to load A+ player grades (HTTP ${response.status}).`)
        const value: unknown = await response.json()
        if (typeof value !== 'object' || value === null || !('players' in value)
          || typeof value.players !== 'object' || value.players === null) {
          throw new Error('The bundled player grade data is invalid.')
        }
        const players = value.players as Record<string, { auctionCategory?: unknown }>
        return Object.entries(players)
          .filter(([, player]) => player.auctionCategory === 'A+')
          .map(([id]) => id)
      })
      .then(ids => { if (active) setAPlusPlayerIds(new Set(ids)) })
      .catch(reason => {
        if (active) setGradeError(readableError(reason))
      })
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (!supabase || !id) return
    const channel = supabase.channel(`live-auction-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'auction_state', filter: `room_id=eq.${id}` }, () => void refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'auction_players', filter: `room_id=eq.${id}` }, () => void refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bids', filter: `room_id=eq.${id}` }, () => void refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'auction_team_budgets', filter: `room_id=eq.${id}` }, () => void refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_purchases', filter: `room_id=eq.${id}` }, () => void refresh())
      .subscribe(status => {
        setConnected(status === 'SUBSCRIBED')
        if (status === 'SUBSCRIBED') void refresh()
      })
    const interval = window.setInterval(() => void refresh(), 12000)
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', onFocus)
      void supabase?.removeChannel(channel)
    }
  }, [id, refresh])
  useEffect(() => {
    const interval = window.setInterval(() => setClock(Date.now()), 250)
    return () => window.clearInterval(interval)
  }, [])
  useEffect(() => {
    const audio = new Audio('/audio/sold.mp3')
    const featuredAudio = new Audio('/audio/a-plus.mp3')
    audio.preload = 'auto'
    audio.volume = 1
    featuredAudio.preload = 'auto'
    featuredAudio.volume = 1
    soldAudio.current = audio
    aPlusAudio.current = featuredAudio
    return () => {
      if (soldAudioTimeout.current !== null) window.clearTimeout(soldAudioTimeout.current)
      if (aPlusAudioTimeout.current !== null) window.clearTimeout(aPlusAudioTimeout.current)
      audio.pause()
      audio.currentTime = 0
      featuredAudio.pause()
      featuredAudio.currentTime = 0
      soldAudio.current = null
      aPlusAudio.current = null
    }
  }, [])

  const state = snapshot?.state ?? null
  const current = state?.current ?? null
  const isHost = room?.host_id === user?.id
  const myTeam = teams.find(team => team.owner_id === user?.id)
  const myBudget = snapshot?.budgets.find(budget => budget.team_id === myTeam?.id)
  const myPurchaseCount = snapshot?.purchases.filter(purchase => purchase.team_id === myTeam?.id).length ?? 0
  const myTeamCannotBidForCurrent = Boolean(
    current?.reauction_excluded_team_id
    && current.reauction_excluded_team_id === myTeam?.id,
  )
  const countdown = state?.status === 'live' && state.countdown_ends_at
    ? Math.max(0, Math.ceil((Date.parse(state.countdown_ends_at) - (clock + serverOffset)) / 1000))
    : null
  const awaitingIntroduction = state?.status === 'ready' && current?.status === 'queued'
  const expectedBid = state && current
    ? state.highest_bid_team_id ? state.current_bid + (room?.bid_increment ?? 0) : current.base_price
    : null
  const originalReauctionPrice = current?.reauction_discount_percent
    ? current.reauction_original_base_price ?? current.player.base_price
    : null
  const myRemainingPurse = myBudget
    ? myBudget.initial_purse - myBudget.spent + myBudget.trade_cash_balance
    : null
  const minimumSquadReserve = room && expectedBid !== null
    ? Math.max(0, room.min_squad_size - myPurchaseCount - 1) * room.min_base_price
    : 0
  const cannotAffordBid = Boolean(
    myTeam
    && expectedBid !== null
    && myRemainingPurse !== null
    && state?.highest_bid_team_id !== myTeam.id
    && myRemainingPurse < expectedBid,
  )
  const cannotMaintainSquadReserve = Boolean(
    myTeam
    && expectedBid !== null
    && myRemainingPurse !== null
    && state?.highest_bid_team_id !== myTeam.id
    && !cannotAffordBid
    && myRemainingPurse - expectedBid < minimumSquadReserve,
  )
  const bidBudgetMessage = cannotAffordBid
    ? "Your team doesn't have enough money to buy this player."
    : cannotMaintainSquadReserve
      ? 'Your team needs to keep enough purse to fill the minimum squad size.'
      : bidFeedback?.playerId === current?.id
        ? bidFeedback?.message ?? ''
        : ''
  const currentStats = useMemo(
    () => current?.player.player_format_stats.find(stats => stats.format === room?.match_format) ?? null,
    [current, room?.match_format],
  )
  const currentIsAPlus = !!current?.player.external_id && (aPlusPlayerIds?.has(current.player.external_id) ?? false)
  const playerRole = current?.player.role.toLowerCase() ?? ''
  const isAllRounder = playerRole.includes('all-rounder') || playerRole.includes('allrounder')
  const isBatter = isAllRounder || ['batter', 'batsman', 'wicketkeeper', 'wicket-keeper', 'keeper'].some(role => playerRole.includes(role))
  const isBowler = isAllRounder || playerRole.includes('bowler') || playerRole.includes('bowling')
  const primaryStats = currentStats ? [
    ['Matches', currentStats.matches],
    ['Batting innings', currentStats.batting_innings],
    ['Runs', currentStats.runs],
    ['Highest score', currentStats.highest_score],
    ['Bat avg', currentStats.batting_average],
    ['Strike rate', currentStats.strike_rate],
    ['50s', currentStats.half_centuries],
    ['100s', currentStats.centuries],
    ['4s', currentStats.fours],
    ['6s', currentStats.sixes],
    ['Bowling innings', currentStats.bowling_innings],
    ['Overs', currentStats.overs],
    ['Wickets', currentStats.wickets],
    ['Bowl avg', currentStats.bowling_average],
    ['Economy', currentStats.economy_rate],
    ['Best bowling', currentStats.best_bowling],
    ['Catches', currentStats.catches],
    ['Stumpings', currentStats.stumpings],
  ].filter(([label, value]) => {
    if (value === null || value === undefined || value === '') return false
    const statLabel = String(label)
    if (isBatter && !isBowler && ['Bowling innings', 'Overs', 'Wickets', 'Bowl avg', 'Economy', 'Best bowling'].includes(statLabel)) return false
    if (isBowler && !isBatter && ['Batting innings', 'Runs', 'Highest score', 'Bat avg', 'Strike rate', '50s', '100s', '4s', '6s'].includes(statLabel)) return false
    return true
  }) : []
  const soldLots = snapshot?.lots.filter(lot => lot.status === 'sold') ?? []
  const unsoldLots = snapshot?.lots.filter(lot => lot.status === 'unsold') ?? []
  const queuedLots = snapshot?.lots.filter(lot => lot.status === 'queued') ?? []
  const visibleLots = useMemo(() => snapshot?.lots.filter(lot => {
    if (playerListFilter === 'upcoming') return lot.status === 'queued' || lot.status === 'live'
    if (playerListFilter === 'sold') return lot.status === 'sold'
    if (playerListFilter === 'unsold') return lot.status === 'unsold'
    if (playerListFilter === 'mine') return Boolean(myTeam && lot.status === 'sold' && lot.sold_team_id === myTeam.id)
    return lot.status === 'sold' && Boolean(myTeam && lot.sold_team_id && lot.sold_team_id !== myTeam.id)
  }) ?? [], [myTeam, playerListFilter, snapshot?.lots])
  const displayedLots = visibleLots.slice(0, playerListLimit)
  const currentOutcome = current?.status === 'sold' || current?.status === 'unsold' ? current.status : null
  useEffect(() => {
    const lots = snapshot?.lots
    if (!lots) return

    const currentStatuses = new Map(lots.map(lot => [lot.id, lot.status]))
    const previousStatuses = previousLotStatuses.current
    previousLotStatuses.current = currentStatuses
    if (!previousStatuses) return

    const newlySold = lots.find(lot => lot.status === 'sold' && previousStatuses.get(lot.id) !== 'sold')
    if (newlySold) pendingSoldSound.current = newlySold.id
  }, [snapshot?.lots])

  useEffect(() => {
    const outcomeKey = pendingSoldSound.current
    if (!audioEnabled || !outcomeKey) return
    const audio = soldAudio.current
    if (!audio) return
    if (soldAudioTimeout.current !== null) window.clearTimeout(soldAudioTimeout.current)
    audio.pause()
    audio.currentTime = 0
    audio.muted = false
    audio.volume = 1
    const context = audioContext.current
    void (async () => {
      try {
        if (context && context.state !== 'running') await context.resume()
        await audio.play()
        if (pendingSoldSound.current === outcomeKey) pendingSoldSound.current = null
        soldAudioTimeout.current = window.setTimeout(() => {
          audio.pause()
          audio.currentTime = 0
          soldAudioTimeout.current = null
        }, 1900)
      } catch (reason) {
        audioEnabledRef.current = false
        setAudioEnabled(false)
        setError(`Could not play the sold sound: ${readableError(reason)}`)
      }
    })()
  }, [audioEnabled, snapshot?.lots])
  const statusText = !state
    ? 'Waiting for the host to set up the player pool'
    : awaitingIntroduction
      ? 'Ready to start'
      : state.status === 'completed'
        ? 'Auction completed'
        : state.status === 'paused'
          ? 'Auction paused'
          : state.status === 'ready'
            ? currentOutcome === 'sold' ? 'Player sold' : currentOutcome === 'unsold' ? 'Player unsold' : state.minimum_squad_reauction_started ? '50% off re-auction round' : 'Ready for next player'
            : 'Live bidding'

  const enableAudio = useCallback(() => {
    if (audioEnabledRef.current || audioUnlockInProgress.current) return
    const sold = soldAudio.current
    const featured = aPlusAudio.current
    try {
      if (!sold || !featured) throw new Error('Auction sounds could not be initialized.')
      audioUnlockInProgress.current = true
      let gainError = ''
      const context = audioContext.current ?? new AudioContext()
      audioContext.current = context
      void context.resume().catch(reason => {
        setError(`Countdown sound is unavailable: ${readableError(reason)}`)
      })

      if (!soldAudioGain.current) {
        try {
          const source = context.createMediaElementSource(sold)
          const gain = context.createGain()
          const compressor = context.createDynamicsCompressor()
          gain.gain.value = 3.5
          compressor.threshold.value = -8
          compressor.knee.value = 8
          compressor.ratio.value = 8
          compressor.attack.value = 0.003
          compressor.release.value = 0.15
          source.connect(gain)
          gain.connect(compressor)
          compressor.connect(context.destination)
          soldAudioGain.current = gain
        } catch (reason) {
          gainError = readableError(reason)
        }
      }

      const unlockElement = (audio: HTMLAudioElement) => {
        audio.pause()
        audio.currentTime = 0
        audio.muted = true
        return audio.play()
      }

      const soldUnlock = unlockElement(sold)
      const featuredUnlock = unlockElement(featured)
      void soldUnlock.then(() => {
        sold.pause()
        sold.currentTime = 0
        sold.muted = false
        sold.volume = 1
        audioEnabledRef.current = true
        audioUnlockInProgress.current = false
        setAudioEnabled(true)
        setError(gainError ? `Sold sound is enabled at standard volume: ${gainError}` : '')
      }).catch(reason => {
        sold.muted = false
        audioEnabledRef.current = false
        audioUnlockInProgress.current = false
        setAudioEnabled(false)
        setError(`Could not enable sold sound: ${readableError(reason)}`)
      })
      void featuredUnlock.then(() => {
        featured.pause()
        featured.currentTime = 0
        featured.muted = false
        featured.volume = 1
      }).catch(reason => {
        featured.muted = false
        setError(`Could not enable A+ sound: ${readableError(reason)}`)
      })
    } catch (reason) {
      audioEnabledRef.current = false
      audioUnlockInProgress.current = false
      setAudioEnabled(false)
      setError(readableError(reason))
    }
  }, [])

  useEffect(() => {
    let unlocked = false
    const unlock = () => {
      if (unlocked) return
      unlocked = true
      document.removeEventListener('pointerdown', unlock)
      document.removeEventListener('keydown', unlock)
      void enableAudio()
    }
    document.addEventListener('pointerdown', unlock)
    document.addEventListener('keydown', unlock)
    return () => {
      document.removeEventListener('pointerdown', unlock)
      document.removeEventListener('keydown', unlock)
    }
  }, [enableAudio])

  const playTick = () => {
    const context = audioContext.current
    if (!context || context.state !== 'running') return
    const now = context.currentTime
    ;[880, 660].forEach((frequency, index) => {
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      const start = now + index * 0.13
      oscillator.type = 'sine'
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.16, start + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.075)
      oscillator.connect(gain)
      gain.connect(context.destination)
      oscillator.start(start)
      oscillator.stop(start + 0.08)
    })
  }

  const playAPlusIntro = useCallback(() => {
    const audio = aPlusAudio.current
    if (!audio || !audioEnabled) return
    if (aPlusAudioTimeout.current !== null) window.clearTimeout(aPlusAudioTimeout.current)
    audio.pause()
    audio.currentTime = 0
    void audio.play().then(() => {
      aPlusAudioTimeout.current = window.setTimeout(() => {
        audio.pause()
        audio.currentTime = 0
        aPlusAudioTimeout.current = null
      }, 2700)
    }).catch(reason => {
      audioEnabledRef.current = false
      setAudioEnabled(false)
      lastIntroducedPlayerId.current = null
      setError(`Could not play the A+ player sound: ${readableError(reason)}`)
    })
  }, [audioEnabled])

  useEffect(() => {
    if (!current || aPlusPlayerIds === null || !audioEnabled) return
    if (lastIntroducedPlayerId.current === current.id) return
    lastIntroducedPlayerId.current = current.id
    if (currentIsAPlus) playAPlusIntro()
  }, [aPlusPlayerIds, audioEnabled, current, currentIsAPlus, playAPlusIntro])

  const startCountdown = async () => {
    setBusy(true)
    setError('')
    try {
      await startAuctionCountdown(id)
      await refresh()
    } catch (reason) {
      await refresh()
      setError(readableError(reason))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (state?.status !== 'live' || countdown === null || countdown <= 0) {
      lastTickCountdown.current = null
      return
    }
    if (lastTickCountdown.current === countdown) return
    lastTickCountdown.current = countdown
    if (audioEnabled) playTick()
  }, [audioEnabled, countdown, state?.status])

  useEffect(() => () => {
    void audioContext.current?.close()
  }, [])

  useEffect(() => {
    if (!id || !state || state.status !== 'live' || countdown !== 0 || !current) return
    const key = `${state.current_player_id}:${state.countdown_ends_at}`
    if (settlingKey.current === key) return
    settlingKey.current = key
    void settleExpiredAuction(id).then(() => refresh()).catch(reason => {
      setError(readableError(reason))
      void refresh()
    })
  }, [id, state, countdown, current, refresh])

  const act = async (action: 'pause' | 'resume' | 'next' | 'unsold_round' | 'mark_unsold' | 'end') => {
    if (action === 'end' && !window.confirm('End this auction now? The remaining players will stay unsold.')) return
    setBusy(true)
    setError('')
    try {
      await controlAuction(id, action)
      await refresh()
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setBusy(false)
    }
  }

  const bid = async () => {
    if (!myTeam || expectedBid === null || myTeamCannotBidForCurrent) return
    setBusy(true)
    setError('')
    setBidFeedback(null)
    try {
      await placeAuctionBid(id, myTeam.id, expectedBid, crypto.randomUUID())
      await refresh()
    } catch (reason) {
      const message = readableError(reason)
      await refresh()
      setBidFeedback({
        playerId: current?.id ?? '',
        message: /does not have enough budget/i.test(message)
          ? "Your team doesn't have enough money to buy this player."
          : /keep enough budget/i.test(message)
            ? 'Your team needs to keep enough purse to fill the minimum squad size.'
            : message,
      })
    } finally {
      setBusy(false)
    }
  }
  const bidRaise = state?.highest_bid_team_id && expectedBid !== null
    ? expectedBid - state.current_bid
    : expectedBid

  if (loading) return <PageLoading label="Connecting to the live auction..." />
  if (!room) return <div className="narrow-page"><Alert>{error || 'Room not found or you do not have access.'}</Alert></div>

  return (
    <div className="page-stack live-auction-page">
      <div className="live-auction-header">
        <div><Link className="back-link" to={`/rooms/${id}`}><ArrowLeft size={15} /> Room lobby</Link><h1>{room.room_name} auction</h1></div>
        {!audioEnabled && <Button className="auction-audio-toggle" variant="secondary" onClick={enableAudio}><Volume2 size={15} />Enable sounds</Button>}
      </div>
      {error && <Alert>{error}<button className="text-button" onClick={() => void refresh()}>Retry</button></Alert>}
      {gradeError && <Alert tone="info">A+ player highlighting is unavailable: {gradeError}</Alert>}
      {!connected && snapshot && <Alert tone="info">You are offline or reconnecting. The displayed auction data may be out of date; bidding is disabled until the server connection is restored.</Alert>}
      <div className="live-auction-grid">
        <main className="live-auction-main">
          <section className="panel auction-live-panel">
            <span className="auction-status-pill">{statusText}</span>
            {current && current.reauction_discount_percent > 0 && <div className="auction-reauction-notice">
              <strong>50% OFF</strong>
              <span>Returned because the previous team finished below 11 players. Starting price is half.</span>
            </div>}
            {current
              ? <>
                  <div className={`auction-current-player${currentOutcome ? ' has-outcome' : ''}`}>
                    <AuctionPortrait key={current.id} name={current.player.name} searchName={current.player.photo_search_name || current.player.name} photoUrl={current.player.photo_url} fallbackPhotoUrl={getLocalPlayerPhoto(current.player.name)} isFeatured={currentIsAPlus} outcome={currentOutcome} />
                    <div><span className="eyebrow"><CountryFlag key={current.player.country ?? 'international'} country={current.player.country} />{current.player.country || 'International player'} · {current.player.role}</span><h2>{current.player.name}</h2><p>{current.player.speciality || current.player.bowling_style || current.player.batting_hand || 'Player profile'}</p><div className="auction-stat-line"><span>{room.match_format} format</span></div></div>
                  </div>
                  {primaryStats.length > 0 && <div className="auction-player-stats auction-primary-stats">
                    {primaryStats.map(([label, value]) => {
                      const fullLabel = String(label)
                      return <div key={fullLabel}><small title={fullLabel}>{compactStatLabels[fullLabel] ?? fullLabel}</small><strong>{value}</strong></div>
                    })}
                  </div>}
                  {primaryStats.length === 0 && <p className="auction-bid-note">No {room.match_format} statistics are available for this player.</p>}
                  {state && <div className="auction-player-bid-details">
                    <div className={`auction-starting-bid${current.reauction_discount_percent > 0 ? ' is-discounted' : ''}`}>
                      <small>Starting bid</small>
                      {current.reauction_discount_percent > 0 && originalReauctionPrice !== null && <>
                        <span className="auction-price-discount">
                          <span className="auction-original-price">{formatAuctionCurrency(originalReauctionPrice)}</span>
                          <span className="auction-discount-percent">−{current.reauction_discount_percent}%</span>
                        </span>
                      </>}
                      <strong>{formatAuctionCurrency(current.base_price)}</strong>
                    </div>
                    <div className="auction-current-bid">
                      <small>Current price</small>
                      <strong key={current.sold_price ?? state.current_bid} className="auction-current-bid-value" aria-live="polite">{formatAuctionCurrency(current.sold_price ?? state.current_bid)}</strong>
                      <div className="auction-player-leader">
                        <small>{state.highest_team ? currentOutcome === 'sold' ? 'Won by' : 'Leading' : 'No bids yet'}</small>
                        {state.highest_team
                          ? <span>{state.highest_team.logo_url
                            ? <img src={state.highest_team.logo_url} alt="" />
                            : <Shield size={17} />}
                            <strong>{state.highest_team.team_name}</strong>
                          </span>
                          : <strong>—</strong>}
                      </div>
                    </div>
                  </div>}
                  {state?.status === 'live' && <div className="auction-inline-bid-controls">
                    <div className="auction-countdown-panel"><small>Time</small><strong className={`auction-countdown ${countdown !== null && countdown <= 3 ? 'is-urgent' : ''}`}>{countdown === null ? '—' : `${countdown}s`}</strong></div>
                    {!myTeam
                      ? <Link className="button button-secondary auction-bid-button" to={`/rooms/${id}`}>Create team to bid</Link>
                      : myTeamCannotBidForCurrent
                        ? <span className="auction-bid-restriction" role="status">Your team cannot bid on this player in the 50% re-auction. You can still watch.</span>
                        : <Button className="auction-bid-button" loading={busy} disabled={!connected || countdown === null || countdown === 0 || !expectedBid || state.highest_bid_team_id === myTeam.id || Boolean(bidBudgetMessage)} onClick={() => void bid()}>
                        <Zap size={16} />{state.highest_bid_team_id === myTeam.id
                          ? 'Your team is leading'
                          : <span className="auction-bid-button-prices">
                              <strong>{state.highest_bid_team_id ? `Bid +${formatAuctionCurrency(bidRaise ?? 0)}` : `Bid ${formatAuctionCurrency(bidRaise ?? 0)}`}</strong>
                              <small>Total {formatAuctionCurrency(expectedBid ?? 0)}</small>
                            </span>}
                      </Button>}
                  </div>}
                  {bidBudgetMessage && state?.status === 'live' && <p className="auction-bid-note auction-bid-budget-warning" role="status">{bidBudgetMessage}</p>}
                  {awaitingIntroduction && <div className="auction-start-timer">
                    {isHost && <Button disabled={busy || !connected} onClick={() => void startCountdown()}><Play size={15} />Start bidding timer</Button>}
                    {!isHost && <p>Waiting for the host to start the bidding timer.</p>}
                  </div>}
                </>
              : <div className="compact-empty"><Trophy size={22} /><strong>{statusText}</strong><p>{state?.minimum_squad_reauction_started ? 'Players from teams with fewer than 11 players are back in the auction at half their original starting price.' : isHost ? 'Prepare the player pool in the room setup before starting.' : 'The room host will start the auction shortly.'}</p>{isHost && state?.status !== 'ready' && <Link className="button button-secondary" to={`/rooms/${id}/auction-setup`}>Manage player pool</Link>}</div>}
          </section>
          {snapshot && snapshot.budgets.length > 0 && <section className="panel auction-purse-panel" aria-label="All teams remaining purse">
            <h3><UsersRound size={14} /> Remaining purse</h3>
            <div className="auction-purse-list">{snapshot.budgets.map(budget => <div className={`auction-purse-item${budget.team_id === myTeam?.id ? ' is-own-team' : ''}`} key={budget.team_id}>
              <span className="auction-team-logo">{budget.team.logo_url ? <img src={budget.team.logo_url} alt="" loading="lazy" /> : <Shield size={14} />}</span>
              <strong>{budget.team.team_name}</strong>
              <span className="auction-purse-amount">{budget.team_id === myTeam?.id && <small>Your purse</small>}{formatAuctionCurrency(budget.initial_purse - budget.spent + budget.trade_cash_balance)}</span>
            </div>)}</div>
          </section>}
          {snapshot && <section className="panel auction-player-list-panel">
            <div className="auction-player-list-heading">
              <h3>Player list</h3>
              <span>{visibleLots.length} players</span>
            </div>
            <div className="auction-player-filter-list" role="tablist" aria-label="Filter auction players">
              {playerListFilters.map(filter => <button
                type="button"
                role="tab"
                aria-selected={playerListFilter === filter.id}
                className={playerListFilter === filter.id ? 'is-active' : ''}
                key={filter.id}
                onClick={() => { setPlayerListFilter(filter.id); setPlayerListLimit(50) }}
              >{filter.label}</button>)}
            </div>
            <div className="auction-player-table-scroll">
              {visibleLots.length > 0
                ? <table className="auction-player-table">
                  <thead><tr><th>Player</th><th>Status</th><th>Team / price</th></tr></thead>
                  <tbody>{displayedLots.map(lot => {
                    const purchase = snapshot.purchases.find(item => item.player_id === lot.player_id)
                    const budget = snapshot.budgets.find(item => item.team_id === lot.sold_team_id)
                    const purchasedByMe = lot.sold_team_id === myTeam?.id
                    const playerStatus = lot.status === 'live' ? 'Live' : lot.status === 'queued' ? 'Upcoming' : lot.status === 'sold' ? 'Sold' : 'Unsold'
                    return <tr key={lot.id}>
                      <td><strong>{lot.player.name}</strong><small>{lot.player.role}</small>{lot.reauction_discount_percent > 0 && <small className="auction-discount-note">50% OFF · team finished below 11 players</small>}{lot.reauction_excluded_team_id === myTeam?.id && <small className="auction-discount-note">Your team cannot bid · you can watch</small>}</td>
                      <td><span className={`auction-lot-status status-${lot.status}`}>{playerStatus}</span>
                        {lot.reauction_discount_percent > 0 && <span className="auction-discount-badge" title="50% off starting price">−50%</span>}
                        {(lot.status === 'sold' || lot.status === 'unsold') && <img className="auction-row-outcome-stamp" src={lot.status === 'sold' ? '/images/sold-stamp.png' : '/images/unsold-stamp.png'} alt={`${playerStatus} stamp`} loading="lazy" />}
                      </td>
                      <td>{lot.status === 'sold'
                        ? <span className="auction-table-team">{purchasedByMe ? 'Your team' : budget?.team.team_name ?? purchase?.team?.team_name ?? 'Team'}<small>{formatAuctionCurrency(lot.sold_price ?? purchase?.purchase_price ?? 0)}</small></span>
                        : lot.status === 'live' ? <span className="auction-table-team">Bidding<small>{formatAuctionCurrency(state?.current_bid ?? lot.base_price)}</small></span>
                          : <span className="auction-table-team">Base price<small>{formatAuctionCurrency(lot.base_price)}</small></span>}</td>
                    </tr>
                  })}</tbody>
                </table>
                : <p className="auction-player-list-empty">No players in this category yet.</p>}
              {displayedLots.length < visibleLots.length && <button className="auction-player-list-more" onClick={() => setPlayerListLimit(limit => limit + 50)}>
                Show more players ({visibleLots.length - displayedLots.length} left)
              </button>}
            </div>
          </section>}
          {isHost && state && <section className="panel auction-control-panel">
            <h3>Host controls</h3>
            <div className="auction-control-row">
              {state.status === 'live' && <Button variant="secondary" disabled={busy} onClick={() => void act('pause')}><Pause size={15} />Pause</Button>}
              {state.status === 'paused' && <Button disabled={busy} onClick={() => void act('resume')}><Play size={15} />Resume</Button>}
              {state.status === 'live' && !state.highest_bid_team_id && <Button variant="secondary" disabled={busy} onClick={() => void act('mark_unsold')}>Mark unsold</Button>}
              {state.status === 'ready' && !awaitingIntroduction && queuedLots.length > 0 && <Button disabled={busy} onClick={() => void act('next')}><Play size={15} />Next player</Button>}
              {state.status === 'ready' && !awaitingIntroduction && queuedLots.length === 0 && unsoldLots.length > 0 && <Button disabled={busy} onClick={() => void act('unsold_round')}><Play size={15} />Start unsold round</Button>}
              {state.status !== 'completed' && <Button variant="danger" disabled={busy} onClick={() => void act('end')}><StopCircle size={15} />End auction</Button>}
              {state.status === 'completed' && <span className="auction-bid-note">Auction complete · {soldLots.length} sold · {unsoldLots.length} unsold</span>}
            </div>
          </section>}
        </main>
        {user && <AuctionCommunication
          roomId={id}
          userId={user.id}
          profile={profile}
          isHost={isHost}
          participants={participants}
          teams={teams}
        />}
        <details className="panel auction-side-panel auction-disclosure live-auction-teams" open={teamPanelOpen} onToggle={event => setTeamPanelOpen(event.currentTarget.open)}>
          <summary><UsersRound size={15} /> Teams & budgets ({snapshot?.budgets.length ?? teams.length})</summary>
          <ul className="auction-team-list">{snapshot?.budgets.map(budget => <TeamBudget key={budget.team_id} budget={budget} purchases={snapshot.purchases} maxSquadSize={room.max_squad_size} isOwn={budget.team_id === myTeam?.id} />)}</ul>
        </details>
      </div>
    </div>
  )
}

function TeamBudget({ budget, purchases, maxSquadSize, isOwn }: { budget: AuctionBudget; purchases: AuctionPurchase[]; maxSquadSize: number; isOwn: boolean }) {
  const teamPurchases = purchases.filter(item => item.team_id === budget.team_id)
  const remaining = budget.initial_purse - budget.spent + budget.trade_cash_balance
  return (
    <li className={isOwn ? 'is-own-team' : undefined}>
      <div className="auction-team-row">
        <span className="auction-team-logo">{budget.team.logo_url ? <img src={budget.team.logo_url} alt="" loading="lazy" /> : <Shield size={16} />}</span>
        <span><strong>{budget.team.team_name}</strong><small>{budget.team.owner?.full_name || 'Team owner'} · {teamPurchases.length}/{maxSquadSize} players</small></span>
        <span className="auction-team-balance"><strong>{formatAuctionCurrency(remaining)}</strong><small>{formatAuctionCurrency(budget.spent)} spent</small></span>
      </div>
      {teamPurchases.length > 0 && <ul className="auction-purchase-list">{teamPurchases.map(item => <li className="auction-purchase-row" key={item.id}>
        <span>{item.player?.name || 'Player'}<small>{formatAuctionCurrency(item.purchase_price)}</small></span>
      </li>)}</ul>}
    </li>
  )
}

function AuctionPortrait({ name, searchName, photoUrl, fallbackPhotoUrl, isFeatured, outcome }: { name: string; searchName: string; photoUrl: string | null; fallbackPhotoUrl: string | null; isFeatured: boolean; outcome: 'sold' | 'unsold' | null }) {
  const [commonsUrl, setCommonsUrl] = useState('')
  const [credit, setCredit] = useState<{ sourceUrl: string; artist: string; license: string } | null>(null)
  const [failedPhotoUrls, setFailedPhotoUrls] = useState<string[]>([])
  const commonsAttempted = useRef(false)
  const availablePhotoUrl = [photoUrl, fallbackPhotoUrl, commonsUrl]
    .find(url => url && !failedPhotoUrls.includes(url)) ?? ''

  useEffect(() => {
    let active = true
    if (commonsUrl || commonsAttempted.current || [photoUrl, fallbackPhotoUrl].some(url => url && !failedPhotoUrls.includes(url))) {
      return () => { active = false }
    }
    commonsAttempted.current = true
    void findCommonsPhoto(name, searchName).then(photo => {
      if (!active || !photo) return
      setCommonsUrl(photo.imageUrl)
      setCredit({ sourceUrl: photo.sourceUrl, artist: photo.artist, license: photo.license })
    })
    return () => { active = false }
  }, [commonsUrl, failedPhotoUrls, fallbackPhotoUrl, name, photoUrl, searchName])

  return <span className={`auction-portrait-stack${outcome ? ' has-outcome' : ''}`}>
    <span className={`auction-player-photo${isFeatured ? ' auction-player-photo-featured' : ''}`}>
      {isFeatured && <span className="auction-featured-badge">A+ PLAYER</span>}
      {availablePhotoUrl
        ? <img src={availablePhotoUrl} alt={`${name} portrait`} onError={() => setFailedPhotoUrls(urls => [...urls, availablePhotoUrl])} />
        : <Shield size={33} />}
      {credit && <a className="auction-photo-credit" href={credit.sourceUrl} target="_blank" rel="noreferrer">Photo: {credit.artist} · {credit.license}</a>}
    </span>
    {outcome && <img key={outcome} className="auction-outcome-stamp" src={outcome === 'sold' ? '/images/sold-stamp.png' : '/images/unsold-stamp.png'} alt={`${outcome === 'sold' ? 'Sold' : 'Unsold'} stamp`} />}
  </span>
}
