import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { rateLimit, rateLimitKey, getClientIp, isRateLimitDisabled } from '@/lib/rate-limit'
import { applyCorsHeaders, corsHeaders } from '@/lib/cors'

function withCors(request: NextRequest, response: NextResponse): NextResponse {
  applyCorsHeaders(request, response.headers)
  return response
}

export async function middleware(request: NextRequest) {
  const isApi = request.nextUrl.pathname.startsWith('/api/')

  if (isApi && request.method === 'OPTIONS') {
    const headers = corsHeaders(request)
    if (!headers['Access-Control-Allow-Origin']) {
      return new NextResponse(null, { status: 403 })
    }
    return new NextResponse(null, { status: 204, headers })
  }

  if (isApi) {
    const pathname = request.nextUrl.pathname

    if (isRateLimitDisabled()) {
      return withCors(request, NextResponse.next())
    }

    const identifier = getClientIp(request.headers)

    // Credential-guessing / account-creation endpoints get a strict per-IP limit.
    // (Other /api/auth/* paths such as session and csrf stay unlimited.)
    const isCredentialEndpoint =
      pathname.startsWith('/api/auth/mobile/') ||
      pathname === '/api/auth/register' ||
      (pathname === '/api/auth/callback/credentials' && request.method === 'POST')
    if (isCredentialEndpoint) {
      // One bucket per endpoint: refreshing a token must not consume the login/register budget
      const authAction =
        pathname === '/api/auth/register'
          ? 'register'
          : pathname === '/api/auth/mobile/login'
            ? 'mobile-login'
            : pathname === '/api/auth/mobile/refresh'
              ? 'mobile-refresh'
              : pathname === '/api/auth/callback/credentials'
                ? 'web-login'
                : 'mobile-other'
      const limit = await rateLimit(rateLimitKey(`auth-${authAction}-ip`, identifier), 10, 60 * 1000)
      if (!limit.allowed) {
        return withCors(
          request,
          NextResponse.json(
            {
              error: 'Rate limit exceeded',
              message: 'Too many attempts. Please try again later',
              retryAfter: Math.ceil((limit.reset - Date.now()) / 1000),
            },
            { status: 429 }
          )
        )
      }
    }

    if (pathname.startsWith('/api/auth')) {
      return withCors(request, NextResponse.next())
    }

    if (request.nextUrl.pathname.includes('/challenges/create')) {
      const limit = await rateLimit(rateLimitKey('create-challenge-ip', identifier), 10, 24 * 60 * 60 * 1000)
      if (!limit.allowed) {
        return withCors(
          request,
          NextResponse.json(
            {
              error: 'Rate limit exceeded',
              message: 'Maximum 10 challenges per day',
              retryAfter: Math.ceil((limit.reset - Date.now()) / 1000),
            },
            { status: 429 }
          )
        )
      }
    }

    if (request.nextUrl.pathname.includes('/friends/send-request')) {
      const limit = await rateLimit(rateLimitKey('friend-request-ip', identifier), 5, 60 * 60 * 1000)
      if (!limit.allowed) {
        return withCors(
          request,
          NextResponse.json(
            {
              error: 'Rate limit exceeded',
              message: 'Maximum 5 friend requests per hour',
              retryAfter: Math.ceil((limit.reset - Date.now()) / 1000),
            },
            { status: 429 }
          )
        )
      }
    }

    if (request.nextUrl.pathname.startsWith('/api/messages') && request.method === 'POST') {
      // Sending messages and opening threads are different actions: separate buckets
      const messageAction = pathname.endsWith('/send') ? 'message-send-ip' : 'message-thread-ip'
      const limit = await rateLimit(rateLimitKey(messageAction, identifier), 20, 60 * 1000)
      if (!limit.allowed) {
        return withCors(
          request,
          NextResponse.json(
            {
              error: 'Rate limit exceeded',
              message: 'Please slow down. Maximum 20 messages per minute',
              retryAfter: Math.ceil((limit.reset - Date.now()) / 1000),
            },
            { status: 429 }
          )
        )
      }
    }

    const limit = await rateLimit(rateLimitKey('api-general-ip', identifier), 100, 60 * 1000)
    if (!limit.allowed) {
      return withCors(
        request,
        NextResponse.json(
          {
            error: 'Rate limit exceeded',
            message: 'Too many requests. Please try again later',
            retryAfter: Math.ceil((limit.reset - Date.now()) / 1000),
          },
          { status: 429 }
        )
      )
    }

    return withCors(request, NextResponse.next())
  }

  const response = NextResponse.next()
  response.headers.set('X-Request-ID', crypto.randomUUID())
  return response
}

export const config = {
  matcher: ['/api/:path*'],
}
