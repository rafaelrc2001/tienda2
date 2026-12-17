<script setup lang="ts">
/**
 * Envíos y mandados: cotizador básico.
 *
 * El cliente escribe dónde se recoge y dónde se entrega, elige el tipo de
 * paquete y ve un total estimado: kilómetros × $15. «Cotizar y pedir envío»
 * abre WhatsApp con esos datos para que el negocio lo atienda a mano.
 *
 * Es un primer esbozo y no pasa por la API: no hay pedidos de envío en la base
 * todavía. Por eso el importe se dice «estimado» y lo confirma quien contesta
 * el WhatsApp. Cuando el servicio tenga reglas propias (tarifa por tipo,
 * mínimos, zonas) el cálculo debe mudarse al backend, como el del carrito.
 *
 * Las direcciones se ubican con Nominatim (OpenStreetMap) y la distancia es la
 * de manejo según OSRM; si ese servicio no responde se usa la línea recta, que
 * siempre sale y basta para una estimación.
 */
import { computed, defineAsyncComponent, ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { dinero } from '@/utils/formato'
import { enlaceAlNegocio } from '@/utils/whatsapp'
import iconoPin from '@/assets/servicios/alimentos/pin.png'
import iconoCasa from '@/assets/servicios/alimentos/casa.png'

/** Lo que cuesta cada kilómetro de recorrido. */
const PESOS_POR_KM = 15

const TIPOS = [
  { clave: 'sobre', icono: '✉️', etiqueta: 'Sobre / Documento' },
  { clave: 'chico', icono: '📦', etiqueta: 'Paquete chico (hasta 5 kg)' },
  { clave: 'compras', icono: '🛍️', etiqueta: 'Compras / Mandado' },
  { clave: 'camioneta', icono: '🚚', etiqueta: 'Camioneta / Especial' },
] as const

interface Punto {
  lat: number
  lon: number
}

interface Ruta {
  km: number
  minutos: number | null
  /** La distancia es en línea recta porque el servicio de rutas no respondió. */
  aproximada: boolean
}

/*
 * El mapa para elegir el destino es el mismo del perfil (Leaflet), cargado
 * aparte y solo al abrirlo. Si no llega, se esconde el botón y queda escribir.
 */
const mapaFallo = ref(false)
const MapaDireccion = defineAsyncComponent({
  loader: () => import('@/components/MapaDireccion.vue'),
  onError: (_error, _reintentar, rendirse) => {
    mapaFallo.value = true
    rendirse()
  },
})

const auth = useAuthStore()

const recogida = ref('')
const entrega = ref('')
const tipo = ref<(typeof TIPOS)[number]['clave']>('chico')

/** Un punto que salió de coordenadas (GPS o mapa) junto con el texto que se le puso. */
interface PuntoFijado {
  texto: string
  punto: Punto
}

/**
 * Recogida fijada con «mi ubicación actual» o en el mapa: así no se vuelve a
 * buscar un texto que salió de esas mismas coordenadas.
 */
const recogidaFija = ref<PuntoFijado | null>(null)
const ubicando = ref(false)

/** El destino que el cliente marcó en el mapa, con el texto que se le puso. */
const entregaMapa = ref<PuntoFijado | null>(null)
/** Se tocó el mapa del destino y aún no llega su dirección. */
const buscandoEntrega = ref(false)

type Campo = 'recogida' | 'entrega'

/** Qué campo tiene el mapa abierto. Solo uno a la vez: dos mapas no caben en el celular. */
const mapaPara = ref<Campo | null>(null)
/** Número de toque en el mapa: si toca otra vez antes de que llegue la dirección, gana el último. */
let toqueMapa = 0

function alternarMapa(campo: Campo): void {
  mapaPara.value = mapaPara.value === campo ? null : campo
}

const puntoRecogida = ref<Punto | null>(null)
const puntoEntrega = ref<Punto | null>(null)
const ruta = ref<Ruta | null>(null)
const calculando = ref(false)
const error = ref<string | null>(null)

/** Número de cálculo: si el cliente cambia algo a medio cálculo, gana el último. */
let peticion = 0

const total = computed<number | null>(() =>
  ruta.value ? Math.round(ruta.value.km * PESOS_POR_KM * 100) / 100 : null,
)

const nombreTipo = computed(() => TIPOS.find((t) => t.clave === tipo.value)?.etiqueta ?? '')

/**
 * El mapa de OpenStreetMap enmarca los dos puntos y marca el destino. Es un
 * iframe y no una librería de mapas: para un esbozo sobra.
 */
const urlMapa = computed<string | null>(() => {
  const a = puntoRecogida.value
  const b = puntoEntrega.value
  if (!a || !b) return null
  const margen = 0.008
  const caja = [
    Math.min(a.lon, b.lon) - margen,
    Math.min(a.lat, b.lat) - margen,
    Math.max(a.lon, b.lon) + margen,
    Math.max(a.lat, b.lat) + margen,
  ].join(',')
  return (
    'https://www.openstreetmap.org/export/embed.html' +
    `?bbox=${caja}&layer=mapnik&marker=${b.lat},${b.lon}`
  )
})

/**
 * Cada mapa abre en su punto si ya lo hay; si no, cerca del otro, que suele
 * estar en la misma zona.
 */
const centroMapa = computed<{ lat: number; lng: number } | null>(() => {
  const punto =
    mapaPara.value === 'recogida'
      ? (puntoRecogida.value ?? puntoEntrega.value)
      : (puntoRecogida.value ?? recogidaFija.value?.punto ?? null)
  return punto ? { lat: punto.lat, lng: punto.lon } : null
})

/** Enlace a WhatsApp con el pedido ya escrito. */
const enlaceWhatsapp = computed<string | null>(() => {
  if (!ruta.value || total.value === null) return null
  const lineas = [
    'Hola, quiero pedir un envío con Rapidix:',
    auth.usuario?.nombre ? `Cliente: ${auth.usuario.nombre}` : null,
    `Recoger en: ${recogida.value.trim()}`,
    `Entregar en: ${entrega.value.trim()}`,
    `Tipo: ${nombreTipo.value}`,
    `Distancia: ${ruta.value.km.toFixed(1)} km`,
    `Total estimado: ${dinero(total.value)} MXN`,
  ].filter((linea): linea is string => linea !== null)
  return enlaceAlNegocio(lineas.join('\n'))
})

async function usarUbicacionActual(): Promise<void> {
  if (!('geolocation' in navigator)) {
    error.value = 'Tu navegador no comparte la ubicación. Escribe la dirección.'
    return
  }
  ubicando.value = true
  error.value = null
  try {
    const posicion = await new Promise<GeolocationPosition>((resolver, rechazar) =>
      navigator.geolocation.getCurrentPosition(resolver, rechazar, {
        enableHighAccuracy: true,
        timeout: 15000,
      }),
    )
    const punto = { lat: posicion.coords.latitude, lon: posicion.coords.longitude }
    const texto = (await direccionDe(punto)) ?? 'Mi ubicación actual'
    recogidaFija.value = { texto, punto }
    recogida.value = texto
    await calcular()
  } catch {
    error.value = 'No pudimos obtener tu ubicación. Revisa el permiso o escribe la dirección.'
  } finally {
    ubicando.value = false
  }
}

/**
 * Ubica las dos direcciones y mide el recorrido. Corre cuando el cliente deja
 * un campo (evento `change`), no a cada tecla: Nominatim pide no pasar de una
 * consulta por segundo.
 */
async function calcular(): Promise<void> {
  const textoA = recogida.value.trim()
  const textoB = entrega.value.trim()
  ruta.value = null
  error.value = null
  if (!textoA || !textoB) return

  const mia = ++peticion
  calculando.value = true
  try {
    const a =
      recogidaFija.value?.texto === textoA
        ? recogidaFija.value.punto
        : await buscarDireccion(textoA)
    const b =
      entregaMapa.value?.texto === textoB ? entregaMapa.value.punto : await buscarDireccion(textoB)
    if (mia !== peticion) return
    puntoRecogida.value = a
    puntoEntrega.value = b
    if (!a || !b) {
      error.value = `No encontramos ${!a ? 'el punto de recogida' : 'el destino'}. Agrega colonia y ciudad.`
      return
    }
    const medida = await medirRuta(a, b)
    if (mia === peticion) ruta.value = medida
  } catch {
    if (mia === peticion) error.value = 'No pudimos calcular la distancia. Intenta de nuevo.'
  } finally {
    if (mia === peticion) calculando.value = false
  }
}

/**
 * El cliente tocó el mapa o soltó el pin: esas coordenadas son la recogida o el
 * destino, según qué mapa esté abierto. El campo se llena con la dirección que
 * les corresponde (o las coordenadas, si Nominatim no contesta) y no se vuelve
 * a buscar ese texto al calcular.
 */
async function elegirEnMapa(coordenadas: { lat: number; lng: number }): Promise<void> {
  const campo = mapaPara.value
  if (!campo) return
  const mio = ++toqueMapa
  const punto = { lat: coordenadas.lat, lon: coordenadas.lng }
  if (campo === 'recogida') puntoRecogida.value = punto
  else puntoEntrega.value = punto
  // La dirección anterior ya no es la del pin: el selector dice que se está buscando.
  buscandoEntrega.value = campo === 'entrega'
  const texto = (await direccionDe(punto)) ?? `${punto.lat.toFixed(5)}, ${punto.lon.toFixed(5)}`
  if (mio !== toqueMapa) return
  buscandoEntrega.value = false
  if (campo === 'recogida') {
    recogidaFija.value = { texto, punto }
    recogida.value = texto
  } else {
    entregaMapa.value = { texto, punto }
    entrega.value = texto
  }
  await calcular()
}

async function buscarDireccion(texto: string): Promise<Punto | null> {
  const url =
    'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=mx' +
    `&accept-language=es&q=${encodeURIComponent(texto)}`
  const respuesta = await fetch(url)
  if (!respuesta.ok) throw new Error('Nominatim')
  const resultados = (await respuesta.json()) as { lat: string; lon: string }[]
  const primero = resultados[0]
  return primero ? { lat: Number(primero.lat), lon: Number(primero.lon) } : null
}

async function direccionDe(punto: Punto): Promise<string | null> {
  try {
    const url =
      'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=es' +
      `&lat=${punto.lat}&lon=${punto.lon}`
    const respuesta = await fetch(url)
    if (!respuesta.ok) return null
    const datos = (await respuesta.json()) as { display_name?: string }
    // Las tres primeras partes (calle, número, colonia) bastan para el repartidor.
    return datos.display_name?.split(', ').slice(0, 3).join(', ') ?? null
  } catch {
    return null
  }
}

async function medirRuta(a: Punto, b: Punto): Promise<Ruta> {
  try {
    const url =
      'https://router.project-osrm.org/route/v1/driving/' +
      `${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`
    const respuesta = await fetch(url)
    if (!respuesta.ok) throw new Error('OSRM')
    const datos = (await respuesta.json()) as {
      routes?: { distance: number; duration: number }[]
    }
    const primera = datos.routes?.[0]
    if (!primera) throw new Error('OSRM sin ruta')
    return {
      km: redondearKm(primera.distance / 1000),
      minutos: Math.round(primera.duration / 60),
      aproximada: false,
    }
  } catch {
    return { km: redondearKm(lineaRecta(a, b)), minutos: null, aproximada: true }
  }
}

/** Se cobra sobre el kilómetro a un decimal, el mismo que se enseña y se manda. */
function redondearKm(km: number): number {
  return Math.max(0.1, Math.round(km * 10) / 10)
}

/** Distancia en kilómetros sobre la superficie de la Tierra (haversine). */
function lineaRecta(a: Punto, b: Punto): number {
  const rad = (grados: number) => (grados * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLon = rad(b.lon - a.lon)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}
</script>

<template>
  <div class="envios">
    <header class="encabezado">
      <h1 class="titulo">Cotizar envíos y mandaditos</h1>
      <p class="subtitulo">¿Qué enviamos hoy?</p>
    </header>

    <div class="form-block">
      <label class="form-label" for="envio-recogida">
        <span class="punto punto-a" aria-hidden="true" />Punto de recogida
      </label>
      <input
        id="envio-recogida"
        v-model="recogida"
        class="form-input"
        type="text"
        autocomplete="street-address"
        placeholder="Calle, número, colonia y ciudad"
        @change="calcular"
      />
      <!-- Las dos formas de fijar la recogida: el GPS de un toque o el pin en el mapa. -->
      <div class="acciones-punto">
        <button
          type="button"
          class="ubicacion-actual"
          :disabled="ubicando"
          @click="usarUbicacionActual"
        >
          📍 {{ ubicando ? 'Buscando tu ubicación…' : 'Usar mi ubicación actual' }}
        </button>
        <button
          v-if="!mapaFallo"
          type="button"
          class="ubicacion-actual"
          :aria-expanded="mapaPara === 'recogida'"
          @click="alternarMapa('recogida')"
        >
          🗺️ {{ mapaPara === 'recogida' ? 'Cerrar mapa' : 'Elegir en el mapa' }}
        </button>
      </div>
      <div v-if="mapaPara === 'recogida' && !mapaFallo" class="elegir-mapa">
        <MapaDireccion
          :lat="recogidaFija?.punto.lat ?? null"
          :lng="recogidaFija?.punto.lon ?? null"
          :centro="centroMapa"
          pista="Arrastra el marcador o toca el mapa donde pasamos a recoger."
          @mover="elegirEnMapa"
        />
      </div>

      <h2 class="donde"><img :src="iconoPin" alt="" />¿Dónde entregamos?</h2>
      <!-- Sin mapa (no cargó Leaflet) queda escribir la dirección. -->
      <input
        v-if="mapaFallo"
        v-model="entrega"
        class="form-input sin-margen"
        type="text"
        autocomplete="street-address"
        aria-label="Destino de entrega"
        placeholder="Calle, número, colonia y ciudad"
        @change="calcular"
      />
      <!-- El mismo selector de Alimentos Preparados: el destino se elige en el mapa. -->
      <template v-else>
        <button
          type="button"
          class="lugar"
          :aria-expanded="mapaPara === 'entrega'"
          @click="alternarMapa('entrega')"
        >
          <img :src="iconoCasa" alt="" />
          <span class="lugar-texto" :class="{ vacio: !entrega }">
            {{
              buscandoEntrega ? 'Buscando la dirección…' : entrega || 'Elige el lugar en el mapa'
            }}
          </span>
          <svg
            class="flecha"
            :class="{ abierta: mapaPara === 'entrega' }"
            viewBox="0 0 12 12"
            aria-hidden="true"
          >
            <path d="M4 2l4 4-4 4" />
          </svg>
        </button>
        <div v-if="mapaPara === 'entrega'" class="elegir-mapa">
          <MapaDireccion
            :lat="entregaMapa?.punto.lat ?? null"
            :lng="entregaMapa?.punto.lon ?? null"
            :centro="centroMapa"
            pista="Arrastra el marcador o toca el mapa donde entregamos."
            @mover="elegirEnMapa"
          />
          <button
            v-if="puntoEntrega"
            type="button"
            class="btn-secondary listo"
            @click="mapaPara = null"
          >
            Usar este lugar
          </button>
        </div>
      </template>
    </div>

    <h2 class="section-title"><span class="accent-bar" />Tipo de paquete o mandado</h2>
    <div class="tipos" role="radiogroup" aria-label="Tipo de paquete o mandado">
      <button
        v-for="opcion in TIPOS"
        :key="opcion.clave"
        type="button"
        role="radio"
        class="tipo"
        :class="{ activo: tipo === opcion.clave }"
        :aria-checked="tipo === opcion.clave"
        @click="tipo = opcion.clave"
      >
        <span class="tipo-icono" aria-hidden="true">{{ opcion.icono }}</span>
        <span class="tipo-etiqueta">{{ opcion.etiqueta }}</span>
      </button>
    </div>

    <div v-if="urlMapa && !mapaPara" class="mapa">
      <iframe :src="urlMapa" title="Mapa del recorrido" loading="lazy" />
    </div>

    <section class="resumen" aria-live="polite">
      <p v-if="calculando" class="resumen-nota">Calculando distancia…</p>
      <p v-else-if="error" class="resumen-error" role="alert">{{ error }}</p>
      <template v-else-if="ruta && total !== null">
        <p class="resumen-nota">
          Distancia: {{ ruta.km.toFixed(1) }} km
          <template v-if="ruta.minutos !== null"> · Tiempo est.: {{ ruta.minutos }} min</template>
          <template v-if="ruta.aproximada"> (en línea recta)</template>
        </p>
        <p class="resumen-total">
          <span>Total estimado</span>
          <strong>{{ dinero(total) }} MXN</strong>
        </p>
      </template>
      <p v-else class="resumen-nota">
        Escribe la recogida y el destino para ver el total estimado ({{ dinero(PESOS_POR_KM) }} por
        km).
      </p>

      <a
        v-if="enlaceWhatsapp"
        :href="enlaceWhatsapp"
        class="btn-primary pedir"
        target="_blank"
        rel="noopener"
      >
        Cotizar y pedir envío →
      </a>
      <button v-else type="button" class="btn-primary pedir" disabled>
        Cotizar y pedir envío →
      </button>
    </section>
  </div>
</template>

<style scoped>
.encabezado {
  margin: 16px 18px 12px;
}

.titulo {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 19px;
  color: var(--ink);
  margin: 0;
}

.subtitulo {
  font-size: 13px;
  color: var(--muted);
  margin: 2px 0 0;
}

.form-label {
  display: flex;
  align-items: center;
  gap: 6px;
}

.punto {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.punto-a {
  background: var(--sage);
}

/* 16px evita que Safari de iPhone haga zoom al enfocar el campo. */
.form-input {
  font-size: 16px;
}

.form-input.sin-margen {
  margin-bottom: 0;
}

.ubicacion-actual {
  display: block;
  margin: -4px 0 14px;
  padding: 0;
  background: none;
  border: none;
  font-family: var(--font-heading);
  font-weight: 600;
  font-size: 12.5px;
  color: var(--terracotta-dark);
  cursor: pointer;
}

.ubicacion-actual:disabled {
  opacity: 0.6;
}

/* El título y el selector del destino son los de «¿Dónde entregamos?» en Alimentos Preparados. */
.donde {
  display: flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 15px;
  color: var(--ink);
  margin: 0 0 10px;
}

.donde img {
  width: 20px;
  height: 20px;
  object-fit: contain;
}

.elegir-mapa + .donde {
  margin-top: 14px;
}

.lugar {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  margin: 0;
  padding: 11px 12px;
  background: var(--cream-2);
  border: 1.5px solid var(--line);
  border-radius: 11px;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.lugar img {
  width: 18px;
  height: 18px;
  object-fit: contain;
}

.lugar-texto {
  flex: 1;
  min-width: 0;
  font-family: var(--font-body);
  font-size: 13px;
  line-height: 1.3;
}

.lugar-texto.vacio {
  color: var(--muted);
}

.flecha {
  display: block;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.15s ease;
}

.flecha.abierta {
  transform: rotate(90deg);
}

/* El botón recupera el margen que el mapa le quita al bloque. */
.listo {
  display: block;
  width: calc(100% - 32px);
  margin: 6px 16px 0;
}

/* Los dos botones de la recogida en una fila; si no caben, el segundo baja. */
.acciones-punto {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  margin: -4px 0 14px;
}

.acciones-punto .ubicacion-actual {
  margin: 0;
}

/*
 * El mapa de elegir se sale del relleno del bloque (16px) y llega a sus bordes:
 * así gana todo el ancho, y sin su propio contorno no se ve como una caja
 * dentro de otra. La pista y el botón de debajo recuperan el margen.
 */
.elegir-mapa {
  margin: 10px -16px 0;
}

.elegir-mapa :deep(.map-wrap) {
  border: none;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  border-radius: 0;
}

/* Alto en dvh: en iPhone crece con la pantalla sin pasarse de lo que se ve. */
.elegir-mapa :deep(.mapa) {
  height: 320px;
  height: min(320px, 45dvh);
}

.elegir-mapa :deep(.map-coords-hint) {
  padding: 0 16px;
}

.elegir-mapa :deep(.use-location-btn) {
  padding: 6px 16px;
}

.tipos {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin: 0 18px 16px;
}

.tipo {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 10px 4px;
  background: var(--white);
  border: 1.5px solid var(--line);
  border-radius: 12px;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.tipo.activo {
  border-color: var(--terracotta);
  background: var(--cream);
}

.tipo-icono {
  font-size: 22px;
  line-height: 1;
}

.tipo-etiqueta {
  font-family: var(--font-heading);
  font-weight: 600;
  font-size: 10.5px;
  line-height: 1.2;
  color: var(--ink);
  text-align: center;
}

.mapa {
  margin: 0 18px 16px;
  height: 170px;
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid var(--line);
}

.mapa iframe {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
}

.resumen {
  margin: 0 18px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.resumen-nota {
  font-size: 12px;
  color: var(--muted);
  margin: 0 0 6px;
}

.resumen-error {
  font-family: var(--font-heading);
  font-weight: 600;
  font-size: 12.5px;
  color: var(--terracotta-dark);
  margin: 0 0 10px;
}

.resumen-total {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  font-family: var(--font-heading);
  font-size: 14px;
  color: var(--ink);
  margin: 0 0 12px;
}

.resumen-total strong {
  font-size: 18px;
}

.pedir {
  display: block;
  width: 100%;
  text-decoration: none;
}
</style>
