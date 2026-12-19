import {randomUUID} from 'expo-crypto';
import {router, useLocalSearchParams} from 'expo-router';
import {Archive, ArrowUpDown, Check, Ellipsis, Folder, FolderPlus, ListChecks, Plus, RotateCcw, Star, Tag, Trash2} from 'lucide-react-native';
import {useCallback, useMemo, useState} from 'react';
import {Alert, FlatList, View} from 'react-native';
import {type NoteSummary, type WorkspaceDB} from '../../../src/database';
import {AddNote, byName, Empty, FolderRow, foldersQuery, Header, NoteRow, noteRoute, tagsQuery, useCreateNote} from '../../../src/explorer';
import {GlassBottomSheet, GlassButton, GlassContextMenu, GlassSegmentedControl} from '../../../src/glass';
import type {Live, Note} from '../../../src/model';
import {Button, Field, Screen, Copy} from '../../../src/ui';
import {useLocal, useWorkspace} from '../../../src/workspace';

const states = [{label: 'Notes', value: 'active'}, {label: 'Archive', value: 'archived'}, {label: 'Trash', value: 'trash'}] as const;
type Sheet = 'filter' | 'create' | 'move' | 'rename' | 'tags' | 'newTag';
type Target = {kind: 'notes' | 'folders' | 'tags'; id: string};

