<script setup lang="ts">
/**
 * Administración → Operaciones: surtir los pedidos y dejarlos listos para
 * entrega, o entregarlos en mostrador si se recogen en tienda.
 *
 * Lista todo lo que tiene inventario apartado: sin entregar y sin cancelar, de
 * todos los canales. Con la lista de tiendas se ve qué pedido tiene bloqueado
 * el inventario de una. Los de una tienda (su mostrador o los que se recogen
 * ahí) salen con candado: los mueve esa tienda desde la pestaña Operaciones de
 * su PDV (`pdv/VentanaOperacionesTienda.vue`), y la API ya los manda así.
 *
 * Los pedidos de Alimentos Preparados son pedidos normales (un pedido por día
 * de entrega, `pedido.alimentos`): salen en la tabla con su día y su horario en
 * la columna Fecha y siguen por Rutas como los demás. Arriba quedan, en su
 * bloque aparte, los de Alimentos anteriores a ese cambio
 * (`GET /admin/operaciones/alimentos`), que no apartan inventario ni pasan por
 * Rutas: «Entregado» lo da Operaciones.
 *
 * La pantalla no decide nada: cada pedido llega con su `paso` calculado por la
 * API (siguiente estado, a quién le toca y por qué está bloqueado). Aquí solo
 * se enciende el botón o se enseña el candado.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { ErrorApi, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import {
  dinero,
  fechaNumerica,
  nombreAbono,
  nombreEstadoPago,
  nombreEstadoPedido,
  nombreMetodoPago,
} from '@/utils/formato'
import { filtrarPorTexto } from '@/utils/busqueda'
import SkeletonList from '@/components/SkeletonList.vue'
import BitacoraPedido from '@/components/BitacoraPedido.vue'
import LupaBusqueda from '@/components/LupaBusqueda.vue'
import SelectorTienda from '@/components/SelectorTienda.vue'
import { vEjeUnico } from '@/utils/ejeUnico'
import { sumarProductos } from './operaciones/conteo'
import {
  PASOS,
  bloqueoDe,
  esPasoSiguiente,
  esPasoSiguienteAlimentos,
  pasoDado,
  pasoDadoAlimentos,
} from './operaciones/pasos'
import { coloniaDePedido, diaCorto, fechaDePedido, folioAlimentos } from '@/utils/alimentos'
import type {
  EntregaAlimentos,
  EstadoPago,
  FiltroOperaciones,
  ListadoOperaciones,
  PedidoEnPantalla,
} from '@/api/tipos'

const ui = useUiStore()

/**
 * Lo pendiente de todos los canales: lo que aparta inventario. Las pestañas
 * (En ruta, Entregados, Cancelados) se quitaron para limpiar la interfaz; la
 * API sigue aceptando esos filtros.
 */
const filtro: FiltroOperaciones = 'pendientes'
/** Vacío: todas; `bodega` o el id de una tienda. Lo filtra la API. */
const tienda = ref('')
/** El tope de la API: con todos los canales, el de 100 dejaría pedidos fuera. */
const LIMITE = 500
const pedidos = ref<PedidoEnPantalla[]>([])
const cargando = ref(true)
const abierto = ref<string | null>(null)
const avanzando = ref<string | null>(null)
const bitacoraDe = ref<PedidoEnPantalla | null>(null)

/** Recargar mientras otra carga sigue en el aire deja respuestas viejas: gana la última. */
let peticion = 0

/**
 * Los pedidos de Alimentos Preparados, un renglón por día de entrega. No son de
 * bodega ni de una tienda: solo salen sin filtro de tienda.
 */
const entregas = ref<EntregaAlimentos[]>([])

async function cargar(conEsqueleto = true): Promise<void> {
  const numero = ++peticion
  if (conEsqueleto) cargando.value = true
  try {
    const [respuesta, deAlimentos] = await Promise.all([
      http.get<ListadoOperaciones>('/admin/operaciones/pedidos', {
        query: { filtro, limite: LIMITE, ...(tienda.value && { tienda: tienda.value }) },
      }),
      tienda.value
        ? Promise.resolve([])
        : http.get<EntregaAlimentos[]>('/admin/operaciones/alimentos'),
    ])
    if (numero !== peticion) return
    pedidos.value = respuesta.pedidos
    entregas.value = deAlimentos
  } catch (fallo) {
    if (numero === peticion) ui.errorDeApi(fallo)
  } finally {
    if (numero === peticion) cargando.value = false
  }
}

