import { describe, expect, it } from 'vitest'
import {
  HORARIOS,
  diaCorto,
  diasDeEntrega,
  esCategoriaAlimentos,
  folioAlimentos,
  mensajeDeAlimentos,
  yaPaso,
} from './alimentos'

it('reconoce la categoría sin importar mayúsculas ni espacios', () => {
  expect(esCategoriaAlimentos(' alimentos  PREPARADOS ')).toBe(true)
  expect(esCategoriaAlimentos('Alimentos')).toBe(false)
})

describe('horarios de entrega', () => {
  it('van de 7 AM a 4 PM cada media hora', () => {
    expect(HORARIOS).toHaveLength(18)
    expect(HORARIOS[0]?.etiqueta).toBe('7:00 – 7:30 AM')
    expect(HORARIOS[10]?.etiqueta).toBe('12:00 – 12:30 PM')
    expect(HORARIOS.at(-1)?.etiqueta).toBe('3:30 – 4:00 PM')
  })

  it('descarta los rangos de hoy que ya empezaron', () => {
    const ahora = new Date(2026, 11, 17, 13, 30)
    expect(HORARIOS.filter((h) => !yaPaso(h, ahora))[0]?.etiqueta).toBe('2:00 – 2:30 PM')
  })

  it('con tiempo de preparación empiezan cuando el platillo ya está listo', () => {
    const ahora = new Date(2026, 11, 17, 13, 10)
    // Listo a las 13:55: el rango de las 2:00 es el primero que da tiempo.
    expect(HORARIOS.filter((h) => !yaPaso(h, ahora, 45))[0]?.etiqueta).toBe('2:00 – 2:30 PM')
    // Listo justo a las 14:30: ese rango ya sirve.
    expect(HORARIOS.filter((h) => !yaPaso(h, ahora, 80))[0]?.etiqueta).toBe('2:30 – 3:00 PM')
  })
})

describe('días de entrega', () => {
  it('son siete y empiezan hoy', () => {
    const dias = diasDeEntrega(new Date(2026, 11, 17, 9, 0))
    expect(dias).toHaveLength(7)
    expect(dias[0]).toEqual({ clave: '2026-12-17', etiqueta: 'Jue 17', esHoy: true })
  })

  it('empiezan mañana cuando hoy ya no hay horario, también al cambiar de mes', () => {
    const dias = diasDeEntrega(new Date(2026, 11, 31, 20, 0))
    expect(dias[0]).toEqual({ clave: '2027-01-01', etiqueta: 'Vie 1', esHoy: false })
  })
})

it('el mensaje lleva cada día, el punto exacto y el total', () => {
  const [jueves, viernes] = diasDeEntrega(new Date(2026, 11, 17, 9, 0))
  const linea = { id: 'a', nombre: 'Bistec', imagen: null, cantidad: 2, importe: 190 }
  const mensaje = mensajeDeAlimentos({
    cliente: 'Ana',
    comanda: [
      { dia: jueves!, lineas: [linea] },
      { dia: viernes!, lineas: [{ ...linea, nombre: 'Ensalada', cantidad: 1, importe: 70 }] },
    ],
    total: 260,
    direccion: 'Av. Principal 123',
    punto: { lat: 18.1, lng: -94.4 },
    referencia: ' Portón verde,\njunto a la farmacia ',
    recibe: ' Luis ',
    horario: '1:30 – 2:00 PM',
  })
  expect(mensaje).toContain(
    '-94.400000\nReferencia: Portón verde, junto a la farmacia\nRecibe: Luis\nHorario:',
  )
  expect(mensaje).toContain('*Jue 17* (17/12/2026)\n2 × Bistec = $190.00')
  expect(mensaje).toContain('*Vie 18* (18/12/2026)\n1 × Ensalada = $70.00')
  expect(mensaje).not.toContain('Instrucciones')
  expect(mensaje).not.toContain('Pedido A-')
  expect(mensaje).toContain('https://maps.google.com/?q=18.100000,-94.400000')
  expect(mensaje).toContain('Horario: 1:30 – 2:00 PM')
  expect(mensaje).toContain('*Total: $260.00 MXN*')
})

it('las instrucciones especiales van bajo su platillo, en un renglón', () => {
  const [jueves] = diasDeEntrega(new Date(2026, 11, 17, 9, 0))
  const mensaje = mensajeDeAlimentos({
    folio: 12,
    comanda: [
      {
        dia: jueves!,
        lineas: [
          {
            id: 'a',
            nombre: 'Bistec',
            imagen: null,
            cantidad: 1,
            importe: 95,
            nota: ' sin\ncebolla ',
          },
          { id: 'b', nombre: 'Agua', imagen: null, cantidad: 1, importe: 20, nota: '   ' },
        ],
      },
    ],
    total: 115,
    direccion: 'Av. Principal 123',
    punto: null,
    horario: '1:30 – 2:00 PM',
  })
  expect(mensaje).toContain(
    '1 × Bistec = $95.00\n   Instrucciones: sin cebolla\n1 × Agua = $20.00\n',
  )
  // El folio con que quedó guardado va arriba.
  expect(mensaje).toMatch(/^Hola, quiero pedir alimentos preparados:\n\*Pedido A-12\*\n/)
  // Sin referencia ni quién recibe, esos renglones no salen.
  expect(mensaje).not.toContain('Referencia')
  expect(mensaje).not.toContain('Recibe')
})

it('el folio y el día de una entrega como se leen en Operaciones', () => {
  expect(folioAlimentos(12)).toBe('A-12')
  expect(diaCorto('2026-12-19')).toBe('Sáb 19/12')
  expect(diaCorto('2027-01-04')).toBe('Lun 04/01')
})
