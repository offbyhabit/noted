import * as Clipboard from 'expo-clipboard';
import {useLocalSearchParams} from 'expo-router';
import {useCallback, useEffect, useState} from 'react';
import {Alert, ScrollView, Share, Switch, Text, View} from 'react-native';
import {Header} from '../../../src/explorer';
import {GlassSegmentedControl} from '../../../src/glass';
import {useTheme} from '../../../src/theme';
import {Button, Copy, ErrorMessage, Screen} from '../../../src/ui';
import {useWorkspace} from '../../../src/workspace';

type Status = {enabled: boolean; url?: string; mode: 'full' | 'title'; showUpdated: boolean; totalViews: number; recentViews: number; live: number};

export default function ShareNote() {
  const {id} = useLocalSearchParams<{id: string}>();
  const api = useWorkspace().api;
  const t = useTheme();
  const path = '/notes/' + encodeURIComponent(id) + '/share';
  const [status, setStatus] = useState<Status>();
  const [mode, setMode] = useState<Status['mode']>('full');
  const [updated, setUpdated] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(true);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const saved = await api.get<Status>(path, signal);
      setError(''); setStatus(saved); setMode(saved.mode); setUpdated(saved.showUpdated);
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'Could not read sharing settings.');
    } finally {if (!signal?.aborted) setBusy(false);}
  }, [api, path]);
  useEffect(() => {
    const control = new AbortController();
    void Promise.resolve().then(() => load(control.signal));
    return () => control.abort();
  }, [load]);
  async function update(action: 'save' | 'revoke' | 'rotate') {
    setBusy(true); setError(''); setNotice('');
    try {
      const next = action === 'revoke' ? await api.write<Status>('DELETE', path) :
        await api.write<Status>('PUT', path, {mode, showUpdated: updated, regenerate: action === 'rotate'});
      setStatus(next);
      setNotice(next.enabled ? 'Public link saved.' : 'Public link revoked.');
    } catch (cause) {setError(cause instanceof Error ? cause.message : 'Could not update sharing.');}
    finally {setBusy(false);}
  }
  return <Screen>
    <Header title="Share note" back/>
    <ScrollView contentContainerStyle={{padding: 16, gap: 12}}>
      {!!error && <ErrorMessage>{error}</ErrorMessage>}
      {!status ? <Button label="Try again" secondary busy={busy} onPress={() => {setBusy(true); void load();}}/> : <>
        <Copy>Anyone with the public link can read the fields you choose. Subsequent note edits appear at the same address.</Copy>
        <GlassSegmentedControl options={[{label: 'Full note', value: 'full'}, {label: 'Title only', value: 'title'}]} value={mode} onChange={setMode}/>
        <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}><Copy>Show last updated date</Copy>
          <Switch accessibilityLabel="Show last updated date" value={updated} onValueChange={setUpdated}/></View>
        <Button label={status.enabled ? 'Save link settings' : 'Create public link'} busy={busy} onPress={() => void update('save')}/>
        {!!status.url && <>
          <Text selectable style={{color: t.accent}}>{status.url}</Text>
          <Copy>{status.totalViews} total · {status.recentViews} recent · {status.live} live</Copy>
          <Button label="Copy link" secondary onPress={() => void Clipboard.setStringAsync(status.url!).then(() => setNotice('Link copied.')).catch(() => setError('Could not copy the link.'))}/>
          <Button label="Share link" secondary onPress={() => void Share.share({message: status.url!, url: status.url!}).catch(() => setError('Could not open the share sheet.'))}/>
          <Button label="Replace link" secondary disabled={busy} onPress={() => Alert.alert('Replace public link?', 'The previous link will stop working.', [
            {text: 'Cancel', style: 'cancel'}, {text: 'Replace', onPress: () => void update('rotate')},
          ])}/>
          <Button label="Revoke link" secondary disabled={busy} onPress={() => Alert.alert('Revoke public link?', 'People will lose public access to this note.', [
            {text: 'Cancel', style: 'cancel'}, {text: 'Revoke', style: 'destructive', onPress: () => void update('revoke')},
          ])}/>
          <Button label="Refresh analytics" secondary disabled={busy} onPress={() => {setBusy(true); void load();}}/>
        </>}
      </>}
      {!!notice && <Copy>{notice}</Copy>}
    </ScrollView>
  </Screen>;
}