onMounted(() => cargar())

// Otra tienda es otra lista: el detalle abierto y lo palomeado ya no aplican.
watch(tienda, () => {
  abierto.value = null
  seleccion.value = new Set()
  cargar()
})

async function avanzar(pedido: PedidoEnPantalla): Promise<void> {
  const destino = pedido.paso.siguiente
  if (!destino || avanzando.value) return
  avanzando.value = pedido.id
  try {
    const actualizado = await http.patch<PedidoEnPantalla>(
      `/admin/operaciones/pedidos/${pedido.id}/estado`,
      { estado: destino },
    )
    ui.exito(`${pedido.folio} → ${nombreEstadoPedido(actualizado.estado)}`)
    pedidos.value = pedidos.value.map((p) => (p.id === actualizado.id ? actualizado : p))
  } catch (fallo) {
    // Un 409 casi siempre es que alguien más (Finanzas, otro compañero) lo
    // movió mientras tanto: se avisa y se recarga para enseñar lo vigente.
    ui.errorDeApi(fallo)
    if (!(fallo instanceof ErrorApi) || fallo.estado !== 409) return
  } finally {
    avanzando.value = null
  }
  // Lo que ya no está por surtir (p. ej. entregado en tienda) se va de la lista.
  await cargar(false)
}

/** Un pedido de la semana tiene varias entregas: la clave es pedido y día. */
function claveEntrega(entrega: EntregaAlimentos): string {
  return `alimentos:${entrega.pedidoId}:${entrega.fecha}`
}

async function avanzarAlimentos(entrega: EntregaAlimentos): Promise<void> {
  const destino = entrega.siguiente
  const clave = claveEntrega(entrega)
  if (!destino || avanzando.value) return
  avanzando.value = clave
  try {
    const actualizada = await http.patch<EntregaAlimentos>(
      `/admin/operaciones/alimentos/${entrega.pedidoId}/${entrega.fecha}/estado`,
      { estado: destino },
    )
    ui.exito(`${folioAlimentos(entrega.folio)} → ${nombreEstadoPedido(actualizada.estado)}`)
    // Lo entregado ya no está pendiente: se va de la lista, como en los pedidos.
    entregas.value =
      actualizada.estado === 'ENTREGADO'
        ? entregas.value.filter((e) => claveEntrega(e) !== clave)
        : entregas.value.map((e) => (claveEntrega(e) === clave ? actualizada : e))
  } catch (fallo) {
    // 409: alguien más ya dio el paso. Se recarga para enseñar lo vigente.
    ui.errorDeApi(fallo)
    if (fallo instanceof ErrorApi && fallo.estado === 409) await cargar(false)
  } finally {
    avanzando.value = null
  }
}

/** «Sáb 19/12 · 1:00 – 1:30 PM»: cuándo hay que tenerlo, no cuándo se pidió. */
function cuandoSeEntrega(entrega: EntregaAlimentos): string {
  return `${diaCorto(entrega.fecha)} · ${entrega.horario}`
}

function alternar(id: string): void {
  abierto.value = abierto.value === id ? null : id
}

/** Solo el pedido cancelado dice «Cancelado» en lugar de su paso físico. */
function etiquetaEstado(pedido: PedidoEnPantalla): string {
  return nombreEstadoPedido(pedido.estado, pedido.pago.estado)
}

/** Color del estado de pago: lo retenido en gris, lo cancelado en rojo. */
function clasePago(estado: EstadoPago): string {
  if (estado === 'CANCELADO') return 'pago-cancelado'
  if (estado === 'RETENER') return 'pago-retenido'
  return 'pago-liberado'
}

/**
 * La colonia de la dirección congelada en el pedido. El de tienda no lleva:
 * se dice cuál, que es lo que se busca al rastrear inventario apartado.
 */
function colonia(pedido: PedidoEnPantalla): string {
  if (pedido.deTienda) return `🏪 ${pedido.deTienda.nombre}`
  if (pedido.metodoEntrega === 'TIENDA') return '🏪 Bodega'
  return coloniaDePedido(pedido)
}

