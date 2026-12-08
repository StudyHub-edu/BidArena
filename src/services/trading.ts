import { supabase } from '../lib/supabase'
import type {
  CompletedTrade,
  TradeMessage,
  TradeNotification,
  TradeProposal,
  TradingBudget,
  TradingRoom,
  TradingRoomData,
  TradingTeam,
  TradingWindow,
} from '../types/trading'

function client() {
  if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables and restart the app.')
  return supabase
}

export async function getTradingRooms(userId: string): Promise<TradingRoom[]> {
  const db = client()
  const { data: memberships, error: membershipError } = await db.from('room_participants').select('room_id').eq('user_id', userId)
  if (membershipError) throw membershipError
  const roomIds = [...new Set((memberships ?? []).map(row => row.room_id))]
  if (roomIds.length === 0) return []
  const { data, error } = await db.from('auction_rooms')
    .select('id,room_name,room_code,host_id,match_format,status,min_squad_size,max_squad_size,trading_enabled,trading_duration_minutes')
    .in('id', roomIds)
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as TradingRoom[]
}

export async function loadTradingRoom(roomId: string, userId: string): Promise<TradingRoomData> {
  const db = client()
  const { error: expiryError } = await db.rpc('expire_room_trade_proposals', {
    p_room_id: roomId,
    p_force: false,
  })
  if (expiryError) throw expiryError
  const [roomResult, auctionResult, auctionPlayersResult, teamsResult, budgetResult, purchasesResult, windowsResult, offersResult, historyResult, reportsResult, membershipsResult, participantsResult, suspensionsResult, activityResult] = await Promise.all([
    db.from('auction_rooms')
      .select('id,room_name,room_code,host_id,match_format,status,min_squad_size,max_squad_size,trading_enabled,trading_duration_minutes')
      .eq('id', roomId).single(),
    db.from('auction_state').select('status').eq('room_id', roomId).maybeSingle(),
    db.from('auction_players').select('status').eq('room_id', roomId),
    db.from('teams')
      .select('id,room_id,owner_id,team_name,logo_url')
      .eq('room_id', roomId)
      .order('created_at'),
    db.from('auction_team_budgets')
      .select('room_id,team_id,initial_purse,spent,trade_cash_balance,team:teams!auction_team_budgets_team_id_fkey(id,room_id,owner_id,team_name,logo_url)')
      .eq('room_id', roomId),
    db.from('team_purchases')
      .select('id,room_id,team_id,player_id,purchase_price,player:players!team_purchases_player_id_fkey(id,name,photo_url,country,role,speciality,player_format_stats(format,matches,runs,wickets,batting_average,economy_rate,strike_rate))')
      .eq('room_id', roomId)
      .order('purchased_at', { ascending: false }),
    db.from('trading_windows')
      .select('id,room_id,status,opened_by,opened_at,closes_at,closed_at')
      .eq('room_id', roomId)
      .order('opened_at', { ascending: false }),
    db.from('trade_proposals')
      .select('*,sender_team:teams!trade_proposals_sender_team_id_fkey(id,room_id,owner_id,team_name,logo_url),receiver_team:teams!trade_proposals_receiver_team_id_fkey(id,room_id,owner_id,team_name,logo_url),trade_players(*,player:players!trade_players_player_id_fkey(id,name,photo_url,country,role,speciality))')
      .eq('room_id', roomId)
      .order('created_at', { ascending: false }),
    db.from('completed_trades')
      .select('*')
      .eq('room_id', roomId)
      .order('completed_at', { ascending: false }),
    db.from('trade_reports')
      .select('id,trade_id,reporter_id,reason,created_at,reviewed_at')
      .eq('room_id', roomId)
      .is('reviewed_at', null)
      .order('created_at', { ascending: false }),
    db.from('team_members').select('team_id').eq('user_id', userId),
    db.from('room_participants')
      .select('user_id,profile:profiles!room_participants_user_id_fkey(full_name)')
      .eq('room_id', roomId),
    db.from('trade_suspensions').select('user_id,reason').eq('room_id', roomId),
    db.from('trade_audit_logs').select('id,trade_id,actor_id,action,details,created_at').eq('room_id', roomId).order('created_at', { ascending: false }).limit(20),
  ])
  for (const result of [roomResult, auctionResult, auctionPlayersResult, teamsResult, budgetResult, purchasesResult, windowsResult, offersResult, historyResult, reportsResult, membershipsResult, participantsResult, suspensionsResult, activityResult]) {
    if (result.error) throw result.error
  }
  const teamIds = (teamsResult.data ?? []).map(team => team.id)
  let teamMemberRows: Array<{ team_id: string; user_id: string }> = []
  if (teamIds.length) {
    const { data, error } = await db.from('team_members').select('team_id,user_id').in('team_id', teamIds)
    if (error) throw error
    teamMemberRows = data ?? []
  }
  const room = roomResult.data as TradingRoom
  const normalizeRelation = <T,>(value: T | T[] | null): T | null => Array.isArray(value) ? value[0] ?? null : value
  const budgets = (budgetResult.data ?? []).map(row => ({
    ...row,
    team: normalizeRelation(row.team),
  })) as TradingBudget[]
  const proposals = (offersResult.data ?? []).map(row => ({
    ...row,
    sender_team: normalizeRelation(row.sender_team),
    receiver_team: normalizeRelation(row.receiver_team),
    trade_players: (row.trade_players ?? []).map((playerRow: Record<string, unknown>) => ({
      ...playerRow,
      player: normalizeRelation(playerRow.player),
    })),
  })) as TradeProposal[]
  const suspendedUsers = new Map((suspensionsResult.data ?? []).map(row => [row.user_id, row.reason]))
  const roomPeople = (participantsResult.data ?? []).map(row => ({
    user_id: row.user_id,
    full_name: normalizeRelation(row.profile)?.full_name ?? 'Team member',
  }))
  const tradingUserIds = new Set([
    ...(teamsResult.data ?? []).map(team => team.owner_id),
    ...teamMemberRows.map(row => row.user_id),
  ])
  return {
    room,
    auctionComplete: room.status === 'completed'
      && auctionResult.data?.status === 'completed'
      && (auctionPlayersResult.data?.length ?? 0) > 0
      && auctionPlayersResult.data?.every(player => player.status === 'sold') === true,
    teams: (teamsResult.data ?? []) as TradingTeam[],
    authorizedTeamIds: [
      ...(teamsResult.data ?? []).filter(team => team.owner_id === userId).map(team => team.id),
      ...(membershipsResult.data ?? []).map(row => row.team_id),
    ],
    budgets,
    purchases: (purchasesResult.data ?? []).map(row => ({
      ...row,
      player: normalizeRelation(row.player),
    })) as TradingRoomData['purchases'],
    windows: (windowsResult.data ?? []) as TradingWindow[],
    proposals,
    completedTrades: (historyResult.data ?? []) as CompletedTrade[],
    reports: reportsResult.data ?? [],
    tradingMembers: roomPeople.filter(person => tradingUserIds.has(person.user_id)).map(person => ({
      ...person,
      suspended: suspendedUsers.has(person.user_id),
      reason: suspendedUsers.get(person.user_id) ?? null,
    })),
    activity: (activityResult.data ?? []) as TradingRoomData['activity'],
  }
}

