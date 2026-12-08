import { useEffect, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowLeftRight, ArrowRight, ChartNoAxesColumnIncreasing, CheckCircle2, Crown, Eye, EyeOff, Gavel, LockKeyhole, Mail, Smartphone, Users } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { ADMIN_EMAIL, checkAdminAccess } from '../services/admin'
import { Alert, Button } from '../components/UI'
import './AuthPage.css'

type AuthMode = 'login' | 'signup' | 'forgot' | 'update'
type AuthStep = 'credentials' | 'verify-signup' | 'verify-recovery' | 'new-password' | 'complete'
const RESEND_COOLDOWN_SECONDS = 60

export function AuthPage({ mode }: { mode: AuthMode }) {
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [resendSeconds, setResendSeconds] = useState(0)
  const [step, setStep] = useState<AuthStep>('credentials')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const nav = useNavigate()
  const loc = useLocation()
  const next = (loc.state as { from?: string } | null)?.from || '/dashboard'
  const isCodeStep = step === 'verify-signup' || step === 'verify-recovery'
  const needsPassword = (mode === 'login' || mode === 'signup' || mode === 'update') && step === 'credentials'
    || mode === 'forgot' && step === 'new-password'

  useEffect(() => {
    if (resendSeconds === 0) return
    const timer = window.setTimeout(() => {
      setResendSeconds(seconds => Math.max(0, seconds - 1))
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [resendSeconds])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccess('')
    setBusy(true)
    try {
      if (!supabase) throw new Error('Supabase is not configured. Add the environment variables to enable authentication.')

      if (mode === 'signup' && step === 'credentials') {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: name.trim() },
            emailRedirectTo: `${window.location.origin}/dashboard`,
          },
        })
        if (error) throw error
        if (data.session) {
          nav('/dashboard', { replace: true })
        } else {
          setStep('verify-signup')
          setResendSeconds(RESEND_COOLDOWN_SECONDS)
          setSuccess(`Check ${email.trim()} for a confirmation code or link. Enter the code below, or open the link from the email to continue.`)
        }
      } else if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw error
        if (email.trim().toLowerCase() === ADMIN_EMAIL) {
          let isAdmin: boolean
          try {
            isAdmin = await checkAdminAccess()
          } catch (reason) {
            const { error: signOutError } = await supabase.auth.signOut()
            if (signOutError) throw signOutError
            throw new Error(`Admin access could not be verified. Apply the secure admin dashboard migration in Supabase, then try again. ${reason instanceof Error ? reason.message : ''}`.trim())
          }
          if (!isAdmin) {
            const { error: signOutError } = await supabase.auth.signOut()
            if (signOutError) throw signOutError
            throw new Error('This account is not authorized for the administrator dashboard. Confirm its email and apply the admin migration in Supabase.')
          }
          nav('/admin/dashboard', { replace: true })
        } else {
          nav(next, { replace: true })
        }
      } else if (mode === 'forgot' && step === 'credentials') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/update-password`,
        })
        if (error) throw error
        setStep('verify-recovery')
        setResendSeconds(RESEND_COOLDOWN_SECONDS)
        setSuccess('If an account exists for this email, check your inbox for a recovery code or link. Enter a code below, or open the link to set a new password.')
      } else if (isCodeStep) {
        const type = step === 'verify-signup' ? 'signup' : 'recovery'
        const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code, type })
        if (error) throw error
        if (type === 'signup') {
          nav('/dashboard', { replace: true })
        } else {
          setCode('')
          setPassword('')
          setStep('new-password')
          setSuccess('')
        }
      } else if (mode === 'forgot' && step === 'new-password') {
        const { error } = await supabase.auth.updateUser({ password })
        if (error) throw error
        setStep('complete')
        setSuccess('Your password has been updated.')
      } else if (mode === 'update') {
        const { error } = await supabase.auth.updateUser({ password })
        if (error) throw error
        setSuccess('Your password has been updated. You can now sign in with your new password.')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to complete that request.')
    } finally {
      setBusy(false)
    }
  }

  const resendCode = async () => {
    setError('')
    setSuccess('')
    setBusy(true)
    try {
      if (!supabase) throw new Error('Supabase is not configured.')
      if (step === 'verify-signup') {
        const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim() })
        if (error) throw error
      } else if (step === 'verify-recovery') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/update-password`,
        })
        if (error) throw error
      }
      setResendSeconds(RESEND_COOLDOWN_SECONDS)
      setSuccess(`${step === 'verify-signup' ? 'A new confirmation email' : 'A new recovery email'} has been sent to ${email.trim()}. Use its code here, or open its link to continue.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to resend the code.')
    } finally {
      setBusy(false)
    }
  }

  const google = async () => {
    setError('')
    setBusy(true)
    try {
      if (!supabase) throw new Error('Supabase is not configured.')
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}/dashboard` },
      })
      if (error) throw error
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Google sign-in is unavailable.')
      setBusy(false)
    }
  }

  const titles: Record<AuthMode, [string, string]> = {
    login: ['Welcome back', 'Your next great squad starts here.'],
    signup: ['Join the arena', 'Create your account and bring your cricket circle together.'],
    forgot: ['Reset password', 'We will send a 6-digit verification code to your email.'],
    update: ['Set a new password', 'Choose a strong password for your BidArena account.'],
  }
  let [title, subtitle] = titles[mode]
  if (step === 'verify-signup') {
    title = 'Verify your email'
    subtitle = 'Enter the 6-digit code from your email, or open its confirmation link to finish creating your account.'
  } else if (step === 'verify-recovery') {
    title = 'Verify your reset code'
    subtitle = 'Enter the 6-digit code from your email, or open its recovery link to set a new password.'
  } else if (step === 'new-password') {
    title = 'Choose a new password'
    subtitle = 'Your email is verified. Set a new password for your account.'
  } else if (step === 'complete') {
    title = 'Password updated'
    subtitle = 'Your account is ready for you.'
  }

  return (
    <div className={`auth-page auth-page-${mode}`}>
      <header className="auth-header">
        <Link className="brand auth-brand" to="/login">
          <img className="brand-image" src="/images/bidarena-logo.png" alt="BidArena logo" />
        </Link>
        <div className="auth-header-action">
          {mode === 'signup' ? <>Already a member? <Link to="/login">Sign in <ArrowRight size={14} /></Link></> : <>Not a member? <Link to="/signup">Sign Up <ArrowRight size={14} /></Link></>}
        </div>
      </header>
      <div className="auth-grid">
        <section className="auth-story">
          <span className="auth-live-badge"><span className="live-dot" /> LIVE SPORTS AUCTION PLATFORM</span>
          <h1>Build Your Squad.<br /><span>Own The Arena.</span></h1>
          <p>Join auctions, build powerful teams,<br className="auth-desktop-break" /> and compete with the best.</p>
          <div className="auth-feature-row">
            <div><Gavel /><span>Live<br />Auctions</span></div>
            <div><Users /><span>Build<br />Teams</span></div>
            <div><ArrowLeftRight /><span>Trade<br />Players</span></div>
            <div><ChartNoAxesColumnIncreasing /><span>AI Team<br />Analysis</span></div>
          </div>
          <div className="auth-stadium-art" aria-hidden="true"><div className="stadium-lights" /><div className="stadium-field" /></div>
        </section>

        <section className="auth-card">
          <div className="auth-card-top">
            <span className="auth-icon"><Crown size={21} /></span>
            <span className="eyebrow">{mode === 'signup' ? 'CREATE YOUR ACCOUNT' : mode === 'login' ? 'WELCOME BACK' : 'ACCOUNT RECOVERY'}</span>
            <h2>{title}</h2>
            <p>{mode === 'login' ? 'Sign in to continue your BidArena journey' : subtitle}</p>
          </div>

          {step !== 'complete' && (
            <form onSubmit={submit} className="form-stack">
              {mode === 'signup' && step === 'credentials' && (
                <AuthField icon={<Users />} label="Full name" autoComplete="name" value={name} onChange={e => setName(e.target.value)} required maxLength={80} placeholder="Your full name" />
              )}
              {mode !== 'update' && (step === 'credentials' || isCodeStep) && (
                <AuthField icon={<Mail />}
                  label="Email address"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  required
                  readOnly={isCodeStep}
                  placeholder="you@example.com"
                />
              )}
              {isCodeStep && (
                <AuthField icon={<Smartphone />}
                  label="6-digit verification code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={e => setCode(e.currentTarget.value.replace(/\D/g, '').slice(0, 6))}
                  required
                  minLength={6}
                  maxLength={6}
                  pattern="[0-9]{6}"
                  placeholder="000000"
                  aria-describedby="otp-help"
                />
              )}
              {isCodeStep && <span id="otp-help" className="field-hint">If the email contains a link instead, open it in this browser. Check your spam folder if needed.</span>}
              {needsPassword && (
                <label className="field">
                  <span className="auth-field-label"><LockKeyhole />{mode === 'login' ? 'Password' : step === 'new-password' ? 'New password' : 'Password'}</span>
                  <span className="password-wrap">
                    <input
                      className="input"
                      type={show ? 'text' : 'password'}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      required
                      minLength={8}
                      placeholder={mode === 'login' ? 'Enter your password' : 'At least 8 characters'}
                    />
                    <button type="button" className="password-toggle" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>
                      {show ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </span>
                  {(mode === 'signup' || step === 'new-password') && <span className="field-hint">Use at least 8 characters.</span>}
                </label>
              )}
              {error && <Alert>{error}</Alert>}
              {success && <Alert tone="success"><CheckCircle2 size={16} />{success}</Alert>}
              {mode === 'login' && step === 'credentials' && (
                <div className="auth-options">
                  <label><input type="checkbox" checked readOnly /> <span>Remember me</span></label>
                  <Link to="/forgot-password">Forgot password?</Link>
                </div>
              )}
              <Button type="submit" loading={busy} className="button-full auth-submit">
                {mode === 'login' ? 'Sign In'
                  : mode === 'signup' ? step === 'verify-signup' ? 'Verify email' : 'Create account'
                    : mode === 'forgot' ? step === 'credentials' ? 'Send reset code' : step === 'verify-recovery' ? 'Verify code' : 'Update password'
                      : 'Update password'}
                <ArrowRight size={17} />
              </Button>
            </form>
          )}

          {step === 'complete' && (
            <>
              {success && <Alert tone="success"><CheckCircle2 size={16} />{success}</Alert>}
              <Link className="button button-primary button-full" to="/dashboard">Continue to BidArena <ArrowRight size={17} /></Link>
            </>
          )}

          {isCodeStep && (
            <div className="auth-links">
              <div className="resend-code-control">
                <Button type="button" variant="quiet" onClick={resendCode} loading={busy} disabled={busy || resendSeconds > 0}>
                  {resendSeconds > 0
                    ? `Resend code in ${Math.floor(resendSeconds / 60)}:${String(resendSeconds % 60).padStart(2, '0')}`
                    : 'Resend 6-digit code'}
                </Button>
                {resendSeconds > 0 && <span role="timer" aria-live="polite">You can request another code in {resendSeconds} seconds.</span>}
              </div>
              <Link to={mode === 'signup' ? '/signup' : '/forgot-password'} onClick={() => { setStep('credentials'); setEmail(''); setCode(''); setError(''); setSuccess('') }}>
                <ArrowLeft size={14} /> Use a different email
              </Link>
            </div>
          )}
          {(mode === 'login' || mode === 'signup') && step === 'credentials' && (
            <>
              <div className="auth-divider"><span>or</span></div>
              <Button variant="secondary" className="button-full google-button" onClick={google} loading={busy}>
                <GoogleMark /> Continue with Google
              </Button>
            </>
          )}
          <div className="auth-links">
            {mode === 'login' && step === 'credentials' && <span>Don’t have an account? <Link to="/signup">Create account <ArrowRight size={13} /></Link></span>}
            {mode === 'signup' && step === 'credentials' && <span>Already have an account? <Link to="/login">Sign in</Link></span>}
            {mode === 'forgot' && step === 'credentials' && <Link to="/login"><ArrowLeft size={14} /> Back to sign in</Link>}
            {mode === 'forgot' && step === 'new-password' && <Link to="/login"><ArrowLeft size={14} /> Cancel and sign in</Link>}
            {mode === 'update' && success && <Link to="/login">Go to sign in</Link>}
          </div>
        </section>
      </div>
      <p className="auth-legal">Build Your Squad. Own The Arena.</p>
    </div>
  )
}

type AuthFieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; icon: ReactNode }
function AuthField({ label, icon, ...props }: AuthFieldProps) {
  return (
    <label className="field auth-field">
      <span className="auth-field-label">{icon}{label}</span>
      <input className="input" {...props} />
    </label>
  )
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" width="17" height="17" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3A12 12 0 1 1 32 15.1l5.7-5.7A20 20 0 1 0 44 24c0-1.2-.1-2.4-.4-3.5Z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8A12 12 0 0 1 32 15.1l5.7-5.7a20 20 0 0 0-31.4 5.3Z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.4l-6.2-5.2A12 12 0 0 1 12.8 28l-6.5 5A20 20 0 0 0 24 44Z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3a12 12 0 0 1-4.1 5.4l6.2 5.2C41.2 35 44 29.8 44 24c0-1.2-.1-2.4-.4-3.5Z" />
    </svg>
  )
}