function direccionCorta(pedido: PedidoEnPantalla): string {
  const d = pedido.direccion as Record<string, string | null> | null
  if (!d) return ''
  return [d.calle, d.colonia, d.ciudad].filter(Boolean).join(' · ')
}

function iconoMetodo(metodo: string): string {
  return metodo === 'TRANSFERENCIA' ? '🏦' : '💵'
}

// ------------------------------------------------------------------
// La búsqueda: la lupa de la barra, como en Finanzas
// ------------------------------------------------------------------

const consulta = ref('')

/** Lo que pinta la tabla: se busca sobre lo que enseña cada fila. */
const visibles = computed(() =>
  filtrarPorTexto(pedidos.value, consulta.value, (pedido) => [
    pedido.folio,
    pedido.alimentos ? `${folioAlimentos(pedido.alimentos.folio)} Alimentos` : '',
    colonia(pedido),
    pedido.clienteNombre,
    etiquetaEstado(pedido),
    nombreEstadoPago(pedido.pago.estado),
  ]),
)

const entregasVisibles = computed(() =>
  filtrarPorTexto(entregas.value, consulta.value, (entrega) => [
    folioAlimentos(entrega.folio),
    'Alimentos preparados',
    entrega.clienteNombre,
    nombreEstadoPedido(entrega.estado),
  ]),
)

// El detalle abierto puede quedar fuera del filtro: se cierra al escribir.
watch(consulta, () => (abierto.value = null))

// ------------------------------------------------------------------
// La libreta: contar productos de varios pedidos
// ------------------------------------------------------------------

/** Con la libreta abierta cada pedido lleva su casilla. */
const contando = ref(false)
const seleccion = ref(new Set<string>())

/**
 * Los palomeados que siguen en la lista. Se filtra contra `pedidos` y no se
 * lee el `Set` a secas: un pedido que ya se entregó en tienda sale de la lista
 * al recargar y no debe seguir sumando.
 */
const seleccionados = computed(() => pedidos.value.filter((p) => seleccion.value.has(p.id)))
const productosContados = computed(() => sumarProductos(seleccionados.value))
/** «Todos» son los que se ven: con la búsqueda puesta, los que coinciden. */
const todosMarcados = computed(
  () => visibles.value.length > 0 && visibles.value.every((p) => seleccion.value.has(p.id)),
)

/** Cerrar la libreta la deja en blanco: la próxima cuenta empieza de cero. */
function alternarLibreta(): void {
  contando.value = !contando.value
  if (!contando.value) seleccion.value = new Set()
}

function marcar(id: string): void {
  const nueva = new Set(seleccion.value)
  if (nueva.has(id)) nueva.delete(id)
  else nueva.add(id)
  seleccion.value = nueva
}

function marcarTodos(): void {
  const nueva = new Set(seleccion.value)
  const quitar = todosMarcados.value
  for (const pedido of visibles.value) {
    if (quitar) nueva.delete(pedido.id)
    else nueva.add(pedido.id)
  }
  seleccion.value = nueva
}
</script>

