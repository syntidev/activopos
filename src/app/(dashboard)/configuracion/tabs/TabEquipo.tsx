'use client'

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { KeyRound, Pencil, Plus, ShieldCheck, Trash2, User, UserCheck, UserX, Users } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Campo } from '@/components/ui/Campo'
import { Modal } from '@/components/ui/Modal'
import { Pestanas } from '@/components/ui/Pestanas'
import { FilaSwitch } from '@/components/ui/Seccion'
import { useToast } from '@/components/ui/Toast'
import { confirmAction } from '@/context/ConfirmContext'
import { RolResumen } from '@/components/help/RolResumen'
import { VerAyuda } from '@/components/help/VerAyuda'
import { ROLES_INFO } from '@/lib/roles-info'
import type { UserRecord, UserRole } from '@/types'
import { TabletasLocal } from '../restaurante/TabletasLocal'
import { TabGeneral } from './TabGeneral'
import tabRest from './tabRestaurante.module.css'
import styles from './TabEquipo.module.css'

/**
 * Configuración › Equipo y accesos: UNA sola sección para todo lo de personas y accesos.
 * Une lo que antes estaba repartido entre Configuración › Usuarios (alta con Mesero, activar/desactivar, resumen) y la
 * página /usuarios (editar, eliminar, Operador de reservas, Mesonero, Cocinero y PIN de tableta). Además: Tabletas del
 * local (antes en Restaurante), PIN de seguridad del negocio y "Mi contraseña" (antes en General).
 * /usuarios redirige aquí. Toda la lógica vive en las APIs de siempre (/api/users, /api/restaurante/tabletas/pin).
 */

type RolEditable = 'admin' | 'cashier' | 'operador_reservas' | 'waiter' | 'kitchen' | 'mesero'

/** Roles que entran con PIN en la tableta del local (mismo criterio que PIN_ROLES en src/lib/tableta.ts). */
const PIN_ROLES: ReadonlySet<UserRole> = new Set<UserRole>(['waiter', 'kitchen', 'cashier', 'mesero'])
const PIN_LENGTH = 4
const nombreRol = (r: UserRole): string => ROLES_INFO[r].nombre

interface Modulos { reservas: boolean; restaurante: boolean; mesero: boolean }

interface FormUsuario { name: string; email: string; password: string; role: RolEditable; is_active: boolean }
const VACIO: FormUsuario = { name: '', email: '', password: '', role: 'cashier', is_active: true }

const iniciales = (name: string): string => name.split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('') || '?'

interface Props {
  businessId: number
  currentUserId: number
  /** Business.restaurante_enabled: con él aparecen Mesonero, Cocinero, el PIN de tableta y las Tabletas del local. */
  restauranteEnabled: boolean
  /** Clases de next/font del módulo Restaurante (las Tabletas del local usan su estilo). */
  restauranteFontClass: string
}

