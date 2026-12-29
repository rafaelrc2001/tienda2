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

/** Un dedo que se movió más que esto estaba deslizando, no tocando. */
export const TOLERANCIA_TOQUE_PX = 10

/** Dos toques más separados que esto son a dos cosas distintas: Safari no amplía. */
export const CERCANIA_DOBLE_TOQUE_PX = 40

interface Punto {
  x: number
  y: number
}

interface Toque extends Punto {
  tiempo: number
}

const separados = (a: Punto, b: Punto): number => Math.hypot(a.x - b.x, a.y - b.y)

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
  anterior: Toque | null,
  actual: Toque,
  dedos: number,
  respetar: boolean,
): boolean {
  if (respetar || dedos !== 1 || anterior === null) return false
  return (
    actual.tiempo - anterior.tiempo < VENTANA_DOBLE_TOQUE_MS &&
    separados(anterior, actual) < CERCANIA_DOBLE_TOQUE_PX
  )
}

export function instalarSinZoomDobleToque(documento: Document = document): void {
  let anterior: Toque | null = null
  /** Dónde se apoyó el dedo; null si no hay un toque de un solo dedo en curso. */
  let inicio: Punto | null = null

  documento.addEventListener(
    'touchstart',
    (evento) => {
      const toque = evento.touches[0]
      inicio = evento.touches.length === 1 && toque ? { x: toque.clientX, y: toque.clientY } : null
    },
    { passive: true },
  )
  documento.addEventListener('touchcancel', () => {
    inicio = null
    anterior = null
  })

  documento.addEventListener(
    'touchend',
    (evento) => {
      const toque = evento.changedTouches[0]
      const desde = inicio
      inicio = null
      const actual = toque && {
        tiempo: evento.timeStamp,
        x: toque.clientX,
        y: toque.clientY,
      }
      // Deslizar no es tocar: ni se le da clic a donde empezó el dedo, ni cuenta
      // como el primero de un doble toque.
      if (!actual || !desde || separados(desde, actual) > TOLERANCIA_TOQUE_PX) {
        anterior = null
        return
      }
      const destino = evento.target instanceof Element ? evento.target : null
      const respetar = !destino || destino.closest(RESPETAR) !== null
      // Un dedo que se levanta mientras otro sigue apoyado es un pellizco.
      const dedos = evento.touches.length + evento.changedTouches.length

      if (destino && esDobleToqueACancelar(anterior, actual, dedos, respetar)) {
        evento.preventDefault()
        // Sin el clic que se canceló, el segundo «+» no sumaría. A un botón
        // apagado el navegador no le daría clic; este, hecho a mano, sí le llega.
        if (!destino.closest(':disabled, [aria-disabled="true"]')) {
          destino.dispatchEvent(
            new MouseEvent('click', {
              bubbles: true,
              cancelable: true,
              clientX: actual.x,
              clientY: actual.y,
            }),
          )
        }
        // Un tercer toque rápido vuelve a contar como primero.
        anterior = null
        return
      }
      anterior = actual
    },
    { passive: false },
  )
}
