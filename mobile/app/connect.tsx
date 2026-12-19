import {useState} from 'react';
import {KeyboardAvoidingView, Platform, ScrollView, Text, View} from 'react-native';
import {useAccount} from '../src/account';
import {serverOrigin, type Capabilities} from '../src/api';
import {notedAPI} from '../src/native-api';
import {useTheme} from '../src/theme';
import {Brand, Button, Copy, ErrorMessage, Field, Heading, Screen} from '../src/ui';

export default function Connect() {
  const t = useTheme();
  const [address, setAddress] = useState(useAccount.getState().lastOrigin);
  const [connected, setConnected] = useState<{origin: string; caps: Capabilities}>();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [register, setRegister] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reset, setReset] = useState<'request' | 'confirm'>();
  const [code, setCode] = useState('');
  const notice = useAccount(s => s.notice);

  async function connect() {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const origin = serverOrigin(address);
      setConnected({origin, caps: await notedAPI(origin).check()});
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not connect.');
    } finally {
      setBusy(false);
    }
  }

  async function signIn() {
    if (busy || !connected) return;
    setError('');
    setBusy(true);
    setPassword('');
    try {
      const origin = connected.origin;
      const session = await notedAPI(origin).signIn({email: email.trim(), password, ...(register ? {name: name.trim()} : {})}, register);
      await useAccount.getState().accept(session, connected.caps);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  }

  async function recover() {
    if (!connected || busy || !reset) return;
    setBusy(true); setError('');
    try {
      const api = notedAPI(connected.origin);
      if (reset === 'request') {
        await api.write('POST', '/auth/password-reset/request', {email: email.trim()});
        setReset('confirm');
      } else {
        await api.write('POST', '/auth/password-reset/confirm', {email: email.trim(), code: code.trim(), password});
        setReset(undefined); setCode(''); setPassword('');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reset the password.');
    } finally {setBusy(false);}
  }

  return <Screen>
    <KeyboardAvoidingView style={{flex: 1}} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{flexGrow: 1, padding: 24, justifyContent: 'center'}}>
        <View style={{width: '100%', maxWidth: 440, alignSelf: 'center', gap: 22}}>
          <Brand/>
          <View style={{gap: 8}}>
            <Heading>{connected ? reset ? 'Reset password' : register ? 'Create an account' : 'Sign in' : 'Connect to noted.'}</Heading>
            {connected ? <Text style={{color: t.accent, fontSize: 14}}>{connected.origin}</Text> :
              <Copy>Enter the address of the server that hosts your workspace.</Copy>}
            {!!notice && <Copy>{notice}</Copy>}
          </View>
          {connected && reset ? <View style={{gap: 15}}>
            <Field label="Email address" autoCapitalize="none" value={email} onChangeText={setEmail} keyboardType="email-address" editable={!busy}/>
            {reset === 'confirm' && <>
              <Copy>If the address belongs to an account, check your email for the reset code.</Copy>
              <Field label="Reset code" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={8} autoComplete="one-time-code"/>
              <Field label="New password" value={password} onChangeText={setPassword} autoComplete="new-password" secureTextEntry/>
            </>}
            {!!error && <ErrorMessage>{error}</ErrorMessage>}
            <Button label={reset === 'request' ? 'Request code' : 'Set new password'} busy={busy}
              disabled={!email.trim() || reset === 'confirm' && (code.length !== 8 || !password)} onPress={() => void recover()}/>
            <Button label="Return to sign in" secondary disabled={busy}
              onPress={() => {setReset(undefined); setPassword(''); setCode(''); setError('');}}/>
          </View> : connected ? <View style={{gap: 15}}>
            {register && <Field label="Name" value={name} onChangeText={setName} autoComplete="name" editable={!busy}/>}
            <Field label="Email address" autoCapitalize="none" value={email} onChangeText={setEmail}
              keyboardType="email-address" autoComplete="email" editable={!busy}/>
            <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry
              autoCapitalize="none" autoComplete={register ? 'new-password' : 'current-password'} onSubmitEditing={() => void signIn()} editable={!busy}/>
            {!!error && <ErrorMessage>{error}</ErrorMessage>}
            <Button label={register ? 'Create account' : 'Sign in'} onPress={() => void signIn()} busy={busy}
              disabled={!email.trim() || !password || register && !name.trim()}/>
            {connected.caps.passwordRecovery && !register && <Button label="Forgot password?" secondary disabled={busy}
              onPress={() => {setPassword(''); setError(''); setReset('request');}}/>}
            {connected.caps.registration && <Button label={register ? 'Return to sign in' : 'Create an account'} secondary disabled={busy}
              onPress={() => {setRegister(!register); setError(''); setPassword('');}}/>}
            <Button label="Change server" secondary disabled={busy}
              onPress={() => {setConnected(undefined); setRegister(false); setError(''); setPassword('');}}/>
          </View> : <View style={{gap: 15}}>
            <Field label="Server address" placeholder="https://noted.example.com" value={address} onChangeText={setAddress}
              onSubmitEditing={() => void connect()} returnKeyType="go" autoCapitalize="none" autoCorrect={false} keyboardType="url" editable={!busy}/>
            {!!error && <ErrorMessage>{error}</ErrorMessage>}
            <Button label="Continue" busy={busy} disabled={!address.trim()} onPress={() => void connect()}/>
          </View>}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  </Screen>;
}
