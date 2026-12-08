import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { jsonResponse } from '../_shared/livekit.ts'

type Format = 'T20' | 'ODI' | 'Test'
type Stats = {
  format: Format
  matches: number | null
  batting_innings: number | null
  runs: number | null
  fours: number | null
  sixes: number | null
  centuries: number | null
  half_centuries: number | null
  batting_average: number | null
  strike_rate: number | null
  bowling_innings: number | null
  wickets: number | null
  bowling_average: number | null
  economy_rate: number | null
  data_source: string | null
  source_url: string | null
}
type Player = {
  id: string
  name: string
  country: string | null
  role: string
  speciality: string | null
  bowling_style: string | null
  purchase_price: number
  stats: Stats | null
  position: number | null
  captain: boolean
  viceCaptain: boolean
  wicketkeeper: boolean
}
type Category = {
  score: number
  weight: number
  explanation: string
  strengths: string[]
  weaknesses: string[]
  contributors: Array<{ name: string; score: number }>
  dataQuality: 'good' | 'limited' | 'insufficient'
}

const categoryNames = [
  'opening', 'middle_order', 'finishing', 'all_rounders', 'bowling_attack',
  'spin_bowling', 'pace_bowling', 'wicketkeeping', 'team_balance', 'squad_depth',
] as const
const scoringVersion = 'phase5-v1'
const clamp = (value: number, min = 0, max = 100) => Math.max(min, Math.min(max, value))
const numberOrNull = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null
const text = (value: unknown) => typeof value === 'string' ? value : ''
function relationOne(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) return value[0] && typeof value[0] === 'object' ? value[0] as Record<string, unknown> : null
  return value && typeof value === 'object' ? value as Record<string, unknown> : null
}

function metric(value: number | null, benchmark: number, higherIsBetter = true, range?: [number, number]): number | null {
  if (value === null || !Number.isFinite(value)) return null
  if (range) {
    const [low, high] = range
    return clamp((higherIsBetter ? value - low : high - value) / (high - low) * 100)
  }
  return clamp(value / benchmark * 100)
}

function sampleAdjusted(values: Array<[number | null, number]> , matches: number | null): number | null {
  const present = values.filter((entry): entry is [number, number] => entry[0] !== null)
  if (!present.length) return null
  const denominator = present.reduce((sum, [, weight]) => sum + weight, 0)
  const raw = present.reduce((sum, [score, weight]) => sum + score * weight, 0) / denominator
  const reliability = matches && matches > 0 ? Math.min(1, Math.sqrt(matches / 25)) : 0
  return Math.round((50 + (raw - 50) * reliability) * 100) / 100
}

function battingRating(player: Player, format: Format): number | null {
  const stats = player.stats
  if (!stats || !stats.matches) return null
  if (format === 'T20') {
    const boundaries = stats.batting_innings
      ? metric(((stats.fours ?? 0) + (stats.sixes ?? 0)) / stats.batting_innings, 5)
      : null
    return sampleAdjusted([
      [metric(numberOrNull(stats.strike_rate), 150), 0.45],
      [metric(numberOrNull(stats.batting_average), 35), 0.3],
      [boundaries, 0.25],
    ], stats.matches)
  }
  if (format === 'ODI') {
    const runsPerInnings = stats.batting_innings && stats.runs !== null
      ? metric(stats.runs / stats.batting_innings, 40)
      : null
    return sampleAdjusted([
      [metric(numberOrNull(stats.batting_average), 40), 0.45],
      [metric(numberOrNull(stats.strike_rate), 90), 0.25],
      [runsPerInnings, 0.3],
    ], stats.matches)
  }
  const runsPerInnings = stats.batting_innings && stats.runs !== null
    ? metric(stats.runs / stats.batting_innings, 35)
    : null
  return sampleAdjusted([
    [metric(numberOrNull(stats.batting_average), 45), 0.6],
    [runsPerInnings, 0.25],
    [stats.batting_innings
      ? metric(((stats.centuries ?? 0) + (stats.half_centuries ?? 0)) / stats.batting_innings, 0.35)
      : null, 0.15],
  ], stats.matches)
}

