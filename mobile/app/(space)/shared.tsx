import {router} from 'expo-router';
import {Link2} from 'lucide-react-native';
import {useEffect, useState} from 'react';
import {FlatList} from 'react-native';
import {Empty, EntryRow, Header} from '../../src/explorer';
import {Screen} from '../../src/ui';
import {useWorkspace} from '../../src/workspace';

type Shared = {id: string; title: string; totalViews: number; live: number};

export default function SharedNotes() {
  const workspace = useWorkspace();
  const api = workspace.api;
  const [list, setList] = useState<Shared[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const control = new AbortController();
    void api.get<string[]>('/notes/shared', control.signal).then(async ids => {
      const records: Shared[] = [];
      for (const id of ids) {
        if (control.signal.aborted) return;
        const note = await workspace.db.get('notes', id) ?? await api.get<{data: {title: string}}>('/notes/' + id, control.signal);
        const status = await api.get<{totalViews: number; live: number}>('/notes/' + id + '/share', control.signal);
        records.push({id, title: note.data.title, ...status});
      }
      if (!control.signal.aborted) {setList(records); setError('');}
    })
      .catch(cause => {if (!control.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load public links.');})
      .finally(() => {if (!control.signal.aborted) setBusy(false);});
    return () => control.abort();
  }, [api, refresh, workspace]);
  return <Screen><Header title="Shared notes" back/>
    <FlatList data={list} keyExtractor={row => row.id} refreshing={busy} onRefresh={() => {setBusy(true); setRefresh(value => value + 1);}}
      contentContainerStyle={{paddingHorizontal: 16}} ListEmptyComponent={!busy ? <Empty message={error || 'No active public links.'}/> : undefined}
      renderItem={({item}) => <EntryRow icon={Link2} title={item.title} detail={item.totalViews + ' views · ' + item.live + ' live'}
        onPress={() => router.push({pathname: '/share/[id]', params: {id: item.id}})}/>}/>
  </Screen>;
}
