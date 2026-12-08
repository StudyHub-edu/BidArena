import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { jsonResponse } from '../_shared/livekit.ts'

const adminEmail = 'aayushfourth@gmail.com'
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const suspensionHours = new Set([1, 6, 12, 24, 72, 168, 720, 2160])

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return jsonResponse(request, {})
  if (request.method !== 'POST') return jsonResponse(request, { error: 'Method not allowed' }, 405)

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !anonKey || !serviceKey) throw new Error('Admin user management service configuration is incomplete.')

    const authorization = request.headers.get('authorization') ?? ''
    const accessToken = authorization.replace(/^Bearer\s+/i, '')
    if (!accessToken) return jsonResponse(request, { error: 'Sign in as an administrator' }, 401)

    const actor = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const { data: { user }, error: authError } = await actor.auth.getUser(accessToken)
    if (authError || !user) return jsonResponse(request, { error: 'Your session is invalid. Sign in again.' }, 401)
    if (user.email?.toLowerCase() !== adminEmail || !user.email_confirmed_at) {
      return jsonResponse(request, { error: 'Administrator access required' }, 403)
    }

    const { data: isAdmin, error: accessError } = await actor.rpc('is_bidarena_admin')
    if (accessError) throw new Error(`Unable to verify administrator access: ${accessError.message}`)
    if (isAdmin !== true) return jsonResponse(request, { error: 'Administrator access required' }, 403)

    const input: unknown = await request.json()
    if (!isObject(input) || typeof input.action !== 'string') {
      return jsonResponse(request, { error: 'Invalid user management request' }, 400)
    }
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    let targetId: string
    let auditAction: string
    let auditDetails: Record<string, unknown>

    if (input.action === 'create') {
      const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
      const password = typeof input.password === 'string' ? input.password : ''
      const fullName = typeof input.full_name === 'string' ? input.full_name.trim() : ''
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        || email.length > 254
        || password.length < 8
        || password.length > 128
        || fullName.length < 1
        || fullName.length > 80) {
        return jsonResponse(request, { error: 'Enter a valid email, a name of 1–80 characters, and a password of 8–128 characters' }, 400)
      }
      if (email === adminEmail) return jsonResponse(request, { error: 'The administrator account cannot be recreated from user management' }, 400)
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      })
      if (error) return jsonResponse(request, { error: error.message }, 400)
      if (!data.user) throw new Error('Supabase Auth did not return the created user')
      targetId = data.user.id
      auditAction = 'user_created'
      auditDetails = { email }
    } else {
      if (typeof input.user_id !== 'string' || !uuidPattern.test(input.user_id)) {
        return jsonResponse(request, { error: 'Invalid user identifier' }, 400)
      }
      targetId = input.user_id
      if (targetId === user.id) return jsonResponse(request, { error: 'You cannot suspend, ban, or restore your own administrator account' }, 400)

      const { data, error } = await admin.auth.admin.getUserById(targetId)
      if (error) throw error
      if (!data.user) return jsonResponse(request, { error: 'User not found' }, 404)
      if (data.user.email?.toLowerCase() === adminEmail) {
        return jsonResponse(request, { error: 'The administrator account cannot be suspended or banned here' }, 400)
      }

      if (input.action === 'suspend') {
        const hours = input.duration_hours
        if (typeof hours !== 'number' || !suspensionHours.has(hours)) {
          return jsonResponse(request, { error: 'Choose a supported suspension duration' }, 400)
        }
        const { error: updateError } = await admin.auth.admin.updateUserById(targetId, { ban_duration: `${hours}h` })
        if (updateError) throw updateError
        auditAction = 'user_suspended'
        auditDetails = { email: data.user.email, duration_hours: hours }
      } else if (input.action === 'ban') {
        const { error: updateError } = await admin.auth.admin.updateUserById(targetId, { ban_duration: '876000h' })
        if (updateError) throw updateError
        auditAction = 'user_banned'
        auditDetails = { email: data.user.email, duration: '100 years' }
      } else if (input.action === 'restore') {
        const { error: updateError } = await admin.auth.admin.updateUserById(targetId, { ban_duration: 'none' })
        if (updateError) throw updateError
        auditAction = 'user_restored'
        auditDetails = { email: data.user.email }
      } else {
        return jsonResponse(request, { error: 'Unknown user management action' }, 400)
      }
    }

    const { error: auditError } = await actor.rpc('admin_record_user_action', {
      p_user_id: targetId,
      p_action: auditAction,
      p_details: auditDetails,
    })
    if (auditError) {
      return jsonResponse(request, {
        error: 'The account change succeeded, but its audit record could not be saved. Contact support before retrying.',
      }, 500)
    }
    return jsonResponse(request, { user_id: targetId, action: input.action })
  } catch (error) {
    console.error('Unable to complete admin user management action:', error)
    return jsonResponse(request, {
      error: error instanceof Error ? error.message : 'Unable to complete user management action',
    }, 500)
  }
})
