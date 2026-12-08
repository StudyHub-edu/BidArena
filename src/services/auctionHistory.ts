import { supabase } from '../lib/supabase'

export interface AuctionHistoryPlayer {
  player_id: string
  name: string
  country: string | null
  role: string
  photo_url: string | null
  purchase_price: number
  purchased_at: string
}

export interface UserAuctionHistory {
  id: string
  auction_room_id: string
  room_name: string
  auction_date: string
  match_format: string
  team_name: string | null
  players: AuctionHistoryPlayer[]
}

function client() {
  if (!supabase) throw new Error('Supabase is not configured.')
  return supabase
}

export async function getMyAuctionHistory(): Promise<UserAuctionHistory[]> {
  const { data, error } = await client().from('user_auction_history')
    .select('id,auction_room_id,room_name,auction_date,match_format,team_name,players')
    .order('auction_date', { ascending: false })
    .limit(50)
  if (error) throw error
  return (data ?? []) as UserAuctionHistory[]
}

export async function deleteMyAuctionHistory(historyId: string): Promise<void> {
  const { data, error } = await client().from('user_auction_history')
    .delete()
    .eq('id', historyId)
    .select('id')
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Auction history record not found or you do not have permission to delete it.')
}
