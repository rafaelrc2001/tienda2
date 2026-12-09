import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usarCuentasTransferencia } from './cuentasTransferencia'
import type { Bancarios } from '@/api/tipos'

const http = vi.hoisted(() => ({ get: vi.fn() }))

vi.mock('@/api/http', () => ({ http }))

const PRINCIPAL: Bancarios = {
  banco: 'BBVA',
  beneficiario: 'Rapidix SA',
  numeroCuenta: '0123456789',
  numeroTarjeta: '4152313300000001',
  clabe: '012180001234567891',
}

const SECUNDARIA: Bancarios = {
  banco: 'Banorte',
  beneficiario: 'Juan Pérez',
  numeroCuenta: '9876543210',
  numeroTarjeta: '5204160000000002',
  clabe: null,
}

const VACIA: Bancarios = {
  banco: null,
  beneficiario: null,
  numeroCuenta: null,
  numeroTarjeta: null,
  clabe: null,
}

describe('usarCuentasTransferencia', () => {
  beforeEach(() => {
    http.get.mockReset()
  })

  it('sin factura da la cuenta secundaria', async () => {
    http.get.mockResolvedValue({ datosBancarios: PRINCIPAL, datosBancariosSinFactura: SECUNDARIA })
    const cuentas = usarCuentasTransferencia()
    await cuentas.cargar()

    expect(http.get).toHaveBeenCalledWith('/configuracion')
    expect(cuentas.cuentaPara(false)).toEqual(SECUNDARIA)
  })

  it('con factura da la cuenta principal', async () => {
    http.get.mockResolvedValue({ datosBancarios: PRINCIPAL, datosBancariosSinFactura: SECUNDARIA })
    const cuentas = usarCuentasTransferencia()
    await cuentas.cargar()

    expect(cuentas.cuentaPara(true)).toEqual(PRINCIPAL)
  })

  it('una API sin cuenta secundaria usa la principal también sin factura', async () => {
    http.get.mockResolvedValue({ datosBancarios: PRINCIPAL })
    const cuentas = usarCuentasTransferencia()
    await cuentas.cargar()

    expect(cuentas.cuentaPara(false)).toEqual(PRINCIPAL)
  })

  it('una cuenta sin tarjeta ni CLABE no se da: no hay cómo pagarle', async () => {
    http.get.mockResolvedValue({ datosBancarios: VACIA, datosBancariosSinFactura: VACIA })
    const cuentas = usarCuentasTransferencia()
    await cuentas.cargar()

    expect(cuentas.cuentaPara(true)).toBeNull()
    expect(cuentas.cuentaPara(false)).toBeNull()
  })

  it('las cuentas se piden una sola vez', async () => {
    http.get.mockResolvedValue({ datosBancarios: PRINCIPAL, datosBancariosSinFactura: SECUNDARIA })
    const cuentas = usarCuentasTransferencia()
    await cuentas.cargar()
    await cuentas.cargar()

    expect(http.get).toHaveBeenCalledTimes(1)
  })

  it('si fallan no hay cuenta y la siguiente vez se reintenta', async () => {
    http.get.mockRejectedValueOnce(new Error('sin red'))
    const cuentas = usarCuentasTransferencia()
    await cuentas.cargar()
    expect(cuentas.cuentaPara(true)).toBeNull()

    http.get.mockResolvedValue({ datosBancarios: PRINCIPAL, datosBancariosSinFactura: SECUNDARIA })
    await cuentas.cargar()
    expect(cuentas.cuentaPara(true)).toEqual(PRINCIPAL)
  })
})
