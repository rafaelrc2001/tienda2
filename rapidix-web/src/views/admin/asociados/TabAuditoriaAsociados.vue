<script setup lang="ts">
/**
 * Centro de Asociados → «Auditoría» (spec 05, 15 y 16): quién cambió qué y
 * cuándo, de los asociados y del propio centro. Solo se consulta: ni desde aquí
 * ni desde la API se puede corregir o borrar un renglón.
 */
import { computed, onMounted, ref } from 'vue'
import { descargarArchivo, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { fechaHora } from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import PeriodoReporte from '@/components/asociados/PeriodoReporte.vue'
import type { EventoCentro, PaginaAuditoria, ResumenAsociado } from '@/api/tipos'

const RUTA = '/admin/asociados/auditoria'

const GRUPOS = {
  registro: 'Registro y autorizaciones',
  pedidos: 'Pedidos',
  inventario: 'Inventario',
  dinero: 'Dinero',
  configuracion: 'Configuración del Centro',
}

const ui = useUiStore()
const desde = ref('')
const hasta = ref('')
const asociadoId = ref('')
const grupo = ref('')
const quien = ref('')
const buscar = ref('')
const asociados = ref<ResumenAsociado[]>([])
const eventos = ref<EventoCentro[]>([])
const siguiente = ref<number | null>(null)
const cargando = ref(true)
const cargandoMas = ref(false)
const fallo = ref(false)
const bajando = ref(false)

const filtros = computed(() => ({
  ...(desde.value && { desde: desde.value }),
  ...(hasta.value && { hasta: hasta.value }),
  ...(asociadoId.value && { asociadoId: asociadoId.value }),
  ...(grupo.value && { grupo: grupo.value }),
  ...(quien.value && { quien: quien.value }),
  ...(buscar.value.trim() && { buscar: buscar.value.trim() }),
}))

/** Cambiar un filtro tras otro deja respuestas viejas en el aire: gana la última. */
let vuelta = 0
async function cargar(): Promise<void> {
  const mia = ++vuelta
  cargando.value = true
  cargandoMas.value = false
  fallo.value = false
  try {
    const r = await http.get<PaginaAuditoria>(RUTA, { query: filtros.value })
    if (mia !== vuelta) return
    eventos.value = r.eventos
    siguiente.value = r.siguiente
    // El periodo que de verdad se consultó.
    desde.value = r.desde
    hasta.value = r.hasta
  } catch (error) {
    if (mia !== vuelta) return
    fallo.value = true
    ui.errorDeApi(error)
  } finally {
    if (mia === vuelta) cargando.value = false
  }
}

async function verMas(): Promise<void> {
  if (siguiente.value === null) return
  const mia = vuelta
  cargandoMas.value = true
  try {
    const r = await http.get<PaginaAuditoria>(RUTA, {
      query: { ...filtros.value, antesDe: siguiente.value },
    })
    if (mia !== vuelta) return
    eventos.value.push(...r.eventos)
    siguiente.value = r.siguiente
  } catch (error) {
    if (mia === vuelta) ui.errorDeApi(error)
  } finally {
    if (mia === vuelta) cargandoMas.value = false
  }
}

onMounted(async () => {
  void cargar()
  try {
    asociados.value = await http.get<ResumenAsociado[]>('/admin/asociados/registros')
  } catch (error) {
    ui.errorDeApi(error)
  }
})

async function descargar(): Promise<void> {
  bajando.value = true
  try {
    await descargarArchivo(
      `${RUTA}/excel?${new URLSearchParams(filtros.value)}`,
      'auditoria-asociados.xlsx',
    )
  } catch (error) {
    ui.errorDeApi(error)
  } finally {
    bajando.value = false
  }
}
</script>

<template>
  <div>
    <div class="zona-captura filtros">
      <PeriodoReporte v-model:desde="desde" v-model:hasta="hasta" @cambio="cargar" />

      <label class="form-label" for="au-asociado">Asociado</label>
      <select id="au-asociado" v-model="asociadoId" class="form-input" @change="cargar">
        <option value="">Todos</option>
        <option v-for="a in asociados" :key="a.id" :value="a.id">
          {{ a.nombreProveedor ?? a.nombreCompleto ?? a.telefono }}
        </option>
      </select>

      <label class="form-label" for="au-grupo">Tipo de cambio</label>
      <select id="au-grupo" v-model="grupo" class="form-input" @change="cargar">
        <option value="">Todos</option>
        <option v-for="(titulo, clave) in GRUPOS" :key="clave" :value="clave">{{ titulo }}</option>
      </select>

      <label class="form-label" for="au-quien">Lo hizo</label>
      <select id="au-quien" v-model="quien" class="form-input" @change="cargar">
        <option value="">Cualquiera</option>
        <option value="asociado">El asociado</option>
        <option value="panel">La administración</option>
      </select>

      <label class="form-label" for="au-buscar">Buscar</label>
      <input
        id="au-buscar"
        v-model="buscar"
        class="form-input"
        type="search"
        enterkeyhint="search"
        maxlength="80"
        placeholder="Folio, referencia o nombre"
        @change="cargar"
      />
    </div>

    <SkeletonList v-if="cargando" :cantidad="4" />
    <button v-else-if="fallo" type="button" class="btn-secondary ancho" @click="cargar">
      Reintentar
    </button>
    <template v-else-if="eventos.length > 0">
      <div class="tabla-envoltorio">
        <table class="tabla">
          <thead>
            <tr>
              <th>Cambio</th>
              <th>Asociado</th>
              <th>Quién</th>
              <th>Fecha</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="e in eventos" :key="e.id">
              <td class="cambio">{{ e.detalle ?? e.accion }}</td>
              <td>{{ e.asociado ?? 'Centro de Asociados' }}</td>
              <td>{{ e.actor }}</td>
              <td>{{ fechaHora(e.creadoEn) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <button
        v-if="siguiente !== null"
        type="button"
        class="btn-secondary ancho"
        :disabled="cargandoMas"
        @click="verMas"
      >
        {{ cargandoMas ? 'Cargando…' : 'Ver más' }}
      </button>
      <button type="button" class="btn-secondary ancho" :disabled="bajando" @click="descargar">
        {{ bajando ? 'Preparando…' : 'Descargar en Excel' }}
      </button>
    </template>
    <p v-else class="empty-block">No hay cambios con estos filtros.</p>
  </div>
</template>

<style scoped>
.filtros {
  margin-bottom: 12px;
}

.tabla {
  min-width: 560px;
}

.tabla td {
  overflow-wrap: anywhere;
}

.cambio {
  width: 45%;
}

.ancho {
  width: 100%;
  margin-top: 10px;
}
</style>
