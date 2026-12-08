import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  Clock3,
  Coins,
  MessageCircle,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { PageLoading } from '../components/Layout'
import RoomTeamVoting from '../components/RoomTeamVoting'
import { formatCurrency, readableError } from '../lib/utils'
import { supabase } from '../lib/supabase'
import { getLocalPlayerPhoto } from '../services/playerPhotos'
import CountryFlag from '../components/CountryFlag'
import {
  configureRoomTrading,
  createTradeProposal,
  getTradeMessages,
  getTradeNotifications,
  getTradingRooms,
  loadTradingRoom,
  manageTradingWindow,
  markTradeNotificationRead,
  reportTrade,
  respondToTrade,
  reviewTradeReport,
  sendTradeMessage,
  setTradeSuspension,
} from '../services/trading'
import type { TradeMessage, TradeProposal, TradePurchase, TradeNotification, TradingRoom, TradingRoomData } from '../types/trading'
import './Trading.css'

type TradingTab = 'available' | 'incoming' | 'sent' | 'negotiations' | 'history'

function tradingError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code
    if (typeof code === 'string' && ['42P01', '42703', '42883', 'PGRST202', 'PGRST204'].includes(code)) {
      return 'The trading database migration is missing or outdated. Apply supabase/migrations/202612070006_player_trading.sql, then reload this page.'
    }
  }
  return readableError(error)
}

