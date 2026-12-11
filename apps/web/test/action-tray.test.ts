import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { baselinePlayingStrategy, defaultConfiguration, defaultTrainerConfiguration, type ObservableCashGameState, type ObservableParticipant, type ObservableTable } from '@poker/contracts';
import { ActionTray } from '../src/controls.js';
import { useTrainerStore } from '../src/trainer-store.js';

type Props = ComponentProps<typeof ActionTray>;
const you = (extra: Partial<ObservableParticipant> = {}): ObservableParticipant => ({ participantId: 'you', seat: 1, stack: 1980, sittingOut: false, inHand: true, wager: 20, ...extra });
const rex = (extra: Partial<ObservableParticipant> = {}): ObservableParticipant => ({ participantId: 'rex', seat: 2, stack: 1940, sittingOut: false, inHand: true, wager: 60, ...extra });

function tray(state: Partial<ObservableCashGameState>, props: Partial<Props> = {}, mode: 'online' | 'practice' = 'practice') {
  const table: ObservableTable = {
    tableId: 't', mode, options: { actionTimeLimitSeconds: null, allowLiveAnalysis: true }, viewerParticipantId: 'you', ownerParticipantId: 'you',
    pokerRevision: 1, tableRevision: 1, trainerConfiguration: defaultTrainerConfiguration, inspection: { adminMode: false, completedHands: [] },
    schedule: { phases: [], actionWindow: null }, serverTime: 0, pendingChanges: [],
    bindings: [{ participantId: 'you', name: 'You', controller: { kind: 'player' } }, { participantId: 'rex', name: 'Rex', controller: { kind: 'bot', playingStrategy: baselinePlayingStrategy } }],
    view: { configuration: defaultConfiguration, history: [], state: { status: 'active-hand', buttonSeat: 1, board: [], pots: [], actorId: 'rex', legalActions: [], handId: 'hand-1', decisionId: 'd1', street: 'preflop', participants: [you(), rex()], ...state } },
  };
  const html = renderToStaticMarkup(createElement(ActionTray, { table, actionOpen: false, dealOpen: false, command: { busy: false } as Props['command'], openSettings: () => {}, ...props }));
  const buttons = [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attributes, content]) => ({ label: content!.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(), disabled: attributes!.includes('disabled=""') }));
  return { html, buttons, enabled: buttons.filter(b => !b.disabled).map(b => b.label), labels: buttons.map(b => b.label) };
}

describe('the action controls', () => {
  it('stay in place, all greyed out, while another Participant acts', () => {
    const { html, labels, enabled } = tray({});
    expect(labels).toEqual(['Fold', 'Call', '½ pot', '¾ pot', 'Pot', 'All-in', 'Raise to —']);
    expect(enabled).toEqual([]);
    expect(html).toContain('Waiting for Rex.');
    expect(tray({ participants: [you({ wager: 0 }), rex({ wager: 0 })] }).labels).toEqual(['Fold', 'Check', '½ pot', '¾ pot', 'Pot', 'All-in', 'Bet to —']);
  });
  it('stay after the viewer has folded, saying so', () => {
    const { html, labels, enabled } = tray({ participants: [you({ folded: true }), rex()] });
    expect(labels).toContain('Fold');
    expect(enabled).toEqual([]);
    expect(html).toContain('You folded. Waiting for Rex.');
  });
  it('light up on the viewer’s turn, with sizing greyed out when they cannot raise', () => {
    const turn = { actorId: 'you', amountToCall: 40 };
    const raise = tray({ ...turn, legalActions: [{ type: 'fold' }, { type: 'call' }, { type: 'raise', minimum: 100, maximum: 2000 }] }, { actionOpen: true });
    expect(raise.enabled).toEqual(raise.labels);
    expect(raise.labels).toEqual(expect.arrayContaining(['Fold', 'Call 40', 'Raise to 100']));
    const call = tray({ ...turn, legalActions: [{ type: 'fold' }, { type: 'call' }] }, { actionOpen: true });
    expect(call.enabled).toEqual(['Fold', 'Call 40']);
    expect(call.labels).toContain('Raise to —');
    expect(call.html).toContain('You can’t raise here.');
  });
  it('stay between Hands at an Online Table while the next Hand is coming up', () => {
    const { html, labels, enabled } = tray({ status: 'completed-hand', actorId: null, decisionId: null }, { nextHand: { kind: 'countdown' } }, 'online');
    expect(labels).toContain('Fold');
    expect(enabled).toEqual([]);
    expect(html).toContain('Next hand coming up.');
  });
  it('keep the practice tray in place while the next Hand is being dealt, and say why a deal stopped', () => {
    const between = { status: 'completed-hand' as const, actorId: null, decisionId: null };
    // A static render reads the store's initial state.
    const initial = useTrainerStore.getInitialState(), setup = { requestId: 'r', tableId: 't', afterHandId: 'hand-1' };
    try {
      initial.setup = setup;
      expect(tray(between, { dealOpen: true }).buttons).toEqual([{ label: 'Dealing…', disabled: true }]);
      initial.setup = { ...setup, paused: 'Add a bot in table options before dealing.' };
      const stopped = tray(between, { dealOpen: true });
      expect(stopped.html).toContain('Add a bot in table options before dealing.');
      expect(stopped.enabled).toEqual(['Cancel', 'Try again']);
      // A deal asked for after an earlier Hand says nothing about this one.
      initial.setup = { ...setup, afterHandId: 'hand-0' };
      expect(tray(between, { dealOpen: true }).enabled).toEqual(['Deal next hand']);
    } finally { initial.setup = null; }
  });
  it('give way to what the viewer can do instead: deal, or take a Seat', () => {
    expect(tray({ status: 'completed-hand', actorId: null, decisionId: null }, { dealOpen: true }).labels).toEqual(['Deal next hand']);
    expect(tray({ participants: [you({ seat: null }), rex()] }).labels).toEqual([]);
  });
});
