import * as Background from 'expo-background-task';
import * as SecureStore from 'expo-secure-store';
import * as Tasks from 'expo-task-manager';
import {AppState} from 'react-native';
import {storedSession} from './account';
import {APIError} from './api';
import {openWorkspace} from './database';
import {notedAPI} from './native-api';
import {synchronize} from './sync-run';

const task = 'noted.workspace.pending-writes.v1';
export const devicePreferencesKey = 'noted.device-preferences.v1';
let schedule = Promise.resolve();

export function schedulePendingSync(enabled: boolean) {
  schedule = schedule.then(async () => {
    const registered = await Tasks.isTaskRegisteredAsync(task);
    if (enabled && !registered && await Background.getStatusAsync() === Background.BackgroundTaskStatus.Available) {
      await Background.registerTaskAsync(task, {minimumInterval: 15});
    } else if (!enabled && registered) {
      await Background.unregisterTaskAsync(task);
    }
  }).catch(() => {});
  return schedule;
}

Tasks.defineTask(task, async () => {
  if (AppState.currentState === 'active') return Background.BackgroundTaskResult.Success;
  const abort = new AbortController();
  const expires = Background.addExpirationListener(() => abort.abort());
  const deadline = setTimeout(() => abort.abort(), 22_000);
  let db: Awaited<ReturnType<typeof openWorkspace>> | undefined;
  try {
    const session = await storedSession();
    const preferences = JSON.parse(await SecureStore.getItemAsync(devicePreferencesKey) ?? '{}') as {syncPaused?: boolean};
    if (!session || preferences.syncPaused) {
      await schedulePendingSync(false);
      return Background.BackgroundTaskResult.Success;
    }
    db = await openWorkspace(session);
    if (await db.hasWork()) {
      await synchronize(db, notedAPI(session.origin, session), () => !abort.signal.aborted && AppState.currentState !== 'active',
        async () => {}, abort.signal);
    }
    if (!await db.hasWork()) await schedulePendingSync(false);
    return abort.signal.aborted ? Background.BackgroundTaskResult.Failed : Background.BackgroundTaskResult.Success;
  } catch (error) {
    if (error instanceof APIError && error.status === 401) {
      await schedulePendingSync(false);
      return Background.BackgroundTaskResult.Success;
    }
    return Background.BackgroundTaskResult.Failed;
  } finally {
    clearTimeout(deadline);
    expires.remove();
    await db?.close();
  }
});