export default function Trades() {
  const { user } = useAuth()
  const [rooms, setRooms] = useState<TradingRoom[]>([])
  const [roomId, setRoomId] = useState('')
  const [roomData, setRoomData] = useState<TradingRoomData | null>(null)
  const [notifications, setNotifications] = useState<TradeNotification[]>([])
  const [tab, setTab] = useState<TradingTab>('available')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [duration, setDuration] = useState(60)
  const [draftOpen, setDraftOpen] = useState(false)
  const [countering, setCountering] = useState<TradeProposal | null>(null)
  const [selectedTrade, setSelectedTrade] = useState<TradeProposal | null>(null)
  const [confirming, setConfirming] = useState<TradeProposal | null>(null)
  const [messages, setMessages] = useState<TradeMessage[]>([])
  const [chatDraft, setChatDraft] = useState('')
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [pendingNotificationTradeId, setPendingNotificationTradeId] = useState('')
  const [senderTeamId, setSenderTeamId] = useState('')
  const [receiverTeamId, setReceiverTeamId] = useState('')
  const [senderPlayerIds, setSenderPlayerIds] = useState<string[]>([])
  const [receiverPlayerIds, setReceiverPlayerIds] = useState<string[]>([])
  const [cashFromSender, setCashFromSender] = useState('0')
  const [cashFromReceiver, setCashFromReceiver] = useState('0')
  const [offerMessage, setOfferMessage] = useState('')
  const [currentTime, setCurrentTime] = useState(0)
  const debounceRef = useRef<number | null>(null)

  const loadRooms = useCallback(async () => {
    if (!user) return
    try {
      const result = await getTradingRooms(user.id)
      setRooms(result)
      setRoomId(current => current && result.some(room => room.id === current) ? current : result[0]?.id ?? '')
      setError('')
    } catch (reason) {
      setError(tradingError(reason))
    } finally {
      setLoading(false)
    }
  }, [user])

  const loadNotifications = useCallback(async () => {
    if (!user) return
    try {
      setNotifications(await getTradeNotifications(user.id))
    } catch (reason) {
      setError(tradingError(reason))
    }
  }, [user])

  const loadRoom = useCallback(async () => {
    if (!roomId || !user) {
      setRoomData(null)
      return
    }
    try {
      const data = await loadTradingRoom(roomId, user.id)
      setRoomData(data)
      setDuration(data.room.trading_duration_minutes)
      setError('')
    } catch (reason) {
      setError(tradingError(reason))
    }
  }, [roomId, user])

  useEffect(() => { void loadRooms(); void loadNotifications() }, [loadRooms, loadNotifications])
  useEffect(() => { void loadRoom() }, [loadRoom])
  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!roomId || !user || !supabase) return
    const db = supabase
    const channel = db.channel(`bidarena-trades-room-${roomId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trading_windows', filter: `room_id=eq.${roomId}` }, () => {
        if (debounceRef.current) window.clearTimeout(debounceRef.current)
        debounceRef.current = window.setTimeout(() => { void loadRoom(); void loadNotifications() }, 180)
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trade_proposals', filter: `room_id=eq.${roomId}` }, () => {
        if (debounceRef.current) window.clearTimeout(debounceRef.current)
        debounceRef.current = window.setTimeout(() => { void loadRoom(); void loadNotifications() }, 180)
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'completed_trades', filter: `room_id=eq.${roomId}` }, () => void loadRoom())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trade_audit_logs', filter: `room_id=eq.${roomId}` }, () => void loadRoom())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'auction_team_budgets', filter: `room_id=eq.${roomId}` }, () => void loadRoom())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_purchases', filter: `room_id=eq.${roomId}` }, () => void loadRoom())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trade_notifications', filter: `user_id=eq.${user.id}` }, () => void loadNotifications())
      .subscribe()
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current)
      void db.removeChannel(channel)
    }
  }, [loadNotifications, loadRoom, roomId, user])

  useEffect(() => {
    if (!selectedTrade || !supabase) {
      setMessages([])
      return
    }
    const db = supabase
    const tradeId = selectedTrade.id
    const refresh = () => { void getTradeMessages(tradeId).then(setMessages).catch(reason => setError(tradingError(reason))) }
    refresh()
    const channel = db.channel(`bidarena-trade-chat-${tradeId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trade_messages', filter: `trade_id=eq.${tradeId}` }, refresh)
      .subscribe()
    return () => { void db.removeChannel(channel) }
  }, [selectedTrade])

  useEffect(() => {
    if (!pendingNotificationTradeId || !roomData) return
    const offer = roomData.proposals.find(item => item.id === pendingNotificationTradeId)
    if (offer) {
      setSelectedTrade(offer)
      setTab('negotiations')
      setPendingNotificationTradeId('')
    }
  }, [pendingNotificationTradeId, roomData])

  const ownTeamIds = useMemo(() => roomData?.authorizedTeamIds ?? [], [roomData?.authorizedTeamIds])
  const myTeam = roomData?.teams.find(team => ownTeamIds.includes(team.id))
  const activeWindow = roomData?.windows.find(window => window.status === 'open' && currentTime > 0 && Date.parse(window.closes_at) > currentTime)
  const pendingOffers = roomData?.proposals.filter(offer => offer.status === 'pending') ?? []
  const incomingOffers = pendingOffers.filter(offer => ownTeamIds.includes(offer.receiver_team_id))
  const outgoingOffers = pendingOffers.filter(offer => ownTeamIds.includes(offer.sender_team_id))
  const visiblePurchases = useMemo(() => (roomData?.purchases ?? []).filter(purchase => {
    if (!ownTeamIds.includes(purchase.team_id)) return false
    const value = `${purchase.player?.name ?? ''} ${purchase.player?.country ?? ''} ${purchase.player?.role ?? ''} ${purchase.player?.speciality ?? ''}`.toLowerCase()
    return value.includes(search.trim().toLowerCase())
  }), [ownTeamIds, roomData?.purchases, search])

  const refresh = async () => {
    setLoading(true)
    await Promise.all([loadRooms(), loadNotifications(), loadRoom()])
    setLoading(false)
  }

  const runAction = async (action: () => Promise<void>) => {
    setSaving(true)
    setError('')
    try {
      await action()
      await Promise.all([loadRoom(), loadNotifications()])
    } catch (reason) {
      setError(tradingError(reason))
    } finally {
      setSaving(false)
    }
  }

  const openNewDraft = () => {
    if (!myTeam) {
      setError('Create a team in this room before proposing trades.')
      return
    }
    setCountering(null)
    setSenderTeamId(myTeam.id)
    setReceiverTeamId('')
    setSenderPlayerIds([])
    setReceiverPlayerIds([])
    setCashFromSender('0')
    setCashFromReceiver('0')
    setOfferMessage('')
    setDraftOpen(true)
  }

  const openCounter = (offer: TradeProposal) => {
    setCountering(offer)
    setSenderTeamId(offer.receiver_team_id)
    setReceiverTeamId(offer.sender_team_id)
    setSenderPlayerIds([])
    setReceiverPlayerIds([])
    setCashFromSender(offer.cash_from_receiver.toString())
    setCashFromReceiver(offer.cash_from_sender?.toString?.() ?? '0')
    setOfferMessage('')
    setDraftOpen(true)
  }

  const submitProposal = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!roomData || !senderTeamId || !receiverTeamId) return
    const senderCash = Number(cashFromSender)
    const receiverCash = Number(cashFromReceiver)
    if (!Number.isSafeInteger(senderCash) || !Number.isSafeInteger(receiverCash) || senderCash < 0 || receiverCash < 0) {
      setError('Enter cash amounts as whole rupees.')
      return
    }
    await runAction(async () => {
      await createTradeProposal({
        roomId: roomData.room.id,
        senderTeamId,
        receiverTeamId,
        senderPlayerIds,
        receiverPlayerIds,
        cashFromSender: senderCash,
        cashFromReceiver: receiverCash,
        message: offerMessage.trim(),
        ...(countering ? { parentTradeId: countering.id } : {}),
      })
      setDraftOpen(false)
      setCountering(null)
    })
  }

  const handleResponse = async (offer: TradeProposal, action: 'accept' | 'reject' | 'withdraw') => {
    if (action === 'accept') {
      setConfirming(offer)
      return
    }
    const label = action === 'reject' ? 'Reject this offer?' : 'Withdraw this offer?'
    if (!window.confirm(label)) return
    await runAction(async () => { await respondToTrade(offer.id, action) })
  }

  const confirmAcceptance = async () => {
    if (!confirming) return
    const offer = confirming
    setConfirming(null)
    await runAction(async () => { await respondToTrade(offer.id, 'accept') })
  }

  const submitChat = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedTrade || !chatDraft.trim()) return
    const message = chatDraft.trim()
    setChatDraft('')
    await runAction(async () => { await sendTradeMessage(selectedTrade.id, message) })
    try {
      setMessages(await getTradeMessages(selectedTrade.id))
    } catch (reason) {
      setError(tradingError(reason))
    }
  }

  const openTradeChat = (offer: TradeProposal) => {
    setSelectedTrade(offer)
    setTab('negotiations')
  }

  const markRead = async (notification: TradeNotification) => {
    if (notification.read_at) return
    await runAction(async () => { await markTradeNotificationRead(notification.id) })
  }

  if (loading && !roomData && rooms.length === 0) return <PageLoading label="Loading trading rooms..." />

  return <div className="page-stack content-page trading-page">
    <header className="page-heading trading-heading">
      <div><span className="eyebrow">PLAYER MARKET</span><h1>Squad <span>trading.</span></h1>
        <p>Negotiate secure player exchanges with teams in your completed auctions.</p></div>
      <button type="button" className="button button-secondary trading-notifications-toggle" onClick={() => setNotificationsOpen(!notificationsOpen)}>
        <ArrowDownLeft size={16} />Updates{notifications.some(item => !item.read_at) && <b>{notifications.filter(item => !item.read_at).length}</b>}
      </button>
    </header>

    {notificationsOpen && <section className="trading-notifications panel" aria-label="Trade notifications">
      <div className="trading-section-heading"><h2>Trade updates</h2><button className="text-button" onClick={() => setNotificationsOpen(false)}>Close</button></div>
      {notifications.length === 0 ? <p className="trading-muted">No trade updates yet.</p> : notifications.map(notification =>
        <button key={notification.id} type="button" className={`trading-notification ${notification.read_at ? '' : 'is-unread'}`} onClick={() => {
          setRoomId(notification.room_id)
          setNotificationsOpen(false)
          void markRead(notification)
          if (notification.trade_id) setPendingNotificationTradeId(notification.trade_id)
        }}>
          <span>{notification.message}</span><small>{new Date(notification.created_at).toLocaleString()}</small>
        </button>)}
    </section>}

    {error && <div className="trading-error" role="alert"><AlertCircle size={16} />{error}<button type="button" onClick={() => setError('')} aria-label="Dismiss error"><X size={14} /></button></div>}

    {rooms.length > 0 && <label className="trading-room-picker">
      <span>Auction room</span>
      <select value={roomId} onChange={event => setRoomId(event.target.value)}>
        {rooms.map(room => <option value={room.id} key={room.id}>{room.room_name} · {room.status}</option>)}
      </select>
    </label>}

    {!roomData ? <section className="panel trading-empty"><ArrowLeftRight size={25} /><h2>No trading room available</h2><p>Join or create an auction room and build a team to use player trading.</p><Link className="button button-primary" to="/auctions">View auctions <ArrowRight size={15} /></Link></section>
      : <>
        <section className="panel trading-overview">
          <div className="trading-status-line">
            <span className={`trading-status ${activeWindow ? 'is-open' : ''}`}><i />{activeWindow ? 'Trading open' : roomData.room.trading_enabled ? 'Trading closed' : 'Trading disabled'}</span>
            <button type="button" className="trading-refresh" aria-label="Refresh trading data" onClick={() => void refresh()}><RefreshCw size={15} /></button>
          </div>
          <h2>{roomData.room.room_name}</h2>
          <p>{activeWindow ? <>Time remaining: <strong className="trading-time-left">{formatRemaining(Date.parse(activeWindow.closes_at) - currentTime)}</strong> · Closes {new Date(activeWindow.closes_at).toLocaleString()}</> : roomData.auctionComplete ? 'The host can open the trading window after the auction.' : 'Trading unlocks only after every player has been sold to a team.'}</p>
          <div className="trading-metrics">
            <Metric icon={<ArrowLeftRight size={15} />} label="Completed" value={String(roomData.completedTrades.length)} />
            <Metric icon={<ArrowDownLeft size={15} />} label="Incoming" value={String(incomingOffers.length)} />
            <Metric icon={<Send size={15} />} label="Outgoing" value={String(outgoingOffers.length)} />
            <Metric icon={<MessageCircle size={15} />} label="Negotiations" value={String(pendingOffers.length)} />
          </div>
        </section>

        <RoomTeamVoting roomId={roomId} />

        {roomData.room.host_id === user?.id && <section className="panel trading-host-panel">
          <div className="trading-section-heading"><div><span className="eyebrow">HOST CONTROLS</span><h2>Manage trading window</h2></div><ShieldAlert size={18} /></div>
          <div className="trading-host-controls">
            <label className="trading-toggle"><input type="checkbox" checked={roomData.room.trading_enabled} disabled={saving} onChange={event => void runAction(async () => { await configureRoomTrading(roomData.room.id, event.target.checked, duration) })} /><span>Allow trading</span></label>
            <label className="trading-duration"><span>Window duration</span><span><input type="number" min={5} max={1440} step={5} value={duration} onChange={event => setDuration(Number(event.target.value))} /><small>minutes</small></span></label>
            {activeWindow
              ? <button className="button button-secondary" disabled={saving} onClick={() => void runAction(async () => { await manageTradingWindow(roomData.room.id, 'close') })}>Close trading</button>
              : <button className="button button-primary" disabled={saving || !roomData.auctionComplete || !roomData.room.trading_enabled || duration < 5 || duration > 1440} onClick={() => void runAction(async () => { await configureRoomTrading(roomData.room.id, true, duration); await manageTradingWindow(roomData.room.id, 'open', duration) })}>Open trading</button>}
          </div>
          {!roomData.auctionComplete && <small className="trading-muted">Sell every player in the auction before opening the trading window.</small>}
          {roomData.reports.length > 0 && <div className="trading-reports"><h3>Reported trades</h3>{roomData.reports.map(report => {
            const offer = roomData.proposals.find(item => item.id === report.trade_id)
            return <div className="trading-report" key={report.id}><span>{offer ? offerLabel(offer) : 'Trade'} — {report.reason}</span><button type="button" disabled={saving} onClick={() => void runAction(async () => { await reviewTradeReport(report.id) })}>Review</button></div>
          })}</div>}
          {roomData.tradingMembers.length > 0 && <div className="trading-reports"><h3>Trading access</h3>{roomData.tradingMembers.map(member =>
            <div className="trading-report" key={member.user_id}><span>{member.full_name}{member.suspended ? ' · Suspended' : ''}</span>
              <button type="button" disabled={saving} onClick={() => {
                if (member.suspended) {
                  void runAction(async () => { await setTradeSuspension(roomData.room.id, member.user_id, false) })
                  return
                }
                const reason = window.prompt(`Reason for suspending ${member.full_name}'s trading access:`)
                if (reason?.trim()) void runAction(async () => { await setTradeSuspension(roomData.room.id, member.user_id, true, reason.trim()) })
              }}>{member.suspended ? 'Restore' : 'Suspend'}</button>
            </div>)}</div>}
          {roomData.proposals.length > 0 && <div className="trading-reports"><h3>All trade requests</h3>{roomData.proposals.slice(0, 8).map(offer =>
            <div className="trading-report" key={offer.id}><span>{offerLabel(offer)} · {statusLabel(offer.status)}</span><small>{new Date(offer.created_at).toLocaleString()}</small></div>)}</div>}
          {roomData.activity.length > 0 && <div className="trading-reports"><h3>Recent trading activity</h3>{roomData.activity.slice(0, 8).map(item =>
            <div className="trading-report" key={item.id}><span>{activityLabel(item.action)}</span><small>{new Date(item.created_at).toLocaleString()}</small></div>)}</div>}
        </section>}

        {!roomData.auctionComplete && <section className="panel trading-locked"><Clock3 size={19} /><div><strong>Trading unlocks after every player is sold</strong><p>All auction players must be sold to a team before the host can open trading. Ending the auction with unsold players does not unlock trading. Player ownership and budgets are rechecked on the server for every offer.</p></div></section>}

        <div className="trading-tabs" role="tablist" aria-label="Trading sections">
          {([
            ['available', 'My squad'],
            ['incoming', `Incoming${incomingOffers.length ? ` · ${incomingOffers.length}` : ''}`],
            ['sent', 'Sent'],
            ['negotiations', 'Negotiations'],
            ['history', 'History'],
          ] as [TradingTab, string][]).map(([id, label]) => <button type="button" key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>{label}</button>)}
        </div>

        {tab === 'available' && <section className="panel trading-section">
          <div className="trading-section-heading"><div><span className="eyebrow">YOUR PLAYERS</span><h2>Available squad</h2></div>
            <button className="button button-primary button-small" disabled={!activeWindow || !roomData.auctionComplete || !myTeam} onClick={openNewDraft}><ArrowLeftRight size={14} />Propose trade</button></div>
          <label className="trading-search"><Search size={15} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name, country, role..." /></label>
          {visiblePurchases.length ? <div className="trading-player-grid">{visiblePurchases.map(purchase => <PlayerCard key={purchase.id} purchase={purchase} format={roomData.room.match_format} team={roomData.teams.find(team => team.id === purchase.team_id)?.team_name ?? 'Team'} reserved={roomData.proposals.some(offer => offer.status === 'pending' && offer.trade_players.some(player => player.player_id === purchase.player_id))} />)}</div>
            : <div className="trading-empty-inline"><Users size={19} /><p>{myTeam ? 'Your auction squad is empty in this room.' : 'You do not manage a team in this room.'}</p></div>}
        </section>}

        {tab === 'incoming' && <OfferList offers={roomData.proposals.filter(offer => ownTeamIds.includes(offer.receiver_team_id))} side="incoming" onAction={handleResponse} onCounter={openCounter} onChat={openTradeChat} onReport={offer => {
          const reason = window.prompt('Why are you reporting this offer?')
          if (reason?.trim()) void runAction(async () => { await reportTrade(offer.id, reason.trim()) })
        }} saving={saving} activeWindow={Boolean(activeWindow)} />}
        {tab === 'sent' && <OfferList offers={roomData.proposals.filter(offer => ownTeamIds.includes(offer.sender_team_id))} side="sent" onAction={handleResponse} onCounter={openCounter} onChat={openTradeChat} onReport={offer => {
          const reason = window.prompt('Why are you reporting this offer?')
          if (reason?.trim()) void runAction(async () => { await reportTrade(offer.id, reason.trim()) })
        }} saving={saving} activeWindow={Boolean(activeWindow)} />}
        {tab === 'negotiations' && <section className="panel trading-section">
          <div className="trading-section-heading"><div><span className="eyebrow">PRIVATE THREADS</span><h2>Negotiations</h2></div></div>
          <div className="trading-negotiation-layout">
            <div className="trading-negotiation-list">{roomData.proposals.filter(offer => ownTeamIds.includes(offer.sender_team_id) || ownTeamIds.includes(offer.receiver_team_id)).map(offer =>
              <button type="button" key={offer.id} className={selectedTrade?.id === offer.id ? 'is-selected' : ''} onClick={() => setSelectedTrade(offer)}>
                <strong>{offer.sender_team?.team_name || 'Team'} ↔ {offer.receiver_team?.team_name || 'Team'}</strong>
                <small>{statusLabel(offer.status)} · {new Date(offer.created_at).toLocaleDateString()}</small>
              </button>)}
              {roomData.proposals.length === 0 && <p className="trading-muted">No trade negotiations yet.</p>}
            </div>
            <div className="trading-chat">
              {selectedTrade ? <>
                <div className="trading-chat-heading"><strong>{selectedTrade.sender_team?.team_name} ↔ {selectedTrade.receiver_team?.team_name}</strong><small>{offerLabel(selectedTrade)}</small></div>
                <div className="trading-chat-messages">
                  {messages.length === 0 ? <p className="trading-muted">Discuss the offer here. Only these two teams can read this chat.</p> : messages.map(message =>
                    <article key={message.id} className={message.sender_id === user?.id ? 'is-mine' : ''}><strong>{message.sender?.full_name || 'Team member'}</strong><p>{message.message}</p><time>{new Date(message.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time></article>)}
                </div>
                <form className="trading-chat-compose" onSubmit={event => void submitChat(event)}>
                  <input value={chatDraft} onChange={event => setChatDraft(event.target.value.slice(0, 1000))} placeholder="Message this negotiation..." maxLength={1000} />
                  <button type="submit" disabled={!chatDraft.trim() || saving} aria-label="Send message"><Send size={15} /></button>
                </form>
              </> : <div className="trading-empty-inline"><MessageCircle size={19} /><p>Select a trade to open its private negotiation chat.</p></div>}
            </div>
          </div>
        </section>}
        {tab === 'history' && <section className="panel trading-section">
          <div className="trading-section-heading"><div><span className="eyebrow">COMPLETED DEALS</span><h2>Trade history</h2></div></div>
          {roomData.completedTrades.length ? <div className="trading-history-list">{roomData.completedTrades.map(item => {
            const offer = roomData.proposals.find(proposal => proposal.id === item.original_trade_id)
            return <article className="trading-history-item" key={item.id}>
              <span className="trading-history-icon"><Check size={16} /></span>
              <div><strong>{offer ? offerLabel(offer) : `${teamName(roomData, item.sender_team_id)} exchanged players with ${teamName(roomData, item.receiver_team_id)}`}</strong><small>{new Date(item.completed_at).toLocaleString()}</small></div>
              {offer && <button className="text-button" onClick={() => openTradeChat(offer)}>Details</button>}
            </article>
          })}</div> : <div className="trading-empty-inline"><ArrowLeftRight size={19} /><p>Completed trades will appear here with their original purchase records and final balances.</p></div>}
        </section>}
      </>}

    {draftOpen && roomData && <TradeDraft
      roomData={roomData}
      authorizedTeamIds={ownTeamIds}
      countering={countering}
      windowOpen={Boolean(activeWindow)}
      senderTeamId={senderTeamId}
      receiverTeamId={receiverTeamId}
      senderPlayerIds={senderPlayerIds}
      receiverPlayerIds={receiverPlayerIds}
      cashFromSender={cashFromSender}
      cashFromReceiver={cashFromReceiver}
      message={offerMessage}
      saving={saving}
      onSenderTeam={setSenderTeamId}
      onReceiverTeam={setReceiverTeamId}
      onSenderPlayers={setSenderPlayerIds}
      onReceiverPlayers={setReceiverPlayerIds}
      onCashSender={setCashFromSender}
      onCashReceiver={setCashFromReceiver}
      onMessage={setOfferMessage}
      onClose={() => { setDraftOpen(false); setCountering(null) }}
      onSubmit={submitProposal}
    />}
    {confirming && roomData && <ConfirmationDialog offer={confirming} roomData={roomData} saving={saving} onClose={() => setConfirming(null)} onConfirm={() => void confirmAcceptance()} />}
  </div>
}

function Metric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="trading-metric"><span>{icon}</span><small>{label}</small><strong>{value}</strong></div>
}

