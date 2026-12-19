import NetInfo from '@react-native-community/netinfo';
import {createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode} from 'react';
import {AppState, View, ActivityIndicator} from 'react-native';
import {APIError, type Session} from './api';
import {useAccount} from './account';
import {openWorkspace, type WorkspaceDB} from './database';
import {schedulePendingSync} from './background-sync';
import {synchronize} from './sync-run';
import {readEvents} from './events';
import type {Mutation} from './model';
import {notedAPI} from './native-api';
import {useTheme, useDevicePreferences} from './theme';
import {Button, Copy, ErrorMessage, Screen} from './ui';

type SyncStatus = 'Connecting' | 'Offline' | 'Paused' | 'Syncing' | 'Up to date' | 'Needs attention' | 'Retrying';
type Snapshot = {version: number; status: SyncStatus; pending: number; message?: string};
const backoff = (attempt: number) => Math.min(60_000, 1000 * 2 ** Math.min(attempt, 6)) * (.8 + Math.random() * .4);

class Workspace {
  readonly api;
  private listeners = new Set<() => void>();
  private snapshot: Snapshot = {version: 0, status: 'Connecting', pending: 0};
  private connected = false;
  private active = false;
  private paused = false;
  private manual = false;
  private closed = false;
  private dirty = false;
  private running?: Promise<void>;
  private events?: AbortController;
  private retry?: ReturnType<typeof setTimeout>;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private streamRetry?: ReturnType<typeof setTimeout>;
  private attempt = 0;
  private streamAttempt = 0;

  constructor(readonly db: WorkspaceDB, session: Session) {this.api = notedAPI(session.origin, session);}

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {this.listeners.delete(listener);};
  };

  private publish(changes: Partial<Snapshot>, dataChanged = false) {
    if (this.closed) return;
    this.snapshot = {...this.snapshot, ...changes, version: this.snapshot.version + Number(dataChanged)};
    this.listeners.forEach(listener => listener());
  }

  private available() {return this.connected && this.active && (!this.paused || this.manual) && !this.closed;}

  environment(input: {connected?: boolean; active?: boolean; paused?: boolean}) {
    this.connected = input.connected ?? this.connected;
    this.active = input.active ?? this.active;
    this.paused = input.paused ?? this.paused;
    if (input.active) this.publish({}, true);
    if (input.paused !== undefined) void this.background();
    if (this.available()) {
      this.listen();
      this.request();
    } else {
      this.events?.abort();
      clearTimeout(this.retry);
      clearTimeout(this.streamRetry);
      this.retry = this.streamRetry = undefined;
      this.publish({status: this.paused ? 'Paused' : this.connected ? this.snapshot.status : 'Offline'});
    }
  }

  async save(mutation: Omit<Mutation, 'id'>, delay = 0) {
    await this.db.save(mutation);
    this.publish({pending: await this.db.pending()}, true);
    void this.background();
    clearTimeout(this.saveTimer);
    if (delay) this.saveTimer = setTimeout(() => this.request(), delay);
    else this.request();
  }

  async resolve(seq: number, choice: 'remote' | 'local' | 'copy', expectedRevision?: number) {
    await this.db.resolve(seq, choice, expectedRevision);
    this.publish({pending: await this.db.pending()}, true);
    void this.background();
    this.request();
  }

  private async background() {
    if (this.closed) return;
    try {await schedulePendingSync(!this.paused && await this.db.hasWork());} catch {}
  }

  syncNow() {
    if (this.active && this.connected) this.manual = true;
    clearTimeout(this.retry);
    this.retry = undefined;
    this.request();
  }

  private request() {
    this.dirty = true;
    if (!this.available() || this.running || this.retry) return;
    this.running = this.sync().finally(() => {
      this.running = undefined;
      if (this.dirty && !this.retry && this.available()) this.request();
    });
  }

  private async sync() {
    this.publish({status: 'Syncing', message: undefined});
    try {
      while (this.dirty && this.available()) {
        this.dirty = false;
        await synchronize(this.db, this.api, () => this.available(), async () => {
          this.publish({pending: await this.db.pending()}, true);
        });
      }
      this.attempt = 0;
      const pending = await this.db.pending();
      if (this.available()) this.publish({pending, status: this.paused ? 'Paused' : pending ? 'Needs attention' : 'Up to date'});
      void this.background();
    } catch (error) {
      if (error instanceof APIError && error.status === 401) {
        await useAccount.getState().verify();
        return;
      }
      if (!this.available()) return;
      this.publish({status: 'Retrying', message: error instanceof APIError ? error.message : 'Waiting to reconnect to the server.'});
      this.retry = setTimeout(() => {this.retry = undefined; this.request();}, backoff(this.attempt++));
    } finally {
      if (!this.retry) this.manual = false;
    }
  }

  private listen() {
    if (this.events || this.streamRetry || this.paused || !this.available()) return;
    const control = new AbortController();
    this.events = control;
    void readEvents(this.api, '/sync/events', control.signal, name => {
      this.streamAttempt = 0;
      if (name === 'change') this.request();
    }).catch(error => {
      if (error instanceof APIError && error.status === 401) void useAccount.getState().verify();
    }).finally(() => {
      this.events = undefined;
      if (this.available()) {
        this.streamRetry = setTimeout(() => {
          this.streamRetry = undefined;
          this.listen();
        }, control.signal.aborted ? 0 : backoff(this.streamAttempt++));
      }
    });
  }

  async close() {
    this.closed = true;
    clearTimeout(this.saveTimer);
    this.environment({});
    await this.running;
    await this.db.close();
  }
}

