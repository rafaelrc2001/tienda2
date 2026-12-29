<script setup lang="ts">
/**
 * Centro de Asociados → «Zonas»: las zonas que un asociado puede elegir como
 * cobertura y qué cambios suyos necesitan autorización.
 *
 * Una zona no se redibuja: movería la cobertura de quien ya la eligió. Se
 * desactiva y se crea otra.
 */
import { onMounted, ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import MapaCobertura from '@/components/asociados/MapaCobertura.vue'
import type { PuntoMapa, ReglasAsociados, ZonaCobertura } from '@/api/tipos'

const REGLAS = [
  {
    campo: 'autorizarProductos',
    titulo: 'Autorizar productos',
    detalle: 'Lo que agrega un asociado activo espera tu visto bueno.',
  },
  {
    campo: 'autorizarCobertura',
    titulo: 'Autorizar cobertura',
    detalle: 'Sus cambios de zona esperan tu visto bueno.',
  },
] as const

const ui = useUiStore()
const zonas = ref<ZonaCobertura[]>([])
const reglas = ref<ReglasAsociados | null>(null)
const nombre = ref('')
const trazo = ref<PuntoMapa[]>([])
const guardando = ref(false)

onMounted(async () => {
  try {
    ;[zonas.value, reglas.value] = await Promise.all([
      http.get<ZonaCobertura[]>('/admin/asociados/zonas'),
      http.get<ReglasAsociados>('/admin/asociados/reglas'),
    ])
  } catch (fallo) {
    ui.errorDeApi(fallo)
  }
})

async function crear(): Promise<void> {
  if (nombre.value.trim().length < 2 || trazo.value.length < 3) {
    ui.error('Ponle nombre y toca al menos 3 esquinas en el mapa.')
    return
  }
  guardando.value = true
  try {
    const zona = await http.post<ZonaCobertura>('/admin/asociados/zonas', {
      nombre: nombre.value,
      puntos: trazo.value,
    })
    zonas.value.push(zona)
    nombre.value = ''
    trazo.value = []
    ui.exito('Zona creada')
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    guardando.value = false
  }
}

async function activar(zona: ZonaCobertura, casilla: HTMLInputElement): Promise<void> {
  try {
    zonas.value = await http.patch<ZonaCobertura[]>(`/admin/asociados/zonas/${zona.id}`, {
      activa: casilla.checked,
    })
  } catch (fallo) {
    casilla.checked = zona.activa === true
    ui.errorDeApi(fallo)
  }
}

async function cambiarRegla(
  campo: (typeof REGLAS)[number]['campo'],
  casilla: HTMLInputElement,
): Promise<void> {
  if (!reglas.value) return
  try {
    reglas.value = await http.put<ReglasAsociados>('/admin/asociados/reglas', {
      ...reglas.value,
      [campo]: casilla.checked,
    })
  } catch (fallo) {
    casilla.checked = reglas.value[campo]
    ui.errorDeApi(fallo)
  }
}
</script>

<template>
  <div>
    <template v-if="reglas">
      <div v-for="r in REGLAS" :key="r.campo" class="toggle-row">
        <div>
          <p class="t-lbl">{{ r.titulo }}</p>
          <p class="t-sub">{{ r.detalle }}</p>
        </div>
        <label class="switch">
          <input
            type="checkbox"
            :checked="reglas[r.campo]"
            :aria-label="r.titulo"
            @change="cambiarRegla(r.campo, $event.target as HTMLInputElement)"
          />
          <span class="slider-switch" />
        </label>
      </div>
    </template>

    <form class="zona-captura bloque" @submit.prevent="crear">
      <label class="form-label" for="tz-nombre">Nueva zona</label>
      <input
        id="tz-nombre"
        v-model="nombre"
        class="form-input"
        maxlength="80"
        autocomplete="off"
        placeholder="Ej. Centro"
      />
      <p class="nota">Toca el mapa en cada esquina de la zona. Puntos: {{ trazo.length }}</p>
      <MapaCobertura
        :zonas="zonas.filter((z) => z.activa).map((z) => z.poligono)"
        :trazo="trazo"
        dibujando
        @punto="trazo.push($event)"
      />
      <div class="modal-actions">
        <button
          type="button"
          class="btn-cancel"
          :disabled="trazo.length === 0"
          @click="trazo.pop()"
        >
          Deshacer punto
        </button>
        <button type="submit" class="btn-primary" :disabled="guardando">Crear zona</button>
      </div>
    </form>

    <div v-if="zonas.length > 0" class="tabla-envoltorio">
      <table class="tabla">
        <thead>
          <tr>
            <th>Zona</th>
            <th>Se puede elegir</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="z in zonas" :key="z.id">
            <td>
              <span class="folio">{{ z.nombre }}</span>
            </td>
            <td>
              <label class="switch">
                <input
                  type="checkbox"
                  :checked="z.activa"
                  :aria-label="`Se puede elegir: ${z.nombre}`"
                  @change="activar(z, $event.target as HTMLInputElement)"
                />
                <span class="slider-switch" />
              </label>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.toggle-row p {
  margin: 0;
}

.bloque {
  margin-bottom: 14px;
}

.nota {
  font-size: 11.5px;
  color: var(--muted);
  margin: 0 0 8px;
}

.tabla .switch {
  display: inline-block;
}
</style>
