'use client'

import { useEffect, useState } from 'react'
import { Camera } from 'lucide-react'
import { ImageField } from '@/components/ui/ImageField'
import { useToast } from '@/components/ui/Toast'
import type { DeporteFotoAdmin } from '@/types/deportes'
import styles from '../configuracion.module.css'

const API = '/api/config/catalog/deportes-fotos'

/** Foto propia por deporte para las tarjetas de la portada. Solo aparece si algún producto declara deportes. */
export function DeportesFotosCard() {
  const { toast } = useToast()
  const [deportes, setDeportes] = useState<DeporteFotoAdmin[]>([])

  useEffect(() => {
    fetch(API)
      .then(async res => {
        if (res.ok) setDeportes(((await res.json()) as { deportes: DeporteFotoAdmin[] }).deportes)
        else if (res.status !== 403) toast('No se pudieron cargar las fotos de deportes.', 'error')
      })
      .catch(() => toast('Error de conexión al cargar las fotos de deportes.', 'error'))
  // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al montar
  }, [])

  async function guardar(deporte: string, url: string | null): Promise<void> {
    const res = await fetch(API, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ deporte, image_url: url }),
    })
    // ImageField muestra el error que se lance aquí.
    if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'No se pudo guardar la foto.')
    setDeportes(prev => prev.map(d => (d.slug === deporte ? { ...d, foto: url } : d)))
    toast(url ? 'Foto guardada.' : 'Foto quitada.', 'success')
  }

  if (deportes.length === 0) return null

  return (
    <div className={styles.formCard}>
      <h3 className={styles.formCardTitle}>
        <Camera size={16} aria-hidden="true" />
        Fotos de ¿Qué practicas?
      </h3>
      <p className={styles.pageSubtitle}>
        Una foto vertical por deporte, de 900 × 1200. Si no subes ninguna, se usa la foto de un producto.
      </p>
      <div className={styles.deporteFotosGrid}>
        {deportes.map(d => (
          <ImageField
            key={d.slug}
            label={`${d.label} (${d.count === 1 ? '1 producto' : `${d.count} productos`})`}
            value={d.foto}
            onChange={url => guardar(d.slug, url)}
            uploadType="landing"
            compress
            removable
            boxClassName={styles.deporteFotoBox}
            imgClassName={styles.deporteFotoImg}
            labelClassName={styles.label}
          />
        ))}
      </div>
    </div>
  )
}
