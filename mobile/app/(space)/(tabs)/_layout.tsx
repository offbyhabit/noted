import {Tabs} from 'expo-router';
import {House, Library, Search, Shapes, UserRound} from 'lucide-react-native';
import {useEffect, useState, type ComponentProps} from 'react';
import {Keyboard, Pressable, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {feedback, GlassSurface, TabIndicator} from '../../../src/glass';
import {useTheme} from '../../../src/theme';

const tabs = {
  index: {title: 'Home', icon: House},
  notes: {title: 'Notes', icon: Library},
  search: {title: 'Search', icon: Search},
  features: {title: 'Features', icon: Shapes},
  profile: {title: 'Profile', icon: UserRound},
};
export const tabSpace = 88;
type TabProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

export function GlassTabBar({state, emitter, navigateToTab}: TabProps) {
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const [width, setWidth] = useState(0);
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    return () => {show.remove(); hide.remove();};
  }, []);
  if (keyboard) return null;
  return <View pointerEvents="box-none" style={{position: 'absolute', left: 12, right: 12, bottom: Math.max(8, insets.bottom + 4),
    alignItems: 'center', shadowColor: '#000', shadowOpacity: .2, shadowRadius: 14, shadowOffset: {width: 0, height: 5}, elevation: 9}}>
    <GlassSurface material style={{borderRadius: 23, width: '100%', maxWidth: 560}}>
      <View onLayout={event => setWidth(event.nativeEvent.layout.width)} accessibilityRole="tablist"
        style={{flexDirection: 'row', padding: 4}}>
        <TabIndicator width={Math.max(0, width - 8) / state.routes.length} index={state.index}/>
        {state.routes.map((route, index) => {
          const {title, icon: Icon} = tabs[route.name as keyof typeof tabs];
          const selected = state.index === index;
          const color = selected ? t.accent : t.muted;
          return <Pressable key={route.key} accessibilityRole="tab" accessibilityLabel={title} accessibilityState={{selected}}
            style={{flex: 1, minHeight: 54, justifyContent: 'center', alignItems: 'center', gap: 3}}
            onPress={() => {
              const event = emitter.emit({type: 'tabPress', target: route.key, canPreventDefault: true});
              if (!selected && !event.defaultPrevented) {feedback(); navigateToTab(route.key);}
            }}
            onLongPress={() => emitter.emit({type: 'tabLongPress', target: route.key})}>
            <Icon size={20} strokeWidth={selected ? 2.2 : 1.7} color={color}/>
            <Text numberOfLines={1} style={{fontSize: 11, color, fontWeight: selected ? '700' : '500'}}>{title}</Text>
          </Pressable>;
        })}
      </View>
    </GlassSurface>
  </View>;
}

export default function Layout() {
  return <Tabs backBehavior="history" screenOptions={{headerShown: false}} tabBar={props => <GlassTabBar {...props}/>}>
    {Object.entries(tabs).map(([name, {title}]) => <Tabs.Screen key={name} name={name} options={{title}}/>)}
  </Tabs>;
}
