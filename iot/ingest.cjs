'use strict'
// The IoT rule selects topic segments explicitly. Payloads cannot override tenant or device.
exports.handler = async event => {
  const { family, device, id, videoSeconds: offset, grams, celsius, capturedAt } = event
  const url = new URL('/api/readings', process.env.API_ORIGIN)
  if (url.protocol !== 'https:' || !process.env.INGEST_TOKEN) throw Error('Invalid destination')
  const result = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + process.env.INGEST_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ family, device, id, offset, grams, celsius, capturedAt }),
  })
  if (!result.ok && result.status !== 409) throw Error('Ingestion failed: ' + result.status)
}
