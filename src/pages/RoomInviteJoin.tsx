import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, DoorOpen } from 'lucide-react'
import { Alert, Button } from '../components/UI'
import { PageLoading } from '../components/Layout'
import { useAuth } from '../context/AuthContext'
import { readableError } from '../lib/utils'
import { joinRoom } from '../services/data'
import './Auction.css'

const pendingInviteKey = 'bidarena-room-invite'

export default function RoomInviteJoin() {
  const { code = '' } = useParams()
  const navigate = useNavigate()
  const { user, loading } = useAuth()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (loading) return
    if (!user) {
      try {
        window.sessionStorage.setItem(pendingInviteKey, code)
        navigate('/login', { replace: true })
      } catch {
        setError('This browser could not save the invitation. Sign in, then open the invite link again.')
      }
      return
    }

    let active = true
    void joinRoom(code).then(roomId => {
      if (!active) return
      window.sessionStorage.removeItem(pendingInviteKey)
      navigate(`/rooms/${roomId}`, { replace: true })
    }).catch(reason => {
      if (active) setError(readableError(reason))
    })
    return () => { active = false }
  }, [code, loading, user, navigate, attempt])

  if (loading || !error) {
    return <main className="invite-join-page"><PageLoading label={user ? 'Joining the auction room...' : 'Opening your room invitation...'} /></main>
  }

  return <main className="invite-join-page">
    <section className="panel invite-join-card">
      <span className="eyebrow">ROOM INVITATION</span>
      <h1>We couldn't join this room.</h1>
      <Alert>{error}</Alert>
      {user && <Button onClick={() => { setError(''); setAttempt(value => value + 1) }}><DoorOpen size={16} />Try invite again</Button>}
      <Link className="back-link" to="/rooms/join"><ArrowLeft size={15} />Enter a room code instead</Link>
    </section>
  </main>
}
