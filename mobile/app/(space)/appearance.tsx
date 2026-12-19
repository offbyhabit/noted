import {useState} from 'react';
import {ScrollView, Switch, View} from 'react-native';
import {Header, Section} from '../../src/explorer';
import {GlassSegmentedControl} from '../../src/glass';
import {defaultAppearance, type Appearance} from '../../src/model';
import {useDevicePreferences, useTheme} from '../../src/theme';
import {Copy, ErrorMessage, Screen} from '../../src/ui';
import {useWorkspace} from '../../src/workspace';

export default function AppearanceScreen() {
  const t = useTheme();
  const device = useDevicePreferences();
  const space = useWorkspace();
  const [error, setError] = useState('');
  function change(update: Partial<Appearance>) {
    setError('');
    void (async () => {
      const entry = await space.db.get('settings', 'appearance');
      await space.save({kind: 'settings', recordId: 'appearance', base: entry?.revision ?? 0,
        data: {...(entry?.data ?? defaultAppearance), ...update}});
    })().catch(() => setError('Could not save appearance settings.'));
  }
  const a = t.appearance;
  return <Screen>
    <Header title="Appearance and editor" back/>
    <ScrollView contentContainerStyle={{padding: 16, gap: 14}}>
      {!!error && <ErrorMessage>{error}</ErrorMessage>}
      <Section title="Theme">
        <GlassSegmentedControl options={[{label: 'System', value: 'system'}, {label: 'Light', value: 'light'}, {label: 'Dark', value: 'dark'}]}
          value={a.theme} onChange={theme => change({theme})}/>
      </Section>
      <Section title="Accent">
        <GlassSegmentedControl options={[{label: 'Ocean', value: 'ocean'}, {label: 'Fern', value: 'fern'}, {label: 'Clay', value: 'clay'},
          {label: 'Slate', value: 'slate'}, {label: 'Plum', value: 'plum'}]} value={a.accent} onChange={accent => change({accent})}/>
      </Section>
      <Section title="Editor font size">
        <GlassSegmentedControl options={[{label: '14 pt', value: '14'}, {label: '16 pt', value: '16'}, {label: '18 pt', value: '18'}, {label: '22 pt', value: '22'}]}
          value={String(a.fontSize)} onChange={value => change({fontSize: Number(value)})}/>
      </Section>
      <Section title="Code style">
        <GlassSegmentedControl options={[{label: 'Graphite', value: 'graphite'}, {label: 'Forest', value: 'forest'}, {label: 'Paper', value: 'paper'}]}
          value={a.code} onChange={code => change({code})}/>
      </Section>
      <Section title="Motion">
        <GlassSegmentedControl options={[{label: 'System', value: 'system'}, {label: 'Reduced', value: 'reduced'}]} value={a.motion}
          onChange={motion => change({motion})}/>
      </Section>
      <Section title="This device">
        <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}}><Copy>Reduce transparency</Copy>
          <Switch accessibilityLabel="Reduce transparency" value={device.transparency} onValueChange={transparency =>
            void device.updateDevice({transparency}).catch(() => setError('Could not save device settings.'))}/></View>
        <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}}><Copy>Pause automatic sync</Copy>
          <Switch accessibilityLabel="Pause automatic sync" value={device.syncPaused} onValueChange={syncPaused =>
            void device.updateDevice({syncPaused}).catch(() => setError('Could not save device settings.'))}/></View>
      </Section>
    </ScrollView>
  </Screen>;
}
