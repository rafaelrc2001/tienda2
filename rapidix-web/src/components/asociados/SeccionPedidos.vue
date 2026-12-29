<script setup lang="ts">
/**
 * Panel de operaciones del asociado (spec 05, 7).
 *
 * Quién ve qué pedido lo decide la API, y cada acción devuelve el panel entero:
 * aquí no se mueve ningún estado. Como los pedidos llegan solos, se vuelve a
 * leer cada medio minuto mientras la pantalla está a la vista.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import SkeletonList from '@/components/SkeletonList.vue'
import { dinero } from '@/utils/formato'
import type { OrdenDelAsociado, PanelOperaciones, SolicitudOperacion } from '@/api/tipos'
import FormularioOperacion from './FormularioOperacion.vue'
import TablaPedidos from './TablaPedidos.vue'
import TextoGanancia from './TextoGanancia.vue'

const CADA_MS = 30_000

const ui = useUiStore()
const panel = ref<PanelOperaciones | null>(null)
const fallo = ref(false)
const ocupado = ref(false)
/** Lo escrito en el tope; vacío es sin tope. */
const tope = ref<number | ''>('')
/** El pedido que se va a rechazar o devolver, y por qué. */
const dejando = ref<string | null>(null)
const motivo = ref('')
/** La recarga o el servicio que se está pidiendo. */
const pidiendo = ref<string | null>(null)
const operacion = computed(() =>
  panel.value?.operaciones.find((p) => p.productoId === pidiendo.value),
)
let reloj: number | undefined

function recibir(nuevo: PanelOperaciones): void {
  panel.value = nuevo
  tope.value = nuevo.maxOrdenes ?? ''
}

async function cargar(): Promise<void> {
  fallo.value = false
  try {
    recibir(await http.get<PanelOperaciones>('/asociado/ordenes'))
  } catch (error) {
    fallo.value = true
    ui.errorDeApi(error)
  }
}

/** En silencio: que se caiga la red un momento no debe llenar de avisos. */
async function refrescar(): Promise<void> {
  // Mientras se escribe el tope no se pisa.
  if (document.hidden || ocupado.value || tope.value !== (panel.value?.maxOrdenes ?? '')) return
  try {
    const nuevo = await http.get<PanelOperaciones>('/asociado/ordenes')
    if (!ocupado.value) panel.value = nuevo
  } catch {
    // La siguiente vuelta lo intenta otra vez.
  }
}

onMounted(() => {
  void cargar()
  reloj = window.setInterval(refrescar, CADA_MS)
  document.addEventListener('visibilitychange', refrescar)
})
onBeforeUnmount(() => {
  window.clearInterval(reloj)
  document.removeEventListener('visibilitychange', refrescar)
})

async function hacer(pedir: () => Promise<PanelOperaciones>, aviso: string): Promise<boolean> {
  if (ocupado.value) return false
  ocupado.value = true
  try {
    recibir(await pedir())
    dejando.value = null
    motivo.value = ''
    ui.exito(aviso)
    return true
  } catch (error) {
    ui.errorDeApi(error)
    // Lo tomó otro o cambió: se enseña cómo quedó.
    await http
      .get<PanelOperaciones>('/asociado/ordenes')
      .then(recibir)
      .catch(() => undefined)
    return false
  } finally {
    ocupado.value = false
  }
}

function mover(o: OrdenDelAsociado, accion: string, aviso: string, cuerpo?: object): void {
  void hacer(() => http.post(`/asociado/ordenes/${o.id}/${accion}`, cuerpo), aviso)
}

function dejar(o: OrdenDelAsociado): void {
  const suyo = o.estado === 'ACEPTADA'
  mover(o, suyo ? 'devolver' : 'rechazar', suyo ? 'Pedido devuelto' : 'Pedido rechazado', {
    motivo: motivo.value,
  })
}

/** Unos trámites los revisa la plataforma antes de pagarlos: lo dice cómo quedó. */
async function completar(o: OrdenDelAsociado): Promise<void> {
  if (ocupado.value) return
  await hacer(() => http.post(`/asociado/ordenes/${o.id}/completar`), 'Pedido terminado')
}

async function operar(solicitud: SolicitudOperacion): Promise<void> {
  const hecho = await hacer(
    () => http.post('/asociado/ordenes/operaciones', solicitud),
    'Solicitud enviada',
  )
  if (hecho) pidiendo.value = null
}

function disponibilidad(disponible: boolean): void {
  void hacer(
    () =>
      http.put('/asociado/ordenes/disponibilidad', {
        disponible,
        maxOrdenes: tope.value === '' ? null : tope.value,
      }),
    disponible ? 'Estás recibiendo pedidos' : 'Ya no recibes pedidos nuevos',
  )
}
</script>

