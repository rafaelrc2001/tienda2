<script setup lang="ts">
/**
 * Mis Pedidos: historial del cliente (`GET /pedidos/mios`).
 *
 * Es la única sección del panel que un cliente tiene en su menú, así que se
 * llega tanto desde el Perfil como desde el drawer.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { descargarArchivo, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { filtrarPorTexto } from '@/utils/busqueda'
import {
  dinero,
  fechaHora,
  nombreAbono,
  nombreEstadoPago,
  nombreEstadoPedido,
  nombreMetodoPago,
} from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import LupaBusqueda from '@/components/LupaBusqueda.vue'
import FacturarPedidoModal from '@/components/FacturarPedidoModal.vue'
import VisorPdfFactura from '@/components/VisorPdfFactura.vue'
import type { Pedido } from '@/api/tipos'

const ui = useUiStore()

const pedidos = ref<Pedido[]>([])
const cargando = ref(true)
const abierto = ref<string | null>(null)
const cancelando = ref<string | null>(null)
/** Los pedidos de la hoja «Facturar»: uno, o varios con «Facturar varios». */
const facturando = ref<Pedido[] | null>(null)
const descargando = ref<string | null>(null)
/** El PDF se abre en el visor; desde ahí se comparte o se descarga. */
const viendoPdf = ref<Pedido | null>(null)

async function cargar(): Promise<void> {
  try {
    pedidos.value = await http.get<Pedido[]>('/pedidos/mios')
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    cargando.value = false
  }
}

onMounted(cargar)

/**
 * Lo que devuelve la API (inventario, billetera, cashback) lo hace ella; aquí
 * solo se pregunta y se pinta el pedido como quedó.
 */
async function cancelar(pedido: Pedido): Promise<void> {
  if (cancelando.value) return
  const devuelve =
    pedido.pago.billetera > 0
      ? ` Los ${dinero(pedido.pago.billetera)} de tu Monedero electrónico regresan a tu saldo.`
      : ''
  if (!confirm(`¿Cancelar el pedido ${pedido.folio}?${devuelve}`)) return

  cancelando.value = pedido.id
  try {
    await http.post(`/pedidos/${pedido.id}/cancelar`)
    ui.exito(`Pedido ${pedido.folio} cancelado`)
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    cancelando.value = null
  }
  // Tanto si se canceló como si alguien lo movió mientras tanto (409), se
  // enseña lo vigente.
  await cargar()
}

function alternar(id: string): void {
  abierto.value = abierto.value === id ? null : id
}

/** La lupa de la barra, como en el panel: por folio, fecha o estado. */
const consulta = ref('')

const visibles = computed(() =>
  filtrarPorTexto(pedidos.value, consulta.value, (pedido) => [
    pedido.folio,
    fechaHora(pedido.creadoEn),
    nombreEstadoPedido(pedido.estado, pedido.pago.estado),
    nombreEstadoPago(pedido.pago.estado),
  ]),
)

// El detalle abierto puede quedar fuera del filtro: se cierra al escribir.
watch(consulta, () => (abierto.value = null))

/**
 * Al timbrar no se toca el pedido a mano: se relee la lista y la API ya lo
 * trae con su `factura`, así que el botón cambia solo por las descargas.
 */
async function alFacturar(): Promise<void> {
  facturando.value = null
  seleccionando.value = false
  seleccion.value = []
  await cargar()
}

/*
 * «Facturar varios»: palomear pedidos y timbrarlos en un solo CFDI. Las
 * casillas solo salen con el modo encendido, para que la lista de siempre no
 * cambie. Qué se puede facturar lo dice la API (`facturable`); si los pedidos
 * son de tiendas que facturan con razones sociales distintas, también lo dice
 * ella al revisar la factura.
 */
const seleccionando = ref(false)
const seleccion = ref<string[]>([])

const facturables = computed(() => pedidos.value.filter((p) => p.facturable && !p.factura))

function alternarSeleccion(): void {
  seleccionando.value = !seleccionando.value
  seleccion.value = []
}

function facturarSeleccion(): void {
  // En el orden de la lista, no en el que se palomearon.
  facturando.value = pedidos.value.filter((p) => seleccion.value.includes(p.id))
}

async function descargarXml(pedido: Pedido): Promise<void> {
  if (descargando.value) return
  descargando.value = pedido.id
  try {
    await descargarArchivo(
      `/pedidos/${pedido.id}/factura/xml`,
      `${pedido.factura?.serieFolio}-${pedido.factura?.rfc}.xml`,
    )
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    descargando.value = null
  }
}
</script>

