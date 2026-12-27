import { authError, normalizePhone } from './customerAuth.js'

const MSG91_VERIFY_URL = 'https://control.msg91.com/api/v5/widget/verifyAccessToken'

/**
 * Verifies a short-lived MSG91 OTP widget access token server-side and returns
 * the normalized +91XXXXXXXXXX mobile number associated with it.
 */
export async function verifyMsg91AccessToken(accessToken, authKey, fetchImpl = fetch) {
  const dev = process.env.NODE_ENV !== 'production'
  if (dev) {
    console.info('[MSG91 Auth] Verifying widget access token...', { authKeyPresent: Boolean(authKey) })
  }
  if (!authKey) {
    throw authError(503, 'SMS verification is not configured on the server.', 'MSG91_NOT_CONFIGURED')
  }
  const token = typeof accessToken === 'string' ? accessToken.trim() : ''
  if (!token) {
    throw authError(400, 'Verification token is required.', 'ACCESS_TOKEN_REQUIRED')
  }

  let response
  try {
    response = await fetchImpl(MSG91_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', authkey: authKey },
      body: JSON.stringify({ 'access-token': token }),
      signal: AbortSignal.timeout(10_000)
    })
  } catch (err) {
    if (dev) console.error('[MSG91 Auth] verifyAccessToken network error:', err?.message || 'unknown')
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw authError(504, 'SMS verification timed out. Please try again.', 'MSG91_TIMEOUT')
    }
    throw authError(502, 'Could not reach SMS verification service. Please try again.', 'MSG91_UNREACHABLE')
  }

  const body = await response.json().catch(() => null)
  if (dev) {
    console.info('[MSG91 Auth] verifyAccessToken response:', { status: response.status, type: body?.type ?? null })
  }
  if (!response.ok || body?.type !== 'success') {
    throw authError(401, 'Mobile verification failed or expired. Please request a new OTP.', 'MSG91_TOKEN_INVALID')
  }

  const phone = normalizePhone(body?.message)
  if (!phone) {
    throw authError(401, 'Verified identifier is not a valid Indian mobile number.', 'MSG91_INVALID_PHONE')
  }
  return phone
}
