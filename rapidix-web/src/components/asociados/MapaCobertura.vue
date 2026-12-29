<script setup lang="ts">
/**
 * Mapa que enseña una cobertura (radio, zonas y áreas) y, con `dibujando`,
 * convierte cada toque en un vértice del área nueva.
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { PuntoMapa } from '@/api/tipos'

const props = withDefaults(
  defineProps<{
    centro?: PuntoMapa | null
    radioKm?: number | null
    zonas?: PuntoMapa[][]
    areas?: PuntoMapa[][]
    /** El área que se está dibujando. */
    trazo?: PuntoMapa[]
    dibujando?: boolean
  }>(),
  {
    centro: null,
    radioKm: null,
    zonas: () => [],
    areas: () => [],
    trazo: () => [],
    dibujando: false,
  },
)
const emit = defineEmits<{ punto: [punto: PuntoMapa] }>()

const CENTRO_POR_DEFECTO: L.LatLngTuple = [17.9869, -92.9303] // Villahermosa

const contenedor = ref<HTMLDivElement | null>(null)
let mapa: L.Map | null = null
let capa: L.FeatureGroup | null = null
let observador: ResizeObserver | null = null
/** Encuadre pendiente: con la caja en 0×0 Leaflet no sabe calcularlo. */
let porEncuadrar = true

function color(token: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim()
}

function pintar(): void {
  if (!mapa || !capa) return
  capa.clearLayers()
  const estilo = (token: string): L.PathOptions => ({
    color: color(token),
    weight: 2,
    fillOpacity: 0.15,
  })
  const tuplas = (p: PuntoMapa[]): L.LatLngTuple[] => p.map((v) => [v.lat, v.lng])

  if (props.centro) {
    const { lat, lng } = props.centro
    if (props.radioKm) {
      L.circle([lat, lng], { radius: props.radioKm * 1000, ...estilo('--sage') }).addTo(capa)
    }
    L.circleMarker([lat, lng], { radius: 6, ...estilo('--navy'), fillOpacity: 1 }).addTo(capa)
  }
  for (const z of props.zonas) L.polygon(tuplas(z), estilo('--navy')).addTo(capa)
  for (const a of props.areas) L.polygon(tuplas(a), estilo('--terracotta')).addTo(capa)
  if (props.trazo.length > 0) {
    L.polygon(tuplas(props.trazo), { ...estilo('--terracotta'), dashArray: '6 6' }).addTo(capa)
    for (const v of props.trazo) {
      L.circleMarker([v.lat, v.lng], {
        radius: 5,
        ...estilo('--terracotta'),
        fillOpacity: 1,
      }).addTo(capa)
    }
  }
  // Mientras se dibuja no se mueve el mapa: se iría de debajo del dedo.
  if (!props.dibujando) encuadrar()
}

function encuadrar(): void {
  if (!mapa || !capa) return
  if (!contenedor.value?.clientWidth) {
    porEncuadrar = true
    return
  }
  porEncuadrar = false
  const limites = capa.getBounds()
  if (limites.isValid()) mapa.fitBounds(limites, { padding: [16, 16], maxZoom: 15 })
}

onMounted(() => {
  if (!contenedor.value) return
  // Sin zoom por doble toque: dos vértices seguidos acercarían el mapa.
  mapa = L.map(contenedor.value, { doubleClickZoom: false }).setView(CENTRO_POR_DEFECTO, 12)
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap',
    maxZoom: 19,
  }).addTo(mapa)
  capa = L.featureGroup().addTo(mapa)
  mapa.on('click', (e: L.LeafletMouseEvent) => {
    if (props.dibujando) emit('punto', { lat: e.latlng.lat, lng: e.latlng.lng })
  })
  if (typeof ResizeObserver !== 'undefined') {
    observador = new ResizeObserver(() => {
      mapa?.invalidateSize()
      if (porEncuadrar) encuadrar()
    })
    observador.observe(contenedor.value)
  }
  pintar()
})

watch(() => [props.centro, props.radioKm, props.zonas, props.areas, props.trazo], pintar, {
  deep: true,
})

onBeforeUnmount(() => {
  observador?.disconnect()
  mapa?.remove()
  mapa = null
  capa = null
})
</script>

<template>
  <div class="marco" :class="{ dibujando }">
    <div ref="contenedor" class="mapa" />
  </div>
</template>

<style scoped>
.marco {
  /* Los controles de Leaflet llevan z-index alto: que no tapen los avisos. */
  isolation: isolate;
  border: 1.5px solid var(--line);
  border-radius: 14px;
  overflow: hidden;
  margin-bottom: 10px;
}

.marco.dibujando {
  border-color: var(--terracotta);
}

.mapa {
  width: 100%;
  height: 260px;
  background: var(--cream-2);
}

.dibujando .mapa {
  cursor: crosshair;
}
</style>
