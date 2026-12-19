import {useState} from 'react';
import {Alert, ScrollView, Text, View} from 'react-native';
import type {WorkspaceDB} from '../../src/database';
import {Empty, Header, Section} from '../../src/explorer';
import {GlassBottomSheet} from '../../src/glass';
import type {Note} from '../../src/model';
import {useTheme} from '../../src/theme';
import {Button, Copy, Screen} from '../../src/ui';
import {useLocal, useSyncStatus, useWorkspace} from '../../src/workspace';

const issues = (db: WorkspaceDB) => db.issues();
function label(data: unknown) {
  const item = data as {title?: string; name?: string} | undefined;
  return item?.title ?? item?.name ?? 'Workspace change';
}

export default function SyncStatus() {
  const sync = useSyncStatus();
  const space = useWorkspace();
  const t = useTheme();
  const {data} = useLocal(issues, []);
  const [selected, setSelected] = useState<number>();
  const issue = data.find(item => item.seq === selected);
  function resolve(choice: 'remote' | 'local' | 'copy') {
    if (!issue) return;
    void space.resolve(issue.seq, choice, issue.remote?.revision).then(() => setSelected(undefined))
      .catch(cause => Alert.alert('Could not resolve this change', cause instanceof Error ? cause.message : 'Try again.'));
  }
  const body = issue ? (issue.local.data as Note | undefined)?.body : undefined;
  const remote = issue?.remote?.kind === 'notes' ? issue.remote.data?.body : undefined;
  return <Screen>
    <Header title="Synchronization" back subtitle={sync.status}/>
    <ScrollView contentContainerStyle={{padding: 16, gap: 12}}>
      <Copy>{sync.pending ? sync.pending + ' changes waiting' : 'No changes waiting'}</Copy>
      {!!sync.message && <Copy>{sync.message}</Copy>}
      <Button label="Sync now" secondary onPress={() => space.syncNow()}/>
      {data.length ? <Section title="Review changes">{data.map(item => <View key={item.seq} style={{gap: 4, paddingVertical: 6}}>
        <Button label={label(item.local.data)} secondary onPress={() => setSelected(item.seq)}/>
        <Copy>{item.message}</Copy>
      </View>)}</Section> : <Empty message="There are no changes to review."/>}
    </ScrollView>
    {issue && <GlassBottomSheet title="Review change" close={() => setSelected(undefined)}>
      <Copy>{issue.message}</Copy>
      <Section title="This device"><Text selectable style={{color: t.text}}>{issue.local.delete ? 'Deleted' : body ?? JSON.stringify(issue.local.data, null, 2)}</Text></Section>
      {issue.remote && <Section title={'Server revision ' + issue.remote.revision}>
        <Text selectable style={{color: t.text}}>{issue.remote.deleted ? 'Deleted' : remote ?? JSON.stringify(issue.remote.data, null, 2)}</Text>
      </Section>}
      {issue.local.kind === 'notes' && !issue.local.delete && <Button label="Save local as a separate note" onPress={() => resolve('copy')}/>}
      {!issue.remote?.deleted && <Button label={issue.remote ? 'Apply local version' : 'Retry local change'} secondary onPress={() => resolve('local')}/>}
      <Button label={issue.remote ? 'Keep server version' : 'Discard queued change'} secondary onPress={() =>
        Alert.alert('Discard the local change?', 'The local version will be removed from the queue.', [
          {text: 'Cancel', style: 'cancel'}, {text: 'Discard', style: 'destructive', onPress: () => resolve('remote')},
        ])}/>
    </GlassBottomSheet>}
  </Screen>;
}
