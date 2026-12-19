import {Stack} from 'expo-router';
import {useCallback, useEffect} from 'react';
import {useAccount} from '../../src/account';
import {defaultAppearance} from '../../src/model';
import {useDevicePreferences, useTheme} from '../../src/theme';
import {useLocal, WorkspaceProvider} from '../../src/workspace';
import type {WorkspaceDB} from '../../src/database';

function WorkspaceStack() {
  const t = useTheme();
  const {setAppearance} = useDevicePreferences();
  const read = useCallback((db: WorkspaceDB) => db.get('settings', 'appearance'), []);
  const {data} = useLocal(read, null);
  useEffect(() => {
    setAppearance(data?.data ?? defaultAppearance);
    return () => setAppearance(defaultAppearance);
  }, [data, setAppearance]);
  return <Stack screenOptions={{headerShown: false, contentStyle: {backgroundColor: t.background},
    animation: t.reducedMotion ? 'none' : 'default'}}/>;
}

export default function Layout() {
  const session = useAccount(s => s.session);
  if (!session) return null;
  return <WorkspaceProvider key={session.origin + ':' + session.user.id + ':' + session.token} session={session}>
    <WorkspaceStack/>
  </WorkspaceProvider>;
}