function PlayerCard({ purchase, format, team, reserved }: { purchase: TradePurchase; format: TradingRoom['match_format']; team: string; reserved: boolean }) {
  const player = purchase.player
  const stats = player?.player_format_stats?.find(item => item.format === format)
  const statsSummary = stats
    ? [stats.matches !== null ? `${stats.matches} M` : '', stats.runs !== null ? `${stats.runs} R` : '', stats.wickets !== null ? `${stats.wickets} W` : ''].filter(Boolean).join(' · ')
    : ''
  return <article className="trading-player-card">
    <div className="trading-player-photo">{player?.photo_url || getLocalPlayerPhoto(player?.name ?? '') ? <img src={player?.photo_url || getLocalPlayerPhoto(player?.name ?? '') || ''} alt="" loading="lazy" /> : <span>{player?.name?.slice(0, 1) || '?'}</span>}</div>
    <div className="trading-player-details"><strong>{player?.name || 'Player'}</strong><span><CountryFlag country={player?.country} />{[player?.country, player?.role].filter(Boolean).join(' · ')}</span>
      {player?.speciality && <small>{player.speciality}</small>}
      {statsSummary && <small>{format} · {statsSummary}</small>}
      <small>Original purchase · {formatCurrency(purchase.purchase_price)}</small>
    </div><span className={`trading-availability ${reserved ? 'is-reserved' : ''}`}>{reserved ? 'In offer' : team}</span>
  </article>
}

