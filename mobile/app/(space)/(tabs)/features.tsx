import {router} from 'expo-router';
import {BrainCircuit, FlaskConical, GitFork, Link2, Network} from 'lucide-react-native';
import {useEffect, useState} from 'react';
import {ScrollView} from 'react-native';
import {useAccount} from '../../../src/account';
import {EntryRow, Header} from '../../../src/explorer';
import {Screen} from '../../../src/ui';
import {useWorkspace} from '../../../src/workspace';

export default function Features() {
  const api = useWorkspace().api;
  const caps = useAccount(s => s.capabilities);
  const [ai, setAI] = useState<'loading' | 'available' | 'disabled' | 'unavailable'>('loading');
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      const config = await api.get<{manage: boolean}>('/local-ai/config', abort.signal);
      if (!config.manage) {setAI('disabled'); return;}
      const providers = await api.get<{chatModel?: string}[]>('/local-ai/providers', abort.signal);
      if (!abort.signal.aborted) setAI(providers.length ? 'available' : 'disabled');
    })().catch(() => {if (!abort.signal.aborted) setAI('unavailable');});
    return () => abort.abort();
  }, [api]);
  return <Screen>
    <Header title="Features"/>
    <ScrollView contentContainerStyle={{paddingHorizontal: 16, paddingBottom: 90}}>
      <EntryRow title="Mind Maps" detail="Sketch ideas and link notes" icon={GitFork} tone="#bd8838"
        onPress={() => router.push({pathname: '/graphs', params: {kind: 'mindmaps'}})}/>
      {caps?.knowledgeGraphs && <EntryRow title="Knowledge Graphs" detail="Explore connected knowledge" icon={Network}
        onPress={() => router.push({pathname: '/graphs', params: {kind: 'knowledgegraphs'}})}/>}
      <EntryRow title="Local AI" detail={{loading: 'Checking server capabilities', available: 'Conversations with configured local models',
        disabled: 'Local generation unavailable for this workspace', unavailable: 'Server unavailable'}[ai]}
        icon={BrainCircuit} tone="#a98ada" onPress={() => router.push('/ai')}/>
      <EntryRow title="Context Playground" detail="Inspect retrieved notes and graph context" icon={FlaskConical} tone="#489c8f"
        onPress={() => router.push('/context')}/>
      <EntryRow title="Shared Notes" detail="View and manage public links" icon={Link2} onPress={() => router.push('/shared')}/>
    </ScrollView>
  </Screen>;
}
