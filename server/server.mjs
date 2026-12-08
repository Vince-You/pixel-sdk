/**
 * 本地可视化像素测试服务（零依赖 ESM）。
 *
 * 提供：
 * - GET  /                              可视化测试工作台（demo/index.html）
 * - GET  /dist/*                        编译后的 SDK ES 模块产物
 * - POST /api/statistics/pixels/log     接收 SDK 发送的 pixels/log 批次
 * - GET  /api/logs                      查询最近收到的日志（默认最多 300 条）
 * - GET  /api/logs/stream               SSE 实时推送新收到的日志
 * - POST /api/logs/clear                清空内存日志缓存
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const DEMO_HTML = path.join(ROOT, 'demo', 'index.html')
const DIST_DIR = path.join(ROOT, 'dist')
const LOG_FILE = path.join(__dirname, 'events.ndjson')

const DEFAULT_PORT = Number(process.env.PORT || 3456)
const MAX_STORE = 300

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Accept,shopify-id,X-Timestamp,X-Nonce,X-Signature',
}

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
}

const store = []
const sseClients = new Set()
let seq = 1

function broadcast(eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of sseClients) {
    try {
      res.write(payload)
    } catch {
      sseClients.delete(res)
    }
  }
}

function saveBatch(body, req) {
  if (!body || !Array.isArray(body.logs)) return []

  const meta = {
    visitorId: body.visitorId || '',
    sessionId: body.sessionId || '',
    shopId: body.shopId || req.headers['shopify-id'] || '',
    shopDomain: body.shopDomain || '',
    app: body.app || '',
    env: body.env || '',
    signed: Boolean(req.headers['x-signature']),
    recvAt: Date.now(),
  }

  const rows = body.logs.map((item) => ({
    _seq: seq++,
    ...item,
    _meta: meta,
  }))

  for (const row of rows) {
    store.push(row)
    if (store.length > MAX_STORE) store.shift()
  }

  fs.appendFile(LOG_FILE, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', () => {})

  const summary = rows.map((r) => `${r.platform}:${r.platformEvent || r.funnelEvent}(${r.status})`).join(', ')
  console.log(`[pixels/log] +${rows.length} => ${summary}`)

  broadcast('logs', rows)
  return rows
}

function readJsonBody(req, maxBytes = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        req.destroy()
        reject(new Error('Payload too large'))
      } else {
        chunks.push(chunk)
      }
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text ? JSON.parse(text) : {})
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function serveFile(res, filePath) {
  const resolved = path.resolve(filePath)
  const ext = path.extname(resolved)
  const contentType = MIME_MAP[ext] || 'application/octet-stream'

  fs.readFile(resolved, (err, buf) => {
    if (err) {
      res.writeHead(404, { ...CORS_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(`Not Found: ${path.relative(ROOT, resolved)} (请先执行 pnpm run build)`)
      return
    }
    res.writeHead(200, {
      ...CORS_HEADERS,
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    })
    res.end(buf)
  })
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost')

  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS).end()
    return
  }

  // 1. 接收 SDK 的 pixels/log 批量上报
  if (req.method === 'POST' && url.pathname === '/api/statistics/pixels/log') {
    try {
      const body = await readJsonBody(req)
      const rows = saveBatch(body, req)
      res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true, count: rows.length }))
    } catch {
      res.writeHead(400, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: 'invalid_json' }))
    }
    return
  }

  // 2. 查询已收到的日志列表
  if (req.method === 'GET' && url.pathname === '/api/logs') {
    res.writeHead(200, {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(JSON.stringify({ logs: store }))
    return
  }

  // 3. SSE 实时日志流
  if (req.method === 'GET' && url.pathname === '/api/logs/stream') {
    res.writeHead(200, {
      ...CORS_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    res.write(`event: init\ndata: ${JSON.stringify(store)}\n\n`)
    sseClients.add(res)
    req.on('close', () => sseClients.delete(res))
    return
  }

  // 4. 清空内存日志
  if (req.method === 'POST' && url.pathname === '/api/logs/clear') {
    store.length = 0
    broadcast('clear', {})
    res.writeHead(200, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: true }))
    return
  }

  // 5. 测试页面入口
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    serveFile(res, DEMO_HTML)
    return
  }

  // 6. 编译产物 /dist/*
  if (req.method === 'GET' && url.pathname.startsWith('/dist/')) {
    const rel = url.pathname.slice('/dist/'.length)
    const target = path.resolve(DIST_DIR, rel)
    if (!target.startsWith(DIST_DIR + path.sep) && target !== DIST_DIR) {
      res.writeHead(403).end('Forbidden')
      return
    }
    serveFile(res, target)
    return
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found')
})

function listenWithFallback(port, retries = 10) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && retries > 0) {
      listenWithFallback(port + 1, retries - 1)
      return
    }
    console.error('[pixel-sdk] 启动可视化测试服务失败:', err)
    process.exit(1)
  })

  server.listen(port, '127.0.0.1', () => {
    const url = `http://localhost:${port}`
    console.log('')
    console.log('====================================================')
    console.log('  @oy/pixel-sdk 可视化像素测试台已启动')
    console.log(`  访问地址: ${url}`)
    console.log(`  日志接口: ${url}/api/statistics/pixels/log`)
    console.log('  按 Ctrl+C 停止服务')
    console.log('====================================================')
    console.log('')
  })
}

listenWithFallback(DEFAULT_PORT)