<template>
  <div class="pantalla-panel sin-colchon">
    <!-- La libreta, en el extremo derecho de la barra, frente a la hamburguesa. -->
    <Teleport defer to="#topbar-acciones">
      <button
        type="button"
        class="libreta"
        :class="{ activa: contando }"
        :aria-pressed="contando"
        :title="contando ? 'Cerrar el conteo' : 'Contar productos de varios pedidos'"
        aria-label="Contar productos de varios pedidos"
        @click="alternarLibreta"
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path
            d="M6 3h11a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6zM6 3v18M3 7h3M3 12h3M3 17h3M10 8h6M10 12h6"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </Teleport>

    <RouterLink to="/admin" class="admin-back-inline">← Volver al menú</RouterLink>

    <LupaBusqueda
      v-model="consulta"
      etiqueta="Buscar pedidos"
      placeholder="Pedido, colonia, cliente, estado o estado de pago"
    />

    <SelectorTienda v-model="tienda" />

    <!-- La cuenta de lo palomeado: cuántas piezas de cada producto hay que surtir. -->
    <section v-if="contando" class="conteo" aria-live="polite">
      <p class="conteo-titulo">
        📒 {{ seleccionados.length }} pedido(s) seleccionados
        <template v-if="seleccionados.length > 0">
          · {{ productosContados.length }} producto(s)
        </template>
      </p>
      <!-- Cada producto con su propia suma y su unidad. No hay un total general:
           sumar kilos con piezas daría un número que no significa nada. -->
      <ul v-if="productosContados.length > 0" class="conteo-lista">
        <li v-for="producto in productosContados" :key="producto.productoId">
          <span class="conteo-nombre">{{ producto.nombre }}</span>
          <span class="conteo-unidad">{{ producto.unidad }}</span>
          <strong class="conteo-cantidad">{{ producto.cantidad }}</strong>
        </li>
      </ul>
      <p v-else class="conteo-vacio">Palomea los pedidos que quieras sumar.</p>
    </section>

    <SkeletonList v-if="cargando" :cantidad="4" />

    <!-- «Pedido» se queda fija: al desplazar a la derecha se sigue viendo de cuál
         es la fila. Cada gesto mueve un solo eje, como en Finanzas. -->
    <div
      v-else-if="visibles.length > 0 || entregasVisibles.length > 0"
      v-eje-unico
      class="tabla-envoltorio panel"
    >
      <table class="tabla lineal panel una-fija">
        <thead>
          <tr>
            <th>
              <input
                v-if="contando"
                type="checkbox"
                class="casilla"
                :checked="todosMarcados"
                aria-label="Seleccionar todos los pedidos"
                @change="marcarTodos"
              />
              Pedido
            </th>
            <th>Colonia</th>
            <th>Cliente</th>
            <th>Fecha</th>
            <th>Estado del pedido</th>
            <th>Estado de pago</th>
            <th class="num">Total</th>
            <th>Acciones</th>
          </tr>
        </thead>
        <tbody>
          <!-- Alimentos Preparados arriba: tienen hora de entrega y hay que cocinarlos.
               Sin casilla de la libreta: no salen de bodega. -->
          <template v-for="entrega in entregasVisibles" :key="claveEntrega(entrega)">
            <tr class="alimentos" :class="{ 'con-detalle': abierto === claveEntrega(entrega) }">
              <td>
                <button
                  type="button"
                  class="chevron"
                  :class="{ abierto: abierto === claveEntrega(entrega) }"
                  :aria-expanded="abierto === claveEntrega(entrega)"
                  :aria-label="`Detalle de ${folioAlimentos(entrega.folio)}`"
                  @click="alternar(claveEntrega(entrega))"
                >
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                    <path
                      d="M4 6l4 4 4-4"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </svg>
                </button>
                <span class="folio">{{ folioAlimentos(entrega.folio) }}</span>
              </td>
              <td>Alimentos preparados</td>
              <td>{{ entrega.clienteNombre ?? '—' }}</td>
              <td>{{ cuandoSeEntrega(entrega) }}</td>
              <td>
                <span class="pastilla estado">{{ nombreEstadoPedido(entrega.estado) }}</span>
              </td>
              <!-- Se cobra por fuera de la app: lo acuerdan por WhatsApp. -->
              <td>Por WhatsApp</td>
              <td class="num importe">{{ dinero(entrega.importe) }}</td>
              <td class="accion">
                <div class="en-linea">
                  <button
                    v-for="estado in PASOS"
                    :key="estado"
                    type="button"
                    class="btn-paso"
                    :class="{
                      siguiente: esPasoSiguienteAlimentos(entrega, estado),
                      hecho: pasoDadoAlimentos(entrega, estado),
                    }"
                    :disabled="
                      !esPasoSiguienteAlimentos(entrega, estado) ||
                      avanzando === claveEntrega(entrega)
                    "
                    @click="avanzarAlimentos(entrega)"
                  >
                    <template
                      v-if="
                        avanzando === claveEntrega(entrega) &&
                        esPasoSiguienteAlimentos(entrega, estado)
                      "
                    >
                      …
                    </template>
                    <template v-else>
                      {{ pasoDadoAlimentos(entrega, estado) ? '✓ ' : ''
                      }}{{ nombreEstadoPedido(estado) }}
                    </template>
                  </button>
                </div>
              </td>
            </tr>

            <tr v-if="abierto === claveEntrega(entrega)" class="fila-detalle">
              <td colspan="8">
                <div class="detalle-pedido">
                  <ul class="renglones">
                    <li v-for="item in entrega.items" :key="item.productoId">
                      <strong>{{ item.cantidad }}-</strong>{{ item.nombre }}
                      <span v-if="item.instrucciones" class="instrucciones">
                        Instrucciones: {{ item.instrucciones }}
                      </span>
                    </li>
                  </ul>
                  <p class="nota">🕒 {{ cuandoSeEntrega(entrega) }}</p>
                  <p class="nota">
                    📍 {{ entrega.direccion }}
                    <a
                      v-if="entrega.lat !== null && entrega.lng !== null"
                      class="enlace"
                      :href="`https://maps.google.com/?q=${entrega.lat},${entrega.lng}`"
                      target="_blank"
                      rel="noopener"
                    >
                      Ver en el mapa
                    </a>
                  </p>
                  <p v-if="entrega.referencia" class="nota">Referencia: {{ entrega.referencia }}</p>
                  <p v-if="entrega.recibe" class="nota">Recibe: {{ entrega.recibe }}</p>
                  <p class="nota">Pedido el {{ fechaNumerica(entrega.creadoEn) }}</p>
                </div>
              </td>
            </tr>
          </template>

          <template v-for="pedido in visibles" :key="pedido.id">
            <tr
              :class="{
                'con-detalle': abierto === pedido.id,
                marcado: contando && seleccion.has(pedido.id),
              }"
            >
              <td>
                <input
                  v-if="contando"
                  type="checkbox"
                  class="casilla"
                  :checked="seleccion.has(pedido.id)"
                  :aria-label="`Sumar ${pedido.folio}`"
                  @change="marcar(pedido.id)"
                />
                <button
                  type="button"
                  class="chevron"
                  :class="{ abierto: abierto === pedido.id }"
                  :aria-expanded="abierto === pedido.id"
                  :aria-label="`Detalle de ${pedido.folio}`"
                  @click="alternar(pedido.id)"
                >
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                    <path
                      d="M4 6l4 4 4-4"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </svg>
                </button>
                <!-- Solo el folio: es la columna fija y en el teléfono lo que
                     mida de más se le quita a las columnas que se desplazan. -->
                <span class="folio">{{ pedido.folio }}</span>
              </td>
              <!-- La colonia agrupa a simple vista lo que va para el mismo rumbo. -->
              <td>{{ colonia(pedido) }}</td>
              <!-- Solo el nombre: cómo se entrega va en el detalle. -->
              <td>{{ pedido.clienteNombre ?? '—' }}</td>
              <td>{{ fechaDePedido(pedido) }}</td>
              <td>
                <span class="pastilla estado">{{ etiquetaEstado(pedido) }}</span>
              </td>
              <td>
                <!-- Pago pendiente es lo normal al surtir: va como texto llano, sin
                     pastilla. Los demás estados sí se marcan. -->
                <template v-if="pedido.pago.estado === 'PAGO_PENDIENTE'">
                  {{ nombreEstadoPago(pedido.pago.estado) }}
                </template>
                <span v-else class="pastilla" :class="clasePago(pedido.pago.estado)">
                  {{ nombreEstadoPago(pedido.pago.estado) }}
                </span>
              </td>
              <td class="num importe">{{ dinero(pedido.total) }}</td>
              <td class="accion">
                <!-- Los estados en orden: solo se enciende el que toca y los ya
                     dados quedan marcados. El detalle se abre con la flecha del folio. -->
                <div class="en-linea">
                  <button
                    v-for="estado in PASOS"
                    :key="estado"
                    type="button"
                    class="btn-paso"
                    :class="{
                      siguiente: esPasoSiguiente(pedido, estado),
                      hecho: pasoDado(pedido, estado),
                    }"
                    :disabled="
                      !esPasoSiguiente(pedido, estado) ||
                      pedido.paso.bloqueo !== null ||
                      avanzando === pedido.id
                    "
                    @click="avanzar(pedido)"
                  >
                    <template v-if="avanzando === pedido.id && esPasoSiguiente(pedido, estado)">
                      …
                    </template>
                    <template v-else>
                      {{ pasoDado(pedido, estado) ? '✓ ' : ''
                      }}{{ esPasoSiguiente(pedido, estado) && pedido.paso.bloqueo ? '🔒 ' : ''
                      }}{{ nombreEstadoPedido(estado) }}
                    </template>
                  </button>
                </div>

                <p v-if="bloqueoDe(pedido)" class="bloqueo">
                  {{ bloqueoDe(pedido) }}
                </p>
              </td>
            </tr>

            <tr v-if="abierto === pedido.id" class="fila-detalle">
              <td colspan="8">
                <div class="detalle-pedido">
                  <ul class="renglones">
                    <li v-for="item in pedido.items" :key="item.productoId">
                      <strong>{{ item.cantidad }}-</strong>{{ item.nombre }}
                      <span v-if="item.instrucciones" class="instrucciones">
                        Instrucciones: {{ item.instrucciones }}
                      </span>
                    </li>
                  </ul>

                  <p v-if="pedido.alimentos" class="nota">
                    Alimentos preparados {{ folioAlimentos(pedido.alimentos.folio) }} · entregar el
                    {{ diaCorto(pedido.alimentos.fecha) }} de {{ pedido.alimentos.horario }}
                  </p>

                  <dl class="cuentas">
                    <div>
                      <dt>Subtotal</dt>
                      <dd>{{ dinero(pedido.subtotal) }}</dd>
                    </div>
                    <div v-if="pedido.metodoEntrega === 'DOMICILIO'">
                      <dt>Envío a domicilio</dt>
                      <dd>
                        {{ pedido.envio === 0 ? 'Gratis' : dinero(pedido.envio) }}
                      </dd>
                    </div>
                    <div v-if="pedido.recargoFuera > 0">
                      <dt>Recargo fuera de horario</dt>
                      <dd>{{ dinero(pedido.recargoFuera) }}</dd>
                    </div>
                    <div v-if="pedido.descuento > 0">
                      <dt>
                        {{ pedido.cupon ? `Cupón ${pedido.cupon.code}` : 'Descuento' }}
                      </dt>
                      <dd>−{{ dinero(pedido.descuento) }}</dd>
                    </div>
                    <div class="total">
                      <dt>Total</dt>
                      <dd>{{ dinero(pedido.total) }}</dd>
                    </div>
                    <div v-if="pedido.pago.billetera > 0">
                      <dt>Pagó con su Monedero electrónico</dt>
                      <dd>−{{ dinero(pedido.pago.billetera) }}</dd>
                    </div>
                    <div v-if="pedido.pago.billetera > 0">
                      <dt>A cobrar</dt>
                      <dd>{{ dinero(pedido.pago.aPagar) }}</dd>
                    </div>
                    <!-- Lo abonado y lo que falta, ya calculado por la API: igual que en CXC. -->
                    <div v-for="abono in pedido.pago.abonos" :key="abono.id">
                      <dt>{{ nombreAbono(abono) }}</dt>
                      <dd>−{{ dinero(abono.monto) }}</dd>
                    </div>
                    <div v-if="pedido.pago.abonos.length > 0" class="saldo">
                      <dt>Saldo</dt>
                      <dd>{{ dinero(pedido.pago.saldo) }}</dd>
                    </div>
                    <div>
                      <dt>Método de pago</dt>
                      <dd>
                        {{ iconoMetodo(pedido.pago.metodo) }}
                        {{ nombreMetodoPago(pedido.pago.metodo) }}
                      </dd>
                    </div>
                  </dl>

                  <template v-if="pedido.pago.metodo !== 'TRANSFERENCIA' && pedido.pago.aPagar > 0">
                    <p
                      v-if="pedido.pago.pagoCon !== null && pedido.pago.cambio !== null"
                      class="nota"
                    >
                      💵 Paga con {{ dinero(pedido.pago.pagoCon) }} · Cambio
                      {{ dinero(pedido.pago.cambio) }}
                    </p>
                    <p v-else class="nota">💵 No especificó con cuánto paga</p>
                  </template>
                  <p class="nota">
                    {{
                      pedido.metodoEntrega === 'TIENDA' ? '🏪 Recoge en tienda' : '🛵 A domicilio'
                    }}
                  </p>
                  <p v-if="direccionCorta(pedido)" class="nota">📍 {{ direccionCorta(pedido) }}</p>

                  <button type="button" class="enlace" @click="bitacoraDe = pedido">
                    Ver bitácora
                  </button>
                </div>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>

    <p v-else class="empty-block">
      {{
        consulta.trim()
          ? `Ningún pedido coincide con «${consulta.trim()}».`
          : tienda
            ? 'Esta tienda no tiene pedidos pendientes: nada le aparta inventario.'
            : 'No hay pedidos pendientes. 🎉'
      }}
    </p>

    <BitacoraPedido
      v-if="bitacoraDe"
      :pedido-id="bitacoraDe.id"
      :folio="bitacoraDe.folio"
      @cerrar="bitacoraDe = null"
    />
  </div>
