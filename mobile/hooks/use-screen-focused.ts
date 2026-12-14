import { useCallback, useState } from 'react'
import { useFocusEffect } from 'expo-router'

/** True while this screen is the focused one (false under modals and on other tabs). */
export function useScreenFocused() {
  const [focused, setFocused] = useState(true)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, [])
  )
  return focused
}