export async function getTradeMessages(tradeId: string): Promise<TradeMessage[]> {
  const { data, error } = await client().from('trade_messages')
    .select('id,trade_id,sender_id,message,created_at,sender:profiles!trade_messages_sender_id_fkey(full_name,avatar_url)')
    .eq('trade_id', tradeId)
    .order('created_at')
  if (error) throw error
  return (data ?? []).map(row => ({
    ...row,
    sender: Array.isArray(row.sender) ? row.sender[0] ?? null : row.sender,
  })) as TradeMessage[]
}

export async function sendTradeMessage(tradeId: string, message: string): Promise<void> {
  const { error } = await client().rpc('send_trade_message', { p_trade_id: tradeId, p_message: message })
  if (error) throw error
}

export async function configureRoomTrading(roomId: string, enabled: boolean, durationMinutes: number): Promise<void> {
  const { error } = await client().rpc('configure_room_trading', {
    p_room_id: roomId,
    p_enabled: enabled,
    p_duration_minutes: durationMinutes,
  })
  if (error) throw error
}

export async function manageTradingWindow(roomId: string, action: 'open' | 'close', durationMinutes?: number): Promise<void> {
  const { error } = await client().rpc('manage_trading_window', {
    p_room_id: roomId,
    p_action: action,
    p_duration_minutes: durationMinutes ?? null,
  })
  if (error) throw error
}

export interface TradeProposalInput {
  roomId: string
  senderTeamId: string
  receiverTeamId: string
  senderPlayerIds: string[]
  receiverPlayerIds: string[]
  cashFromSender: number
  cashFromReceiver: number
  message: string
  parentTradeId?: string
}

export async function createTradeProposal(input: TradeProposalInput): Promise<void> {
  const { error } = await client().rpc('create_trade_proposal', {
    p_room_id: input.roomId,
    p_sender_team_id: input.senderTeamId,
    p_receiver_team_id: input.receiverTeamId,
    p_sender_player_ids: input.senderPlayerIds,
    p_receiver_player_ids: input.receiverPlayerIds,
    p_cash_from_sender: input.cashFromSender,
    p_cash_from_receiver: input.cashFromReceiver,
    p_message: input.message,
    p_parent_trade_id: input.parentTradeId ?? null,
  })
  if (error) throw error
}

export async function respondToTrade(tradeId: string, action: 'accept' | 'reject' | 'withdraw'): Promise<string> {
  const { data, error } = await client().rpc('respond_to_trade', { p_trade_id: tradeId, p_action: action })
  if (error) throw error
  if (typeof data !== 'string') throw new Error('The server did not confirm the trade response.')
  return data
}

export async function reportTrade(tradeId: string, reason: string): Promise<void> {
  const { error } = await client().rpc('report_trade', { p_trade_id: tradeId, p_reason: reason })
  if (error) throw error
}

export async function reviewTradeReport(reportId: string): Promise<void> {
  const { error } = await client().rpc('review_trade_report', { p_report_id: reportId })
  if (error) throw error
}

export async function setTradeSuspension(roomId: string, userId: string, suspended: boolean, reason = ''): Promise<void> {
  const { error } = await client().rpc('set_trade_suspension', {
    p_room_id: roomId,
    p_user_id: userId,
    p_suspended: suspended,
    p_reason: reason,
  })
  if (error) throw error
}

export async function getTradeNotifications(userId: string): Promise<TradeNotification[]> {
  const { data, error } = await client().from('trade_notifications')
    .select('id,room_id,trade_id,kind,message,created_at,read_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(30)
  if (error) throw error
  return (data ?? []) as TradeNotification[]
}

export async function markTradeNotificationRead(notificationId: string): Promise<void> {
  const { error } = await client().rpc('mark_trade_notification_read', { p_notification_id: notificationId })
  if (error) throw error
}
