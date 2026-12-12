import { OAuth2Client } from 'google-auth-library'

let client = null
const getClient = clientId => client ??= new OAuth2Client(clientId)

// Verifies a Google Identity Services ID token on the backend: signature,
// issuer, audience and expiry are all checked by verifyIdToken() itself.
// Never trust an idToken's claims without this call. Returns a minimal,
// already-validated identity — callers must not read anything else off the
// raw token payload.
export async function verifyGoogleIdToken(idToken, clientId = process.env.GOOGLE_CLIENT_ID) {
  if (!clientId) throw new Error('GOOGLE_CLIENT_ID is not configured.')
  if (typeof idToken !== 'string' || !idToken) throw googleAuthError()
  try {
    const ticket = await getClient(clientId).verifyIdToken({ idToken, audience: clientId })
    const payload = ticket.getPayload()
    if (!payload?.sub) throw googleAuthError()
    return {
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : '',
      emailVerified: Boolean(payload.email_verified),
      name: typeof payload.name === 'string' ? payload.name : ''
    }
  } catch {
    // Never leak which specific check failed (signature vs issuer vs expiry)
    // — that's enumeration/debugging detail an attacker shouldn't get for
    // free.
    throw googleAuthError()
  }
}

function googleAuthError() {
  return Object.assign(new Error('Could not verify your Google sign-in. Please try again.'), {
    status: 401, code: 'GOOGLE_TOKEN_INVALID'
  })
}
