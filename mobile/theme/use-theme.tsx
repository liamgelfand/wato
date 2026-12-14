import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { Appearance } from 'react-native'
import { getItemAsync, setItemAsync } from '../lib/preferences'
import { darkAppColors, lightAppColors, type AppColors } from './colors'

export type ThemeMode = 'system' | 'light' | 'dark'

type ThemeContextValue = {
  /** Semantic tokens (plus deprecated legacy aliases for pre-v2 screens). */
  colors: AppColors
  isDark: boolean
  mode: ThemeMode
  setMode: (mode: ThemeMode) => void
}

const ThemeContext = createContext<ThemeContextValue>({
  colors: darkAppColors,
  isDark: true,
  mode: 'system',
  setMode: () => {},
})

const STORAGE_KEY = 'themeMode'

type ProviderProps = {
  children: ReactNode
  /** Force a theme for a subtree (design gallery side-by-side). Ignores stored mode. */
  forceScheme?: 'light' | 'dark'
}

export function ThemeProvider({ children, forceScheme }: ProviderProps) {
  const [mode, setModeState] = useState<ThemeMode>('system')
  // Dark is the design default when the OS reports nothing.
  const [systemScheme, setSystemScheme] = useState(Appearance.getColorScheme() ?? 'dark')

  useEffect(() => {
    if (forceScheme) return
    getItemAsync(STORAGE_KEY)
      .then((stored) => {
        if (stored === 'light' || stored === 'dark' || stored === 'system') setModeState(stored)
      })
      .catch(() => {})
  }, [forceScheme])

  useEffect(() => {
    const sub = Appearance.addChangeListener(({ colorScheme }) => {
      setSystemScheme(colorScheme ?? 'dark')
    })
    return () => sub.remove()
  }, [])

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next)
    setItemAsync(STORAGE_KEY, next).catch(() => {})
  }, [])

  const isDark = forceScheme
    ? forceScheme === 'dark'
    : mode === 'dark' || (mode === 'system' && systemScheme === 'dark')

  const value = useMemo<ThemeContextValue>(
    () => ({ colors: isDark ? darkAppColors : lightAppColors, isDark, mode, setMode }),
    [isDark, mode, setMode]
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext)
}
