import {router} from 'expo-router';
import {Cloud, Fingerprint, LogOut, Palette, Server, UserRound} from 'lucide-react-native';
import {useState} from 'react';
import {Alert, ScrollView} from 'react-native';
import {useAccount} from '../../../src/account';
import {EntryRow, Header, Section} from '../../../src/explorer';
import {Screen} from '../../../src/ui';
import {useSyncStatus} from '../../../src/workspace';

export default function Profile() {
  const session = useAccount(s => s.session);
  const sync = useSyncStatus();
  const [busy, setBusy] = useState(false);
  if (!session) return null;
  function signOut() {
    if (busy) return;
    Alert.alert('Sign out?', sync.pending ? 'Pending changes stay encrypted on this device and resume when you sign back into this workspace.' : 'Sign back in to reopen this workspace.', [
      {text: 'Cancel', style: 'cancel'}, {text: 'Sign out', onPress: () => {
        setBusy(true);
        void useAccount.getState().signOut().catch(() => Alert.alert('Could not update secure storage')).finally(() => setBusy(false));
      }},
    ]);
  }
  return <Screen>
    <Header title="Profile" subtitle={session.user.email}/>
    <ScrollView contentContainerStyle={{paddingHorizontal: 16, paddingBottom: 90, gap: 12}}>
      <Section title="Account">
        <EntryRow title={session.user.name} detail="Account and password" icon={UserRound} onPress={() => router.push('/account')}/>
        <EntryRow title="Active sessions" icon={Fingerprint} onPress={() => router.push('/sessions')}/>
        <EntryRow title="Server connection" detail={session.origin} icon={Server} onPress={signOut}/>
      </Section>
      <Section title="Preferences">
        <EntryRow title="Appearance and editor" icon={Palette} onPress={() => router.push('/appearance')}/>
        <EntryRow title="Synchronization" detail={sync.status} icon={Cloud} onPress={() => router.push('/sync-status')}/>
      </Section>
      <EntryRow title={busy ? 'Signing out…' : 'Sign out'} icon={LogOut} onPress={signOut}/>
    </ScrollView>
  </Screen>;
}
