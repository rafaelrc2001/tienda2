<script setup lang="ts">
/** Centro de Asociados → «Asociados»: la lista, el alta y el detalle de cada uno. */
import { computed, onMounted, ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { dinero, fecha } from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import type { EstadoAsociado, PerfilAsociado, ResumenAsociado } from '@/api/tipos'
import { ESTADOS_CUENTA } from '@/components/asociados/cuenta'
import DetalleAsociado from './DetalleAsociado.vue'
import { ESTADOS } from './etiquetas'

const ui = useUiStore()
const asociados = ref<ResumenAsociado[]>([])
const cargando = ref(true)
const estado = ref<EstadoAsociado | ''>('')
const abierto = ref<string | null>(null)

const visibles = computed(() =>
  asociados.value.filter((a) => !estado.value || a.estado === estado.value),
)

async function cargar(): Promise<void> {
  try {
    asociados.value = await http.get<ResumenAsociado[]>('/admin/asociados/registros')
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    cargando.value = false
  }
}
onMounted(cargar)

function volver(): void {
  abierto.value = null
  void cargar()
}

// ------------------------------------------------------------------
// Alta: lo mínimo. Lo demás se completa en el detalle o lo pone el asociado.
// ------------------------------------------------------------------

const VACIO = { telefono: '', nombreCompleto: '', nombreProveedor: '' }
const alta = ref<typeof VACIO | null>(null)
const guardando = ref(false)

async function crear(): Promise<void> {
  guardando.value = true
  try {
    const nuevo = await http.post<PerfilAsociado>('/admin/asociados/registros', alta.value)
    alta.value = null
    abierto.value = nuevo.id
    ui.exito('Asociado registrado')
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    guardando.value = false
  }
}
</script>

<template>
  <DetalleAsociado v-if="abierto" :key="abierto" :asociado-id="abierto" @volver="volver" />

  <div v-else>
    <button v-if="!alta" type="button" class="btn-primary ancho" @click="alta = { ...VACIO }">
      + Nuevo asociado
    </button>
    <form v-else class="zona-captura alta" @submit.prevent="crear">
      <label class="form-label" for="as-telefono">WhatsApp (con él va a entrar)</label>
      <input
        id="as-telefono"
        v-model="alta.telefono"
        class="form-input"
        type="tel"
        autocomplete="off"
        placeholder="10 dígitos"
      />
      <label class="form-label" for="as-nombre">Nombre completo</label>
      <input
        id="as-nombre"
        v-model="alta.nombreCompleto"
        class="form-input"
        maxlength="120"
        autocomplete="off"
      />
      <label class="form-label" for="as-proveedor">Nombre comercial o proveedor</label>
      <input
        id="as-proveedor"
        v-model="alta.nombreProveedor"
        class="form-input"
        maxlength="120"
        autocomplete="off"
      />
      <div class="modal-actions">
        <button type="button" class="btn-cancel" @click="alta = null">Cancelar</button>
        <button type="submit" class="btn-primary" :disabled="guardando">Registrar</button>
      </div>
    </form>

    <div class="zona-captura filtro">
      <label class="form-label" for="as-estado">Estado</label>
      <select id="as-estado" v-model="estado" class="form-input">
        <option value="">Todos</option>
        <option v-for="(texto, clave) in ESTADOS" :key="clave" :value="clave">{{ texto }}</option>
      </select>
    </div>

    <SkeletonList v-if="cargando" :cantidad="4" />
    <div v-else-if="visibles.length > 0" class="tabla-envoltorio">
      <table class="tabla">
        <thead>
          <tr>
            <th>Asociado</th>
            <th>WhatsApp</th>
            <th>Estado</th>
            <th class="num">Saldo</th>
            <th class="num">Productos</th>
            <th class="num">Por autorizar</th>
            <th>Registro</th>
            <th />
          </tr>
        </thead>
        <tbody>
          <tr v-for="a in visibles" :key="a.id">
            <td>
              <span class="folio">{{ a.nombreProveedor ?? 'Sin nombre' }}</span>
              <span v-if="a.nombreCompleto" class="sub">{{ a.nombreCompleto }}</span>
            </td>
            <td>{{ a.telefono }}</td>
            <td>
              <span class="mini-tag">{{ ESTADOS[a.estado] }}</span>
            </td>
            <td class="num">
              {{ dinero(a.saldo) }}
              <span v-if="a.estadoCuenta !== 'NORMAL'" class="sub">{{
                ESTADOS_CUENTA[a.estadoCuenta]
              }}</span>
            </td>
            <td class="num">{{ a.productos }}</td>
            <td class="num">{{ a.porAutorizar || '—' }}</td>
            <td>{{ fecha(a.fechaRegistro) }}</td>
            <td>
              <button type="button" class="enlace" @click="abierto = a.id">Ver detalle</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="empty-block">No hay asociados con ese estado.</p>
  </div>
</template>

<style scoped>
.ancho {
  width: 100%;
}

.alta,
.filtro {
  margin: 12px 0;
}

.alta {
  margin-top: 0;
}

.tabla {
  min-width: 800px;
}
</style>
