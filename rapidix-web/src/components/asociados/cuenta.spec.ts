import { describe, expect, it } from 'vitest'
import { uuid } from '@/utils/uuid'
import { conSigno, textoSaldo } from './cuenta'

describe('textoSaldo', () => {
  it('dice quién le debe a quién, como en el documento', () => {
    expect(textoSaldo(450)).toBe('La plataforma te debe $450.00')
    expect(textoSaldo(-200)).toBe('Debes $200.00 a la plataforma')
    expect(textoSaldo(0)).toBe('Tu cuenta está equilibrada')
  })

  it('en el panel habla del asociado', () => {
    expect(textoSaldo(450, true)).toBe('La plataforma le debe $450.00')
    expect(textoSaldo(-200, true)).toBe('Debe $200.00 a la plataforma')
    expect(textoSaldo(0, true)).toBe('Cuenta equilibrada')
  })
})

it('conSigno', () => {
  expect([conSigno(30), conSigno(-25), conSigno(-0)]).toEqual(['+$30.00', '-$25.00', '$0.00'])
})

it('uuid da un v4 distinto cada vez', () => {
  const [a, b] = [uuid(), uuid()]
  expect(a).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
  expect(a).not.toBe(b)
})
