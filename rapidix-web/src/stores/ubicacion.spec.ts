import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * De dónde sale la ciudad de la barra y qué pasa cuando algo falla. La red
 * (perfil y Nominatim) y el GPS del navegador se simulan.
 */
const get = vi.fn()
const lugarDe = vi.fn()

vi.mock('@/api/http', () => ({ http: { get: (...args: unknown[]) => get(...args) } }))
vi.mock('@/utils/geocodificacion', () => ({
  lugarDe: (...args: unknown[]) => lugarDe(...args),
}))

import { useUbicacionStore } from './ubicacion'

type Exito = (posicion: { coords: { latitude: number; longitude: number } }) => void
type Fallo = (error: { code: number }) => void

/** Cómo responde el GPS: con coordenadas o con un código de error. */
let gps: { lat: number; lng: number } | { code: number } = { lat: 25.67, lng: -100.31 }
let permiso: 'granted' | 'prompt' | 'denied' = 'prompt'

function perfilCon(direccion: Record<string, unknown>) {
  return {
    direccion: { ciudad: null, estado: null, lat: null, lng: null, ...direccion },
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  get.mockReset()
  lugarDe.mockReset()
  gps = { lat: 25.67, lng: -100.31 }
  permiso = 'prompt'
  vi.stubGlobal('navigator', {
    geolocation: {
      getCurrentPosition: (exito: Exito, fallo: Fallo) => {
        if ('code' in gps) fallo(gps)
        else exito({ coords: { latitude: gps.lat, longitude: gps.lng } })
      },
    },
    permissions: { query: async () => ({ state: permiso }) },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ubicación · al abrir la pantalla', () => {
  it('sin permiso dado usa la ciudad del perfil y no pregunta al GPS', async () => {
    const pedirGps = vi.spyOn(navigator.geolocation, 'getCurrentPosition')
    get.mockResolvedValue(perfilCon({ ciudad: 'Villahermosa', estado: 'Tabasco' }))

    const ubicacion = useUbicacionStore()
    await ubicacion.cargar()

    expect(ubicacion.texto).toBe('Villahermosa, TAB')
    expect(ubicacion.fuente).toBe('perfil')
    expect(pedirGps).not.toHaveBeenCalled()
  })

  it('con permiso dado usa el GPS', async () => {
    permiso = 'granted'
    lugarDe.mockResolvedValue({ ciudad: 'Monterrey', estado: 'Nuevo León' })

    const ubicacion = useUbicacionStore()
    await ubicacion.cargar()

    expect(ubicacion.texto).toBe('Monterrey, NL')
    expect(ubicacion.fuente).toBe('gps')
    expect(get).not.toHaveBeenCalled()
  })

  it('si el GPS falla aunque haya permiso, cae al perfil', async () => {
    permiso = 'granted'
    gps = { code: 3 }
    get.mockResolvedValue(perfilCon({ ciudad: 'Villahermosa', estado: 'Tabasco' }))

    const ubicacion = useUbicacionStore()
    await ubicacion.cargar()

    expect(ubicacion.texto).toBe('Villahermosa, TAB')
  })

  it('si Nominatim no contesta para el GPS, cae al perfil', async () => {
    permiso = 'granted'
    lugarDe.mockRejectedValue(new Error('sin red'))
    get.mockResolvedValue(perfilCon({ ciudad: 'Villahermosa', estado: 'Tabasco' }))

    const ubicacion = useUbicacionStore()
    await ubicacion.cargar()

    expect(ubicacion.texto).toBe('Villahermosa, TAB')
  })

  it('perfil sin ciudad pero con pin: la ciudad de ese pin', async () => {
    get.mockResolvedValue(perfilCon({ lat: 18, lng: -92.9 }))
    lugarDe.mockResolvedValue({ ciudad: 'Villahermosa', estado: 'Tabasco' })

    const ubicacion = useUbicacionStore()
    await ubicacion.cargar()

    expect(lugarDe).toHaveBeenCalledWith(18, -92.9)
    expect(ubicacion.texto).toBe('Villahermosa, TAB')
  })

  it('sin nada que usar deja la ubicación vacía, sin error', async () => {
    get.mockResolvedValue(perfilCon({}))

    const ubicacion = useUbicacionStore()
    await ubicacion.cargar()

    expect(ubicacion.texto).toBeNull()
    expect(ubicacion.buscando).toBe(false)
  })

  it('si el perfil falla tampoco revienta', async () => {
    get.mockRejectedValue(new Error('403'))

    const ubicacion = useUbicacionStore()
    await expect(ubicacion.cargar()).resolves.toBeUndefined()
    expect(ubicacion.texto).toBeNull()
  })

  it('carga una sola vez aunque la pidan varias pantallas', async () => {
    get.mockResolvedValue(perfilCon({ ciudad: 'Villahermosa', estado: 'Tabasco' }))

    const ubicacion = useUbicacionStore()
    await Promise.all([ubicacion.cargar(), ubicacion.cargar()])
    await ubicacion.cargar()

    expect(get).toHaveBeenCalledTimes(1)
  })
})

describe('ubicación · al tocarla', () => {
  it('pide el GPS y cambia la del perfil por la de ahora', async () => {
    get.mockResolvedValue(perfilCon({ ciudad: 'Villahermosa', estado: 'Tabasco' }))
    lugarDe.mockResolvedValue({ ciudad: 'Monterrey', estado: 'Nuevo León' })

    const ubicacion = useUbicacionStore()
    await ubicacion.cargar()
    await ubicacion.usarGps()

    expect(ubicacion.texto).toBe('Monterrey, NL')
    expect(ubicacion.fuente).toBe('gps')
    expect(ubicacion.error).toBeNull()
  })

  it('permiso negado: conserva la ciudad que había y explica qué hacer', async () => {
    get.mockResolvedValue(perfilCon({ ciudad: 'Villahermosa', estado: 'Tabasco' }))
    gps = { code: 1 }

    const ubicacion = useUbicacionStore()
    await ubicacion.cargar()
    await ubicacion.usarGps()

    expect(ubicacion.texto).toBe('Villahermosa, TAB')
    expect(ubicacion.error).toMatch(/permiso/)
  })

  it('navegador sin GPS: lo dice', async () => {
    vi.stubGlobal('navigator', { permissions: { query: async () => ({ state: 'prompt' }) } })
    get.mockResolvedValue(perfilCon({}))

    const ubicacion = useUbicacionStore()
    await ubicacion.usarGps()

    expect(ubicacion.texto).toBeNull()
    expect(ubicacion.error).toMatch(/no comparte/)
  })
})

describe('ubicación · al cerrar sesión', () => {
  it('olvida la ciudad y descarta la respuesta que llegue tarde', async () => {
    let responder: (valor: unknown) => void = () => {}
    get.mockReturnValue(new Promise((r) => (responder = r)))

    const ubicacion = useUbicacionStore()
    const carga = ubicacion.cargar()
    await Promise.resolve()
    await Promise.resolve()
    ubicacion.olvidar()
    responder(perfilCon({ ciudad: 'Villahermosa', estado: 'Tabasco' }))
    await carga

    expect(ubicacion.texto).toBeNull()
  })

  it('el siguiente cliente vuelve a cargar la suya', async () => {
    get.mockResolvedValue(perfilCon({ ciudad: 'Villahermosa', estado: 'Tabasco' }))
    const ubicacion = useUbicacionStore()
    await ubicacion.cargar()
    ubicacion.olvidar()

    get.mockResolvedValue(perfilCon({ ciudad: 'Monterrey', estado: 'Nuevo León' }))
    await ubicacion.cargar()

    expect(ubicacion.texto).toBe('Monterrey, NL')
  })
})
