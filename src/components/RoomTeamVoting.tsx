import { useCallback, useEffect, useState } from 'react'
import { Check, RefreshCw, Shield, Trophy, UsersRound } from 'lucide-react'
import { Alert, Button } from './UI'
import { readableError } from '../lib/utils'
import { canVoteForRoomTeams, castRoomTeamVote, loadRoomTeamVotes } from '../services/playingXI'
import type { RoomTeamVote } from '../types/playingXI'
import './RoomTeamVoting.css'

export default function RoomTeamVoting({ roomId }: { roomId: string }) {
  const [votes, setVotes] = useState<RoomTeamVote[]>([])
  const [loading, setLoading] = useState(true)
  const [votingTeamId, setVotingTeamId] = useState('')
  const [error, setError] = useState('')
  const [eligible, setEligible] = useState<boolean | null>(null)

  const refresh = useCallback(async () => {
    try {
      const canVote = await canVoteForRoomTeams(roomId)
      setEligible(canVote)
      if (!canVote) {
        setVotes([])
        setError('')
        return
      }
      setVotes(await loadRoomTeamVotes(roomId))
      setError('')
    } catch (reason) {
      setEligible(null)
      setError(readableError(reason))
    } finally {
      setLoading(false)
    }
  }, [roomId])

  useEffect(() => {
    void refresh()
    const interval = window.setInterval(() => void refresh(), 12000)
    return () => window.clearInterval(interval)
  }, [refresh])

  const vote = async (teamId: string) => {
    setVotingTeamId(teamId)
    setError('')
    try {
      await castRoomTeamVote(roomId, teamId)
      await refresh()
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setVotingTeamId('')
    }
  }

  const currentVote = votes.find(item => item.my_vote)
  const totalVotes = votes.reduce((sum, item) => sum + Number(item.vote_count), 0)

  if (eligible === false) return null
  if (eligible === null && !error) return null
  if (eligible === null) {
    return <section className="panel room-team-voting"><Alert>{error}<button type="button" className="text-button" onClick={() => { setLoading(true); void refresh() }}>Retry</button></Alert></section>
  }

  return (
    <section className="panel room-team-voting">
      <header className="room-team-voting-heading">
        <div>
          <span className="eyebrow">AUCTION PARTICIPANT VOTE</span>
          <h2><Trophy size={18} /> Vote for the best team</h2>
          <p>Vote after your team’s Playing XI is submitted with a captain and wicketkeeper. You can change your vote anytime.</p>
        </div>
        <button type="button" className="room-team-voting-refresh" onClick={() => void refresh()} aria-label="Refresh team votes" title="Refresh team votes">
          <RefreshCw size={17} />
        </button>
      </header>
      {error && <Alert>{error}<button type="button" className="text-button" onClick={() => { setLoading(true); void refresh() }}>Retry</button></Alert>}
      {currentVote && <p className="room-team-voting-confirmation"><Check size={14} /> Your vote: <strong>{currentVote.team_name}</strong></p>}
      {loading && votes.length === 0
        ? <p className="room-team-voting-message">Loading auction teams…</p>
        : votes.length === 0
          ? <div className="room-team-voting-empty"><UsersRound size={20} /><strong>No teams have joined this auction yet.</strong></div>
          : <div className="room-team-voting-list">{votes.map(item => (
            <article className={`room-team-voting-row${item.my_vote ? ' is-my-vote' : ''}`} key={item.team_id}>
              <span className="room-team-voting-logo">{item.logo_url ? <img src={item.logo_url} alt="" /> : <Shield size={17} />}</span>
              <strong>{item.team_name}</strong>
              <span className="room-team-voting-count">{item.vote_count} {item.vote_count === 1 ? 'vote' : 'votes'}</span>
              <Button
                type="button"
                variant={item.my_vote ? 'secondary' : 'primary'}
                onClick={() => void vote(item.team_id)}
                loading={votingTeamId === item.team_id}
                disabled={Boolean(votingTeamId) || item.my_vote}
              >
                {item.my_vote ? 'Your vote' : 'Vote'}
              </Button>
            </article>
          ))}</div>}
      <small className="room-team-voting-total">{totalVotes} {totalVotes === 1 ? 'vote' : 'votes'} · identities are private</small>
    </section>
  )
}
