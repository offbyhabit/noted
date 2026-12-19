import * as SecureStore from 'expo-secure-store';
import {createContext, useContext, useEffect, useMemo, useState, type ReactNode} from 'react';
import {AccessibilityInfo, useColorScheme} from 'react-native';
import {devicePreferencesKey} from './background-sync';
import {defaultAppearance, type Appearance} from './model';

const dark = {
  dark: true, background: '#101113', surface: '#202124', raised: '#292b30', line: '#383b42',
  text: '#f1f2f4', muted: '#a4a7af', dim: '#a0a3ab', accent: '#a2b8fb', tint: '#2b344b',
  danger: '#f08b99', positive: '#8dc6a7', glass: '#202124eb',
};
const light: typeof dark = {
  dark: false, background: '#f1f2f4', surface: '#ffffff', raised: '#eef0f4', line: '#d9dce3',
  text: '#18181b', muted: '#555d6b', dim: '#646a76', accent: '#334fd6', tint: '#e8edff',
  danger: '#a02a3c', positive: '#236747', glass: '#ffffffee',
};
const accents: Record<Appearance['accent'], [string, string, string, string]> = {
  ocean: [light.accent, light.tint, dark.accent, dark.tint],
  fern: ['#277151', '#e6f2eb', '#8bd1aa', '#2b3e34'],
  clay: ['#874a33', '#faeee7', '#efb69c', '#47372f'],
  slate: ['#475771', '#e9eef6', '#b3c6e8', '#313b4d'],
  plum: ['#795087', '#f6ebf6', '#e2b5e9', '#433449'],
};

type DevicePreferences = {transparency: boolean; syncPaused: boolean};
const deviceDefaults = {transparency: false, syncPaused: false};
export type Theme = typeof dark & {reducedMotion: boolean; reducedTransparency: boolean; appearance: Appearance};
const ThemeContext = createContext<Theme>({...dark, reducedMotion: false, reducedTransparency: false, appearance: defaultAppearance});
const SettingsContext = createContext({
  ...deviceDefaults,
  updateDevice: (_update: Partial<DevicePreferences>) => Promise.resolve(),
  setAppearance: (_appearance: Appearance) => {},
});
export const useTheme = () => useContext(ThemeContext);
export const useDevicePreferences = () => useContext(SettingsContext);

export function ThemeProvider({children}: {children: ReactNode}) {
  const scheme = useColorScheme();
  const [systemMotion, setSystemMotion] = useState(false);
  const [systemTransparency, setSystemTransparency] = useState(false);
  const [appearance, setAppearance] = useState(defaultAppearance);
  const [device, setDevice] = useState(deviceDefaults);
  useEffect(() => {
    void SecureStore.getItemAsync(devicePreferencesKey).then(value => {
      if (value) {
        const saved = JSON.parse(value) as Partial<DevicePreferences>;
        setDevice({transparency: saved.transparency === true, syncPaused: saved.syncPaused === true});
      }
    }).catch(() => {});
    void AccessibilityInfo.isReduceMotionEnabled().then(setSystemMotion);
    void AccessibilityInfo.isReduceTransparencyEnabled().then(setSystemTransparency).catch(() => {});
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', setSystemMotion);
    const transparency = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setSystemTransparency);
    return () => {motion.remove(); transparency.remove();};
  }, []);
  const settings = useMemo(() => ({
    ...device, setAppearance,
    updateDevice: async (update: Partial<DevicePreferences>) => {
      const next = {...device, ...update};
      await SecureStore.setItemAsync(devicePreferencesKey, JSON.stringify(next));
      setDevice(next);
    },
  }), [device]);
  const theme = useMemo(() => {
    const base = (appearance.theme === 'system' ? scheme : appearance.theme) === 'dark' ? dark : light;
    const [day, dayTint, night, nightTint] = accents[appearance.accent] ?? accents.ocean;
    return {...base, accent: base.dark ? night : day, tint: base.dark ? nightTint : dayTint,
      appearance, reducedMotion: systemMotion || appearance.motion === 'reduced',
      reducedTransparency: systemTransparency || device.transparency};
  }, [scheme, appearance, systemMotion, systemTransparency, device.transparency]);
  return <SettingsContext.Provider value={settings}><ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider></SettingsContext.Provider>;
}
