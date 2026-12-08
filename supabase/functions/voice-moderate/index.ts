import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { createLiveKitToken, jsonResponse, liveKitRoomName } from '../_shared/livekit.ts'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return jsonResponse(request, {})
  if (request.method !== 'POST') return jsonResponse(request, { error: 'Method not allowed' }, 405)

  try {
    const accessToken = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
    if (!accessToken) return jsonResponse(request, { error: 'Sign in to moderate voice chat' }, 401)
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    const liveKitUrl = Deno.env.get('LIVEKIT_URL')
    const liveKitKey = Deno.env.get('LIVEKIT_API_KEY')
    if (!supabaseUrl || !anonKey || !serviceKey || !liveKitUrl || !liveKitKey) {
      throw new Error('Voice service configuration is incomplete.')
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const { data: { user }, error: authError } = await userClient.auth.getUser(accessToken)
    if (authError || !user) return jsonResponse(request, { error: 'Your session is invalid. Sign in again.' }, 401)

    const { channelType, channelId, targetUserId, reason, action = 'remove', trackSid } = await request.json()
    if (!['room', 'team'].includes(channelType)
      || typeof channelId !== 'string' || !uuidPattern.test(channelId)
      || typeof targetUserId !== 'string' || !uuidPattern.test(targetUserId)
      || typeof reason !== 'string' || reason.trim().length < 1 || reason.trim().length > 300
      || !['mute', 'remove'].includes(action)
      || (action === 'mute' && (typeof trackSid !== 'string' || trackSid.length < 1 || trackSid.length > 128))) {
      return jsonResponse(request, { error: 'Invalid moderation request' }, 400)
    }
    if (targetUserId === user.id) return jsonResponse(request, { error: 'You cannot remove yourself' }, 400)

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    let roomId = channelId
    let moderatorAllowed = false
    let targetAllowed = false
    if (channelType === 'room') {
      const { data: room, error } = await admin.from('auction_rooms').select('id,host_id').eq('id', channelId).maybeSingle()
      if (error) throw error
      if (!room) return jsonResponse(request, { error: 'Room not found' }, 404)
      moderatorAllowed = room.host_id === user.id
      const { data: target, error: targetError } = await admin.from('room_participants')
        .select('id').eq('room_id', channelId).eq('user_id', targetUserId).maybeSingle()
      if (targetError) throw targetError
      targetAllowed = Boolean(target)
    } else {
      const { data: team, error } = await admin.from('teams')
        .select('id,room_id,owner_id').eq('id', channelId).maybeSingle()
      if (error) throw error
      if (!team) return jsonResponse(request, { error: 'Team not found' }, 404)
      roomId = team.room_id
      moderatorAllowed = team.owner_id === user.id
      const { data: target, error: targetError } = await admin.from('team_members')
        .select('user_id').eq('team_id', channelId).eq('user_id', targetUserId).maybeSingle()
      if (targetError) throw targetError
      targetAllowed = team.owner_id === targetUserId || Boolean(target) || action === 'remove'
    }
    if (!moderatorAllowed) return jsonResponse(request, { error: 'You are not authorized to moderate this voice channel' }, 403)
    if (!targetAllowed) return jsonResponse(request, { error: 'That participant is not authorized in this voice channel' }, 404)

    const roomName = liveKitRoomName(channelType, channelId)
    const token = await createLiveKitToken(user.id, 'BidArena moderator', roomName, { roomAdmin: true })
    const apiUrl = liveKitUrl.replace(/^ws/i, 'http').replace(/\/+$/, '')
    const method = action === 'mute' ? 'MutePublishedTrack' : 'RemoveParticipant'
    const requestBody = action === 'mute'
      ? { room: roomName, identity: targetUserId, trackSid, muted: true }
      : { room: roomName, identity: targetUserId }
    const result = await fetch(`${apiUrl}/twirp/livekit.RoomService/${method}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
    })
    if (!result.ok && !(action === 'remove' && result.status === 404)) {
      const responseBody = await result.text()
      console.error('LiveKit participant removal failed:', result.status, responseBody)
      return jsonResponse(request, { error: 'LiveKit could not remove this participant. Try again.' }, 502)
    }

    const { error: auditError } = await admin.from('chat_moderation_logs').insert({
      room_id: roomId,
      moderator_id: user.id,
      target_user_id: targetUserId,
      action: action === 'mute'
        ? channelType === 'room' ? 'mute_room_voice_participant' : 'mute_team_voice_participant'
        : channelType === 'room' ? 'remove_room_voice_participant' : 'remove_team_voice_participant',
      reason: reason.trim(),
    })
    if (auditError) throw auditError
    return jsonResponse(request, { removed: true })
  } catch (error) {
    console.error('Unable to moderate voice participant:', error)
    return jsonResponse(request, {
      error: error instanceof Error ? error.message : 'Unable to moderate voice participant',
    }, 500)
  }
})
