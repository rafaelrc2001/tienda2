<script setup lang="ts">
/**
 * Centro de Asociados → «Conciliación» (spec 05, 14.3 y 16): que cada depósito,
 * operación y liquidación tenga sus movimientos, y que cada cuenta sume lo que
 * dice. Lo que compara es la API; aquí se enseña.
 *
 * Con el banco se coteja a ojo: por eso va la lista de lo que entró y salió.
 */
import { onMounted, ref } from 'vue'
import { descargarArchivo, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { dinero } from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import PeriodoReporte from '@/components/asociados/PeriodoReporte.vue'
import TablaReporte from '@/components/asociados/TablaReporte.vue'
import type { ConceptoConciliado, ConciliacionAsociados } from '@/api/tipos'

const RUTA = '/admin/asociados/conciliacion'

const CONCEPTOS: Record<ConceptoConciliado, string> = {
  depositos: 'Depósitos',
  operaciones: 'Pedidos y operaciones',
  liquidaciones: 'Liquidaciones',
  cuentas: 'Saldos de hoy',
}

const ui = useUiStore()
const desde = ref('')
const hasta = ref('')
const datos = ref<ConciliacionAsociados | null>(null)
const cargando = ref(true)
const fallo = ref(false)
const bajando = ref(false)

let vuelta = 0
async function cargar(): Promise<void> {
  const mia = ++vuelta
  cargando.value = true
  fallo.value = false
  try {
    const r = await http.get<ConciliacionAsociados>(RUTA, {
      query: { desde: desde.value, hasta: hasta.value },
    })
    if (mia !== vuelta) return
    datos.value = r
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
onMounted(cargar)

async function descargar(): Promise<void> {
  bajando.value = true
  try {
    await descargarArchivo(
      `${RUTA}/excel?${new URLSearchParams({ desde: desde.value, hasta: hasta.value })}`,
      'depositos-y-pagos.xlsx',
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
    </div>

    <SkeletonList v-if="cargando" :cantidad="4" />
    <button v-else-if="fallo" type="button" class="btn-secondary ancho" @click="cargar">
      Reintentar
    </button>
    <template v-else-if="datos">
      <section>
        <h2 class="titulo">
          {{ datos.diferencias.length > 0 ? 'Hay diferencias por revisar' : 'Todo cuadra' }}
        </h2>
        <div class="tabla-envoltorio">
          <table class="tabla resumen">
            <thead>
              <tr>
                <th>Qué se revisó</th>
                <th class="num">Cuántos</th>
                <th class="num">Diferencias</th>
                <th class="num">Registrado</th>
                <th class="num">En movimientos</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in datos.renglones" :key="r.concepto">
                <td>
                  <span class="folio">{{ CONCEPTOS[r.concepto] }}</span>
                </td>
                <td class="num">{{ r.revisados }}</td>
                <td class="num">
                  <strong :class="{ mal: r.diferencias > 0 }">{{ r.diferencias }}</strong>
                </td>
                <td class="num">{{ dinero(r.esperado) }}</td>
                <td class="num">{{ dinero(r.enLibro) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section v-if="datos.diferencias.length > 0">
        <h2 class="titulo">Diferencias</h2>
        <div class="tabla-envoltorio">
          <table class="tabla diferencias">
            <thead>
              <tr>
                <th>Asociado</th>
                <th>Qué pasa</th>
                <th class="num">Registrado</th>
                <th class="num">En movimientos</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(d, i) in datos.diferencias" :key="i">
                <td>
                  <span class="folio">{{ d.asociado }}</span>
                  <span class="sub">{{ CONCEPTOS[d.concepto] }}</span>
                  <span class="sub">{{ d.referencia }}</span>
                </td>
                <td class="problema">{{ d.problema }}</td>
                <td class="num">{{ dinero(d.esperado) }}</td>
                <td class="num">{{ dinero(d.enLibro) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 class="titulo">Para comparar con el banco</h2>
        <template v-if="datos.banco.filas.length > 0">
          <TablaReporte :tabla="datos.banco" />
          <button type="button" class="btn-secondary ancho" :disabled="bajando" @click="descargar">
            {{ bajando ? 'Preparando…' : 'Descargar en Excel' }}
          </button>
        </template>
        <p v-else class="empty-block">Sin depósitos ni pagos en este periodo.</p>
      </section>
    </template>
  </div>
</template>

<style scoped src="../../../components/asociados/seccion.css"></style>
<style scoped>
.filtros {
  margin-bottom: 14px;
}

.resumen {
  min-width: 560px;
}

.diferencias {
  min-width: 600px;
}

.problema {
  max-width: 240px;
  white-space: normal;
}

.mal {
  color: var(--terracotta-dark);
}
</style>
