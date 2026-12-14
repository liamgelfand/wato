import {
  acceptedResponseSchema,
  eduSendRequestSchema,
  eduVerifyRequestSchema,
  idParamSchema,
  loginRequestSchema,
  passwordForgotRequestSchema,
  passwordResetRequestSchema,
  refreshRequestSchema,
  registerRequestSchema,
  registerResponseSchema,
  sessionListSchema,
  socialLoginRequestSchema,
  tokenResponseSchema,
  verifyEmailRequestSchema,
} from '@wato/contracts'
import { subjectKey } from '../lib/crypto.js'
import { notFound } from '../lib/errors.js'
import type { Router } from '../lib/router.js'
import {
  forgotPassword,
  login,
  register,
  resetPassword,
  sendEduCode,
  socialLogin,
  verifyEduCode,
  verifyEmail,
} from '../services/auth.js'
import { revokeAllSessions, revokeFamily, rotateSession } from '../services/sessions.js'

const accepted = { status: 'accepted' } as const

export function authRoutes(r: Router) {
  r.route({
    method: 'POST',
    url: '/auth/register',
    summary: 'Register with email + password (18+). Always answers 202; a code is emailed.',
    auth: 'public',
    limits: [{ name: 'register-ip', max: 10, windowSec: 3600, by: 'ip' }],
    body: registerRequestSchema,
    response: registerResponseSchema,
    status: 202,
    async handler({ body, ctx, req, limit }) {
      await limit({ name: 'register-email', max: 5, windowSec: 3600 }, subjectKey(`${body.email}|${req.ip}`))
      await register(ctx, body, req.log)
      return { status: 'verification_required' as const }
    },
  })

  r.route({
    method: 'POST',
    url: '/auth/verify-email',
    summary: 'Verify the emailed code and receive tokens',
    auth: 'public',
    limits: [{ name: 'verify-email-ip', max: 20, windowSec: 600, by: 'ip' }],
    body: verifyEmailRequestSchema,
    response: tokenResponseSchema,
    async handler({ body, ctx, req, limit }) {
      await limit({ name: 'verify-email-account', max: 10, windowSec: 3600 }, subjectKey(`${body.email}|${req.ip}`))
      return verifyEmail(ctx, body, { deviceName: body.deviceName, userAgent: req.headers['user-agent'] }, req.log)
    },
  })

  r.route({
    method: 'POST',
    url: '/auth/login',
    summary: 'Log in with email + password',
    auth: 'public',
    limits: [{ name: 'login-ip', max: 20, windowSec: 60, by: 'ip' }],
    body: loginRequestSchema,
    response: tokenResponseSchema,
    async handler({ body, ctx, req, limit }) {
      await limit({ name: 'login-account', max: 10, windowSec: 900 }, subjectKey(`${body.email}|${req.ip}`))
      return login(ctx, body, { deviceName: body.deviceName, userAgent: req.headers['user-agent'] })
    },
  })

  for (const [path, provider] of [
    ['apple', 'APPLE'],
    ['google', 'GOOGLE'],
  ] as const) {
    r.route({
      method: 'POST',
      url: `/auth/${path}`,
      summary: `Sign in with ${provider === 'APPLE' ? 'Apple' : 'Google'} using the provider's identity token`,
      auth: 'public',
      limits: [{ name: `social-${path}-ip`, max: 30, windowSec: 60, by: 'ip' }],
      body: socialLoginRequestSchema,
      response: tokenResponseSchema,
      async handler({ body, ctx, req }) {
        return socialLogin(ctx, provider, body, { deviceName: body.deviceName, userAgent: req.headers['user-agent'] }, req.log)
      },
    })
  }

  r.route({
    method: 'POST',
    url: '/auth/refresh',
    summary: 'Rotate a refresh token (single use; reuse revokes the session)',
    auth: 'public',
    limits: [{ name: 'refresh-ip', max: 60, windowSec: 60, by: 'ip' }],
    body: refreshRequestSchema,
    response: tokenResponseSchema,
    async handler({ body, ctx, req }) {
      return rotateSession(ctx, body.refreshToken, { userAgent: req.headers['user-agent'] }, req.log)
    },
  })

  r.route({
    method: 'POST',
    url: '/auth/logout',
    summary: 'Revoke the current session',
    auth: 'user',
    status: 204,
    async handler({ user, ctx }) {
      await revokeFamily(ctx, user.id, user.sessionId)
    },
  })

  r.route({
    method: 'POST',
    url: '/auth/logout-all',
    summary: 'Revoke every session of the current user',
    auth: 'user',
    status: 204,
    async handler({ user, ctx }) {
      await revokeAllSessions(ctx, user.id)
    },
  })

  r.route({
    method: 'GET',
    url: '/auth/sessions',
    summary: 'List active sessions (devices)',
    auth: 'user',
    response: sessionListSchema,
    async handler({ user, ctx }) {
      const heads = await ctx.db.mobileRefreshToken.findMany({
        where: { userId: user.id, familyId: { not: null }, usedAt: null, revokedAt: null, expiresAt: { gt: ctx.now() } },
        orderBy: { lastUsedAt: 'desc' },
        take: 50,
      })
      return {
        items: heads.map((t) => ({
          id: t.familyId as string,
          deviceName: t.deviceName,
          userAgent: t.userAgent,
          lastActiveAt: (t.lastUsedAt ?? t.createdAt).toISOString(),
          current: t.familyId === user.sessionId,
        })),
      }
    },
  })

  r.route({
    method: 'DELETE',
    url: '/auth/sessions/:id',
    summary: 'Revoke one of your sessions',
    auth: 'user',
    params: idParamSchema,
    status: 204,
    async handler({ user, ctx, params }) {
      // Scoped to the caller: another user's session id is indistinguishable from a missing one.
      const count = await revokeFamily(ctx, user.id, params.id)
      if (count === 0) throw notFound()
    },
  })

  r.route({
    method: 'POST',
    url: '/auth/edu/send',
    summary: 'Email a 6-digit code to a campus address',
    auth: 'user',
    limits: [
      { name: 'edu-send-user', max: 5, windowSec: 3600, by: 'user' },
      { name: 'edu-send-ip', max: 20, windowSec: 3600, by: 'ip' },
    ],
    body: eduSendRequestSchema,
    response: acceptedResponseSchema,
    status: 202,
    async handler({ user, ctx, body, req }) {
      await sendEduCode(ctx, user.id, body.email, req.log)
      return accepted
    },
  })

  r.route({
    method: 'POST',
    url: '/auth/edu/verify',
    summary: 'Verify the campus code (5 attempts, 15 minute expiry)',
    auth: 'user',
    limits: [{ name: 'edu-verify-user', max: 20, windowSec: 3600, by: 'user' }],
    body: eduVerifyRequestSchema,
    status: 204,
    async handler({ user, ctx, body, req }) {
      await verifyEduCode(ctx, user.id, body, req.log)
    },
  })

  r.route({
    method: 'POST',
    url: '/auth/password/forgot',
    summary: 'Email a password-reset code (always 202)',
    auth: 'public',
    limits: [{ name: 'pw-forgot-ip', max: 10, windowSec: 3600, by: 'ip' }],
    body: passwordForgotRequestSchema,
    response: acceptedResponseSchema,
    status: 202,
    async handler({ body, ctx, req, limit }) {
      await limit({ name: 'pw-forgot-account', max: 5, windowSec: 3600 }, subjectKey(`${body.email}|${req.ip}`))
      await forgotPassword(ctx, body.email, req.log)
      return accepted
    },
  })

  r.route({
    method: 'POST',
    url: '/auth/password/reset',
    summary: 'Set a new password with the emailed code; revokes all sessions',
    auth: 'public',
    limits: [{ name: 'pw-reset-ip', max: 20, windowSec: 3600, by: 'ip' }],
    body: passwordResetRequestSchema,
    status: 204,
    async handler({ body, ctx, req, limit }) {
      await limit({ name: 'pw-reset-account', max: 10, windowSec: 3600 }, subjectKey(`${body.email}|${req.ip}`))
      await resetPassword(ctx, body, req.log)
    },
  })
}
