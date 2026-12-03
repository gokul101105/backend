const localAdminOrigins = ['http://localhost:5174', 'http://localhost:4174']
const origins = value => (value ?? '').split(',').map(origin => origin.trim()).filter(Boolean)

export function adminAuthConfig(env = process.env) {
  const secure = env.NODE_ENV === 'production'
  const adminOrigins = origins(env.ADMIN_ORIGINS)
  if (adminOrigins.length === 0 && !secure) adminOrigins.push(...localAdminOrigins)
  if (!adminOrigins.length || adminOrigins.some(origin => !isOrigin(origin, secure))) {
    throw new Error('ADMIN_ORIGINS must contain exact admin origins with HTTPS in production.')
  }
  const proxyHops = Number(env.TRUST_PROXY_HOPS ?? 0)
  if (!Number.isSafeInteger(proxyHops) || proxyHops < 0) throw new Error('TRUST_PROXY_HOPS must be a nonnegative integer.')

  return {
    adminOrigins: new Set(adminOrigins), publicOrigins: new Set(origins(env.CORS_ORIGIN)), proxyHops,
    cookieName: secure ? '__Host-dripp_admin_session' : 'dripp_admin_session',
    cookieOptions: { httpOnly: true, secure, sameSite: 'lax', path: '/' }
  }
}

function isOrigin(value, secure) {
  try {
    const parsed = new URL(value)
    return parsed.origin === value && (parsed.protocol === 'https:' || (!secure && parsed.protocol === 'http:'))
  } catch {
    return false
  }
}