function OfferList({ offers, side, onAction, onCounter, onChat, onReport, saving, activeWindow }: {
  offers: TradeProposal[]
  side: 'incoming' | 'sent'
  onAction: (offer: TradeProposal, action: 'accept' | 'reject' | 'withdraw') => void
  onCounter: (offer: TradeProposal) => void
  onChat: (offer: TradeProposal) => void
  onReport: (offer: TradeProposal) => void
  saving: boolean
  activeWindow: boolean
}) {
  const filtered = offers.filter(offer => side === 'incoming' ? offer.status === 'pending' || offer.status === 'countered' : offer.status !== 'countered')
  return <section className="panel trading-section">
    <div className="trading-section-heading"><div><span className="eyebrow">{side === 'incoming' ? 'FROM OTHER TEAMS' : 'YOUR PROPOSALS'}</span><h2>{side === 'incoming' ? 'Incoming offers' : 'Sent offers'}</h2></div></div>
    {filtered.length ? <div className="trading-offer-list">{filtered.map(offer => <OfferCard key={offer.id} offer={offer} side={side} onAction={onAction} onCounter={onCounter} onChat={onChat} onReport={onReport} saving={saving} activeWindow={activeWindow} />)}</div>
      : <div className="trading-empty-inline"><ArrowLeftRight size={19} /><p>{side === 'incoming' ? 'New offers from other teams will appear here.' : 'Offers you send will be listed here.'}</p></div>}
  </section>
}

