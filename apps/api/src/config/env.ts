import { z } from 'zod'

const csv = z
  .string()
  .default('')
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )

const PLACEHOLDER = /change-?me|placeholder|test-secret|example|secret-here/i

const secret = z.string().min(32, 'Must be at least 32 characters')

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().min(0).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    // Comma-separated list of allowed origins; empty means no cross-origin access.
    CORS_ORIGINS: csv,
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
    RATE_LIMIT_WINDOW: z.string().default('1 minute'),
    // Number of reverse proxies in front of the API (0 = exposed directly). Never trusts the raw header.
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    /** How long shutdown waits for in-flight requests before exiting anyway. */
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(15_000),

    // Observability. Error reporting is off unless SENTRY_DSN is set; /metrics is 404 unless METRICS_TOKEN is set.
    SENTRY_DSN: z.url().optional(),
    SENTRY_ENVIRONMENT: z.string().min(1).optional(),
    SENTRY_RELEASE: z.string().min(1).optional(),
    METRICS_TOKEN: z.string().min(16, 'Must be at least 16 characters').optional(),

    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1).optional(),

    // No defaults: the API refuses to start without them.
    JWT_ACCESS_SECRET: secret,
    CODE_HASH_SECRET: secret,
    JWT_ISSUER: z.string().min(1).default('wato-api'),
    JWT_AUDIENCE: z.string().min(1).default('wato-mobile'),
    ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),

    // Accepted OAuth client IDs (audiences) per provider, e.g. iOS bundle id, Services id, Android/web client ids.
    APPLE_CLIENT_IDS: csv,
    GOOGLE_CLIENT_IDS: csv,

    EMAIL_PROVIDER: z.enum(['console', 'resend']).default('console'),
    RESEND_API_KEY: z.string().min(1).optional(),
    EMAIL_FROM: z.string().min(3).optional(),

    // Video (Cloudflare Stream) and objects (R2). `fake` is in-memory and rejected in production.
    MEDIA_PROVIDER: z.enum(['fake', 'local', 'cloudflare']).default('fake'),
    /** Where `MEDIA_PROVIDER=local` keeps videos, thumbnails and posters. Defaults to apps/api/.local-media. */
    LOCAL_MEDIA_DIR: z.string().min(1).optional(),
    /** Origin clients reach this API at, used in `local` media URLs. A phone needs the PC's LAN address, not localhost. */
    PUBLIC_BASE_URL: z.url().optional(),
    /** Longest clip accepted; Stream enforces it at upload and the webhook re-checks the real duration. */
    CLIP_MAX_SECONDS: z.coerce.number().int().min(30).max(60).default(60),
    /** Distinct reporters after which a dare or clip is hidden automatically, pending moderator review. */
    REPORT_HIDE_THRESHOLD: z.coerce.number().int().min(1).max(50).default(3),
    /** Soft "matches challenge" hint on new clips. `anthropic` needs ANTHROPIC_API_KEY and otherwise behaves like `none`. */
    MATCH_PROVIDER: z.enum(['none', 'mock', 'anthropic']).default('none'),
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    MATCH_MODEL: z.string().min(1).default('claude-haiku-5-5'),
    CLOUDFLARE_ACCOUNT_ID: z.string().min(1).optional(),
    CLOUDFLARE_STREAM_API_TOKEN: z.string().min(1).optional(),
    STREAM_CUSTOMER_CODE: z.string().min(1).optional(),
    STREAM_SIGNING_KEY_ID: z.string().min(1).optional(),
    /** Base64 of the Stream signing key's private JWK. */
    STREAM_SIGNING_KEY_JWK: z.string().min(1).optional(),
    /** HMAC key Stream signs webhooks with. Required in every mode: the webhook route refuses to run unsigned. */
    STREAM_WEBHOOK_SECRET: z.string().min(16).optional(),
    R2_ACCESS_KEY_ID: z.string().min(1).optional(),
    R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    R2_BUCKET: z.string().min(1).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.EMAIL_PROVIDER === 'resend') {
      for (const key of ['RESEND_API_KEY', 'EMAIL_FROM'] as const) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'Required when EMAIL_PROVIDER=resend' })
      }
    }
    if (env.MEDIA_PROVIDER === 'cloudflare') {
      for (const key of [
        'CLOUDFLARE_ACCOUNT_ID',
        'CLOUDFLARE_STREAM_API_TOKEN',
        'STREAM_CUSTOMER_CODE',
        'STREAM_SIGNING_KEY_ID',
        'STREAM_SIGNING_KEY_JWK',
        'STREAM_WEBHOOK_SECRET',
        'R2_ACCESS_KEY_ID',
        'R2_SECRET_ACCESS_KEY',
        'R2_BUCKET',
      ] as const) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'Required when MEDIA_PROVIDER=cloudflare' })
      }
    }
    if (env.NODE_ENV === 'production') {
      if (env.MEDIA_PROVIDER === 'fake' || env.MEDIA_PROVIDER === 'local') {
        ctx.addIssue({ code: 'custom', path: ['MEDIA_PROVIDER'], message: `${env.MEDIA_PROVIDER} media is not allowed in production` })
      }
      if (env.EMAIL_PROVIDER === 'console') {
        ctx.addIssue({ code: 'custom', path: ['EMAIL_PROVIDER'], message: 'console email is not allowed in production' })
      }
      if (env.APPLE_CLIENT_IDS.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['APPLE_CLIENT_IDS'], message: 'Required in production (Sign in with Apple ships alongside Google)' })
      }
      if (env.METRICS_TOKEN && PLACEHOLDER.test(env.METRICS_TOKEN)) {
        ctx.addIssue({ code: 'custom', path: ['METRICS_TOKEN'], message: 'Looks like a placeholder value' })
      }
      for (const key of ['JWT_ACCESS_SECRET', 'CODE_HASH_SECRET'] as const) {
        if (PLACEHOLDER.test(env[key])) {
          ctx.addIssue({ code: 'custom', path: [key], message: 'Looks like a placeholder value' })
        }
      }
    }
    if (env.JWT_ACCESS_SECRET === env.CODE_HASH_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['CODE_HASH_SECRET'], message: 'Must differ from JWT_ACCESS_SECRET' })
    }
  })

export type Env = z.infer<typeof envSchema>

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source)
  if (!result.success) {
    throw new Error(
      `Invalid environment configuration (see "API environment variables" in docs/API-V2.md):\n${z.prettifyError(result.error)}`,
    )
  }
  return result.data
}
