import { supabase } from '../lib/supabase'
import type { ChatChannelType, ChatMessage, RoomChatReport, TeamChatMember } from '../types/communication'

const pageSize = 30

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured.')
  return supabase
}

export async function loadChatMessages(
  channelType: ChatChannelType,
  channelId: string,
  before?: string,
): Promise<{ messages: ChatMessage[]; hasOlder: boolean }> {
  const client = requireSupabase()
  const table = channelType === 'room' ? 'room_messages' : 'team_messages'
  const foreignKey = channelType === 'room' ? 'room_messages_sender_id_fkey' : 'team_messages_sender_id_fkey'
  const scopeColumn = channelType === 'room' ? 'room_id' : 'team_id'
  let query = client.from(table)
    .select(`id,${scopeColumn},sender_id,message,message_type,reply_to_message_id,created_at,edited_at,deleted_at,sender:profiles!${foreignKey}(id,full_name,avatar_url)`)
    .eq(scopeColumn, channelId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(pageSize + 1)
  if (before) query = query.lt('created_at', before)
  const { data, error } = await query
  if (error) throw error
  const rows = (data ?? []) as unknown as ChatMessage[]
  const hasOlder = rows.length > pageSize
  const page = rows.slice(0, pageSize)
  const replyIds = [...new Set(page.map(message => message.reply_to_message_id).filter((id): id is string => Boolean(id)))]
  let repliesById = new Map<string, NonNullable<ChatMessage['reply_to_message']>>()
  if (replyIds.length > 0) {
    const { data: replies, error: replyError } = await client.from(table)
      .select(`id,message,sender:profiles!${foreignKey}(full_name)`)
      .in('id', replyIds)
    if (replyError) throw replyError
    repliesById = new Map((replies ?? []).map(reply => {
      const sender = Array.isArray(reply.sender) ? reply.sender[0] ?? null : reply.sender
      return [reply.id, { id: reply.id, message: reply.message, sender }]
    }))
  }
  return {
    messages: page.reverse().map(message => ({
      ...message,
      sender: Array.isArray(message.sender) ? message.sender[0] ?? null : message.sender,
      reply_to_message: message.reply_to_message_id ? repliesById.get(message.reply_to_message_id) ?? null : null,
    })),
    hasOlder,
  }
}

export async function sendChatMessage(channelType: ChatChannelType, channelId: string, message: string, replyToMessageId: string | null = null) {
  const client = requireSupabase()
  const { data, error } = await client.rpc(
    channelType === 'room' ? 'send_room_message' : 'send_team_message',
    channelType === 'room'
      ? { p_room_id: channelId, p_message: message, p_reply_to_message_id: replyToMessageId }
      : { p_team_id: channelId, p_message: message, p_reply_to_message_id: replyToMessageId },
  )
  if (error) throw error
  return data as string
}

export async function markChatRead(channelType: ChatChannelType, channelId: string) {
  const { data, error } = await requireSupabase().rpc('mark_chat_read', {
    p_channel_type: channelType,
    p_channel_id: channelId,
  })
  if (error) throw error
  return data as string
}

export async function getChatReadAt(channelType: ChatChannelType, channelId: string, userId: string) {
  const { data, error } = await requireSupabase().from('chat_read_state')
    .select('last_read_at')
    .eq('user_id', userId)
    .eq('channel_type', channelType)
    .eq('channel_id', channelId)
    .maybeSingle()
  if (error) throw error
  return data?.last_read_at ?? null
}

export async function countUnreadMessages(
  channelType: ChatChannelType,
  channelId: string,
  userId: string,
  lastReadAt: string | null,
) {
  if (!lastReadAt) return 0
  const table = channelType === 'room' ? 'room_messages' : 'team_messages'
  const scopeColumn = channelType === 'room' ? 'room_id' : 'team_id'
  const { count, error } = await requireSupabase().from(table)
    .select('id', { count: 'exact', head: true })
    .eq(scopeColumn, channelId)
    .gt('created_at', lastReadAt)
    .or(`sender_id.neq.${userId},sender_id.is.null`)
  if (error) throw error
  return count ?? 0
}

export async function reportRoomMessage(messageId: string, reason: string) {
  const { error } = await requireSupabase().rpc('report_room_message', {
    p_message_id: messageId,
    p_reason: reason,
  })
  if (error) throw error
}

export async function deleteRoomMessage(messageId: string, reason: string) {
  const { error } = await requireSupabase().rpc('delete_room_message', {
    p_message_id: messageId,
    p_reason: reason,
  })
  if (error) throw error
}

export async function restrictRoomChat(roomId: string, userId: string, durationMinutes: number, reason: string) {
  const { error } = await requireSupabase().rpc('set_chat_restriction', {
    p_room_id: roomId,
    p_user_id: userId,
    p_duration_minutes: durationMinutes,
    p_reason: reason,
  })
  if (error) throw error
}

export async function restoreRoomChat(roomId: string, userId: string, reason: string) {
  const { error } = await requireSupabase().rpc('restore_chat_access', {
    p_room_id: roomId,
    p_user_id: userId,
    p_reason: reason,
  })
  if (error) throw error
}

export async function getRoomChatRestrictions(roomId: string) {
  const { data, error } = await requireSupabase().from('chat_restrictions')
    .select('user_id,expires_at,reason')
    .eq('room_id', roomId)
    .gt('expires_at', new Date().toISOString())
  if (error) throw error
  return data ?? []
}

export async function getTeamChatMembers(teamId: string): Promise<TeamChatMember[]> {
  const { data, error } = await requireSupabase().from('team_members')
    .select('user_id,profile:profiles!team_members_user_id_fkey(full_name,avatar_url)')
    .eq('team_id', teamId)
  if (error) throw error
  return (data ?? []).map(row => {
    const profile = Array.isArray(row.profile) ? row.profile[0] : row.profile
    return { user_id: row.user_id, full_name: profile?.full_name ?? 'Player', avatar_url: profile?.avatar_url ?? null }
  })
}

export async function addTeamChatMember(teamId: string, userId: string) {
  const { error } = await requireSupabase().rpc('add_team_member', { p_team_id: teamId, p_user_id: userId })
  if (error) throw error
}

export async function removeTeamChatMember(teamId: string, userId: string) {
  const { error } = await requireSupabase().rpc('remove_team_member', { p_team_id: teamId, p_user_id: userId })
  if (error) throw error
}

export async function getRoomChatReports(roomId: string): Promise<RoomChatReport[]> {
  const { data, error } = await requireSupabase().from('chat_message_reports')
    .select('id,reporter_id,reason,created_at,room_message:room_messages!chat_message_reports_room_message_id_fkey(id,message,sender_id,sender:profiles!room_messages_sender_id_fkey(full_name))')
    .eq('room_id', roomId)
    .is('reviewed_at', null)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw error
  return (data ?? []).map(row => ({
    ...row,
    room_message: Array.isArray(row.room_message) ? row.room_message[0] ?? null : row.room_message,
  })) as unknown as RoomChatReport[]
}

export async function reviewRoomChatReport(reportId: string) {
  const { error } = await requireSupabase().rpc('review_room_chat_report', { p_report_id: reportId })
  if (error) throw error
}
