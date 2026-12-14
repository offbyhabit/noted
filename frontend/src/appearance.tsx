import { useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { Check, FileText, History, Network, RotateCcw, Star } from 'lucide-react'
import { defaults, type Appearance } from './model'
import { Markdown } from './Markdown'

export const appearancePresets: { name: string; appearance: Appearance; paint: Palette }[] = [
  { name: 'Soft light', appearance: { ...defaults, theme: 'light' }, paint: {} },
  { name: 'Graphite', appearance: { ...defaults, theme: 'dark' }, paint: {} },
  { name: 'Pure dark', appearance: { ...defaults, theme: 'dark' }, paint: { background: '#101012', sidebar: '#121214' } },
  { name: 'Parchment', appearance: { ...defaults, theme: 'light', accent: 'clay', font: 'serif', code: 'paper' }, paint: { background: '#f9f7f4', sidebar: '#f8f5f0' } },
  { name: 'Muted blue', appearance: { ...defaults, theme: 'light' }, paint: { background: '#f6f7fa', sidebar: '#f4f6fa', accent: '#40579c' } },
]
type Scheme = 'light' | 'dark'
const colors = [
  ['background', 'Application background', '#f1f2f4', '#101113'],
  ['sidebar', 'Sidebar background', '#f6f7f9', '#18191c'],
  ['accent', 'Custom accent', '#4263eb', '#7194f5'],
  ['blue', 'Blue icon background', '#e8edff', '#293753'],
  ['amber', 'Amber icon background', '#f9eed8', '#443824'],
  ['teal', 'Teal icon background', '#e0f2ef', '#223c3b'],
  ['lavender', 'Lavender icon background', '#efe9f9', '#39304b'],
  ['green', 'Green icon background', '#e6f1e8', '#283d34'],
  ['slate', 'Slate icon background', '#e9edf3', '#343b47'],
  ['red', 'Red icon background', '#f8e9ec', '#432e35'],
  ['neutral', 'Graphite icon background', '#ebebee', '#303238'],
] as const
type ColorKey = typeof colors[number][0]
type Palette = Partial<Record<ColorKey, string>>
export type LocalAppearance = Record<Scheme, Palette>
export const defaultLocalAppearance: LocalAppearance = { light: {}, dark: {} }

const foreground = { light: '#18181b', dark: '#f1f2f4' }
const secondary = { light: '#63636e', dark: '#a0a3ab' }
const surfaces = { light: '#ffffff', dark: '#202124' }
const validHex = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const channels = (hex: string) => [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16))
function luminance(hex: string) {
  return channels(hex).map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0)
}
function contrast(a: string, b: string) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (values[0] + 0.05) / (values[1] + 0.05)
}
function onColor(color: string) { return contrast('#000000', color) > contrast('#ffffff', color) ? '#000000' : '#ffffff' }
function colorProblem(key: ColorKey, value: string, scheme: Scheme, palette: Palette) {
  if (!validHex(value)) return 'Enter a six-digit hex color.'
  if (key === 'background' || key === 'sidebar') {
    const values = channels(value)
    if (Math.max(...values) - Math.min(...values) > 38) return 'Choose a neutral background.'
    if (Math.min(contrast(value, foreground[scheme]), contrast(value, secondary[scheme])) < 4.5) return 'Choose a background with more text contrast.'
    if (palette.accent && contrast(value, palette.accent) < 4.5) return 'This background needs more contrast with the custom accent.'
  }
  if (key === 'accent' && [surfaces[scheme], palette.background ?? (scheme === 'dark' ? '#18191b' : '#f7f7f8'), palette.sidebar ?? (scheme === 'dark' ? '#141517' : '#f7f7f8')].some(surface => contrast(surface, value) < 4.5)) {
    return 'Choose an accent with at least 4.5:1 contrast against the workspace surfaces.'
  }
  return ''
}
export function validLocalAppearance(value: unknown): value is LocalAppearance {
  if (!value || typeof value !== 'object') return false
  const record = value as LocalAppearance
  return (['light', 'dark'] as const).every(scheme => {
    const palette = record[scheme]
    return palette && typeof palette === 'object' && !Array.isArray(palette)
      && Object.entries(palette).every(([key, color]) => colors.some(([name]) => name === key) && validHex(color) && !colorProblem(key as ColorKey, color, scheme, palette))
  })
}
const darkQuery = '(prefers-color-scheme: dark)'
function subscribeTheme(listener: () => void) {
  const media = matchMedia(darkQuery)
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}
function systemDark() { return matchMedia(darkQuery).matches }
function useScheme(theme: Appearance['theme']): Scheme {
  const dark = useSyncExternalStore(subscribeTheme, systemDark, () => false)
  return theme === 'system' ? (dark ? 'dark' : 'light') : theme
}
export function Surface({ appearance, local = defaultLocalAppearance, children, className = '', variables }: {
  appearance: Appearance; local?: LocalAppearance; children: ReactNode; className?: string; variables?: CSSProperties
}) {
  const scheme = useScheme(appearance.theme)
  const palette = local[scheme]
  const style: CSSProperties = {
    '--editor-size': appearance.fontSize + 'px', '--editor-line': appearance.lineHeight,
    '--content-width': appearance.width + 'px', '--radius': appearance.radius + 'px',
    '--editor-font': { sans: 'var(--font)', serif: 'Georgia, serif', mono: 'var(--mono)' }[appearance.font],
    ...variables,
  } as CSSProperties
  const custom = style as Record<string, string | number>
  if (palette.background) {
    custom['--page'] = palette.background
    custom['--collection'] = palette.background
    custom['--map-paper'] = palette.background
    custom['--muted'] = secondary[scheme]
  }
  if (palette.sidebar) { custom['--sidebar'] = palette.sidebar; custom['--muted'] = secondary[scheme] }
  if (palette.accent) {
    custom['--accent'] = palette.accent
    custom['--brand'] = palette.accent
    custom['--brand-hover'] = palette.accent
    custom['--on-brand'] = onColor(palette.accent)
    custom['--accent-soft'] = `color-mix(in srgb, ${palette.accent} 12%, ${surfaces[scheme]})`
  }
  for (const [key] of colors.slice(3)) if (palette[key]) {
    const color = palette[key]
    custom['--icon-' + key + '-bg'] = color
    custom['--icon-' + key + '-fg'] = onColor(color)
  }
  return <div className={'theme ' + className} data-theme={appearance.theme} data-scheme={scheme} data-accent={appearance.accent} data-sidebar={appearance.sidebar} data-density={appearance.density} data-code={appearance.code} data-motion={appearance.motion} style={style}>{children}</div>
}
const sample = 'Use short-lived access tokens and rotate secrets before each release.\n\n> Document the rollback before changing production.\n\n- [x] Verify readiness checks\n- [ ] Record the deployed image tag\n\n```sh\ncurl --fail https://example.net/readyz\n```'
export function AppearanceSample({ value, local }: { value: Appearance; local: LocalAppearance }) {
  return <Surface appearance={value} local={local} className="appearance-sample">
    <div className="appearance-sample-bar"><FileText size={16} /> Document preview
      <div className="preview-nav-colors"><span className="nav-icon" data-tone="blue"><FileText size={12} /></span><span className="nav-icon" data-tone="amber"><Star size={12} /></span><span className="nav-icon" data-tone="teal"><History size={12} /></span><span className="nav-icon" data-tone="lavender"><Network size={12} /></span></div>
    </div>
    <div className="appearance-sample-body"><div className="appearance-sample-sheet"><h3>Deployment runbook</h3><Markdown value={sample} /></div>
      <div className={'appearance-canvas canvas-' + value.canvas}><span className="thought thought-blue">Staging</span><span className="appearance-connection" /><span className="thought thought-mint">Production</span></div>
    </div>
  </Surface>
}

