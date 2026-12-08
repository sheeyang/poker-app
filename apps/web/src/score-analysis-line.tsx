import { useEffect, useRef, useState } from 'react';
import type { SessionsScoreAnalysis } from '@poker/contracts';
import { api } from '@poker/client';
import { useShell } from './app-shell.js';
import { useFollowedCount } from './use-followed-request.js';
import { followedScoreAnalysis, scoreAnalysisLine } from './score-analysis.js';

/**
 * A Sessions read's score analysis, followed (ADR-0026, ADR-0042): its count rises with the User's `progress` messages
 * while it is Analyzing, and the read is made again (`readAgain`) on its completion or failure notice, and when the user
 * channel is ready again with it still Analyzing. Nothing reads it on a timer. Retry asks again for the failed analyses,
 * then reads again. Any read that waits on a score range uses it: the ledger, a Session's sheet, and Find hands.
 */
export function useScoreAnalysis(analysis: SessionsScoreAnalysis | undefined, readAgain: () => void) {
  const { followRequests } = useShell();
  const shown = useFollowedCount(followedScoreAnalysis, analysis);
  const latest = useRef({ analysis, readAgain });
  latest.current = { analysis, readAgain };
  useEffect(() => followRequests({
    ready() { if (latest.current.analysis?.status === 'pending') latest.current.readAgain(); },
    progress() {},
    // A notice can come before the read naming its request has answered, so any `sessions-scored` notice reads a
    // waiting analysis again.
    notice(update) {
      const held = latest.current.analysis;
      if (update.resource === followedScoreAnalysis.resource && (!held || held.status === 'pending' || held.requestId === update.requestId)) latest.current.readAgain();
    },
  }), [followRequests]);
  const [retrying, setRetrying] = useState(false), [problem, setProblem] = useState<string>();
  async function retry() {
    if (!analysis || retrying) return;
    setRetrying(true); setProblem(undefined);
    try { await api.retrySessionsScoreAnalysis(analysis.requestId); latest.current.readAgain(); }
    catch { setProblem('That didn’t start. Try again.'); }
    finally { setRetrying(false); }
  }
  return { analysis: shown, retrying, problem, retry };
}

/**
 * The line under a filter row while a score range has not applied yet (ADR-0042): "Analyzing n / total" in brass over a
 * fine brass rule, saying the range applies once every analysis has finished; or the warm Error notice with Retry.
 * Nothing once the range has applied: the counts and dimming have tightened by then.
 */
export function ScoreAnalysisLine({ followed }: { followed: ReturnType<typeof useScoreAnalysis> }) {
  const line = scoreAnalysisLine(followed.analysis);
  if (!line || !followed.analysis) return null;
  if (line.retry) return <div className="notice-error score-wait is-error" role="alert">
    <p><strong>{line.state}</strong> · {followed.problem ?? line.note}</p>
    <button type="button" className="small-button" disabled={followed.retrying} onClick={() => void followed.retry()}>{followed.retrying ? 'Trying again…' : 'Try again'}</button>
  </div>;
  return <div className="score-wait" role="status" aria-live="polite">
    <p><strong className="numeric">{line.state}</strong> <span>{line.note}</span></p>
    <progress max={followed.analysis.progress.total || 1} value={followed.analysis.progress.succeeded} aria-label="Analyses succeeded" />
  </div>;
}
