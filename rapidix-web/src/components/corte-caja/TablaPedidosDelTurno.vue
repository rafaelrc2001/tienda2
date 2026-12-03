<script setup lang="ts">
/**
 * Los pedidos de un turno del punto de venta, para saber de dónde viene cada
 * cifra del corte. Solo lectura.
 *
 * Finanzas la usa completa y se desplaza de lado en el teléfono. El detalle
 * del turno en el PDV la pide `compacta`: sin Estatus —un turno cortado no
 * tiene pedidos a medias— y con los espacios justos para caber entera en el
 * teléfono, sin scroll de lado. Ahí la fecha y el estado del pago bajan a un
 * segundo renglón en vez de ensanchar la columna.
 */
import {
  dinero,
  fechaNumerica,
  nombreEstadoPago,
  nombreEstadoPedido,
  nombreMetodoPago,
} from '@/utils/formato'
import type { Pedido } from '@/api/tipos'

defineProps<{ pedidos: Pedido[]; compacta?: boolean }>()
</script>

<template>
  <table class="tabla-lineas pedidos" :class="{ compacta }">
    <thead>
      <tr>
        <th>Pedido</th>
        <th>Fecha</th>
        <th>Cliente</th>
        <th>Pago</th>
        <th v-if="!compacta">Estatus</th>
        <th class="num">Total</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="pedido in pedidos" :key="pedido.id">
        <td class="fecha">{{ pedido.folio }}</td>
        <td class="fecha">{{ fechaNumerica(pedido.creadoEn) }}</td>
        <td>{{ pedido.clienteNombre }}</td>
        <td>
          {{ nombreMetodoPago(pedido.pago.metodo) }}<template v-if="!compacta"> · </template>
          <span :class="{ sub: compacta }">{{ nombreEstadoPago(pedido.pago.estado) }}</span>
        </td>
        <td v-if="!compacta">{{ nombreEstadoPedido(pedido.estado, pedido.pago.estado) }}</td>
        <td class="num">{{ dinero(pedido.total) }}</td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.tabla-lineas.pedidos {
  min-width: 560px;
}

.tabla-lineas .fecha {
  white-space: nowrap;
  color: var(--muted);
}

/* Compacta: cabe en el ancho del teléfono. Letra un punto menor, poco aire
   entre columnas y la fecha («02/12/26 21:21») parte en día y hora. */
.tabla-lineas.pedidos.compacta {
  min-width: 0;
  font-size: 11px;
}

.compacta th,
.compacta td {
  padding: 4px 3px;
  vertical-align: top;
}

/* Las orillas sin aire, como en `.tabla-lineas`: el de arriba lo pisaría. */
.compacta th:first-child,
.compacta td:first-child {
  padding-left: 0;
}

.compacta th:last-child,
.compacta td:last-child {
  padding-right: 0;
}

.compacta th {
  font-size: 9px;
}

.compacta td.fecha:nth-child(2) {
  white-space: normal;
}

.compacta .sub {
  display: block;
  font-size: 10px;
  color: var(--muted);
}
</style>
