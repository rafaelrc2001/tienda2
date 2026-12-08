<script setup lang="ts">
/**
 * Rutas → Rutas CXC → una ruta de cobranza.
 *
 * Es la pantalla de una entrega con cuentas por cobrar en lugar de pedidos por
 * entregar:
 *
 *  - **Pedidos de la ruta**: el cobrador registra abonos en cada uno, parciales
 *    o hasta saldar, nunca de más. El que se pagó en tienda se queda a la vista,
 *    marcado, para que no vaya a cobrarlo; el que se pagó en parte enseña su
 *    saldo nuevo.
 *  - **Cuentas disponibles**: las que tienen saldo y no están en otra ruta.
 *  - **Cerrar ruta**: lo no cobrado se suelta para otra ruta y nace el corte,
 *    con lo cobrado, lo que debe entregar y las formas de pago.
 *
 * Todo importe viene hecho de la API. La pantalla solo frena de antemano el
 * abono que no cabe, que la API rechazaría igual contra el saldo de ese momento.
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { ErrorApi, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { filtrarPorTexto } from '@/utils/busqueda'
import { dinero, fechaDia, fechaHora, nombreMetodoPago } from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import LupaBusqueda from '@/components/LupaBusqueda.vue'
import { direccionEnLinea, errorDelAbonoCxc, nombreEstadoEnRuta } from './rutas/cobranza'
import {
  abonoPendiente,
  accionDelCorte,
  errorDelAbono,
  errorDelDeclarado,
  faltanteDe,
  montoCapturado,
  nombreEstadoCorte,
} from './rutas/liquidacion'
import type { Corte, DetalleRutaCxc, MetodoPago, PedidoCobranza } from '@/api/tipos'

const route = useRoute()
const ui = useUiStore()

const METODOS: MetodoPago[] = ['EFECTIVO', 'TRANSFERENCIA']

const id = computed(() => String(route.params.id))
const detalle = ref<DetalleRutaCxc | null>(null)
const cargando = ref(true)
const error = ref('')
const ocupado = ref<string | null>(null)

const abierta = computed(() => detalle.value?.ruta.cerradaEn === null)
const puedeCobrar = computed(() => abierta.value && (detalle.value?.esResponsable ?? false))

async function cargar(conEsqueleto = true): Promise<void> {
  if (conEsqueleto) cargando.value = true
  try {
    detalle.value = await http.get<DetalleRutaCxc>(`/admin/rutas/cxc/${id.value}`)
    error.value = ''
  } catch (fallo) {
    error.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos cargar la ruta.'
  } finally {
    cargando.value = false
  }
}

onMounted(() => cargar())

// ------------------------------------------------------------------
// Asignar y quitar
// ------------------------------------------------------------------

const consulta = ref('')
const disponibles = computed(() =>
  filtrarPorTexto(detalle.value?.disponibles ?? [], consulta.value, (p) => [
    p.folio,
    p.clienteNombre,
    direccionEnLinea(p),
  ]),
)

async function asignar(pedido: PedidoCobranza): Promise<void> {
  ocupado.value = pedido.id
  try {
    detalle.value = await http.post<DetalleRutaCxc>(`/admin/rutas/cxc/${id.value}/pedidos`, {
      pedidoId: pedido.id,
    })
    ui.exito(`${pedido.folio} asignado a la ruta.`)
  } catch (fallo) {
    // 409 `EN_OTRA_RUTA_CXC`: otra ruta lo tomó entre medias.
    ui.errorDeApi(fallo)
    await cargar(false)
  } finally {
    ocupado.value = null
  }
}

async function quitar(pedido: PedidoCobranza): Promise<void> {
  ocupado.value = pedido.id
  try {
    detalle.value = await http.delete<DetalleRutaCxc>(
      `/admin/rutas/cxc/${id.value}/pedidos/${pedido.id}`,
    )
    ui.exito(`${pedido.folio} quitado: vuelve a estar disponible.`)
  } catch (fallo) {
    ui.errorDeApi(fallo)
    await cargar(false)
  } finally {
    ocupado.value = null
  }
}

// ------------------------------------------------------------------
// Abonar
// ------------------------------------------------------------------

const abonando = ref<PedidoCobranza | null>(null)
/** Texto y no número: el campo vacío no es cero. */
const monto = ref('')
const metodo = ref<MetodoPago>('EFECTIVO')
const nota = ref('')
const errorMonto = ref('')
const guardando = ref(false)

