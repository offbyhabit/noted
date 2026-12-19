import {randomUUID} from 'expo-crypto';
import {router} from 'expo-router';
import {Archive, ArrowLeft, ChevronRight, FileText, Folder, Plus, Star, Trash2, type LucideIcon} from 'lucide-react-native';
import {memo, type ReactNode} from 'react';
import {Alert, Pressable, StyleSheet, Text, View} from 'react-native';
import {GestureDetector, Gesture} from 'react-native-gesture-handler';
import {scheduleOnRN} from 'react-native-worklets';
import {GlassButton} from './glass';
import type {NoteSummary, WorkspaceDB} from './database';
import {newNote} from './model';
import {useTheme} from './theme';
import {Copy, Heading} from './ui';
import {useWorkspace} from './workspace';

export const foldersQuery = (db: WorkspaceDB) => db.list('folders');
export const tagsQuery = (db: WorkspaceDB) => db.list('tags');
export const byName = <T extends {data: {name: string}}>(a: T, b: T) => a.data.name.localeCompare(b.data.name);
export const noteRoute = (id: string, edit = false) => ({pathname: '/note/[id]' as const, params: {id, ...(edit ? {edit: '1'} : {})}});
export const dateText = (time: number) => new Date(time).toLocaleDateString(undefined, {month: 'short', day: 'numeric'});

export function Header({title, back = false, subtitle, actions}: {title: string; back?: boolean; subtitle?: ReactNode; actions?: ReactNode}) {
  const t = useTheme();
  return <View style={{paddingHorizontal: back ? 9 : 18, paddingTop: 7, paddingBottom: 9, flexDirection: 'row', alignItems: 'center', gap: 7}}>
    {back && <GlassButton label="Back" icon={ArrowLeft} onPress={() => router.canGoBack() ? router.back() : router.replace('/')}/>}
    <View style={{flex: 1}}>
      <Heading compact>{title}</Heading>
      {typeof subtitle === 'string' ? <Text style={{color: t.muted, fontSize: 13, marginTop: 2}}>{subtitle}</Text> : subtitle}
    </View>
    {actions}
  </View>;
}

export function Section({title, children}: {title: string; children: ReactNode}) {
  const t = useTheme();
  return <View style={{gap: 3}}>
    <Text accessibilityRole="header" style={{color: t.muted, fontWeight: '700', fontSize: 13, marginVertical: 6}}>{title}</Text>
    {children}
  </View>;
}

export function EntryRow({title, detail, icon: Icon, onPress, onLongPress, selected, tone, end}: {
  title: string; detail?: string; icon: LucideIcon; onPress: () => void; onLongPress?: () => void;
  selected?: boolean; tone?: string; end?: ReactNode;
}) {
  const t = useTheme();
  return <Pressable accessibilityRole="button" accessibilityState={selected === undefined ? undefined : {selected}} onPress={onPress}
    onLongPress={onLongPress} style={({pressed}) => [styles.row, {borderBottomColor: t.line, backgroundColor: pressed || selected ? t.tint : 'transparent'}]}>
    <View style={{width: 32, height: 32, borderRadius: 9, backgroundColor: t.raised, alignItems: 'center', justifyContent: 'center'}}>
      <Icon size={18} color={tone ?? t.accent} strokeWidth={1.7}/>
    </View>
    <View style={{flex: 1, gap: 2}}>
      <Text numberOfLines={1} style={{color: t.text, fontSize: 15, fontWeight: '600'}}>{title}</Text>
      {!!detail && <Text numberOfLines={2} style={{color: t.muted, fontSize: 12}}>{detail}</Text>}
    </View>
    {end ?? <ChevronRight size={17} color={t.dim}/>}
  </Pressable>;
}

export const NoteRow = memo(function NoteRow({note, onPress, onMenu, detail, selected}: {
  note: NoteSummary; onPress: () => void; onMenu?: () => void; detail?: string; selected?: boolean;
}) {
  const t = useTheme();
  const row = <EntryRow title={note.title} detail={detail ?? dateText(note.updatedAt)}
    icon={note.state === 'trash' ? Trash2 : note.state === 'archived' ? Archive : FileText}
    onPress={onPress} onLongPress={onMenu} selected={selected}
    end={note.favorite ? <Star color={t.dark ? '#ebc879' : '#90631d'} size={16} fill={t.dark ? '#ebc879' : '#90631d'}/> : undefined}/>;
  if (!onMenu) return row;
  const swipe = Gesture.Pan().activeOffsetX([-24, 24]).failOffsetY([-12, 12]).onEnd(event => {
    if (Math.abs(event.translationX) > 44) scheduleOnRN(onMenu);
  });
  return <GestureDetector gesture={swipe}>{row}</GestureDetector>;
});

export function FolderRow({title, onPress, onLongPress}: {title: string; onPress: () => void; onLongPress?: () => void}) {
  return <EntryRow title={title} icon={Folder} onPress={onPress} onLongPress={onLongPress}/>;
}

export function Empty({message}: {message: string}) {
  return <View style={{paddingVertical: 26}}><Copy>{message}</Copy></View>;
}

export function useCreateNote() {
  const workspace = useWorkspace();
  return async (folder = '') => {
    const id = randomUUID();
    try {
      await workspace.save({kind: 'notes', recordId: id, base: 0, data: newNote(folder)});
      router.push(noteRoute(id, true));
    } catch {
      Alert.alert('Could not create the note', 'Check available storage and try again.');
    }
  };
}

export function AddNote({onPress}: {onPress: () => void}) {
  return <GlassButton label="New note" icon={Plus} onPress={onPress}/>;
}

const styles = StyleSheet.create({
  row: {minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 6, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth},
});