function bowlingRating(player: Player, format: Format): number | null {
  const stats = player.stats
  if (!stats || !stats.matches) return null
  const wicketRate = stats.bowling_innings && stats.wickets !== null
    ? metric(stats.wickets / stats.bowling_innings, format === 'Test' ? 2 : 1.1)
    : null
  if (format === 'T20') {
    return sampleAdjusted([
      [wicketRate, 0.4],
      [metric(numberOrNull(stats.economy_rate), 0, false, [4, 12]), 0.35],
      [metric(numberOrNull(stats.bowling_average), 0, false, [15, 45]), 0.25],
    ], stats.matches)
  }
  if (format === 'ODI') {
    return sampleAdjusted([
      [wicketRate, 0.4],
      [metric(numberOrNull(stats.economy_rate), 0, false, [3, 8]), 0.3],
      [metric(numberOrNull(stats.bowling_average), 0, false, [15, 45]), 0.3],
    ], stats.matches)
  }
  return sampleAdjusted([
    [wicketRate, 0.45],
    [metric(numberOrNull(stats.bowling_average), 0, false, [15, 45]), 0.35],
    [metric(numberOrNull(stats.economy_rate), 0, false, [2, 6]), 0.2],
  ], stats.matches)
}

function mean(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value !== null)
  return present.length ? Math.round(present.reduce((sum, value) => sum + value, 0) / present.length * 100) / 100 : null
}

function playerLabel(player: Player) {
  return `${player.name} (${player.role}${player.speciality ? `, ${player.speciality}` : ''})`
}