<template>
  <div class="pedidos">
    <LupaBusqueda
      v-model="consulta"
      etiqueta="Buscar mis pedidos"
      placeholder="Pedido, fecha o estado"
    />

    <SkeletonList v-if="cargando" :cantidad="3" />

    <!-- Solo con dos o más por facturar: con uno basta su botón. -->
    <div v-if="!cargando && facturables.length > 1" class="varios">
      <p v-if="seleccionando" class="varios-ayuda">
        Palomea los pedidos que quieres en una sola factura.
      </p>
      <button
        type="button"
        class="btn-secondary"
        :class="{ activo: seleccionando }"
        :aria-pressed="seleccionando"
        @click="alternarSeleccion"
      >
        {{ seleccionando ? 'Cancelar' : '🧾 Facturar varios' }}
      </button>
    </div>

    <div v-if="!cargando && visibles.length > 0" class="tabla-envoltorio">
      <table class="tabla">
        <thead>
          <tr>
            <th v-if="seleccionando" class="casilla" aria-label="Facturar"></th>
            <th>Pedido</th>
            <th>Estado</th>
            <th class="num">Total</th>
            <th aria-hidden="true"></th>
          </tr>
        </thead>
        <tbody>
          <template v-for="pedido in visibles" :key="pedido.id">
            <!-- Toda la fila abre el detalle; el teclado entra con Enter o espacio. -->
            <tr
              class="fila-pedido"
              :class="{
                'con-detalle': abierto === pedido.id,
                palomeado: seleccion.includes(pedido.id),
              }"
              tabindex="0"
              :aria-expanded="abierto === pedido.id"
              @click="alternar(pedido.id)"
              @keydown.enter.prevent="alternar(pedido.id)"
              @keydown.space.prevent="alternar(pedido.id)"
            >
              <!-- La casilla no abre el detalle: el toque se queda en ella. -->
              <td v-if="seleccionando" class="casilla" @click.stop @keydown.stop>
                <input
                  v-if="pedido.facturable && !pedido.factura"
                  v-model="seleccion"
                  type="checkbox"
                  :value="pedido.id"
                  :aria-label="`Facturar el pedido ${pedido.folio}`"
                />
              </td>
              <td>
                <span class="folio">{{ pedido.folio }}</span>
                <span class="sub">{{ fechaHora(pedido.creadoEn) }}</span>
              </td>
              <td>
                <span class="mini-tag">
                  {{ nombreEstadoPedido(pedido.estado, pedido.pago.estado) }}
                </span>
              </td>
              <td class="num importe">{{ dinero(pedido.total) }}</td>
              <td class="chev-celda">
                <span class="chev" :class="{ abierto: abierto === pedido.id }">›</span>
              </td>
            </tr>

            <tr v-if="abierto === pedido.id" class="fila-detalle">
              <td :colspan="seleccionando ? 5 : 4">
                <table class="tabla-lineas">
                  <thead>
                    <tr>
                      <th class="num">Cant.</th>
                      <th>Producto</th>
                      <th class="num">Importe</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="item in pedido.items" :key="item.productoId">
                      <td class="num cantidad">{{ item.cantidad }}×</td>
                      <td>{{ item.nombre }}</td>
                      <td class="num">{{ dinero(item.importe) }}</td>
                    </tr>
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colspan="2">Productos</td>
                      <td class="num">{{ dinero(pedido.subtotal) }}</td>
                    </tr>
                    <!-- Recogido en tienda no tiene envío: decir «Gratis» prometería algo
                         que no aplica. -->
                    <tr v-if="pedido.metodoEntrega === 'TIENDA'">
                      <td colspan="2">Entrega en tienda</td>
                      <td class="num">{{ pedido.tienda?.nombre ?? '' }}</td>
                    </tr>
                    <tr v-else>
                      <td colspan="2">Envío</td>
                      <td class="num">
                        {{ pedido.envio === 0 ? 'Gratis' : dinero(pedido.envio) }}
                      </td>
                    </tr>
                    <tr v-if="pedido.recargoFuera > 0">
                      <td colspan="2">Recargo fuera de horario</td>
                      <td class="num">{{ dinero(pedido.recargoFuera) }}</td>
                    </tr>
                    <tr v-if="pedido.descuento > 0" class="descuento">
                      <td colspan="2">
                        {{ pedido.cupon ? `Cupón ${pedido.cupon.code}` : 'Descuento' }}
                      </td>
                      <td class="num">−{{ dinero(pedido.descuento) }}</td>
                    </tr>
                    <tr class="total-fila">
                      <td colspan="2">Total</td>
                      <td class="num">{{ dinero(pedido.total) }}</td>
                    </tr>
                    <tr v-if="pedido.pago.billetera > 0" class="descuento">
                      <td colspan="2">Pagado con Monedero electrónico</td>
                      <td class="num">−{{ dinero(pedido.pago.billetera) }}</td>
                    </tr>
                    <tr>
                      <td colspan="2">
                        {{
                          pedido.pago.aPagar > 0
                            ? nombreMetodoPago(pedido.pago.metodo)
                            : 'Monedero electrónico'
                        }}
                        · {{ nombreEstadoPago(pedido.pago.estado) }}
                      </td>
                      <td class="num">{{ dinero(pedido.pago.aPagar) }}</td>
                    </tr>
                    <!-- Lo abonado y lo que falta, ya calculado por la API. -->
                    <tr v-for="abono in pedido.pago.abonos" :key="abono.id" class="descuento">
                      <td colspan="2">{{ nombreAbono(abono) }}</td>
                      <td class="num">−{{ dinero(abono.monto) }}</td>
                    </tr>
                    <tr v-if="pedido.pago.abonos.length > 0" class="total-fila">
                      <td colspan="2">Saldo</td>
                      <td class="num">{{ dinero(pedido.pago.saldo) }}</td>
                    </tr>
                    <tr v-if="pedido.pago.cambio !== null && pedido.pago.pagoCon !== null">
                      <td colspan="2">Pagas con {{ dinero(pedido.pago.pagoCon) }}</td>
                      <td class="num">Cambio {{ dinero(pedido.pago.cambio) }}</td>
                    </tr>
                  </tfoot>
                </table>
                <!-- Un cancelado ya no lo va a recibir: no se promete. -->
                <p v-if="pedido.cashbackGenerado > 0 && pedido.cashbackAcreditado" class="cashback">
                  Monedero electrónico generado: {{ dinero(pedido.cashbackGenerado) }}
                </p>
                <p
                  v-else-if="pedido.cashbackGenerado > 0 && pedido.pago.estado !== 'CANCELADO'"
                  class="cashback"
                >
                  Monedero electrónico por acreditar: {{ dinero(pedido.cashbackGenerado) }} al
                  quedar pagado
                </p>
                <!-- Facturar lo decide la API (`facturable`): pagado, o a crédito y entregado, y sin CFDI. -->
                <div v-if="pedido.factura" class="factura">
                  <p class="factura-estado">
                    ✓ Facturado
                    <span v-if="pedido.factura.modo === 'SIMULADO'" class="mini-tag">Prueba</span>
                  </p>
                  <p class="factura-uuid">Folio fiscal {{ pedido.factura.uuid }}</p>
                  <div class="factura-acciones">
                    <button type="button" class="btn-secondary" @click="viendoPdf = pedido">
                      Ver PDF
                    </button>
                    <button
                      type="button"
                      class="btn-secondary"
                      :disabled="descargando !== null"
                      @click="descargarXml(pedido)"
                    >
                      {{ descargando === pedido.id ? 'Descargando…' : 'XML' }}
                    </button>
                  </div>
                </div>
                <div v-else-if="pedido.facturable" class="factura">
                  <button type="button" class="btn-primary" @click="facturando = [pedido]">
                    🧾 Facturar
                  </button>
                </div>
                <p v-else-if="pedido.pago.estado !== 'CANCELADO'" class="factura-pendiente">
                  Podrás facturarlo cuando esté pagado.
                </p>
                <!-- Solo mientras la API lo permite: sigue en bodega y no hay dinero
                     que reembolsar. -->
                <div v-if="pedido.cancelable" class="cancelar">
                  <button
                    type="button"
                    class="btn-cancelar"
                    :disabled="cancelando === pedido.id"
                    @click="cancelar(pedido)"
                  >
                    {{ cancelando === pedido.id ? 'Cancelando…' : 'Cancelar pedido' }}
                  </button>
                </div>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>

    <!-- Pegada abajo mientras se palomea: con la lista larga sigue a la mano. -->
    <div v-if="seleccionando" class="seleccion">
      <span class="seleccion-cuenta">
        {{ seleccion.length }} {{ seleccion.length === 1 ? 'pedido' : 'pedidos' }}
      </span>
      <button
        type="button"
        class="btn-primary"
        :disabled="seleccion.length < 2"
        @click="facturarSeleccion"
      >
        Facturar juntos
      </button>
    </div>

    <p v-if="!cargando && visibles.length === 0" class="empty-block">
      {{
        consulta.trim()
          ? `Ningún pedido coincide con «${consulta.trim()}».`
          : 'Todavía no has hecho ningún pedido.'
      }}
    </p>

    <FacturarPedidoModal
      v-if="facturando"
      :pedidos="facturando"
      @cerrar="facturando = null"
      @facturado="alFacturar"
    />

    <VisorPdfFactura
      v-if="viendoPdf"
      :ruta="`/pedidos/${viendoPdf.id}/factura/pdf`"
      :nombre="`${viendoPdf.factura?.serieFolio}-${viendoPdf.factura?.rfc}.pdf`"
      :titulo="`🧾 Factura ${viendoPdf.factura?.serieFolio}`"
      @cerrar="viendoPdf = null"
    />
  </div>
