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
  })
  .superRefine((env, ctx) => {
    if (env.EMAIL_PROVIDER === 'resend') {
      for (const key of ['RESEND_API_KEY', 'EMAIL_FROM'] as const) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'Required when EMAIL_PROVIDER=resend' })
      }
    }
    if (env.NODE_ENV === 'production') {
      if (env.EMAIL_PROVIDER === 'console') {
        ctx.addIssue({ code: 'custom', path: ['EMAIL_PROVIDER'], message: 'console email is not allowed in production' })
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
