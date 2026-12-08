import { describe, expect, it } from 'vitest'
import { direccionEnLinea, errorDelAbonoCxc, nombreEstadoEnRuta } from './cobranza'

describe('errorDelAbonoCxc', () => {
  it('acepta un abono parcial', () => {
    expect(errorDelAbonoCxc('40', 100)).toBe('')
  })

  it('acepta un abono igual al saldo', () => {
    expect(errorDelAbonoCxc('100', 100)).toBe('')
  })

  it('rechaza un abono mayor al saldo', () => {
    expect(errorDelAbonoCxc('100.01', 100)).toContain('No puede pasar')
  })

  it('rechaza cero, negativo y vacío', () => {
    expect(errorDelAbonoCxc('0', 100)).toContain('mayor que cero')
    expect(errorDelAbonoCxc('-5', 100)).toContain('mayor que cero')
    expect(errorDelAbonoCxc('', 100)).toContain('Escribe')
  })
})

describe('nombreEstadoEnRuta', () => {
  it('dice que ya pagó en tienda', () => {
    expect(nombreEstadoEnRuta('PAGADO_EN_TIENDA')).toBe('Ya pagó en tienda')
  })

  it('sin estado no dice nada', () => {
    expect(nombreEstadoEnRuta(null)).toBe('')
  })
})

describe('direccionEnLinea', () => {
  it('junta calle, colonia y ciudad sin huecos', () => {
    expect(
      direccionEnLinea({ direccion: { calle: 'Hidalgo 4', colonia: null, ciudad: 'León' } }),
    ).toBe('Hidalgo 4 · León')
  })

  it('sin dirección no dice nada', () => {
    expect(direccionEnLinea({ direccion: null })).toBe('')
  })
})