function OfferCard({ offer, side, onAction, onCounter, onChat, onReport, saving, activeWindow }: {
  offer: TradeProposal
  side: 'incoming' | 'sent'
  onAction: (offer: TradeProposal, action: 'accept' | 'reject' | 'withdraw') => void
  onCounter: (offer: TradeProposal) => void
  onChat: (offer: TradeProposal) => void
  onReport: (offer: TradeProposal) => void
  saving: boolean
  activeWindow: boolean
}) {
  const senderPlayers = offer.trade_players.filter(player => player.direction === 'sender_offers')
  const receiverPlayers = offer.trade_players.filter(player => player.direction === 'receiver_offers')
  return <article className="trading-offer-card">
    <div className="trading-offer-top"><div><span className={`trade-status-pill trade-status-${offer.status}`}>{statusLabel(offer.status)}</span><small>{new Date(offer.created_at).toLocaleString()}</small></div><strong>{offer.sender_team?.team_name || 'Team'} <ArrowLeftRight size={14} /> {offer.receiver_team?.team_name || 'Team'}</strong></div>
    <div className="trading-exchange">
      <ExchangeSide title={`${offer.sender_team?.team_name || 'Sender'} gives`} players={senderPlayers} cash={offer.cash_from_sender} />
      <ArrowRight className="trading-exchange-arrow" size={18} />
      <ExchangeSide title={`${offer.receiver_team?.team_name || 'Receiver'} gives`} players={receiverPlayers} cash={offer.cash_from_receiver} />
    </div>
    {offer.message && <p className="trading-offer-message">“{offer.message}”</p>}
    {offer.status === 'pending' && <small className="trading-expiry">Offer expires {new Date(offer.expires_at).toLocaleString()} {activeWindow ? '' : '· Trading window is closed'}</small>}
    <div className="trading-offer-actions">
      <button className="button button-secondary button-small" disabled={saving} onClick={() => onChat(offer)}><MessageCircle size={14} />Chat</button>
      {side === 'incoming' && offer.status === 'pending' && <>
        <button className="button button-primary button-small" disabled={saving || !activeWindow} onClick={() => onAction(offer, 'accept')}><Check size={14} />Review &amp; accept</button>
        <button className="text-button" disabled={saving || !activeWindow} onClick={() => onCounter(offer)}>Counter</button>
        <button className="text-button is-danger" disabled={saving} onClick={() => onAction(offer, 'reject')}>Reject</button>
      </>}
      {side === 'sent' && offer.status === 'pending' && <button className="text-button is-danger" disabled={saving} onClick={() => onAction(offer, 'withdraw')}>Withdraw</button>}
      <button className="text-button" disabled={saving} onClick={() => onReport(offer)}>Report</button>
    </div>
  </article>
}

