<script setup lang="ts">
/**
 * La cuenta corriente (spec 05, 11): cuánto debe o le deben, cuánto ha ganado,
 * su límite, de dónde sale y cada movimiento.
 *
 * La usan el asociado y el panel (`panel`), que además puede corregir un
 * movimiento. Los importes los calcula la API; aquí nada se suma.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { dinero, fechaNumerica } from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import type {
  CuentaAsociado,
  MovimientoCuenta,
  PaginaMovimientos,
  PeriodoCuenta,
} from '@/api/tipos'
import { conSigno, ESTADOS_CUENTA, ETIQUETAS, PERIODOS, textoSaldo } from './cuenta'

const props = defineProps<{ ruta: string; panel?: boolean }>()
const emit = defineEmits<{ cuenta: [cuenta: CuentaAsociado]; cambio: [] }>()

const ui = useUiStore()
const periodo = ref<PeriodoCuenta>('mes')
/** Tipo de movimiento o, para las liquidaciones, su etiqueta. */
const cuales = ref<'' | 'ABONO' | 'CARGO' | 'LIQUIDACION'>('')
const cuenta = ref<CuentaAsociado | null>(null)
const movimientos = ref<MovimientoCuenta[]>([])
const siguiente = ref<number | null>(null)
const cargandoMas = ref(false)
const fallo = ref(false)
/** Cambiar rápido de filtro no debe dejar pintada la respuesta del anterior. */
let vuelta = 0

const filtros = computed(() => ({
  periodo: periodo.value,
  tipo: cuales.value === 'LIQUIDACION' ? undefined : cuales.value,
  etiqueta: cuales.value === 'LIQUIDACION' ? cuales.value : undefined,
}))

const leerPagina = (antesDe?: number): Promise<PaginaMovimientos> =>
  http.get(`${props.ruta}/cuenta/movimientos`, { query: { ...filtros.value, antesDe } })

async function cargar(): Promise<void> {
  const mia = ++vuelta
  fallo.value = false
  try {
    const [suya, pagina] = await Promise.all([
      http.get<CuentaAsociado>(`${props.ruta}/cuenta`, { query: { periodo: periodo.value } }),
      leerPagina(),
    ])
    if (mia !== vuelta) return
    cuenta.value = suya
    movimientos.value = pagina.movimientos
    siguiente.value = pagina.siguiente
    emit('cuenta', suya)
  } catch (error) {
    if (mia !== vuelta) return
    fallo.value = true
    ui.errorDeApi(error)
  }
}
onMounted(cargar)
watch(filtros, cargar)
defineExpose({ cargar })

async function verMas(): Promise<void> {
  if (siguiente.value === null) return
  const mia = vuelta
  cargandoMas.value = true
  try {
    const pagina = await leerPagina(siguiente.value)
    if (mia !== vuelta) return
    movimientos.value.push(...pagina.movimientos)
    siguiente.value = pagina.siguiente
  } catch (error) {
    ui.errorDeApi(error)
  } finally {
    cargandoMas.value = false
  }
}

/** Lo que entra y lo que sale en el periodo (11.3). Lo que no hubo no estorba. */
const partes = computed(() => {
  const p = cuenta.value?.periodo
  if (!p) return []
  return [
    { texto: 'Dinero depositado', monto: p.depositado },
    { texto: 'Bonificaciones recibidas', monto: p.bonificaciones },
    { texto: 'Ganancias por productos y servicios', monto: p.gananciasOperacion },
    ...(p.otrosAbonos !== 0 ? [{ texto: 'Otros importes a favor', monto: p.otrosAbonos }] : []),
    { texto: 'Cargos generados', monto: -p.cargos },
    { texto: 'Liquidaciones recibidas', monto: -p.liquidaciones },
  ]
})

// ------------------------------------------------------------------
// Corregir un movimiento (solo el panel)
// ------------------------------------------------------------------

const corrigiendo = ref<string | null>(null)
const motivo = ref('')
const guardando = ref(false)

function corregir(m: MovimientoCuenta): void {
  motivo.value = ''
  corrigiendo.value = m.id
}

async function revertir(m: MovimientoCuenta): Promise<void> {
  guardando.value = true
  try {
    await http.post(`${props.ruta}/cuenta/movimientos/${m.id}/revertir`, { motivo: motivo.value })
    corrigiendo.value = null
    ui.exito('Movimiento revertido')
    emit('cambio')
    await cargar()
  } catch (error) {
    ui.errorDeApi(error)
  } finally {
    guardando.value = false
  }
}
</script>

