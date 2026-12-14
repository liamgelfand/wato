import { Platform } from 'react-native'
import { RealtimeClient, realtimeUrl } from '../realtime/client'
import { createApiClient } from '../api-v2/client'
import { createEndpoints } from '../api-v2/endpoints'
import { createAuthService } from './auth-service'
import { SessionManager } from './session'
import { secureSessionStorage } from './secure-storage'

/** Base URL of apps/api. A public identifier, not a secret. */
export const API_V2_URL = process.env.EXPO_PUBLIC_API_V2_URL ?? 'http://localhost:4000'

const bare = createEndpoints(createApiClient({ baseUrl: API_V2_URL }))

export const session = new SessionManager({
  storage: secureSessionStorage,
  refreshCall: (token) => bare.auth.refresh(token),
  logoutCall: () => api.auth.logout(),
})

export const api = createEndpoints(createApiClient({ baseUrl: API_V2_URL, tokens: session }))

export const auth = createAuthService({
  api,
  session,
  deviceName: Platform.OS === 'ios' ? 'Wato iOS' : Platform.OS === 'android' ? 'Wato Android' : 'Wato web',
})

/** Live comments, reactions and DMs (WebSocket, authenticated with the session's access token). */
export const realtime = new RealtimeClient(realtimeUrl(API_V2_URL), session)
