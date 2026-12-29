<script setup lang="ts">
/** Una tabla tal como la arma la API, con su total. Aquí no se suma nada. */
import { dinero } from '@/utils/formato'
import type { TablaReporte } from '@/api/tipos'

defineProps<{ tabla: TablaReporte }>()

function celda(valor: string | number | null, formato: string): string {
  if (valor === null) return ''
  if (typeof valor === 'string') return valor
  if (formato === 'dinero') return dinero(valor)
  return formato === 'porcentaje' ? `${valor}%` : String(valor)
}
</script>

<template>
  <div class="tabla-envoltorio">
    <table class="tabla" :style="{ minWidth: `${tabla.columnas.length * 105}px` }">
      <thead>
        <tr>
          <th v-for="c in tabla.columnas" :key="c.titulo" :class="{ num: c.formato !== 'texto' }">
            {{ c.titulo }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(fila, i) in tabla.filas" :key="i">
          <td
            v-for="(valor, j) in fila"
            :key="j"
            :class="{ num: tabla.columnas[j].formato !== 'texto' }"
          >
            <span v-if="j === 0" class="folio">{{ valor }}</span>
            <template v-else>{{ celda(valor, tabla.columnas[j].formato) }}</template>
          </td>
        </tr>
        <tr v-if="tabla.total">
          <td
            v-for="(valor, j) in tabla.total"
            :key="j"
            :class="{ num: tabla.columnas[j].formato !== 'texto' }"
          >
            <strong>{{ celda(valor, tabla.columnas[j].formato) }}</strong>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.tabla td:not(.num) {
  max-width: 220px;
  white-space: normal;
  overflow-wrap: anywhere;
}

/* El título más largo no estira su columna: se parte. */
.tabla th {
  white-space: normal;
  vertical-align: bottom;
}
</style>