export function TabEquipo({ businessId, currentUserId, restauranteEnabled, restauranteFontClass }: Props) {
  const { toast } = useToast()
  const [users, setUsers] = useState<UserRecord[] | null>(null)
  const [mods, setMods] = useState<Modulos>({ reservas: false, restaurante: restauranteEnabled, mesero: false })
  const [filtro, setFiltro] = useState<string>('todos')
  const [busy, setBusy] = useState(false)

  // Alta / edición (un solo formulario): target null = alta.
  const [abierto, setAbierto] = useState(false)
  const [target, setTarget] = useState<UserRecord | null>(null)
  const [form, setForm] = useState<FormUsuario>(VACIO)
  const [error, setError] = useState('')

  // PIN de tableta por usuario
  const [pinIds, setPinIds] = useState<ReadonlySet<number>>(new Set())
  const [blockedIds, setBlockedIds] = useState<ReadonlySet<number>>(new Set())
  const [pinTarget, setPinTarget] = useState<UserRecord | null>(null)
  const [pinValue, setPinValue] = useState('')
  const [pinError, setPinError] = useState('')

  const cargar = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch('/api/users')
      if (!res.ok) throw new Error()
      const j = await res.json() as { users: UserRecord[] }
      setUsers(j.users)
    } catch {
      toast('Error al cargar los usuarios.', 'error')
      setUsers([])
    }
  }, [toast])

  const cargarPins = useCallback(async (): Promise<void> => {
    const res = await fetch('/api/restaurante/tabletas/pin')
    if (!res.ok) return
    const j = await res.json() as { user_ids?: number[]; blocked_user_ids?: number[] }
    setPinIds(new Set(j.user_ids ?? []))
    setBlockedIds(new Set(j.blocked_user_ids ?? []))
  }, [])

  useEffect(() => { void cargar() }, [cargar])
  useEffect(() => {
    let vivo = true
    fetch('/api/config/business/modules')
      .then(r => (r.ok ? r.json() as Promise<{ reservas_enabled?: boolean; restaurante_enabled?: boolean; pos_modo_mesero?: boolean }> : null))
      .then(j => { if (vivo && j) setMods({ reservas: j.reservas_enabled === true, restaurante: j.restaurante_enabled === true, mesero: j.pos_modo_mesero === true }) })
      .catch(() => { /* sin el dato, los roles opcionales no aparecen */ })
    return () => { vivo = false }
  }, [])
  useEffect(() => { if (mods.restaurante) void cargarPins() }, [mods.restaurante, cargarPins])

  /** Roles que se ofrecen: los aplicables al negocio, más el rol actual del usuario editado (nunca se degrada sin querer). */
  const rolesOfrecidos = useMemo((): RolEditable[] => {
    const r: RolEditable[] = ['cashier', 'admin']
    if (mods.mesero || form.role === 'mesero') r.push('mesero')
    if (mods.restaurante || form.role === 'waiter') r.push('waiter')
    if (mods.restaurante || form.role === 'kitchen') r.push('kitchen')
    if (mods.reservas || form.role === 'operador_reservas') r.push('operador_reservas')
    return r
  }, [mods, form.role])

  const lista = users ?? []
  const conteo = useMemo(() => {
    const c = new Map<UserRole, number>()
    for (const u of lista) if (u.is_active) c.set(u.role, (c.get(u.role) ?? 0) + 1)
    return c
  }, [lista])
  const rolesPresentes = Array.from(new Set(lista.map(u => u.role)))
  const pestanas = [{ id: 'todos', label: `Todos (${lista.length})` }, ...rolesPresentes.map(r => ({ id: r, label: `${nombreRol(r)} (${lista.filter(u => u.role === r).length})` }))]
  const visibles = filtro === 'todos' ? lista : lista.filter(u => u.role === filtro)

  function abrirAlta(): void {
    setTarget(null)
    setForm(VACIO)
    setError('')
    setAbierto(true)
  }

  function abrirEdicion(u: UserRecord): void {
    // NO colapsar a admin/cashier: un operador_reservas, mesonero o mesero editado y guardado se ascendería a admin.
    const role: RolEditable = u.role === 'super_admin' ? 'admin' : u.role
    setTarget(u)
    setForm({ name: u.name, email: u.email ?? '', password: '', role, is_active: u.is_active })
    setError('')
    setAbierto(true)
  }

  async function guardarUsuario(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (!form.name.trim()) { setError('El nombre es obligatorio.'); return }
    if (!form.email.trim()) { setError('El correo es obligatorio.'); return }
    if (!target && form.password.length < 6) { setError('La contraseña debe tener al menos 6 caracteres.'); return }
    setBusy(true)
    setError('')
    try {
      const res = target
        ? await fetch(`/api/users/${target.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: form.name.trim(), email: form.email.trim().toLowerCase(), role: form.role, is_active: form.is_active }) })
        : await fetch('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: form.name.trim(), email: form.email.trim().toLowerCase(), password: form.password, role: form.role }) })
      const j = await res.json().catch(() => ({})) as { error?: string }
      if (!res.ok) { setError(j.error ?? 'No se pudo guardar el usuario.'); return }
      toast(target ? 'Usuario actualizado.' : `${nombreRol(form.role)} creado.`, 'success')
      setAbierto(false)
      await cargar()
    } catch {
      setError('Error de conexión. Intenta de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  async function alternarActivo(u: UserRecord): Promise<void> {
    if (u.id === currentUserId) { toast('No puedes desactivarte a ti mismo.', 'error'); return }
    const next = !u.is_active
    setUsers(prev => prev?.map(x => x.id === u.id ? { ...x, is_active: next } : x) ?? null)
    const res = await fetch(`/api/users/${u.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ is_active: next }) }).catch(() => null)
    if (!res?.ok) {
      setUsers(prev => prev?.map(x => x.id === u.id ? { ...x, is_active: u.is_active } : x) ?? null)
      toast('Error al actualizar el usuario.', 'error')
      return
    }
    toast(next ? 'Usuario activado.' : 'Usuario desactivado.', 'success')
  }

  async function eliminar(u: UserRecord): Promise<void> {
    if (!(await confirmAction({ title: 'Eliminar usuario', message: `¿Eliminar a ${u.name}? El usuario perderá acceso al sistema.`, confirmLabel: 'Eliminar usuario' }))) return
    const res = await fetch(`/api/users/${u.id}`, { method: 'DELETE' }).catch(() => null)
    const j = await res?.json().catch(() => ({})) as { error?: string } | undefined
    if (!res?.ok) { toast(j?.error ?? 'Error al eliminar', 'error'); return }
    toast('Usuario desactivado', 'success')
    await cargar()
  }

  async function guardarPin(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (!pinTarget) return
    if (pinValue.length !== PIN_LENGTH) { setPinError('El PIN son 4 números'); return }
    setBusy(true)
    setPinError('')
    try {
      const res = await fetch('/api/restaurante/tabletas/pin', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: pinTarget.id, pin: pinValue }) })
      if (!res.ok) { const j = await res.json().catch(() => ({})) as { error?: string }; setPinError(j.error ?? 'No se pudo guardar el PIN'); return }
      toast(`PIN de ${pinTarget.name} guardado`, 'success')
      setPinTarget(null)
      await cargarPins()
    } catch {
      setPinError('Error de conexión')
    } finally {
      setPinValue('')
      setBusy(false)
    }
  }

  async function quitarPin(): Promise<void> {
    if (!pinTarget) return
    setBusy(true)
    try {
      const res = await fetch('/api/restaurante/tabletas/pin', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: pinTarget.id }) })
      if (!res.ok) { setPinError('No se pudo quitar el PIN'); return }
      toast(`PIN de ${pinTarget.name} quitado`, 'success')
      setPinTarget(null)
      await cargarPins()
    } finally {
      setBusy(false)
    }
  }

  const conPin = (u: UserRecord): boolean => mods.restaurante && PIN_ROLES.has(u.role)

  return (
    <div className={styles.equipo}>
      {/* ── Usuarios de todos los roles ── */}
      <section className={styles.tarjeta} data-ajuste="usuarios" aria-labelledby="eq-usuarios">
        <header className={styles.cabecera}>
          <div>
            <h3 id="eq-usuarios" className={styles.titulo}><Users size={18} aria-hidden="true" />Usuarios</h3>
            <p className={styles.resumen} data-testid="equipo-resumen">
              {users === null ? 'Cargando…' : Array.from(conteo.entries()).map(([r, n]) => `${n} ${nombreRol(r).toLowerCase()}`).join(' · ') || 'Sin usuarios activos'}
            </p>
          </div>
          <div className={styles.acciones}>
            <VerAyuda module="accesos" texto="Roles y accesos" />
            <Button variant="primary" leftIcon={<Plus size={16} aria-hidden="true" />} onClick={abrirAlta} data-testid="equipo-agregar">Agregar usuario</Button>
          </div>
        </header>

        {lista.length > 0 && rolesPresentes.length > 1 && (
          <Pestanas items={pestanas} valor={filtro} onChange={setFiltro} ariaLabel="Filtrar por rol" />
        )}

        {users === null ? null : visibles.length === 0 ? (
          <p className={styles.vacio}>No hay usuarios con este rol.</p>
        ) : (
          <ul className={styles.lista} data-testid="equipo-lista">
            {visibles.map(u => {
              const admin = u.role === 'admin' || u.role === 'super_admin'
              return (
                <li key={u.id} className={styles.fila} data-rol={u.role}>
                  <span className={`${styles.avatar} ${admin ? styles.avatarAdmin : ''}`} aria-hidden="true">{iniciales(u.name)}</span>
                  <div className={styles.info}>
                    <p className={styles.nombre}>
                      {u.name}
                      {u.id === currentUserId && <span className={styles.tu}>(tú)</span>}
                    </p>
                    <p className={styles.chips}>
                      <span className={`${styles.chip} ${admin ? styles.chipAdmin : ''}`}>
                        {admin ? <ShieldCheck size={12} aria-hidden="true" /> : <User size={12} aria-hidden="true" />}
                        {nombreRol(u.role)}
                      </span>
                      {!u.is_active && <span className={`${styles.chip} ${styles.chipAviso}`}>Inactivo</span>}
                      {conPin(u) && pinIds.has(u.id) && <span className={styles.chip}>Con PIN</span>}
                      {conPin(u) && blockedIds.has(u.id) && <span className={`${styles.chip} ${styles.chipAviso}`}>Bloqueado en tableta</span>}
                    </p>
                    {u.email && <p className={styles.correo}>{u.email}</p>}
                  </div>
                  <div className={styles.botones}>
                    <Button variant="ghost" size="sm" leftIcon={<Pencil size={14} aria-hidden="true" />} onClick={() => abrirEdicion(u)} aria-label={`Editar a ${u.name}`}>Editar</Button>
                    {conPin(u) && (
                      <Button variant="ghost" size="sm" leftIcon={<KeyRound size={14} aria-hidden="true" />}
                        onClick={() => { setPinTarget(u); setPinValue(''); setPinError('') }}
                        aria-label={`${blockedIds.has(u.id) ? 'Reiniciar' : pinIds.has(u.id) ? 'Cambiar' : 'Asignar'} el PIN de ${u.name}`}>
                        {blockedIds.has(u.id) ? 'Reiniciar PIN' : 'PIN'}
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" disabled={u.id === currentUserId}
                      leftIcon={u.is_active ? <UserX size={14} aria-hidden="true" /> : <UserCheck size={14} aria-hidden="true" />}
                      onClick={() => { void alternarActivo(u) }}
                      aria-label={u.is_active ? `Desactivar ${u.name}` : `Activar ${u.name}`}>
                      {u.is_active ? 'Desactivar' : 'Activar'}
                    </Button>
                    {u.role === 'cashier' && (
                      <Button variant="ghost" size="sm" leftIcon={<Trash2 size={14} aria-hidden="true" />} onClick={() => { void eliminar(u) }} aria-label={`Eliminar a ${u.name}`}>Eliminar</Button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {/* ── Tabletas del local (módulo Restaurante): antes en Restaurante › Tabletas ── */}
      {mods.restaurante && (
        <section className={styles.tarjetaPlana} data-ajuste="tabletas">
          <div data-restaurante="" className={`${restauranteFontClass} ${tabRest.scope}`}>
            <TabletasLocal />
          </div>
        </section>
      )}

      {/* ── PIN de seguridad del negocio y Mi contraseña: antes en General ── */}
      <TabGeneral businessId={businessId} partes={['pin', 'contrasena']} />

      {/* ── Alta y edición ── */}
      <Modal
        open={abierto}
        onClose={() => setAbierto(false)}
        title={target ? 'Editar usuario' : 'Nuevo usuario'}
        size="md"
        footer={
          <div className={styles.pie}>
            <Button variant="ghost" onClick={() => setAbierto(false)} disabled={busy}>Cancelar</Button>
            <Button variant="primary" type="submit" form="equipo-form" loading={busy}>{target ? 'Guardar' : 'Crear usuario'}</Button>
          </div>
        }
      >
        {/* autocomplete apagado: el navegador NO debe llenar el correo y la clave del dueño en un usuario nuevo */}
        <form id="equipo-form" className={styles.form} onSubmit={e => { void guardarUsuario(e) }} autoComplete="off" data-testid="equipo-form">
          <Campo label="Nombre completo" value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="María López" maxLength={255} required autoComplete="off" />
          <Campo label="Correo electrónico" type="email" name="equipo-correo-nuevo" value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))}
            placeholder="maria@tutienda.com" maxLength={255} required autoComplete="off" data-testid="equipo-correo" />
          {!target && (
            <Campo label="Contraseña de acceso" type="password" name="equipo-clave-nueva" value={form.password} onChange={e => setForm(p => ({ ...p, password: e.target.value }))}
              hint="Mínimo 6 caracteres. El usuario puede cambiarla después." maxLength={72} required autoComplete="new-password" data-testid="equipo-clave" />
          )}
          <Campo as="select" label="Rol" value={form.role} onChange={e => setForm(p => ({ ...p, role: e.target.value as RolEditable }))} data-testid="equipo-rol">
            {rolesOfrecidos.map(r => <option key={r} value={r}>{nombreRol(r)}</option>)}
          </Campo>
          <RolResumen rol={form.role} />
          {!mods.mesero && <p className={styles.nota}>¿Buscas el rol Mesero (tableta)? Enciende el Modo mesero en Vender y cobrar › Punto de venta.</p>}
          {target && (
            <FilaSwitch etiqueta="Usuario activo" ayuda="Apagado: no puede entrar, pero su historial se conserva." activo={form.is_active}
              onChange={v => setForm(p => ({ ...p, is_active: v }))} disabled={target.id === currentUserId} />
          )}
          {error && <p className={styles.error} role="alert">{error}</p>}
        </form>
      </Modal>

      {/* ── PIN de tableta ── */}
      <Modal
        open={pinTarget !== null}
        onClose={() => { setPinTarget(null); setPinValue('') }}
        title={pinTarget ? `PIN de ${pinTarget.name}` : 'PIN'}
        size="sm"
        footer={
          <div className={styles.pie}>
            {pinTarget !== null && pinIds.has(pinTarget.id) && <Button variant="ghost" onClick={() => { void quitarPin() }} disabled={busy}>Quitar PIN</Button>}
            <Button variant="primary" type="submit" form="equipo-pin-form" loading={busy}>Guardar PIN</Button>
          </div>
        }
      >
        <form id="equipo-pin-form" className={styles.form} onSubmit={e => { void guardarPin(e) }} autoComplete="off">
          <Campo label="PIN de 4 números" type="password" inputMode="numeric" autoComplete="off" maxLength={PIN_LENGTH} value={pinValue}
            onChange={e => setPinValue(e.target.value.replace(/\D/g, ''))} autoFocus
            hint={`Con este PIN entra en las tabletas del local${pinTarget ? ` y llega a ${ROLES_INFO[pinTarget.role].entraPin ?? ROLES_INFO[pinTarget.role].entra}` : ''}. Si ya tenía uno, este lo reemplaza y se levanta cualquier bloqueo.`} />
          {pinError && <p className={styles.error} role="alert">{pinError}</p>}
        </form>
      </Modal>
    </div>
  )
}
