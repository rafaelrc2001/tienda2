import { describe, expect, it } from 'vitest'
import { textoGanancia, textoSobre, textoValor } from './etiquetas'

describe('etiquetas de ganancia', () => {
  it('distingue porcentaje de monto fijo', () => {
    expect(textoValor('PORCENTAJE', 3)).toBe('3%')
    expect(textoValor('MONTO', 3.5)).toBe('$3.50')
  })

  it('el porcentaje dice su base y el monto su unidad', () => {
    expect(textoSobre({ tipo: 'PORCENTAJE', base: 'PRECIO_VENTA', unidad: 'PEDIDO' })).toBe(
      'del precio de venta',
    )
    expect(textoSobre({ tipo: 'MONTO', base: null, unidad: 'UNIDAD_ENTREGADA' })).toBe(
      'por unidad entregada',
    )
  })

  it('quien vende lo suyo conserva su venta menos la comisión', () => {
    const base = { base: null, unidad: 'PEDIDO', tipo: 'MONTO' } as const
    const comisionPlataforma = { tipo: 'PORCENTAJE', valor: 5 } as const
    expect(
      textoGanancia({ ...base, valor: 0, modelo: 'VENTA_PROPIA', comisionPlataforma }),
    ).toEqual({ valor: 'La venta', detalle: 'menos 5% de comisión' })
    expect(
      textoGanancia({ ...base, valor: 40, modelo: 'REMUNERACION_PRODUCTO', comisionPlataforma }),
    ).toEqual({ valor: '$40.00', detalle: 'por pedido, menos 5% de comisión' })
  })
})
