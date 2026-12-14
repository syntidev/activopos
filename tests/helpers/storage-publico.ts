import fs from 'fs'
import path from 'path'

/**
 * En producción `/storage/...` lo sirve nginx; `next dev` no. Para los specs que suben o cargan imágenes se enlaza
 * `public/storage` → `storage/` mientras dura el spec. La función devuelta quita SOLO el enlace que creó.
 */
export function servirStorage(): () => void {
  const raiz = path.resolve(__dirname, '..', '..')
  const enlace = path.join(raiz, 'public', 'storage')
  if (fs.existsSync(enlace)) return () => {}
  fs.mkdirSync(path.join(raiz, 'storage'), { recursive: true })
  fs.symlinkSync(path.join(raiz, 'storage'), enlace, 'junction')
  return () => { fs.unlinkSync(enlace) } // unlink quita el enlace, nunca lo que hay detrás
}
