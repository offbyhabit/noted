import {useCallback, useEffect, useState} from 'react';
import {Alert, FlatList, View} from 'react-native';
import {useAccount} from '../../src/account';
import {Header} from '../../src/explorer';
import {Button, Copy, ErrorMessage, Screen} from '../../src/ui';
import {useWorkspace} from '../../src/workspace';

type ActiveSession = {id: string; label: string; createdAt: number; expiresAt: number; current: boolean};

export default function Sessions() {
  const api = useWorkspace().api;
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revoking, setRevoking] = useState<string>();
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const list = await api.get<ActiveSession[]>('/sessions', signal);
      if (!signal?.aborted) {setSessions(list); setError('');}
    } catch {
      if (!signal?.aborted) setError('Could not load sessions. Pull to retry.');
    } finally {if (!signal?.aborted) setLoading(false);}
  }, [api]);
  useEffect(() => {
    const abort = new AbortController();
    void Promise.resolve().then(() => load(abort.signal));
    return () => abort.abort();
  }, [load]);
  async function revoke(id: string) {
    setRevoking(id); setError('');
    try {
      await api.write('DELETE', id ? '/sessions/' + encodeURIComponent(id) : '/sessions');
      if (id) await load();
      else await useAccount.getState().verify();
    } catch {setError('Could not revoke the session.');}
    finally {setRevoking(undefined);}
  }
  return <Screen>
    <Header title="Active sessions" back/>
    {!!error && <View style={{paddingHorizontal: 16}}><ErrorMessage>{error}</ErrorMessage></View>}
    <FlatList data={sessions} keyExtractor={item => item.id} refreshing={loading} onRefresh={() => {setLoading(true); void load();}}
      contentContainerStyle={{padding: 16, gap: 14}}
      renderItem={({item}) => <View style={{gap: 6}}>
        <Copy>{item.current ? 'This device' : item.label}</Copy>
        <Copy>{'Signed in ' + new Date(item.createdAt).toLocaleDateString()}</Copy>
        {!item.current && <Button label="Revoke session" secondary busy={revoking === item.id} disabled={revoking !== undefined}
          onPress={() => Alert.alert('Revoke session?', 'That device will need to sign in again.', [
            {text: 'Cancel', style: 'cancel'}, {text: 'Revoke', style: 'destructive', onPress: () => void revoke(item.id)},
          ])}/>}
      </View>}/>
    {!!sessions.length && <View style={{paddingHorizontal: 16, paddingBottom: 8}}>
      <Button label="Revoke all sessions" secondary busy={revoking === ''} disabled={revoking !== undefined}
        onPress={() => Alert.alert('Revoke all sessions?', 'This signs out all devices, including this one.', [
          {text: 'Cancel', style: 'cancel'}, {text: 'Revoke all', style: 'destructive', onPress: () => void revoke('')},
        ])}/>
    </View>}
  </Screen>;
}
