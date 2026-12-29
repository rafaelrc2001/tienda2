import { dinero } from '@/utils/formato'
import type {
  BaseCalculo,
  EstadoAsociado,
  EstadoAutorizacion,
  EstadoOrden,
  GananciaAsociado,
  TipoGanancia,
  UnidadCalculo,
} from '@/api/tipos'

/** Cómo se lee cada base de cálculo de un porcentaje. */
export const BASES: Record<BaseCalculo, string> = {
  IMPORTE_OPERACION: 'Importe de la operación',
  PRECIO_VENTA: 'Precio de venta',
  COSTO_BASE: 'Costo base',
  IMPORTE_DEPOSITADO: 'Importe depositado',
}

export const UNIDADES: Record<UnidadCalculo, string> = {
  OPERACION: 'Por operación',
  UNIDAD_ENTREGADA: 'Por unidad entregada',
  PEDIDO: 'Por pedido',
  ENTREGA_COMPLETADA: 'Por entrega completada',
  TRAMITE: 'Por trámite',
}

/** «3%» o «$15.00». */
export function textoValor(tipo: TipoGanancia, valor: number): string {
  return tipo === 'PORCENTAJE' ? `${valor}%` : dinero(valor)
}

/** Sobre qué se paga: la base si es porcentaje, la unidad si es monto fijo. */
export function textoSobre(ganancia: Pick<GananciaAsociado, 'tipo' | 'base' | 'unidad'>): string {
  return ganancia.tipo === 'PORCENTAJE' && ganancia.base
    ? `del ${BASES[ganancia.base].toLowerCase()}`
    : UNIDADES[ganancia.unidad].toLowerCase()
}

/** Modelo en el que la mercancía es del asociado (spec 05, 9.1). */
export const VENTA_PROPIA = 'VENTA_PROPIA'

/** Lo que deja un producto. Quien vende lo suyo no gana un monto: conserva su venta. */
export function textoGanancia(g: GananciaAsociado): { valor: string; detalle: string } {
  const c = g.comisionPlataforma
  const comision = c && `menos ${textoValor(c.tipo, c.valor)} de comisión`
  return g.modelo === VENTA_PROPIA
    ? { valor: 'La venta', detalle: comision ?? '' }
    : {
        valor: textoValor(g.tipo, g.valor),
        detalle: [textoSobre(g), comision].filter(Boolean).join(', '),
      }
}

export const ESTADOS: Record<EstadoAsociado, string> = {
  BORRADOR: 'En registro',
  PENDIENTE: 'Por autorizar',
  ACTIVO: 'Activo',
  SUSPENDIDO: 'Suspendido',
  RECHAZADO: 'Devuelto',
}

export const ESTADOS_ORDEN: Record<EstadoOrden, string> = {
  NUEVA: 'Nueva',
  DISPONIBLE: 'Disponible para aceptar',
  ACEPTADA: 'Aceptada',
  EN_PROCESO: 'En proceso',
  POR_VALIDAR: 'Por validar',
  COMPLETADA: 'Completada',
  CANCELADA: 'Cancelada',
  RECHAZADA: 'Rechazada',
  VENCIDA: 'Vencida',
}

export const AUTORIZACION: Record<EstadoAutorizacion, string> = {
  PENDIENTE: 'Por autorizar',
  AUTORIZADO: 'Autorizado',
  RECHAZADO: 'No autorizado',
}
