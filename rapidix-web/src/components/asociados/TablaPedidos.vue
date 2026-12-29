<script setup lang="ts">
/**
 * Los pedidos del asociado en tabla. Al abrir uno sale lo demás (spec 05, 7.3)
 * y, en el espacio `acciones`, lo que se puede hacer con él.
 */
import { ref } from 'vue'
import { dinero, fechaHora } from '@/utils/formato'
import { ESTADOS_ORDEN } from '@/views/admin/asociados/etiquetas'
import type { OrdenDelAsociado } from '@/api/tipos'

defineProps<{ ordenes: OrdenDelAsociado[] }>()
const abierta = ref<string | null>(null)

const donde = (o: OrdenDelAsociado): string =>
  [o.zona, o.distanciaKm !== null && `a ${o.distanciaKm} km`].filter(Boolean).join(' · ') || '—'

function mapa(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
}
</script>

<template>
  <div class="tabla-envoltorio">
    <table class="tabla">
      <thead>
        <tr>
          <th>Pedido</th>
          <th>Producto</th>
          <th class="num">Ganas</th>
          <th />
        </tr>
      </thead>
      <tbody>
        <template v-for="o in ordenes" :key="o.id">
          <tr :class="{ 'con-detalle': abierta === o.id }">
            <td>
              <span class="folio">{{ o.folio }}</span>
              <span class="sub">{{ o.categoria }}</span>
            </td>
            <td>
              <span v-for="(l, i) in o.lineas" :key="i" class="linea">
                {{ l.cantidad }} × {{ l.nombre }}
              </span>
            </td>
            <td class="num">
              <strong>{{ o.ganancia === null ? '—' : dinero(o.ganancia) }}</strong>
              <span v-if="o.vendeLoSuyo" class="sub">de tu venta</span>
            </td>
            <td>
              <button
                type="button"
                class="enlace"
                :aria-expanded="abierta === o.id"
                @click="abierta = abierta === o.id ? null : o.id"
              >
                {{ abierta === o.id ? 'Ocultar' : 'Ver' }}
              </button>
            </td>
          </tr>
          <tr v-if="abierta === o.id" class="fila-detalle">
            <td colspan="4">
              <table class="tabla-lineas">
                <tbody>
                  <tr>
                    <th>Estado</th>
                    <td>{{ ESTADOS_ORDEN[o.estado] }}</td>
                  </tr>
                  <tr v-if="o.motivo">
                    <th>{{ o.estado === 'CANCELADA' ? 'Motivo' : 'Por corregir' }}</th>
                    <td>{{ o.motivo }}</td>
                  </tr>
                  <tr v-if="o.cuentaDestino">
                    <th>Número</th>
                    <td>{{ o.cuentaDestino }}</td>
                  </tr>
                  <tr v-if="o.importe > 0 && (o.vendeLoSuyo || o.cuentaDestino)">
                    <th>Importe</th>
                    <td>{{ dinero(o.importe) }}</td>
                  </tr>
                  <tr v-if="o.comision > 0">
                    <th>Comisión</th>
                    <td>
                      {{ dinero(o.comision)
                      }}{{ o.cuentaDestino ? '' : ', ya descontada de lo que ganas' }}
                    </td>
                  </tr>
                  <template v-if="o.entrega">
                    <tr>
                      <th>Entregar a</th>
                      <td>
                        {{ o.entrega.nombre ?? '—' }}
                        <a v-if="o.entrega.telefono" :href="`tel:${o.entrega.telefono}`">
                          {{ o.entrega.telefono }}
                        </a>
                      </td>
                    </tr>
                    <tr>
                      <th>Dirección</th>
                      <td>
                        {{ o.entrega.direccion }}
                        <span v-if="o.entrega.referencias" class="sub">
                          {{ o.entrega.referencias }}
                        </span>
                        <a
                          v-if="o.entrega.lat !== null && o.entrega.lng !== null"
                          :href="mapa(o.entrega.lat, o.entrega.lng)"
                          target="_blank"
                          rel="noopener"
                        >
                          Abrir en el mapa
                        </a>
                      </td>
                    </tr>
                    <tr v-if="o.entrega.porCobrar > 0">
                      <th>Cobrar al entregar</th>
                      <td>
                        <strong>{{ dinero(o.entrega.porCobrar) }}</strong> en efectivo
                      </td>
                    </tr>
                  </template>
                  <tr v-else-if="!o.cuentaDestino">
                    <th>Zona</th>
                    <td>{{ donde(o) }}</td>
                  </tr>
                  <tr v-if="o.tiempoEstimado">
                    <th>Para cuándo</th>
                    <td>{{ o.tiempoEstimado }}</td>
                  </tr>
                  <tr v-if="o.instrucciones || o.lineas.some((l) => l.instrucciones)">
                    <th>Instrucciones</th>
                    <td>
                      <span v-if="o.instrucciones" class="linea">{{ o.instrucciones }}</span>
                      <template v-for="(l, i) in o.lineas" :key="i">
                        <span v-if="l.instrucciones" class="linea">
                          {{ l.nombre }}: {{ l.instrucciones }}
                        </span>
                      </template>
                    </td>
                  </tr>
                  <tr v-if="o.venceEn">
                    <th>Acepta antes de</th>
                    <td>{{ fechaHora(o.venceEn) }}</td>
                  </tr>
                </tbody>
              </table>
              <p v-if="o.bloqueo" class="bloqueo">{{ o.bloqueo }}</p>
              <slot name="acciones" :orden="o" />
            </td>
          </tr>
        </template>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.linea {
  display: block;
}

.tabla-lineas {
  width: 100%;
}

.tabla-lineas th {
  width: 34%;
  text-align: left;
  vertical-align: top;
}

.tabla-lineas td {
  white-space: normal;
  overflow-wrap: anywhere;
}

.tabla-lineas a {
  display: block;
  color: var(--terracotta-dark);
  font-weight: 700;
  padding: 4px 0;
}

.bloqueo {
  margin: 8px 0 0;
  font-size: 12px;
  font-weight: 700;
  color: var(--terracotta-dark);
}
</style>
