import {randomUUID} from 'expo-crypto';
import {router, useLocalSearchParams} from 'expo-router';
import {GitFork, Network, Plus} from 'lucide-react-native';
import {useCallback, useState} from 'react';
import {FlatList} from 'react-native';
import type {WorkspaceDB} from '../../src/database';
import {Empty, EntryRow, Header} from '../../src/explorer';
import {GlassBottomSheet, GlassButton} from '../../src/glass';
import {Button, ErrorMessage, Field, Screen} from '../../src/ui';
import {useLocal, useWorkspace} from '../../src/workspace';

export default function Graphs() {
  const params = useLocalSearchParams<{kind: string}>();
  const kind = params.kind === 'mindmaps' ? 'mindmaps' : 'knowledgegraphs';
  const space = useWorkspace();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const read = useCallback((db: WorkspaceDB) => db.list(kind), [kind]);
  const {data, loading} = useLocal(read, []);
  const title = kind === 'mindmaps' ? 'Mind Maps' : 'Knowledge Graphs';
  function open(id: string) {router.push({pathname: '/graph/[id]', params: {kind, id}});}
  async function create() {
    const id = randomUUID();
    const nameValue = name.trim();
    try {
      await space.save({kind, base: 0, recordId: id, data: kind === 'mindmaps' ? {title: nameValue, nodes: [], edges: []} :
        {title: nameValue, description: '', nodes: [], relationships: [], config: {layout: 'horizontal', cluster: false}, viewport: {x: 0, y: 0, zoom: 1}}});
      setCreating(false); setName(''); open(id);
    } catch {setError('Could not create the workspace item.');}
  }
  return <Screen>
    <Header title={title} back actions={<GlassButton icon={Plus} label="Create" onPress={() => setCreating(true)}/>}/>
    <FlatList data={data} keyExtractor={row => row.id} contentContainerStyle={{paddingHorizontal: 16}}
      ListEmptyComponent={!loading ? <Empty message={'No ' + title.toLowerCase() + ' yet.'}/> : undefined}
      renderItem={({item}) => <EntryRow title={item.data.title} detail={item.data.nodes.length + ' nodes'}
        icon={kind === 'mindmaps' ? GitFork : Network} onPress={() => open(item.id)}/>}/>
    {creating && <GlassBottomSheet title={kind === 'mindmaps' ? 'New mind map' : 'New knowledge graph'} close={() => setCreating(false)}>
      <Field label="Title" value={name} onChangeText={setName} maxLength={100}/>
      {!!error && <ErrorMessage>{error}</ErrorMessage>}
      <Button label="Create" disabled={!name.trim()} onPress={() => void create()}/>
    </GlassBottomSheet>}
  </Screen>;
}
