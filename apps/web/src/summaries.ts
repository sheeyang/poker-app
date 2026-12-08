import { useEffect, useMemo, useState } from 'react';
import { hashKey } from '@tanstack/react-query';
import type { ScoreSummary, ObservableTable } from '@poker/contracts';
import { api, createAnalysisTarget, useAnalysisResource } from '@poker/client';
import { followedTableSummary } from './table-history.js';
import { useFollowedCount } from './use-followed-request.js';

/**
 * A summary resource whose count follows the User's `progress` messages while it is Analyzing. The resource reads it
 * again on its notices and reconnects, as before; nothing reads it on a timer.
 */
function useSummaryProgress<R extends { display?: { data?: ScoreSummary } }>(resource: R): R {
  const data = useFollowedCount(followedTableSummary, resource.display?.data);
  return resource.display ? { ...resource, display: { ...resource.display, data } } : resource;
}

export function useHandSummary(table: ObservableTable | undefined) {
  const handId = table?.view.state.handId;
  const scope = hashKey([table?.tableId, handId]);
  const viewer = table?.viewerParticipantId;
  const decisionIds = table?.view.history.find(hand => hand.handId === handId)?.decisions.filter(decision => decision.action.participantId === viewer).map(decision => decision.decisionId) ?? [];
  // Settings alone retain the recorded snapshot. The next accepted action captures the then-current reference.
  const key = hashKey([scope, decisionIds]);
  const target = useMemo(() => table && handId && decisionIds.length ? createAnalysisTarget<ScoreSummary>({
    key, tableId: table.tableId, resource: 'summary', wanted: true, recoverMissing: false,
    create: () => api.createHandSummary(table.tableId, handId), read: requestId => api.readSummary(table.tableId, requestId), retry: requestId => api.retrySummary(table.tableId, requestId),
    accepts: data => data.tableId === table.tableId && data.scope === 'hand' && data.handId === handId && hashKey([data.decisionIds]) === hashKey([decisionIds]),
  }) : null, [key]);
  const resource = useSummaryProgress(useAnalysisResource(target));
  const [settled, setSettled] = useState<{ scope: string; data: Extract<ScoreSummary, { status: 'complete' }> }>();
  const candidate = resource.display?.data;
  const complete = candidate?.status === 'complete' ? candidate : settled?.scope === scope ? settled.data : undefined;
  useEffect(() => { if (candidate?.status === 'complete') setSettled({ scope, data: candidate }); }, [candidate, scope]);
  // A read failure keeps its immutable request; only a missing/unknown identity needs a new snapshot.
  return { ...resource, handId, complete, canRequest: !!target, request: () => resource.request(!target?.data || resource.display?.errorCode === 'not-found') };
}
export function useTableSummary(table: ObservableTable | undefined) {
  const key = table?.tableId ?? '';
  const target = useMemo(() => table ? createAnalysisTarget<ScoreSummary>({
    key, tableId: table.tableId, resource: 'summary', wanted: false, recoverMissing: false,
    create: () => api.createTableSummary(table.tableId), read: requestId => api.readSummary(table.tableId, requestId), retry: requestId => api.retrySummary(table.tableId, requestId),
    accepts: data => data.tableId === table.tableId && data.scope === 'table',
  }) : null, [key]);
  const resource = useSummaryProgress(useAnalysisResource(target));
  return { ...resource, canRequest: !!target, request: () => resource.request(true) };
}
