import type { AuctionRoom, Profile, Team } from './index'

export type AuctionPlayerStatus = 'queued' | 'live' | 'sold' | 'unsold' | 'removed'
export type AuctionStateStatus = 'waiting' | 'ready' | 'live' | 'paused' | 'completed'

export interface PlayerFormatStats {
  id: string
  player_id: string
  format: AuctionRoom['match_format']
  matches: number | null
  batting_innings: number | null
  runs: number | null
  fours: number | null
  sixes: number | null
  highest_score: string | null
  batting_average: number | null
  strike_rate: number | null
  centuries: number | null
  half_centuries: number | null
  bowling_innings: number | null
  overs: number | null
  wickets: number | null
  bowling_average: number | null
  economy_rate: number | null
  best_bowling: string | null
  catches: number | null
  stumpings: number | null
}

export interface AuctionPlayer {
  id: string
  room_id: string
  player_id: string
  base_price: number
  auction_order: number
  status: AuctionPlayerStatus
  sold_team_id: string | null
  sold_price: number | null
  round_number: number
  reauction_discount_percent: number
  reauction_excluded_team_id: string | null
  reauction_original_base_price: number | null
  player: {
    id: string
    external_id: string | null
    name: string
    photo_search_name: string | null
    photo_url: string | null
    country: string | null
    age: number | null
    batting_hand: string | null
    bowling_style: string | null
    role: string
    speciality: string | null
    base_price: number
    player_format_stats: PlayerFormatStats[]
  }
}

export interface AuctionState {
  room_id: string
  current_player_id: string | null
  current_bid: number
  highest_bid_team_id: string | null
  countdown_ends_at: string | null
  paused_remaining_seconds: number | null
  status: AuctionStateStatus
  minimum_squad_reauction_started: boolean
  current: AuctionPlayer | null
  highest_team: Pick<Team, 'id' | 'team_name' | 'logo_url'> | null
}

export interface AuctionBudget {
  room_id: string
  team_id: string
  initial_purse: number
  spent: number
  trade_cash_balance: number
  team: Pick<Team, 'id' | 'team_name' | 'logo_url' | 'owner_id'> & {
    owner: Pick<Profile, 'full_name'> | null
  }
}

export interface AuctionBid {
  id: string
  auction_player_id: string
  team_id: string
  bidder_id: string
  amount: number
  accepted: boolean
  created_at: string
  team: Pick<Team, 'team_name'> | null
  player: Pick<AuctionPlayer['player'], 'name'> | null
  bidder: Pick<Profile, 'full_name'> | null
}

export interface AuctionPurchase {
  id: string
  team_id: string
  player_id: string
  purchase_price: number
  purchased_at: string
  player: Pick<AuctionPlayer['player'], 'name' | 'photo_url' | 'country' | 'role'> | null
  team: Pick<Team, 'team_name'> | null
}

export interface AuctionSnapshot {
  state: AuctionState | null
  lots: AuctionPlayer[]
  bids: AuctionBid[]
  budgets: AuctionBudget[]
  purchases: AuctionPurchase[]
  serverNow: string
}

export interface PlayerCatalogEntry {
  id: string
  external_id: string | null
  created_by: string | null
  name: string
  photo_search_name: string | null
  photo_url: string | null
  country: string | null
  age: number | null
  batting_hand: string | null
  bowling_style: string | null
  role: string
  speciality: string | null
  base_price: number
  player_format_stats: PlayerFormatStats[]
  inPool?: boolean
}

export interface PlayerImportRow {
  external_id: string
  name: string
  photo_search_name: string | null
  photo_url: string | null
  country: string
  age: number | null
  batting_hand: string | null
  bowling_style: string | null
  role: string
  speciality: string | null
  base_price: number
  stats?: Partial<Record<AuctionRoom['match_format'], Record<string, unknown>>>
}
