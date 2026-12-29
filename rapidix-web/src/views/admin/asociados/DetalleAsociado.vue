<script setup lang="ts">
/**
 * Un asociado visto desde el panel (spec 05, 14.1): edición, autorización,
 * suspensión, ubicación, cobertura, productos e historial de cambios.
 */
import { computed, onMounted, ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { fechaHora } from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import MapaCobertura from '@/components/asociados/MapaCobertura.vue'
import SeccionDatos from '@/components/asociados/SeccionDatos.vue'
import SeccionPagos from '@/components/asociados/SeccionPagos.vue'
import SeccionInventario from '@/components/asociados/SeccionInventario.vue'
import type {
  EstadoAsociado,
  EstadoAutorizacion,
  EventoAsociado,
  PerfilAsociado,
  ZonaCobertura,
} from '@/api/tipos'
import CuentaDelAsociado from './CuentaDelAsociado.vue'
import TextoGanancia from '@/components/asociados/TextoGanancia.vue'
import { AUTORIZACION, ESTADOS } from './etiquetas'

const props = defineProps<{ asociadoId: string }>()
const emit = defineEmits<{ volver: [] }>()

const PESTANAS = [
  { clave: 'datos', titulo: 'Datos' },
  { clave: 'cuenta', titulo: 'Cuenta' },
  { clave: 'pagos', titulo: 'Pagos' },
  { clave: 'productos', titulo: 'Productos' },
  { clave: 'inventario', titulo: 'Inventario' },
  { clave: 'historial', titulo: 'Historial' },
] as const

const ui = useUiStore()
const ruta = `/admin/asociados/registros/${props.asociadoId}`
const ventana = ref<(typeof PESTANAS)[number]['clave']>('datos')
const perfil = ref<PerfilAsociado | null>(null)
const zonas = ref<ZonaCobertura[]>([])
const eventos = ref<EventoAsociado[]>([])
const guardando = ref(false)

const porAutorizar = computed(() =>
  perfil.value?.estado === 'ACTIVO' && perfil.value.coberturaPropuesta?.estado === 'PENDIENTE'
    ? perfil.value.coberturaPropuesta
    : null,
)

async function cargarHistorial(): Promise<void> {
  try {
    eventos.value = await http.get<EventoAsociado[]>(`${ruta}/auditoria`)
  } catch (fallo) {
    ui.errorDeApi(fallo)
  }
}

onMounted(async () => {
  try {
    const [suyo, todas] = await Promise.all([
      http.get<PerfilAsociado>(ruta),
      http.get<ZonaCobertura[]>('/admin/asociados/zonas'),
    ])
    zonas.value = todas
    perfil.value = suyo
  } catch (fallo) {
    ui.errorDeApi(fallo)
    emit('volver')
  }
  await cargarHistorial()
})

function alCambiar(nuevo: PerfilAsociado): void {
  perfil.value = nuevo
  void cargarHistorial()
}

async function accion(hacer: () => Promise<PerfilAsociado>, aviso: string): Promise<void> {
  guardando.value = true
  try {
    alCambiar(await hacer())
    pideMotivo.value = null
    ui.exito(aviso)
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    guardando.value = false
  }
}

// ------------------------------------------------------------------
// Estado: suspender, devolver o rechazar piden un motivo, que lee el asociado
// ------------------------------------------------------------------

const pideMotivo = ref<'SUSPENDIDO' | 'RECHAZADO' | 'COBERTURA' | null>(null)
const motivo = ref('')

const TITULO_MOTIVO = {
  SUSPENDIDO: '¿Por qué se suspende?',
  RECHAZADO: '¿Qué tiene que corregir?',
  COBERTURA: '¿Por qué no se autoriza la cobertura?',
}

function pedir(que: NonNullable<typeof pideMotivo.value>): void {
  motivo.value = ''
  pideMotivo.value = que
}

const cambiarEstado = (estado: EstadoAsociado): Promise<void> =>
  accion(
    () =>
      http.post(`${ruta}/estado`, {
        estado,
        ...(estado !== 'ACTIVO' && { motivo: motivo.value }),
      }),
    `Asociado: ${ESTADOS[estado].toLowerCase()}`,
  )

const resolverCobertura = (estado: EstadoAutorizacion): Promise<void> =>
  accion(
    () =>
      http.patch(`${ruta}/coberturas/${porAutorizar.value?.id}`, {
        estado,
        ...(estado === 'RECHAZADO' && { motivo: motivo.value }),
      }),
    estado === 'AUTORIZADO' ? 'Cobertura autorizada' : 'Cobertura rechazada',
  )

const enviarMotivo = (): Promise<void> =>
  pideMotivo.value === 'COBERTURA'
    ? resolverCobertura('RECHAZADO')
    : cambiarEstado(pideMotivo.value!)

const resolver = (que: string, estado: EstadoAutorizacion): Promise<void> =>
  accion(() => http.patch(`${ruta}/${que}`, { estado }), AUTORIZACION[estado])
</script>

<template>
  <div>
    <button type="button" class="volver" @click="emit('volver')">← Volver a los asociados</button>

    <SkeletonList v-if="!perfil" :cantidad="4" />
    <template v-else>
      <div class="cabeza">
        <div>
          <p class="nombre">{{ perfil.nombreProveedor ?? 'Sin nombre' }}</p>
          <p class="nota">{{ perfil.telefono }} · {{ ESTADOS[perfil.estado] }}</p>
        </div>
        <div v-if="!pideMotivo" class="acciones">
          <template v-if="perfil.estado === 'PENDIENTE'">
            <button type="button" class="btn-secondary" @click="pedir('RECHAZADO')">
              Devolver
            </button>
            <button
              type="button"
              class="btn-primary"
              :disabled="guardando"
              @click="cambiarEstado('ACTIVO')"
            >
              Autorizar
            </button>
          </template>
          <button
            v-else-if="perfil.estado === 'ACTIVO'"
            type="button"
            class="btn-secondary"
            @click="pedir('SUSPENDIDO')"
          >
            Suspender
          </button>
          <button
            v-else-if="perfil.estado === 'SUSPENDIDO'"
            type="button"
            class="btn-primary"
            :disabled="guardando"
            @click="cambiarEstado('ACTIVO')"
          >
            Reactivar
          </button>
        </div>
      </div>

      <p v-if="perfil.motivoEstado" class="nota">Motivo: {{ perfil.motivoEstado }}</p>
      <p v-if="perfil.estado === 'PENDIENTE'" class="nota">
        Al autorizar se aprueban también su cobertura y los productos pendientes. Rechaza antes los
        que no.
      </p>
      <p v-else-if="['BORRADOR', 'RECHAZADO'].includes(perfil.estado)" class="nota">
        <template v-if="perfil.faltantes.length > 0">
          Falta: {{ perfil.faltantes.join(', ') }}.
        </template>
        El asociado entra con su WhatsApp, elige sus productos y envía la solicitud.
      </p>

      <form v-if="pideMotivo" class="zona-captura bloque" @submit.prevent="enviarMotivo">
        <label class="form-label" for="da-motivo">{{ TITULO_MOTIVO[pideMotivo] }}</label>
        <input
          id="da-motivo"
          v-model="motivo"
          class="form-input"
          maxlength="300"
          autocomplete="off"
          placeholder="Lo va a leer el asociado"
        />
        <div class="modal-actions">
          <button type="button" class="btn-cancel" @click="pideMotivo = null">Cancelar</button>
          <button type="submit" class="btn-primary" :disabled="guardando || !motivo.trim()">
            Confirmar
          </button>
        </div>
      </form>

      <div v-if="porAutorizar" class="bloque">
        <p class="titulo">Cambio de cobertura por autorizar</p>
        <MapaCobertura
          :centro="porAutorizar.radio?.centro ?? perfil.ubicacion"
          :radio-km="porAutorizar.radio?.km"
          :zonas="porAutorizar.zonas.map((z) => z.poligono)"
          :areas="porAutorizar.poligonos"
        />
        <p v-if="porAutorizar.colonias.length > 0" class="nota">
          Colonias: {{ porAutorizar.colonias.map((c) => c.nombre).join(', ') }}
        </p>
        <div class="acciones">
          <button type="button" class="btn-secondary" @click="pedir('COBERTURA')">Rechazar</button>
          <button
            type="button"
            class="btn-primary"
            :disabled="guardando"
            @click="resolverCobertura('AUTORIZADO')"
          >
            Autorizar cobertura
          </button>
        </div>
      </div>

      <div class="subtab-row">
        <button
          v-for="t in PESTANAS"
          :key="t.clave"
          type="button"
          class="subtab"
          :class="{ active: ventana === t.clave }"
          @click="ventana = t.clave"
        >
          {{ t.titulo }}
        </button>
      </div>

      <SeccionDatos
        v-show="ventana === 'datos'"
        :perfil="perfil"
        :ruta="ruta"
        :zonas="zonas"
        :bloqueado="false"
        @cambio="alCambiar"
      />
      <SeccionPagos
        v-show="ventana === 'pagos'"
        :perfil="perfil"
        :ruta="ruta"
        :bloqueado="false"
        @cambio="alCambiar"
      />

      <template v-if="ventana === 'productos'">
        <div v-if="perfil.categorias.length > 0" class="tabla-envoltorio">
          <table class="tabla">
            <thead>
              <tr>
                <th>Categoría o producto</th>
                <th>Gana</th>
                <th>Lo ofrece</th>
                <th>Estado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <template v-for="c in perfil.categorias" :key="c.clave">
                <tr>
                  <td>
                    <span class="folio">{{ c.nombre }}</span>
                  </td>
                  <td>—</td>
                  <td>{{ c.activo ? 'Sí' : 'No' }}</td>
                  <td>
                    <span class="mini-tag">{{ AUTORIZACION[c.estado] }}</span>
                  </td>
                  <td>
                    <div class="enlaces">
                      <button
                        v-if="c.estado !== 'AUTORIZADO'"
                        type="button"
                        class="enlace"
                        :disabled="guardando"
                        @click="resolver(`categorias/${c.clave}`, 'AUTORIZADO')"
                      >
                        Autorizar
                      </button>
                      <button
                        v-if="c.estado !== 'RECHAZADO'"
                        type="button"
                        class="enlace"
                        :disabled="guardando"
                        @click="resolver(`categorias/${c.clave}`, 'RECHAZADO')"
                      >
                        Rechazar
                      </button>
                    </div>
                  </td>
                </tr>
                <tr
                  v-for="p in perfil.productos.filter((x) => x.categoria === c.nombre)"
                  :key="p.productoId"
                >
                  <td class="hijo">{{ p.nombre }}</td>
                  <td>
                    <template v-if="p.ganancia">
                      <TextoGanancia :ganancia="p.ganancia" />
                    </template>
                    <template v-else>—</template>
                  </td>
                  <td>{{ p.activo ? 'Sí' : 'No' }}</td>
                  <td>
                    <span class="mini-tag">{{ AUTORIZACION[p.estado] }}</span>
                  </td>
                  <td>
                    <div class="enlaces">
                      <button
                        v-if="p.estado !== 'AUTORIZADO'"
                        type="button"
                        class="enlace"
                        :disabled="guardando"
                        @click="resolver(`productos/${p.productoId}`, 'AUTORIZADO')"
                      >
                        Autorizar
                      </button>
                      <button
                        v-if="p.estado !== 'RECHAZADO'"
                        type="button"
                        class="enlace"
                        :disabled="guardando"
                        @click="resolver(`productos/${p.productoId}`, 'RECHAZADO')"
                      >
                        Rechazar
                      </button>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
        <p v-else class="empty-block">Todavía no elige productos.</p>
      </template>

      <CuentaDelAsociado v-if="ventana === 'cuenta'" :ruta="ruta" @cambio="cargarHistorial" />

      <SeccionInventario
        v-if="ventana === 'inventario'"
        :ruta="ruta"
        :bloqueado="false"
        @cambio="cargarHistorial"
      />

      <template v-if="ventana === 'historial'">
        <div v-if="eventos.length > 0" class="tabla-envoltorio">
          <table class="tabla">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Cambio</th>
                <th>Quién</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="e in eventos" :key="e.id">
                <td>{{ fechaHora(e.creadoEn) }}</td>
                <td>{{ e.detalle ?? e.accion }}</td>
                <td>
                  {{ e.actor }}
                  <span class="sub">{{ e.rol === 'ASOCIADO' ? 'Asociado' : 'Panel' }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="empty-block">Sin cambios registrados.</p>
      </template>
    </template>
  </div>
</template>

<style scoped>
.volver {
  background: none;
  border: none;
  padding: 0 0 12px;
  color: var(--terracotta-dark);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  cursor: pointer;
}

.cabeza {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.nombre,
.titulo {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 15px;
  margin: 0;
}

.titulo {
  font-size: 13px;
  margin-bottom: 8px;
}

.nota {
  font-size: 11.5px;
  color: var(--muted);
  margin: 2px 0 8px;
}

.acciones {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.bloque {
  margin-bottom: 14px;
}

.subtab-row {
  margin: 0 0 14px;
  overflow-x: auto;
  scrollbar-width: none;
}

.subtab {
  flex: 1 0 auto;
  padding: 9px 11px;
}

.tabla {
  min-width: 560px;
}

.tabla .hijo {
  padding-left: 22px;
}

.tabla .enlaces {
  margin-top: 0;
}
</style>
