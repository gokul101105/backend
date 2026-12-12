const number = (value, fallback) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function customerAuthConfig(env = process.env) {
  const secure = env.NODE_ENV === 'production'
  return {
    cookieName: secure ? '__Host-dripp_customer_session' : 'dripp_customer_session',
    cookieOptions: { httpOnly: true, secure, sameSite: 'lax', path: '/' },
    otpLength: 6,
    otpTtlMs: number(env.OTP_TTL_MS, 5 * 60 * 1000),
    otpResendCooldownMs: number(env.OTP_RESEND_COOLDOWN_MS, 30 * 1000),
    otpMaxAttempts: number(env.OTP_MAX_ATTEMPTS, 5),
    otpSendMaxPerPhone15Min: number(env.OTP_SEND_MAX_PER_PHONE_15MIN, 5),
    otpSendMaxPerIp15Min: number(env.OTP_SEND_MAX_PER_IP_15MIN, 20),
    sessionDurationMs: number(env.CUSTOMER_SESSION_DURATION_MS, 30 * 24 * 60 * 60 * 1000),
    // Double-gated on purpose: a stray ALLOW_DEV_OTP=true left in a shared
    // .env can never activate the bypass once NODE_ENV=production is set.
    devOtpBypassEnabled: !secure && env.ALLOW_DEV_OTP === 'true',
    googleClientId: env.GOOGLE_CLIENT_ID ?? ''
  }
}
