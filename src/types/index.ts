export type MatchFormat = 'T20' | 'ODI' | 'Test'
export type RoomStatus = 'waiting' | 'live' | 'completed'
export interface Profile { id:string; full_name:string; username:string|null; avatar_url:string|null; team_name?:string; team_profile_url?:string|null; created_at:string; updated_at:string }
export interface AuctionRoom { id:string; room_name:string; room_code:string; host_id:string; match_format:MatchFormat; max_teams:number; team_purse:number; min_squad_size:number; max_squad_size:number; min_base_price:number; bid_increment:number; countdown_seconds:number; status:RoomStatus; created_at:string; updated_at:string; host?:Pick<Profile,'full_name'|'username'|'avatar_url'>|null }
export interface RoomParticipant { id:string; room_id:string; user_id:string; joined_at:string; profile?:Pick<Profile,'full_name'|'username'|'avatar_url'>|null }
export interface Team { id:string; room_id:string; owner_id:string; team_name:string; logo_url:string|null; created_at:string; updated_at:string; owner?:Pick<Profile,'full_name'|'username'|'avatar_url'>|null; room?:Pick<AuctionRoom,'room_name'|'team_purse'|'max_squad_size'>|null }

export type RoomPreview = Pick<AuctionRoom, 'id' | 'room_name' | 'room_code' | 'host_id' | 'match_format' | 'max_teams' | 'status'> & { participant_count: number; host?: Pick<Profile, 'full_name' | 'username' | 'avatar_url'> | null }