function category(
  key: typeof categoryNames[number],
  weight: number,
  players: Player[],
  scores: Map<string, { batting: number | null; bowling: number | null }>,
  format: Format,
): Category {
  const roles = (player: Player) => `${player.role} ${player.speciality ?? ''} ${player.bowling_style ?? ''}`.toLowerCase()
  let candidates: Player[]
  let usingBowling = false
  if (key === 'opening') candidates = players.filter(player => (player.position ?? 99) <= 2)
  else if (key === 'middle_order') candidates = players.filter(player => [3, 4, 5].includes(player.position ?? 0))
  else if (key === 'finishing') candidates = players.filter(player => [6, 7].includes(player.position ?? 0))
  else if (key === 'all_rounders') candidates = players.filter(player => /all.?rounder/.test(roles(player)))
  else if (key === 'bowling_attack') {
    candidates = players.filter(player => /bowler|all.?rounder/.test(roles(player)))
    usingBowling = true
  } else if (key === 'spin_bowling') {
    candidates = players.filter(player => /spin|leg.?break|off.?break|orthodox/.test(roles(player)))
    usingBowling = true
  } else if (key === 'pace_bowling') {
    candidates = players.filter(player => /fast|pace|medium/.test(roles(player)))
    usingBowling = true
  } else if (key === 'wicketkeeping') {
    candidates = players.filter(player => player.wicketkeeper || /wicket.?keeper/.test(roles(player)))
    return {
      score: candidates.length > 0 ? 100 : 0,
      weight,
      explanation: 'Measures designated wicketkeeper role coverage only; verified format-specific dismissals and stumpings are not available, so this is not a keeper-skill rating.',
      strengths: candidates.length > 0 ? ['The XI has a designated wicketkeeper.'] : [],
      weaknesses: candidates.length === 0 ? ['The XI has no designated wicketkeeper.'] : [],
      contributors: [],
      dataQuality: 'limited',
    }
  } else {
    candidates = players
  }

  if (key === 'team_balance') {
    const bowlers = players.filter(player => /bowler|all.?rounder/.test(roles(player))).length
    const keepers = players.filter(player => player.wicketkeeper || /wicket.?keeper/.test(roles(player))).length
    const rounders = players.filter(player => /all.?rounder/.test(roles(player))).length
    const coverage = [
      (players.filter(player => (player.position ?? 99) <= 2).length >= 2 ? 1 : 0),
      (players.filter(player => [3, 4, 5].includes(player.position ?? 0)).length >= 2 ? 1 : 0),
      (players.filter(player => [6, 7].includes(player.position ?? 0)).length >= 1 ? 1 : 0),
      (bowlers >= 3 ? 1 : 0),
      (keepers >= 1 ? 1 : 0),
      (rounders >= 1 ? 1 : 0),
    ]
    const score = Math.round(coverage.reduce((sum, value) => sum + value, 0) / coverage.length * 100)
    return {
      score,
      weight,
      explanation: 'Based on role and batting-position coverage across the selected XI.',
      strengths: coverage.filter(Boolean).length >= 4 ? ['The XI covers several core batting and bowling phases.'] : [],
      weaknesses: coverage.filter(Boolean).length < 4 ? ['One or more batting or bowling phases have limited role coverage.'] : [],
      contributors: [],
      dataQuality: 'good',
    }
  }

  if (key === 'squad_depth') {
    const uniqueRoles = new Set(players.map(player => {
      const role = roles(player)
      if (/wicket.?keeper/.test(role)) return 'wicketkeeper'
      if (/all.?rounder/.test(role)) return 'all-rounder'
      if (/bowler/.test(role)) return 'bowler'
      return 'batter'
    }).filter(Boolean)).size
    const score = Math.round(clamp(players.length / 15 * 70 + uniqueRoles / 4 * 30))
    return {
      score,
      weight,
      explanation: `The squad has ${players.length} players across ${uniqueRoles} broad role groups.`,
      strengths: players.length >= 15 ? ['There are reserves available beyond the selected XI.'] : [],
      weaknesses: players.length < 13 ? ['Squad depth is limited if players are unavailable.'] : [],
      contributors: [],
      dataQuality: 'good',
    }
  }

  const categoryScores = candidates.map(player => {
    const contribution = scores.get(player.id)
    const score = usingBowling
      ? contribution?.bowling ?? null
      : key === 'all_rounders' && contribution && contribution.batting !== null && contribution.bowling !== null
        ? (contribution.batting + contribution.bowling) / 2
        : contribution?.batting ?? null
    return { player, score }
  }).filter((item): item is { player: Player; score: number } => item.score !== null)
  const score = mean(categoryScores.map(item => item.score))
  const contributors = categoryScores
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(item => ({ name: item.player.name, score: item.score }))
  const categoryTitle = key.replaceAll('_', ' ')
  const limited = candidates.some(player => !player.stats)
  return {
    score: score ?? 50,
    weight,
    explanation: score === null
      ? `No verified ${format} statistics are available for the ${categoryTitle} players; the category is marked neutral and excluded from evidence-based claims.`
      : `Calculated from ${categoryScores.length} player${categoryScores.length === 1 ? '' : 's'} using only ${format} statistics, normalized role-specific metrics, and a sample-size reliability adjustment. Available data is format-level only; powerplay and death-over performance are not separately scored.`,
    strengths: score !== null && score >= 70 ? [`${categoryTitle} ratings are above the neutral benchmark.`] : [],
    weaknesses: score !== null && score < 45 ? [`${categoryTitle} ratings are below the neutral benchmark.`] : [],
    contributors,
    dataQuality: score === null ? 'insufficient' : limited ? 'limited' : 'good',
  }
}

