import type {ReactNode} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps} from 'react-native';
import {SafeAreaView, type Edge} from 'react-native-safe-area-context';
import {useTheme} from './theme';

export const spacing = {xs: 6, sm: 10, md: 16, lg: 24, xl: 32};

export function Screen({children, edges = ['top', 'left', 'right', 'bottom']}: {children: ReactNode; edges?: Edge[]}) {
  const theme = useTheme();
  return <SafeAreaView edges={edges} style={{flex: 1, backgroundColor: theme.background}}>{children}</SafeAreaView>;
}

export function Heading({children, compact = false}: {children: ReactNode; compact?: boolean}) {
  const theme = useTheme();
  return <Text accessibilityRole="header" style={{fontSize: compact ? 26 : 36, fontWeight: '700', letterSpacing: compact ? -.6 : -1.4, color: theme.text}}>{children}</Text>;
}

export function Copy({children}: {children: ReactNode}) {
  const theme = useTheme();
  return <Text style={{color: theme.muted, fontSize: 15, lineHeight: 22}}>{children}</Text>;
}

export function ErrorMessage({children}: {children: ReactNode}) {
  const theme = useTheme();
  return <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{color: theme.danger, lineHeight: 22}}>{children}</Text>;
}

export function Button({label, onPress, secondary = false, busy = false, disabled = false}: {
  label: string; onPress: () => void; secondary?: boolean; busy?: boolean; disabled?: boolean;
}) {
  const t = useTheme();
  return <Pressable accessibilityRole="button" accessibilityState={{busy, disabled: busy || disabled}}
    onPress={onPress} disabled={busy || disabled}
    style={({pressed}) => [styles.button, {
      backgroundColor: secondary ? t.raised : t.accent, opacity: pressed || disabled ? .7 : 1,
    }]}>
    {busy ? <ActivityIndicator color={secondary ? t.text : t.background}/> : <Text style={{fontSize: 16, fontWeight: '600', color: secondary ? t.text : t.background, textAlign: 'center'}}>{label}</Text>}
  </Pressable>;
}

export function Field({label, ...props}: TextInputProps & {label: string}) {
  const t = useTheme();
  return <View style={{gap: 7}}>
    <Text style={{fontSize: 13, fontWeight: '600', color: t.muted}}>{label}</Text>
    <TextInput {...props} accessibilityLabel={label} placeholderTextColor={t.dim} selectionColor={t.accent}
      style={[styles.field, {backgroundColor: t.surface, borderColor: t.line, color: t.text}, props.style]}/>
  </View>;
}

export function Brand() {
  const t = useTheme();
  return <View accessibilityLabel="noted." style={{flexDirection:'row', alignItems: 'center', gap: 10}}>
    <View style={{backgroundColor: t.tint, width: 35, height: 35, borderRadius: 9, alignItems: 'center', justifyContent: 'center'}}>
      <Text style={{color: t.accent, fontWeight: '800', fontSize: 21}}>N</Text>
    </View>
    <Text style={{color: t.text, fontWeight: '800', fontSize: 26, letterSpacing: -1}}>noted<Text style={{color: t.accent}}>.</Text></Text>
  </View>;
}

const styles = StyleSheet.create({
  button: {minHeight: 48, flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 11, borderRadius: 12, justifyContent: 'center', alignItems: 'center'},
  field: {minHeight: 50, paddingHorizontal: 13, paddingVertical: 10, borderWidth: 1, borderRadius: 10, fontSize: 16},
});