<template>
  <div v-if="cuenta">
    <p v-if="cuenta.cuadra === false" class="alerta" role="alert">
      El saldo guardado no coincide con la suma de los movimientos. No hagas ajustes hasta
      revisarlo.
    </p>

    <div class="saldo">
      <p class="frase">{{ textoSaldo(cuenta.saldo, panel) }}</p>
      <template v-if="cuenta.limiteDeuda > 0">
        <div
          class="barra"
          role="progressbar"
          aria-label="Límite de deuda utilizado"
          :aria-valuenow="Math.min(cuenta.usoLimite, 100)"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <span
            :class="{ alto: cuenta.usoLimite >= 70 }"
            :style="{ width: `${Math.min(cuenta.usoLimite, 100)}%` }"
          />
        </div>
        <p class="pie">
          {{ panel ? 'Usa' : 'Usas' }} {{ cuenta.usoLimite }}% de {{ panel ? 'su' : 'tu' }} límite
          de deuda de {{ dinero(cuenta.limiteDeuda) }} · {{ ESTADOS_CUENTA[cuenta.estado] }}
        </p>
      </template>
      <p v-else class="pie">Sin límite de deuda autorizado.</p>
      <p v-if="cuenta.reservado > 0" class="pie">
        Apartado por pedidos aceptados: {{ dinero(cuenta.reservado) }}
      </p>
      <p v-if="cuenta.porLiquidar > 0" class="pie">
        Apartado por pagos solicitados: {{ dinero(cuenta.porLiquidar) }}
      </p>
      <p v-if="cuenta.limiteDeuda > 0 || cuenta.reservado > 0" class="pie">
        Disponible para aceptar más: <strong>{{ dinero(cuenta.disponible) }}</strong>
      </p>
    </div>

    <!-- Las solicitudes del asociado: el panel tiene las suyas en «Pagos». -->
    <slot />

    <div class="zona-captura filtro">
      <label class="form-label" for="cta-periodo">Periodo</label>
      <select id="cta-periodo" v-model="periodo" class="form-input">
        <option v-for="(texto, clave) in PERIODOS" :key="clave" :value="clave">{{ texto }}</option>
      </select>
    </div>

    <section>
      <h2 class="titulo">Ganancias</h2>
      <div class="tabla-envoltorio">
        <table class="tabla corta">
          <tbody>
            <tr>
              <td>{{ PERIODOS[periodo] }}</td>
              <td class="num">
                <strong>{{ dinero(cuenta.periodo.ganancias) }}</strong>
              </td>
            </tr>
            <tr v-if="periodo !== 'todo'">
              <td>{{ PERIODOS.todo }}</td>
              <td class="num">
                <strong>{{ dinero(cuenta.gananciaAcumulada) }}</strong>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section>
      <h2 class="titulo">De dónde sale</h2>
      <div class="tabla-envoltorio">
        <table class="tabla corta">
          <tbody>
            <tr v-for="p in partes" :key="p.texto">
              <td>{{ p.texto }}</td>
              <td class="num">{{ conSigno(p.monto) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section>
      <h2 class="titulo">Por categoría</h2>
      <div v-if="cuenta.categorias.length > 0" class="tabla-envoltorio">
        <table class="tabla ancha">
          <thead>
            <tr>
              <th>Categoría</th>
              <th class="num">Ganancias</th>
              <th class="num">A favor</th>
              <th class="num">En contra</th>
              <th class="num">Operaciones</th>
              <th class="num">Pendientes</th>
              <th class="num">Completadas</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in cuenta.categorias" :key="c.clave ?? ''">
              <td>
                <span class="folio">{{ c.nombre }}</span>
              </td>
              <td class="num">
                <!-- Quien vende lo suyo no gana aquí: paga una comisión (9.1). -->
                <template v-if="c.comision !== null">
                  {{ dinero(c.comision) }}
                  <span class="sub">Comisión</span>
                </template>
                <template v-else>{{ dinero(c.ganancias) }}</template>
              </td>
              <td class="num">{{ dinero(c.abonos) }}</td>
              <td class="num">{{ dinero(c.cargos) }}</td>
              <td class="num">{{ c.operaciones }}</td>
              <td class="num">{{ c.pendientes }}</td>
              <td class="num">{{ c.completadas }}</td>
            </tr>
            <tr>
              <td><strong>Total de ganancias</strong></td>
              <td class="num">
                <strong>{{ dinero(cuenta.periodo.ganancias) }}</strong>
              </td>
              <td colspan="5" />
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="empty-block">Todavía no hay categorías.</p>
    </section>

    <section>
      <h2 class="titulo">Movimientos</h2>
      <div class="zona-captura filtro">
        <label class="form-label" for="cta-cuales">Mostrar</label>
        <select id="cta-cuales" v-model="cuales" class="form-input">
          <option value="">Todos</option>
          <option value="ABONO">A favor</option>
          <option value="CARGO">En contra</option>
          <option value="LIQUIDACION">Liquidaciones</option>
        </select>
      </div>
      <div v-if="movimientos.length > 0" class="tabla-envoltorio">
        <table class="tabla ancha">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Movimiento</th>
              <th class="num">Importe</th>
              <th class="num">Saldo</th>
              <th>Origen</th>
              <th v-if="panel" />
            </tr>
          </thead>
          <tbody>
            <template v-for="m in movimientos" :key="m.id">
              <tr>
                <td class="fecha">
                  {{ fechaNumerica(m.fecha) }}
                  <span class="sub">N.º {{ m.numero }}</span>
                </td>
                <td class="concepto">
                  <span class="folio">{{ ETIQUETAS[m.etiqueta] }}</span>
                  <span class="sub">{{ m.concepto }}</span>
                  <span v-if="m.corregidoPor" class="sub"
                    >Corregido con el {{ m.corregidoPor }}</span
                  >
                  <span v-if="m.corrigeA" class="sub">Corrige el {{ m.corrigeA }}</span>
                </td>
                <td class="num">
                  <strong>{{ conSigno(m.tipo === 'ABONO' ? m.monto : -m.monto) }}</strong>
                </td>
                <td class="num">
                  {{ dinero(m.saldoNuevo) }}
                  <span v-if="panel" class="sub">Antes {{ dinero(m.saldoAnterior) }}</span>
                </td>
                <td>
                  {{ m.producto ?? m.categoria ?? '—' }}
                  <span v-if="m.folio" class="sub">Pedido {{ m.folio }}</span>
                  <span v-if="m.referencia" class="sub">Ref. {{ m.referencia }}</span>
                  <span v-if="m.autor" class="sub">{{ m.autor }}</span>
                </td>
                <td v-if="panel">
                  <button
                    v-if="!m.corrigeA && !m.corregidoPor && corrigiendo !== m.id"
                    type="button"
                    class="enlace"
                    @click="corregir(m)"
                  >
                    Revertir
                  </button>
                </td>
              </tr>
              <tr v-if="corrigiendo === m.id">
                <td colspan="6">
                  <form class="zona-captura corregir" @submit.prevent="revertir(m)">
                    <label class="form-label" for="cta-motivo">
                      ¿Por qué se revierte el {{ m.numero }}? Lo va a leer el asociado.
                    </label>
                    <input
                      id="cta-motivo"
                      v-model="motivo"
                      class="form-input"
                      maxlength="200"
                      autocomplete="off"
                    />
                    <div class="modal-actions">
                      <button type="button" class="btn-cancel" @click="corrigiendo = null">
                        Cancelar
                      </button>
                      <button type="submit" class="btn-primary" :disabled="guardando">
                        Revertir
                      </button>
                    </div>
                  </form>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <p v-else class="empty-block">Sin movimientos en este periodo.</p>
      <button
        v-if="siguiente !== null"
        type="button"
        class="btn-secondary ancho"
        :disabled="cargandoMas"
        @click="verMas"
      >
        Ver más
      </button>
    </section>
  </div>
  <button v-else-if="fallo" type="button" class="btn-secondary ancho" @click="cargar">
    Reintentar
  </button>
  <SkeletonList v-else :cantidad="4" />
</template>

<style scoped src="./seccion.css"></style>
<style scoped>
.saldo {
  background: var(--white);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 12px;
}

.frase {
  margin: 0;
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 18px;
}

.pie {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.barra {
  height: 8px;
  margin-top: 10px;
  border-radius: 4px;
  background: var(--cream-2);
  overflow: hidden;
}

.barra span {
  display: block;
  height: 100%;
  background: var(--sage);
}

.barra span.alto {
  background: var(--terracotta);
}

.alerta {
  margin: 0 0 12px;
  padding: 10px 12px;
  border: 1px solid var(--terracotta);
  border-radius: 12px;
  font-size: 12.5px;
}

.filtro {
  margin: 12px 0;
}

.tabla.corta {
  min-width: 0;
}

.tabla.ancha {
  min-width: 660px;
}

.fecha {
  white-space: nowrap;
}

.concepto {
  max-width: 230px;
}

/* El formulario vive en una fila más ancha que la pantalla: se queda a la vista. */
.corregir {
  position: sticky;
  left: 10px;
  max-width: 320px;
}
</style>
