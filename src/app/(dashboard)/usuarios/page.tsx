'use client'


import { confirmAction } from '@/context/ConfirmContext'
import { useState, useEffect, useCallback } from 'react'
import { Plus, Pencil, Trash2, ShieldCheck, User, KeyRound } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { ToastProvider, useToast } from '@/components/ui/Toast'
import { HelpButton } from '@/components/help/HelpButton'
import { RolResumen } from '@/components/help/RolResumen'
import { VerAyuda } from '@/components/help/VerAyuda'
import type { UserRecord, UserRole } from '@/types'
import styles from './usuarios.module.css'

/* ── Helpers ─────────────────────────────────────────────── */

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map(w => w[0]?.toUpperCase() ?? '')
    .join('')
}

const ROLE_LABEL: Record<UserRole, string> = {
  super_admin: 'Super Admin',
  admin:       'Admin',
  cashier:     'Cajero',
  operador_reservas: 'Operador de reservas',
  waiter:      'Mesonero',
  kitchen:     'Cocinero',
  mesero:      'Mesero (tableta)',
}

const PIN_LENGTH = 4
/** Roles que pueden entrar con PIN en una tableta del local (Lote 4). */
const isPinRole = (role: UserRole): boolean => role === 'waiter' || role === 'kitchen' || role === 'cashier'

/* ── Form interfaces ─────────────────────────────────────── */

type EditableRole = 'admin' | 'cashier' | 'operador_reservas' | 'waiter' | 'kitchen' | 'mesero'

interface NewUserForm {
  name:     string
  email:    string
  password: string
  role:     EditableRole
}

interface EditUserForm {
  name:      string
  email:     string
  role:      EditableRole
  is_active: boolean
}

/* ── Inner content ───────────────────────────────────────── */

