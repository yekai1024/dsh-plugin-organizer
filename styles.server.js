import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

// Serves the stylesheet next to this module as /api/plugin-organizer/styles.css
export const inject = ['webServer']
const route = '/api/plugin-organizer/styles.css'

export function apply(ctx) {
  const file = fileURLToPath(new URL('./styles.css', import.meta.url))
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: route, async handler(req, res) {
    try {
      const css = await fs.readFile(file, 'utf8')
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(css)
    } catch { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found') }
  } }), 'plugin-organizer: stylesheet')
}
