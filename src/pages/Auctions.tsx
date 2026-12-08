import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, ArrowUpRight, DoorOpen, Plus, Trophy } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { PageLoading } from '../components/Layout'
import { Alert } from '../components/UI'
import { getDashboardData } from '../services/data'
import type { AuctionRoom } from '../types'

export default function Auctions() {
  const { user } = useAuth()
  const [rooms, setRooms] = useState<AuctionRoom[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!user) return
    try {
      const data = await getDashboardData(user.id)
      setRooms([...data.rooms].sort((a, b) => {
        if (a.status === b.status) return Date.parse(b.created_at) - Date.parse(a.created_at)
        if (a.status === 'live') return -1
        if (b.status === 'live') return 1
        return Date.parse(b.created_at) - Date.parse(a.created_at)
      }))
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load your auctions.')
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => { void load() }, [load])
  const retry = () => { setLoading(true); void load() }

  if (loading) return <PageLoading label="Loading your auctions..." />

  return (
    <div className="page-stack content-page">
      <header className="page-heading">
        <span className="eyebrow">YOUR ARENAS</span>
        <h1>Auction <span>rooms.</span></h1>
        <p>See your rooms and jump back into auctions that are live now.</p>
      </header>

      <div className="page-actions">
        <Link className="button button-primary" to="/rooms/create"><Plus size={16} />Create a room</Link>
        <Link className="button button-secondary" to="/rooms/join"><DoorOpen size={16} />Join with a code</Link>
      </div>

      {error && <Alert>{error}<button className="text-button" onClick={retry}>Try again</button></Alert>}

      <section className="content-section">
        <div className="section-title">
          <div><span className="eyebrow">AUCTION DETAILS</span><h2>All rooms</h2></div>
          <span className="count-badge">{rooms.length} {rooms.length === 1 ? 'room' : 'rooms'}</span>
        </div>
        {rooms.length === 0
          ? <div className="empty-state dashboard-empty-state">
            <span className="empty-icon"><DoorOpen size={25} /></span>
            <div><strong>No auction rooms yet</strong><p>Create a room or join a friend's room with an invite code.</p></div>
            <Link className="button button-secondary button-small" to="/rooms/create">Get started<ArrowRight size={15} /></Link>
          </div>
          : <div className="room-list">{rooms.map(room => <AuctionCard key={room.id} room={room} isHost={room.host_id === user?.id} />)}</div>}
      </section>
    </div>
  )
}

function AuctionCard({ room, isHost }: { room: AuctionRoom; isHost: boolean }) {
  const status = { waiting: 'Waiting', live: 'Live', completed: 'Completed' }[room.status]
  return (
    <Link className={`room-card ${room.status === 'live' ? 'room-card-live' : ''}`} to={room.status === 'live' ? `/rooms/${room.id}/auction` : `/rooms/${room.id}`}>
      <span className="room-card-emblem"><Trophy size={20} /></span>
      <span className="room-info">
        <strong>{room.room_name}</strong>
        <span>{room.match_format}<i />Hosted by {isHost ? 'you' : room.host?.full_name || 'a player'}{room.status === 'live' && <><i />Open live auction</>}</span>
      </span>
      <span className="room-code-block"><small>ROOM CODE</small><strong>{room.room_code}</strong></span>
      <span className={`status-pill status-${room.status}`}><i />{status}</span>
      <ArrowUpRight size={17} className="room-arrow" />
    </Link>
  )
}
