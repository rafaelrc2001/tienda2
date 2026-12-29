<script setup lang="ts">
/**
 * Administración → Centro de Asociados (specs/05-centro-de-asociados.md, 14).
 *
 * - **Asociados**: registro, autorización, ubicación, cobertura y productos.
 * - **Pedidos**: los que surten los asociados, a quién se asignan y su captura.
 * - **Pagos**: los depósitos por validar y los pagos que solicitan.
 * - **Inventario**: la suma de existencias de todos los asociados.
 * - **Productos**: cuánto gana el asociado por cada uno y cómo se opera.
 * - **Categorías**: las de la plataforma y con qué reglas nace un producto.
 * - **Zonas**: las que se pueden elegir como cobertura y qué pide autorización.
 * - **Reportes** y **Conciliación**: qué pasó en un periodo y si todo cuadra.
 * - **Auditoría**: quién cambió qué y cuándo.
 *
 * Las categorías se cargan aquí porque las dos ventanas las usan.
 */
import { onMounted, ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import type { CategoriaPlataforma } from '@/api/tipos'
import TabAsociados from './asociados/TabAsociados.vue'
import TabPedidosAsociados from './asociados/TabPedidosAsociados.vue'
import TabPagosAsociados from './asociados/TabPagosAsociados.vue'
import TabReportesAsociados from './asociados/TabReportesAsociados.vue'
import TabConciliacionAsociados from './asociados/TabConciliacionAsociados.vue'
import TabAuditoriaAsociados from './asociados/TabAuditoriaAsociados.vue'
import TabInventarioAsociados from './asociados/TabInventarioAsociados.vue'
import TabZonasAsociados from './asociados/TabZonasAsociados.vue'
import TabProductosAsociados from './asociados/TabProductosAsociados.vue'
import TabCategoriasAsociados from './asociados/TabCategoriasAsociados.vue'

const ui = useUiStore()
const VENTANAS = [
  { clave: 'asociados', titulo: 'Asociados' },
  { clave: 'pedidos', titulo: 'Pedidos' },
  { clave: 'pagos', titulo: 'Pagos' },
  { clave: 'inventario', titulo: 'Inventario' },
  { clave: 'productos', titulo: 'Productos' },
  { clave: 'categorias', titulo: 'Categorías' },
  { clave: 'zonas', titulo: 'Zonas' },
  { clave: 'reportes', titulo: 'Reportes' },
  { clave: 'conciliacion', titulo: 'Conciliación' },
  { clave: 'auditoria', titulo: 'Auditoría' },
] as const
const ventana = ref<(typeof VENTANAS)[number]['clave']>('asociados')
const categorias = ref<CategoriaPlataforma[]>([])

async function cargarCategorias(): Promise<void> {
  try {
    categorias.value = await http.get<CategoriaPlataforma[]>('/admin/asociados/categorias')
  } catch (fallo) {
    ui.errorDeApi(fallo)
  }
}

onMounted(cargarCategorias)
</script>

<template>
  <div class="pantalla sin-colchon">
    <RouterLink to="/admin" class="admin-back-inline">← Volver al menú</RouterLink>

    <div class="subtab-row">
      <button
        v-for="v in VENTANAS"
        :key="v.clave"
        type="button"
        class="subtab"
        :class="{ active: ventana === v.clave }"
        @click="ventana = v.clave"
      >
        {{ v.titulo }}
      </button>
    </div>

    <TabAsociados v-show="ventana === 'asociados'" />
    <TabPedidosAsociados v-if="ventana === 'pedidos'" />
    <TabPagosAsociados v-if="ventana === 'pagos'" />
    <TabInventarioAsociados v-if="ventana === 'inventario'" />
    <TabProductosAsociados
      v-show="ventana === 'productos'"
      :categorias="categorias"
      @cambio="cargarCategorias"
    />
    <TabCategoriasAsociados
      v-show="ventana === 'categorias'"
      :categorias="categorias"
      @actualizadas="categorias = $event"
    />
    <!-- `v-if`: el mapa se arma cuando ya tiene tamaño. -->
    <TabZonasAsociados v-if="ventana === 'zonas'" />
    <TabReportesAsociados v-if="ventana === 'reportes'" :categorias="categorias" />
    <TabConciliacionAsociados v-if="ventana === 'conciliacion'" />
    <TabAuditoriaAsociados v-if="ventana === 'auditoria'" />
  </div>
</template>

<style scoped>
.pantalla {
  padding: 12px 18px 0;
}

.admin-back-inline {
  display: inline-block;
  color: var(--terracotta-dark);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  padding: 0 0 12px;
  text-decoration: none;
}

/* Tantas pestañas no caben en un teléfono sin cortar sus nombres: se deslizan. */
.subtab-row {
  margin: 0 0 14px;
  overflow-x: auto;
  scrollbar-width: none;
}

.subtab-row::-webkit-scrollbar {
  display: none;
}

.subtab {
  flex: 1 0 auto;
  padding: 9px 11px;
}
</style>
