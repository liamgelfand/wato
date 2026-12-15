import type { FastifyError, FastifyInstance, FastifyRequest } from 'fastify'
import { ZodError } from 'zod'

export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: { path: string; message: string }[],
    readonly headers?: Record<string, string>,
  ) {
    super(message)
  }
}

export const badRequest = (code: string, message: string) => new AppError(400, code, message)
export const unauthorized = (code = 'UNAUTHORIZED', message = 'Authentication required') =>
  new AppError(401, code, message)
export const forbidden = (code = 'FORBIDDEN', message = 'Not allowed') => new AppError(403, code, message)
export const notFound = (message = 'Not found') => new AppError(404, 'NOT_FOUND', message)
export const conflict = (code: string, message: string) => new AppError(409, code, message)

export function zodDetails(err: ZodError) {
  // Paths and messages only: never echo submitted values (they may be passwords or tokens).
  return err.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message }))
}

export function registerErrorHandling(app: FastifyInstance, report: (err: unknown, req: FastifyRequest) => void = () => undefined) {
  const body = (
    req: { id: string },
    code: string,
    message: string,
    details?: { path: string; message: string }[],
  ) => ({ error: { code, message, requestId: req.id, ...(details && { details }) } })

  app.setNotFoundHandler((req, reply) => {
    void reply.status(404).send(body(req, 'NOT_FOUND', 'Route not found'))
  })

  app.setErrorHandler((err: FastifyError | AppError | ZodError, req, reply) => {
    if (err instanceof AppError) {
      if (err.headers) void reply.headers(err.headers)
      // Only a bare 500 is a bug (e.g. a response contract violation). Deliberate 502/503 are counted by status class instead.
      if (err.statusCode === 500) report(err, req)
      return reply.status(err.statusCode).send(body(req, err.code, err.message, err.details))
    }
    if (err instanceof ZodError) {
      return reply.status(400).send(body(req, 'VALIDATION_ERROR', 'Invalid request', zodDetails(err)))
    }
    const status = 'statusCode' in err && typeof err.statusCode === 'number' ? err.statusCode : 500
    if (status >= 400 && status < 500) {
      const code = status === 429 ? 'RATE_LIMITED' : status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST'
      return reply.status(status).send(body(req, code, status === 429 ? 'Too many requests' : 'Bad request'))
    }
    req.log.error({ err }, 'unhandled error')
    report(err, req)
    return reply.status(500).send(body(req, 'INTERNAL', 'Something went wrong'))
  })
}
