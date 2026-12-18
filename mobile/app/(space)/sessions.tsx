import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {router} from 'expo-router';
import {Alert, FlatList, View} from 'react-native';
import {useAccount} from '../../src/account';
import {notedAPI} from '../../src/native-api';
import {Button, Copy, ErrorMessage, Heading, Screen} from '../../src/ui';

type ActiveSession = {id: string; label: string; createdAt: number; expiresAt: number; current: boolean};

export default function Sessions() {
  const session = useAccount(s => s.session);
  const cache = useQueryClient();
  const key = ['sessions', session?.origin, session?.user.id];
  const list = useQuery({
    queryKey: key,
    enabled: !!session,
    queryFn: ({signal}) => notedAPI(session!.origin, session!).get<ActiveSession[]>('/sessions', signal),
  });
  const revoke = useMutation({
    mutationFn: async (id: string) => {
      if (!session) return;
      await notedAPI(session.origin, session).write('DELETE', '/sessions/' + encodeURIComponent(id));
    },
    onSuccess: () => cache.invalidateQueries({queryKey: key}),
  });
  return <Screen><FlatList data={list.data ?? []} keyExtractor={item => item.id}
    refreshing={list.isFetching} onRefresh={() => void list.refetch()}
    contentContainerStyle={{padding: 24, gap: 18}}
    ListHeaderComponent={<View style={{gap: 15}}>
      <Button label="Back" secondary onPress={() => router.back()}/>
      <Heading compact>Active sessions</Heading>
      {list.isError && <ErrorMessage>Could not load sessions. Pull to retry.</ErrorMessage>}
      {revoke.isError && <ErrorMessage>Could not revoke that session.</ErrorMessage>}
    </View>}
    renderItem={({item}) => <View style={{gap: 7, paddingBottom: 12}}>
      <Copy>{item.current ? 'This device' : item.label}</Copy>
      <Copy>{'Signed in ' + new Date(item.createdAt).toLocaleDateString()}</Copy>
      {!item.current && <Button label="Revoke session" secondary busy={revoke.isPending && revoke.variables === item.id}
        onPress={() => Alert.alert('Revoke session?', 'That device will need to sign in again.', [
          {text: 'Cancel', style: 'cancel'}, {text: 'Revoke', style: 'destructive', onPress: () => revoke.mutate(item.id)},
        ])}/>}
    </View>}/></Screen>;
}
