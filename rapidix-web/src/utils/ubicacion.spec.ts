import { describe, expect, it } from 'vitest'
import { abreviarEstado, nombreUbicacion } from './ubicacion'

describe('abreviarEstado', () => {
  it('abrevia con o sin acentos y mayúsculas', () => {
    expect(abreviarEstado('Nuevo León')).toBe('NL')
    expect(abreviarEstado('NUEVO LEON')).toBe('NL')
    expect(abreviarEstado('  tabasco ')).toBe('TAB')
  })

  it('reconoce los nombres oficiales largos de OpenStreetMap', () => {
    expect(abreviarEstado('Veracruz de Ignacio de la Llave')).toBe('VER')
    expect(abreviarEstado('Coahuila de Zaragoza')).toBe('COAH')
    expect(abreviarEstado('Michoacán de Ocampo')).toBe('MICH')
  })

  it('no confunde Baja California con Baja California Sur', () => {
    expect(abreviarEstado('Baja California')).toBe('BC')
    expect(abreviarEstado('Baja California Sur')).toBe('BCS')
  })

  it('distingue Ciudad de México, Estado de México y México', () => {
    expect(abreviarEstado('Ciudad de México')).toBe('CDMX')
    expect(abreviarEstado('Estado de México')).toBe('EDOMEX')
    expect(abreviarEstado('México')).toBe('EDOMEX')
  })

  it('devuelve null para lo que no es un estado de México', () => {
    expect(abreviarEstado('Texas')).toBeNull()
    expect(abreviarEstado('Nuevo')).toBeNull()
  })
})

describe('nombreUbicacion', () => {
  it('junta ciudad y estado abreviado', () => {
    expect(nombreUbicacion({ ciudad: 'Monterrey', estado: 'Nuevo León' })).toBe('Monterrey, NL')
  })

  it('deja el estado completo si no lo conoce', () => {
    expect(nombreUbicacion({ ciudad: 'Houston', estado: 'Texas' })).toBe('Houston, Texas')
  })

  it('enseña lo que haya cuando falta uno de los dos', () => {
    expect(nombreUbicacion({ ciudad: 'Villahermosa', estado: null })).toBe('Villahermosa')
    expect(nombreUbicacion({ ciudad: '  ', estado: 'Tabasco' })).toBe('Tabasco')
  })

  it('no repite cuando la ciudad se llama como el estado', () => {
    expect(nombreUbicacion({ ciudad: 'Ciudad de México', estado: 'Ciudad de México' })).toBe(
      'Ciudad de México',
    )
    expect(nombreUbicacion({ ciudad: 'Campeche', estado: 'Campeche' })).toBe('Campeche')
  })

  it('devuelve null si no hay nada', () => {
    expect(nombreUbicacion({})).toBeNull()
    expect(nombreUbicacion({ ciudad: '', estado: ' ' })).toBeNull()
  })
})
