import {APIError, type API} from './api';
import type {Feed, MutationResult} from './model';
import type {WorkspaceDB} from './workspace-db';

export async function synchronize(db: WorkspaceDB, api: API, available: () => boolean, changed: () => Promise<void>, signal?: AbortSignal) {
  const {device, cursor} = await db.position();
  // Retries keep the frozen mutation ID and payload intact.
  while (available()) {
    const item = await db.next();
    if (!item) break;
    try {
      const result = await api.write<MutationResult>('POST', '/sync', {device, mutation: item.mutation}, signal);
      if ((result.status !== 'applied' && result.status !== 'conflict') ||
          result.record.kind !== item.mutation.kind || result.record.id !== item.mutation.recordId) {
        throw new Error('The server returned an invalid sync acknowledgement.');
      }
      await db.acknowledge(item.seq, result, item.mutation.id);
    } catch (error) {
      if (!(error instanceof APIError) || ![400, 404, 409, 422].includes(error.status)) throw error;
      await db.block(item.seq, error.message, item.mutation.id);
    }
    await changed();
  }
  let next = cursor;
  while (available()) {
    const feed = await api.get<Feed>('/sync?' + new URLSearchParams({device, cursor: String(next)}), signal);
    if (feed.cursor < next || feed.more && feed.cursor === next) throw new Error('The server returned an invalid sync cursor.');
    if (feed.changes.length || feed.cursor !== next) {
      await db.pull(feed);
      await changed();
    }
    next = feed.cursor;
    if (!feed.more) break;
  }
}
