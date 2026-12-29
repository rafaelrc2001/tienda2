<script setup lang="ts">
/**
 * Centro de Asociados → «Reportes» (spec 05, 14.4). Se elige qué se quiere ver y
 * cómo se agrupa; la API manda la tabla hecha, y el mismo reporte en Excel.
 */
import { computed, onMounted, ref } from 'vue'
import { descargarArchivo, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import SkeletonList from '@/components/SkeletonList.vue'
import PeriodoReporte from '@/components/asociados/PeriodoReporte.vue'
import TablaReporte from '@/components/asociados/TablaReporte.vue'
import type { CategoriaPlataforma, ReporteAsociados, ResumenAsociado } from '@/api/tipos'

defineProps<{ categorias: CategoriaPlataforma[] }>()

const RUTA = '/admin/asociados/reportes'

const POR = {
  asociado: 'Asociado',
  categoria: 'Categoría',
  producto: 'Producto',
  periodo: 'Fecha',
  tipo: 'Tipo de movimiento',
}
type Agrupacion = keyof typeof POR

const REPORTES: {
  clave: string
  titulo: string
  por: Agrupacion[]
  /** Lo que es de este momento no lleva fechas. */
  conPeriodo: boolean
  conCategoria: boolean
}[] = [
  {
    clave: 'dinero',
    titulo: 'Ganancias, cargos, abonos y pagos',
    por: ['asociado', 'categoria', 'producto', 'periodo', 'tipo'],
    conPeriodo: true,
    conCategoria: true,
  },
  {
    clave: 'pedidos',
    titulo: 'Pedidos completados y cancelados',
    por: ['asociado', 'categoria', 'producto', 'periodo'],
    conPeriodo: true,
    conCategoria: true,
  },
  {
    clave: 'inventario',
    titulo: 'Inventarios',
    por: ['producto', 'asociado', 'categoria'],
    conPeriodo: false,
    conCategoria: true,
  },
  {
    clave: 'deuda',
    titulo: 'Deuda y exposición crediticia',
    por: ['asociado'],
    conPeriodo: false,
    conCategoria: false,
  },
]

const ui = useUiStore()
const cual = ref(REPORTES[0])
const agrupar = ref<Agrupacion>('asociado')
const desde = ref('')
const hasta = ref('')
const asociadoId = ref('')
const categoria = ref('')
const asociados = ref<ResumenAsociado[]>([])
const reporte = ref<ReporteAsociados | null>(null)
const cargando = ref(true)
const fallo = ref(false)
const bajando = ref(false)

const filtros = computed(() => ({
  reporte: cual.value.clave,
  agrupar: agrupar.value,
  ...(cual.value.conPeriodo && desde.value && { desde: desde.value }),
  ...(cual.value.conPeriodo && hasta.value && { hasta: hasta.value }),
  ...(asociadoId.value && { asociadoId: asociadoId.value }),
  ...(cual.value.conCategoria && categoria.value && { categoria: categoria.value }),
}))

/** Cambiar un filtro tras otro deja respuestas viejas en el aire: gana la última. */
let vuelta = 0
async function cargar(): Promise<void> {
  const mia = ++vuelta
  cargando.value = true
  fallo.value = false
  try {
    const r = await http.get<ReporteAsociados>(RUTA, { query: filtros.value })
    if (mia !== vuelta) return
    reporte.value = r
    // El periodo que de verdad se consultó.
    if (r.desde && r.hasta) {
      desde.value = r.desde
      hasta.value = r.hasta
    }
  } catch (error) {
    if (mia !== vuelta) return
    fallo.value = true
    ui.errorDeApi(error)
  } finally {
    if (mia === vuelta) cargando.value = false
  }
}

function cambiarReporte(): void {
  if (!cual.value.por.includes(agrupar.value)) agrupar.value = cual.value.por[0]
  void cargar()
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
      `asociados-${cual.value.clave}.xlsx`,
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
      <label class="form-label" for="re-cual">Reporte</label>
      <select id="re-cual" v-model="cual" class="form-input" @change="cambiarReporte">
        <option v-for="r in REPORTES" :key="r.clave" :value="r">{{ r.titulo }}</option>
      </select>

      <template v-if="cual.por.length > 1">
        <label class="form-label" for="re-por">Agrupado por</label>
        <select id="re-por" v-model="agrupar" class="form-input" @change="cargar">
          <option v-for="p in cual.por" :key="p" :value="p">{{ POR[p] }}</option>
        </select>
      </template>

      <PeriodoReporte
        v-if="cual.conPeriodo"
        v-model:desde="desde"
        v-model:hasta="hasta"
        @cambio="cargar"
      />

      <label class="form-label" for="re-asociado">Asociado</label>
      <select id="re-asociado" v-model="asociadoId" class="form-input" @change="cargar">
        <option value="">Todos</option>
        <option v-for="a in asociados" :key="a.id" :value="a.id">
          {{ a.nombreProveedor ?? a.nombreCompleto ?? a.telefono }}
        </option>
      </select>

      <template v-if="cual.conCategoria">
        <label class="form-label" for="re-categoria">Categoría</label>
        <select id="re-categoria" v-model="categoria" class="form-input" @change="cargar">
          <option value="">Todas</option>
          <option v-for="c in categorias" :key="c.clave" :value="c.clave">{{ c.nombre }}</option>
        </select>
      </template>
    </div>

    <SkeletonList v-if="cargando" :cantidad="4" />
    <button v-else-if="fallo" type="button" class="btn-secondary ancho" @click="cargar">
      Reintentar
    </button>
    <template v-else-if="reporte && reporte.filas.length > 0">
      <TablaReporte :tabla="reporte" />
      <button type="button" class="btn-secondary ancho" :disabled="bajando" @click="descargar">
        {{ bajando ? 'Preparando…' : 'Descargar en Excel' }}
      </button>
    </template>
    <p v-else class="empty-block">No hay nada que reportar con estos filtros.</p>
  </div>
</template>

<style scoped>
.filtros {
  margin-bottom: 12px;
}

.ancho {
  width: 100%;
  margin-top: 10px;
}
</style>
