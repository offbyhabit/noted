import * as SecureStore from 'expo-secure-store';
import {create} from 'zustand';
import {APIError, readSession, type Capabilities, type Session} from './api';
import {notedAPI} from './native-api';

const activeKey = 'noted.active-session.v1';
const originKey = 'noted.last-origin.v1';
const pendingKey = 'noted.pending-revocations.v1';
const keyOptions = {keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY};

type Account = {
  session: Session | null;
  booting: boolean;
  lastOrigin: string;
  capabilities: Capabilities | null;
  notice: string | null;
  boot: () => Promise<void>;
  verify: () => Promise<void>;
  accept: (session: Session, capabilities: Capabilities) => Promise<void>;
  signOut: () => Promise<void>;
};

async function pendingRevocations(): Promise<Session[]> {
  const raw = await SecureStore.getItemAsync(pendingKey);
  try {
    const parsed = JSON.parse(raw ?? '[]') as unknown[];
    return parsed.flatMap(value => {
      const session = readSession(JSON.stringify(value));
      return session ? [session] : [];
    });
  } catch {
    return [];
  }
}

let revocationRun: Promise<void> | undefined;
export function retryRevocations() {
  if (!revocationRun) {
    revocationRun = (async () => {
      const waiting: Session[] = [];
      for (const item of await pendingRevocations()) {
        try {
          await notedAPI(item.origin, item).write('POST', '/auth/logout');
        } catch (error) {
          if (!(error instanceof APIError && error.status === 401)) waiting.push(item);
        }
      }
      await SecureStore.setItemAsync(pendingKey, JSON.stringify(waiting), keyOptions);
    })().finally(() => {revocationRun = undefined;});
  }
  return revocationRun;
}

export const useAccount = create<Account>((set, get) => ({
  session: null,
  booting: true,
  lastOrigin: process.env.EXPO_PUBLIC_DEFAULT_SERVER || '',
  capabilities: null,
  notice: null,
  boot: async () => {
    try {
      const raw = await SecureStore.getItemAsync(activeKey);
      const session = readSession(raw);
      const lastOrigin = await SecureStore.getItemAsync(originKey);
      set({session, lastOrigin: lastOrigin || get().lastOrigin});
      if (raw && !session) await SecureStore.deleteItemAsync(activeKey);
      if (session) await get().verify();
    } catch {
      set({notice: 'Secure storage is unavailable. Unlock your device and try again.'});
    } finally {
      set({booting: false});
    }
  },
  verify: async () => {
    const session = get().session;
    if (!session) return;
    const api = notedAPI(session.origin, session);
    try {
      const user = await api.get<Session['user']>('/auth/me');
      if (user.id !== session.user.id) throw new APIError(401, 'Account changed.');
      const capabilities = await api.get<Capabilities>('/auth/config');
      if (get().session?.token === session.token) set({capabilities});
    } catch (error) {
      if (error instanceof APIError && error.status === 401 && get().session?.token === session.token) {
        await SecureStore.deleteItemAsync(activeKey);
        set({session: null, capabilities: null, notice: 'Sign in again to reconnect your workspace.'});
      }
    }
  },
  accept: async (session, capabilities) => {
    await SecureStore.setItemAsync(originKey, session.origin, keyOptions);
    await SecureStore.setItemAsync(activeKey, JSON.stringify(session), keyOptions);
    set({session, capabilities, lastOrigin: session.origin, notice: null});
  },
  signOut: async () => {
    const session = get().session;
    if (!session) return;
    await revocationRun?.catch(() => {});
    const waiting = await pendingRevocations();
    await SecureStore.setItemAsync(pendingKey, JSON.stringify([...waiting, session]), keyOptions);
    await SecureStore.deleteItemAsync(activeKey);
    set({session: null, capabilities: null, notice: null});
    void retryRevocations().catch(() => {});
  },
}));
