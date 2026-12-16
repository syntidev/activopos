import { sql } from '../alta-helpers'

/**
 * Negocio demo PROPIO de la suite: "ZZ Demo Pruebas" (slug zz-demo). Reemplaza la dependencia del negocio demo de la PC
 * de Carlos (admin@activopos.com, slug "demo") para los specs que usan la sesión por defecto (tests/.auth-state.json):
 * services-and-catalog y los de certificación. Idempotente: crea solo lo que falta y nunca toca otro negocio.
 *
 * Datos que los specs dan por hechos:
 *  - "Corte de Cabello" (servicio, sin stock) · "Audífonos Bluetooth" (físico, stock 0) · "Arepa con Pollo" (físico, stock 47).
 *  - Medios de pago Efectivo Bs / Efectivo USD / Pago Móvil / Zelle, las 6 categorías de gasto de sistema (como prisma/seed.ts) y una caja abierta.
 */
export const DEMO_SLUG = 'zz-demo'
const NAME = 'ZZ Demo Pruebas'

export interface DemoZz { businessId: number; adminId: number; cashierId: number; slug: string }

const idDe = (query: string): number => Number(sql(query) || '0')

export function ensureDemoZz(): DemoZz {
  let bid = idDe(`SELECT COALESCE(MAX(id),0) FROM businesses WHERE catalog_slug='${DEMO_SLUG}'`)
  if (!bid) {
    sql(`INSERT INTO businesses (name,email,catalog_slug,catalog_active,catalog_title,onboarding_completed,segment,catalog_plan,catalog_template,settings,updated_at)
         VALUES ('${NAME}','zz-demo@zz.test','${DEMO_SLUG}',1,'${NAME}',1,'retail','negocio_activo','generic','{}',NOW(3))`)
    bid = idDe(`SELECT id FROM businesses WHERE catalog_slug='${DEMO_SLUG}'`)
  }
  // Contraseña inválida a propósito: la sesión es un JWT firmado por auth.setup.ts, nadie inicia sesión con estos usuarios.
  if (!idDe(`SELECT COUNT(*) FROM users WHERE business_id=${bid} AND role='admin'`)) {
    sql(`INSERT INTO users (business_id,name,email,password,role,updated_at) VALUES (${bid},'ZZ Demo Admin','zz-demo-admin@zz.test','!no-login','admin',NOW(3))`)
  }
  if (!idDe(`SELECT COUNT(*) FROM users WHERE business_id=${bid} AND role='cashier'`)) {
    sql(`INSERT INTO users (business_id,name,email,password,role,updated_at) VALUES (${bid},'ZZ Demo Cajero','zz-demo-cajero@zz.test','!no-login','cashier',NOW(3))`)
  }
  const adminId = idDe(`SELECT id FROM users WHERE business_id=${bid} AND role='admin' ORDER BY id LIMIT 1`)
  const cashierId = idDe(`SELECT id FROM users WHERE business_id=${bid} AND role='cashier' ORDER BY id LIMIT 1`)

  // Los mismos medios que prisma/seed.ts (pos-core cobra con "Efectivo Bs"); se agrega solo el que falte, por nombre.
  const metodos: [string, string][] = [['Efectivo Bs', 'cash'], ['Efectivo USD', 'cash'], ['Pago Móvil', 'transfer'], ['Zelle', 'zelle']]
  metodos.forEach(([nombre, tipo], i) => {
    if (!idDe(`SELECT COUNT(*) FROM payment_methods WHERE business_id=${bid} AND name='${nombre}'`)) {
      sql(`INSERT INTO payment_methods (business_id,name,type,is_active,is_financing,sort_order) VALUES (${bid},'${nombre}','${tipo}',1,0,${i + 1})`)
    }
  })
  sql(`INSERT IGNORE INTO expense_categories (business_id,name,color,is_system,active) VALUES
       (${bid},'Alquiler','#6366f1',1,1),(${bid},'Servicios públicos','#0ea5e9',1,1),(${bid},'Nómina','#f59e0b',1,1),
       (${bid},'Insumos','#10b981',1,1),(${bid},'Marketing','#ec4899',1,1),(${bid},'Otros','#94a3b8',1,1)`)

  const categoria = (nombre: string): number => {
    let id = idDe(`SELECT COALESCE(MAX(id),0) FROM categories WHERE business_id=${bid} AND name='${nombre}'`)
    if (!id) {
      sql(`INSERT INTO categories (business_id,name,sort_order,active) VALUES (${bid},'${nombre}',0,1)`)
      id = idDe(`SELECT MAX(id) FROM categories WHERE business_id=${bid} AND name='${nombre}'`)
    }
    return id
  }
  const productos: { nombre: string; cat: string; precio: number; costo: number; servicio: boolean; stock: number }[] = [
    { nombre: 'Corte de Cabello', cat: 'Servicios', precio: 8, costo: 5.2, servicio: true, stock: 0 },
    { nombre: 'Audífonos Bluetooth', cat: 'Tecnología', precio: 35, costo: 22.75, servicio: false, stock: 0 },
    { nombre: 'Arepa con Pollo', cat: 'Alimentos', precio: 3.5, costo: 2.28, servicio: false, stock: 47 },
  ]
  for (const p of productos) {
    let pid = idDe(`SELECT COALESCE(MAX(id),0) FROM products WHERE business_id=${bid} AND name='${p.nombre}'`)
    if (!pid) {
      sql(`INSERT INTO products (business_id,category_id,name,sale_mode,product_type,price_per_unit_usd,cost_per_unit_usd,is_available,available_in_pos,
           show_in_catalog,catalog_visibility,active,min_stock,updated_at)
           VALUES (${bid},${categoria(p.cat)},'${p.nombre}','${p.servicio ? 'service' : 'unit'}','simple',${p.precio},${p.costo},1,1,1,'visible',1,0,NOW(3))`)
      pid = idDe(`SELECT MAX(id) FROM products WHERE business_id=${bid} AND name='${p.nombre}'`)
    }
    // Existencias exactas: se repone (o se quita) lo que falte hasta el valor del demo con un ajuste propio.
    if (!p.servicio) {
      const actual = Number(sql(`SELECT COALESCE(SUM(quantity - waste),0) FROM inventory_entries WHERE product_id=${pid}`) || '0')
      if (actual !== p.stock) {
        sql(`INSERT INTO inventory_entries (business_id,product_id,quantity,entry_type,notes,created_by) VALUES (${bid},${pid},${p.stock - actual},'adjustment','ZZ demo',${adminId})`)
      }
    }
  }
  // Caja abierta: el POS muestra "Caja Cerrada" sin ella (el negocio demo de siempre la tenía abierta).
  if (!idDe(`SELECT COUNT(*) FROM cash_registers WHERE business_id=${bid} AND closed_at IS NULL`)) {
    const tasa = sql("SELECT rate FROM dollar_rates WHERE is_active=1 ORDER BY id DESC LIMIT 1") || '40'
    sql(`INSERT INTO cash_registers (business_id,cashier_id,opening_amount_bs,opening_amount_usd,rate_at_open) VALUES (${bid},${adminId},0,0,${tasa})`)
  }
  return { businessId: bid, adminId, cashierId, slug: DEMO_SLUG }
}
