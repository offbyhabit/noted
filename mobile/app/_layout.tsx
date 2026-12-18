import {QueryClient, QueryClientProvider, focusManager, onlineManager} from '@tanstack/react-query';
import NetInfo from '@react-native-community/netinfo';
import {Stack} from 'expo-router';
import {StatusBar} from 'expo-status-bar';
import {useEffect} from 'react';
import {ActivityIndicator, AppState, View} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {retryRevocations, useAccount} from '../src/account';
import {ThemeProvider, useTheme} from '../src/theme';

const query = new QueryClient({defaultOptions: {queries: {retry: 1, staleTime: 20_000}}});

function Navigator() {
  const t = useTheme();
  const session = useAccount(s => s.session);
  const booting = useAccount(s => s.booting);
  useEffect(() => {
    void useAccount.getState().boot();
    const app = AppState.addEventListener('change', state => {
      focusManager.setFocused(state === 'active');
      if (state === 'active') {
        void useAccount.getState().verify().catch(() => {});
        void retryRevocations().catch(() => {});
      }
    });
    const network = NetInfo.addEventListener(state => {
      const connected = state.isConnected !== false && state.isInternetReachable !== false;
      onlineManager.setOnline(connected);
      if (connected) void retryRevocations().catch(() => {});
    });
    return () => {app.remove(); network();};
  }, []);
  useEffect(() => {query.clear();}, [session?.origin, session?.user.id]);
  if (booting) return <View style={{flex: 1, backgroundColor: t.background, justifyContent: 'center'}}>
    <ActivityIndicator color={t.accent} accessibilityLabel="Opening workspace"/>
  </View>;
  return <>
    <StatusBar style={t.dark ? 'light' : 'dark'}/>
    <Stack screenOptions={{headerShown: false, contentStyle: {backgroundColor: t.background}}}>
      <Stack.Protected guard={!session}><Stack.Screen name="connect"/></Stack.Protected>
      <Stack.Protected guard={!!session}><Stack.Screen name="(space)"/></Stack.Protected>
    </Stack>
  </>;
}

export default function RootLayout() {
  return <GestureHandlerRootView style={{flex: 1}}>
    <ThemeProvider><QueryClientProvider client={query}><Navigator/></QueryClientProvider></ThemeProvider>
  </GestureHandlerRootView>;
}
