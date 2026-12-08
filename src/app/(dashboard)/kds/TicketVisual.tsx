'use client'

import { Ban, Check, PackageCheck, Plus, Tag, Volume2 } from 'lucide-react'
import type { KdsItemDTO } from '@/types/restaurante'
import { clock, shownMs, type TicketProps } from './comanda'
import styles from './visual.module.css'

/** Comanda del modo visual (Lote 3): mesa enorme, foto, cantidad grande y un solo botón. Sin precios y sin necesidad de leer. */

const AVATARS = [styles.av1, styles.av2, styles.av3, styles.av4, styles.av5, styles.av6] as const

/** El mismo color para la misma categoría (o producto sin categoría), siempre. */
function avatarClass(key: string): string {
  let h = 0
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) % 997
  return AVATARS[h % AVATARS.length]
}

/** "Sin cebolla" → rojo con ícono de prohibido; "Extra queso" / "Con tocino" → verde con "+"; el resto, ámbar. */
function modifierTone(text: string): { cls: string; Icon: typeof Tag } {
  if (/^sin\b/i.test(text)) return { cls: styles.modNo, Icon: Ban }
  if (/^(con|extra|doble)\b/i.test(text)) return { cls: styles.modYes, Icon: Plus }
  return { cls: styles.modOther, Icon: Tag }
}

function Photo({ item }: { item: KdsItemDTO }) {
  // Foto propia del negocio (/uploads/…): next/image no aporta en una tableta de cocina y exigiría tamaños fijos.
  // eslint-disable-next-line @next/next/no-img-element
  if (item.image) return <img className={styles.photo} src={item.image} alt="" loading="lazy" />
  const initial = (item.product_name.trim().charAt(0) || '?').toUpperCase()
  return <span className={`${styles.photo} ${styles.initial} ${avatarClass(item.category_name ?? item.product_name)}`} aria-hidden="true">{initial}</span>
}

export function TicketVisual({ ticket, column, station, now, queued, dispatch, canRepeat, onAct, onFire, onFinish, onRepeat }: TicketProps) {
  const ms = shownMs(ticket, column, now)
  const warn = station !== undefined && column !== 'listas' && ms >= station.warn_min * 60_000
  const tone = column === 'listas' ? styles.ok : column === 'atrasadas' ? styles.late : warn ? styles.warn : styles.ok
  const readyOne = ticket.items.find(i => i.status === 'ready')
  const voided = ticket.items.find(i => i.status === 'void')
  const heldCourses = Array.from(new Set(ticket.items.filter(i => i.held).map(i => i.course))).sort()
  const pending = ticket.items.some(i => i.status === 'sent' && !i.held) || ticket.items.some(i => i.status === 'preparing')

  return (
    <article className={`${styles.tk} ${tone} ${column === 'listas' ? styles.done : ''}`} aria-label={`Comanda ${ticket.table_label ?? ticket.order_number}`}>
      <header className={styles.head}>
        <div className={styles.mesa}><span>Mesa</span><b>{ticket.table_label ?? ticket.order_number}</b></div>
        {queued ? <span className={styles.queued}>EN COLA</span> : <div className={styles.tm}>{clock(ms)}</div>}
      </header>

      <ul className={styles.items}>
        {ticket.items.map(i => (
          <li key={i.id} className={`${styles.item} ${i.held ? styles.hold : ''} ${i.status === 'void' ? styles.voided : ''}`}>
            <Photo item={i} />
            <span className={styles.qty}>×{i.quantity}</span>
            <span className={styles.name}>{i.product_name}</span>
            {(i.modifiers.length > 0 || i.note) && (
              <span className={styles.mods}>
                {i.modifiers.map(m => m.option).filter(Boolean).map((text, k) => {
                  const { cls, Icon } = modifierTone(text)
                  return <span key={`${text}-${k}`} className={`${styles.mod} ${cls}`}><Icon size={18} aria-hidden="true" />{text}</span>
                })}
                {i.note && <span className={`${styles.mod} ${styles.modOther}`}><Tag size={18} aria-hidden="true" />{i.note}</span>}
              </span>
            )}
            {i.held && <span className={styles.tag}>Espera el curso {i.course - 1}</span>}
            {i.status === 'void' && <span className={styles.tag}>Anulado{i.void_reason ? `: ${i.void_reason}` : ''}</span>}
          </li>
        ))}
        {heldCourses.map(c => (
          <li key={`fire-${c}`} className={styles.fireRow}>
            <button type="button" className={styles.side} onClick={() => onFire(ticket.order_id, c)}>Preparar ya el curso {c}</button>
          </li>
        ))}
      </ul>

      <div className={styles.actions}>
        {column === 'listas' ? (
          <>
            {dispatch
              ? readyOne && <button type="button" className={styles.big} onClick={() => onAct(readyOne, 'entregado')}><PackageCheck size={30} aria-hidden="true" />Entregado</button>
              : <p className={styles.notified}>Listo. Ya se avisó al mesonero.</p>}
            {readyOne && !dispatch && <button type="button" className={styles.side} onClick={() => onAct(readyOne, 'deshacer')}>Deshacer</button>}
          </>
        ) : (
          <>
            {pending && <button type="button" className={styles.big} onClick={() => onFinish(ticket)}><Check size={30} aria-hidden="true" />Listo</button>}
            {voided && <button type="button" className={styles.side} onClick={() => onAct(voided, 'visto')}>Visto</button>}
          </>
        )}
        {canRepeat && <button type="button" className={styles.side} onClick={() => onRepeat(ticket)}><Volume2 size={22} aria-hidden="true" />Repetir</button>}
      </div>
    </article>
  )
}