async function generateNarrative(apiKey: string, model: string, report: Record<string, unknown>) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: 'You are a cricket analyst. Explain only the supplied deterministic scores and verified statistics. Never change scores, invent statistics, claim match outcomes, or suggest players outside the supplied squad. The available data is format-level and has no verified over-by-over powerplay or death-over splits; do not claim those phase-specific skills. Return JSON with string fields overview, strengths, weaknesses, balance, suggestions and player_contributions (array of strings).',
        },
        { role: 'user', content: JSON.stringify(report) },
      ],
    }),
  })
  if (!response.ok) throw new Error(`The AI explanation provider returned HTTP ${response.status}.`)
  const body = await response.json()
  const content = body.choices?.[0]?.message?.content
  if (typeof content !== 'string') throw new Error('The AI explanation provider returned an invalid response.')
  const parsed = JSON.parse(content)
  const stringValue = (value: unknown) => typeof value === 'string' ? value.slice(0, 1200) : ''
  const listValue = (value: unknown) => Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').slice(0, 6).map(item => item.slice(0, 500))
    : []
  return {
    overview: stringValue(parsed.overview),
    strengths: listValue(parsed.strengths),
    weaknesses: listValue(parsed.weaknesses),
    balance: stringValue(parsed.balance),
    suggestions: listValue(parsed.suggestions),
    player_contributions: listValue(parsed.player_contributions),
  }
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return jsonResponse(request, {})
  if (request.method !== 'POST') return jsonResponse(request, { error: 'Method not allowed' }, 405)

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !anonKey || !serviceKey) throw new Error('Team analysis service configuration is incomplete.')
    const accessToken = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
    if (!accessToken) return jsonResponse(request, { error: 'Sign in to analyze your team' }, 401)
    const userClient = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } })
    const { data: { user }, error: authError } = await userClient.auth.getUser(accessToken)
    if (authError || !user) return jsonResponse(request, { error: 'Your session is invalid. Sign in again.' }, 401)
    const input = await request.json()
    if (typeof input.team_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.team_id)) {
      return jsonResponse(request, { error: 'Invalid team identifier' }, 400)
    }

    const admin = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
    const { data: team, error: teamError } = await admin.from('teams')
      .select('id,room_id,owner_id,team_name,logo_url,room:auction_rooms!teams_room_id_fkey(id,match_format,status,trading_enabled)')
      .eq('id', input.team_id).maybeSingle()
    if (teamError) throw teamError
    if (!team) return jsonResponse(request, { error: 'Team not found' }, 404)
    const { data: manager, error: managerError } = await admin.from('team_members')
      .select('user_id').eq('team_id', team.id).eq('user_id', user.id).maybeSingle()
    if (managerError) throw managerError
    if (team.owner_id !== user.id && !manager) return jsonResponse(request, { error: 'Only authorized team members can request its analysis' }, 403)
    const { data: roomMembership, error: membershipError } = await admin.from('room_participants')
      .select('id').eq('room_id', team.room_id).eq('user_id', user.id).maybeSingle()
    if (membershipError) throw membershipError
    if (!roomMembership) return jsonResponse(request, { error: 'Join this room before requesting analysis' }, 403)

    const room = relationOne(team.room)
    if (!room || room.status !== 'completed') return jsonResponse(request, { error: 'Complete the auction before analyzing a team' }, 409)
    const format = room.match_format as Format
    const [submissionResult, purchasesResult, weightsResult, windowResult, pendingResult, auctionPlayersResult] = await Promise.all([
      admin.from('playing_xi_submissions').select('id,status').eq('room_id', team.room_id).eq('team_id', team.id).maybeSingle(),
      admin.from('team_purchases')
        .select('player_id,purchase_price,player:players!team_purchases_player_id_fkey(id,name,country,role,speciality,bowling_style,player_format_stats(format,matches,batting_innings,runs,fours,sixes,centuries,half_centuries,batting_average,strike_rate,bowling_innings,wickets,bowling_average,economy_rate,data_source,source_url))')
        .eq('room_id', team.room_id).eq('team_id', team.id),
      admin.from('analysis_weights').select('category,weight').eq('room_id', team.room_id).eq('match_format', format),
      admin.from('trading_windows').select('id,status').eq('room_id', team.room_id),
      admin.from('trade_proposals').select('id').eq('room_id', team.room_id).eq('status', 'pending').limit(1),
      admin.from('auction_players').select('status').eq('room_id', team.room_id),
      admin.from('auction_state').select('status').eq('room_id', team.room_id).maybeSingle(),
    ])
    for (const result of [submissionResult, purchasesResult, weightsResult, windowResult, pendingResult, auctionPlayersResult, auctionStateResult]) {
      if (result.error) throw result.error
    }
    if (!submissionResult.data || submissionResult.data.status !== 'submitted') {
      return jsonResponse(request, { error: 'Submit the Playing XI before requesting analysis' }, 409)
    }
    if ((windowResult.data ?? []).some(item => item.status === 'open')
      || (room.trading_enabled && !(windowResult.data ?? []).some(item => item.status === 'closed'))
      || (pendingResult.data ?? []).length
      || (auctionPlayersResult.data ?? []).some(item => item.status !== 'sold')
      || auctionStateResult.data?.status !== 'completed') {
      return jsonResponse(request, { error: 'Close trading and complete all player sales before analysis' }, 409)
    }
    const rawWeights = weightsResult.data ?? []
    const weightTotal = rawWeights.reduce((sum, item) => sum + Number(item.weight), 0)
    if (rawWeights.length !== categoryNames.length || Math.abs(weightTotal - 100) > 0.001) {
      return jsonResponse(request, { error: 'Analysis weights are incomplete or do not total 100' }, 409)
    }
    const weights = Object.fromEntries(rawWeights.map(item => [item.category, Number(item.weight)])) as Record<string, number>
    const rowByPlayer = new Map((purchasesResult.data ?? []).map(item => [item.player_id, item]))
    const xiRowsResult = await admin.from('playing_xi_players')
      .select('player_id,batting_position,is_captain,is_vice_captain,is_wicketkeeper')
      .eq('submission_id', submissionResult.data.id)
      .order('batting_position')
    if (xiRowsResult.error) throw xiRowsResult.error
    const xiPlayers: Player[] = xiRowsResult.data.map(selection => {
      const purchase = rowByPlayer.get(selection.player_id)
      const player = relationOne(purchase?.player)
      if (!purchase || !player) throw new Error('A submitted player is no longer in this team squad.')
      const statsRelation = player.player_format_stats as Stats[] | Stats | null
      const statsList = Array.isArray(statsRelation) ? statsRelation : statsRelation ? [statsRelation] : []
      const stats = statsList.find(item => item.format === format) ?? null
      return {
        id: selection.player_id,
        name: text(player.name),
        country: typeof player.country === 'string' ? player.country : null,
        role: text(player.role),
        speciality: typeof player.speciality === 'string' ? player.speciality : null,
        bowling_style: typeof player.bowling_style === 'string' ? player.bowling_style : null,
        purchase_price: Number(purchase.purchase_price),
        stats,
        position: selection.batting_position,
        captain: selection.is_captain,
        viceCaptain: selection.is_vice_captain,
        wicketkeeper: selection.is_wicketkeeper,
      }
    })
    if (!xiPlayers.length) return jsonResponse(request, { error: 'The submitted Playing XI has no players' }, 409)
    const squad: Player[] = (purchasesResult.data ?? []).map(item => {
      const player = relationOne(item.player)
      const statsRelation = player?.player_format_stats as Stats[] | Stats | null
      const statsList = Array.isArray(statsRelation) ? statsRelation : statsRelation ? [statsRelation] : []
      return {
        id: item.player_id,
        name: text(player?.name),
        country: typeof player?.country === 'string' ? player.country : null,
        role: text(player?.role),
        speciality: typeof player?.speciality === 'string' ? player.speciality : null,
        bowling_style: typeof player?.bowling_style === 'string' ? player.bowling_style : null,
        purchase_price: Number(item.purchase_price),
        stats: statsList.find(stat => stat.format === format) ?? null,
        position: null,
        captain: false,
        viceCaptain: false,
        wicketkeeper: false,
      }
    })
    const performance = new Map(xiPlayers.map(player => [player.id, {
      batting: battingRating(player, format),
      bowling: bowlingRating(player, format),
    }]))
    const categories = Object.fromEntries(categoryNames.map(key => [
      key,
      category(key, weights[key], xiPlayers, performance, format),
    ])) as Record<typeof categoryNames[number], Category>
    const overall = Math.round(categoryNames.reduce((sum, key) => sum + categories[key].score * weights[key] / 100, 0) * 100) / 100
    const batting = mean([categories.opening.score, categories.middle_order.score, categories.finishing.score]) ?? 50
    const bowling = mean([categories.bowling_attack.score, categories.spin_bowling.score, categories.pace_bowling.score]) ?? 50
    const allRounders = categories.all_rounders.score
    const balance = categories.team_balance.score
    const metrics = {
      team: team.team_name,
      format,
      selected_players: xiPlayers.length,
      squad_players: squad.length,
      overall_score: overall,
      batting_score: batting,
      bowling_score: bowling,
      all_rounder_score: allRounders,
      balance_score: balance,
      categories,
      methodology: {
        scoring_version: scoringVersion,
        weights,
        statistics_format: format,
        sample_adjustment: 'Scores are shrunk toward 50 using min(1, sqrt(matches / 25)); match count itself is not a performance score.',
        missing_statistics: 'Missing format-specific statistics are excluded from metric averages; categories with no verified values are marked insufficient and use a neutral display score of 50.',
      },
      data_quality: {
        players_without_format_stats: xiPlayers.filter(player => !player.stats).map(player => player.name),
      },
      squad: squad.map(player => ({
        name: player.name,
        role: player.role,
        speciality: player.speciality,
        in_playing_xi: xiPlayers.some(selected => selected.id === player.id),
        format_statistics: player.stats ? {
          format: player.stats.format,
          matches: player.stats.matches,
          batting_innings: player.stats.batting_innings,
          runs: player.stats.runs,
          batting_average: player.stats.batting_average,
          strike_rate: player.stats.strike_rate,
          fours: player.stats.fours,
          sixes: player.stats.sixes,
          centuries: player.stats.centuries,
          half_centuries: player.stats.half_centuries,
          bowling_innings: player.stats.bowling_innings,
          wickets: player.stats.wickets,
          bowling_average: player.stats.bowling_average,
          economy_rate: player.stats.economy_rate,
          data_source: player.stats.data_source,
          source_url: player.stats.source_url,
        } : null,
      })),
    }
    let narrative: Record<string, unknown> = {
      overview: `${team.team_name} has a deterministic ${format} squad rating of ${overall}/100 based on its submitted Playing XI.`,
      strengths: categoryNames.filter(key => categories[key].score >= 70).map(key => `${key.replaceAll('_', ' ')} is rated ${categories[key].score}/100.`),
      weaknesses: categoryNames.filter(key => categories[key].score < 45).map(key => `${key.replaceAll('_', ' ')} is rated ${categories[key].score}/100.`),
      balance: `The role-coverage balance score is ${balance}/100.`,
      suggestions: ['Review the categories marked as limited or insufficient data before drawing conclusions.'],
      player_contributions: categoryNames.flatMap(key => categories[key].contributors.slice(0, 1).map(item => `${item.name} contributes to ${key.replaceAll('_', ' ')} (${item.score}/100).`)),
    }
    let aiStatus = 'not_configured'
    let aiError: string | null = null
    const apiKey = Deno.env.get('OPENAI_API_KEY')
    if (apiKey) {
      try {
        narrative = await generateNarrative(apiKey, Deno.env.get('OPENAI_MODEL') || 'gpt-4o-mini', metrics)
        aiStatus = 'generated'
      } catch (error) {
        aiStatus = 'failed'
        aiError = error instanceof Error ? error.message : 'Unable to generate the AI explanation.'
      }
    }
    const analysisData = { ...metrics, narrative, ai_status: aiStatus, ai_error: aiError }
    const { data: saved, error: saveError } = await admin.from('team_analysis').upsert({
      room_id: team.room_id,
      team_id: team.id,
      match_format: format,
      overall_score: overall,
      batting_score: batting,
      bowling_score: bowling,
      all_rounder_score: allRounders,
      balance_score: balance,
      analysis_data: analysisData,
      scoring_version: scoringVersion,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'room_id,team_id,match_format' }).select('id,overall_score,analysis_data').single()
    if (saveError) throw saveError
    return jsonResponse(request, { analysis: saved, ai_status: aiStatus, ai_error: aiError })
  } catch (error) {
    console.error('Unable to generate team analysis:', error)
    return jsonResponse(request, {
      error: error instanceof Error ? error.message : 'Unable to generate team analysis',
    }, 500)
  }
})
