import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ChevronDown,
  CircleDot,
  Headphones,
  LoaderCircle,
  MessageCircle,
  Mic,
  MicOff,
  PhoneOff,
  Plus,
  Reply,
  Send,
  Users,
  Volume2,
  X,
} from 'lucide-react'
import type { Participant, Room as LiveKitRoom } from 'livekit-client'
import type { Profile, RoomParticipant, Team } from '../types'
import type { ChatChannelType, ChatMessage, ChatParticipant, CommunicationTab, TeamChatMember } from '../types/communication'
import { supabase } from '../lib/supabase'
import { readableError } from '../lib/utils'
import {
  addTeamChatMember,
  countUnreadMessages,
  getChatReadAt,
  getRoomChatRestrictions,
  getTeamChatMembers,
  loadChatMessages,
  markChatRead,
  removeTeamChatMember,
  sendChatMessage,
} from '../services/communication'
import './AuctionCommunication.css'

interface AuctionCommunicationProps {
  roomId: string
  userId: string
  profile: Profile | null
  isHost: boolean
  participants: RoomParticipant[]
  teams: Team[]
}

interface VoiceAccess {
  url: string
  token: string
  channelType: ChatChannelType
  channelId: string
  channelName: string
}

interface PresenceEntry {
  userId: string
  fullName: string
  avatarUrl: string | null
  teamId: string | null
  teamName: string | null
  teamLogoUrl: string | null
  voice: boolean
  voiceChannelType: ChatChannelType
  voiceChannelId: string
}

function getErrorMessage(error: unknown) {
  const message = readableError(error)
  if (/permission|denied|notallowed|not allowed/i.test(message)) {
    return 'Microphone access was denied. Allow microphone access in your browser settings, then try again.'
  }
  if (/notfound|no device|audio input/i.test(message)) {
    return 'No microphone was found. Connect a microphone and try again.'
  }
  return message
}

function participantVoiceState(participant: Participant, room: LiveKitRoom) {
  const speaking = room.activeSpeakers.includes(participant)
  const muted = participant.identity === room.localParticipant.identity
    ? room.localParticipant.isMicrophoneEnabled === false
    : participant.isMicrophoneEnabled === false
  return { speaking, muted }
}

