<script setup lang="ts">
/**
 * Un pedido de asociados: sus datos, quién puede con él y por qué los demás no
 * (spec 05, 7.4). Quién es elegible lo dice la API.
 */
import { computed, onMounted, ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { dinero, fechaHora } from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import type { OrdenDetalle } from '@/api/tipos'
import { ESTADOS_ORDEN } from './etiquetas'

const props = defineProps<{ ordenId: string }>()
defineEmits<{ volver: [] }>()

const ASIGNACION = { RECHAZADA: 'Lo rechazó', RETIRADA: 'Se le retiró' } as const

const ui = useUiStore()
const orden = ref<OrdenDetalle | null>(null)
const ocupado = ref(false)
type Accion = 'retirar' | 'cancelar' | 'validar' | 'no-validar'
/** Lo que pide escribir algo antes: un motivo o, al validar, el folio. */
const pide = ref<Accion | null>(null)
const texto = ref('')
const ruta = `/admin/asociados/ordenes/${props.ordenId}`

const sinDueno = computed(() =>
  ['NUEVA', 'DISPONIBLE', 'RECHAZADA', 'VENCIDA'].includes(orden.value?.estado ?? ''),
)
const enCurso = computed(() => ['ACEPTADA', 'EN_PROCESO'].includes(orden.value?.estado ?? ''))

const porValidar = computed(() => orden.value?.estado === 'POR_VALIDAR')
/** Recarga o pago de servicio: se validan con el folio de quien los ejecutó. */
const esOperacion = computed(() => !!orden.value?.cuentaDestino)

const PREGUNTAS = computed<Record<Accion, { etiqueta: string; boton: string; aviso: string }>>(
  () => ({
    retirar: {
      etiqueta: 'Motivo (opcional)',
      boton: 'Retirar al asociado',
      aviso: 'Se le retiró al asociado',
    },
    cancelar: {
      etiqueta: 'Motivo (opcional)',
      boton: 'Cancelar pedido',
      aviso: 'Pedido cancelado',
    },
    validar: { etiqueta: 'Folio del proveedor', boton: 'Ya se hizo', aviso: 'Quedó como hecha' },
    'no-validar': esOperacion.value
      ? {
          etiqueta: 'Por qué no se pudo (lo va a leer el asociado)',
          boton: 'Regresar el cargo',
          aviso: 'Se le regresó el cargo',
        }
      : {
          etiqueta: 'Qué hay que corregir (lo va a leer el asociado)',
          boton: 'Pedir corrección',
          aviso: 'Se devolvió a corregir',
        },
  }),
)

const datos = computed(() => {
  const o = orden.value
  if (!o) return []
  return [
    ['Estado', ESTADOS_ORDEN[o.estado]],
    ['Categoría', o.categoria],
    ['Producto', o.lineas.map((l) => `${l.cantidad} × ${l.nombre}`).join(', ')],
    ['Asociado', o.asociado?.nombre],
    ['Número', o.cuentaDestino],
    ['Importe', o.importe > 0 ? dinero(o.importe) : null],
    [
      o.vendeLoSuyo ? 'Le queda de su venta' : 'Ganancia',
      o.ganancia === null ? null : dinero(o.ganancia),
    ],
    ['Comisión', o.comision > 0 ? dinero(o.comision) : null],
    ['Folio del proveedor', o.referenciaEjecucion],
    ['Cliente', [o.contactoNombre, o.contactoTelefono].filter(Boolean).join(' · ')],
    ['Dirección', [o.direccion, o.referencias].filter(Boolean).join(' · ')],
    ['Para cuándo', o.tiempoEstimado],
    [
      'Instrucciones',
      [o.instrucciones, ...o.lineas.map((l) => l.instrucciones)].filter(Boolean).join(' · '),
    ],
    ['Vence', o.venceEn && fechaHora(o.venceEn)],
    ['Creado', fechaHora(o.creadoEn)],
    ['Motivo', o.motivo],
  ].filter(([, valor]) => valor)
})

async function cargar(): Promise<void> {
  try {
    orden.value = await http.get<OrdenDetalle>(ruta)
  } catch (fallo) {
    ui.errorDeApi(fallo)
  }
}
onMounted(cargar)

async function hacer(accion: string, aviso: string, cuerpo?: object): Promise<void> {
  if (ocupado.value) return
  ocupado.value = true
  try {
    orden.value = await http.post<OrdenDetalle>(`${ruta}/${accion}`, cuerpo)
    pide.value = null
    texto.value = ''
    ui.exito(aviso)
  } catch (fallo) {
    ui.errorDeApi(fallo)
    await cargar()
  } finally {
    ocupado.value = false
  }
}

function confirmar(): void {
  if (!pide.value) return
  const campo = pide.value === 'validar' ? 'referencia' : 'motivo'
  void hacer(pide.value, PREGUNTAS.value[pide.value].aviso, { [campo]: texto.value })
}
</script>

<template>
  <div>
    <button type="button" class="volver" @click="$emit('volver')">← Pedidos</button>
    <SkeletonList v-if="!orden" :cantidad="3" />
    <template v-else>
      <h2 class="titulo">{{ orden.folio }}</h2>
      <div class="tabla-envoltorio">
        <table class="tabla ficha">
          <tbody>
            <tr v-for="[nombre, valor] in datos" :key="nombre ?? ''">
              <th>{{ nombre }}</th>
              <td>{{ valor }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <form v-if="pide" class="zona-captura bloque" @submit.prevent="confirmar">
        <label class="form-label" for="dp-texto">{{ PREGUNTAS[pide].etiqueta }}</label>
        <input
          id="dp-texto"
          v-model="texto"
          class="form-input"
          :maxlength="pide === 'validar' ? 80 : 200"
          :minlength="pide === 'no-validar' ? 5 : undefined"
          :required="pide === 'validar' || pide === 'no-validar'"
          autocomplete="off"
        />
        <div class="modal-actions">
          <button type="button" class="btn-cancel" @click="pide = null">Volver</button>
          <button type="submit" class="btn-primary" :disabled="ocupado">
            {{ PREGUNTAS[pide].boton }}
          </button>
        </div>
      </form>
      <div v-else-if="porValidar" class="acciones">
        <button v-if="esOperacion" type="button" class="btn-primary" @click="pide = 'validar'">
          Ya se hizo
        </button>
        <button
          v-else
          type="button"
          class="btn-primary"
          :disabled="ocupado"
          @click="hacer('validar', 'Trámite validado', {})"
        >
          Validar y pagar
        </button>
        <button type="button" class="btn-secondary" @click="pide = 'no-validar'">
          {{ esOperacion ? 'No se pudo hacer' : 'Pedir corrección' }}
        </button>
      </div>
      <div v-else-if="sinDueno || enCurso" class="acciones">
        <button
          v-if="sinDueno"
          type="button"
          class="btn-primary"
          :disabled="ocupado"
          @click="hacer('reofrecer', 'Se volvió a ofrecer')"
        >
          Volver a ofrecer
        </button>
        <button
          v-if="sinDueno && orden.dePedido"
          type="button"
          class="btn-secondary"
          :disabled="ocupado"
          @click="hacer('bodega', 'El pedido pasó a Operaciones')"
        >
          Surtir desde bodega
        </button>
        <button v-if="enCurso" type="button" class="btn-secondary" @click="pide = 'retirar'">
          Retirar al asociado
        </button>
        <button
          v-if="!orden.dePedido"
          type="button"
          class="btn-secondary"
          @click="pide = 'cancelar'"
        >
          Cancelar pedido
        </button>
      </div>
      <p v-if="orden.dePedido && (sinDueno || enCurso)" class="nota">
        Para cancelarlo, cancela el pedido en Finanzas.
      </p>

      <template v-if="sinDueno">
        <h3 class="titulo">Asociados</h3>
        <div v-if="orden.candidatos.length > 0" class="tabla-envoltorio">
          <table class="tabla candidatos">
            <thead>
              <tr>
                <th>Asociado</th>
                <th class="num">Distancia</th>
                <th class="num">En curso</th>
                <th>Puede</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <tr v-for="c in orden.candidatos" :key="c.id">
                <td>
                  <span class="folio">{{ c.nombre }}</span>
                  <span
                    v-if="c.asignacion === 'RECHAZADA' || c.asignacion === 'RETIRADA'"
                    class="sub"
                  >
                    {{ ASIGNACION[c.asignacion] }}
                  </span>
                </td>
                <td class="num">{{ c.distanciaKm === null ? '—' : `${c.distanciaKm} km` }}</td>
                <td class="num">{{ c.enCurso }}</td>
                <td>{{ c.motivo ?? 'Sí' }}</td>
                <td>
                  <button
                    v-if="!c.motivo"
                    type="button"
                    class="enlace"
                    :disabled="ocupado"
                    @click="hacer('asignar', `Asignado a ${c.nombre}`, { asociadoId: c.id })"
                  >
                    Asignar
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="empty-block">No hay asociados activos.</p>
      </template>
    </template>
  </div>
</template>

<style scoped>
.volver {
  background: none;
  border: none;
  padding: 0 0 10px;
  color: var(--terracotta-dark);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  cursor: pointer;
}

.titulo {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 15px;
  margin: 0 0 8px;
}

h3.titulo {
  font-size: 14px;
  margin-top: 16px;
}

.ficha th {
  width: 32%;
  padding: 10px 12px;
  text-align: left;
  vertical-align: top;
}

.ficha td {
  white-space: normal;
  overflow-wrap: anywhere;
}

.candidatos {
  min-width: 480px;
}

.bloque {
  margin-top: 12px;
}

.acciones {
  display: grid;
  gap: 8px;
  margin-top: 12px;
}

.nota {
  font-size: 11.5px;
  color: var(--muted);
  margin: 8px 0 0;
}
</style>
