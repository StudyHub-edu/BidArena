export type ChatChannelType = 'room' | 'team'
export type CommunicationTab = 'messages' | 'voice'

export interface ChatParticipant {
  user_id: string
  full_name: string
  avatar_url: string | null
  team_id: string | null
  team_name: string | null
  team_logo_url: string | null
  online: boolean
  voice: boolean
  muted: boolean
  speaking: boolean
  audioTrackSid?: string | null
  channelType: ChatChannelType
  channelId: string
}

export interface ChatMessage {
  id: string
  room_id?: string
  team_id?: string
  sender_id: string | null
  message: string
  message_type: 'user' | 'system'
  reply_to_message_id: string | null
  reply_to_message?: {
    id: string
    message: string
    sender: { full_name: string } | null
  } | null
  created_at: string
  edited_at: string | null
  deleted_at: string | null
  sender: { id: string; full_name: string; avatar_url: string | null } | null
}

export interface TeamChatMember {
  user_id: string
  full_name: string
  avatar_url: string | null
}

export interface RoomChatReport {
  id: string
  reporter_id: string
  reason: string
  created_at: string
  room_message: {
    id: string
    message: string
    sender_id: string | null
    sender: { full_name: string } | null
  } | null
}
