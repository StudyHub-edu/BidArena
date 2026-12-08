export function corsHeaders(request: Request) {
  const origin = request.headers.get('origin') ?? ''
  const configuredOrigins = (Deno.env.get('ALLOWED_ORIGINS') ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean)

  if (!configuredOrigins.includes(origin)) {
    throw new Error('This origin is not allowed to use voice services.')
  }

  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  }
}

function toBase64Url(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export async function createLiveKitToken(
  identity: string,
  name: string,
  roomName: string,
  grants: Record<string, unknown>,
) {
  const apiKey = Deno.env.get('LIVEKIT_API_KEY')
  const apiSecret = Deno.env.get('LIVEKIT_API_SECRET')
  if (!apiKey || !apiSecret) throw new Error('LiveKit voice is not configured on the server.')

  const issuedAt = Math.floor(Date.now() / 1000)
  const payload = {
    iss: apiKey,
    sub: identity,
    nbf: issuedAt - 5,
    exp: issuedAt + 60 * 15,
    jti: crypto.randomUUID(),
    name,
    video: { room: roomName, ...grants },
  }
  const header = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)))
  const signingInput = `${header}.${body}`
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(apiSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput)))
  return `${signingInput}.${toBase64Url(signature)}`
}

export function liveKitRoomName(channelType: string, channelId: string) {
  return `${channelType}_${channelId.replaceAll('-', '')}`
}

export function jsonResponse(request: Request, body: unknown, status = 200) {
  let headers: Record<string, string>
  try {
    headers = corsHeaders(request)
  } catch {
    return new Response(JSON.stringify({ error: 'Origin not allowed' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  })
}
