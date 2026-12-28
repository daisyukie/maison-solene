import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { cookies } from 'next/headers'

const COOKIE_NAME = 'admin_session'
const SESSION_SECONDS = 60 * 60 * 24 * 7 // 7 days

// Sem senha padrão: se ADMIN_PASSWORD não estiver configurada, ninguém entra.
const configuredPassword = () => process.env.ADMIN_PASSWORD ?? ''

const sha256 = (value: string) => createHash('sha256').update(value).digest()

/** A assinatura usa a própria senha, então trocar a senha encerra as sessões abertas. */
const sign = (expires: string) =>
  createHmac('sha256', sha256(`maison-solene-session:${configuredPassword()}`)).update(expires).digest('hex')

export function passwordMatches(value: unknown): boolean {
  const password = configuredPassword()
  if (!password || typeof value !== 'string') return false
  return timingSafeEqual(sha256(value), sha256(password))
}

export function newSessionCookie() {
  const expires = String(Date.now() + SESSION_SECONDS * 1000)
  return {
    name: COOKIE_NAME,
    value: `${expires}.${sign(expires)}`,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: SESSION_SECONDS,
    path: '/',
  }
}

export async function isAdmin(): Promise<boolean> {
  if (!configuredPassword()) return false
  const token = (await cookies()).get(COOKIE_NAME)?.value ?? ''
  const [expires, signature] = token.split('.')
  if (!expires || !signature || !(Number(expires) > Date.now())) return false
  return timingSafeEqual(sha256(signature), sha256(sign(expires)))
}
