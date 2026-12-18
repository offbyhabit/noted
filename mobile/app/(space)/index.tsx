import {router} from 'expo-router';
import {useState} from 'react';
import {View} from 'react-native';
import {useAccount} from '../../src/account';
import {Brand, Button, Copy, ErrorMessage, Heading, Screen} from '../../src/ui';

export default function Workspace() {
  const session = useAccount(s => s.session);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!session) return null;
  return <Screen>
    <View style={{padding: 24, gap: 24}}>
      <Brand/>
      <Heading>Workspace</Heading>
      <View style={{gap: 4}}><Copy>{session.user.name}</Copy><Copy>{session.origin}</Copy></View>
      <Button label="Manage sessions" secondary onPress={() => router.push('/sessions')}/>
      {!!error && <ErrorMessage>{error}</ErrorMessage>}
      <Button label="Sign out and switch servers" secondary busy={busy} onPress={() => {
        setBusy(true);
        void useAccount.getState().signOut().catch(() => {setError('Could not update secure storage.');}).finally(() => setBusy(false));
      }}/>
    </View>
  </Screen>;
}
