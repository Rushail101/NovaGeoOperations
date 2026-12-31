import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
// Tells the service worker which files make up this version of the app
const offlineFiles = () => { let out; return { name: 'offline-files', apply: 'build', configResolved(c) { out = join(c.root, c.build.outDir); if (c.build.outDir.startsWith('/')) out = c.build.outDir },
  closeBundle() {
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? walk(join(d, x.name)) : [join(d, x.name)])), files = walk(out).filter((f) => !/sw\.js$|\.map$/.test(f)).sort(), h = createHash('sha256')
    for (const f of files) h.update(relative(out, f)).update(readFileSync(f))
    const sw = join(out, 'sw.js'); writeFileSync(sw, readFileSync(sw, 'utf8').replace('__VERSION__', h.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(files.map((f) => '/' + relative(out, f).replaceAll('\\', '/')))))
  } } }
export default { plugins: [offlineFiles()] }
