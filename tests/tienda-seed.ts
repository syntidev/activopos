import { sql } from './alta-helpers'
import { zzbId } from './helpers/own-business-carta'

/**
 * Datos de la Tienda premium para el negocio de pruebas 217, SOLO en una base temporal (TEST_DB=..._tmp).
 * 38 productos: Running 16 (solo Hombre/Mujer), Ciclismo 12, Natación 8, Ecuestre 2 (menos de 3: no debe salir);
 * 13 marcas con productos (una sin logo) y una marca sin productos.
 */
export const BIZ = zzbId() // "ZZ B Pruebas" (zzb-pruebas); era el 217 fijo de la PC de Carlos
export const SLUG = 'zzb-pruebas'

export const MARCAS = ['Garmin', 'Shimano', 'Giro', 'Oakley', 'Kask', 'Zafeti', 'Saucony', 'Asics', 'Speedo', 'Arena', 'Trek', 'Scott', 'Sin Logo']

export function sembrarTienda(): void {
  if (!process.env.TEST_DB?.endsWith('_tmp')) throw new Error('La siembra solo corre contra una base temporal (TEST_DB=..._tmp)')

  sql(`UPDATE businesses SET catalog_template='premium', catalog_slug='${SLUG}', catalog_active=1, active=1, subscription_active=1,
       subscription_expires_at=NULL, phone='04145551234' WHERE id=${BIZ}`)

  sql(`UPDATE products SET brand_id=NULL WHERE business_id=${BIZ}`)
  sql(`DELETE FROM brands WHERE business_id=${BIZ}`)
  const filas = [...MARCAS, 'Vacía'].map((n, i) => `(${BIZ}, '${n}', ${n === 'Sin Logo' ? 'NULL' : "'/og-image.png'"}, '${n}', ${i}, 1, NOW())`)
  sql(`INSERT INTO brands (business_id, name, image_url, search_term, \`order\`, visible, created_at) VALUES ${filas.join(', ')}`)

  const categorias = ['CALZADO', 'CASCOS Y LENTES', 'BICICLETAS']
  categorias.forEach((nombre, i) => {
    sql(`INSERT IGNORE INTO categories (business_id, name, sort_order, active, requires_preparation) VALUES (${BIZ}, '${nombre}', ${i}, 1, 0)`)
  })
  const ids = (consulta: string): number[] => sql(consulta).split('\n').filter(Boolean).map(Number)
  const [calzado, cascos, bicis] = categorias.map(n => ids(`SELECT id FROM categories WHERE business_id=${BIZ} AND name='${n}'`)[0])
  const marcas = MARCAS.map(n => ids(`SELECT id FROM brands WHERE business_id=${BIZ} AND name='${n}'`)[0])
  const productos = ids(`SELECT id FROM products WHERE business_id=${BIZ} ORDER BY id`)
  if (productos.length < 38) throw new Error(`El negocio ${BIZ} (zzb-pruebas) necesita al menos 38 productos`)

  sql(`UPDATE products SET active=0 WHERE business_id=${BIZ}`)
  productos.slice(0, 38).forEach((id, i) => {
    const deporte = i < 16 ? 'Running' : i < 28 ? 'Ciclismo' : i < 36 ? 'Natación' : 'Ecuestre'
    const genero = i < 16 ? (i % 2 ? 'mujer' : 'hombre') : ['hombre', 'mujer', 'ninos', 'unisex'][i % 4]
    const categoria = [calzado, cascos, bicis][i % 3]
    const sub = categoria === calzado ? `'${i % 2 ? 'Trail' : 'Ruta'}'` : 'NULL'
    const marca = i < 6 ? marcas[0] : marcas[i % marcas.length]
    sql(`UPDATE products SET name='Producto ${String(i + 1).padStart(2, '0')} ${deporte}', active=1, available_in_pos=1, catalog_visibility='visible',
         availability='in_stock', sale_mode='service', has_variants=0, price_per_unit_usd=${10 + i}, images=NULL, badge=NULL, is_featured=${i < 4 ? 1 : 0},
         description='Producto de prueba.\\nDeportes: ${deporte}', gender='${genero}', category_id=${categoria}, subcategory=${sub}, brand_id=${marca}
         WHERE id=${id} AND business_id=${BIZ}`)
  })
}
