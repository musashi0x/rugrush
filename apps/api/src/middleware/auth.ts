import type { MiddlewareHandler } from 'hono';
import { sign, verify } from 'hono/jwt';
import type { AppEnv, JwtClaims } from '../types';

const JWT_TTL_SECONDS = 7 * 24 * 60 * 60;

export async function signAuthJwt(
  secret: string,
  walletAddress: string,
  hasSeekerSgt: boolean
): Promise<string> {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const payload: JwtClaims = {
    sub: walletAddress,
    sgt: hasSeekerSgt,
    iat: nowSeconds,
    exp: nowSeconds + JWT_TTL_SECONDS,
  };
  return sign(payload as unknown as Record<string, unknown>, secret, 'HS256');
}

export async function verifyAuthJwt(
  token: string,
  secret: string
): Promise<JwtClaims | null> {
  if (!secret || !token) return null;
  try {
    const payload = await verify(token, secret, 'HS256');
    if (typeof payload.sub !== 'string' || !payload.sub) {
      return null;
    }
    return {
      sub: payload.sub,
      sgt: Boolean(payload.sgt),
      iat: Number(payload.iat ?? 0),
      exp: Number(payload.exp ?? 0),
    };
  } catch {
    return null;
  }
}

function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = extractBearerToken(c.req.header('Authorization'));
  if (!token) {
    return c.json({ error: 'Missing bearer authorization token' }, 401);
  }

  const claims = await verifyAuthJwt(token, c.env.JWT_SECRET);
  if (!claims) {
    return c.json({ error: 'Invalid or expired authorization token' }, 401);
  }

  c.set('walletAddress', claims.sub);
  c.set('hasSeekerSgt', claims.sgt);
  await next();
};

export const optionalAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = extractBearerToken(c.req.header('Authorization'));
  if (token) {
    const claims = await verifyAuthJwt(token, c.env.JWT_SECRET);
    if (claims) {
      c.set('walletAddress', claims.sub);
      c.set('hasSeekerSgt', claims.sgt);
    }
  }
  await next();
};
