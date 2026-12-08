import { supabase } from '../lib/supabase'
import type { AnalysisWeight, PlayingXIData, RoomTeamVote, TeamAnalysis, XIPlayer, XISelection, XISettings, XISubmission } from '../types/playingXI'

function client() {
  if (!supabase) throw new Error('Supabase is not configured. Add the required environment variables and restart the app.')
  return supabase
}

function one<T>(relation: T | T[] | null): T | null {
  return Array.isArray(relation) ? relation[0] ?? null : relation
}

export async function loadPlayingXI(roomId: string, userId: string, preferredTeamId?: string): Promise<PlayingXIData> {
  const db = client()
  const { error: expiryError } = await db.rpc('expire_room_trade_proposals', {
    p_room_id: roomId,
    p_force: false,
  })
  if (expiryError) throw expiryError
  const roomResult = await db.from('auction_rooms')
    .select('id,room_name,host_id,match_format,status,max_squad_size,trading_enabled')
    .eq('id', roomId).single()
  if (roomResult.error) throw roomResult.error

  const [teamsResult, memberResult, settingsResult, submissionsResult, weightsResult, analysesResult, auctionStateResult, auctionPlayersResult, tradingWindowsResult, pendingTradesResult] = await Promise.all([
    db.from('teams')
      .select('id,room_id,owner_id,team_name,logo_url,owner:profiles!teams_owner_id_fkey(full_name)')
      .eq('room_id', roomId).order('created_at'),
    db.from('team_members').select('team_id').eq('user_id', userId),
    db.from('playing_xi_settings').select('*').eq('room_id', roomId).maybeSingle(),
    db.from('playing_xi_submissions')
      .select('id,room_id,team_id,submitted_by,status,submitted_at,updated_at,team:teams!playing_xi_submissions_team_id_fkey(id,team_name,logo_url,owner_id)')
      .eq('room_id', roomId).order('updated_at', { ascending: false }),
    db.from('analysis_weights').select('category,weight').eq('room_id', roomId).eq('match_format', roomResult.data.match_format),
    db.from('team_analysis')
      .select('*,team:teams!team_analysis_team_id_fkey(id,team_name,logo_url,owner:profiles!teams_owner_id_fkey(full_name))')
      .eq('room_id', roomId).eq('match_format', roomResult.data.match_format).order('overall_score', { ascending: false }),
    db.from('auction_state').select('status').eq('room_id', roomId).maybeSingle(),
    db.from('auction_players').select('status').eq('room_id', roomId),
    db.from('trading_windows').select('id,status').eq('room_id', roomId),
    db.from('trade_proposals').select('id').eq('room_id', roomId).eq('status', 'pending').limit(1),
  ])
  for (const result of [teamsResult, memberResult, settingsResult, submissionsResult, weightsResult, analysesResult, auctionStateResult, auctionPlayersResult, tradingWindowsResult, pendingTradesResult]) {
    if (result.error) throw result.error
  }
  const teams = (teamsResult.data ?? []).map(team => ({
    ...team,
    owner: one(team.owner),
  }))
  const isHost = roomResult.data.host_id === userId
  const authorizedTeamIds = [
    ...teams.filter(team => team.owner_id === userId).map(team => team.id),
    ...(memberResult.data ?? []).map(member => member.team_id),
  ]
  const teamChoices = isHost ? teams : teams.filter(team => authorizedTeamIds.includes(team.id))
  const selectedTeam = teamChoices.find(team => team.id === preferredTeamId) ?? teamChoices[0] ?? null
  const submissionRows = (submissionsResult.data ?? []).map(row => ({
    ...row,
    team: one(row.team),
  })) as XISubmission[]

  let purchases: XIPlayer[] = []
  let submission: XISubmission | null = null
  let lineup: XISelection[] = []
  let analysis: TeamAnalysis | null = null
  if (selectedTeam) {
    const submissionRow = submissionRows.find(row => row.team_id === selectedTeam.id) ?? null
    submission = submissionRow
    const [purchaseResult, lineupResult, analysisResult] = await Promise.all([
      db.from('team_purchases')
        .select('player_id,purchase_price,player:players!team_purchases_player_id_fkey(id,name,country,role,speciality,photo_url,player_format_stats(format,matches,runs,wickets,batting_average,strike_rate,bowling_average,economy_rate))')
        .eq('room_id', roomId).eq('team_id', selectedTeam.id).order('purchased_at'),
      submissionRow
        ? db.from('playing_xi_players')
          .select('player_id,batting_position,is_captain,is_vice_captain,is_wicketkeeper,player:players!playing_xi_players_player_id_fkey(id,name,country,role,speciality,photo_url)')
          .eq('submission_id', submissionRow.id).order('batting_position')
        : Promise.resolve({ data: [], error: null }),
      db.from('team_analysis').select('*').eq('room_id', roomId).eq('team_id', selectedTeam.id).eq('match_format', roomResult.data.match_format).maybeSingle(),
    ])
    if (purchaseResult.error) throw purchaseResult.error
    if (lineupResult.error) throw lineupResult.error
    if (analysisResult.error) throw analysisResult.error
    purchases = (purchaseResult.data ?? []).map(row => {
      const player = one(row.player)
      const formatStats = player?.player_format_stats as Array<Record<string, unknown>> | undefined
      const matching = formatStats?.find(stats => stats.format === roomResult.data.match_format)
      return {
        player_id: row.player_id,
        name: player?.name ?? 'Unknown player',
        country: player?.country ?? null,
        role: player?.role ?? 'Unknown role',
        speciality: player?.speciality ?? null,
        photo_url: player?.photo_url ?? null,
        purchase_price: Number(row.purchase_price),
        format_stats: matching ? {
          matches: typeof matching.matches === 'number' ? matching.matches : null,
          runs: typeof matching.runs === 'number' ? matching.runs : null,
          wickets: typeof matching.wickets === 'number' ? matching.wickets : null,
          batting_average: typeof matching.batting_average === 'number' ? matching.batting_average : null,
          strike_rate: typeof matching.strike_rate === 'number' ? matching.strike_rate : null,
          bowling_average: typeof matching.bowling_average === 'number' ? matching.bowling_average : null,
          economy_rate: typeof matching.economy_rate === 'number' ? matching.economy_rate : null,
        } : null,
      }
    }) as XIPlayer[]
    lineup = (lineupResult.data ?? []).map(row => ({
      ...row,
      player: one(row.player),
    })) as XISelection[]
    analysis = analysisResult.data as TeamAnalysis | null
  }

  const auctionComplete = roomResult.data.status === 'completed'
    && auctionStateResult.data?.status === 'completed'
    && (auctionPlayersResult.data?.length ?? 0) > 0
    && auctionPlayersResult.data?.every(player => player.status === 'sold') === true
  const readyForSelection = auctionComplete
    && !(tradingWindowsResult.data ?? []).some(window => window.status === 'open')
    && (!roomResult.data.trading_enabled || (tradingWindowsResult.data ?? []).some(window => window.status === 'closed'))
    && (pendingTradesResult.data ?? []).length === 0

  return {
    room: roomResult.data,
    teams,
    authorizedTeamIds,
    selectedTeam,
    settings: settingsResult.data as XISettings | null,
    purchases,
    submission,
    lineup,
    submissions: submissionRows,
    weights: (weightsResult.data ?? []) as AnalysisWeight[],
    analysis,
    roomAnalyses: (analysesResult.data ?? []).map(row => ({ ...row, team: one(row.team) })) as TeamAnalysis[],
    readyForSelection,
  }
}