function ExchangeSide({ title, players, cash }: { title: string; players: TradeProposal['trade_players']; cash: number }) {
  return <div className="trading-exchange-side"><strong>{title}</strong>
    {players.map(player => <span key={player.id}>{player.player?.name || 'Player'} <small>({formatCurrency(player.original_purchase_price)} original)</small></span>)}
    {cash > 0 && <span className="trading-cash"><Coins size={13} />{formatCurrency(cash)}</span>}
  </div>
}

function TradeDraft({ roomData, authorizedTeamIds, countering, windowOpen, senderTeamId, receiverTeamId, senderPlayerIds, receiverPlayerIds, cashFromSender, cashFromReceiver, message, saving, onSenderTeam, onReceiverTeam, onSenderPlayers, onReceiverPlayers, onCashSender, onCashReceiver, onMessage, onClose, onSubmit }: {
  roomData: TradingRoomData
  authorizedTeamIds: string[]
  countering: TradeProposal | null
  windowOpen: boolean
  senderTeamId: string
  receiverTeamId: string
  senderPlayerIds: string[]
  receiverPlayerIds: string[]
  cashFromSender: string
  cashFromReceiver: string
  message: string
  saving: boolean
  onSenderTeam: (value: string) => void
  onReceiverTeam: (value: string) => void
  onSenderPlayers: (value: string[]) => void
  onReceiverPlayers: (value: string[]) => void
  onCashSender: (value: string) => void
  onCashReceiver: (value: string) => void
  onMessage: (value: string) => void
  onClose: () => void
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void
}) {
  const senderTeam = roomData.teams.find(team => team.id === senderTeamId)
  const receiverTeam = roomData.teams.find(team => team.id === receiverTeamId)
  const myTeams = roomData.teams.filter(team => authorizedTeamIds.includes(team.id))
  const senderPlayers = roomData.purchases.filter(purchase => purchase.team_id === senderTeamId)
  const receiverPlayers = roomData.purchases.filter(purchase => purchase.team_id === receiverTeamId)
  const setSelected = (current: string[], id: string, setter: (value: string[]) => void) => setter(current.includes(id) ? current.filter(item => item !== id) : [...current, id])
  return <div className="trading-modal-backdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="trading-modal" role="dialog" aria-modal="true" aria-labelledby="trading-draft-title">
      <header><div><span className="eyebrow">{countering ? 'COUNTEROFFER' : 'NEW PROPOSAL'}</span><h2 id="trading-draft-title">{countering ? 'Counter this trade' : 'Build a trade'}</h2></div><button type="button" className="trading-close" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
      <form onSubmit={onSubmit}>
        <div className="trading-draft-teams">
          <label><span>Your team</span><select value={senderTeamId} disabled={Boolean(countering)} onChange={event => onSenderTeam(event.target.value)}>{myTeams.map(team => <option key={team.id} value={team.id}>{team.team_name}</option>)}</select></label>
          <label><span>Trade with</span><select value={receiverTeamId} disabled={Boolean(countering)} onChange={event => { onReceiverTeam(event.target.value); onReceiverPlayers([]) }}><option value="">Choose team…</option>{roomData.teams.filter(team => !authorizedTeamIds.includes(team.id)).map(team => <option value={team.id} key={team.id}>{team.team_name}</option>)}</select></label>
        </div>
        <div className="trading-draft-sides">
          <PlayerPicker title={`${senderTeam?.team_name || 'Your team'} gives`} purchases={senderPlayers} selected={senderPlayerIds} onToggle={id => setSelected(senderPlayerIds, id, onSenderPlayers)} />
          <PlayerPicker title={`${receiverTeam?.team_name || 'Other team'} gives`} purchases={receiverPlayers} selected={receiverPlayerIds} onToggle={id => setSelected(receiverPlayerIds, id, onReceiverPlayers)} />
        </div>
        <div className="trading-draft-cash">
          <label><span>Cash you give (₹)</span><input type="number" min="0" step="1" value={cashFromSender} onChange={event => onCashSender(event.target.value)} /></label>
          <label><span>Cash you receive (₹)</span><input type="number" min="0" step="1" value={cashFromReceiver} onChange={event => onCashReceiver(event.target.value)} /></label>
        </div>
        <label className="trading-draft-message"><span>Message (optional)</span><textarea rows={2} maxLength={500} value={message} onChange={event => onMessage(event.target.value)} placeholder="Add a note about your proposal" /></label>
        <div className="trading-draft-summary"><ArrowLeftRight size={15} /><span>{senderPlayerIds.length} player(s) + {formatCurrency(Number(cashFromSender) || 0)} for {receiverPlayerIds.length} player(s) + {formatCurrency(Number(cashFromReceiver) || 0)}</span></div>
        <footer><button type="button" className="button button-secondary" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={saving || !windowOpen || !senderTeam || !receiverTeam || !senderPlayerIds.length || !receiverPlayerIds.length}><Send size={14} />{countering ? 'Send counteroffer' : 'Send offer'}</button></footer>
        {!windowOpen && <small className="trading-muted">The host must open the trading window before sending offers.</small>}
      </form>
    </section>
  </div>
}

