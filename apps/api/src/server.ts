import { buildApp } from './app.js'
import { loadEnv } from './config/env.js'

// Fails fast: an invalid environment throws here, before anything listens.
const env = loadEnv()
const app = await buildApp(env)

let shuttingDown = false
async function shutdown(signal: string) {
  if (shuttingDown) return
  shuttingDown = true
  app.log.info({ signal }, 'shutting down')
  // Fail /ready first so the load balancer drains us, then stop accepting and finish in-flight work.
  app.beginDrain()
  const force = setTimeout(() => {
    app.log.error({ timeoutMs: env.SHUTDOWN_TIMEOUT_MS }, 'graceful shutdown timed out; exiting')
    process.exit(1)
  }, env.SHUTDOWN_TIMEOUT_MS)
  force.unref()
  try {
    await app.close()
    process.exit(0)
  } catch (err) {
    app.log.error(err, 'error during shutdown')
    process.exit(1)
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
// Both mirror Node's default (crash), after reporting: state is unknown, so do not drain, restart instead.
function crash(message: string, err: unknown) {
  app.log.fatal({ err }, message)
  app.errorReporter.capture(err)
  void app.errorReporter.flush(2000).finally(() => process.exit(1))
}
process.on('unhandledRejection', (reason) => crash('unhandled rejection', reason))
process.on('uncaughtException', (err) => crash('uncaught exception', err))

try {
  await app.listen({ host: env.HOST, port: env.PORT })
} catch (err) {
  app.log.error(err)
  process.exit(1)
}
