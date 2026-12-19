import {GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable} from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import {X, Search, type LucideIcon} from 'lucide-react-native';
import {useEffect, type ReactNode} from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle} from 'react-native';
import Animated, {useAnimatedStyle, useSharedValue, withSpring} from 'react-native-reanimated';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useTheme} from './theme';

export const feedback = () => {void Haptics.selectionAsync().catch(() => {});};
export type Action = {label: string; onPress: () => void; icon?: LucideIcon; danger?: boolean; disabled?: boolean};

export function GlassSurface({children, style, material = false}: {children: ReactNode; style?: StyleProp<ViewStyle>; material?: boolean}) {
  const t = useTheme();
  const native = material && !t.reducedTransparency && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
  return <View style={[styles.surface, {borderColor: t.line, backgroundColor: native ? 'transparent' : t.reducedTransparency ? t.surface : t.glass}, style]}>
    {native && <GlassView pointerEvents="none" glassEffectStyle="regular" style={StyleSheet.absoluteFill}/>}
    {children}
  </View>;
}

export function GlassButton({label, icon: Icon, onPress, disabled, danger, selected, showLabel = false}: Action & {selected?: boolean; showLabel?: boolean}) {
  const t = useTheme();
  const color = danger ? t.danger : selected ? t.accent : t.text;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled, selected}}
    disabled={disabled} onPress={onPress}
    style={({pressed}) => [styles.control, {backgroundColor: pressed || selected ? t.tint : 'transparent', opacity: disabled ? .45 : 1}]}>
    {Icon && <Icon size={20} color={color} strokeWidth={1.8}/>}
    {(!Icon || showLabel) && <Text style={{color, fontSize: 14, fontWeight: '600', flexShrink: 1}}>{label}</Text>}
  </Pressable>;
}

export function GlassToolbar({actions}: {actions: Action[]}) {
  return <GlassSurface style={{borderRadius: 13}}><ScrollView horizontal keyboardShouldPersistTaps="always"
    showsHorizontalScrollIndicator={false} contentContainerStyle={{flexDirection: 'row', alignItems: 'center'}}>
    {actions.map(action => <GlassButton key={action.label} {...action}/>)}
  </ScrollView></GlassSurface>;
}

export function GlassBottomSheet({title, close, children}: {title: string; close: () => void; children: ReactNode}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return <Modal transparent animationType={t.reducedMotion ? 'none' : 'slide'} onRequestClose={close} statusBarTranslucent>
    <View style={{flex: 1, justifyContent: 'flex-end', backgroundColor: '#0006'}}>
      <Pressable accessibilityLabel="Dismiss" onPress={close} style={StyleSheet.absoluteFill}/>
      <GlassSurface material style={{maxHeight: '86%', padding: 16, paddingBottom: Math.max(16, insets.bottom), marginHorizontal: 6, borderRadius: 24}}>
        <View accessibilityViewIsModal style={{flexShrink: 1}}>
          <View style={styles.sheetHeading}>
            <Text accessibilityRole="header" style={{fontSize: 20, fontWeight: '700', color: t.text, flex: 1}}>{title}</Text>
            <GlassButton icon={X} label="Close" onPress={close}/>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{gap: 8}}>{children}</ScrollView>
        </View>
      </GlassSurface>
    </View>
  </Modal>;
}

export function GlassContextMenu({title, actions, close}: {title: string; actions: Action[]; close: () => void}) {
  return <GlassBottomSheet title={title} close={close}>{actions.map(action => <GlassButton key={action.label} {...action} showLabel
    onPress={() => {close(); action.onPress();}}/>)}</GlassBottomSheet>;
}

export function GlassSearchBar({value, onChange, onSubmit, placeholder = 'Search notes'}: {
  value: string; onChange: (value: string) => void; onSubmit?: () => void; placeholder?: string;
}) {
  const t = useTheme();
  return <GlassSurface style={{flexDirection: 'row', alignItems: 'center', paddingLeft: 14, borderRadius: 15}}>
    <Search size={19} color={t.muted}/>
    <TextInput accessibilityLabel={placeholder} value={value} onChangeText={onChange} onSubmitEditing={onSubmit}
      maxLength={400} placeholder={placeholder} returnKeyType="search" placeholderTextColor={t.dim}
      autoCorrect={false} style={{flex: 1, paddingHorizontal: 10, minHeight: 50, color: t.text, fontSize: 16}}/>
    {!!value && <GlassButton label="Clear search" icon={X} onPress={() => onChange('')}/>}
  </GlassSurface>;
}

export function GlassFloatingAction({bottom = 22, ...action}: Action & {bottom?: number}) {
  const t = useTheme();
  return <View style={{position: 'absolute', right: 20, bottom, elevation: 8, shadowColor: '#000', shadowOpacity: .18, shadowRadius: 12, shadowOffset: {width: 0, height: 5}}}>
    <GlassSurface material style={{borderColor: t.accent, backgroundColor: t.tint, borderRadius: 20, padding: 4}}>
      <GlassButton {...action} onPress={() => {feedback(); action.onPress();}}/>
    </GlassSurface>
  </View>;
}

export function GlassSegmentedControl<T extends string>({options, value, onChange}: {
  options: readonly {label: string; value: T}[]; value: T; onChange: (value: T) => void;
}) {
  const t = useTheme();
  return <View accessibilityRole="tablist" style={{flexDirection: 'row', flexWrap: 'wrap', gap: 2, borderRadius: 14, backgroundColor: t.raised, padding: 3}}>
    {options.map(option => <Pressable key={option.value} accessibilityRole="tab" accessibilityState={{selected: option.value === value}}
      onPress={() => {if (option.value !== value) feedback(); onChange(option.value);}}
      style={{flexGrow: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 6, borderRadius: 11,
        backgroundColor: option.value === value ? t.surface : 'transparent'}}>
      <Text style={{fontSize: 13, color: option.value === value ? t.accent : t.muted, fontWeight: '600'}}>{option.label}</Text>
    </Pressable>)}
  </View>;
}

export function TabIndicator({index, width}: {index: number; width: number}) {
  const t = useTheme();
  const x = useSharedValue(index * width);
  useEffect(() => {x.set(t.reducedMotion ? index * width : withSpring(index * width, {damping: 22, stiffness: 240}));}, [index, width, t.reducedMotion, x]);
  const style = useAnimatedStyle(() => ({transform: [{translateX: x.get()}]}));
  return <Animated.View pointerEvents="none" style={[{position: 'absolute', left: 4, top: 4, bottom: 4,
    width, borderRadius: 18, backgroundColor: t.tint}, style]}/>;
}

const styles = StyleSheet.create({
  surface: {backgroundColor: 'transparent', borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden'},
  control: {minWidth: 44, minHeight: 44, paddingHorizontal: 9, paddingVertical: 6, flexDirection: 'row',
    gap: 9, alignItems: 'center', justifyContent: 'center', borderRadius: 12},
  sheetHeading: {flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8},
});
