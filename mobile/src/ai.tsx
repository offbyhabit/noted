import {router} from 'expo-router';
import {Link2} from 'lucide-react-native';
import {useEffect, useState} from 'react';
import {Text, View} from 'react-native';
import type {Context, ModelOption, ProviderOption, Selection, Source} from '../../frontend/src/ai-client';
import type {WorkspaceDB} from './database';
import {EntryRow, noteRoute, Section} from './explorer';
import {GlassBottomSheet, GlassButton} from './glass';
import {useTheme} from './theme';
import {Copy, ErrorMessage} from './ui';
import {useLocal, useWorkspace} from './workspace';

export type {Context, Detail, Conversation, Message, Preview, Selection} from '../../frontend/src/ai-client';
export const defaultSelection: Selection = {useKnowledge: true, scope: {}, config: {}};
const graphs = (db: WorkspaceDB) => db.list('knowledgegraphs');

export function useProviders() {
  const api = useWorkspace().api;
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      const config = await api.get<{manage: boolean}>('/local-ai/config', abort.signal);
      if (config.manage) {
        const list = await api.get<ProviderOption[]>('/local-ai/providers', abort.signal);
        if (!abort.signal.aborted) setProviders(list);
      }
    })().catch(cause => {if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : 'Server unavailable.');})
      .finally(() => {if (!abort.signal.aborted) setReady(true);});
    return () => abort.abort();
  }, [api]);
  return {providers, ready, error};
}

export function SelectionSheet({title, selection, onChange, close, retrievalOnly = false, providers = []}: {
  title: string; selection: Selection; onChange: (value: Selection) => void; close: () => void;
  retrievalOnly?: boolean; providers?: ProviderOption[];
}) {
  const api = useWorkspace().api;
  const {data: items} = useLocal(graphs, []);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = selection.scope.graphIds ?? [];
  async function selectProvider(provider: ProviderOption) {
    onChange({...selection, providerId: provider.id, model: provider.chatModel || undefined});
    setModels([]); setBusy(true); setError('');
    try {
      const result = await api.write<{models: ModelOption[]}>('POST', '/local-ai/providers/' + provider.id + '/health');
      setModels(result.models.filter(model => model.capability !== 'embedding'));
    } catch (cause) {setError(cause instanceof Error ? cause.message : 'Could not discover models.');}
    finally {setBusy(false);}
  }
  return <GlassBottomSheet title={title} close={close}>
    {!!error && <ErrorMessage>{error}</ErrorMessage>}
    {!retrievalOnly && <Section title="Local providers">
      {!providers.length && <Copy>No local models are available for this account.</Copy>}
      {providers.map(provider => <GlassButton key={provider.id} label={provider.name} disabled={busy}
        selected={provider.id === selection.providerId} onPress={() => void selectProvider(provider)}/>)}
      {!!selection.model && <Copy>{selection.model}</Copy>}
      {models.map(model => <GlassButton key={model.id} label={model.name || model.id}
        selected={model.id === selection.model} onPress={() => onChange({...selection, model: model.id})}/>)}
    </Section>}
    <Section title="Workspace context">
      {!retrievalOnly && <GlassButton label="Use workspace knowledge" selected={selection.useKnowledge}
        onPress={() => onChange({...selection, useKnowledge: !selection.useKnowledge})}/>}
      <GlassButton label="All available graphs" selected={!selected.length}
        onPress={() => onChange({...selection, scope: {...selection.scope, graphIds: []}})}/>
      {items.map(graph => <GlassButton key={graph.id} label={graph.data.title} selected={selected.includes(graph.id)}
        onPress={() => onChange({...selection, scope: {...selection.scope, graphIds: selected.includes(graph.id)
          ? selected.filter(id => id !== graph.id) : [...selected, graph.id]}})}/>)}
      {retrievalOnly && (['hybrid', 'lexical', 'semantic'] as const).map(mode => <GlassButton key={mode}
        label={mode[0]?.toUpperCase() + mode.slice(1)} selected={(selection.config.mode ?? 'hybrid') === mode}
        onPress={() => onChange({...selection, config: {...selection.config, mode}})}/>)}
    </Section>
  </GlassBottomSheet>;
}

export function Sources({context}: {context: Context}) {
  const t = useTheme();
  const [selected, setSelected] = useState<Source>();
  return <View style={{gap: 5}}>
    {!context.sources.length && <Copy>No sources matched.</Copy>}
    {context.sources.map((item, index) => <EntryRow key={item.id + ':' + index} icon={Link2} title={item.title}
      detail={item.kind + ' · revision ' + item.revision} onPress={() => setSelected(item)}/>)}
    {!!selected && <GlassBottomSheet title={selected.title} close={() => setSelected(undefined)}>
      <Copy>{'Revision ' + selected.revision + ' · bytes ' + selected.byteStart + '–' + selected.byteEnd}</Copy>
      <Text selectable style={{color: t.text}}>{selected.markdown}</Text>
      {selected.path?.steps.map(step => <Copy key={step.id}>{step.label || step.type}</Copy>)}
      <GlassButton label="Open source" onPress={() => {
        setSelected(undefined);
        if (selected.kind === 'note') router.push(noteRoute(selected.id));
        else router.push({pathname: '/graph/[id]', params: {id: selected.graphId ?? selected.id, kind: 'knowledgegraphs'}});
      }}/>
    </GlassBottomSheet>}
  </View>;
}
