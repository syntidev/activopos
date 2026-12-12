'use client'

import { useEffect, useState } from 'react'

/** true cuando el pie de la página (<footer>) entra en pantalla: los botones flotantes se esconden para no tapar el crédito. */
export function useFooterVisible(): boolean {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const footer = document.querySelector('footer')
    if (!footer || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting))
    io.observe(footer)
    return () => io.disconnect()
  }, [])
  return visible
}