function PlayerPicker({ title, purchases, selected, onToggle }: { title: string; purchases: TradePurchase[]; selected: string[]; onToggle: (id: string) => void }) {
  return <fieldset className="trading-player-picker"><legend>{title} <small>{selected.length} selected</small></legend>
    {purchases.length ? purchases.map(purchase => <label key={purchase.id}><input type="checkbox" checked={selected.includes(purchase.player_id)} onChange={() => onToggle(purchase.player_id)} /><span>{purchase.player?.name || 'Player'}</span><small>{formatCurrency(purchase.purchase_price)}</small></label>)
      : <p className="trading-muted">No players in this squad.</p>}
  </fieldset>
}

function ConfirmationDialog({ offer, roomData, saving, onClose, onConfirm }: { offer: TradeProposal; roomData: TradingRoomData; saving: boolean; onClose: () => void; onConfirm: () => void }) {
  const senderBudget = roomData.budgets.find(budget => budget.team_id === offer.sender_team_id)
  const receiverBudget = roomData.budgets.find(budget => budget.team_id === offer.receiver_team_id)
  const net = offer.cash_from_receiver - offer.cash_from_sender
  const senderRemaining = senderBudget ? senderBudget.initial_purse - senderBudget.spent + senderBudget.trade_cash_balance : 0
  const receiverRemaining = receiverBudget ? receiverBudget.initial_purse - receiverBudget.spent + receiverBudget.trade_cash_balance : 0
  const gives = (direction: TradeProposal['trade_players'][number]['direction']) => offer.trade_players.filter(player => player.direction === direction)
  return <div className="trading-modal-backdrop" role="presentation">
    <section className="trading-modal trading-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="trading-confirm-title">
      <header><div><span className="eyebrow">FINAL REVIEW</span><h2 id="trading-confirm-title">Confirm this trade</h2></div><button type="button" className="trading-close" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
      <p className="trading-confirm-intro">This will immediately transfer the players and update both team purses. The server will re-check ownership, budgets and squad limits.</p>
      <div className="trading-confirm-exchange">
        <ExchangeSide title={`${offer.sender_team?.team_name || 'Sending team'} gives`} players={gives('sender_offers')} cash={offer.cash_from_sender} />
        <ArrowRight size={18} />
        <ExchangeSide title={`${offer.receiver_team?.team_name || 'Receiving team'} gives`} players={gives('receiver_offers')} cash={offer.cash_from_receiver} />
      </div>
      <div className="trading-budget-preview">
        <p><strong>{offer.sender_team?.team_name}</strong><span>{formatCurrency(senderRemaining)} → {formatCurrency(senderRemaining + net)}</span></p>
        <p><strong>{offer.receiver_team?.team_name}</strong><span>{formatCurrency(receiverRemaining)} → {formatCurrency(receiverRemaining - net)}</span></p>
      </div>
      <footer><button type="button" className="button button-secondary" onClick={onClose}>Back to offer</button><button type="button" className="button button-primary" disabled={saving} onClick={onConfirm}><Check size={14} />Confirm trade</button></footer>
    </section>
  </div>
}