export default function AuctionCommunication({
  roomId,
  userId,
  profile,
  isHost,
  participants,
  teams,
}: AuctionCommunicationProps) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<CommunicationTab>('messages')
  const [channelType, setChannelType] = useState<ChatChannelType>('room')
  const [selectedTeamId, setSelectedTeamId] = useState('')
  const [teamMemberTeamIds, setTeamMemberTeamIds] = useState<string[]>([])
  const [teamMembers, setTeamMembers] = useState<TeamChatMember[]>([])
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [hasOlderMessages, setHasOlderMessages] = useState(false)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [draft, setDraft] = useState('')
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [roomUnread, setRoomUnread] = useState(0)
  const [teamUnread, setTeamUnread] = useState<Record<string, number>>({})
  const [presenceUsers, setPresenceUsers] = useState<PresenceEntry[]>([])
  const [voiceRoom, setVoiceRoom] = useState<LiveKitRoom | null>(null)
  const [voiceState, setVoiceState] = useState<'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected'>('idle')
  const [voiceError, setVoiceError] = useState('')
  const [voiceParticipants, setVoiceParticipants] = useState<ChatParticipant[]>([])
  const [chatRestrictions, setChatRestrictions] = useState<Record<string, { expires_at: string; reason: string }>>({})
  const [memberToAdd, setMemberToAdd] = useState('')
  const [managingMember, setManagingMember] = useState(false)
  const [sheetTop, setSheetTop] = useState(110)
  const messagesRef = useRef<HTMLDivElement>(null)
  const composeRef = useRef<HTMLTextAreaElement>(null)
  const endOfMessagesRef = useRef<HTMLDivElement>(null)
  const voiceRoomRef = useRef<LiveKitRoom | null>(null)
  const remoteAudioElementsRef = useRef(new Set<HTMLMediaElement>())
  const stickToBottom = useRef(true)
  const previousMessageCount = useRef(0)
  const channelId = channelType === 'room' ? roomId : selectedTeamId
  const activeChatRef = useRef({ open, tab, channelType, channelId })
  const selectedTeam = teams.find(team => team.id === channelId)
  const availableTeams = useMemo(
    () => teams.filter(team => team.owner_id === userId || teamMemberTeamIds.includes(team.id)),
    [teamMemberTeamIds, teams, userId],
  )
  const unreadTotal = roomUnread + Object.values(teamUnread).reduce((sum, count) => sum + count, 0)
  const authorizedTeamMembers = useMemo(() => {
    if (!selectedTeam) return []
    return [selectedTeam.owner_id, ...teamMembers.map(member => member.user_id)]
  }, [selectedTeam, teamMembers])
  const canManageTeam = selectedTeam?.owner_id === userId
  const ownChatRestriction = chatRestrictions[userId]
  activeChatRef.current = { open, tab, channelType, channelId }

  const updateVoiceParticipants = useCallback((room: LiveKitRoom, type: ChatChannelType, id: string) => {
    const active = [room.localParticipant, ...room.remoteParticipants.values()]
    setVoiceParticipants(active.map(participant => {
      const team = teams.find(item => item.owner_id === participant.identity
        || (item.id === id && authorizedTeamMembers.includes(participant.identity)))
      const { speaking, muted } = participantVoiceState(participant, room)
      const microphonePublication = [...participant.trackPublications.values()]
        .find(publication => publication.source === 'microphone')
      const roomParticipant = participants.find(item => item.user_id === participant.identity)
      return {
        user_id: participant.identity,
        full_name: participant.name || roomParticipant?.profile?.full_name || 'Player',
        avatar_url: roomParticipant?.profile?.avatar_url ?? null,
        team_id: team?.id ?? null,
        team_name: team?.team_name ?? null,
        team_logo_url: team?.logo_url ?? null,
        online: true,
        voice: true,
        muted,
        speaking,
        audioTrackSid: microphonePublication?.trackSid ?? null,
        channelType: type,
        channelId: id,
      }
    }))
  }, [authorizedTeamMembers, participants, teams])

  const disconnectVoice = useCallback(async () => {
    const current = voiceRoomRef.current
    voiceRoomRef.current = null
    setVoiceRoom(null)
    if (current) await current.disconnect()
    for (const element of remoteAudioElementsRef.current) element.remove()
    remoteAudioElementsRef.current.clear()
    setVoiceParticipants([])
    setVoiceState('idle')
  }, [])

  const refreshUnread = useCallback(async () => {
    try {
      const roomReadAt = await getChatReadAt('room', roomId, userId)
      setRoomUnread(await countUnreadMessages('room', roomId, userId, roomReadAt))
      const unread: Record<string, number> = {}
      for (const team of availableTeams) {
        const readAt = await getChatReadAt('team', team.id, userId)
        unread[team.id] = await countUnreadMessages('team', team.id, userId, readAt)
      }
      setTeamUnread(unread)
    } catch (reason) {
      setError(readableError(reason))
    }
  }, [availableTeams, roomId, userId])

  const refreshTeamAccess = useCallback(async () => {
    if (!supabase || teams.length === 0) {
      setTeamMemberTeamIds([])
      return
    }
    const { data, error: membershipError } = await supabase.from('team_members')
      .select('team_id')
      .eq('user_id', userId)
      .in('team_id', teams.map(team => team.id))
    if (membershipError) {
      setError(readableError(membershipError))
      return
    }
    setTeamMemberTeamIds((data ?? []).map(row => row.team_id))
  }, [teams, userId])

  const loadInitialMessages = useCallback(async () => {
    if (!channelId) return
    setLoadingMessages(true)
    setError('')
    try {
      const result = await loadChatMessages(channelType, channelId)
      setMessages(result.messages)
      setHasOlderMessages(result.hasOlder)
      stickToBottom.current = true
      await markChatRead(channelType, channelId)
      if (channelType === 'room') setRoomUnread(0)
      else setTeamUnread(previous => ({ ...previous, [channelId]: 0 }))
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setLoadingMessages(false)
    }
  }, [channelId, channelType])

  const loadOlderMessages = async () => {
    const oldest = messages[0]
    if (!oldest || loadingOlder || !hasOlderMessages) return
    const viewport = messagesRef.current
    const oldHeight = viewport?.scrollHeight ?? 0
    setLoadingOlder(true)
    try {
      const result = await loadChatMessages(channelType, channelId, oldest.created_at)
      setMessages(previous => [...result.messages, ...previous])
      setHasOlderMessages(result.hasOlder)
      requestAnimationFrame(() => {
        if (viewport) viewport.scrollTop = viewport.scrollHeight - oldHeight
      })
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setLoadingOlder(false)
    }
  }

  const loadInitialMessagesRef = useRef(loadInitialMessages)
  loadInitialMessagesRef.current = loadInitialMessages
  const refreshUnreadRef = useRef(refreshUnread)
  refreshUnreadRef.current = refreshUnread

  const handleIncomingMessage = useCallback(async () => {
    const active = activeChatRef.current
    if (active.open && active.tab === 'messages' && active.channelType === 'room' && active.channelId === roomId) {
      await loadInitialMessagesRef.current()
    } else {
      await refreshUnreadRef.current()
    }
  }, [roomId])

  const togglePanel = () => {
    setOpen(value => !value)
    setError('')
  }

  const setScope = async (value: string) => {
    if (voiceRoomRef.current) await disconnectVoice()
    setReplyingTo(null)
    if (value === 'room') {
      setChannelType('room')
      setSelectedTeamId('')
    }
    else {
      setChannelType('team')
      setSelectedTeamId(value)
      const team = availableTeams.find(item => item.id === value)
      if (team) {
        try {
          setTeamMembers(await getTeamChatMembers(team.id))
        } catch (reason) {
          setError(readableError(reason))
        }
      }
    }
  }

  const addTeamMember = async () => {
    if (!selectedTeam || !memberToAdd) return
    setManagingMember(true)
    setError('')
    try {
      await addTeamChatMember(selectedTeam.id, memberToAdd)
      setTeamMembers(await getTeamChatMembers(selectedTeam.id))
      setMemberToAdd('')
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setManagingMember(false)
    }
  }

  const removeTeamMember = async (memberId: string) => {
    if (!selectedTeam || !window.confirm('Remove this participant from private team chat and voice?')) return
    setManagingMember(true)
    setError('')
    try {
      await removeTeamChatMember(selectedTeam.id, memberId)
      let voiceModerationError: Error | null = null
      if (supabase) {
        const { error: voiceError } = await supabase.functions.invoke('voice-moderate', {
          body: {
            channelType: 'team',
            channelId: selectedTeam.id,
            targetUserId: memberId,
            reason: 'Team owner revoked private communication access.',
            action: 'remove',
          },
        })
        if (voiceError) {
          voiceModerationError = new Error(`Team chat access was removed, but the voice session could not be ended: ${readableError(voiceError)}`)
        }
      } else {
        voiceModerationError = new Error('Team chat access was removed, but voice moderation is unavailable.')
      }
      setTeamMembers(await getTeamChatMembers(selectedTeam.id))
      if (voiceModerationError) throw voiceModerationError
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setManagingMember(false)
    }
  }

  const send = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const message = draft.trim()
    if (!message || sending || message.length > 1000) return
    setSending(true)
    setError('')
    try {
      await sendChatMessage(channelType, channelId, message, replyingTo?.id ?? null)
      setDraft('')
      setReplyingTo(null)
      stickToBottom.current = true
      await loadInitialMessages()
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setSending(false)
    }
  }

  const joinVoice = async () => {
    if (!supabase || !channelId || voiceRoomRef.current) return
    setVoiceState('connecting')
    setVoiceError('')
    let connectingRoom: LiveKitRoom | null = null
    try {
      const { data, error: tokenError } = await supabase.functions.invoke<VoiceAccess>('voice-token', {
        body: { channelType, channelId },
      })
      if (tokenError) throw tokenError
      if (!data?.url || !data.token) throw new Error('Voice authorization returned an incomplete response.')
      const { ConnectionState, Room: LiveKitRoom, RoomEvent } = await import('livekit-client')
      const room = new LiveKitRoom({
        audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      connectingRoom = room
      const update = () => updateVoiceParticipants(room, channelType, channelId)
      const attachRemoteAudio = (track: { kind: string; attach: () => HTMLMediaElement }) => {
        if (track.kind !== 'audio') return
        const element = track.attach()
        element.autoplay = true
        element.setAttribute('playsinline', '')
        element.style.display = 'none'
        document.body.append(element)
        remoteAudioElementsRef.current.add(element)
        void element.play().catch(() => {
          setVoiceError('Voice connected, but browser blocked speaker playback. Allow audio for this site and try again.')
        })
      }
      const detachRemoteAudio = (track: { kind: string; detach: () => HTMLMediaElement[] }) => {
        if (track.kind !== 'audio') return
        for (const element of track.detach()) {
          remoteAudioElementsRef.current.delete(element)
          element.remove()
        }
      }
      room.on(RoomEvent.ParticipantConnected, update)
      room.on(RoomEvent.ParticipantDisconnected, update)
      room.on(RoomEvent.ActiveSpeakersChanged, update)
      room.on(RoomEvent.TrackMuted, update)
      room.on(RoomEvent.TrackUnmuted, update)
      room.on(RoomEvent.TrackSubscribed, attachRemoteAudio)
      room.on(RoomEvent.TrackUnsubscribed, detachRemoteAudio)
      room.on(RoomEvent.ConnectionStateChanged, state => {
        setVoiceState(state === ConnectionState.Connected ? 'connected' : state === ConnectionState.Reconnecting ? 'reconnecting' : state === ConnectionState.Disconnected ? 'disconnected' : 'connecting')
      })
      room.on(RoomEvent.Disconnected, () => {
        voiceRoomRef.current = null
        setVoiceRoom(null)
        setVoiceParticipants([])
        setVoiceState('disconnected')
      })
      await room.connect(data.url, data.token)
      await room.localParticipant.setMicrophoneEnabled(true)
      try {
        await room.startAudio()
      } catch {
        setVoiceError('Microphone connected, but browser blocked speaker playback. Allow audio for this site.')
      }
      voiceRoomRef.current = room
      setVoiceRoom(room)
      setVoiceState('connected')
      update()
    } catch (reason) {
      if (connectingRoom) {
        for (const element of remoteAudioElementsRef.current) element.remove()
        remoteAudioElementsRef.current.clear()
        await connectingRoom.disconnect()
      }
      await disconnectVoice()
      setVoiceError(getErrorMessage(reason))
    }
  }

  const toggleMute = async () => {
    const room = voiceRoomRef.current
    if (!room || voiceState !== 'connected') return
    try {
      await room.localParticipant.setMicrophoneEnabled(!room.localParticipant.isMicrophoneEnabled)
      updateVoiceParticipants(room, channelType, channelId)
      setVoiceError('')
    } catch (reason) {
      setVoiceError(getErrorMessage(reason))
    }
  }

  const removeVoiceParticipant = async (targetUserId: string) => {
    if (!supabase) return
    const reason = window.prompt('Reason for removing this participant from voice (required):')
    if (!reason?.trim()) return
    setError('')
    try {
      const { error: moderationError } = await supabase.functions.invoke('voice-moderate', {
        body: { channelType, channelId, targetUserId, reason: reason.trim(), action: 'remove' },
      })
      if (moderationError) throw moderationError
    } catch (error) {
      setVoiceError(readableError(error))
    }
  }

  const muteVoiceParticipant = async (participant: ChatParticipant) => {
    if (!supabase || !participant.audioTrackSid) {
      setVoiceError('This participant has no active microphone track to mute.')
      return
    }
    const reason = window.prompt('Reason for muting this participant (required):')
    if (!reason?.trim()) return
    try {
      const { error: moderationError } = await supabase.functions.invoke('voice-moderate', {
        body: {
          channelType,
          channelId,
          targetUserId: participant.user_id,
          reason: reason.trim(),
          action: 'mute',
          trackSid: participant.audioTrackSid,
        },
      })
      if (moderationError) throw moderationError
    } catch (reasonError) {
      setVoiceError(readableError(reasonError))
    }
  }

  const refreshRestrictions = useCallback(async () => {
    try {
      const active = await getRoomChatRestrictions(roomId)
      setChatRestrictions(Object.fromEntries(active.map(row => [row.user_id, { expires_at: row.expires_at, reason: row.reason }])))
    } catch (reason) {
      setError(readableError(reason))
    }
  }, [roomId])

  useEffect(() => {
    if (!supabase || !userId) return
    const client = supabase
    const roomChannel = client.channel(`bidarena-chat-room-${roomId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'room_messages', filter: `room_id=eq.${roomId}` }, () => void handleIncomingMessage())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_restrictions', filter: `room_id=eq.${roomId}` }, () => {
        void refreshRestrictions()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_members', filter: `user_id=eq.${userId}` }, () => {
        void refreshTeamAccess()
      })
      .subscribe()
    const teamChannels = availableTeams.map(team => client.channel(`bidarena-chat-team-${team.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_messages', filter: `team_id=eq.${team.id}` }, () => {
        const active = activeChatRef.current
        if (active.open && active.tab === 'messages' && active.channelType === 'team' && active.channelId === team.id) void loadInitialMessagesRef.current()
        else void refreshUnreadRef.current()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_members', filter: `team_id=eq.${team.id}` }, () => {
        const active = activeChatRef.current
        if (team.owner_id === userId || team.id === active.channelId) {
          void getTeamChatMembers(team.id).then(setTeamMembers).catch(reason => setError(readableError(reason)))
        }
        void refreshTeamAccess()
      })
      .subscribe())
    void refreshUnreadRef.current()
    void refreshRestrictions()
    return () => {
      void client.removeChannel(roomChannel)
      teamChannels.forEach(channel => void client.removeChannel(channel))
    }
  }, [availableTeams, handleIncomingMessage, refreshRestrictions, refreshTeamAccess, roomId, userId])

  useEffect(() => {
    if (!supabase || !userId) return
    const client = supabase
    const presence = client.channel(`bidarena-presence:${roomId}`, {
      config: { private: true, presence: { key: userId } },
    })
    presence.on('presence', { event: 'sync' }, () => {
      const state = presence.presenceState<PresenceEntry>()
      setPresenceUsers(Object.values(state).flat().filter(entry => entry.userId !== userId))
    })
    presence.subscribe(async status => {
      if (status !== 'SUBSCRIBED') return
      const ownTeam = teams.find(team => team.owner_id === userId)
      try {
        await presence.track({
          userId,
          fullName: profile?.full_name || 'Player',
          avatarUrl: profile?.avatar_url ?? null,
          teamId: ownTeam?.id ?? null,
          teamName: ownTeam?.team_name ?? null,
          teamLogoUrl: ownTeam?.logo_url ?? null,
          voice: Boolean(voiceRoomRef.current && voiceState === 'connected' && channelType === 'room'),
          voiceChannelType: channelType,
          voiceChannelId: channelType === 'room' ? roomId : channelId,
        } satisfies PresenceEntry)
      } catch (reason) {
        setError(readableError(reason))
      }
    })
    return () => {
      void client.removeChannel(presence)
      setPresenceUsers([])
    }
  }, [channelId, channelType, profile?.avatar_url, profile?.full_name, roomId, teams, userId, voiceState])

  useEffect(() => {
    if (open && tab === 'messages') void loadInitialMessages()
  }, [channelId, channelType, loadInitialMessages, open, tab])

  useEffect(() => { void refreshTeamAccess() }, [refreshTeamAccess])

  useEffect(() => {
    if (channelType !== 'team' || !selectedTeam) {
      setTeamMembers([])
      return
    }
    void getTeamChatMembers(selectedTeam.id).then(setTeamMembers).catch(reason => setError(readableError(reason)))
  }, [channelType, selectedTeam?.id, selectedTeam])

  useEffect(() => {
    if (messages.length > previousMessageCount.current && stickToBottom.current) {
      endOfMessagesRef.current?.scrollIntoView({ behavior: previousMessageCount.current ? 'smooth' : 'auto' })
    }
    previousMessageCount.current = messages.length
  }, [messages])

  useEffect(() => {
    const updateTop = () => {
      const auctionCard = document.querySelector<HTMLElement>('.auction-live-panel')
      if (window.innerWidth > 1199 || !auctionCard) return
      setSheetTop(Math.max(100, auctionCard.getBoundingClientRect().bottom + 8))
    }
    updateTop()
    window.addEventListener('resize', updateTop)
    window.addEventListener('orientationchange', updateTop)
    return () => {
      window.removeEventListener('resize', updateTop)
      window.removeEventListener('orientationchange', updateTop)
    }
  }, [messages.length, open, tab])

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && voiceRoomRef.current) {
        void voiceRoomRef.current.localParticipant.setMicrophoneEnabled(false)
          .then(() => {
            const room = voiceRoomRef.current
            if (room) updateVoiceParticipants(room, channelType, channelId)
          })
          .catch(reason => setVoiceError(getErrorMessage(reason)))
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [channelId, channelType, updateVoiceParticipants])

  useEffect(() => () => {
    const room = voiceRoomRef.current
    voiceRoomRef.current = null
    if (room) void room.disconnect()
    for (const element of remoteAudioElementsRef.current) element.remove()
    remoteAudioElementsRef.current.clear()
  }, [])

  const waitingMembers = participants.filter(participant => (
    participant.user_id !== selectedTeam?.owner_id
    && !teamMembers.some(member => member.user_id === participant.user_id)
    && !teams.some(team => team.owner_id === participant.user_id)
  ))
  const voiceConnectedCount = voiceParticipants.length

  const onMessagesScroll = () => {
    const element = messagesRef.current
    if (element) stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 60
  }

  const renderMessage = (message: ChatMessage) => {
    const own = message.sender_id === userId
    const team = teams.find(item => item.owner_id === message.sender_id)
    return <article className={`communication-message ${own ? 'is-own' : ''} ${message.message_type === 'system' ? 'is-system' : ''}`} key={message.id}>
      {message.message_type === 'system'
        ? <p className="communication-system-message"><CircleDot size={13} />{message.message}</p>
        : <>
            <div className="communication-message-avatar">
              {message.sender?.avatar_url
                ? <img src={message.sender.avatar_url} alt="" loading="lazy" />
                : <span>{(message.sender?.full_name || 'P').slice(0, 1).toUpperCase()}</span>}
            </div>
            <div className="communication-message-content">
              <div className="communication-message-meta">
                <strong>{own ? 'You' : message.sender?.full_name || 'Player'}</strong>
                {team && <span className="communication-team-badge">{team.logo_url && <img src={team.logo_url} alt="" loading="lazy" />}{team.team_name}</span>}
                <time dateTime={message.created_at}>{new Date(message.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
              </div>
              {message.reply_to_message && <div className="communication-reply-quote">
                <strong>{message.reply_to_message.sender?.full_name || 'Player'}</strong>
                <span>{message.reply_to_message.message}</span>
              </div>}
              <p>{message.message}</p>
            </div>
            {message.sender_id !== userId && <button type="button" className="communication-icon-action communication-message-reply" onClick={() => {
                  setReplyingTo(message)
                  requestAnimationFrame(() => composeRef.current?.focus())
                }} aria-label={`Reply to ${message.sender?.full_name || 'player'}`} title="Reply"><Reply size={13} /></button>}
          </>}
    </article>
  }

  const renderVoiceParticipant = (participant: ChatParticipant, canModerate: boolean) => <div className="communication-voice-user" key={participant.user_id}>
    <span className={`communication-speaking-indicator ${participant.speaking ? 'is-speaking' : ''}`} />
    <div className="communication-message-avatar">
      {participant.avatar_url ? <img src={participant.avatar_url} alt="" loading="lazy" /> : <span>{participant.full_name.slice(0, 1).toUpperCase()}</span>}
    </div>
    <span className="communication-voice-name"><strong>{participant.user_id === userId ? 'You' : participant.full_name}</strong>{participant.team_name && <small>{participant.team_name}</small>}</span>
    <span className="communication-mic-state" aria-label={participant.muted ? 'Muted' : 'Microphone active'}>{participant.muted ? <MicOff size={15} /> : <Mic size={15} />}</span>
    {canModerate && participant.user_id !== userId && <>
      <button type="button" className="communication-icon-action" disabled={!participant.audioTrackSid} aria-label={`Mute ${participant.full_name}`} title="Mute microphone" onClick={() => void muteVoiceParticipant(participant)}><MicOff size={13} /></button>
      <button type="button" className="communication-icon-action" aria-label={`Remove ${participant.full_name} from voice`} onClick={() => void removeVoiceParticipant(participant.user_id)}><X size={14} /></button>
    </>}
  </div>

  return <>
    <button
      type="button"
      className={`auction-communication-launcher ${open ? 'is-open' : ''}`}
      aria-label={open ? 'Close auction communication' : `Open auction communication${unreadTotal ? `, ${unreadTotal} unread` : ''}`}
      aria-expanded={open}
      onClick={togglePanel}
    >
      {open ? <X size={20} /> : voiceState === 'connected' ? <Headphones size={20} /> : <MessageCircle size={20} />}
      <span>{open ? 'Close' : voiceState === 'connected' ? 'Voice on' : 'Chat & voice'}</span>
      {unreadTotal > 0 && <b>{unreadTotal > 99 ? '99+' : unreadTotal}</b>}
    </button>

    {open && <section
      className={`auction-communication-panel ${tab === 'voice' ? 'is-voice-panel' : 'is-chat-panel'}`}
      style={{ '--communication-sheet-top': `${sheetTop}px` } as React.CSSProperties}
      aria-label="Live auction communication"
    >
      <header className="communication-panel-heading">
        <h2>Communication</h2>
        <button type="button" aria-label="Close communication" onClick={() => setOpen(false)}><X size={19} /></button>
      </header>
      <div className="communication-tabs" role="tablist" aria-label="Communication type">
        <button type="button" role="tab" aria-selected={tab === 'messages'} className={tab === 'messages' ? 'is-active' : ''} onClick={() => setTab('messages')}>
          <MessageCircle size={15} />Messages{unreadTotal > 0 && <span>{unreadTotal > 99 ? '99+' : unreadTotal}</span>}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'voice'} className={tab === 'voice' ? 'is-active' : ''} onClick={() => setTab('voice')}>
          <Headphones size={15} />Voice{voiceState === 'connected' && <i />}
        </button>
      </div>
      {tab === 'messages' ? <div className="communication-channel-row">
        <span className="communication-online-count" aria-live="polite">
          {channelType === 'room' ? `${presenceUsers.length + 1} online` : `${authorizedTeamMembers.length} members`}
        </span>
        <label className="communication-select-wrap">
          <select
            value={channelType === 'room' ? 'room' : channelId}
            onChange={event => void setScope(event.target.value)}
            aria-label="Choose room or team communication"
          >
            <option value="room">Auction room</option>
            {availableTeams.map(team => <option value={team.id} key={team.id}>Private · {team.team_name}</option>)}
          </select><ChevronDown size={14} />
        </label>
      </div> : <label className="communication-scope">
        <span>Channel</span>
        <span className="communication-select-wrap"><select
          value={channelType === 'room' ? 'room' : channelId}
          onChange={event => void setScope(event.target.value)}
          aria-label="Choose room or team communication"
        >
          <option value="room">Auction room</option>
          {availableTeams.map(team => <option value={team.id} key={team.id}>Private · {team.team_name}</option>)}
        </select><ChevronDown size={14} /></span>
      </label>}

      {error && <div className="communication-inline-error" role="status"><AlertCircle size={14} />{error}<button type="button" onClick={() => setError('')} aria-label="Dismiss error"><X size={13} /></button></div>}

      {tab === 'messages' ? <div className="communication-chat">
        {channelType === 'team' && canManageTeam && <details className="communication-team-members">
          <summary><Users size={14} />Manage private team members</summary>
          <div className="communication-team-member-list">
            {teamMembers.map(member => <div key={member.user_id}><span>{member.full_name}</span><button type="button" disabled={managingMember} onClick={() => void removeTeamMember(member.user_id)} aria-label={`Remove ${member.full_name} from team chat`}><X size={13} /></button></div>)}
            {waitingMembers.length > 0 && <form onSubmit={event => { event.preventDefault(); void addTeamMember() }}>
              <select aria-label="Choose a room participant" value={memberToAdd} onChange={event => setMemberToAdd(event.target.value)}>
                <option value="">Add room participant…</option>
                {waitingMembers.map(participant => <option key={participant.user_id} value={participant.user_id}>{participant.profile?.full_name || 'Player'}</option>)}
              </select>
              <button type="submit" disabled={!memberToAdd || managingMember} aria-label="Add team member"><Plus size={14} /></button>
            </form>}
          </div>
        </details>}
        <div className="communication-messages" ref={messagesRef} onScroll={onMessagesScroll} aria-live="polite">
          {hasOlderMessages && <button type="button" className="communication-load-older" disabled={loadingOlder} onClick={() => void loadOlderMessages()}>
            {loadingOlder && <LoaderCircle size={13} className="is-spinning" />}Load older messages
          </button>}
          {loadingMessages && messages.length === 0 && <p className="communication-empty"><LoaderCircle size={16} className="is-spinning" />Loading messages…</p>}
          {!loadingMessages && messages.length === 0 && <p className="communication-empty"><MessageCircle size={19} />No messages yet. Say hello to your room.</p>}
          {messages.map(renderMessage)}
          <div ref={endOfMessagesRef} />
        </div>
        <form className="communication-compose" onSubmit={event => void send(event)}>
          {replyingTo && <div className="communication-replying">
            <div><strong>Replying to {replyingTo.sender?.full_name || 'Player'}</strong><span>{replyingTo.message}</span></div>
            <button type="button" onClick={() => setReplyingTo(null)} aria-label="Cancel reply"><X size={14} /></button>
          </div>}
          <textarea
            ref={composeRef}
            value={draft}
            onChange={event => setDraft(event.target.value.slice(0, 1000))}
            placeholder={channelType === 'room' ? 'Message the auction room…' : 'Message your team…'}
            aria-label="Chat message"
            maxLength={1000}
            rows={1}
            disabled={Boolean(ownChatRestriction)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }}
          />
          <button type="submit" className="communication-send" aria-label="Send message" disabled={sending || Boolean(ownChatRestriction) || !draft.trim()}>
            {sending ? <LoaderCircle size={17} className="is-spinning" /> : <Send size={17} />}
          </button>
          {ownChatRestriction && <small>Chat restricted until {new Date(ownChatRestriction.expires_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small>}
        </form>
      </div> : <div className="communication-voice">
        <div className="communication-voice-status">
          <span className={`communication-voice-status-dot status-${voiceState}`} />
          <div><strong>{voiceState === 'connected' ? 'Connected' : voiceState === 'connecting' ? 'Connecting…' : voiceState === 'reconnecting' ? 'Reconnecting…' : voiceState === 'disconnected' ? 'Disconnected' : 'Voice is off'}</strong></div>
          {voiceState === 'connected' && <span className="communication-voice-count"><Users size={13} />{voiceConnectedCount}</span>}
        </div>
        {voiceError && <p className="communication-voice-error" role="alert">{voiceError}</p>}
        {voiceState === 'connected'
          ? <div className="communication-voice-controls">
              <button type="button" className={voiceRoom?.localParticipant.isMicrophoneEnabled ? 'is-live' : ''} onClick={() => void toggleMute()}>
                {voiceRoom?.localParticipant.isMicrophoneEnabled ? <Mic size={18} /> : <MicOff size={18} />}
                {voiceRoom?.localParticipant.isMicrophoneEnabled ? 'Mute microphone' : 'Unmute microphone'}
              </button>
              <button type="button" className="communication-leave-voice" onClick={() => void disconnectVoice()}><PhoneOff size={17} />Leave voice</button>
            </div>
          : <button type="button" className="communication-join-voice" disabled={voiceState === 'connecting' || !channelId} onClick={() => void joinVoice()}>
              {voiceState === 'connecting' ? <LoaderCircle size={17} className="is-spinning" /> : <Mic size={17} />}
              {voiceState === 'disconnected' ? 'Reconnect to voice' : 'Join voice chat'}
            </button>}
        <div className="communication-voice-users">
          {voiceParticipants.some(participant => participant.user_id !== userId)
            ? voiceParticipants.filter(participant => participant.user_id !== userId).map(participant => renderVoiceParticipant(participant,
              channelType === 'room' ? isHost : canManageTeam))
            : <p className="communication-empty"><Volume2 size={15} />Waiting for others to join</p>}
        </div>
      </div>}
    </section>}

    {!open && voiceState === 'connected' && <div className="auction-voice-compact-status" role="status">
      <span className="communication-online-dot is-online" /><Headphones size={14} />Voice connected · {voiceConnectedCount}
      <button type="button" onClick={() => { setOpen(true); setTab('voice') }}>Manage</button>
    </div>}
  </>
}