export async function loadRoomTeamVotes(roomId: string): Promise<RoomTeamVote[]> {
  const { data, error } = await client().rpc('get_room_team_votes', { p_room_id: roomId })
  if (error) throw error
  return (data ?? []) as RoomTeamVote[]
}

export async function canVoteForRoomTeams(roomId: string): Promise<boolean> {
  const { data, error } = await client().rpc('can_vote_for_room_teams', { p_room_id: roomId })
  if (error) throw error
  if (typeof data !== 'boolean') throw new Error('The server did not confirm team voting access.')
  return data
}

export async function castRoomTeamVote(roomId: string, teamId: string): Promise<void> {
  const { error } = await client().rpc('cast_room_team_vote', {
    p_room_id: roomId,
    p_team_id: teamId,
  })
  if (error) throw error
}

export async function savePlayingXI(input: {
  roomId: string
  teamId: string
  playerIds: string[]
  captainId: string | null
  viceCaptainId: string | null
  wicketkeeperId: string | null
  submit: boolean
}): Promise<string> {
  const { data, error } = await client().rpc('save_playing_xi', {
    p_room_id: input.roomId,
    p_team_id: input.teamId,
    p_player_ids: input.playerIds,
    p_captain_id: input.captainId,
    p_vice_captain_id: input.viceCaptainId,
    p_wicketkeeper_id: input.wicketkeeperId,
    p_submit: input.submit,
  })
  if (error) throw error
  if (typeof data !== 'string') throw new Error('The server did not confirm the Playing XI save.')
  return data
}

export async function configurePlayingXISettings(input: {
  roomId: string
  deadline: string | null
  minimumPlayers: number
  maximumPlayers: number
  roleRequirements: XISettings['role_requirements']
  allowPostSubmissionChanges: boolean
  status: 'open' | 'closed'
}): Promise<void> {
  const { error } = await client().rpc('configure_playing_xi_settings', {
    p_room_id: input.roomId,
    p_deadline: input.deadline,
    p_minimum_players: input.minimumPlayers,
    p_maximum_players: input.maximumPlayers,
    p_role_requirements: input.roleRequirements,
    p_allow_post_submission_changes: input.allowPostSubmissionChanges,
    p_status: input.status,
  })
  if (error) throw error
}

export async function configureAnalysisWeights(roomId: string, format: string, weights: Record<string, number>): Promise<void> {
  const { error } = await client().rpc('configure_analysis_weights', { p_room_id: roomId, p_format: format, p_weights: weights })
  if (error) throw error
}

export async function requestTeamAnalysis(teamId: string): Promise<void> {
  const { data, error } = await client().functions.invoke('team-analysis', { body: { team_id: teamId } })
  if (error) throw error
  if (data?.error) throw new Error(data.error)
}
