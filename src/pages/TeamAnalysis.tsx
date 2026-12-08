import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, BarChart3, Shield, Sparkles } from 'lucide-react'
import { Alert, Button } from '../components/UI'
import { PageLoading } from '../components/Layout'
import { useAuth } from '../context/AuthContext'
import { readableError } from '../lib/utils'
import { supabase } from '../lib/supabase'
import { loadPlayingXI, requestTeamAnalysis } from '../services/playingXI'
import type { PlayingXIData } from '../types/playingXI'
import './TeamAnalysis.css'

const categoryLabels: Record<string, string> = {
  opening: 'Opening combination',
  middle_order: 'Middle order',
  finishing: 'Finishing ability',
  all_rounders: 'All-rounder strength',
  bowling_attack: 'Bowling attack',
  spin_bowling: 'Spin bowling',
  pace_bowling: 'Pace bowling',
  wicketkeeping: 'Wicketkeeping',
  team_balance: 'Team balance',
  squad_depth: 'Squad depth',
}

export default function TeamAnalysisPage() {
  const { id = '' } = useParams()
  const { user } = useAuth()
  const [data, setData] = useState<PlayingXIData | null>(null)
  const [teamId, setTeamId] = useState('')
  const [sortBy, setSortBy] = useState<'overall_score' | 'batting_score' | 'bowling_score' | 'balance_score'>('overall_score')
  const [filter, setFilter] = useState<'all' | 'analyzed'>('all')
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!user || !id) return
    try {
      const result = await loadPlayingXI(id, user.id, teamId || undefined)
      setData(result)
      setTeamId(current => current || result.selectedTeam?.id || '')
      setError('')
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setLoading(false)
    }
  }, [id, teamId, user])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!supabase || !id) return
    const db = supabase
    const channel = db.channel(`team-analysis-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_analysis', filter: `room_id=eq.${id}` }, () => void load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'playing_xi_submissions', filter: `room_id=eq.${id}` }, () => void load())
      .subscribe()
    return () => { void db.removeChannel(channel) }
  }, [id, load])

  const analyses = useMemo(() => {
    const rows = [...(data?.roomAnalyses ?? [])].filter(item => filter === 'all' || item.analysis_data?.categories)
    rows.sort((a, b) => Number(b[sortBy]) - Number(a[sortBy]))
    return rows
  }, [data?.roomAnalyses, filter, sortBy])
  const selectedAnalysis = data?.roomAnalyses.find(item => item.team_id === teamId) ?? null
  const selectedTeam = data?.teams.find(team => team.id === teamId) ?? null
  const canRequest = Boolean(data?.authorizedTeamIds.includes(teamId) && data?.submission?.status === 'submitted')
  const narrative = selectedAnalysis?.analysis_data?.narrative
  const knownSources = (selectedAnalysis?.analysis_data.squad ?? []).flatMap(player => {
    const source = player.format_statistics?.data_source?.trim() || ''
    const sourceUrl = safeHttpUrl(player.format_statistics?.source_url)
    return source || sourceUrl ? [{ player: player.name, source: source || 'Source link', sourceUrl }] : []
  })

  const generate = async () => {
    if (!teamId) return
    setGenerating(true)
    setError('')
    try {
      await requestTeamAnalysis(teamId)
      await load()
    } catch (reason) {
      setError(readableError(reason))
    } finally {
      setGenerating(false)
    }
  }

  if (loading && !data) return <PageLoading label="Loading team analysis..." />
  if (!data) return <div className="narrow-page"><Alert>{error || 'Room not found or you do not have access.'}</Alert><Link className="back-link" to="/teams"><ArrowLeft size={15} /> My teams</Link></div>

  return (
    <div className="page-stack analysis-page">
      <Link className="back-link" to={`/rooms/${id}`}><ArrowLeft size={15} /> Room lobby</Link>
      <header className="analysis-heading">
        <div><span className="eyebrow">PHASE 5 · DETERMINISTIC RATINGS</span><h1>Squad <span>analysis.</span></h1><p>{data.room.room_name} · {data.room.match_format} · Based on this format's verified player statistics.</p></div>
        <Link className="button button-secondary" to={`/rooms/${id}/playing-xi`}><Shield size={15} /> Playing XI</Link>
      </header>
      {error && <Alert>{error}<button type="button" className="text-button" onClick={() => { setLoading(true); void load() }}>Retry</button></Alert>}

      <section className="panel analysis-leaderboard">
        <div className="analysis-section-heading"><div><span className="eyebrow">STATISTICAL COMPARISON</span><h2><BarChart3 size={18} /> Squad Strength Ratings</h2><p>These are statistics-based ratings, not participant votes or official match results.</p></div></div>
        <div className="analysis-controls">
          <label><span>Sort by</span><select value={sortBy} onChange={event => setSortBy(event.target.value as typeof sortBy)}>
            <option value="overall_score">Overall</option><option value="batting_score">Batting</option><option value="bowling_score">Bowling</option><option value="balance_score">Balance</option>
          </select></label>
          <label><span>Show</span><select value={filter} onChange={event => setFilter(event.target.value as typeof filter)}><option value="all">All teams</option><option value="analyzed">Analyzed teams</option></select></label>
          <label><span>Team report</span><select value={teamId} onChange={event => setTeamId(event.target.value)}>
            {data.teams.map(team => <option value={team.id} key={team.id}>{team.team_name}</option>)}
          </select></label>
        </div>
        {analyses.length === 0
          ? <div className="analysis-empty"><BarChart3 size={22} /><strong>No team reports yet</strong><p>Submit a Playing XI, then generate an analysis to appear in these rankings.</p></div>
          : <div className="analysis-rankings">{analyses.map((analysis, index) => (
            <button type="button" className={`analysis-rank-card${analysis.team_id === teamId ? ' is-active' : ''}`} key={analysis.id} onClick={() => setTeamId(analysis.team_id)}>
              <span className="analysis-rank-number">#{index + 1}</span>
              <span className="analysis-team-logo">{analysis.team?.logo_url ? <img src={analysis.team.logo_url} alt="" /> : <Shield size={17} />}</span>
              <span className="analysis-rank-name"><strong>{analysis.team?.team_name || 'Team'}</strong><small>{analysis.team?.owner?.full_name || 'Team owner'} · {analysis.match_format}</small></span>
              <span className="analysis-score-main"><strong>{Number(analysis.overall_score).toFixed(1)}</strong><small>Overall</small></span>
              <span className="analysis-rank-secondary"><small>BAT {Number(analysis.batting_score).toFixed(0)}</small><small>BOWL {Number(analysis.bowling_score).toFixed(0)}</small><small>AR {Number(analysis.all_rounder_score).toFixed(0)}</small><small>BAL {Number(analysis.balance_score).toFixed(0)}</small></span>
            </button>
          ))}</div>}
      </section>

      {analyses.length > 1 && <section className="panel analysis-comparison">
        <div className="analysis-section-heading"><div><span className="eyebrow">CATEGORY COMPARISON</span><h2>Team-by-team ratings</h2><p>Comparing the highest-ranked analyzed teams by each deterministic category score.</p></div></div>
        <div className="analysis-comparison-grid">
          {Object.entries(categoryLabels).map(([key, label]) => <article className="analysis-comparison-category" key={key}>
            <strong>{label}</strong>
            {analyses.slice(0, 4).map(analysis => {
              const score = analysis.analysis_data.categories?.[key]?.score
              return <div className="analysis-comparison-row" key={analysis.id}>
                <span>{analysis.team?.team_name || 'Team'}</span>
                <div className="analysis-bar"><i style={{ width: `${Math.min(100, Math.max(0, Number(score ?? 0)))}%` }} /></div>
                <b>{score === undefined ? '—' : Number(score).toFixed(0)}</b>
              </div>
            })}
          </article>)}
        </div>
      </section>}

      <section className="panel analysis-report">
        <div className="analysis-section-heading">
          <div><span className="eyebrow">FORMAT-SPECIFIC REPORT</span><h2>{selectedTeam?.team_name || 'Select a team'}</h2><p>{selectedAnalysis ? `Updated ${new Date(selectedAnalysis.updated_at).toLocaleString()} · ${selectedAnalysis.scoring_version}` : 'No report generated yet.'}</p></div>
          {canRequest && <Button onClick={() => void generate()} loading={generating} disabled={generating}><Sparkles size={15} />{selectedAnalysis ? 'Refresh analysis' : 'Generate analysis'}</Button>}
        </div>
        {!selectedAnalysis
          ? <div className="analysis-empty"><Sparkles size={22} /><strong>Analysis becomes available after submission</strong><p>Submit your team Playing XI, then calculate its ratings using verified {data.room.match_format} data.</p></div>
          : <>
            <div className="analysis-score-strip">
              <Score title="Overall rating" value={selectedAnalysis.overall_score} />
              <Score title="Batting" value={selectedAnalysis.batting_score} />
              <Score title="Bowling" value={selectedAnalysis.bowling_score} />
              <Score title="All-rounders" value={selectedAnalysis.all_rounder_score} />
              <Score title="Team balance" value={selectedAnalysis.balance_score} />
            </div>
            <div className="analysis-report-overview"><strong>Team insights</strong><p>{narrative?.overview || `${selectedTeam?.team_name} is rated ${Number(selectedAnalysis.overall_score).toFixed(1)}/100 from its submitted ${data.room.match_format} Playing XI.`}</p>
              {selectedAnalysis.analysis_data.ai_status !== 'generated' && <small>{selectedAnalysis.analysis_data.ai_status === 'failed'
                ? `AI explanation could not be generated: ${selectedAnalysis.analysis_data.ai_error || 'provider error'}. Deterministic ratings remain available.`
                : 'AI explanation is not configured. Deterministic ratings and their calculations are still available.'}</small>}
            </div>
            <div className="analysis-category-grid">{Object.entries(selectedAnalysis.analysis_data.categories ?? {}).map(([key, item]) => (
              <article className="analysis-category" key={key}>
                <header><strong>{categoryLabels[key] || key}</strong><span>{Number(item.score).toFixed(0)}<small>/100</small></span></header>
                <div className="analysis-bar"><i style={{ width: `${Math.min(100, Math.max(0, item.score))}%` }} /></div>
                <p>{item.explanation}</p>
                <small className="analysis-weight">Weight {Number(item.weight).toFixed(1)}% · data {item.dataQuality}</small>
                {item.contributors.length > 0 && <div className="analysis-contributors">{item.contributors.map(person => <span key={person.name}>{person.name} <b>{Number(person.score).toFixed(0)}</b></span>)}</div>}
              </article>
            ))}</div>
            <div className="analysis-insight-grid">
              <Insight title="Strengths" values={narrative?.strengths ?? []} empty="No category crossed the strength threshold." />
              <Insight title="Potential weaknesses" values={narrative?.weaknesses ?? []} empty="No category fell below the weakness threshold." />
              <Insight title="Improvement suggestions" values={narrative?.suggestions ?? []} empty="No recommendations available." />
              <Insight title="Player contributions" values={narrative?.player_contributions ?? []} empty="No player contributions available." />
            </div>
            <details className="analysis-methodology"><summary>Scoring method and data quality</summary>
              <p>{selectedAnalysis.analysis_data.methodology?.sample_adjustment}</p>
              <p>{selectedAnalysis.analysis_data.methodology?.missing_statistics}</p>
              {(selectedAnalysis.analysis_data.data_quality?.players_without_format_stats?.length ?? 0) > 0
                && <p>Missing {data.room.match_format} statistics: {selectedAnalysis.analysis_data.data_quality?.players_without_format_stats?.join(', ')}.</p>}
              <div>{Object.entries(selectedAnalysis.analysis_data.methodology?.weights ?? {}).map(([key, value]) => <span key={key}>{categoryLabels[key] || key}: {value}%</span>)}</div>
              <h3>Known statistic sources</h3>
              {knownSources.length === 0
                ? <p>Source metadata has not been recorded for these statistics.</p>
                : <ul>{knownSources.map((item, index) => <li key={`${item.player}-${index}`}>
                  {item.player}: {item.source}{item.sourceUrl && <> · <a href={item.sourceUrl} target="_blank" rel="noreferrer">View source</a></>}
                </li>)}</ul>}
            </details>
          </>}
      </section>
    </div>
  )
}

function safeHttpUrl(value?: string | null) {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

function Score({ title, value }: { title: string; value: number }) {
  return <div className="analysis-score"><small>{title}</small><strong>{Number(value).toFixed(1)}</strong><span> / 100</span></div>
}

function Insight({ title, values, empty }: { title: string; values: string[]; empty: string }) {
  return <article className="analysis-insight"><strong>{title}</strong>{values.length ? <ul>{values.map((value, index) => <li key={`${value}-${index}`}>{value}</li>)}</ul> : <p>{empty}</p>}</article>
}
