// Carga de entorno para los scripts del puente Kredix (mismo orden de precedencia que Next: el primero que define una clave gana).
import { config } from 'dotenv'
for (const f of ['.env.production.local', '.env.local', '.env.production', '.env']) config({ path: f })