export default function Notes() {
  const params = useLocalSearchParams<{folder?: string}>();
  const workspace = useWorkspace();
  const {data: folders} = useLocal(foldersQuery, []);
  const {data: tags} = useLocal(tagsQuery, []);
  const [folder, setFolder] = useState(params.folder);
  const [routeFolder, setRouteFolder] = useState(params.folder);
  const [tag, setTag] = useState<string>();
  const [favorite, setFavorite] = useState(false);
  const [state, setState] = useState<Note['state']>('active');
  const [order, setOrder] = useState<'recent' | 'title'>('recent');
  const [size, setSize] = useState(40);
  const [select, setSelect] = useState<Set<string>>();
  const [menu, setMenu] = useState<Target>();
  const [target, setTarget] = useState<Target>();
  const [sheet, setSheet] = useState<Sheet>();
  const [name, setName] = useState('');
  const create = useCreateNote();
  if (params.folder !== routeFolder) {
    setRouteFolder(params.folder);
    if (params.folder) {setFolder(params.folder); setState('active');}
  }
  const read = useCallback((db: WorkspaceDB) => db.notes({state, folder: state === 'active' ? folder : undefined, tag, favorite, order, limit: size}), [state, folder, tag, favorite, order, size]);
  const {data, loading, error} = useLocal(read, [], true);
  const current = folders.find(item => item.id === folder);
  const children = useMemo(() => folders.filter(item => item.data.parentId === (folder ?? '')).sort(byName), [folders, folder]);
  const close = () => setSheet(undefined);
  const fail = (error: unknown) => Alert.alert('Could not save', error instanceof Error ? error.message : 'Try again.');
  const mutate = async (ids: string[], update: (note: Note) => Note) => {
    for (const id of ids) {
      const row = await workspace.db.get('notes', id);
      if (row) await workspace.save({kind: 'notes', recordId: id, base: row.revision, data: update(row.data)});
    }
    setSelect(undefined);
  };
  function open(type: Sheet, item?: Target, text = '') {
    setTarget(item); setName(text); setSheet(type);
  }
  function noteMenu(note: NoteSummary) {setMenu({kind: 'notes', id: note.id});}
  function confirmDelete(item: Target) {
    Alert.alert('Delete permanently?', 'This removes the item from your workspace after synchronization.', [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Delete', style: 'destructive', onPress: () => {void (async () => {
        const row = await workspace.db.get(item.kind, item.id);
        if (row) await workspace.save({kind: item.kind, recordId: item.id, base: row.revision, delete: true});
      })().catch(fail);}},
    ]);
  }
  const selected = select ? [...select] : [];
  const note = menu?.kind === 'notes' ? data.find(row => row.id === menu.id) : undefined;
  const notebook = menu?.kind === 'folders' ? folders.find(row => row.id === menu.id) : undefined;
  const tap = (row: NoteSummary) => {
    if (!select) {router.push(noteRoute(row.id)); return;}
    const keys = new Set(select);
    if (keys.has(row.id)) keys.delete(row.id); else keys.add(row.id);
    setSelect(keys);
  };
  function saveName() {
    const trimmed = name.trim();
    if (!trimmed) return;
    void (async () => {
      if (sheet === 'create') await workspace.save({kind: 'folders', recordId: randomUUID(), base: 0, data: {name: trimmed, parentId: folder ?? ''}});
      if (sheet === 'newTag') await workspace.save({kind: 'tags', recordId: randomUUID(), base: 0, data: {name: trimmed}});
      if (sheet === 'rename' && target?.kind === 'notes') await mutate([target.id], previous => ({...previous, title: trimmed}));
      if (sheet === 'rename' && target?.kind === 'folders') {
        const row = await workspace.db.get('folders', target.id);
        if (row) await workspace.save({kind: 'folders', recordId: target.id, base: row.revision, data: {...row.data, name: trimmed}});
      }
      close();
    })().catch(fail);
  }
  function move(destination: string) {
    void (async () => {
      if (target?.kind === 'folders') {
        const row = await workspace.db.get('folders', target.id);
        if (row) await workspace.save({kind: 'folders', recordId: row.id, base: row.revision, data: {...row.data, parentId: destination}});
      } else await mutate(target ? [target.id] : selected, row => ({...row, folderId: destination}));
      close();
    })().catch(fail);
  }
  function folderPath(item: Live<'folders'>) {
    const names = [item.data.name];
    const seen = new Set([item.id]);
    let parent = item.data.parentId;
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const ancestor = folders.find(row => row.id === parent);
      if (!ancestor) break;
      names.unshift(ancestor.data.name);
      parent = ancestor.data.parentId;
    }
    return names.join(' / ');
  }
  function canMoveTo(item: Live<'folders'>) {
    if (!target || target.kind !== 'folders') return true;
    const seen = new Set<string>();
    let current: Live<'folders'> | undefined = item;
    while (current && !seen.has(current.id)) {
      if (current.id === target.id) return false;
      seen.add(current.id);
      const parent: string = current.data.parentId;
      current = folders.find(row => row.id === parent);
    }
    return true;
  }
  return <Screen>
    <Header title={select ? selected.length + ' selected' : current?.data.name ?? 'Notes'} actions={<>
      {select ? <><GlassButton label="Move selection" icon={Folder} disabled={!selected.length} onPress={() => open('move')}/>
        <GlassButton label={state === 'trash' ? 'Restore selection' : 'Trash selection'} icon={state === 'trash' ? RotateCcw : Trash2}
          disabled={!selected.length} onPress={() => void mutate(selected, row => ({...row, state: state === 'trash' ? 'active' : 'trash'})).catch(fail)}/>
        <GlassButton label="Done selecting" icon={Check} onPress={() => setSelect(undefined)}/></> : <>
        <GlassButton label="Sort and filter" icon={ArrowUpDown} onPress={() => open('filter')}/>
        <GlassButton label="Workspace actions" icon={Ellipsis} onPress={() => setMenu({kind: 'tags', id: ''})}/>
        <AddNote onPress={() => void create(folder)}/>
      </>}
    </>}/>
    <View style={{paddingHorizontal: 16, paddingBottom: 6}}>
      <GlassSegmentedControl options={states} value={state} onChange={value => {setState(value); setSelect(undefined); setSize(40);}}/>
    </View>
    <FlatList data={data} keyExtractor={row => row.id} contentContainerStyle={{paddingHorizontal: 16, paddingBottom: 92}}
      initialNumToRender={14} maxToRenderPerBatch={12} windowSize={7}
      onEndReached={() => {if (data.length === size) setSize(value => value + 40);}} onEndReachedThreshold={.4}
      ListHeaderComponent={state === 'active' ? <View>
        {folder !== undefined && <FolderRow title={current?.data.parentId ? 'Parent notebook' : 'All notes'}
          onPress={() => {setFolder(current?.data.parentId || undefined); setSize(40);}}/>}
        {children.map(item => <FolderRow key={item.id} title={item.data.name} onPress={() => {setFolder(item.id); setSize(40);}}
          onLongPress={() => setMenu({kind: 'folders', id: item.id})}/>)}
      </View> : undefined}
      ListEmptyComponent={!loading ? <Empty message={error || 'No notes match this view.'}/> : undefined}
      renderItem={({item}) => <NoteRow note={item} selected={select?.has(item.id)} onPress={() => tap(item)}
        onMenu={() => select ? tap(item) : noteMenu(item)}/>}/>
    {menu && <GlassContextMenu title={note?.title ?? notebook?.data.name ?? 'Workspace'} close={() => setMenu(undefined)}
      actions={note ? [
        {label: 'Rename', onPress: () => open('rename', menu, note.title)},
        {label: 'Move', icon: Folder, onPress: () => open('move', menu)},
        {label: note.favorite ? 'Remove favorite' : 'Add to favorites', icon: Star, onPress: () => void mutate([note.id], row => ({...row, favorite: !row.favorite})).catch(fail)},
        {label: 'Tags', icon: Tag, onPress: () => open('tags', menu)},
        {label: note.state === 'active' ? 'Archive' : 'Restore', icon: Archive,
          onPress: () => void mutate([note.id], row => ({...row, state: row.state === 'active' ? 'archived' : 'active'})).catch(fail)},
        {label: note.state === 'trash' ? 'Delete permanently' : 'Move to trash', icon: Trash2, danger: true,
          onPress: () => note.state === 'trash' ? confirmDelete(menu) : void mutate([note.id], row => ({...row, state: 'trash'})).catch(fail)},
        {label: 'Select notes', icon: ListChecks, onPress: () => setSelect(new Set([note.id]))},
      ] : notebook ? [
        {label: 'Rename notebook', onPress: () => open('rename', menu, notebook.data.name)},
        {label: 'Move notebook', icon: Folder, onPress: () => open('move', menu)},
        {label: 'Delete empty notebook', icon: Trash2, danger: true, onPress: () => confirmDelete(menu)},
      ] : [
        {label: 'New notebook', icon: FolderPlus, onPress: () => open('create')},
        {label: 'New tag', icon: Plus, onPress: () => open('newTag')},
        {label: 'Select notes', icon: ListChecks, onPress: () => setSelect(new Set())},
      ]}/>}
    {!!sheet && <GlassBottomSheet title={{filter: 'Sort and filter', create: 'New notebook', newTag: 'New tag',
      move: 'Move to notebook', rename: 'Rename', tags: 'Edit tags'}[sheet]} close={close}>
      {sheet === 'filter' && <>
        <GlassSegmentedControl options={[{label: 'Recently edited', value: 'recent'}, {label: 'Title', value: 'title'}]} value={order} onChange={setOrder}/>
        <GlassButton label="Favorites only" icon={Star} showLabel selected={favorite} onPress={() => setFavorite(!favorite)}/>
        <GlassButton label="All tags" icon={Tag} showLabel selected={!tag} onPress={() => setTag(undefined)}/>
        {[...tags].sort(byName).map(item => <GlassButton key={item.id} label={item.data.name} showLabel selected={tag === item.id} onPress={() => setTag(item.id)}/>)}
      </>}
      {(sheet === 'create' || sheet === 'rename' || sheet === 'newTag') && <>
        <Field label="Name" maxLength={160} value={name} onChangeText={setName} onSubmitEditing={saveName}/>
        <Button label="Save" disabled={!name.trim()} onPress={saveName}/>
      </>}
      {sheet === 'move' && <>
        <FolderRow title="Workspace root" onPress={() => move('')}/>
        {[...folders].sort(byName).filter(canMoveTo)
          .map(item => <FolderRow key={item.id} title={folderPath(item)} onPress={() => move(item.id)}/>)}
      </>}
      {sheet === 'tags' && target && <>
        {!tags.length && <Copy>Create tags from Workspace actions.</Copy>}
        {[...tags].sort(byName).map(item => <GlassButton key={item.id} label={item.data.name} icon={Tag} showLabel
          selected={JSON.parse(data.find(row => row.id === target.id)?.tagIds ?? '[]').includes(item.id)}
          onPress={() => void mutate([target.id], row => ({...row, tagIds: row.tagIds.includes(item.id)
            ? row.tagIds.filter(id => id !== item.id) : [...row.tagIds, item.id]})).catch(fail)}/>)}
      </>}
    </GlassBottomSheet>}
  </Screen>;
}
