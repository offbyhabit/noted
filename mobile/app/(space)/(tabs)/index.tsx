import {router} from 'expo-router';
import {Cloud, CloudOff, Plus, RefreshCw, TriangleAlert} from 'lucide-react-native';
import {ScrollView, View} from 'react-native';
import {useAccount} from '../../../src/account';
import {type WorkspaceDB} from '../../../src/database';
import {byName, Empty, FolderRow, foldersQuery, Header, NoteRow, noteRoute, Section, useCreateNote} from '../../../src/explorer';
import {GlassFloatingAction, GlassButton} from '../../../src/glass';
import {useTheme} from '../../../src/theme';
import {Brand, Screen} from '../../../src/ui';
import {useLocal, useSyncStatus, useWorkspace} from '../../../src/workspace';

const recent = (db: WorkspaceDB) => db.notes({limit: 7});
const favorites = (db: WorkspaceDB) => db.notes({favorite: true, limit: 6});

export default function Home() {
  const t = useTheme();
  const user = useAccount(s => s.session?.user);
  const sync = useSyncStatus();
  const workspace = useWorkspace();
  const create = useCreateNote();
  const {data: notes, loading} = useLocal(recent, []);
  const {data: starred} = useLocal(favorites, []);
  const {data: folders} = useLocal(foldersQuery, []);
  const roots = folders.filter(folder => !folder.data.parentId).sort(byName).slice(0, 6);
  const icon = sync.status === 'Offline' ? CloudOff : sync.status === 'Needs attention' ? TriangleAlert : sync.status === 'Syncing' ? RefreshCw : Cloud;
  return <Screen>
    <View style={{paddingHorizontal: 18, paddingVertical: 7, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}>
      <Brand/>
      <GlassButton label={sync.pending ? sync.status + ' · ' + sync.pending : sync.status} icon={icon} showLabel
        onPress={() => sync.pending || sync.message ? router.push('/sync-status') : workspace.syncNow()}/>
    </View>
    <Header title="Workspace" subtitle={user?.name}/>
    <ScrollView contentContainerStyle={{paddingHorizontal: 18, paddingTop: 5, paddingBottom: 144, gap: 16}}>
      <Section title="Recently edited">
        {notes.map(note => <NoteRow key={note.id} note={note} onPress={() => router.push(noteRoute(note.id))}/>)}
        {!notes.length && !loading && <Empty message="Your recently edited notes will appear here."/>}
      </Section>
      {!!starred.length && <Section title="Favorites">{starred.map(note => <NoteRow key={note.id} note={note} onPress={() => router.push(noteRoute(note.id))}/>)}</Section>}
      {!!roots.length && <Section title="Notebooks">{roots.map(folder => <FolderRow key={folder.id} title={folder.data.name}
        onPress={() => router.push({pathname: '/notes', params: {folder: folder.id}})}/>)}</Section>}
    </ScrollView>
    <GlassFloatingAction label="New note" icon={Plus} bottom={t.appearance.density === 'compact' ? 88 : 94} onPress={() => void create()}/>
  </Screen>;
}
