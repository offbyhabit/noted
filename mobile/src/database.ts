import {digestStringAsync, CryptoDigestAlgorithm, getRandomBytesAsync, randomUUID} from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import {openDatabaseAsync} from 'expo-sqlite';
import type {Session} from './api';
import {schema, WorkspaceDB} from './workspace-db';
export type {Issue, NoteFilter, NoteSummary, WorkspaceDB} from './workspace-db';

let opening = Promise.resolve();
export function openWorkspace(session: Session): Promise<WorkspaceDB> {
  const next = opening.then(async () => {
    const partition = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([session.origin, session.user.id]));
    const keyName = 'noted.workspace.' + partition;
    let key = await SecureStore.getItemAsync(keyName);
    if (!key) {
      key = Array.from(await getRandomBytesAsync(32), byte => byte.toString(16).padStart(2, '0')).join('');
      await SecureStore.setItemAsync(keyName, key, {keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});
    }
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Could not unlock this workspace.');
    const db = await openDatabaseAsync('noted-' + partition + '.db', {useNewConnection: true});
    try {
      if (!await db.getFirstAsync('PRAGMA cipher_version')) throw new Error('Encrypted workspace storage is unavailable.');
      await db.execAsync(`PRAGMA key = "x'${key}'";`);
      await db.execAsync(schema);
      await db.runAsync('INSERT OR IGNORE INTO meta VALUES (?, ?)', 'device', randomUUID());
      return new WorkspaceDB(db, randomUUID);
    } catch (error) {
      await db.closeAsync();
      throw error;
    }
  });
  opening = next.then(() => {}, () => {});
  return next;
}
