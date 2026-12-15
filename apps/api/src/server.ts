import { buildApp } from './app.js'
import { loadEnv } from './config/env.js'

// Fails fast: an invalid environment throws here, before anything listens.
const env = loadEnv()
const app = await buildApp(env)

let shuttingDown = false
async function shutdown(signal: string, exitCode = 0) {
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
    process.exit(exitCode)
  } catch (err) {
    app.log.error(err, 'error during shutdown')
    process.exit(1)
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('unhandledRejection', (reason) => {
  app.log.error({ err: reason }, 'unhandled rejection')
  app.errorReporter.capture(reason)
})
process.on('uncaughtException', (err) => {
  app.log.fatal({ err }, 'uncaught exception')
  app.errorReporter.capture(err)
  // State is unknown after an uncaught exception: report, then exit at once instead of draining.
  void app.errorReporter.flush(2000).finally(() => process.exit(1))
})

try {
  await app.listen({ host: env.HOST, port: env.PORT })
} catch (err) {
  app.log.error(err)
  process.exit(1)
}