function abrirAbono(pedido: PedidoCobranza): void {
  // Se propone el saldo entero: cobrar todo es lo normal; abonar es borrar y escribir.
  monto.value = String(pedido.saldo)
  metodo.value = 'EFECTIVO'
  nota.value = ''
  errorMonto.value = ''
  abonando.value = pedido
}

async function abonar(): Promise<void> {
  const pedido = abonando.value
  if (!pedido) return
  errorMonto.value = errorDelAbonoCxc(monto.value, pedido.saldo)
  if (errorMonto.value) return

  guardando.value = true
  try {
    detalle.value = await http.post<DetalleRutaCxc>(
      `/admin/rutas/cxc/${id.value}/pedidos/${pedido.id}/abonos`,
      {
        monto: montoCapturado(monto.value),
        metodo: metodo.value,
        ...(nota.value.trim() ? { nota: nota.value.trim() } : {}),
      },
    )
    const nuevo = detalle.value.pedidos.find((p) => p.id === pedido.id)
    ui.exito(
      nuevo && nuevo.saldo > 0
        ? `Abono registrado. ${pedido.clienteNombre} debe ${dinero(nuevo.saldo)}.`
        : `Cuenta de ${pedido.clienteNombre} cobrada: el pedido queda pagado.`,
    )
    abonando.value = null
  } catch (fallo) {
    // Un 409 aquí es que el saldo cambió entre medias (p. ej. pagó en tienda).
    errorMonto.value = fallo instanceof ErrorApi ? fallo.message : 'No se pudo registrar el abono.'
    await cargar(false)
  } finally {
    guardando.value = false
  }
}

// ------------------------------------------------------------------
// Cerrar ruta
// ------------------------------------------------------------------

const cerrando = ref(false)
const declarado = ref('')
const notas = ref('')
const errorDeclarado = ref('')

function abrirCierre(): void {
  declarado.value = String(detalle.value?.cuenta.efectivo ?? 0)
  notas.value = ''
  errorDeclarado.value = ''
  cerrando.value = true
}

async function cerrar(): Promise<void> {
  errorDeclarado.value = errorDelDeclarado(declarado.value)
  if (errorDeclarado.value) return
  guardando.value = true
  try {
    await http.post<Corte>(`/admin/rutas/cxc/${id.value}/cerrar`, {
      montoDeclarado: montoCapturado(declarado.value),
      ...(notas.value.trim() ? { notas: notas.value.trim() } : {}),
    })
    ui.exito('Ruta cerrada. Lo no cobrado ya está disponible para otra ruta.')
    cerrando.value = false
    await cargar(false)
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    guardando.value = false
  }
}

// ------------------------------------------------------------------
// El corte, ya cerrada: la misma lógica que el de un reparto
// ------------------------------------------------------------------

const corte = computed(() => detalle.value?.corte ?? null)
const accion = computed(() => (detalle.value?.cortePropio ? accionDelCorte(corte.value) : null))
const dialogoCorte = ref<'corregir' | 'completar' | null>(null)
const montoCorte = ref('')
const notaCorte = ref('')
const errorCorte = ref('')

function abrirCorte(tipo: 'corregir' | 'completar'): void {
  const c = corte.value
  if (!c) return
  montoCorte.value = String(tipo === 'corregir' ? c.montoDeclarado : faltanteDe(c))
  notaCorte.value = ''
  errorCorte.value = ''
  dialogoCorte.value = tipo
}

async function guardarCorte(): Promise<void> {
  const c = corte.value
  const tipo = dialogoCorte.value
  if (!c || !tipo) return
  errorCorte.value =
    tipo === 'corregir'
      ? errorDelDeclarado(montoCorte.value)
      : errorDelAbono(montoCorte.value, faltanteDe(c))
  if (errorCorte.value) return
  guardando.value = true
  try {
    const nota = notaCorte.value.trim()
      ? { [tipo === 'corregir' ? 'notas' : 'nota']: notaCorte.value.trim() }
      : {}
    if (tipo === 'corregir') {
      await http.patch<Corte>(`/admin/rutas/cortes/${c.id}`, {
        montoDeclarado: montoCapturado(montoCorte.value),
        ...nota,
      })
      ui.exito('Corregido lo que declaraste.')
    } else {
      await http.post<Corte>(`/admin/rutas/cortes/${c.id}/abonos`, {
        monto: montoCapturado(montoCorte.value),
        ...nota,
      })
      ui.exito('Dinero registrado: Finanzas tiene que aceptarlo.')
    }
    dialogoCorte.value = null
    await cargar(false)
  } catch (fallo) {
    errorCorte.value = fallo instanceof ErrorApi ? fallo.message : 'No se pudo guardar.'
  } finally {
    guardando.value = false
  }
}

