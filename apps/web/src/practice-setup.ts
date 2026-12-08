import { useEffect, useRef } from 'react';
import { api } from '@poker/client';
import type { ObservableTable } from '@poker/contracts';
import { useTrainerStore, type Command } from './trainer-store.js';
import { practiceStep } from './practice-plan.js';

/** Start practice authorizes seating and the first explicit Start Hand.
 * Each operation retains durable, same-request-ID recovery semantics. */
export function usePracticeSetup(table: ObservableTable | undefined, command: Command) {
  const setup = useTrainerStore(s => s.setup);
  const running = useRef(false);
  useEffect(() => {
    if (!setup?.tableId || setup.paused || setup.tableId !== table?.tableId || command.busy || running.current) return;
    const tableId = setup.tableId;
    running.current = true;
    void (async () => {
      try {
        for (;;) {
          if (useTrainerStore.getState().setup?.tableId !== tableId) return;
          const latest = await api.readTable(tableId);
          const step = practiceStep(latest, setup.afterHandId, crypto.randomUUID());
          if (!step) break;
          await command.run(step);
          if (step.kind === 'start') break;
        }
        useTrainerStore.getState().setSetup(null);
      } catch (error) {
        if (useTrainerStore.getState().setup?.tableId === tableId) useTrainerStore.getState().setSetup({ ...setup, paused: error instanceof Error ? error.message : 'Setup paused. Your seated participants are saved.' });
      } finally { running.current = false; }
    })();
  }, [setup, table?.tableId, table?.pokerRevision, command.busy]);
  return setup;
}