</template>

<style scoped>
/* La tabla, las pastillas y el detalle son los del panel de pedidos
   (`.pantalla-panel`, `.tabla.panel`, `.detalle-pedido` en base.css), que
   comparte con Finanzas. Aquí solo va lo propio: la fila de pasos. */
.admin-back-inline {
  align-self: flex-start;
  display: inline-block;
  color: var(--terracotta-dark);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  padding: 0 0 8px;
  text-decoration: none;
}

.tabla {
  min-width: 980px;
}

/* La libreta va sobre la barra naranja: blanca, y rellena cuando está abierta. */
.libreta {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1.5px solid transparent;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--white);
  cursor: pointer;
}

.libreta.activa {
  background: var(--white);
  color: var(--orange-dark);
}

.casilla {
  width: 16px;
  height: 16px;
  margin: 0 10px 0 0;
  vertical-align: middle;
  accent-color: var(--verde-compra);
  cursor: pointer;
}

/* También la celda fija, que si no se quedaría en blanco: va opaca para tapar
   lo que se desplaza debajo. */
.tabla.lineal > tbody > tr.marcado > td,
.tabla.lineal.una-fija > tbody > tr.marcado:not(.fila-detalle) > td:first-child {
  background: color-mix(in srgb, var(--verde) 10%, var(--white));
}

