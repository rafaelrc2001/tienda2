<script setup lang="ts">
/**
 * Existencias del asociado (spec 05, 6). La usan él y el panel; cambia `ruta`.
 *
 * Se escribe el total. Reservado y disponible los lleva la API: aquí no se resta.
 */
import { onMounted, ref } from 'vue'
import { ErrorApi, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { fechaHora } from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import type { ExistenciaAsociado } from '@/api/tipos'

const props = defineProps<{ ruta: string; bloqueado: boolean }>()
const emit = defineEmits<{ cambio: [] }>()

const ui = useUiStore()
const existencias = ref<ExistenciaAsociado[]>([])
/** Lo escrito por producto y sin guardar. */
const escrito = ref<Record<string, number | ''>>({})
const cargando = ref(true)
const guardando = ref(false)

async function cargar(): Promise<void> {
  try {
    existencias.value = await http.get<ExistenciaAsociado[]>(`${props.ruta}/inventario`)
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    cargando.value = false
  }
}
onMounted(cargar)

const cambio = (e: ExistenciaAsociado): boolean => {
  const valor = escrito.value[e.productoId]
  return valor !== undefined && valor !== '' && valor !== e.total
}

async function guardar(e: ExistenciaAsociado): Promise<void> {
  if (!cambio(e)) return
  guardando.value = true
  try {
    existencias.value = await http.put<ExistenciaAsociado[]>(
      `${props.ruta}/inventario/${e.productoId}`,
      { cantidad: escrito.value[e.productoId], anterior: e.total },
    )
    delete escrito.value[e.productoId]
    ui.exito('Existencia actualizada')
    emit('cambio')
  } catch (fallo) {
    ui.errorDeApi(fallo)
    // Se movió mientras se escribía: se enseña la de ahora para volver a contar.
    if (fallo instanceof ErrorApi && fallo.codigo === 'EXISTENCIA_CAMBIO') {
      delete escrito.value[e.productoId]
      await cargar()
    }
  } finally {
    guardando.value = false
  }
}
</script>

<template>
  <section>
    <h2 class="titulo">Inventario</h2>
    <p class="nota">Escribe el total de unidades. Lo reservado en pedidos se aparta solo.</p>

    <SkeletonList v-if="cargando" :cantidad="3" />
    <div v-else-if="existencias.length > 0" class="tabla-envoltorio">
      <table class="tabla">
        <thead>
          <tr>
            <th>Producto</th>
            <th>Total</th>
            <th class="num">Reservado</th>
            <th class="num">Disponible</th>
            <th>Estado</th>
            <th>Actualizado</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="e in existencias" :key="e.productoId">
            <td>
              <span class="folio">{{ e.nombre }}</span>
              <span class="sub">{{ e.categoria }} · {{ e.unidad }}</span>
            </td>
            <td>
              <form class="captura" @submit.prevent="guardar(e)">
                <input
                  class="form-input"
                  type="number"
                  inputmode="numeric"
                  min="0"
                  step="1"
                  :value="escrito[e.productoId] ?? e.total"
                  :disabled="bloqueado || !e.habilitado"
                  :aria-label="`Total de ${e.nombre}`"
                  @input="
                    escrito[e.productoId] =
                      ($event.target as HTMLInputElement).value === ''
                        ? ''
                        : Number(($event.target as HTMLInputElement).value)
                  "
                />
                <button v-if="cambio(e)" type="submit" class="enlace" :disabled="guardando">
                  Guardar
                </button>
              </form>
            </td>
            <td class="num">{{ e.reservado }}</td>
            <td class="num">
              <strong>{{ e.disponible }}</strong>
            </td>
            <td>
              <span class="mini-tag">
                {{
                  !e.habilitado
                    ? 'No ofrecido'
                    : e.estado === 'DISPONIBLE'
                      ? 'Disponible'
                      : 'Sin existencia'
                }}
              </span>
            </td>
            <td>{{ e.actualizadoEn ? fechaHora(e.actualizadoEn) : '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="empty-block">
      Aquí aparecen los productos autorizados que llevan inventario, como los de tienda y alimentos.
    </p>
  </section>
</template>

<style scoped src="./seccion.css"></style>
<style scoped>
.tabla {
  min-width: 620px;
}

.captura {
  display: flex;
  align-items: center;
  gap: 8px;
}

.captura .form-input {
  width: 84px;
  margin: 0;
}
</style>
