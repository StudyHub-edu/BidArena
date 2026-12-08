import { supabase } from '../lib/supabase'

export const ADMIN_EMAIL = 'aayushfourth@gmail.com'

export type AdminSection = 'overview' | 'users' | 'players' | 'auctions' | 'teams' | 'feedback' | 'notifications' | 'health' | 'settings' | 'audit'

export type AdminRecord = Record<string, unknown>

export type AdminAnnouncement = {
  id: string
  title: string
  message: string
  created_at: string
  expires_at: string | null
}

function client() {
  if (!supabase) throw new Error('Supabase is not configured.')
  return supabase
}

export async function checkAdminAccess(): Promise<boolean> {
  const { data, error } = await client().rpc('is_bidarena_admin')
  if (error) throw error
  return data === true
}

export async function getAdminDashboardData(
  section: AdminSection,
  search = '',
  pagination: { offset?: number; limit?: number } = {},
): Promise<unknown> {
  if (section === 'overview') {
    const { data, error } = await client().rpc('admin_dashboard_data', { p_section: section, p_search: search })
    if (error) throw error
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      throw new Error('The admin dashboard returned an invalid overview.')
    }
    const { data: playerUsage, error: usageError } = await client().rpc('admin_player_usage_data')
    return {
      ...data,
      player_usage: usageError ? null : playerUsage,
      player_usage_error: usageError?.message ?? null,
    }
  }
  if (section === 'players') {
    const { data, error } = await client().rpc('admin_players_data', {
      p_search: search,
      p_limit: pagination.limit ?? 50,
      p_offset: pagination.offset ?? 0,
    })
    if (error) throw error
    return data
  }
  const { data, error } = section === 'users'
    ? await client().rpc('admin_users_data', { p_search: search })
    : await client().rpc('admin_dashboard_data', { p_section: section, p_search: search })
  if (error) throw error
  return data
}

export async function manageAdminUser(input:
  | { action: 'create'; email: string; password: string; full_name: string }
  | { action: 'suspend'; user_id: string; duration_hours: number }
  | { action: 'ban' | 'restore'; user_id: string },
): Promise<void> {
  const { error } = await client().functions.invoke('admin-user-management', { body: input })
  if (!error) return
  if (error.context instanceof Response) {
    const body: unknown = await error.context.clone().json().catch(() => null)
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
      throw new Error(body.error)
    }
  }
  throw error
}

export type AdminPlayerInput = {
  name: string
  country: string
  age: number | null
  battingHand: string
  bowlingStyle: string
  role: string
  speciality: string
  basePrice: number
  photoUrl: string
  photoFile: File | null
  previousPhotoUrl: string
}

function playerPhotoStoragePath(photoUrl: string): string | null {
  try {
    const url = new URL(photoUrl)
    const prefix = '/storage/v1/object/public/player-photos/'
    const prefixIndex = url.pathname.indexOf(prefix)
    return prefixIndex < 0 ? null : decodeURIComponent(url.pathname.slice(prefixIndex + prefix.length))
  } catch {
    return null
  }
}

export async function saveAdminPlayer(playerId: string | null, player: AdminPlayerInput): Promise<void> {
  const db = client()
  let photoUrl = player.photoUrl
  let uploadedPath = ''
  if (player.photoFile) {
    const file = player.photoFile
    const extensionByType: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/avif': 'avif',
    }
    const extension = extensionByType[file.type]
    if (!extension) throw new Error('Choose a JPG, PNG, WebP, or AVIF player photo.')
    if (file.size > 5 * 1024 * 1024) throw new Error('Player photos must be 5 MB or smaller.')
    uploadedPath = `${crypto.randomUUID()}.${extension}`
    const { error: uploadError } = await db.storage.from('player-photos').upload(uploadedPath, file, {
      upsert: false,
      contentType: file.type,
    })
    if (uploadError) throw uploadError
    photoUrl = db.storage.from('player-photos').getPublicUrl(uploadedPath).data.publicUrl
  }

  const { data, error } = await db.rpc('admin_save_player', {
    p_player_id: playerId,
    p_name: player.name,
    p_country: player.country || null,
    p_age: player.age,
    p_batting_hand: player.battingHand || null,
    p_bowling_style: player.bowlingStyle || null,
    p_role: player.role,
    p_speciality: player.speciality || null,
    p_base_price: player.basePrice,
    p_photo_url: photoUrl || null,
  })
  if (error) {
    if (uploadedPath) {
      const { error: cleanupError } = await db.storage.from('player-photos').remove([uploadedPath])
      if (cleanupError) {
        console.error('Unable to clean up uploaded player portrait after player save failed:', cleanupError)
        throw new Error(`${error.message} The uploaded photo could not be cleaned up; remove it from the player-photos storage bucket.`)
      }
    }
    throw error
  }
  if (typeof data !== 'string') throw new Error('The database did not return the saved player ID.')

  const previousPath = playerPhotoStoragePath(player.previousPhotoUrl)
  if (previousPath && previousPath !== uploadedPath && player.photoUrl !== player.previousPhotoUrl) {
    const { error: cleanupError } = await db.storage.from('player-photos').remove([previousPath])
    if (cleanupError) console.warn('Player saved, but the replaced storage photo could not be removed:', cleanupError)
  }
}

export async function deleteAdminPlayer(playerId: string): Promise<void> {
  const { error } = await client().rpc('admin_delete_player', { p_player_id: playerId })
  if (error) throw error
}

export async function replyToFeedback(feedbackId: string, reply: string, status: 'replied' | 'closed'): Promise<void> {
  const { error } = await client().rpc('admin_reply_to_feedback', {
    p_feedback_id: feedbackId,
    p_reply: reply,
    p_status: status,
  })
  if (error) throw error
}

export async function publishAdminAnnouncement(title: string, message: string): Promise<void> {
  const { error } = await client().rpc('admin_publish_announcement', {
    p_title: title,
    p_message: message,
    p_expires_at: null,
  })
  if (error) throw error
}

export async function deleteAdminAnnouncement(id: string): Promise<void> {
  const { error } = await client().rpc('admin_delete_announcement', {
    p_announcement_id: id,
  })
  if (error) throw error
}

export async function getActiveAnnouncements(): Promise<AdminAnnouncement[]> {
  const { data, error } = await client().rpc('get_active_announcements')
  if (error) throw error
  return (data ?? []) as AdminAnnouncement[]
}

export async function getMyFeedback(userId: string): Promise<AdminRecord[]> {
  const { data, error } = await client().from('user_feedback')
    .select('id,category,message,status,admin_reply,created_at,replied_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(30)
  if (error) throw error
  return (data ?? []) as AdminRecord[]
}
