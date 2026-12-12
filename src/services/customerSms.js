// SmsProvider interface: { send(phone, code) => Promise<void> }.
// Only a dev/console provider ships today — no real SMS vendor is wired up.
// To add one (e.g. MSG91, Twilio): implement the same interface in a new
// file and return it from resolveSmsProvider() below instead of the dev
// provider when a real provider's env vars are configured. Keep all vendor
// credentials in env vars, never in code, and never log OTP codes outside
// this dev path.

export const devConsoleSmsProvider = {
  async send(phone, code) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('devConsoleSmsProvider must never run in production.')
    }
    console.log(`[DEV SMS] ${phone}: your Dripp verification code is ${code}`)
  }
}

function smsProviderUnavailable() {
  return Object.assign(
    new Error('SMS delivery is not configured yet. Set ALLOW_DEV_OTP=true for local testing, or configure a real SMS provider.'),
    { status: 503, code: 'SMS_PROVIDER_UNAVAILABLE' }
  )
}

// Single switch point for wiring a real provider later: once one exists,
// check for its env vars here (e.g. `if (config.smsProvider === 'twilio')
// return twilioSmsProvider`) ahead of the dev-bypass branch. Until then,
// the dev console provider only runs when explicitly opted into via
// ALLOW_DEV_OTP — without it, OTP send fails loudly instead of silently
// pretending delivery succeeded.
export function resolveSmsProvider(config) {
  if (config?.devOtpBypassEnabled) return devConsoleSmsProvider
  throw smsProviderUnavailable()
}
