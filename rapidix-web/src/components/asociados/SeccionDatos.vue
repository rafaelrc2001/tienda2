<script setup lang="ts">
/**
 * Datos generales del registro (spec 05, 3.1): quién es, dónde está y hasta
 * dónde atiende. La usan el asociado y el panel; solo cambia `ruta`.
 */
import { ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import MapaDireccion from '@/components/MapaDireccion.vue'
import type { PerfilAsociado, PuntoMapa, ZonaCobertura } from '@/api/tipos'
import EditorCobertura from './EditorCobertura.vue'

const props = defineProps<{
  perfil: PerfilAsociado
  ruta: string
  zonas: ZonaCobertura[]
  bloqueado: boolean
}>()
const emit = defineEmits<{ cambio: [perfil: PerfilAsociado] }>()

const ui = useUiStore()
const p = props.perfil
const nombreCompleto = ref(p.nombreCompleto ?? '')
const nombreProveedor = ref(p.nombreProveedor ?? '')
const correo = ref(p.correo ?? '')
const punto = ref<PuntoMapa | null>(p.ubicacion && { lat: p.ubicacion.lat, lng: p.ubicacion.lng })
const direccion = ref(p.ubicacion?.direccion ?? '')
const referencia = ref(p.ubicacion?.referencia ?? '')
const guardando = ref(false)

async function guardar(parte: string, cuerpo: unknown, aviso: string): Promise<void> {
  guardando.value = true
  try {
    emit('cambio', await http.put<PerfilAsociado>(`${props.ruta}/${parte}`, cuerpo))
    ui.exito(aviso)
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    guardando.value = false
  }
}

const guardarDatos = (): Promise<void> =>
  guardar(
    'datos',
    {
      nombreCompleto: nombreCompleto.value,
      nombreProveedor: nombreProveedor.value,
      correo: correo.value,
    },
    'Datos guardados',
  )

async function guardarUbicacion(): Promise<void> {
  if (!punto.value) {
    ui.error('Marca en el mapa dónde está el negocio.')
    return
  }
  await guardar(
    'ubicacion',
    { ...punto.value, direccion: direccion.value, referencia: referencia.value },
    'Ubicación guardada',
  )
}
</script>

<template>
  <div>
    <section>
      <h2 class="titulo">Datos generales</h2>
      <form @submit.prevent="guardarDatos">
        <fieldset class="zona-captura" :disabled="bloqueado">
          <label class="form-label" for="sd-nombre">Nombre completo</label>
          <input
            id="sd-nombre"
            v-model="nombreCompleto"
            class="form-input"
            maxlength="120"
            autocomplete="off"
          />
          <label class="form-label" for="sd-proveedor">Nombre comercial o proveedor</label>
          <input
            id="sd-proveedor"
            v-model="nombreProveedor"
            class="form-input"
            maxlength="120"
            autocomplete="off"
          />
          <label class="form-label" for="sd-telefono">Teléfono</label>
          <input id="sd-telefono" class="form-input" :value="perfil.telefono" disabled />
          <label class="form-label" for="sd-correo">Correo electrónico (opcional)</label>
          <input
            id="sd-correo"
            v-model="correo"
            class="form-input"
            type="email"
            maxlength="120"
            autocomplete="off"
          />
        </fieldset>
        <button type="submit" class="btn-primary ancho" :disabled="bloqueado || guardando">
          Guardar datos
        </button>
      </form>
    </section>

    <section>
      <h2 class="titulo">Ubicación</h2>
      <p class="nota">El establecimiento o punto desde el que se opera.</p>
      <div :inert="bloqueado">
        <MapaDireccion
          :lat="punto?.lat ?? null"
          :lng="punto?.lng ?? null"
          pista="Usa la ubicación actual o toca el mapa donde está el negocio."
          @mover="punto = $event"
        />
      </div>
      <form @submit.prevent="guardarUbicacion">
        <fieldset class="zona-captura" :disabled="bloqueado">
          <label class="form-label" for="sd-direccion">Dirección</label>
          <input
            id="sd-direccion"
            v-model="direccion"
            class="form-input"
            maxlength="250"
            autocomplete="off"
            placeholder="Calle, número y colonia"
          />
          <label class="form-label" for="sd-referencia">Referencia (opcional)</label>
          <input
            id="sd-referencia"
            v-model="referencia"
            class="form-input"
            maxlength="250"
            autocomplete="off"
          />
        </fieldset>
        <button type="submit" class="btn-primary ancho" :disabled="bloqueado || guardando">
          Guardar ubicación
        </button>
      </form>
    </section>

    <EditorCobertura
      :perfil="perfil"
      :ruta="ruta"
      :zonas="zonas"
      :bloqueado="bloqueado"
      @cambio="emit('cambio', $event)"
    />
  </div>
</template>

<style scoped src="./seccion.css"></style>
