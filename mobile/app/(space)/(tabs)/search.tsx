import {router} from 'expo-router';
import {Filter, History, Search as SearchIcon} from 'lucide-react-native';
import {useCallback, useEffect, useState} from 'react';
import {FlatList, Text, View} from 'react-native';
import type {NoteSummary, WorkspaceDB} from '../../../src/database';
import {byName, Empty, EntryRow, foldersQuery, Header, noteRoute, tagsQuery} from '../../../src/explorer';
import {GlassBottomSheet, GlassButton, GlassSearchBar} from '../../../src/glass';
import type {Live} from '../../../src/model';
import {useTheme} from '../../../src/theme';
import {Copy, Screen} from '../../../src/ui';
import {useLocal, useWorkspace} from '../../../src/workspace';

const queries = (db: WorkspaceDB) => db.recentQueries();
const pageSize = 30;
function snippet(body: string, query: string) {
  const plain = body.replace(/\s+/g, ' ');
  const lower = plain.toLocaleLowerCase();
  const words = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
  const index = words.map(word => lower.indexOf(word.toLocaleLowerCase())).find(value => value >= 0) ?? 0;
  const start = Math.max(0, index - 32);
  const section = plain.slice(start, start + 120);
  const highlighted = words.length ? section.replace(new RegExp(words.join('|'), 'giu'), '⟦$&⟧') : section;
  return (start ? '…' : '') + highlighted + (plain.length > start + 120 ? '…' : '');
}

export default function SearchScreen() {
  const t = useTheme();
  const space = useWorkspace();
  const {data: folders} = useLocal(foldersQuery, []);
  const {data: tags} = useLocal(tagsQuery, []);
  const [recent, setRecent] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [folder, setFolder] = useState<string>();
  const [tag, setTag] = useState<string>();
  const [filter, setFilter] = useState(false);
  const [hits, setHits] = useState<NoteSummary[]>([]);
  const [source, setSource] = useState<'server' | 'offline'>('server');
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [hasMore, setMore] = useState(false);

  const apply = useCallback((value: string) => {
    const next = value.trim();
    if (next === query) return;
    setQuery(next); setPage(0); setHits([]); setMore(false); setBusy(!!next);
  }, [query]);

  useEffect(() => {void queries(space.db).then(setRecent).catch(() => {});}, [space]);
  useEffect(() => {
    const timer = setTimeout(() => apply(text), 270);
    return () => clearTimeout(timer);
  }, [text, apply]);
  useEffect(() => {
    if (!query) return;
    const abort = new AbortController();
    const offset = page * pageSize;
    void (async () => {
      const params = new URLSearchParams({q: query, limit: String(pageSize), offset: String(offset)});
      if (folder) params.set('folder', folder);
      if (tag) params.set('tag', tag);
      try {
        const list = await space.api.get<Live<'notes'>[]>('/search?' + params, abort.signal);
        if (abort.signal.aborted) return;
        const append = list.map(row => ({...row.data, id: row.id, revision: row.revision, updatedAt: row.updatedAt,
          favorite: Number(row.data.favorite), tagIds: JSON.stringify(row.data.tagIds), snippet: snippet(row.data.body, query)}));
        setSource('server');
        setHits(previous => page ? [...previous, ...append.filter(row => !previous.some(item => item.id === row.id))] : append);
        setMore(list.length === pageSize);
      } catch {
        if (abort.signal.aborted) return;
        const list = await space.db.notes({query, folder, tag, limit: pageSize, offset});
        if (abort.signal.aborted) return;
        setSource('offline');
        setHits(previous => page ? [...previous, ...list.filter(row => !previous.some(item => item.id === row.id))] : list);
        setMore(list.length === pageSize);
      } finally {if (!abort.signal.aborted) setBusy(false);}
    })().catch(() => {if (!abort.signal.aborted) setHits([]);});
    return () => abort.abort();
  }, [space, query, folder, tag, page]);

  function remember(value: string) {
    const next = value.trim();
    if (!next) return;
    void space.db.remember(next).then(() => queries(space.db)).then(setRecent).catch(() => {});
  }
  return <Screen>
    <Header title="Search" subtitle={source === 'offline' && query ? 'Cached notes' : undefined}
      actions={<GlassButton icon={Filter} label="Search filters" selected={!!folder || !!tag} onPress={() => setFilter(true)}/>}/>
    <View style={{paddingHorizontal: 16, paddingBottom: 6}}>
      <GlassSearchBar value={text} onChange={setText} onSubmit={() => {apply(text); remember(text);}}/>
    </View>
    {!query ? <View style={{paddingHorizontal: 16, paddingTop: 8}}>
      {recent.length > 0 && <Copy>Recent searches</Copy>}
      {recent.map(value => <EntryRow key={value} title={value} icon={History} onPress={() => {setText(value); apply(value);}}/>)}
    </View> : <FlatList data={hits} keyboardShouldPersistTaps="handled" keyExtractor={row => row.id}
      contentContainerStyle={{paddingHorizontal: 16, paddingBottom: 96}} onEndReachedThreshold={.4}
      onEndReached={() => {if (!busy && hasMore) {setMore(false); setBusy(true); setPage(value => value + 1);}}}
      ListEmptyComponent={<Empty message={busy ? 'Searching…' : 'No matching notes.'}/>}
      renderItem={({item}) => <View>
        <EntryRow icon={SearchIcon} title={item.title} onPress={() => {remember(query); router.push(noteRoute(item.id));}}/>
        {!!item.snippet && <Text numberOfLines={2} style={{color: t.muted, marginLeft: 48, paddingVertical: 5, fontSize: 13}}>
          {item.snippet.split(/(⟦[^⟧]+⟧)/g).map((part, index) => part.startsWith('⟦') ?
            <Text key={index} style={{color: t.accent, fontWeight: '700'}}>{part.slice(1, -1)}</Text> : part)}
        </Text>}
      </View>}/>}
    {filter && <GlassBottomSheet title="Search filters" close={() => setFilter(false)}>
      <Copy>Notebook</Copy><GlassButton label="All notebooks" selected={!folder} onPress={() => {if (folder) {setPage(0); setBusy(!!query); setFolder(undefined);}}}/>
      {[...folders].sort(byName).map(item => <GlassButton key={item.id} label={item.data.name} selected={folder === item.id}
        onPress={() => {if (folder !== item.id) {setPage(0); setBusy(!!query); setFolder(item.id);}}}/>)}
      <Copy>Tag</Copy><GlassButton label="All tags" selected={!tag} onPress={() => {if (tag) {setPage(0); setBusy(!!query); setTag(undefined);}}}/>
      {[...tags].sort(byName).map(item => <GlassButton key={item.id} label={item.data.name} selected={tag === item.id}
        onPress={() => {if (tag !== item.id) {setPage(0); setBusy(!!query); setTag(item.id);}}}/>)}
    </GlassBottomSheet>}
  </Screen>;
}
