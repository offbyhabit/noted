import { useEffect, useState } from 'react'

export function useDevicePreference<T>(account: string, name: string, initial: T, valid: (value: unknown) => value is T) {
  const key = 'noted.ui.' + account + '.' + name
  const [value, setValue] = useState<T>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
      return valid(saved) ? saved : initial
    } catch { return initial }
  })
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Storage can be unavailable in private browsing. */ }
  }, [key, value])
  return [value, setValue] as const
}

export type PaneLayout = {
  navigationWidth: number
  explorerWidth: number
  navigationCollapsed: boolean
  explorerCollapsed: boolean
}
export const defaultPaneLayout: PaneLayout = { navigationWidth: 240, explorerWidth: 300, navigationCollapsed: false, explorerCollapsed: false }
export function validPaneLayout(value: unknown): value is PaneLayout {
  if (!value || typeof value !== 'object') return false
  const layout = value as PaneLayout
  return Number.isInteger(layout.navigationWidth) && layout.navigationWidth >= 180 && layout.navigationWidth <= 390
    && Number.isInteger(layout.explorerWidth) && layout.explorerWidth >= 210 && layout.explorerWidth <= 490
    && typeof layout.navigationCollapsed === 'boolean' && typeof layout.explorerCollapsed === 'boolean'
}
