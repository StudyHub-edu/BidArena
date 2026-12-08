import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { BookOpen, Check, CircleHelp, ClipboardList, Gavel, Lightbulb, Send, Shield, Zap } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { Alert, Button, Select } from '../components/UI'
import { submitFeedback, type FeedbackCategory } from '../services/data'
import { getMyFeedback, type AdminRecord } from '../services/admin'
import { readableError } from '../lib/utils'

const guides = [
  {
    icon: <BookOpen size={19} />,
    title: 'How to use BidArena',
    steps: [
      'Complete your player profile and optionally save a team name and badge.',
      'Create an auction room, or join another room with its invite code.',
      'In the room lobby, create your team and share the room code with participants.',
      'Find your rooms under Auctions and your room teams under Teams.',
    ],
  },
  {
    icon: <Shield size={19} />,
    title: 'Room rules',
    steps: [
      'A participant can create one team in each room.',
      'Room settings and team details can be changed while the room is waiting.',
      'Hosts can remove participants only while waiting; a participant with a team must have that team removed first.',
      'Bid only for your own team. Your purse must cover a bid and leave enough for the room’s minimum squad requirement.',
      'Keep invite codes within your intended group and treat other participants respectfully.',
    ],
  },
  {
    icon: <Gavel size={19} />,
    title: 'How to play an auction',
    steps: [
      'Join a room, create your team, and open the live auction when the host starts it.',
      'Review the player, starting price, current price, countdown, and your highlighted remaining purse.',
      'Select the bid button to bid for your team. Each accepted bid restarts the countdown; you cannot bid while your team is leading.',
      'If the countdown ends with a highest bid, that team buys the player and the price is deducted from its purse. With no bids, the player is unsold.',
      'The host can start the timer, pause or resume bidding, mark a no-bid player unsold, advance the player list, run an unsold round, or end the auction.',
    ],
  },
  {
    icon: <Zap size={19} />,
    title: '50% re-auction rule',
    steps: [
      'After the first auction rounds, if a team has fewer than 11 players, all players bought by that team are returned to the auction and the team is refunded.',
      'Each returned player’s original starting price is shown crossed out; the re-auction starts at 50% of that price.',
      'The team that originally bought a returned player cannot bid for that player again, but can continue watching. Other teams can bid normally.',
    ],
  },
]

export default function HelpSupport() {
  const { user } = useAuth()
  const [category, setCategory] = useState<FeedbackCategory>('suggestion')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [myFeedback, setMyFeedback] = useState<AdminRecord[]>([])
  const [feedbackError, setFeedbackError] = useState('')
  const [feedbackLoading, setFeedbackLoading] = useState(false)

  const loadMyFeedback = useCallback(async () => {
    if (!user) return
    setFeedbackLoading(true)
    try {
      setMyFeedback(await getMyFeedback(user.id))
      setFeedbackError('')
    } catch (reason) {
      setFeedbackError(readableError(reason))
    } finally {
      setFeedbackLoading(false)
    }
  }, [user])

  useEffect(() => { void loadMyFeedback() }, [loadMyFeedback])

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setSuccess('')
    if (!user) {
      setError('Sign in before sending feedback.')
      return
    }

    setBusy(true)
    try {
      await submitFeedback(user.id, category, message)
      setMessage('')
      setSuccess('Thanks for sharing this with us. Your feedback has been sent.')
      await loadMyFeedback()
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code === '42P01' || code === 'PGRST205') {
        setError('Feedback is not enabled yet. Apply the 202612060003_user_feedback.sql migration in Supabase, then try again.')
      } else {
        setError(e instanceof Error ? e.message : 'Unable to send your feedback. Please try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page-stack content-page help-page">
      <header className="page-heading">
        <span className="eyebrow">BIDARENA GUIDE</span>
        <h1>Help &amp; <span>support.</span></h1>
        <p>Quick instructions, room rules, and a direct way to share feedback with us.</p>
      </header>

      <div className="help-guide-grid">
        {guides.map(guide => (
          <section className="panel help-card" key={guide.title}>
            <div className="help-card-heading">
              <span className="help-card-icon">{guide.icon}</span>
              <h2>{guide.title}</h2>
            </div>
            <ol>
              {guide.steps.map(step => <li key={step}>{step}</li>)}
            </ol>
          </section>
        ))}
      </div>

      <section className="panel feedback-panel">
        <div className="help-card-heading">
          <span className="help-card-icon"><Lightbulb size={19} /></span>
          <div><h2>Send us feedback</h2><p>Share a review, report a problem, or suggest a change.</p></div>
        </div>
        <form className="form-stack feedback-form" onSubmit={send}>
          <Select label="What would you like to send?" value={category} onChange={event => setCategory(event.target.value as FeedbackCategory)}>
            <option value="suggestion">Suggestion or change request</option>
            <option value="review">Review</option>
            <option value="complaint">Complaint or problem</option>
          </Select>
          <label className="field">
            <span className="field-label">Your message</span>
            <textarea
              className="input feedback-textarea"
              value={message}
              onChange={event => setMessage(event.target.value)}
              required
              minLength={10}
              maxLength={2000}
              rows={5}
              placeholder="Tell us what happened or what you'd like to see..."
            />
            <span className="field-hint">{message.length}/2000 characters. Please do not include passwords or sign-in codes.</span>
          </label>
          {error && <Alert>{error}</Alert>}
          {success && <Alert tone="success"><Check size={15} />{success}</Alert>}
          <Button type="submit" loading={busy} disabled={message.trim().length < 10}>
            <Send size={15} />Send feedback
          </Button>
        </form>
      </section>

      {user && <section className="panel my-feedback-panel">
        <div className="help-card-heading"><span className="help-card-icon"><ClipboardList size={19} /></span><div><h2>Your feedback &amp; replies</h2><p>Replies from BidArena support appear here.</p></div></div>
        {feedbackError && <Alert>{feedbackError}<button type="button" className="text-button" onClick={() => void loadMyFeedback()}>Retry</button></Alert>}
        {feedbackLoading && myFeedback.length === 0
          ? <p className="my-feedback-empty">Loading your feedback…</p>
          : myFeedback.length === 0
            ? <p className="my-feedback-empty">You haven’t sent feedback yet.</p>
            : <div className="my-feedback-list">{myFeedback.map(item => <article key={String(item.id)}>
              <header><strong>{String(item.category)}</strong><span className={`my-feedback-status is-${String(item.status || 'open')}`}>{String(item.status || 'open')}</span><time>{new Date(String(item.created_at)).toLocaleString()}</time></header>
              <p>{String(item.message)}</p>
              {typeof item.admin_reply === 'string' && item.admin_reply.length > 0 && <div className="my-feedback-reply"><strong>BidArena support</strong><p>{item.admin_reply}</p>{typeof item.replied_at === 'string' && <time>{new Date(item.replied_at).toLocaleString()}</time>}</div>}
            </article>)}</div>}
      </section>}

      <div className="help-footer-note"><CircleHelp size={15} /><span>Feedback is linked to your account so we can review it. Please avoid sharing sensitive information.</span><ClipboardList size={15} /></div>
    </div>
  )
}
