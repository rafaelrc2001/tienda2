import { dinero } from '@/utils/formato'
import type {
  EstadoCuentaAsociado,
  EstadoFondeo,
  EstadoLiquidacion,
  EtiquetaMovimiento,
  PeriodoCuenta,
} from '@/api/tipos'

/** Cómo se cuenta la cuenta corriente, sin términos contables (spec 05, 11). */

/** El saldo dicho en una frase: al asociado o, en el panel, sobre él. */
export function textoSaldo(saldo: number, panel = false): string {
  if (saldo > 0) return `La plataforma ${panel ? 'le' : 'te'} debe ${dinero(saldo)}`
  if (saldo < 0) return `${panel ? 'Debe' : 'Debes'} ${dinero(-saldo)} a la plataforma`
  return panel ? 'Cuenta equilibrada' : 'Tu cuenta está equilibrada'
}

/** Con su signo siempre: `+$30.00` o `-$25.00`. */
export function conSigno(monto: number): string {
  // `|| 0`: un cero en contra es `-0` y saldría «-$0.00».
  return monto > 0 ? `+${dinero(monto)}` : dinero(monto || 0)
}

export const PERIODOS: Record<PeriodoCuenta, string> = {
  mes: 'Este mes',
  'mes-pasado': 'Mes pasado',
  '7-dias': 'Últimos 7 días',
  todo: 'Desde el inicio',
}

export const ESTADOS_CUENTA: Record<EstadoCuentaAsociado, string> = {
  NORMAL: 'Normal',
  ADVERTENCIA: 'Advertencia',
  RIESGO_ALTO: 'Riesgo alto',
  BLOQUEO: 'Límite alcanzado',
}

/** Los estados de una liquidación, con los nombres del documento (13). */
export const ESTADOS_LIQUIDACION: Record<EstadoLiquidacion, string> = {
  SOLICITADA: 'Solicitada',
  EN_REVISION: 'En revisión',
  APROBADA: 'Aprobada',
  EN_PROCESO: 'En proceso de pago',
  PAGADA: 'Pagada',
  RECHAZADA: 'Rechazada',
}

export const ESTADOS_FONDEO: Record<EstadoFondeo, string> = {
  SOLICITADO: 'Por validar',
  VALIDADO: 'Validado',
  RECHAZADO: 'Rechazado',
  REVERTIDO: 'Corregido',
}

export const ETIQUETAS: Record<EtiquetaMovimiento, string> = {
  GANANCIA: 'Ganancia',
  FONDEO: 'Depósito',
  BONIFICACION: 'Bonificación',
  COMISION: 'Comisión',
  PAGO_PRODUCTO: 'Pago de producto',
  COBRO_CLIENTE: 'Cobro al cliente por cuenta de la plataforma',
  COSTO_SERVICIO: 'Costo de servicio',
  AJUSTE: 'Ajuste',
  LIQUIDACION: 'Liquidación',
  REVERSION: 'Corrección',
}
