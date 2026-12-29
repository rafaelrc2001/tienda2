<script setup lang="ts">
/**
 * Centro de Asociados → «Inventario»: el inventario general, que es la suma de
 * lo publicable de todos los asociados. Cada renglón se abre para ver de quién es.
 */
import { onMounted, ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { fechaHora } from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import type { ExistenciaGeneral } from '@/api/tipos'

const ui = useUiStore()
const productos = ref<ExistenciaGeneral[]>([])
const cargando = ref(true)
const abierto = ref<string | null>(null)

onMounted(async () => {
  try {
    productos.value = await http.get<ExistenciaGeneral[]>('/admin/asociados/inventario')
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    cargando.value = false
  }
})
</script>

<template>
  <div>
    <p class="nota">
      Suma de lo que tienen los asociados activos en productos autorizados. No incluye la bodega.
    </p>
    <SkeletonList v-if="cargando" :cantidad="4" />
    <div v-else-if="productos.length > 0" class="tabla-envoltorio">
      <table class="tabla">
        <thead>
          <tr>
            <th>Producto</th>
            <th class="num">Total</th>
            <th class="num">Reservado</th>
            <th class="num">Disponible</th>
            <th />
          </tr>
        </thead>
        <tbody>
          <template v-for="p in productos" :key="p.productoId">
            <tr :class="{ 'con-detalle': abierto === p.productoId }">
              <td>
                <span class="folio">{{ p.nombre }}</span>
                <span class="sub">{{ p.categoria }} · {{ p.unidad }}</span>
              </td>
              <td class="num">{{ p.total }}</td>
              <td class="num">{{ p.reservado }}</td>
              <td class="num">
                <strong>{{ p.disponible }}</strong>
              </td>
              <td>
                <button
                  type="button"
                  class="enlace"
                  :aria-expanded="abierto === p.productoId"
                  @click="abierto = abierto === p.productoId ? null : p.productoId"
                >
                  {{ abierto === p.productoId ? 'Ocultar' : `Asociados: ${p.asociados.length}` }}
                </button>
              </td>
            </tr>
            <tr v-if="abierto === p.productoId" class="fila-detalle">
              <td colspan="5">
                <table class="tabla-lineas">
                  <thead>
                    <tr>
                      <th>Asociado</th>
                      <th class="num">Total</th>
                      <th class="num">Reservado</th>
                      <th class="num">Disponible</th>
                      <th>Actualizado</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="a in p.asociados" :key="a.id">
                      <td>{{ a.nombre }}</td>
                      <td class="num">{{ a.total }}</td>
                      <td class="num">{{ a.reservado }}</td>
                      <td class="num">{{ a.disponible }}</td>
                      <td>{{ fechaHora(a.actualizadoEn) }}</td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
    <p v-else class="empty-block">Ningún asociado activo ha registrado existencias.</p>
  </div>
</template>

<style scoped>
.nota {
  font-size: 11.5px;
  color: var(--muted);
  margin: 0 0 10px;
}

.tabla {
  min-width: 520px;
}
</style>