</template>

<style scoped>
.pedidos {
  padding: 12px 18px 0;
}

.tabla > tbody > tr > td {
  vertical-align: middle;
}

.fila-pedido {
  cursor: pointer;
}

.fila-pedido:focus-visible {
  outline: 2px solid var(--terracotta);
  outline-offset: -2px;
}

.importe {
  font-size: 13.5px;
}

.tabla > tbody > tr > td.chev-celda {
  width: 1%;
  padding-left: 0;
}

.chev {
  display: inline-block;
  font-size: 20px;
  color: var(--muted);
  transition: transform 0.15s ease;
}

.chev.abierto {
  transform: rotate(90deg);
}

.tabla-lineas .cantidad {
  font-family: var(--font-heading);
  font-weight: 700;
  color: var(--muted);
  width: 1%;
}

.tabla-lineas tr.descuento td {
  color: var(--sage);
  font-weight: 700;
}

.tabla-lineas tr.total-fila td {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 14px;
  color: var(--terracotta-dark);
  border-top: 1px solid var(--line);
  padding-top: 7px;
}

.cancelar {
  display: flex;
  justify-content: flex-end;
  margin-top: 10px;
}

.btn-cancelar {
  background: var(--white);
  color: var(--rojo);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  border: 1.5px solid var(--rojo);
  border-radius: 12px;
  padding: 8px 14px;
  cursor: pointer;
}

