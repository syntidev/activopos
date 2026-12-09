// Hero en Grilla: los heros guardados antes (sin layout ni tiles) deben pasar el
// esquema SIN cambios. Correr: node scripts/check-hero-layout-schema.mjs
import assert from 'node:assert/strict'
import { CONFIG_SCHEMAS } from '../src/lib/landing-sections.ts'

const hero = CONFIG_SCHEMAS.hero
const img = '/storage/tenants/217/landing/x.webp'
const viejo = { title: 'A', subtitle: '', cta_text: 'Ver', cta_link: '/catalogo-premium/x/productos', image_url: img }

const parsed = hero.safeParse(viejo)
assert.ok(parsed.success, 'un hero guardado sin layout debe seguir siendo válido')
assert.deepEqual(parsed.data, viejo, 'el esquema no debe agregar ni cambiar campos')

const tile = { image_url: img, title: 'Cascos', cta_link: '/x' }
assert.ok(hero.safeParse({ ...viejo, layout: 'grilla', tiles: [tile, { image_url: '' }] }).success, 'grilla con un hueco sin foto')

// cta_text de las tarjetas: opcional; los guardados sin él siguen pasando.
const conTexto = hero.safeParse({ ...viejo, layout: 'grilla', tiles: [{ ...tile, cta_text: 'x'.repeat(24) }] })
assert.ok(conTexto.success, 'tarjeta con texto de botón')
assert.ok(!hero.safeParse({ ...viejo, tiles: [{ ...tile, cta_text: 'x'.repeat(25) }] }).success, 'texto de botón largo')

for (const [caso, mal] of Object.entries({
  'layout desconocido':   { layout: 'mosaico' },
  'tres tarjetas':        { tiles: [tile, tile, tile] },
  'imagen externa':       { tiles: [{ image_url: 'https://x.test/a.png' }] },
  'link javascript':      { tiles: [{ ...tile, cta_link: 'javascript:alert(1)' }] },
  'título largo':         { tiles: [{ ...tile, title: 'x'.repeat(61) }] },
  'campo extra (strict)': { tiles: [{ ...tile, otro: 1 }] },
})) assert.ok(!hero.safeParse({ ...viejo, ...mal }).success, `debe rechazarse: ${caso}`)

console.log('hero layout schema OK')
