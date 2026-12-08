import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, ArrowUpRight, Shield } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { PageLoading } from '../components/Layout'
import { Alert } from '../components/UI'
import { getDashboardData } from '../services/data'
import type { Team } from '../types'

export default function Teams() {
  const { user } = useAuth()
  const [teams, setTeams] = useState<Team[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!user) return
    try {
      const data = await getDashboardData(user.id)
      setTeams(data.teams)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load your teams.')
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => { void load() }, [load])
  const retry = () => { setLoading(true); void load() }

  if (loading) return <PageLoading label="Loading your teams..." />

  return (
    <div className="page-stack content-page">
      <header className="page-heading">
        <span className="eyebrow">YOUR FRANCHISES</span>
        <h1>My <span>teams.</span></h1>
        <p>Team badges, names, and the auction rooms they belong to.</p>
      </header>

      {error && <Alert>{error}<button className="text-button" onClick={retry}>Try again</button></Alert>}

      <section className="content-section">
        <div className="section-title">
          <div><span className="eyebrow">TEAM DETAILS</span><h2>All teams</h2></div>
          <span className="count-badge">{teams.length} {teams.length === 1 ? 'team' : 'teams'}</span>
        </div>
        {teams.length === 0
          ? <div className="empty-state dashboard-empty-state">
            <span className="empty-icon"><Shield size={25} /></span>
            <div><strong>Your team story starts here</strong><p>Set up your reusable team identity in Profile, then create a team when you join an auction room.</p></div>
            <Link className="button button-secondary button-small" to="/profile">Set up profile<ArrowRight size={15} /></Link>
          </div>
          : <div className="team-grid">{teams.map(team => <TeamCard key={team.id} team={team} />)}</div>}
      </section>
    </div>
  )
}

function TeamCard({ team }: { team: Team }) {
  return (
    <Link className="team-card" to={`/rooms/${team.room_id}`}>
      <span className="team-logo">{team.logo_url ? <img src={team.logo_url} alt="" /> : <Shield size={23} />}</span>
      <span className="team-card-main">
        <strong>{team.team_name}</strong>
        <small>{team.room?.room_name || 'Auction room'} · Owned by you</small>
      </span>
      <span className="team-room-link">View room<ArrowUpRight size={16} /></span>
    </Link>
  )
}