.btn-cancelar:disabled {
  opacity: 0.55;
  cursor: default;
}

.factura {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  margin-top: 10px;
}

.factura-estado {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  color: var(--sage);
}

/* El UUID son 36 caracteres sin espacios: en un teléfono tiene que poder partirse. */
.factura-uuid {
  margin: 0;
  font-size: 10.5px;
  color: var(--muted);
  text-align: right;
  overflow-wrap: anywhere;
}

.factura-acciones {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.factura-acciones .btn-secondary:disabled {
  opacity: 0.55;
  cursor: default;
}

.factura-pendiente {
  margin: 8px 0 0;
  font-size: 11.5px;
  color: var(--muted);
  text-align: right;
}

.varios {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-bottom: 10px;
}

.varios-ayuda {
  margin: 0;
  flex: 1;
  font-size: 11.5px;
  color: var(--muted);
}

.varios .btn-secondary {
  width: auto;
  padding: 8px 14px;
  font-size: 12.5px;
}

.varios .btn-secondary.activo {
  border-color: var(--terracotta);
  color: var(--terracotta-dark);
}

.tabla > thead > tr > th.casilla,
.tabla > tbody > tr > td.casilla {
  width: 1%;
  padding-right: 0;
}

.casilla input {
  width: 18px;
  height: 18px;
  margin: 0;
  accent-color: var(--terracotta);
  cursor: pointer;
}

.tabla > tbody > tr.palomeado > td {
  background: var(--cream-2);
}

.seleccion {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
  padding: 10px 14px;
  background: var(--cream-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
}

.seleccion-cuenta {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 15px;
  color: var(--ink);
}

.seleccion .btn-primary {
  flex: 0 0 auto;
  width: auto;
  padding: 10px 16px;
}

.seleccion .btn-primary:disabled {
  opacity: 0.55;
  cursor: default;
}

.cashback {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 11.5px;
  color: var(--sage);
  text-align: right;
  margin: 8px 0 0;
}
</style>
