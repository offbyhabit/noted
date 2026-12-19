import type {Appearance, Data, Entry, Kind, Live, Mutation, Note} from '../../frontend/src/model';

export type {Appearance, Data, Entry, Kind, Live, Mutation, Note};
export type MutationResult = {status: 'applied' | 'conflict'; record: Entry};
export type Feed = {changes: {sequence: number; record: Entry}[]; cursor: number; more: boolean};
export const defaultAppearance: Appearance = {
  theme: 'system', accent: 'ocean', sidebar: 'neutral', font: 'sans', fontSize: 16,
  lineHeight: 1.75, width: 880, density: 'comfortable', radius: 8, code: 'graphite', canvas: 'dots', motion: 'system',
};
export const newNote = (folderId = ''): Note => ({
  title: 'Untitled note', body: '', folderId, favorite: false, state: 'active', tagIds: [],
});

export function localRecord(mutation: Mutation, updatedAt: number): Entry {
  return {
    kind: mutation.kind, id: mutation.recordId, revision: mutation.base,
    updatedAt, deleted: mutation.delete, data: mutation.data,
  } as Entry;
}
