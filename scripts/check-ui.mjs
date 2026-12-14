// Lista los <input>, <button> y <select> sueltos en app/(dashboard) (regla "UI del panel" de CLAUDE.md).
// Uso: node scripts/check-ui.mjs [--strict] [--por-archivo]
// Una línea con `ui-ok:` (en un comentario, en la misma línea o la anterior) justifica el uso y no cuenta.
import fs from 'node:fs'
import path from 'node:path'

const RAIZ = path.resolve('src/app/(dashboard)')
const ETIQUETA = /<(input|button|select)\b/g
const porArchivo = new Map()

function recorrer(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) recorrer(p)
    else if (e.name.endsWith('.tsx')) revisar(p)
  }
}

function revisar(archivo) {
  const lineas = fs.readFileSync(archivo, 'utf8').split('\n')
  lineas.forEach((l, i) => {
    const hits = [...l.matchAll(ETIQUETA)]
    if (!hits.length) return
    if (l.includes('ui-ok:') || (lineas[i - 1] ?? '').includes('ui-ok:')) return
    const rel = path.relative(process.cwd(), archivo).replace(/\\/g, '/')
    porArchivo.set(rel, (porArchivo.get(rel) ?? 0) + hits.length)
  })
}

recorrer(RAIZ)
const total = [...porArchivo.values()].reduce((a, b) => a + b, 0)
if (process.argv.includes('--por-archivo')) {
  for (const [f, n] of [...porArchivo].sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(4), f)
}
console.log(`Usos sueltos de <input>/<button>/<select> en app/(dashboard): ${total} en ${porArchivo.size} archivos`)
if (process.argv.includes('--strict') && total > 0) process.exit(1)
