import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { createLiveKitToken, jsonResponse, liveKitRoomName } from '../_shared/livekit.ts'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return jsonResponse(request, {})
  if (request.method !== 'POST') return jsonResponse(request, { error: 'Method not allowed' }, 405)

  try {
    const authorization = request.headers.get('authorization') ?? ''
    const accessToken = authorization.replace(/^Bearer\s+/i, '')
    if (!accessToken) return jsonResponse(request, { error: 'Sign in to join voice chat' }, 401)

    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    const liveKitUrl = Deno.env.get('LIVEKIT_URL')
    if (!supabaseUrl || !anonKey || !serviceKey || !liveKitUrl) {
      throw new Error('Voice service configuration is incomplete.')
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const { data: { user }, error: authError } = await userClient.auth.getUser(accessToken)
    if (authError || !user) return jsonResponse(request, { error: 'Your session is invalid. Sign in again.' }, 401)

    const { channelType, channelId } = await request.json()
    if (!['room', 'team'].includes(channelType) || typeof channelId !== 'string' || !uuidPattern.test(channelId)) {
      return jsonResponse(request, { error: 'Invalid voice channel' }, 400)
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    let roomId = channelId
    let channelName = channelId
    if (channelType === 'room') {
      const { data: room, error } = await admin.from('auction_rooms').select('id,room_name').eq('id', channelId).maybeSingle()
      if (error) throw error
      if (!room) return jsonResponse(request, { error: 'Room not found' }, 404)
      const { data: membership, error: membershipError } = await admin.from('room_participants')
        .select('id').eq('room_id', channelId).eq('user_id', user.id).maybeSingle()
      if (membershipError) throw membershipError
      if (!membership) return jsonResponse(request, { error: 'Join this room before joining voice chat' }, 403)
      channelName = room.room_name
    } else {
      const { data: team, error } = await admin.from('teams')
        .select('id,room_id,team_name,owner_id').eq('id', channelId).maybeSingle()
      if (error) throw error
      if (!team) return jsonResponse(request, { error: 'Team not found' }, 404)
      roomId = team.room_id
      const { data: membership, error: membershipError } = await admin.from('team_members')
        .select('user_id').eq('team_id', team.id).eq('user_id', user.id).maybeSingle()
      if (membershipError) throw membershipError
      const { data: roomMembership, error: roomMembershipError } = await admin.from('room_participants')
        .select('id').eq('room_id', team.room_id).eq('user_id', user.id).maybeSingle()
      if (roomMembershipError) throw roomMembershipError
      if (!roomMembership || (team.owner_id !== user.id && !membership)) {
        return jsonResponse(request, { error: 'Only this team owner and its authorized members can join team voice' }, 403)
      }
      channelName = team.team_name
    }

    const { data: profile, error: profileError } = await admin.from('profiles')
      .select('full_name').eq('id', user.id).maybeSingle()
    if (profileError) throw profileError

    const roomName = liveKitRoomName(channelType, channelId)
    const token = await createLiveKitToken(user.id, profile?.full_name || 'Player', roomName, {
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishData: true,
      canPublishSources: ['microphone'],
    })
    return jsonResponse(request, { url: liveKitUrl, token, roomId, channelType, channelId, channelName })
  } catch (error) {
    console.error('Unable to authorize voice channel:', error)
    return jsonResponse(request, {
      error: error instanceof Error ? error.message : 'Unable to join voice chat',
    }, 500)
  }
})
