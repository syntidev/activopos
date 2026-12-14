import { test } from '@playwright/test'
import { expect } from './helpers/expect'
import {
  esVisible, estadoEfectivo, generarCuotas, keyFecha, ocupaCupo, parseFechaEvento, resumenPagos, siguienteEstado, situacionCuota,
  type PatrocinioReglas,
} from '../src/lib/patrocinios-reglas'

/** Reglas puras de patrocinio (ADR-4). Sin servidor ni base. */
const HOY = '2027-03-10'

const base = (over: Partial<PatrocinioReglas> = {}): PatrocinioReglas => ({
  estado: 'activo',
  modalidad: 'temporada',
  dias_gracia: 5,
  vigente_desde: keyFecha('2027-01-01'),
  vigente_hasta: keyFecha('2027-09-23'),
  cuotas: [{ periodo: 'temporada', pagado: true }],
  activos: [{ activo: { tipo: 'web', ubicacion: 'kit' } }],
  ...over,
})
const visible = (p: PatrocinioReglas, hoy = HOY) => esVisible(p, 'kit', hoy)
const mensual = (cuotas: PatrocinioReglas['cuotas']) => base({ modalidad: 'mensual', cuotas })

test('temporada pagada y vigente → visible, solo en su ubicación', () => {
  expect(visible(base())).toBe(true)
  expect(esVisible(base(), 'pie', HOY)).toBe(false)
})

test('no pagado → no visible', () => {
  expect(visible(base({ cuotas: [{ periodo: 'temporada', pagado: false }] }))).toBe(false)
  expect(visible(base({ cuotas: [] }))).toBe(false)
})

test('fuera de vigencia → no visible; los bordes cuentan', () => {
  expect(visible(base(), '2026-12-31')).toBe(false)
  expect(visible(base(), '2027-09-24')).toBe(false)
  expect(visible(base(), '2027-01-01')).toBe(true)
  expect(visible(base(), '2027-09-23')).toBe(true)
  expect(estadoEfectivo(base(), '2027-09-24')).toBe('vencido')
})

test('rechazado, retirado, pendiente y solicitud → no visibles', () => {
  for (const estado of ['rechazado', 'retirado', 'pendiente_pago', 'solicitud', 'vencido'] as const) {
    expect(visible(base({ estado })), estado).toBe(false)
  }
})

test('mensual: cuota del mes pagada → visible', () => {
  expect(visible(mensual([{ periodo: '2027-03', pagado: true }]))).toBe(true)
})

test('mensual: gracia hasta el día 1 + días de gracia, y desaparece después', () => {
  const p = mensual([{ periodo: '2027-02', pagado: true }, { periodo: '2027-03', pagado: false }])
  expect(visible(p, '2027-03-06')).toBe(true)
  expect(visible(p, '2027-03-07')).toBe(false)
})

test('mensual: sin el mes anterior pagado no hay gracia', () => {
  expect(visible(mensual([{ periodo: '2027-02', pagado: false }, { periodo: '2027-03', pagado: false }]), '2027-03-02')).toBe(false)
  expect(visible(mensual([{ periodo: '2027-03', pagado: false }]), '2027-03-02')).toBe(false)
})

test('mensual: vuelve a verse al pagar', () => {
  const impago = mensual([{ periodo: '2027-02', pagado: true }, { periodo: '2027-03', pagado: false }])
  expect(visible(impago)).toBe(false)
  expect(visible(mensual([{ periodo: '2027-02', pagado: true }, { periodo: '2027-03', pagado: true }]))).toBe(true)
})

test('un activo físico nunca enciende un cuadro web', () => {
  expect(visible(base({ activos: [{ activo: { tipo: 'fisico', ubicacion: null } }] }))).toBe(false)
  expect(visible(base({ activos: [{ activo: { tipo: 'fisico', ubicacion: 'kit' } }] }))).toBe(false)
  expect(visible(base({ activos: [] }))).toBe(false)
})

test('cuotas: una de temporada, o una por mes calendario de la vigencia', () => {
  expect(generarCuotas('temporada', '2027-01-15', '2027-09-23', 300)).toEqual([{ periodo: 'temporada', monto_usd: 300 }])
  expect(generarCuotas('mensual', '2026-11-30', '2027-02-01', 40).map(c => c.periodo)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02'])
  expect(generarCuotas('mensual', '2027-05-01', '2027-04-30', 40)).toEqual([])
})

test('situación de cuota, cupos y transiciones', () => {
  expect(situacionCuota({ periodo: '2027-03', pagado: false }, 5, '2027-03-06')).toBe('por_cobrar')
  expect(situacionCuota({ periodo: '2027-03', pagado: false }, 5, '2027-03-07')).toBe('vencida')
  expect(situacionCuota({ periodo: '2027-03', pagado: true }, 5, '2027-05-01')).toBe('cobrada')
  expect(ocupaCupo(base({ estado: 'pendiente_pago' }), HOY)).toBe(true)
  expect(ocupaCupo(base({ estado: 'solicitud' }), HOY)).toBe(false)
  expect(ocupaCupo(base(), '2027-09-24')).toBe(false)
  expect(siguienteEstado('solicitud', 'aprobar')).toBe('pendiente_pago')
  expect(siguienteEstado('pendiente_pago', 'rechazar')).toBe('rechazado')
  expect(siguienteEstado('activo', 'retirar')).toBe('retirado')
  for (const [estado, accion] of [['activo', 'aprobar'], ['solicitud', 'retirar'], ['activo', 'rechazar'], ['rechazado', 'aprobar']] as const) {
    expect(siguienteEstado(estado, accion), `${estado}/${accion}`).toBeNull()
  }
})

test('abonos: suman en centavos, los anulados no cuentan', () => {
  const pago = (monto_usd: number, anulado = false) => ({ monto_usd, anulado })
  expect(resumenPagos(0.3, [pago(0.1), pago(0.2)])).toEqual({ abonado: 0.3, saldo: 0, pagado: true })
  expect(resumenPagos(100, [pago(60), pago(40, true)])).toEqual({ abonado: 60, saldo: 40, pagado: false })
  expect(situacionCuota({ periodo: 'temporada', pagado: false }, 5, HOY, 60)).toBe('abonada')
  expect(situacionCuota({ periodo: '2027-03', pagado: false }, 5, '2027-03-07', 60)).toBe('vencida')
})

test('fecha del evento escrita a mano', () => {
  for (const t of ['08/09/2027', '08·09·2027', '8 de septiembre de 2027', 'Miércoles 8 septiembre 2027']) {
    expect(parseFechaEvento(t), t).toBe('2027-09-08')
  }
  for (const t of ['8 de septiembre', '31/02/2027', 'pronto']) expect(parseFechaEvento(t), t).toBeNull()
})
