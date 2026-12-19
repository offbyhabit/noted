import {useLocalSearchParams} from 'expo-router';
import {lazy, Suspense, useCallback} from 'react';
import type {WorkspaceDB} from '../../../src/database';
import {Empty, Header} from '../../../src/explorer';
import {Screen} from '../../../src/ui';
import {useLocal} from '../../../src/workspace';

const GraphCanvas = lazy(() => import('../../../src/graph-canvas'));

export default function GraphScreen() {
  const params = useLocalSearchParams<{kind: string; id: string}>();
  const kind = params.kind === 'mindmaps' ? 'mindmaps' : 'knowledgegraphs';
  const read = useCallback((db: WorkspaceDB) => db.get(kind, params.id), [kind, params.id]);
  const {data, loading, error} = useLocal(read, null);
  if (data) return <Suspense fallback={<Screen><Header title="Opening graph…" back/></Screen>}><GraphCanvas record={data}/></Suspense>;
  return <Screen><Header title="Graph" back/><Empty message={error || (loading ? 'Opening graph…' : 'Graph unavailable.')}/></Screen>;
}
