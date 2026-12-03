import { reactive } from 'vue'

/** Los desplegables del detalle de un turno en PDV → Corte de caja, en su orden. */
export type SeccionDelTurno = 'pedidos' | 'productos' | 'ingresos'

/**
 * Qué desplegables dejó abiertos quien revisa turnos. Vive en memoria, fuera
 * del componente: al volver a la lista y abrir otro turno siguen como los dejó.
 * Al recargar la página todos nacen cerrados, por eso no va a `localStorage`.
 */
export const seccionesAbiertas = reactive(new Set<SeccionDelTurno>())

export function alternarSeccion(seccion: SeccionDelTurno): void {
  if (seccionesAbiertas.has(seccion)) seccionesAbiertas.delete(seccion)
  else seccionesAbiertas.add(seccion)
}