function offerLabel(offer: TradeProposal) {
  const left = offer.trade_players.filter(player => player.direction === 'sender_offers').map(player => player.player?.name || 'Player').join(', ')
  const right = offer.trade_players.filter(player => player.direction === 'receiver_offers').map(player => player.player?.name || 'Player').join(', ')
  return `${offer.sender_team?.team_name || 'Team'} offers ${left || 'players'} for ${right || 'players'} from ${offer.receiver_team?.team_name || 'Team'}`
}

function statusLabel(status: TradeProposal['status']) {
  return ({ pending: 'Pending', countered: 'Countered', accepted: 'Completed', rejected: 'Rejected', withdrawn: 'Withdrawn', expired: 'Expired', cancelled: 'Cancelled' })[status]
}

function teamName(data: TradingRoomData, teamId: string) {
  return data.teams.find(team => team.id === teamId)?.team_name || 'Team'
}

function activityLabel(action: string) {
  const labels: Record<string, string> = {
    window_opened: 'Trading window opened',
    window_closed: 'Trading window closed',
    proposal_created: 'Trade proposal sent',
    counteroffer_created: 'Counteroffer sent',
    proposal_withdrawn: 'Trade proposal withdrawn',
    proposal_rejected: 'Trade proposal rejected',
    proposal_expired: 'Trade proposal expired',
    trade_completed: 'Trade completed',
    message_sent: 'Negotiation message sent',
  }
  return labels[action] || 'Trading activity'
}

function formatRemaining(milliseconds: number) {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return hours > 0
    ? `${hours}h ${minutes}m`
    : `${minutes}:${seconds.toString().padStart(2, '0')}`
}
