import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Radio, Settings2 } from 'lucide-react'
import { Alert } from '../components/UI'
import { useAuth } from '../context/AuthContext'
import { readableError } from '../lib/utils'
import { getRoomDetails } from '../services/data'
import type { AuctionRoom } from '../types'
import RoomLobby from './RoomLobby'
import './Auction.css'

export default function RoomLobbyRoute() {
  const { id = '' } = useParams()
  const { user } = useAuth()
  const [room, setRoom] = useState<AuctionRoom | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void getRoomDetails(id).then(({ room: value }) => {
      if (active) setRoom(value)
    }).catch(reason => {
      if (active) setError(readableError(reason))
    })
    return () => { active = false }
  }, [id])

  const isHost = room?.host_id === user?.id
  const target = room?.status === 'waiting' && isHost
    ? `/rooms/${id}/auction-setup`
    : room?.status === 'completed'
      ? `/rooms/${id}/auction`
      : `/rooms/${id}/auction`
  const label = room?.status === 'waiting' && isHost
    ? 'Manage auction player pool'
    : room?.status === 'live'
      ? 'Open live auction'
      : room?.status === 'completed'
        ? 'Review completed auction'
        : ''
  return <div className="room-lobby-route">
    <div className="room-lobby-toolbar">
      <Link className="room-dashboard-back button button-secondary" to="/dashboard"><ArrowLeft size={16} />Back to dashboard</Link>
      {label && <Link className="button button-primary room-auction-action" to={target}>
        {room?.status === 'waiting' ? <Settings2 size={16} /> : <Radio size={16} />}{label}<ArrowRight size={15} />
      </Link>}
    </div>
    {error && <div className="room-auction-entry-error"><Alert>{error}</Alert></div>}
    <RoomLobby />
  </div>
}
