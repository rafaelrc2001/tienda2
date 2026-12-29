<script setup lang="ts">
/**
 * Dónde atiende el asociado (spec 05, 5.2): radio, colonias, zonas y áreas
 * dibujadas. Se pueden combinar; se manda completa y reemplaza a la anterior.
 */
import { computed, ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import type { ColoniaCobertura, PerfilAsociado, PuntoMapa, ZonaCobertura } from '@/api/tipos'
import MapaCobertura from './MapaCobertura.vue'

const props = defineProps<{
  perfil: PerfilAsociado
  /** `/asociado` o `/admin/asociados/registros/:id`: mismos endpoints en los dos. */
  ruta: string
  zonas: ZonaCobertura[]
  bloqueado: boolean
}>()
const emit = defineEmits<{ cambio: [perfil: PerfilAsociado] }>()

const ui = useUiStore()
const inicial = props.perfil.coberturaPropuesta ?? props.perfil.cobertura

const radio = ref<number | ''>(inicial?.radio?.km ?? '')
const colonias = ref<ColoniaCobertura[]>([...(inicial?.colonias ?? [])])
const zonaIds = ref<string[]>(inicial?.zonas.map((z) => z.id) ?? [])
const areas = ref<PuntoMapa[][]>([...(inicial?.poligonos ?? [])])
const trazo = ref<PuntoMapa[]>([])
const dibujando = ref(false)
const colonia = ref('')
const cp = ref('')
const guardando = ref(false)

/** Las que se pueden elegir, más las suyas que ya se apagaron: así las quita. */
const elegibles = computed(() => {
  const activas = props.zonas.filter((z) => z.activa !== false)
  const viejas = (inicial?.zonas ?? []).filter((z) => !activas.some((a) => a.id === z.id))
  return [...activas, ...viejas]
})
const zonasEnMapa = computed(() =>
  elegibles.value.filter((z) => zonaIds.value.includes(z.id)).map((z) => z.poligono),
)

function agregarColonia(): void {
  const nombre = colonia.value.trim()
  if (nombre.length < 2) {
    ui.error('Escribe el nombre de la colonia.')
    return
  }
  if (cp.value && !/^\d{5}$/.test(cp.value)) {
    ui.error('El código postal son 5 dígitos.')
    return
  }
  colonias.value.push({ nombre, cp: cp.value || null })
  colonia.value = ''
  cp.value = ''
}

function terminarArea(): void {
  areas.value.push(trazo.value)
  trazo.value = []
  dibujando.value = false
}

function cancelarArea(): void {
  trazo.value = []
  dibujando.value = false
}

async function guardar(): Promise<void> {
  if (dibujando.value) {
    ui.error('Termina o cancela el área que estás dibujando.')
    return
  }
  // Lo escrito sin tocar «Agregar» también cuenta: si no, se perdería callado.
  if (colonia.value.trim()) {
    const antes = colonias.value.length
    agregarColonia()
    if (colonias.value.length === antes) return
  }
  guardando.value = true
  try {
    const perfil = await http.put<PerfilAsociado>(`${props.ruta}/cobertura`, {
      ...(radio.value !== '' && { radioKm: Number(radio.value) }),
      colonias: colonias.value.map((c) => ({ nombre: c.nombre, ...(c.cp && { cp: c.cp }) })),
      zonaIds: zonaIds.value,
      poligonos: areas.value.map((puntos) => ({ puntos })),
    })
    emit('cambio', perfil)
    ui.exito(
      perfil.estado === 'ACTIVO' && perfil.coberturaPropuesta
        ? 'Cobertura enviada a autorización'
        : 'Cobertura guardada',
    )
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    guardando.value = false
  }
}
</script>

<template>
  <section>
    <h2 class="titulo">Cobertura</h2>
    <p class="nota">Hasta dónde atiendes pedidos. Puedes combinar varias formas.</p>

    <p v-if="perfil.coberturaPropuesta?.estado === 'RECHAZADA'" class="form-error" role="status">
      No se autorizó: {{ perfil.coberturaPropuesta.motivo }}
    </p>
    <p v-else-if="perfil.estado === 'ACTIVO' && perfil.coberturaPropuesta" class="nota">
      Este cambio espera autorización. Mientras tanto sigue la cobertura anterior.
    </p>

    <MapaCobertura
      :centro="perfil.ubicacion"
      :radio-km="radio === '' ? null : Number(radio)"
      :zonas="zonasEnMapa"
      :areas="areas"
      :trazo="trazo"
      :dibujando="dibujando"
      @punto="trazo.push($event)"
    />

    <fieldset class="zona-captura" :disabled="bloqueado">
      <label class="form-label" for="co-radio">Radio desde tu ubicación (km)</label>
      <input
        id="co-radio"
        v-model="radio"
        class="form-input"
        type="number"
        inputmode="decimal"
        min="0.5"
        max="100"
        step="0.5"
        placeholder="Sin radio"
        :disabled="!perfil.ubicacion"
      />
      <p v-if="!perfil.ubicacion" class="nota">Guarda primero la ubicación.</p>

      <p class="form-label">Colonias</p>
      <div class="fila">
        <input
          v-model="colonia"
          class="form-input"
          maxlength="80"
          autocomplete="off"
          placeholder="Colonia"
          aria-label="Colonia"
          @keydown.enter.prevent="agregarColonia"
        />
        <input
          v-model="cp"
          class="form-input cp"
          inputmode="numeric"
          maxlength="5"
          autocomplete="off"
          placeholder="C.P."
          aria-label="Código postal"
          @keydown.enter.prevent="agregarColonia"
        />
        <button type="button" class="btn-secondary agregar" @click="agregarColonia">Agregar</button>
      </div>
      <ul v-if="colonias.length > 0" class="lista">
        <li v-for="(c, i) in colonias" :key="i">
          {{ c.nombre }}{{ c.cp ? ` · ${c.cp}` : '' }}
          <button type="button" :aria-label="`Quitar ${c.nombre}`" @click="colonias.splice(i, 1)">
            Quitar
          </button>
        </li>
      </ul>

      <template v-if="elegibles.length > 0">
        <p class="form-label">Zonas</p>
        <label v-for="z in elegibles" :key="z.id" class="casilla">
          <input v-model="zonaIds" type="checkbox" :value="z.id" />
          {{ z.nombre }}
        </label>
      </template>

      <p class="form-label">Áreas dibujadas en el mapa</p>
      <ul v-if="areas.length > 0" class="lista">
        <li v-for="(a, i) in areas" :key="i">
          Área {{ i + 1 }} · {{ a.length }} puntos
          <button type="button" :aria-label="`Quitar área ${i + 1}`" @click="areas.splice(i, 1)">
            Quitar
          </button>
        </li>
      </ul>
      <button v-if="!dibujando" type="button" class="btn-secondary ancho" @click="dibujando = true">
        Dibujar un área
      </button>
      <template v-else>
        <p class="nota">Toca el mapa en cada esquina del área. Puntos: {{ trazo.length }}</p>
        <div class="fila">
          <button type="button" class="btn-secondary" @click="cancelarArea">Cancelar</button>
          <button
            type="button"
            class="btn-secondary"
            :disabled="trazo.length === 0"
            @click="trazo.pop()"
          >
            Deshacer
          </button>
          <button
            type="button"
            class="btn-secondary"
            :disabled="trazo.length < 3"
            @click="terminarArea"
          >
            Terminar
          </button>
        </div>
      </template>
    </fieldset>

    <button
      type="button"
      class="btn-primary ancho"
      :disabled="bloqueado || guardando"
      @click="guardar"
    >
      {{ guardando ? 'Guardando…' : 'Guardar cobertura' }}
    </button>
  </section>
</template>

<style scoped src="./seccion.css"></style>
<style scoped>
.fila {
  display: flex;
  gap: 8px;
  align-items: flex-start;
}

.fila > * {
  flex: 1;
  min-width: 0;
}

.fila > .cp {
  flex: 0 0 74px;
}

.fila > .agregar {
  flex: 0 0 auto;
}

.fila > button:disabled {
  opacity: 0.5;
}

.lista {
  list-style: none;
  padding: 0;
  margin: 0 0 12px;
  font-size: 12.5px;
}

.lista li {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px solid var(--line);
}

.lista button {
  background: none;
  border: none;
  color: var(--terracotta-dark);
  font-weight: 700;
  font-size: 12px;
  cursor: pointer;
}

.casilla {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
  font-size: 13px;
}
</style>
