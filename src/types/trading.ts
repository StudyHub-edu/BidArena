import type { AuctionRoom, MatchFormat, Profile } from './index'

export type TradeStatus = 'pending' | 'countered' | 'accepted' | 'rejected' | 'withdrawn' | 'expired' | 'cancelled'

export interface TradingRoom extends Pick<AuctionRoom,
  'id' | 'room_name' | 'room_code' | 'host_id' | 'match_format' | 'status' | 'min_squad_size' | 'max_squad_size'> {
  trading_enabled: boolean
  trading_duration_minutes: number
}

export interface TradingTeam {
  id: string
  room_id: string
  owner_id: string
  team_name: string
  logo_url: string | null
}

export interface TradePlayer {
  id: string
  trade_id: string
  player_id: string
  current_team_id: string
  direction: 'sender_offers' | 'receiver_offers'
  original_purchase_price: number
  player: {
    id: string
    name: string
    photo_url: string | null
    country: string | null
    role: string
    speciality: string | null
  } | null
}

export interface TradeProposal {
  id: string
  room_id: string
  trading_window_id: string
  sender_team_id: string
  receiver_team_id: string
  created_by: string
  status: TradeStatus
  cash_from_sender: number
  cash_from_receiver: number
  message: string
  parent_trade_id: string | null
  created_at: string
  expires_at: string
  sender_team: TradingTeam | null
  receiver_team: TradingTeam | null
  trade_players: TradePlayer[]
}

export interface TradePurchase {
  id: string
  room_id: string
  team_id: string
  player_id: string
  purchase_price: number
  player: (NonNullable<TradePlayer['player']> & {
    player_format_stats?: Array<{
      format: MatchFormat
      matches: number | null
      runs: number | null
      wickets: number | null
      batting_average: number | null
      economy_rate: number | null
      strike_rate: number | null
    }>
  }) | null
}

export interface TradingBudget {
  room_id: string
  team_id: string
  initial_purse: number
  spent: number
  trade_cash_balance: number
  team: TradingTeam | null
}

export interface TradingWindow {
  id: string
  room_id: string
  status: 'open' | 'closed'
  opened_by: string
  opened_at: string
  closes_at: string
  closed_at: string | null
}

export interface CompletedTrade {
  id: string
  room_id: string
  original_trade_id: string
  sender_team_id: string
  receiver_team_id: string
  completed_by: string
  completed_at: string
  final_transaction_data: Record<string, unknown>
}

export interface TradeMessage {
  id: string
  trade_id: string
  sender_id: string
  message: string
  created_at: string
  sender: Pick<Profile, 'full_name' | 'avatar_url'> | null
}

export interface TradeNotification {
  id: string
  room_id: string
  trade_id: string | null
  kind: string
  message: string
  created_at: string
  read_at: string | null
}

export interface TradingActivity {
  id: string
  trade_id: string | null
  actor_id: string | null
  action: string
  details: Record<string, unknown>
  created_at: string
}

export interface TradingRoomData {
  room: TradingRoom
  auctionComplete: boolean
  teams: TradingTeam[]
  authorizedTeamIds: string[]
  budgets: TradingBudget[]
  purchases: TradePurchase[]
  windows: TradingWindow[]
  proposals: TradeProposal[]
  completedTrades: CompletedTrade[]
  reports: Array<{ id: string; trade_id: string; reporter_id: string; reason: string; created_at: string; reviewed_at: string | null }>
  tradingMembers: Array<{ user_id: string; full_name: string; suspended: boolean; reason: string | null }>
  activity: TradingActivity[]
}

export type TradingFormat = MatchFormat
