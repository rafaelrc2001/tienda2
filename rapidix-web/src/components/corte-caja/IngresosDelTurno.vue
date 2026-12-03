<script setup lang="ts">
/**
 * Lo que un turno del punto de venta cobró, por forma de pago, y la entrega de
 * su efectivo: lo que dice el sistema, lo que contó el cajero, lo que aceptó
 * Finanzas y lo que entregó después.
 *
 * Solo pinta. Lo comparten Finanzas → Cortes → corte de caja, que mete su
 * botón «Aceptar dinero» en el hueco `acciones`, y el detalle de un turno en
 * el PDV, que lo deja vacío: desde el punto de venta no se acepta dinero.
 *
 * La entrega de efectivo solo sale con el turno ya cortado: antes no hay nada
 * contado ni entregado.
 */
import { computed } from 'vue'
import { dinero, fechaHora } from '@/utils/formato'
import { centavos } from '@/views/admin/rutas/liquidacion'
import type { TurnoPdv } from '@/api/tipos'

const props = withDefaults(
  defineProps<{
    turno: TurnoPdv
    /** Falso cuando el título ya lo pone quien lo envuelve (el desplegable del PDV). */
    conTitulo?: boolean
  }>(),
  { conTitulo: true },
)

/** El adeudo del cajero, ya con la tolerancia. */
const adeudo = computed(() => Math.max(0, centavos(props.turno.corte?.saldoPendiente ?? 0)))
</script>

<template>
  <div class="ingresos-del-turno">
    <!-- De dónde sale la cifra: lo que el turno cobró, por forma de pago. -->
    <section class="paso">
      <h3 v-if="conTitulo" class="paso-titulo">Ingresos del turno</h3>
      <table class="tabla-lineas">
        <tbody>
          <tr class="fuerte">
            <td>Efectivo</td>
            <td class="num">{{ dinero(turno.totales.efectivo) }}</td>
          </tr>
          <tr>
            <td>Transferencia</td>
            <td class="num">{{ dinero(turno.totales.transferencia) }}</td>
          </tr>
          <tr>
            <td>Monedero electrónico</td>
            <td class="num">{{ dinero(turno.totales.billetera) }}</td>
          </tr>
          <tr>
            <td>Crédito</td>
            <td class="num">{{ dinero(turno.totales.credito) }}</td>
          </tr>
        </tbody>
        <!-- El total general va al final, separado: es la suma de las formas de pago. -->
        <tfoot>
          <tr class="total-general">
            <td>Total vendido ({{ turno.totales.vendidos }})</td>
            <td class="num">{{ dinero(turno.totales.totalVendido) }}</td>
          </tr>
        </tfoot>
      </table>
    </section>

    <!-- El dinero: lo contado primero y, si quedó adeudo, lo que entregó después. -->
    <section v-if="turno.corte" class="paso">
      <h3 class="paso-titulo">Entrega de efectivo</h3>
      <table class="tabla-lineas">
        <tbody>
          <tr>
            <td>Dice el sistema</td>
            <td class="num">{{ dinero(turno.totales.efectivo) }}</td>
          </tr>
          <tr>
            <td>Contó el cajero</td>
            <td class="num">{{ dinero(turno.efectivoDeclarado ?? 0) }}</td>
          </tr>
          <tr v-if="centavos(turno.diferencia ?? 0) !== 0">
            <td>Diferencia</td>
            <td class="num" :class="{ falta: (turno.diferencia ?? 0) < 0 }">
              {{ dinero(turno.diferencia ?? 0) }}
            </td>
          </tr>
          <tr v-if="turno.corte.efectivoRecibido !== null">
            <td>
              Aceptado por {{ turno.corte.recibidoPorNombre ?? '—' }} ·
              {{ fechaHora(turno.corte.recibidoEn) }}
            </td>
            <td class="num abono">{{ dinero(turno.corte.efectivoRecibido) }}</td>
          </tr>
          <tr v-if="turno.corte.recibidoEn" class="fuerte">
            <td>Adeudo</td>
            <td class="num" :class="{ falta: adeudo > 0 }">{{ dinero(adeudo) }}</td>
          </tr>
        </tbody>
      </table>

      <div v-if="turno.corte.abonos.length > 0" class="desplaza">
        <table class="tabla-lineas">
          <thead>
            <tr>
              <th>Entregó después</th>
              <th>Nota</th>
              <th>Estatus</th>
              <th class="num">Monto</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="abono in turno.corte.abonos" :key="abono.id">
              <td class="fecha">{{ fechaHora(abono.creadoEn) }}</td>
              <td>{{ abono.nota ?? '—' }}</td>
              <td>{{ abono.aceptadoEn ? 'Aceptado' : 'Por aceptar' }}</td>
              <td class="num" :class="{ abono: abono.aceptadoEn }">
                {{ dinero(abono.monto) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Lo que puede hacer quien mira: en Finanzas, aceptar el dinero. -->
      <slot name="acciones" :adeudo="adeudo" />
    </section>

    <p v-if="turno.notas" class="notas">📝 {{ turno.notas }}</p>
  </div>
</template>

<style scoped>
/* Las tablas anchas (abonos) se desplazan dentro de su caja en el teléfono. */
.desplaza {
  overflow-x: auto;
}

.desplaza > .tabla-lineas {
  margin-top: 10px;
}

/* Toda la fila en negritas y una línea marcada que la separa del desglose. */
.tabla-lineas tr.total-general td {
  font-family: var(--font-heading);
  font-weight: 800;
  color: var(--ink);
  border-top: 2px solid var(--ink);
  padding-top: 8px;
}

.tabla-lineas td.falta {
  color: var(--rojo);
}

/* Cada bloque, separado del siguiente por una línea. */
.paso + .paso {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.paso-titulo {
  margin: 0 0 6px;
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 12.5px;
  color: var(--ink);
}

.tabla-lineas .fecha {
  white-space: nowrap;
  color: var(--muted);
}

.tabla-lineas .abono {
  font-family: var(--font-heading);
  font-weight: 700;
  color: var(--verde-dark);
}

.notas {
  margin: 12px 0 0;
  font-size: 12px;
  color: var(--ink);
  line-height: 1.45;
}
</style>