/* La cuenta: arriba de la tabla, con su propio scroll para no comerse la
   pantalla cuando son muchos productos. */
.conteo {
  flex-shrink: 0;
  max-height: 34vh;
  overflow-y: auto;
  margin: 0 0 10px;
  padding: 10px 14px;
  background: var(--white);
  border: 1.5px solid var(--verde);
  border-radius: var(--radius-md);
  font-size: 12.5px;
  color: var(--ink);
}

.conteo-titulo {
  margin: 0 0 6px;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 13px;
}

.conteo-lista {
  list-style: none;
  margin: 0;
  padding: 0;
  columns: 3 200px;
  column-gap: 24px;
}

/* Producto · unidad · cantidad, alineados como una lista de surtido. */
.conteo-lista li {
  display: grid;
  grid-template-columns: 1fr auto 3.5em;
  gap: 8px;
  align-items: baseline;
  padding: 3px 0;
  border-bottom: 1px dashed var(--line);
  break-inside: avoid;
}

.conteo-nombre {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.conteo-unidad {
  font-size: 11px;
  color: var(--muted);
}

.conteo-cantidad {
  text-align: right;
}

.conteo-vacio {
  margin: 0;
  color: var(--muted);
}

.tabla.lineal .en-linea > .btn-paso {
  padding: 5px 12px;
  border-radius: 8px;
  font-family: var(--font-body);
  font-size: 12px;
  font-weight: 500;
  background: var(--white);
  cursor: pointer;
}

.btn-paso {
  border: 1px solid var(--line);
  color: var(--ink);
}

/* Mismo selector que el botón base: si no, su fondo blanco gana y el texto
   blanco del paso que toca desaparece. */
.tabla.lineal .en-linea > .btn-paso.siguiente:not(:disabled) {
  border-color: var(--verde-compra);
  background: var(--verde-compra);
  color: var(--white);
}

.btn-paso:disabled {
  color: var(--muted);
  cursor: default;
  opacity: 0.7;
}

.btn-paso.hecho {
  color: var(--verde-compra);
  opacity: 1;
}

/* Las instrucciones del cliente, bajo su platillo: es lo que no se puede pasar por alto al cocinar. */
.detalle-pedido .renglones .instrucciones {
  display: block;
  margin: 2px 0 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--terracotta-dark);
}

.bloqueo {
  margin: 6px 0 0;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--orange-dark);
}
</style>