async function cancelarAbono(): Promise<void> {
  const c = corte.value
  const pendiente = c ? abonoPendiente(c) : null
  if (!c || !pendiente) return
  guardando.value = true
  try {
    await http.delete<Corte>(`/admin/rutas/cortes/${c.id}/abonos/${pendiente.id}`)
    ui.exito('Abono cancelado.')
    await cargar(false)
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    guardando.value = false
  }
}
</script>

<template>
  <div class="pantalla pantalla-rutas sin-colchon">
    <RouterLink to="/admin/rutas?ventana=cxc" class="admin-back-inline">← Rutas CXC</RouterLink>

    <SkeletonList v-if="cargando" :cantidad="3" />

    <p v-else-if="error" class="error-bloque">
      {{ error }}
      <button type="button" class="enlace" @click="cargar()">Reintentar</button>
    </p>

    <template v-else-if="detalle">
      <header class="cabeza">
        <div class="datos">
          <p class="titulo">
            {{ detalle.ruta.folio
            }}<template v-if="detalle.ruta.nombre"> · {{ detalle.ruta.nombre }}</template>
          </p>
          <p class="cuenta">💼 {{ detalle.ruta.responsable.nombre }}</p>
        </div>
        <span class="mini-tag" :class="{ viva: abierta }">
          {{ abierta ? 'Abierta' : `Cerrada · ${fechaDia(detalle.ruta.cerradaEn)}` }}
        </span>
      </header>

      <!-- Lo cobrado, sumado por la API: el efectivo es lo que pide el corte. -->
      <div class="kpis">
        <div class="kpi">
          <span>Por cobrar</span><strong>{{ detalle.ruta.porCobrar }}</strong>
        </div>
        <div class="kpi">
          <span>Cobrado</span><strong>{{ dinero(detalle.cuenta.cobrado) }}</strong>
        </div>
        <div class="kpi">
          <span>💵 Efectivo</span><strong>{{ dinero(detalle.cuenta.efectivo) }}</strong>
        </div>
        <div class="kpi">
          <span>🏦 Transferencia</span><strong>{{ dinero(detalle.cuenta.transferencia) }}</strong>
        </div>
      </div>

      <p class="seccion-titulo">Pedidos de la ruta ({{ detalle.pedidos.length }})</p>
      <div v-if="detalle.pedidos.length > 0" class="tabla-envoltorio">
        <table class="tabla lineal una-fija">
          <thead>
            <tr>
              <th>Pedido</th>
              <th>Cliente</th>
              <th>Dirección</th>
              <th class="num">Total</th>
              <th class="num">Pagado</th>
              <th class="num">Saldo</th>
              <th>Abonos en la ruta</th>
              <th>Estado</th>
              <th v-if="abierta">Acción</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="pedido in detalle.pedidos"
              :key="pedido.id"
              :class="{ apagado: pedido.estado === 'PAGADO_EN_TIENDA' }"
            >
              <td>
                <span class="folio">{{ pedido.folio }}</span>
              </td>
              <td>
                {{ pedido.clienteNombre }}
                <span class="sub">{{ pedido.clienteTelefono }}</span>
              </td>
              <td>{{ direccionEnLinea(pedido) || '—' }}</td>
              <td class="num">{{ dinero(pedido.total) }}</td>
              <td class="num">{{ dinero(pedido.pagado) }}</td>
              <td class="num importe" :class="{ debe: pedido.saldo > 0 }">
                {{ dinero(pedido.saldo) }}
              </td>
              <td>
                <span v-for="a in pedido.abonos" :key="a.id" class="abono">
                  {{ dinero(a.monto) }} · {{ nombreMetodoPago(a.metodo) }}
                </span>
                <template v-if="pedido.abonos.length === 0">—</template>
              </td>
              <td>
                <span
                  class="mini-tag"
                  :class="{
                    viva: pedido.estado === 'COBRADO',
                    tienda: pedido.estado === 'PAGADO_EN_TIENDA',
                  }"
                >
                  {{ nombreEstadoEnRuta(pedido.estado) }}
                </span>
              </td>
              <td v-if="abierta" class="accion">
                <template v-if="pedido.estado === 'POR_COBRAR'">
                  <button
                    v-if="puedeCobrar"
                    type="button"
                    class="btn-primary"
                    :disabled="ocupado === pedido.id"
                    @click="abrirAbono(pedido)"
                  >
                    Abonar
                  </button>
                  <button
                    type="button"
                    class="btn-secondary"
                    :disabled="ocupado === pedido.id"
                    @click="quitar(pedido)"
                  >
                    Quitar
                  </button>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="empty-block">Esta ruta no tiene pedidos.</p>

      <!-- Abierta: las cuentas con saldo que ninguna otra ruta tiene. -->
      <template v-if="abierta">
        <button
          v-if="puedeCobrar"
          type="button"
          class="btn-primary cerrar"
          :disabled="guardando"
          @click="abrirCierre"
        >
          Cerrar ruta
        </button>

        <p class="seccion-titulo">
          Cuentas por cobrar disponibles ({{ detalle.disponibles.length }})
        </p>
        <LupaBusqueda
          v-model="consulta"
          etiqueta="Buscar cuentas disponibles"
          placeholder="Pedido, cliente o dirección"
        />
        <div v-if="disponibles.length > 0" class="tabla-envoltorio">
          <table class="tabla lineal una-fija">
            <thead>
              <tr>
                <th>Pedido</th>
                <th>Cliente</th>
                <th>Dirección</th>
                <th>Desde</th>
                <th class="num">Saldo</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="pedido in disponibles" :key="pedido.id">
                <td>
                  <span class="folio">{{ pedido.folio }}</span>
                </td>
                <td>{{ pedido.clienteNombre }}</td>
                <td>{{ direccionEnLinea(pedido) || '—' }}</td>
                <td>{{ fechaDia(pedido.cxcDesde) }}</td>
                <td class="num importe debe">{{ dinero(pedido.saldo) }}</td>
                <td class="accion">
                  <button
                    type="button"
                    class="btn-secondary"
                    :disabled="ocupado === pedido.id"
                    @click="asignar(pedido)"
                  >
                    Asignar
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="empty-block">
          {{
            consulta.trim()
              ? `Ninguna cuenta coincide con «${consulta.trim()}».`
              : 'No hay cuentas por cobrar libres para asignar.'
          }}
        </p>
      </template>

      <!-- Cerrada: su corte, que Finanzas acepta como el de un reparto. -->
      <template v-else-if="corte">
        <p class="seccion-titulo">Corte</p>
        <div class="tarjeta">
          <div class="linea">
            <span>Total cobrado</span><strong>{{ dinero(corte.rutaCxc?.cobrado ?? 0) }}</strong>
          </div>
          <div class="linea">
            <span>💵 Efectivo · lo que debe entregar</span
            ><strong>{{ dinero(corte.montoCalculado) }}</strong>
          </div>
          <div class="linea">
            <span>🏦 Transferencia</span
            ><strong>{{ dinero(corte.rutaCxc?.transferencia ?? 0) }}</strong>
          </div>
          <div class="linea">
            <span>Declarado</span><strong>{{ dinero(corte.montoDeclarado) }}</strong>
          </div>
          <div v-if="corte.montoRecibido !== null" class="linea">
            <span>Finanzas aceptó</span><strong>{{ dinero(corte.montoRecibido) }}</strong>
          </div>
          <table v-if="corte.abonos.length > 0" class="tabla-lineas">
            <tbody>
              <tr v-for="a in corte.abonos" :key="a.id">
                <td>Entregó después · {{ fechaHora(a.creadoEn) }}</td>
                <td>{{ a.aceptadoEn ? 'Aceptado' : 'Por aceptar' }}</td>
                <td class="num">{{ dinero(a.monto) }}</td>
              </tr>
            </tbody>
          </table>
          <div v-if="corte.recibidoEn" class="linea adeudo">
            <span>Adeudo</span
            ><strong :class="{ debe: faltanteDe(corte) > 0 }">{{
              dinero(faltanteDe(corte))
            }}</strong>
          </div>
          <div class="linea">
            <span>Estatus</span><strong>{{ nombreEstadoCorte(corte.estado) }}</strong>
          </div>
          <p v-if="corte.notas" class="nota">📝 {{ corte.notas }}</p>

          <div v-if="accion" class="botones">
            <button
              v-if="accion === 'corregir'"
              type="button"
              class="btn-secondary"
              :disabled="guardando"
              @click="abrirCorte('corregir')"
            >
              Corregir lo que declaré
            </button>
            <button
              v-else-if="accion === 'completar'"
              type="button"
              class="btn-primary"
              :disabled="guardando"
              @click="abrirCorte('completar')"
            >
              Entregar dinero · {{ dinero(faltanteDe(corte)) }}
            </button>
            <button
              v-else-if="accion === 'cancelar'"
              type="button"
              class="btn-secondary"
              :disabled="guardando"
              @click="cancelarAbono"
            >
              Cancelar mi abono pendiente
            </button>
          </div>
        </div>
      </template>
    </template>

    <!-- Un abono: parcial o hasta saldar, nunca de más. -->
    <div v-if="abonando" class="modal-overlay" @click.self="abonando = null">
      <div class="modal-sheet" role="dialog" aria-label="Registrar abono">
        <div class="modal-handle" />
        <p class="modal-title">Abonar · {{ abonando.folio }}</p>
        <p class="modal-texto">
          {{ abonando.clienteNombre }} debe {{ dinero(abonando.saldo) }}. Puede pagar una parte; el
          efectivo lo entregas en el corte de la ruta.
        </p>

        <div class="zona-captura">
          <label class="form-label" for="abono-monto">Cuánto abona</label>
          <input
            id="abono-monto"
            v-model="monto"
            class="form-input monto"
            :class="{ 'is-invalid': errorMonto }"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            placeholder="0.00"
            @keyup.enter="abonar"
          />
          <p v-if="errorMonto" class="form-error">{{ errorMonto }}</p>

          <label class="form-label" for="abono-metodo">Cómo paga</label>
          <select id="abono-metodo" v-model="metodo" class="form-input">
            <option v-for="m in METODOS" :key="m" :value="m">{{ nombreMetodoPago(m) }}</option>
          </select>

          <label class="form-label" for="abono-nota">Nota (opcional)</label>
          <textarea
            id="abono-nota"
            v-model="nota"
            class="form-textarea"
            rows="2"
            maxlength="500"
            placeholder="Ej.: referencia de la transferencia"
          />
        </div>

        <div class="modal-actions">
          <button type="button" class="btn-cancel" :disabled="guardando" @click="abonando = null">
            Volver
          </button>
          <button type="button" class="btn-primary" :disabled="guardando" @click="abonar">
            {{ guardando ? 'Guardando…' : 'Registrar abono' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Cerrar ruta: lo que declara que trae, al lado de lo que dice el sistema. -->
    <div v-if="cerrando && detalle" class="modal-overlay" @click.self="cerrando = false">
      <div class="modal-sheet" role="dialog" aria-label="Cerrar ruta">
        <div class="modal-handle" />
        <p class="modal-title">Cerrar ruta · {{ detalle.ruta.folio }}</p>
        <p class="modal-texto">
          Cobraste {{ dinero(detalle.cuenta.cobrado) }}: {{ dinero(detalle.cuenta.efectivo) }} en
          efectivo y {{ dinero(detalle.cuenta.transferencia) }} por transferencia. Debes entregar
          {{ dinero(detalle.cuenta.efectivo) }}. Los pedidos que siguen debiendo quedan disponibles
          para otra ruta.
        </p>

        <div class="zona-captura">
          <label class="form-label" for="cierre-declarado">Efectivo que entregas</label>
          <input
            id="cierre-declarado"
            v-model="declarado"
            class="form-input monto"
            :class="{ 'is-invalid': errorDeclarado }"
            type="text"
            inputmode="decimal"
            autocomplete="off"
          />
          <p v-if="errorDeclarado" class="form-error">{{ errorDeclarado }}</p>

          <label class="form-label" for="cierre-notas">Notas (opcional)</label>
          <textarea
            id="cierre-notas"
            v-model="notas"
            class="form-textarea"
            rows="2"
            maxlength="1000"
          />
        </div>

        <div class="modal-actions">
          <button type="button" class="btn-cancel" :disabled="guardando" @click="cerrando = false">
            Volver
          </button>
          <button type="button" class="btn-primary" :disabled="guardando" @click="cerrar">
            {{ guardando ? 'Cerrando…' : 'Cerrar ruta' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Corregir lo declarado o entregar lo que debe del corte. -->
    <div v-if="dialogoCorte && corte" class="modal-overlay" @click.self="dialogoCorte = null">
      <div class="modal-sheet" role="dialog" aria-label="Dinero del corte">
        <div class="modal-handle" />
        <p class="modal-title">
          {{ dialogoCorte === 'corregir' ? 'Corregir lo que declaré' : 'Entregar dinero' }}
        </p>
        <div class="zona-captura">
          <label class="form-label" for="corte-monto">Monto</label>
          <input
            id="corte-monto"
            v-model="montoCorte"
            class="form-input monto"
            :class="{ 'is-invalid': errorCorte }"
            type="text"
            inputmode="decimal"
            autocomplete="off"
          />
          <p v-if="errorCorte" class="form-error">{{ errorCorte }}</p>
          <label class="form-label" for="corte-nota">Nota (opcional)</label>
          <textarea
            id="corte-nota"
            v-model="notaCorte"
            class="form-textarea"
            rows="2"
            maxlength="500"
          />
        </div>
        <div class="modal-actions">
          <button
            type="button"
            class="btn-cancel"
            :disabled="guardando"
            @click="dialogoCorte = null"
          >
            Volver
          </button>
          <button type="button" class="btn-primary" :disabled="guardando" @click="guardarCorte">
            {{ guardando ? 'Guardando…' : 'Guardar' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pantalla {
  padding: 12px 18px 0;
}

.admin-back-inline {
  display: inline-block;
  color: var(--terracotta-dark);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  padding: 0 0 8px;
  text-decoration: none;
}

.cabeza {
  display: flex;
  align-items: center;
  gap: 10px 16px;
  background: var(--white);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow);
  border-left: 4px solid var(--gold);
  padding: 12px 14px;
}

.cabeza .datos {
  flex: 1;
  min-width: 0;
}

.cabeza .titulo {
  margin: 0;
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 15px;
  color: var(--ink);
}

.cabeza .cuenta {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.mini-tag.viva {
  background: color-mix(in srgb, var(--verde) 15%, var(--white));
  color: var(--verde-compra);
}

.mini-tag.tienda {
  background: color-mix(in srgb, var(--gold) 18%, var(--white));
  color: var(--ink);
}

.kpis {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
  margin: 10px 0 4px;
}

.kpi {
  display: flex;
  flex-direction: column;
  gap: 2px;
  background: var(--white);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow);
  padding: 10px 12px;
  font-size: 11.5px;
  color: var(--muted);
}

.kpi strong {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 16px;
  color: var(--ink);
}

.tabla {
  min-width: 900px;
}

.tabla .accion {
  white-space: nowrap;
}

.tabla .accion button {
  width: auto;
  padding: 4px 12px;
  font-size: 12px;
}

.tabla .accion button + button {
  margin-left: 6px;
}

.tabla > tbody > tr > td.debe,
.linea strong.debe {
  color: var(--rojo);
}

/* El pagado en tienda se queda a la vista, pero apagado: no hay que ir. */
.tabla tr.apagado td {
  color: var(--muted);
}

.sub,
.abono {
  display: block;
  font-size: 11px;
  color: var(--muted);
}

.cerrar {
  display: block;
  width: 100%;
  margin: 12px 0 4px;
  padding: 9px 8px;
  font-size: 12px;
}

.tarjeta {
  background: var(--white);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow);
  padding: 12px 14px;
}

.linea {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 0;
  font-size: 12.5px;
}

.linea strong {
  font-family: var(--font-heading);
  font-weight: 800;
  white-space: nowrap;
}

.linea.adeudo {
  border-top: 1px solid var(--line);
  margin-top: 4px;
  padding-top: 8px;
}

.tabla-lineas {
  margin: 6px 0;
}

.nota {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--ink);
}

.botones {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 10px;
}

.botones > button {
  width: auto;
  padding: 9px 16px;
  font-size: 12.5px;
}

.empty-block {
  margin: 0;
  padding: 12px 0;
}

.modal-texto {
  margin: 0 0 12px;
  font-size: 12.5px;
  color: var(--ink);
  line-height: 1.45;
}

/* Donde se escribe: bloque crema y campos blancos, para que se vea dónde capturar. */
.zona-captura {
  background: var(--cream-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
  padding: 10px 12px;
  margin-bottom: 12px;
}

.zona-captura .form-input,
.zona-captura .form-textarea {
  background: var(--white);
}

.zona-captura .form-textarea {
  margin-bottom: 0;
}

/* 16px reales: con menos, Safari en iPhone amplía la página al enfocar el campo. */
.monto {
  font-size: 16px;
  font-weight: 700;
  text-align: right;
}

.form-error {
  margin: -4px 0 10px;
}
</style>
