import { supabase } from '../lib/supabase'
import type {
  AuctionBid,
  AuctionBudget,
  AuctionPlayer,
  AuctionPurchase,
  AuctionState,
  AuctionSnapshot,
  PlayerCatalogEntry,
  PlayerImportRow,
} from '../types/auction'

function client() {
  if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables and restart the app.')
  return supabase
}

function firstRelation(value: unknown): unknown {
  return Array.isArray(value) ? value[0] ?? null : value ?? null
}

function rowValue(value: unknown, label: string): Record<string, unknown> {
  const row = firstRelation(value)
  if (typeof row !== 'object' || row === null) throw new Error(`The database did not return ${label}.`)
  return row as Record<string, unknown>
}

function normalizePlayer(value: unknown): AuctionPlayer['player'] {
  const player = rowValue(value, 'the auction player profile')
  return {
    ...player,
    player_format_stats: Array.isArray(player.player_format_stats) ? player.player_format_stats : [],
  } as AuctionPlayer['player']
}

function normalizeLot(value: unknown): AuctionPlayer {
  const lot = rowValue(value, 'an auction player')
  return { ...lot, player: normalizePlayer(lot.player) } as AuctionPlayer
}

export interface PopularAuctionPlayer {
  player_id: string
  name: string
  country: string | null
  role: string
  photo_url: string | null
  base_price: number
  auction_count: number
  sold_count: number
}

export async function getAuctionSnapshot(roomId: string): Promise<AuctionSnapshot> {
  const db = client()
  const [stateResult, lotsResult, bidsResult, budgetsResult, purchasesResult, timeResult] = await Promise.all([
    db.from('auction_state')
      .select('*, current:auction_players!auction_state_current_player_id_fkey(*, player:players!auction_players_player_id_fkey(*, player_format_stats(*))), highest_team:teams!auction_state_highest_bid_team_id_fkey(id,team_name,logo_url)')
      .eq('room_id', roomId)
      .maybeSingle(),
    db.from('auction_players')
      .select('*, player:players!auction_players_player_id_fkey(*, player_format_stats(*))')
      .eq('room_id', roomId)
      .neq('status', 'removed')
      .order('auction_order', { ascending: true }),
    db.from('bids')
      .select('id,auction_player_id,team_id,bidder_id,amount,accepted,created_at,team:teams!bids_team_id_fkey(team_name),player:players!bids_player_id_fkey(name),bidder:profiles!bids_bidder_id_fkey(full_name)')
      .eq('room_id', roomId)
      .order('created_at', { ascending: false })
      .limit(40),
    db.from('auction_team_budgets')
      .select('room_id,team_id,initial_purse,spent,trade_cash_balance,team:teams!auction_team_budgets_team_id_fkey(id,team_name,logo_url,owner_id,owner:profiles!teams_owner_id_fkey(full_name))')
      .eq('room_id', roomId)
      .order('team_id'),
    db.from('team_purchases')
      .select('id,team_id,player_id,purchase_price,purchased_at,player:players!team_purchases_player_id_fkey(name,photo_url,country,role),team:teams!team_purchases_team_id_fkey(team_name)')
      .eq('room_id', roomId)
      .order('purchased_at', { ascending: false }),
    db.rpc('get_auction_server_time', { p_room_id: roomId }),
  ])
  for (const result of [stateResult, lotsResult, bidsResult, budgetsResult, purchasesResult, timeResult]) {
    if (result.error) throw result.error
  }
  if (typeof timeResult.data !== 'string') throw new Error('The server did not return an auction timestamp.')
  const stateRow = stateResult.data ? stateResult.data as Record<string, unknown> : null
  const state = stateRow ? {
    ...stateRow,
    current: firstRelation(stateRow.current) ? normalizeLot(stateRow.current) : null,
    highest_team: firstRelation(stateRow.highest_team),
  } as AuctionState : null
  const bids = (bidsResult.data ?? []).map(value => {
    const row = value as Record<string, unknown>
    return {
      ...row,
      team: firstRelation(row.team),
      player: firstRelation(row.player),
      bidder: firstRelation(row.bidder),
    } as AuctionBid
  })
  const budgets = (budgetsResult.data ?? []).map(value => {
    const row = value as Record<string, unknown>
    const team = rowValue(row.team, 'a team budget')
    return {
      ...row,
      team: { ...team, owner: firstRelation(team.owner) },
    } as AuctionBudget
  })
  const purchases = (purchasesResult.data ?? []).map(value => {
    const row = value as Record<string, unknown>
    return {
      ...row,
      player: firstRelation(row.player),
      team: firstRelation(row.team),
    } as AuctionPurchase
  })
  return {
    state,
    lots: (lotsResult.data ?? []).map(normalizeLot),
    bids,
    budgets,
    purchases,
    serverNow: timeResult.data,
  }
}

