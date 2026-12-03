<script setup lang="ts">
/**
 * La cabeza de un corte de caja: folio, cajero, tienda, cuándo se cortó y en
 * qué va en Finanzas. La comparten Finanzas → Cortes → corte de caja y el
 * detalle de un turno en PDV → Corte de caja.
 */
import { fechaHora } from '@/utils/formato'
import { nombreEstadoCorte } from '@/views/admin/rutas/liquidacion'
import type { TurnoPdv } from '@/api/tipos'

defineProps<{ turno: TurnoPdv }>()
</script>

<template>
  <header class="cabeza">
    <div class="datos">
      <p class="titulo">{{ turno.folio }}</p>
      <p class="cuenta">
        🏪 {{ turno.cajero }} · {{ turno.tienda.nombre }} ·
        <template v-if="turno.cerradoEn">corte {{ fechaHora(turno.cerradoEn) }}</template>
        <template v-else>abierto {{ fechaHora(turno.abiertoEn) }}</template>
      </p>
    </div>
    <span class="mini-tag" :class="{ cerrado: turno.corte?.estado === 'CERRADO' }">
      {{ turno.corte ? nombreEstadoCorte(turno.corte.estado) : 'Abierto' }}
    </span>
  </header>
</template>

<style scoped>
.cabeza {
  display: flex;
  align-items: center;
  gap: 10px 16px;
  background: var(--white);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow);
  border-left: 4px solid var(--verde);
  padding: 12px 14px;
}

.datos {
  flex: 1;
  min-width: 0;
}

.titulo {
  margin: 0;
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 15px;
  color: var(--ink);
}

.cuenta {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.mini-tag {
  flex: none;
}

.mini-tag.cerrado {
  background: color-mix(in srgb, var(--verde) 15%, var(--white));
  color: var(--verde-compra);
}
</style>