type ChoiceKey = 'theme' | 'accent' | 'sidebar' | 'font' | 'density' | 'code' | 'canvas' | 'motion'
type NumberKey = 'fontSize' | 'lineHeight' | 'width' | 'radius'
const choices: { key: ChoiceKey; label: string; values: [string, string][] }[] = [
  { key: 'theme', label: 'Theme', values: [['system','Follow system'],['light','Light'],['dark','Dark']] },
  { key: 'accent', label: 'Accent color', values: [['ocean','Blue'],['fern','Fern'],['clay','Clay'],['slate','Slate'],['plum','Plum']] },
  { key: 'sidebar', label: 'Sidebar style', values: [['neutral','Neutral'],['tinted','Soft neutral'],['accent','Accent selection']] },
  { key: 'font', label: 'Editor font', values: [['sans','Inter'],['serif','Georgia'],['mono','Monospace']] },
  { key: 'density', label: 'Interface density', values: [['comfortable','Comfortable'],['compact','Compact']] },
  { key: 'code', label: 'Syntax colors', values: [['graphite','Graphite'],['forest','Forest'],['paper','Paper']] },
  { key: 'canvas', label: 'Mind map canvas', values: [['dots','Dots'],['lines','Lines'],['plain','Plain']] },
  { key: 'motion', label: 'Motion', values: [['system','Follow system'],['reduced','Reduced'],['full','Full']] },
]
const ranges: { key: NumberKey; label: string; min: number; max: number; step: number; unit: string }[] = [
  { key: 'fontSize', label: 'Font size', min: 13, max: 25, step: 1, unit: ' px' },
  { key: 'lineHeight', label: 'Line height', min: 1.3, max: 2.2, step: 0.05, unit: '' },
  { key: 'width', label: 'Content width', min: 480, max: 1080, step: 20, unit: ' px' },
  { key: 'radius', label: 'Corner radius', min: 0, max: 24, step: 1, unit: ' px' },
]

