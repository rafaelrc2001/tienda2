<script setup lang="ts">
/** Cuánto deja un producto, para una celda de tabla. */
import { computed } from 'vue'
import { textoGanancia } from '@/views/admin/asociados/etiquetas'
import type { GananciaAsociado } from '@/api/tipos'

const props = defineProps<{ ganancia: GananciaAsociado }>()
const texto = computed(() => textoGanancia(props.ganancia))
</script>

<template>
  <strong>{{ texto.valor }}</strong>
  <span class="sub">{{ texto.detalle }}</span>
</template>
