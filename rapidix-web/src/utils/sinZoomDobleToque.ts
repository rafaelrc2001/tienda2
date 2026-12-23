/**
 * Sin zoom por doble toque en ninguna pantalla.
 *
 * La primera defensa es `touch-action: manipulation` en `base.css`, pero
 * Safari de iPhone no siempre la respeta: tocar dos veces seguidas un «+», una
 * fila o un texto seguía ampliando la página fuera de la Tienda. Este respaldo
 * cancela el segundo toque rápido —que es el que Safari convierte en zoom— y
 * le entrega a la pantalla el clic que ese toque habría dado, así que sumar
 * dos piezas sigue sumando dos.
 *
 * Pellizcar con dos dedos sigue ampliando: no se toca, porque es lo que
 * necesita quien no alcanza a leer.
 */

/** Dos toques más juntos que esto son un doble toque para Safari. */
export const VENTANA_DOBLE_TOQUE_MS = 350

/**
 * Donde el doble toque sí hace falta o el clic sintético estorbaría: escribir
 * (doble toque selecciona una palabra), el mapa (su doble toque acerca el
 * mapa) y la firma de Rutas (un lienzo que dibuja con el dedo).
 */
const RESPETAR =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), ' +
  'textarea, select, [contenteditable=""], [contenteditable="true"], ' +
  '.leaflet-container, canvas, [data-doble-toque]'

/** ¿Este toque es el segundo de un doble toque que hay que cancelar? */
export function esDobleToqueACancelar(
  anterior: number | null,
  ahora: number,
  dedos: number,
  respetar: boolean,
): boolean {
  if (respetar || dedos !== 1 || anterior === null) return false
  return ahora - anterior < VENTANA_DOBLE_TOQUE_MS
}

export function instalarSinZoomDobleToque(documento: Document = document): void {
  let anterior: number | null = null

  documento.addEventListener(
    'touchend',
    (evento) => {
      const ahora = evento.timeStamp
      const toque = evento.changedTouches[0]
      const destino = evento.target instanceof Element ? evento.target : null
      const respetar = !destino || destino.closest(RESPETAR) !== null
      // Un dedo que se levanta mientras otro sigue apoyado es un pellizco.
      const dedos = evento.touches.length + evento.changedTouches.length

      if (esDobleToqueACancelar(anterior, ahora, dedos, respetar) && toque && destino) {
        evento.preventDefault()
        // Sin el clic que se canceló, el segundo «+» no sumaría.
        destino.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            clientX: toque.clientX,
            clientY: toque.clientY,
          }),
        )
        // Un tercer toque rápido vuelve a contar como primero.
        anterior = null
        return
      }
      anterior = ahora
    },
    { passive: false },
  )
}
