'use client'

import { useEffect } from 'react'
import { Camera } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { useScanner } from '@/hooks/useScanner'
import styles from './Kredix.module.css'

interface Props { open: boolean; onClose: () => void; onSerial: (serial: string) => void }

/**
 * Escáner de serial (cámara) para el cobro con Kredix. Mismo motor que el escáner del POS (hooks/useScanner).
 * La pistola USB no necesita esto: escribe directo en el campo del serial.
 */
export function EscanerSerial({ open, onClose, onSerial }: Props) {
  const { videoContainerRef, permError, isScanning, error, startScanner, stopScanner } = useScanner({
    active: false,
    onResult: code => { stopScanner(); onSerial(code.trim().slice(0, 60)) },
  })
  useEffect(() => {
    if (open) startScanner()
    else stopScanner()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  return (
    <Modal open={open} onClose={() => { stopScanner(); onClose() }} title="Escanear serial" size="sm">
      <div className={styles.escaner}>
        <div ref={videoContainerRef} className={styles.video} />
        {(permError || error) && <p className={styles.error} role="alert">{error ?? 'No se pudo usar la cámara. Escribe el serial a mano.'}</p>}
        {!isScanning && !permError && (
          <Button variant="secondary" leftIcon={<Camera size={16} aria-hidden="true" />} onClick={startScanner}>Usar cámara</Button>
        )}
      </div>
    </Modal>
  )
}
