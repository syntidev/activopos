'use client'

import { useEffect, useRef, useState } from 'react'
import { Search, UserPlus, WifiOff } from 'lucide-react'
import { Badge, Button, Campo } from '@/components/ui'
import { normalizeCedula } from '@/lib/cedula'
import type { KredixCliente, KredixClienteLocal } from '@/types/kredix'
import styles from './Kredix.module.css'

interface Resultado extends KredixCliente { client_id_local: number | null }

interface Props {
  /** Cliente del ticket (local). Si no tiene vínculo, la búsqueda arranca con su cédula o teléfono para proponer el match. */
  clienteLocal: KredixClienteLocal | null
  rate: number
  onVinculado: (local: KredixClienteLocal, kredix: KredixCliente) => void
  /** Kredix no respondió a la búsqueda: el cobro puede seguir con el cliente local si tiene cédula o teléfono. */
  onSinConexion: (sinConexion: boolean) => void
}

const fmtUsd = (n: number): string => `$${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtBs = (n: number): string => `Bs. ${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/**
 * Búsqueda primero (un solo input, debounce): resultados de Kredix con saldo, mora y «ficha incompleta». La CÉDULA decide el match;
 * teléfono o nombre solo sugieren. «Crear en Kredix» pide nombre + cédula o teléfono y muestra antes los parecidos (409).
 */
export function SelectorClienteKredix({ clienteLocal, rate, onVinculado, onSinConexion }: Props) {
  const inicial = clienteLocal && clienteLocal.kredix_cliente_id === null ? (clienteLocal.cedula ?? clienteLocal.phone ?? clienteLocal.name) : ''
  const [q, setQ] = useState(inicial)
  const [resultados, setResultados] = useState<Resultado[]>([])
  const [buscando, setBuscando] = useState(false)
  const [sinConexion, setSinConexion] = useState(false)
  const [vinculando, setVinculando] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [creando, setCreando] = useState(false)
  const [nuevo, setNuevo] = useState({ nombre: clienteLocal?.name ?? '', cedula: clienteLocal?.cedula ?? '', telefono: clienteLocal?.phone ?? '' })
  const [candidatos, setCandidatos] = useState<KredixCliente[] | null>(null)
  const [guardando, setGuardando] = useState(false)
  const pedido = useRef(0)

  useEffect(() => {
    const texto = q.trim()
    if (texto.length < 2) { setResultados([]); return }
    const n = ++pedido.current
    const t = setTimeout(() => {
      setBuscando(true)
      fetch(`/api/integraciones/kredix/clientes/buscar?q=${encodeURIComponent(texto)}`)
        .then(r => r.json() as Promise<{ conectado?: boolean; clientes?: Resultado[] }>)
        .then(j => {
          if (n !== pedido.current) return
          const conectado = j.conectado !== false
          setSinConexion(!conectado); onSinConexion(!conectado)
          setResultados(j.clientes ?? [])
        })
        .catch(() => { if (n === pedido.current) { setSinConexion(true); onSinConexion(true) } })
        .finally(() => { if (n === pedido.current) setBuscando(false) })
    }, 350)
    return () => clearTimeout(t)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const cedulaLocal = normalizeCedula(clienteLocal?.cedula)
  const mismaCedula = (c: KredixCliente): boolean => cedulaLocal !== null && normalizeCedula(c.cedula) === cedulaLocal

  /** Vincula: al cliente del ticket solo si es la misma persona por cédula (o el local no tiene cédula); si no, Kredix decide el local. */
  const vincular = async (c: KredixCliente): Promise<void> => {
    setVinculando(c.id); setError('')
    const clientId = clienteLocal && (cedulaLocal === null || mismaCedula(c)) ? clienteLocal.id : undefined
    try {
      const r = await fetch('/api/integraciones/kredix/vincular', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kredix_cliente_id: c.id, ...(clientId ? { client_id: clientId } : {}) }),
      })
      const j = await r.json() as { cliente?: KredixClienteLocal; kredix?: KredixCliente; error?: string }
      if (!r.ok || !j.cliente || !j.kredix) throw new Error(j.error ?? 'No se pudo vincular')
      onVinculado(j.cliente, j.kredix)
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo vincular') } finally { setVinculando(null) }
  }

  const crear = async (confirmarNuevo: boolean): Promise<void> => {
    setGuardando(true); setError('')
    try {
      const clientId = clienteLocal && (cedulaLocal === null || normalizeCedula(nuevo.cedula) === cedulaLocal) ? clienteLocal.id : undefined
      const r = await fetch('/api/integraciones/kredix/clientes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: nuevo.nombre.trim(), ...(nuevo.cedula.trim() ? { cedula: nuevo.cedula.trim() } : {}),
          ...(nuevo.telefono.trim() ? { telefono: nuevo.telefono.trim() } : {}),
          ...(confirmarNuevo ? { confirmar_nuevo: true } : {}), ...(clientId ? { client_id: clientId } : {}),
        }),
      })
      const j = await r.json() as { cliente?: KredixClienteLocal; kredix?: KredixCliente; candidatos?: KredixCliente[]; error?: string }
      if (r.status === 409) { setCandidatos(j.candidatos ?? []); return }
      if (!r.ok || !j.cliente || !j.kredix) throw new Error(j.error ?? 'No se pudo crear en Kredix')
      onVinculado(j.cliente, j.kredix)
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo crear en Kredix') } finally { setGuardando(false) }
  }

  const puedeCrear = nuevo.nombre.trim().length >= 2 && (nuevo.cedula.trim() !== '' || nuevo.telefono.trim() !== '')

  const fila = (c: KredixCliente, accion: string): JSX.Element => (
    <li key={c.id} className={styles.resultado}>
      <div className={styles.resultadoDatos}>
        <span className={styles.resultadoNombre}>{c.nombre}</span>
        <span className={styles.resultadoMeta}>{[c.cedula, c.telefono].filter(Boolean).join(' · ') || 'Sin cédula ni teléfono'}</span>
        <span className={styles.resultadoMeta}>
          Saldo {fmtUsd(c.saldo_usd)} · {fmtBs(c.saldo_usd * rate)}{c.creditos_activos > 0 ? ` · ${c.creditos_activos} crédito${c.creditos_activos === 1 ? '' : 's'}` : ''}
        </span>
        <span className={styles.badges}>
          {mismaCedula(c) && <Badge variant="success" size="sm">Misma cédula</Badge>}
          {!mismaCedula(c) && cedulaLocal === null && clienteLocal?.phone && c.telefono && c.telefono.replace(/\D/g, '').endsWith(clienteLocal.phone.replace(/\D/g, '').slice(-7)) && <Badge variant="info" size="sm">Mismo teléfono: confirma</Badge>}
          {c.en_mora && <Badge variant="danger" size="sm">En mora{c.dias_sin_pagar ? ` · ${c.dias_sin_pagar} días` : ''}</Badge>}
          {!c.ficha_completa && <Badge variant="warning" size="sm">Ficha incompleta</Badge>}
        </span>
      </div>
      <Button size="sm" variant="secondary" loading={vinculando === c.id} onClick={() => void vincular(c)} data-testid={`kredix-elegir-${c.id}`}>{accion}</Button>
    </li>
  )

  return (
    <div className={styles.selector} data-testid="kredix-selector">
      <Campo
        label="Cliente en Kredix"
        placeholder="Nombre, cédula o teléfono"
        value={q}
        onChange={e => setQ(e.target.value)}
        autoComplete="off"
        maxLength={60}
        data-testid="kredix-buscar"
        hint={buscando ? 'Buscando en Kredix…' : 'Un solo campo: busca por nombre, cédula o teléfono.'}
      />
      {sinConexion && (
        <p className={styles.aviso} role="status"><WifiOff size={16} aria-hidden="true" />
          Kredix no responde. Puedes cobrar con el cliente del ticket si tiene cédula o teléfono: se enviará a Kredix al reconectar.</p>
      )}
      {resultados.length > 0 && <ul className={styles.resultados}>{resultados.map(c => fila(c, c.client_id_local ? 'Usar' : 'Vincular'))}</ul>}
      {!buscando && !sinConexion && q.trim().length >= 2 && resultados.length === 0 && <p className={styles.muted}><Search size={14} aria-hidden="true" /> Sin resultados en Kredix.</p>}

      {!creando ? (
        <Button variant="ghost" size="sm" leftIcon={<UserPlus size={16} aria-hidden="true" />} onClick={() => setCreando(true)} disabled={sinConexion} data-testid="kredix-crear-abrir">
          Crear en Kredix
        </Button>
      ) : (
        <div className={styles.crear}>
          <Campo label="Nombre" value={nuevo.nombre} onChange={e => setNuevo({ ...nuevo, nombre: e.target.value })} maxLength={120} data-testid="kredix-nuevo-nombre" />
          <div className={styles.dosCol}>
            <Campo label="Cédula" placeholder="V-12345678" value={nuevo.cedula} onChange={e => setNuevo({ ...nuevo, cedula: e.target.value })} maxLength={20} data-testid="kredix-nuevo-cedula" />
            <Campo label="Teléfono" inputMode="tel" placeholder="0414-1234567" value={nuevo.telefono} onChange={e => setNuevo({ ...nuevo, telefono: e.target.value })} maxLength={20} data-testid="kredix-nuevo-telefono" />
          </div>
          <p className={styles.muted}>Nombre y al menos cédula o teléfono. La cédula identifica a la persona.</p>
          {candidatos === null ? (
            <Button size="sm" onClick={() => void crear(false)} loading={guardando} disabled={!puedeCrear} data-testid="kredix-crear">Crear en Kredix</Button>
          ) : (
            <div className={styles.candidatos} data-testid="kredix-candidatos">
              <p className={styles.aviso}>Kredix tiene clientes parecidos. ¿Es alguno de estos?</p>
              <ul className={styles.resultados}>{candidatos.map(c => fila(c, 'Es este'))}</ul>
              <Button size="sm" variant="secondary" onClick={() => void crear(true)} loading={guardando} data-testid="kredix-otra-persona">Es otra persona: crear</Button>
            </div>
          )}
        </div>
      )}
      {error && <p className={styles.error} role="alert">{error}</p>}
    </div>
  )
}
