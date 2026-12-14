import * as SecureStore from 'expo-secure-store'
import { parseStoredSession, type SessionStorage, type StoredSession } from './session'

const KEY = 'wato.session.v2'

/**
 * Refresh token + cached profile in the OS keychain/keystore. Not readable before first unlock
 * on iOS-after-reboot; WHEN_UNLOCKED_THIS_DEVICE_ONLY keeps it out of backups and device transfers.
 */
export const secureSessionStorage: SessionStorage = {
  async load() {
    const raw = await SecureStore.getItemAsync(KEY)
    if (!raw) return null
    return parseStoredSession(raw)
  },
  async save(session: StoredSession) {
    await SecureStore.setItemAsync(KEY, JSON.stringify(session), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    })
  },
  async clear() {
    await SecureStore.deleteItemAsync(KEY)
  },
}
