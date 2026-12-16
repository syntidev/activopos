import dotenv from 'dotenv'
import path from 'path'

/**
 * Se importa PRIMERO en scripts de prueba que corren fuera de Next (test:consistency): mismo orden que Next.js,
 * entorno del proceso → .env.local → .env (dotenv no pisa lo ya definido; en la nube solo existe .env.local).
 * Fija TZ=America/Caracas: los reportes cortan el día en hora de Venezuela; sin esto, pasada la medianoche UTC el script
 * usaba la fecha del contenedor y fallaba por fecha. Parámetro: TZ del entorno manda si ya viene definido.
 */
const ROOT = path.join(__dirname, '..', '..')
dotenv.config({ path: path.join(ROOT, '.env.local') })
dotenv.config({ path: path.join(ROOT, '.env') })
process.env.TZ = process.env.TZ || 'America/Caracas'
