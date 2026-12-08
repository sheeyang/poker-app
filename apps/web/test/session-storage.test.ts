import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'poker-trainer-v1';
let store: Map<string, string>;

async function loadSession() {
  vi.resetModules();
  return (await import('../src/session.js')).useSession;
}

beforeEach(() => {
  store = new Map();
  const local = {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
  };
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('window', { localStorage: local });
});
afterEach(() => vi.unstubAllGlobals());

describe('browser storage keeps only device preferences', () => {
  it('writes the analysis panel and Table History layout preferences and nothing else', async () => {
    const session = await loadSession();
    session.getState().setPending({ kind: 'create', body: { requestId: 'r1', mode: 'online' } as never });
    session.getState().setSetup({ requestId: 'r1', tableId: 't' });
    session.getState().toggleAnalysis();
    expect(JSON.parse(store.get(KEY)!).state).toEqual({ analysisOpen: false, handsBeside: false });
  });

  it('lists Table History’s Hands below the table until the viewer moves them, and remembers where they were moved', async () => {
    store.set(KEY, JSON.stringify({ version: 4, state: { analysisOpen: true } }));
    const session = await loadSession();
    expect(session.getState().handsBeside).toBe(false);
    session.getState().toggleHandsBeside();
    expect((await loadSession()).getState().handsBeside).toBe(true);
  });

  it('holds the pending request and practice setup in memory for the life of the page', async () => {
    const session = await loadSession();
    const attempt = { kind: 'create', body: { requestId: 'r1', mode: 'online' } } as never;
    session.getState().setPending(attempt);
    session.getState().setSetup({ requestId: 'r1' });
    expect(session.getState().pending).toBe(attempt);
    expect(session.getState().setup).toEqual({ requestId: 'r1' });
  });

  it('starts a reloaded page with no request, setup or selection, and removes what an earlier version stored', async () => {
    store.set(KEY, JSON.stringify({ version: 0, state: {
      selectedId: 't', pending: { kind: 'create', body: { requestId: 'r1' } }, setup: { requestId: 'r1', tableId: 't' }, analysisOpen: false, animations: false,
    } }));
    const session = await loadSession();
    expect(session.getState()).toMatchObject({ pending: null, setup: null, analysisOpen: false });
    // The table on screen comes from the address: nothing is selected in storage or in memory.
    expect(session.getState()).not.toHaveProperty('selectedId');
    expect(Object.keys(JSON.parse(store.get(KEY)!).state)).toEqual(['analysisOpen', 'handsBeside']);
  });
});

describe('last-opened times', () => {
  it('are not kept in the browser: the server keeps them, and a reloaded page reads none from storage', async () => {
    const session = await loadSession();
    expect(session.getState()).not.toHaveProperty('opened');
    expect(session.getState()).not.toHaveProperty('markOpened');
    session.getState().toggleAnalysis();
    expect(JSON.parse(store.get(KEY)!).state).not.toHaveProperty('opened');
  });

  it('are removed from what an earlier version stored, keeping its preferences', async () => {
    store.set(KEY, JSON.stringify({ version: 2, state: { analysisOpen: false, animations: false, opened: { t1: 1000 } } }));
    const session = await loadSession();
    expect(session.getState()).toMatchObject({ analysisOpen: false });
    expect(session.getState()).not.toHaveProperty('opened');
    expect(JSON.parse(store.get(KEY)!).state).toEqual({ analysisOpen: false, handsBeside: false });
  });
});

describe('table motion has no preference', () => {
  it('drops the card-animation switch an earlier version stored', async () => {
    store.set(KEY, JSON.stringify({ version: 3, state: { analysisOpen: false, animations: false } }));
    const session = await loadSession();
    expect(session.getState()).not.toHaveProperty('animations');
    expect(session.getState()).not.toHaveProperty('setAnimations');
    expect(JSON.parse(store.get(KEY)!).state).toEqual({ analysisOpen: false, handsBeside: false });
  });
});
