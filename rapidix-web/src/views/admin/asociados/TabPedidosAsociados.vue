<script setup lang="ts">
/**
 * Centro de Asociados → «Pedidos» (spec 05, 7): los que bodega no pudo surtir y
 * los envíos y trámites que se capturan aquí. Abre en «Por atender», que es lo
 * que no se va a resolver solo.
 */
import { onMounted, ref, watch } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { dinero, fechaHora } from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import type { FiltroOrdenes, OrdenDetalle, OrdenEnPanel, ReglasAsociados } from '@/api/tipos'
import CapturaPedido from './CapturaPedido.vue'
import DetallePedidoAsociado from './DetallePedidoAsociado.vue'
import { ESTADOS_ORDEN } from './etiquetas'

const FILTROS: { clave: FiltroOrdenes; titulo: string }[] = [
  { clave: 'por-atender', titulo: 'Por atender' },
  { clave: 'disponibles', titulo: 'Esperando que alguien acepte' },
  { clave: 'en-curso', titulo: 'En curso' },
  { clave: 'completadas', titulo: 'Completados' },
  { clave: 'canceladas', titulo: 'Cancelados' },
]

const ui = useUiStore()
const filtro = ref<FiltroOrdenes>('por-atender')
const ordenes = ref<OrdenEnPanel[]>([])
const conteos = ref<Partial<Record<FiltroOrdenes, number>>>({})
const cargando = ref(true)
const abierta = ref<string | null>(null)
const capturando = ref(false)
const reglas = ref<ReglasAsociados | null>(null)
const minutos = ref<number | ''>('')

async function cargar(): Promise<void> {
  const pedido = filtro.value
  try {
    const r = await http.get<{ ordenes: OrdenEnPanel[]; conteos: Record<FiltroOrdenes, number> }>(
      `/admin/asociados/ordenes?filtro=${pedido}`,
    )
    // Cambió de filtro mientras llegaba: manda el último.
    if (pedido !== filtro.value) return
    ordenes.value = r.ordenes
    conteos.value = r.conteos
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    cargando.value = false
  }
}
watch(filtro, cargar)

onMounted(async () => {
  void cargar()
  try {
    reglas.value = await http.get<ReglasAsociados>('/admin/asociados/reglas')
    minutos.value = reglas.value.minutosAceptar
  } catch (fallo) {
    ui.errorDeApi(fallo)
  }
})

async function guardarPlazo(): Promise<void> {
  try {
    reglas.value = await http.put<ReglasAsociados>('/admin/asociados/reglas', {
      ...reglas.value,
      minutosAceptar: minutos.value,
    })
    ui.exito('Plazo guardado')
  } catch (fallo) {
    ui.errorDeApi(fallo)
  }
}

function volver(): void {
  abierta.value = null
  void cargar()
}

function capturado(orden: OrdenDetalle): void {
  capturando.value = false
  abierta.value = orden.id
}
</script>

<template>
  <DetallePedidoAsociado v-if="abierta" :key="abierta" :orden-id="abierta" @volver="volver" />
  <CapturaPedido v-else-if="capturando" @cerrar="capturando = false" @creado="capturado" />

  <div v-else>
    <button type="button" class="btn-primary ancho" @click="capturando = true">
      + Capturar envío o trámite
    </button>

    <div class="zona-captura filtros">
      <label class="form-label" for="tp-filtro">Pedidos</label>
      <select id="tp-filtro" v-model="filtro" class="form-input">
        <option v-for="f in FILTROS" :key="f.clave" :value="f.clave">
          {{ f.titulo }} ({{ conteos[f.clave] ?? 0 }})
        </option>
      </select>
      <form v-if="reglas" @submit.prevent="guardarPlazo">
        <label class="form-label" for="tp-minutos">Minutos para aceptar un pedido</label>
        <div class="renglon">
          <input
            id="tp-minutos"
            v-model.number="minutos"
            class="form-input"
            type="number"
            inputmode="numeric"
            min="1"
            step="1"
          />
          <button v-if="minutos !== reglas.minutosAceptar" type="submit" class="btn-primary">
            Guardar
          </button>
        </div>
      </form>
    </div>

    <SkeletonList v-if="cargando" :cantidad="4" />
    <div v-else-if="ordenes.length > 0" class="tabla-envoltorio">
      <table class="tabla">
        <thead>
          <tr>
            <th>Pedido</th>
            <th>Producto</th>
            <th>Estado</th>
            <th>Asociado</th>
            <th class="num">Ganancia</th>
            <th>Creado</th>
            <th />
          </tr>
        </thead>
        <tbody>
          <tr v-for="o in ordenes" :key="o.id">
            <td>
              <span class="folio">{{ o.folio }}</span>
              <span class="sub">{{ o.categoria }}</span>
            </td>
            <td>
              <span v-for="(l, i) in o.lineas" :key="i" class="linea">
                {{ l.cantidad }} × {{ l.nombre }}
              </span>
            </td>
            <td>
              <span class="mini-tag">{{ ESTADOS_ORDEN[o.estado] }}</span>
            </td>
            <td>{{ o.asociado?.nombre ?? '—' }}</td>
            <td class="num">{{ o.ganancia === null ? '—' : dinero(o.ganancia) }}</td>
            <td>{{ fechaHora(o.creadoEn) }}</td>
            <td>
              <button type="button" class="enlace" @click="abierta = o.id">Ver detalle</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="empty-block">No hay pedidos aquí.</p>
  </div>
</template>

<style scoped>
.ancho {
  width: 100%;
}

.filtros {
  margin: 12px 0;
}

.renglon {
  display: flex;
  gap: 8px;
}

.renglon .form-input {
  flex: 1;
  min-width: 0;
  margin: 0;
}

.linea {
  display: block;
}

.tabla {
  min-width: 760px;
}
</style>