export function AppearanceSettings({ value, local, save, saveLocal }: {
  value: Appearance; local: LocalAppearance; save: (appearance: Appearance) => void; saveLocal: (local: LocalAppearance) => void
}) {
  const [draft, setDraft] = useState<Appearance | null>(null)
  const [error, setError] = useState('')
  const scheme = useScheme(value.theme)
  const appearance = draft ?? value
  function setColor(key: ColorKey, color: string) {
    const error = colorProblem(key, color, scheme, local[scheme])
    setError(error)
    if (!error) saveLocal({ ...local, [scheme]: { ...local[scheme], [key]: color } })
  }
  function applyPreset(preset: typeof appearancePresets[number]) {
    const target = preset.appearance.theme === 'dark' ? 'dark' : 'light'
    setError('')
    setDraft(null)
    save(preset.appearance)
    saveLocal({ ...local, [target]: preset.paint })
  }
  function finishRange() {
    if (draft) { save(draft); setDraft(null) }
  }

  return <div className="settings-grid">
    <section>
      <h2>Presets</h2>
      <div className="preset-grid">{appearancePresets.map(preset => {
        const target = preset.appearance.theme === 'dark' ? 'dark' : 'light'
        const selected = Object.keys(preset.appearance).every(key => value[key as keyof Appearance] === preset.appearance[key as keyof Appearance])
          && JSON.stringify(local[target]) === JSON.stringify(preset.paint)
        return <button type="button" className="preset-button" key={preset.name} aria-pressed={selected} onClick={() => applyPreset(preset)}>
          <span className="swatch" style={{ background: preset.paint.sidebar ?? (target === 'dark' ? '#202124' : '#eef1ff') }} />{preset.name}{selected && <Check size={13} />}
        </button>
      })}</div>
      <h2>Workspace</h2>
      <div className="settings-controls">{choices.map(({ key, label, values }) => <label key={key}>{label}<select value={value[key]} onChange={event => {
        if (key === 'accent' && local[scheme].accent) {
          const { accent, ...remaining } = local[scheme]
          saveLocal({ ...local, [scheme]: remaining })
        }
        save({ ...value, [key]: event.target.value })
      }}>{values.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>)}</div>
      <h2>Typography and dimensions</h2>
      <div className="settings-controls">{ranges.map(({ key, label, min, max, step, unit }) => <label key={key}>{label}<span className="range-wrap"><input type="range" min={min} max={max} step={step} value={appearance[key]} onChange={event => setDraft({ ...value, [key]: Number(event.target.value) })} onPointerUp={finishRange} onBlur={finishRange} onKeyUp={finishRange} /><output>{appearance[key]}{unit}</output></span></label>)}</div>
      <h2>Custom colors</h2><p className="settings-note">Colors apply to the {scheme} theme on this device.</p>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="color-controls">{colors.map(([key, label, light, dark]) => <label key={key}>{label}<input type="color" value={local[scheme][key] ?? (scheme === 'dark' ? dark : light)} onChange={event => setColor(key, event.target.value)} /></label>)}</div>
      <button type="button" className="btn subtle settings-reset" onClick={() => { setError(''); setDraft(null); save(defaults); saveLocal(defaultLocalAppearance) }}><RotateCcw size={15} /> Reset to defaults</button>
    </section>
    <div className="settings-preview"><AppearanceSample value={appearance} local={local} /></div>
  </div>
}
