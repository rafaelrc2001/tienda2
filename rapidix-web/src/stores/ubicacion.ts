import { defineStore } from 'pinia'
import { ref } from 'vue'
import { http } from '@/api/http'
import type { Perfil } from '@/api/tipos'
import { lugarDe } from '@/utils/geocodificacion'
import { nombreUbicacion } from '@/utils/ubicacion'

/**
 * La ciudad del cliente que se enseña en la barra de las pantallas de servicio
 * («Monterrey, NL»).
 *
 * De dónde sale, en este orden:
 * 1. El GPS del teléfono, pero solo si el cliente ya dio el permiso: abrir una
 *    pantalla no debe sacar la ventana de «¿Permitir ubicación?».
 * 2. La ciudad de la dirección de su perfil; si no la escribió pero dejó el
 *    pin, la ciudad de ese pin.
 * 3. Nada: la barra ofrece «Activar ubicación».
 * Tocar la ubicación pide el GPS (y el permiso si hace falta) y la cambia.
 *
 * Vive en un store para que las cuatro pantallas compartan una sola consulta
 * por sesión: Nominatim pide no pasar de una por segundo. Solo en memoria, no
 * en `localStorage`: el cliente puede moverse de ciudad entre una visita y otra.
 */
type Fuente = 'gps' | 'perfil'

/** Una posición de hace unos minutos sirve: la ciudad no cambia tan rápido. */
const ANTIGUEDAD_GPS_MS = 5 * 60 * 1000
const TIEMPO_LIMITE_GPS_MS = 10000

export const useUbicacionStore = defineStore('ubicacion', () => {
  const texto = ref<string | null>(null)
  const fuente = ref<Fuente | null>(null)
  const buscando = ref(false)
  /** Por qué falló el último «tocar para ubicar»; se enseña como `title` y aviso. */
  const error = ref<string | null>(null)

  let inicio: Promise<void> | null = null
  /** Sube al cerrar sesión: lo que llegue de antes ya no es de este cliente. */
  let generacion = 0

  /** Arranca una sola vez por sesión, la llame quien la llame. */
  function cargar(): Promise<void> {
    inicio ??= (async () => {
      const mia = generacion
      if ((await permisoConcedido()) && (await desdeGps(mia))) return
      await desdePerfil(mia)
    })()
    return inicio
  }

  /** El cliente tocó la ubicación: se pregunta al GPS aunque haya que pedir permiso. */
  async function usarGps(): Promise<void> {
    if (buscando.value) return
    error.value = null
    const mia = generacion
    const ok = await desdeGps(mia)
    // Si el GPS no sirvió pero no había nada, al menos la del perfil.
    if (!ok && mia === generacion && !texto.value) await desdePerfil(mia)
  }

  async function desdeGps(mia: number): Promise<boolean> {
    // Sin soporte o en una página sin HTTPS (el navegador lo apaga ahí).
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      if (mia === generacion) error.value = 'Tu navegador no comparte la ubicación.'
      return false
    }
    buscando.value = true
    try {
      const posicion = await new Promise<GeolocationPosition>((resolver, rechazar) =>
        navigator.geolocation.getCurrentPosition(resolver, rechazar, {
          enableHighAccuracy: false,
          maximumAge: ANTIGUEDAD_GPS_MS,
          timeout: TIEMPO_LIMITE_GPS_MS,
        }),
      )
      const nombre = await nombreDe(posicion.coords.latitude, posicion.coords.longitude)
      if (mia !== generacion) return false
      if (!nombre) {
        error.value = 'No pudimos saber en qué ciudad estás.'
        return false
      }
      texto.value = nombre
      fuente.value = 'gps'
      return true
    } catch (fallo) {
      if (mia === generacion) error.value = mensajeDeFallo(fallo)
      return false
    } finally {
      if (mia === generacion) buscando.value = false
    }
  }

  async function desdePerfil(mia: number): Promise<void> {
    try {
      const { direccion } = await http.get<Perfil>('/perfil')
      let nombre = nombreUbicacion(direccion)
      if (!nombre && direccion.lat !== null && direccion.lng !== null) {
        nombre = await nombreDe(direccion.lat, direccion.lng)
      }
      // No pisa una del GPS que haya llegado mientras tanto: esa es la de ahora.
      if (mia !== generacion || !nombre || fuente.value === 'gps') return
      texto.value = nombre
      fuente.value = 'perfil'
    } catch {
      // Sin perfil (personal del negocio, red caída): la barra ofrece activar la ubicación.
    }
  }

  /** La ciudad de unas coordenadas, o `null` si Nominatim no responde o no la sabe. */
  async function nombreDe(lat: number, lng: number): Promise<string | null> {
    try {
      return nombreUbicacion(await lugarDe(lat, lng))
    } catch {
      return null
    }
  }

  /** Al cerrar sesión: la ubicación es de quien se acaba de ir. */
  function olvidar(): void {
    generacion++
    inicio = null
    texto.value = null
    fuente.value = null
    buscando.value = false
    error.value = null
  }

  return { texto, fuente, buscando, error, cargar, usarGps, olvidar }
})

/**
 * Si el permiso ya está dado. Safari de iPhone tiene `permissions.query` desde
 * iOS 16; donde no exista o falle se toma como «no dado» y se usa el perfil.
 */
async function permisoConcedido(): Promise<boolean> {
  try {
    const estado = await navigator.permissions?.query({ name: 'geolocation' })
    return estado?.state === 'granted'
  } catch {
    return false
  }
}

function mensajeDeFallo(fallo: unknown): string {
  // `GeolocationPositionError` no existe en todos los navegadores: se mira el código.
  const codigo = (fallo as { code?: number } | null)?.code
  if (codigo === 1) return 'Activa el permiso de ubicación en tu navegador.'
  if (codigo === 3) return 'Tu teléfono tardó en ubicarte. Toca para intentar de nuevo.'
  if (codigo === 2) return 'Tu teléfono no pudo ubicarte. Revisa que el GPS esté prendido.'
  return 'No pudimos saber en qué ciudad estás.'
}
