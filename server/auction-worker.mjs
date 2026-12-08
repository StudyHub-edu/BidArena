import { createServer } from 'node:http'
import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const port = Number(process.env.PORT || 10000)

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the auction worker service.')
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

let stopping = false
let timer

const server = createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ status: stopping ? 'stopping' : 'ok' }))
    return
  }
  response.writeHead(404, { 'content-type': 'application/json' })
  response.end(JSON.stringify({ error: 'Not found' }))
})

async function settleExpiredAuctions() {
  if (stopping) return
  try {
    const { data, error } = await supabase.rpc('settle_expired_auctions')
    if (error) {
      console.error('Auction settlement poll failed:', error.message)
    } else if (Number(data) > 0) {
      console.info(`Settled ${Number(data)} expired auction${Number(data) === 1 ? '' : 's'}.`)
    }
  } catch (error) {
    console.error('Auction settlement poll failed:', error)
  } finally {
    if (!stopping) timer = setTimeout(settleExpiredAuctions, 1000)
  }
}

server.listen(port, '0.0.0.0', () => {
  console.info(`Auction settlement worker listening on ${port}.`)
  void settleExpiredAuctions()
})

function shutdown() {
  stopping = true
  clearTimeout(timer)
  server.close(error => {
    if (error) {
      console.error('Auction worker shutdown failed:', error)
      process.exitCode = 1
    }
  })
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
