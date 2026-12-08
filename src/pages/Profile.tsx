import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, CalendarDays, Camera, Check, LogOut, Save, Shield, UserRound } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { updateProfile, uploadImage } from '../services/data'
import { validateUsername } from '../lib/utils'
import { Avatar } from '../components/Layout'
import { Alert, Button, Input } from '../components/UI'

export default function Profile() {
  const { user, profile, refreshProfile, signOut, teamIdentityAvailable } = useAuth()
  const [name, setName] = useState(profile?.full_name || '')
  const [username, setUsername] = useState(profile?.username || '')
  const [avatar, setAvatar] = useState(profile?.avatar_url || '')
  const [teamName, setTeamName] = useState(profile?.team_name || '')
  const [teamProfile, setTeamProfile] = useState(profile?.team_profile_url || '')
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [teamFile, setTeamFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  useEffect(() => {
    setName(profile?.full_name || '')
    setUsername(profile?.username || '')
    setAvatar(profile?.avatar_url || '')
    setTeamName(profile?.team_name || '')
    setTeamProfile(profile?.team_profile_url || '')
  }, [profile])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setSuccess('')
    try {
      if (!user) throw new Error('You must be signed in to edit your profile.')
      if (username && !validateUsername(username)) {
        throw new Error('Username must be 3-24 characters: letters, numbers, and underscores only.')
      }

      let avatarUrl = avatar || null
      let teamProfileUrl = teamProfile || null
      if (avatarFile) avatarUrl = await uploadImage('avatars', user.id, avatarFile)
      if (teamFile) teamProfileUrl = await uploadImage('team-logos', user.id, teamFile)

      await updateProfile(user.id, {
        full_name: name.trim(),
        username: username.trim().toLowerCase() || null,
        avatar_url: avatarUrl,
        ...(teamIdentityAvailable ? { team_name: teamName.trim(), team_profile_url: teamProfileUrl } : {}),
      })
      await refreshProfile()
      setAvatarFile(null)
      setTeamFile(null)
      setSuccess(teamIdentityAvailable ? 'Your profile and team identity have been saved.' : 'Your player profile has been saved.')
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Unable to update your profile.'
      setError(message.includes('profiles_username') || (message.includes('username') && message.includes('duplicate'))
        ? 'That username is already taken. Try another one.'
        : message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="narrow-page profile-page">
      <Link className="back-link" to="/dashboard"><ArrowLeft size={15} /> Back to home</Link>
      <div className="page-heading">
        <span className="eyebrow">YOUR ACCOUNT</span>
        <h1>Profile <span>&amp; team.</span></h1>
        <p>Update your player details and reusable team identity for future auctions.</p>
      </div>

      <form className="profile-form" onSubmit={submit}>
        <section className="panel profile-panel">
          <div className="profile-section-heading">
            <UserRound size={18} />
            <div><h2>Player profile</h2><p>Your details and profile picture.</p></div>
          </div>
          <div className="profile-hero">
            <div className="profile-avatar-wrap">
              <Avatar name={name || 'Player'} url={avatar} size="large" />
              <label className="avatar-upload" title="Change profile picture">
                <Camera size={15} />
                <input type="file" accept="image/*" aria-label="Upload profile picture" onChange={event => {
                  const file = event.target.files?.[0] || null
                  setAvatarFile(file)
                  if (file) setAvatar(URL.createObjectURL(file))
                }} />
              </label>
            </div>
            <div><h2>{name || 'Your name'}</h2><p>{user?.email}</p></div>
          </div>
          <div className="form-stack">
            <Input label="Full name" value={name} onChange={event => setName(event.target.value)} required maxLength={80} placeholder="Your full name" />
            <Input label="Username" value={username} onChange={event => setUsername(event.target.value.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 24))} minLength={3} maxLength={24} placeholder="your_username" hint="3-24 characters. Letters, numbers and underscores only; must be unique." />
            <div className="readonly-field"><span><UserRound size={15} /> Email address</span><strong>{user?.email || '—'}</strong></div>
            <div className="readonly-field"><span><CalendarDays size={15} /> Member since</span><strong>{user?.created_at ? new Date(user.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '—'}</strong></div>
          </div>
        </section>

        {teamIdentityAvailable
          ? <section className="panel profile-panel team-identity-panel">
          <div className="profile-section-heading">
            <Shield size={18} />
            <div><h2>Reusable team identity</h2><p>Pre-fills your team name and badge when you create a team in an auction.</p></div>
          </div>
          <div className="team-identity-editor">
            <div className="team-profile-preview">
              {teamProfile
                ? <img src={teamProfile} alt="Team badge preview" />
                : <Shield size={28} />}
              <label className="team-profile-upload" title="Upload team badge">
                <Camera size={14} />
                <input type="file" accept="image/*" aria-label="Upload team badge" onChange={event => {
                  const file = event.target.files?.[0] || null
                  setTeamFile(file)
                  if (file) setTeamProfile(URL.createObjectURL(file))
                }} />
              </label>
            </div>
            <div className="team-identity-fields">
              <Input label="Team name" value={teamName} onChange={event => setTeamName(event.target.value)} maxLength={50} placeholder="e.g. Coastal Strikers" hint="Optional. You can still choose a different name for each auction." />
              <span className="field-hint">Team badge: PNG, JPG or WebP, up to 5 MB.</span>
            </div>
          </div>
          </section>
          : <Alert tone="info">Run the <code>202612060002_profile_team_identity.sql</code> migration in Supabase to enable your reusable team name and badge.</Alert>}

        {error && <Alert>{error}</Alert>}
        {success && <Alert tone="success"><Check size={15} />{success}</Alert>}
        <Button type="submit" loading={busy} className="button-full"><Save size={16} /> Save changes</Button>
      </form>

      <Button variant="quiet" className="signout-button" onClick={async () => {
        try {
          await signOut()
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Unable to sign out.')
        }
      }}><LogOut size={16} /> Sign out of BidArena</Button>
    </div>
  )
}