export async function searchAuctionCatalog(roomId: string, search: string, role: string, country: string, speciality: string): Promise<PlayerCatalogEntry[]> {
  const db = client()
  let query = db.from('players').select('*, player_format_stats(*)').order('name').limit(80)
  if (search.trim()) query = query.ilike('name', `%${search.trim()}%`)
  if (role) query = query.eq('role', role)
  if (country) query = query.eq('country', country)
  if (speciality) query = query.eq('speciality', speciality)
  const [{ data, error }, { data: pool, error: poolError }] = await Promise.all([
    query,
    db.from('auction_players').select('player_id').eq('room_id', roomId).neq('status', 'removed'),
  ])
  if (error) throw error
  if (poolError) throw poolError
  const inPool = new Set((pool ?? []).map(item => item.player_id))
  return ((data ?? []) as PlayerCatalogEntry[]).map(player => ({
    ...player,
    inPool: inPool.has(player.id),
  })) as PlayerCatalogEntry[]
}

export async function getPopularAuctionPlayers(limit = 12): Promise<PopularAuctionPlayer[]> {
  const { data, error } = await client().rpc('get_popular_auction_players', { p_limit: limit })
  if (error) throw error
  return (data ?? []) as PopularAuctionPlayer[]
}

export async function importPlayerCatalog(roomId: string, rows: PlayerImportRow[], onProgress: (done: number, total: number) => void) {
  const db = client()
  const batchSize = 200
  let done = 0
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize)
    const { data, error } = await db.rpc('import_player_catalog', { p_room_id: roomId, p_players: batch })
    if (error) throw error
    done += Number(data)
    onProgress(done, rows.length)
  }
}

export async function addPlayerToAuction(roomId: string, playerId: string, basePrice: number, order?: number) {
  const { data, error } = await client().rpc('add_auction_player', {
    p_room_id: roomId,
    p_player_id: playerId,
    p_base_price: basePrice,
    p_auction_order: order ?? null,
  })
  if (error) throw error
  return data as string
}

export async function removePlayerFromAuction(roomId: string, auctionPlayerId: string) {
  const { error } = await client().rpc('remove_auction_player', { p_room_id: roomId, p_auction_player_id: auctionPlayerId })
  if (error) throw error
}

export async function reorderAuctionPlayer(roomId: string, auctionPlayerId: string, newOrder: number) {
  const { error } = await client().rpc('reorder_auction_player', {
    p_room_id: roomId,
    p_auction_player_id: auctionPlayerId,
    p_new_order: newOrder,
  })
  if (error) throw error
}

export async function saveCustomAuctionPlayer(roomId: string, player: Record<string, unknown>, stats: Record<string, unknown>) {
  const { data, error } = await client().rpc('save_custom_auction_player', {
    p_room_id: roomId,
    p_player: player,
    p_stats: stats,
  })
  if (error) throw error
  return data as string
}

export async function startAuction(roomId: string) {
  const { error } = await client().rpc('start_auction', { p_room_id: roomId })
  if (error) throw error
}

export async function startAuctionCountdown(roomId: string) {
  const { error } = await client().rpc('start_auction_countdown', { p_room_id: roomId })
  if (error) throw error
}

export async function getQueuedAuctionPlayerCount(roomId: string) {
  const { count, error } = await client()
    .from('auction_players')
    .select('id', { count: 'exact', head: true })
    .eq('room_id', roomId)
    .eq('status', 'queued')
  if (error) throw error
  return count ?? 0
}

export async function placeAuctionBid(roomId: string, teamId: string, expectedAmount: number, requestId: string) {
  const { error } = await client().rpc('place_auction_bid', {
    p_room_id: roomId,
    p_team_id: teamId,
    p_expected_amount: expectedAmount,
    p_request_id: requestId,
  })
  if (error) throw error
}

export async function controlAuction(roomId: string, action: 'pause' | 'resume' | 'next' | 'unsold_round' | 'mark_unsold' | 'end') {
  const { error } = await client().rpc('control_auction', { p_room_id: roomId, p_action: action })
  if (error) throw error
}

export async function settleExpiredAuction(roomId: string) {
  const { data, error } = await client().rpc('settle_expired_auction', { p_room_id: roomId })
  if (error) throw error
  return Boolean(data)
}