const WorkspaceContext = createContext<Workspace | null>(null);

export function WorkspaceProvider({session, children}: {session: Session; children: ReactNode}) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [initialSession] = useState(session);
  const {syncPaused} = useDevicePreferences();
  const t = useTheme();
  useEffect(() => {
    let disposed = false;
    let current: Workspace | undefined;
    void openWorkspace(initialSession).then(db => {
      if (disposed) {void db.close(); return;}
      current = new Workspace(db, initialSession);
      setWorkspace(current);
    }).catch(() => {if (!disposed) setError(true);});
    return () => {disposed = true; void current?.close();};
  }, [initialSession, retry]);

  useEffect(() => {
    if (!workspace) return;
    workspace.environment({active: AppState.currentState === 'active', paused: syncPaused});
    const network = NetInfo.addEventListener(state => {
      workspace.environment({connected: state.isConnected !== false && state.isInternetReachable !== false});
    });
    const app = AppState.addEventListener('change', state => workspace.environment({active: state === 'active'}));
    return () => {network(); app.remove();};
  }, [workspace, syncPaused]);

  if (!workspace) return <Screen><View style={{flex: 1, padding: 24, justifyContent: 'center', gap: 16}}>
    {error ? <><ErrorMessage>Could not open the encrypted workspace.</ErrorMessage>
      <Button label="Try again" onPress={() => {setError(false); setRetry(value => value + 1);}}/>
      <Button label="Sign out" secondary onPress={() => {void useAccount.getState().signOut();}}/></> :
      <><ActivityIndicator color={t.accent}/><Copy>Opening workspace…</Copy></>}
  </View></Screen>;
  return <WorkspaceContext.Provider value={workspace}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error('Workspace is unavailable.');
  return workspace;
}

export function useSyncStatus() {
  const workspace = useWorkspace();
  return useSyncExternalStore(workspace.subscribe, workspace.getSnapshot);
}

export function useLocal<T>(read: (db: WorkspaceDB) => Promise<T>, empty: T, keepPrevious = false) {
  const workspace = useWorkspace();
  const version = useSyncExternalStore(workspace.subscribe, () => workspace.getSnapshot().version);
  const [result, setResult] = useState<{read: typeof read; workspace: Workspace; data: T}>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void read(workspace.db).then(data => {
      if (current) {setResult({read, workspace, data}); setError('');}
    }).catch(() => {if (current) setError('Could not read the offline workspace.');});
    return () => {current = false;};
  }, [read, version, workspace]);
  return useMemo(() => ({
    data: result?.workspace === workspace && (keepPrevious || result.read === read) ? result.data : empty,
    error, loading: result?.workspace !== workspace || result.read !== read,
  }), [result, workspace, read, empty, error, keepPrevious]);
}
