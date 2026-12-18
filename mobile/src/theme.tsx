import {createContext, useContext, type ReactNode} from 'react';
import {useColorScheme} from 'react-native';

const dark = {
  dark: true, background: '#191a1d', surface: '#222428', raised: '#2c2e34', line: '#383b42',
  text: '#f5f5f6', muted: '#adb0ba', dim: '#888d99', accent: '#a8b9ff', tint: '#333b58',
  danger: '#ffb4b4', positive: '#9bd8b5',
};
const light: typeof dark = {
  dark: false, background: '#f4f5f7', surface: '#ffffff', raised: '#e8ebf0', line: '#d9dce3',
  text: '#17191e', muted: '#535866', dim: '#646a79', accent: '#384ba8', tint: '#e0e6ff',
  danger: '#9d303c', positive: '#23613f',
};
export type Theme = typeof dark;
const ThemeContext = createContext<Theme>(dark);
export const useTheme = () => useContext(ThemeContext);

export function ThemeProvider({children}: {children: ReactNode}) {
  const scheme = useColorScheme();
  return <ThemeContext.Provider value={scheme === 'light' ? light : dark}>{children}</ThemeContext.Provider>;
}