function UsuariosContent() {
  const { toast } = useToast()

  const [users,      setUsers]      = useState<UserRecord[]>([])
  const [loading,    setLoading]    = useState(true)
  const [submitting, setSubmitting] = useState(false)
  // El rol "Operador de reservas" solo se ofrece en negocios con el módulo habilitado.
  const [reservasEnabled, setReservasEnabled] = useState(false)
  // Mesonero y Cocinero solo se ofrecen en negocios con el módulo Restaurante.
  const [restauranteEnabled, setRestauranteEnabled] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch('/api/config/business/modules')
      .then(res => (res.ok ? res.json() : null))
      .then((j: { reservas_enabled?: boolean; restaurante_enabled?: boolean } | null) => {
        if (cancelled) return
        setReservasEnabled(j?.reservas_enabled === true)
        setRestauranteEnabled(j?.restaurante_enabled === true)
      })
      .catch(() => { /* sin el dato, la opción simplemente no aparece */ })
    return () => { cancelled = true }
  }, [])

  // PIN para las tabletas del local (Lote 4): ids con PIN, y el cuadro para asignar o quitar.
  const [pinIds, setPinIds] = useState<ReadonlySet<number>>(new Set())
  const [blockedIds, setBlockedIds] = useState<ReadonlySet<number>>(new Set())
  const [pinTarget, setPinTarget] = useState<UserRecord | null>(null)
  const [pinValue, setPinValue] = useState('')
  const [pinError, setPinError] = useState('')

  const loadPins = useCallback(async () => {
    const res = await fetch('/api/restaurante/tabletas/pin')
    if (!res.ok) return
    const j = await res.json() as { user_ids?: number[]; blocked_user_ids?: number[] }
    setPinIds(new Set(j.user_ids ?? []))
    setBlockedIds(new Set(j.blocked_user_ids ?? []))
  }, [])

  useEffect(() => { if (restauranteEnabled) void loadPins() }, [restauranteEnabled, loadPins])

  async function savePin(e: React.FormEvent) {
    e.preventDefault()
    if (!pinTarget) return
    if (pinValue.length !== PIN_LENGTH) { setPinError('El PIN son 4 números'); return }
    setSubmitting(true)
    setPinError('')
    try {
      const res = await fetch('/api/restaurante/tabletas/pin', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: pinTarget.id, pin: pinValue }) })
      if (!res.ok) { const j = await res.json().catch(() => ({})) as { error?: string }; setPinError(j.error ?? 'No se pudo guardar el PIN'); return }
      toast(`PIN de ${pinTarget.name} guardado`, 'success')
      setPinTarget(null)
      await loadPins()
    } catch {
      setPinError('Error de conexión')
    } finally {
      setPinValue('')
      setSubmitting(false)
    }
  }

  async function removePin() {
    if (!pinTarget) return
    setSubmitting(true)
    try {
      const res = await fetch('/api/restaurante/tabletas/pin', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: pinTarget.id }) })
      if (!res.ok) { setPinError('No se pudo quitar el PIN'); return }
      toast(`PIN de ${pinTarget.name} quitado`, 'success')
      setPinTarget(null)
      await loadPins()
    } finally {
      setSubmitting(false)
    }
  }

  // New user modal
  const [showNew,  setShowNew]  = useState(false)
  const [newForm,  setNewForm]  = useState<NewUserForm>({ name: '', email: '', password: '', role: 'cashier' })
  const [newError, setNewError] = useState('')

  // Edit user modal
  const [editTarget, setEditTarget] = useState<UserRecord | null>(null)
  const [editForm,   setEditForm]   = useState<EditUserForm>({ name: '', email: '', role: 'cashier', is_active: true })
  const [editError,  setEditError]  = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/users')
      if (res.ok) {
        const j = await res.json() as { ok: boolean; users: UserRecord[] }
        if (j.ok) setUsers(j.users)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  /* ── Create ── */

  function openNew() {
    setNewForm({ name: '', email: '', password: '', role: 'cashier' })
    setNewError('')
    setShowNew(true)
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (newForm.password.length < 6) {
      setNewError('La contraseña debe tener al menos 6 caracteres')
      return
    }
    setSubmitting(true)
    setNewError('')
    try {
      const res = await fetch('/api/users', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ name: newForm.name, email: newForm.email, password: newForm.password, role: newForm.role }),
      })
      const j = await res.json() as { ok?: boolean; error?: string }
      if (res.ok && j.ok) {
        toast(`${ROLE_LABEL[newForm.role]} creado`, 'success')
        setShowNew(false)
        await load()
      } else {
        setNewError(j.error ?? 'Error al crear usuario')
      }
    } catch {
      setNewError('Error de conexión')
    } finally {
      setSubmitting(false)
    }
  }

  /* ── Edit ── */

  function openEdit(u: UserRecord) {
    // NO colapsar a admin/cashier: un operador_reservas editado y guardado se
    // ascendería a admin sin querer.
    const role: EditableRole =
      u.role === 'cashier' || u.role === 'operador_reservas' || u.role === 'waiter' || u.role === 'kitchen' || u.role === 'mesero' ? u.role : 'admin'
    setEditTarget(u)
    setEditForm({ name: u.name, email: u.email ?? '', role, is_active: u.is_active })
    setEditError('')
  }

  async function handleEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editTarget) return
    setSubmitting(true)
    setEditError('')
    try {
      const res = await fetch(`/api/users/${editTarget.id}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ name: editForm.name, email: editForm.email, role: editForm.role, is_active: editForm.is_active }),
      })
      const j = await res.json() as { ok?: boolean; error?: string }
      if (res.ok && j.ok) {
        toast('Usuario actualizado', 'success')
        setEditTarget(null)
        await load()
      } else {
        setEditError(j.error ?? 'Error al actualizar')
      }
    } catch {
      setEditError('Error de conexión')
    } finally {
      setSubmitting(false)
    }
  }

  /* ── Delete (soft) ── */

  async function handleDelete(u: UserRecord) {
    if (!(await confirmAction({ title: 'Eliminar usuario', message: `¿Eliminar a ${u.name}? El usuario perderá acceso al sistema.`, confirmLabel: 'Eliminar usuario' }))) return
    try {
      const res = await fetch(`/api/users/${u.id}`, { method: 'DELETE' })
      const j   = await res.json() as { ok?: boolean; error?: string }
      if (res.ok && j.ok) {
        toast('Usuario desactivado', 'success')
        await load()
      } else {
        toast(j.error ?? 'Error al eliminar', 'error')
      }
    } catch {
      toast('Error de conexión', 'error')
    }
  }

  /* ── Render ── */

  return (
    <div className={`${styles.page} page-container`}>

      {/* ── Header ── */}
      <div className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Usuarios</h1>
        <VerAyuda module="accesos" texto="Roles y accesos" className={styles.headerAyuda} />
        <Button
          variant="primary"
          size="sm"
          leftIcon={<Plus size={15} aria-hidden="true" />}
          onClick={openNew}
        >
          Agregar usuario
        </Button>
      </div>

      {/* ── List ── */}
      {loading ? (
        <p className={styles.loading}>Cargando usuarios…</p>
      ) : users.length === 0 ? (
        <p className={styles.empty}>No hay usuarios en este negocio.</p>
      ) : (
        <ul className={styles.userList} role="list">
          {users.map(u => {
            // Roles restringidos (cajero y operador de reservas) se ven distintos de un admin.
            const restricted = u.role !== 'admin' && u.role !== 'super_admin'
            return (
            <li key={u.id} className={styles.userCard}>

              <div
                className={`${styles.avatar} ${restricted ? styles.avatarCashier : styles.avatarAdmin}`}
                aria-hidden="true"
              >
                <span className={styles.avatarInitials}>{getInitials(u.name)}</span>
              </div>

              <div className={styles.userInfo}>
                <div className={styles.userNameRow}>
                  <span className={styles.userName}>{u.name}</span>
                  <span className={`${styles.roleBadge} ${restricted ? styles.roleCashier : styles.roleAdmin}`}>
                    {restricted
                      ? <User size={10} aria-hidden="true" />
                      : <ShieldCheck size={10} aria-hidden="true" />}
                    {ROLE_LABEL[u.role]}
                  </span>
                  {!u.is_active && (
                    <span className={styles.inactiveBadge}>Inactivo</span>
                  )}
                  {restauranteEnabled && isPinRole(u.role) && pinIds.has(u.id) && (
                    <span className={styles.roleBadge}>Con PIN</span>
                  )}
                  {restauranteEnabled && isPinRole(u.role) && blockedIds.has(u.id) && (
                    <span className={styles.inactiveBadge}>Bloqueado en tableta</span>
                  )}
                </div>
                <p className={styles.userEmail}>{u.email ?? '—'}</p>
              </div>

              <div className={styles.userActions}>
                <button
                  className={styles.actionBtn}
                  onClick={() => openEdit(u)}
                  aria-label={`Editar a ${u.name}`}
                >
                  <Pencil size={13} aria-hidden="true" />
                  Editar
                </button>
                {restauranteEnabled && isPinRole(u.role) && (
                  <button
                    className={styles.actionBtn}
                    onClick={() => { setPinTarget(u); setPinValue(''); setPinError('') }}
                    aria-label={`${blockedIds.has(u.id) ? 'Reiniciar' : pinIds.has(u.id) ? 'Cambiar' : 'Asignar'} el PIN de ${u.name}`}
                  >
                    <KeyRound size={13} aria-hidden="true" />
                    {blockedIds.has(u.id) ? 'Reiniciar PIN' : 'PIN'}
                  </button>
                )}
                {u.role === 'cashier' && (
                  <button
                    className={styles.deleteBtn}
                    onClick={() => handleDelete(u)}
                    aria-label={`Eliminar a ${u.name}`}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                    Eliminar
                  </button>
                )}
              </div>

            </li>
            )
          })}
        </ul>
      )}

      {/* ── New user modal ── */}
      <Modal
        open={showNew}
        onClose={() => setShowNew(false)}
        title="Agregar usuario"
        size="sm"
        footer={
          <div className={styles.modalFooter}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowNew(false)}
              disabled={submitting}
            >
              Cancelar
            </Button>
            <Button
              variant="primary"
              size="sm"
              form="new-user-form"
              type="submit"
              loading={submitting}
            >
              Crear usuario
            </Button>
          </div>
        }
      >
        <form id="new-user-form" onSubmit={handleCreate} className={styles.form}>
          <Input
            label="Nombre completo"
            value={newForm.name}
            onChange={e => setNewForm(p => ({ ...p, name: e.target.value }))}
            placeholder="María López"
            required
            autoFocus
          />
          <Input
            label="Correo electrónico"
            type="email"
            value={newForm.email}
            onChange={e => setNewForm(p => ({ ...p, email: e.target.value }))}
            placeholder="maria@tutienda.com"
            required
          />
          <Input
            label="Contraseña de acceso"
            type="password"
            value={newForm.password}
            onChange={e => setNewForm(p => ({ ...p, password: e.target.value }))}
            hint="Mínimo 6 caracteres"
            required
          />
          <div className={styles.selectField}>
            <label className={styles.selectLabel} htmlFor="new-user-role">
              Rol
            </label>
            <select
              id="new-user-role"
              className={styles.select}
              value={newForm.role}
              onChange={e => setNewForm(p => ({ ...p, role: e.target.value as EditableRole }))}
            >
              <option value="cashier">Cajero</option>
              <option value="admin">Administrador</option>
              {reservasEnabled && <option value="operador_reservas">Operador de reservas</option>}
              {restauranteEnabled && <option value="waiter">Mesonero</option>}
              {restauranteEnabled && <option value="kitchen">Cocinero</option>}
            </select>
          </div>
          <RolResumen rol={newForm.role} />
          {newError && <p className={styles.formError} role="alert">{newError}</p>}
        </form>
      </Modal>

      {/* ── Edit user modal ── */}
      <Modal
        open={editTarget !== null}
        onClose={() => setEditTarget(null)}
        title="Editar usuario"
        size="sm"
        footer={
          <div className={styles.modalFooter}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditTarget(null)}
              disabled={submitting}
            >
              Cancelar
            </Button>
            <Button
              variant="primary"
              size="sm"
              form="edit-user-form"
              type="submit"
              loading={submitting}
            >
              Guardar
            </Button>
          </div>
        }
      >
        <form id="edit-user-form" onSubmit={handleEdit} className={styles.form}>
          <Input
            label="Nombre completo"
            value={editForm.name}
            onChange={e => setEditForm(p => ({ ...p, name: e.target.value }))}
            required
            autoFocus
          />
          <Input
            label="Correo electrónico"
            type="email"
            value={editForm.email}
            onChange={e => setEditForm(p => ({ ...p, email: e.target.value }))}
            required
          />
          <div className={styles.selectField}>
            <label className={styles.selectLabel} htmlFor="edit-user-role">
              Rol
            </label>
            <select
              id="edit-user-role"
              className={styles.select}
              value={editForm.role}
              onChange={e => setEditForm(p => ({ ...p, role: e.target.value as EditableRole }))}
            >
              <option value="cashier">Cajero</option>
              <option value="admin">Admin</option>
              {(reservasEnabled || editForm.role === 'operador_reservas') && (
                <option value="operador_reservas">Operador de reservas</option>
              )}
              {(restauranteEnabled || editForm.role === 'waiter') && <option value="waiter">Mesonero</option>}
              {(restauranteEnabled || editForm.role === 'kitchen') && <option value="kitchen">Cocinero</option>}
              {editForm.role === 'mesero' && <option value="mesero">Mesero (tableta)</option>}
            </select>
          </div>
          <RolResumen rol={editForm.role} />
          <label className={styles.toggleRow}>
            <input
              type="checkbox"
              checked={editForm.is_active}
              onChange={e => setEditForm(p => ({ ...p, is_active: e.target.checked }))}
            />
            <span className={styles.toggleLabel}>Usuario activo</span>
          </label>
          {editError && <p className={styles.formError} role="alert">{editError}</p>}
        </form>
      </Modal>

      {/* ── PIN para tabletas del local ── */}
      <Modal
        open={pinTarget !== null}
        onClose={() => { setPinTarget(null); setPinValue('') }}
        title={pinTarget ? `PIN de ${pinTarget.name}` : 'PIN'}
        size="sm"
        footer={
          <div className={styles.modalFooter}>
            {pinTarget !== null && pinIds.has(pinTarget.id) && (
              <Button variant="ghost" size="sm" onClick={removePin} disabled={submitting}>Quitar PIN</Button>
            )}
            <Button variant="primary" size="sm" form="pin-form" type="submit" loading={submitting}>Guardar PIN</Button>
          </div>
        }
      >
        <form id="pin-form" onSubmit={savePin} className={styles.form}>
          <Input
            label="PIN de 4 números"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={PIN_LENGTH}
            value={pinValue}
            onChange={e => setPinValue(e.target.value.replace(/\D/g, ''))}
            autoFocus
          />
          <p className={styles.userEmail}>Con este PIN entra en las tabletas del local. Si ya tenía uno, este lo reemplaza y se levanta cualquier bloqueo.</p>
          {pinError && <p className={styles.formError} role="alert">{pinError}</p>}
        </form>
      </Modal>

      <HelpButton module="usuarios" />
    </div>
  )
}

/* ── Page export ─────────────────────────────────────────── */

export default function UsuariosPage() {
  return (
    <ToastProvider>
      <UsuariosContent />
    </ToastProvider>
  )
}