<template>
  <div v-if="panel">
    <div class="toggle-row">
      <div>
        <p class="t-lbl">Recibir pedidos</p>
        <p class="t-sub">Apágalo cuando no puedas atender. Los que ya aceptaste siguen.</p>
      </div>
      <label class="switch">
        <input
          type="checkbox"
          :checked="panel.disponible"
          :disabled="ocupado"
          aria-label="Recibir pedidos"
          @change="disponibilidad(($event.target as HTMLInputElement).checked)"
        />
        <span class="slider-switch" />
      </label>
    </div>
    <form class="zona-captura tope" @submit.prevent="disponibilidad(panel.disponible)">
      <label class="form-label" for="ped-tope">Pedidos que atiendes a la vez</label>
      <div class="renglon">
        <input
          id="ped-tope"
          v-model.number="tope"
          class="form-input"
          type="number"
          inputmode="numeric"
          min="1"
          step="1"
          placeholder="Sin tope"
        />
        <button
          v-if="tope !== (panel.maxOrdenes ?? '')"
          type="submit"
          class="btn-primary"
          :disabled="ocupado"
        >
          Guardar
        </button>
      </div>
    </form>

    <section>
      <h2 class="titulo">Disponibles para aceptar</h2>
      <TablaPedidos v-if="panel.ofrecidas.length > 0" :ordenes="panel.ofrecidas">
        <template #acciones="{ orden }">
          <form v-if="dejando === orden.id" class="dejar" @submit.prevent="dejar(orden)">
            <input
              v-model="motivo"
              class="form-input"
              maxlength="300"
              aria-label="Motivo"
              placeholder="Motivo (opcional)"
            />
            <div class="modal-actions">
              <button type="button" class="btn-cancel" @click="dejando = null">Volver</button>
              <button type="submit" class="btn-primary" :disabled="ocupado">Rechazar</button>
            </div>
          </form>
          <div v-else class="modal-actions">
            <button type="button" class="btn-cancel" @click="dejando = orden.id">Rechazar</button>
            <button
              type="button"
              class="btn-primary"
              :disabled="ocupado"
              @click="mover(orden, 'aceptar', 'Pedido aceptado')"
            >
              Aceptar
            </button>
          </div>
        </template>
      </TablaPedidos>
      <p v-else class="empty-block">
        {{
          panel.disponible
            ? 'Aquí llegan los pedidos de tu zona y de tus productos.'
            : 'No estás recibiendo pedidos.'
        }}
      </p>
      <p v-if="panel.sinCredito > 0" class="nota aviso">
        {{
          panel.sinCredito === 1
            ? 'Hay 1 pedido más que pasaría tu límite de deuda.'
            : `Hay ${panel.sinCredito} pedidos más que pasarían tu límite de deuda.`
        }}
        Baja lo que debes o pide que te amplíen el límite para tomarlos.
      </p>
    </section>

    <section v-if="panel.enCurso.length > 0">
      <h2 class="titulo">Tus pedidos en curso</h2>
      <TablaPedidos :ordenes="panel.enCurso">
        <template #acciones="{ orden }">
          <form v-if="dejando === orden.id" class="dejar" @submit.prevent="dejar(orden)">
            <input
              v-model="motivo"
              class="form-input"
              maxlength="300"
              aria-label="Motivo"
              placeholder="Motivo (opcional)"
            />
            <div class="modal-actions">
              <button type="button" class="btn-cancel" @click="dejando = null">Volver</button>
              <button type="submit" class="btn-primary" :disabled="ocupado">Devolver pedido</button>
            </div>
          </form>
          <div v-else-if="orden.estado === 'ACEPTADA'" class="modal-actions">
            <button type="button" class="btn-cancel" @click="dejando = orden.id">Devolver</button>
            <button
              type="button"
              class="btn-primary"
              :disabled="ocupado || !!orden.bloqueo"
              @click="mover(orden, 'iniciar', 'Pedido en proceso')"
            >
              Empezar
            </button>
          </div>
          <p v-else-if="orden.estado === 'POR_VALIDAR'" class="nota espera">
            {{
              orden.cuentaDestino
                ? 'La plataforma la está haciendo. Si no se puede, se te regresa el cargo.'
                : 'La plataforma lo está revisando. Tu ganancia se abona al validarlo.'
            }}
          </p>
          <div v-else class="modal-actions">
            <button
              type="button"
              class="btn-primary"
              :disabled="ocupado || !!orden.bloqueo"
              @click="completar(orden)"
            >
              Marcar completado
            </button>
          </div>
        </template>
      </TablaPedidos>
    </section>

    <section v-if="panel.operaciones.length > 0">
      <h2 class="titulo">Recargas y pago de servicios</h2>
      <FormularioOperacion
        v-if="operacion"
        :key="operacion.productoId"
        :producto="operacion"
        :ocupado="ocupado"
        @cerrar="pidiendo = null"
        @enviar="operar"
      />
      <div v-else class="tabla-envoltorio">
        <table class="tabla">
          <thead>
            <tr>
              <th>Producto</th>
              <th class="num">Ganas</th>
              <th class="num">Puedes usar</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in panel.operaciones" :key="p.productoId">
              <td>
                <span class="folio">{{ p.nombre }}</span>
                <span class="sub">{{ p.categoria }}</span>
              </td>
              <td class="num ganas">
                <TextoGanancia :ganancia="p.ganancia" />
              </td>
              <td class="num">{{ dinero(p.disponible) }}</td>
              <td>
                <button type="button" class="enlace" @click="pidiendo = p.productoId">Pedir</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="panel.historial.length > 0">
      <h2 class="titulo">Terminados</h2>
      <TablaPedidos :ordenes="panel.historial" />
    </section>
  </div>
  <button v-else-if="fallo" type="button" class="btn-secondary ancho" @click="cargar">
    Reintentar
  </button>
  <SkeletonList v-else :cantidad="4" />
</template>

<style scoped src="./seccion.css"></style>
<style scoped>
.tope {
  margin: 10px 0 16px;
}

.renglon {
  display: flex;
  gap: 8px;
}

.renglon .form-input {
  flex: 1;
  min-width: 0;
  margin: 0;
}

.aviso {
  margin: 10px 0 0;
}

.espera {
  margin: 8px 0 0;
}

.ganas {
  white-space: normal;
}

.dejar,
.modal-actions {
  margin-top: 10px;
}
</style>
