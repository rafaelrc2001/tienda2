/**
 * Rutas CXC: lo que la pantalla del cobrador decide sin la API.
 *
 * Funciones puras. El saldo y lo cobrado vienen hechos de la API; aquí solo se
 * nombran estados y se valida un abono antes de mandarlo, para ahorrar el
 * viaje: la API lo vuelve a comprobar contra el saldo de ese momento.
 */
import { dinero } from '@/utils/formato'
import type { EstadoEnRutaCxc, PedidoCobranza } from '@/api/tipos'
import { centavos, montoCapturado } from './liquidacion'

const NOMBRE_ESTADO: Record<EstadoEnRutaCxc, string> = {
  POR_COBRAR: 'Por cobrar',
  COBRADO: 'Cobrado',
  PAGADO_EN_TIENDA: 'Ya pagó en tienda',
  NO_COBRADO: 'No cobrado',
}

export function nombreEstadoEnRuta(estado: EstadoEnRutaCxc | null): string {
  return estado ? NOMBRE_ESTADO[estado] : ''
}

/** Más de cero y no más de lo que debe ahora. Vacío si el abono cabe. */
export function errorDelAbonoCxc(valor: string | null | undefined, saldo: number): string {
  const monto = montoCapturado(valor)
  if (monto === null) return 'Escribe cuánto abona.'
  if (monto <= 0) return 'El abono tiene que ser mayor que cero.'
  if (centavos(monto - saldo) > 0) return `No puede pasar de lo que debe: ${dinero(saldo)}.`
  return ''
}

/** La dirección congelada del pedido en un renglón: calle, colonia y ciudad. */
export function direccionEnLinea(pedido: Pick<PedidoCobranza, 'direccion'>): string {
  const d = pedido.direccion as Record<string, string | null> | null
  if (!d) return ''
  return [d.calle, d.colonia, d.ciudad].filter(Boolean).join(' · ')
}
