import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import DetalleTurnoPdv from './DetalleTurnoPdv.vue'
import { seccionesAbiertas } from './seccionesDelTurno'
import type { Pedido, TurnoPdvConPedidos } from '@/api/tipos'

const http = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('@/api/http', () => ({ http, ErrorApi: class extends Error {} }))

/** Un turno cortado que Finanzas todavía no acepta: en Finanzas tendría el botón. */
function turnoPorAceptar(): TurnoPdvConPedidos {
  return {
    id: 't1',
    folio: 'TUR000014',
    tienda: { id: 'tienda1', nombre: 'Hidalgo' },
    cajero: 'PDV',
    abiertoEn: '2026-12-02T21:00:00.000Z',
    cerradoEn: '2026-12-02T21:25:00.000Z',
    totales: {
      pedidos: 1,
      cobrados: 1,
      porEntregar: 0,
      aDomicilio: 0,
      cancelados: 0,
      ventas: 145,
      efectivo: 145,
      transferencia: 0,
      billetera: 0,
      aCredito: 0,
      credito: 0,
      vendidos: 1,
      totalVendido: 145,
    },
    efectivoDeclarado: 145,
    diferencia: 0,
    notas: null,
    corte: {
      estado: 'LIQUIDADO',
      efectivoRecibido: null,
      recibidoEn: null,
      recibidoPorNombre: null,
      saldoPendiente: 0,
      dineroPorAceptar: 145,
      abonos: [],
    },
    pedidos: [
      {
        id: 'p1',
        folio: 'ORD000137',
        creadoEn: '2026-12-02T21:21:00.000Z',
        clienteNombre: 'X Público en General',
        estado: 'ENTREGADO',
        total: 145,
        pago: { metodo: 'EFECTIVO', estado: 'PAGADO' },
      } as unknown as Pedido,
    ],
    productosEntregados: [],
    productosVendidos: [
      { productoId: 'a', nombre: 'Tortilla', unidad: 'kg', cantidad: 5, importe: 100 },
      { productoId: 'b', nombre: 'Totopos', unidad: 'pz', cantidad: 2, importe: 45 },
    ],
    corregibles: [],
  } as TurnoPdvConPedidos
}

async function montar() {
  const vista = mount(DetalleTurnoPdv, { props: { turnoId: 't1' } })
  await flushPromises()
  return vista
}

/** Los títulos de los desplegables, en su orden. */
function titulos(vista: Awaited<ReturnType<typeof montar>>) {
  return vista.findAll('.titulo-plegable')
}

describe('DetalleTurnoPdv', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    seccionesAbiertas.clear()
    http.get.mockResolvedValue(turnoPorAceptar())
  })

  it('lee el turno del PDV, no el de Finanzas', async () => {
    await montar()
    expect(http.get).toHaveBeenCalledWith('/admin/pdv/turnos/t1')
  })

  it('las tres secciones van en orden y nacen cerradas', async () => {
    const vista = await montar()
    expect(titulos(vista).map((t) => t.text())).toEqual([
      'Pedidos del turno (1)',
      'Productos vendidos',
      'Ingresos del turno',
    ])
    for (const titulo of titulos(vista)) {
      expect(titulo.attributes('aria-expanded')).toBe('false')
    }
    expect(vista.find('table').exists()).toBe(false)
  })

  it('no ofrece aceptar dinero aunque el corte tenga dinero por aceptar', async () => {
    const vista = await montar()
    for (const titulo of titulos(vista)) await titulo.trigger('click')

    expect(vista.text()).toContain('Contó el cajero')
    expect(vista.text()).not.toMatch(/aceptar dinero/i)
    // Los únicos botones son «← Turnos» y los títulos de los desplegables.
    expect(vista.findAll('button').map((b) => b.text())).toEqual([
      '← Turnos',
      'Pedidos del turno (1)',
      'Productos vendidos',
      'Ingresos del turno',
    ])
    expect(http.post).not.toHaveBeenCalled()
  })

  it('la tabla de pedidos va sin la columna Estatus', async () => {
    const vista = await montar()
    await titulos(vista)[0].trigger('click')
    const encabezados = vista.findAll('th').map((th) => th.text())
    expect(encabezados).toEqual(['Pedido', 'Fecha', 'Cliente', 'Pago', 'Total'])
  })

  it('pinta los productos vendidos en el orden de la API', async () => {
    const vista = await montar()
    await titulos(vista)[1].trigger('click')
    const filas = vista.findAll('tbody tr').map((tr) => tr.text())
    expect(filas).toEqual(['Tortilla5 kg', 'Totopos2 pz'])
  })

  it('al volver a abrir un turno, los desplegables siguen como se dejaron', async () => {
    const primera = await montar()
    await titulos(primera)[1].trigger('click')
    primera.unmount()

    const segunda = await montar()
    expect(titulos(segunda).map((t) => t.attributes('aria-expanded'))).toEqual([
      'false',
      'true',
      'false',
    ])
  })
})
