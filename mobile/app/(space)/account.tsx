import {useState} from 'react';
import {Alert, KeyboardAvoidingView, Platform, ScrollView} from 'react-native';
import {useAccount} from '../../src/account';
import {sessionCookie, type User} from '../../src/api';
import {Header, Section} from '../../src/explorer';
import {Button, Copy, ErrorMessage, Field, Screen} from '../../src/ui';
import {useWorkspace} from '../../src/workspace';

export default function AccountScreen() {
  const api = useWorkspace().api;
  const session = useAccount(s => s.session);
  const [name, setName] = useState(session?.user.name ?? '');
  const [old, setOld] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  if (!session) return null;
  async function submit(action: 'profile' | 'password' | 'delete') {
    if (busy) return;
    const {session: current, capabilities} = useAccount.getState();
    if (!current) return;
    setBusy(true); setError(''); setNotice('');
    try {
      if (action === 'profile') {
        const user = await api.write<User>('PATCH', '/account', {name: name.trim()});
        await useAccount.getState().updateSession({...current, user}, capabilities);
        setNotice('Profile saved.');
      } else if (action === 'password') {
        const response = await api.response('/api/v1/account/password', {method: 'POST', body: JSON.stringify({current: old, password})});
        await useAccount.getState().updateSession({...current, ...sessionCookie(response.headers)}, capabilities);
        setNotice('Password changed. Other sessions were signed out.');
      } else {
        await api.write('DELETE', '/account', {password: old});
        await useAccount.getState().signOut();
      }
    } catch (cause) {setError(cause instanceof Error ? cause.message : 'Could not update the account.');}
    finally {setOld(''); setPassword(''); setBusy(false);}
  }
  return <Screen>
    <Header title="Account" back subtitle={session.user.email}/>
    <KeyboardAvoidingView style={{flex: 1}} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding: 16, gap: 16}}>
        {!!error && <ErrorMessage>{error}</ErrorMessage>}
        {!!notice && <Copy>{notice}</Copy>}
        <Section title="Profile">
          <Field label="Display name" value={name} maxLength={120} onChangeText={setName} editable={!busy}/>
          <Button label="Save name" secondary busy={busy} disabled={!name.trim() || name.trim() === session.user.name} onPress={() => void submit('profile')}/>
        </Section>
        <Section title="Password">
          <Field label="Current password" value={old} onChangeText={setOld} secureTextEntry autoComplete="current-password"/>
          <Field label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password"/>
          <Button label="Change password" secondary busy={busy} disabled={!old || !password} onPress={() => void submit('password')}/>
        </Section>
        <Section title="Delete account">
          <Copy>Permanently delete this account and its workspace. Enter your current password to continue.</Copy>
          <Button label="Delete account" secondary disabled={!old || busy} onPress={() => Alert.alert('Delete your account?', 'This permanently deletes your workspace and public links.', [
            {text: 'Cancel', style: 'cancel'}, {text: 'Delete account', style: 'destructive', onPress: () => void submit('delete')},
          ])}/>
        </Section>
      </ScrollView>
    </KeyboardAvoidingView>
  </Screen>;
}
