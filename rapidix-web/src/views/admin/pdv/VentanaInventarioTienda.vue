<script setup lang="ts">
/**
 * PDV → Inventario: lo que le mandan a la tienda, lo que la tienda tiene y lo
 * que ella manda a otra tienda o de regreso a bodega.
 *
 * Es el «recolectar» de Rutas con la tienda en el papel del camión: bodega
 * (Productos → Movimientos) u otra tienda arma la transferencia y aquí se
 * **acepta**. Al aceptarla la mercancía sale del origen y entra al inventario
 * de la tienda, las dos cosas o ninguna. Lo que esta tienda manda va en
 * `TransferirDesdeTienda`.
 *
 * El inventario es de solo lectura por lo mismo que el de bodega: sube con las
 * transferencias y baja con lo que el punto de venta entrega. Entre que un
 * pedido se confirma y se entrega sus piezas siguen en el anaquel pero ya
 * están comprometidas: por eso la tabla separa inventario físico y apto para venta (ATP).
 *
 * Lo único que se toca aquí es el interruptor de cada producto: la tienda lo
 * pone agotado o a la venta solo para ella. El «Habilitar» de Productos es el
 * de bodega y ya no apaga nada en las tiendas.
 */
import { computed, onMounted, ref } from 'vue'
import { ErrorApi, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { fechaHora } from '@/utils/formato'
import SkeletonList from '@/components/SkeletonList.vue'
import TransferirDesdeTienda from './TransferirDesdeTienda.vue'
import type { ExistenciaTienda, Tienda, Transferencia } from '@/api/tipos'
import {
  ordenarInventarioTienda,
  siguienteOrdenInventarioTienda,
  type ColumnaInventarioTienda,
  type OrdenInventarioTienda,
} from './ordenInventarioTienda'

/** La tienda desde la que se mira el PDV: todo lo de esta pestaña es suyo. */
const props = defineProps<{ tienda: Tienda }>()

const ui = useUiStore()

const pendientes = ref<Transferencia[]>([])
const existencias = ref<ExistenciaTienda[]>([])
const cargando = ref(true)
const error = ref('')
/** La transferencia que se está aceptando: apaga su botón contra la doble pulsación. */
const aceptando = ref('')
const busqueda = ref('')
/** Nace cerrada: lo primero que se ve es el inventario; la cuenta avisa si hay pendientes. */
const verPorAceptar = ref(false)

/** Se queda al recargar tras aceptar una transferencia: quien ordena suele querer verlo así. */
const orden = ref<OrdenInventarioTienda | null>(null)

/**
 * `\n` parte el encabezado en dos renglones y el guion suave deja cortar
 * «Comprometido»: así las cuatro columnas caben en el teléfono.
 */
const COLUMNAS: {
  columna: ColumnaInventarioTienda
  titulo: string
  /** Para el `title` del botón: «Ordenar por …». */
  nombre: string
  clase?: string
}[] = [
  { columna: 'producto', titulo: 'Producto', nombre: 'producto' },
  { columna: 'fisico', titulo: 'Inv.\nfísico', nombre: 'inventario físico', clase: 'num' },
  {
    columna: 'comprometido',
    titulo: 'Compro­metido',
    nombre: 'comprometido',
    clase: 'num',
  },
  { columna: 'disponible', titulo: 'Apt.\nventa', nombre: 'apto para venta', clase: 'num' },
]

function ordenarPor(columna: ColumnaInventarioTienda): void {
  orden.value = siguienteOrdenInventarioTienda(orden.value, columna)
}

/** Para lectores de pantalla: cómo está ordenada cada columna. */
function ariaSort(columna: ColumnaInventarioTienda): 'ascending' | 'descending' | 'none' {
  if (orden.value?.columna !== columna) return 'none'
  return orden.value.direccion === 'asc' ? 'ascending' : 'descending'
}

const visibles = computed<ExistenciaTienda[]>(() => {
  const termino = busqueda.value.trim().toLowerCase()
  const filtradas = termino
    ? existencias.value.filter((e) => `${e.nombre} ${e.categoria}`.toLowerCase().includes(termino))
    : existencias.value
  return ordenarInventarioTienda(filtradas, orden.value)
})

onMounted(() => cargar())

/**
 * `conEsqueleto` en falso recarga sin el esqueleto: tras mandar o cancelar una
 * transferencia no se desmonta lo de abajo ni se pierde el scroll.
 */
async function cargar(conEsqueleto = true): Promise<void> {
  if (conEsqueleto) cargando.value = true
  error.value = ''
  try {
    const id = props.tienda.id
    const [porAceptar, inventario] = await Promise.all([
      http.get<Transferencia[]>(`/admin/pdv/transferencias?tiendaId=${id}&estado=PENDIENTE`),
      http.get<ExistenciaTienda[]>(`/admin/pdv/tiendas/${id}/inventario`),
    ])
    pendientes.value = porAceptar
    existencias.value = inventario
  } catch (fallo) {
    error.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos cargar el inventario.'
  } finally {
    cargando.value = false
  }
}

/** Productos cuyo interruptor va en camino: se apaga para no mandar dos cambios cruzados. */
const cambiando = ref(new Set<string>())

/**
 * Enciende o pone agotado el producto solo en esta tienda. Se pinta antes de
 * que responda la API y se deshace si falla: el interruptor no debe mentir.
 */
async function alternarHabilitado(existencia: ExistenciaTienda): Promise<void> {
  const habilitado = !existencia.habilitado
  existencia.habilitado = habilitado
  cambiando.value.add(existencia.productoId)
  try {
    const fila = await http.patch<ExistenciaTienda>(
      `/admin/pdv/tiendas/${props.tienda.id}/inventario/${existencia.productoId}`,
      { habilitado },
    )
    Object.assign(existencia, fila)
    ui.exito(
      habilitado
        ? `${existencia.nombre} vuelve a la venta en ${props.tienda.nombre}`
        : `${existencia.nombre} queda agotado en ${props.tienda.nombre}`,
    )
  } catch (fallo) {
    existencia.habilitado = !habilitado
    ui.errorDeApi(fallo)
  } finally {
    cambiando.value.delete(existencia.productoId)
  }
}

async function aceptar(transferencia: Transferencia): Promise<void> {
  if (
    !confirm(
      `¿Aceptar la transferencia ${transferencia.folio}? Sus ${transferencia.piezas} pieza(s) ` +
        `entran al inventario de ${props.tienda.nombre}.`,
    )
  ) {
    return
  }
  aceptando.value = transferencia.id
  try {
    await http.post(`/admin/pdv/transferencias/${transferencia.id}/aceptar`)
    ui.exito(`Transferencia ${transferencia.folio} aceptada`)
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    aceptando.value = ''
    // También tras un fallo: si otro ya la aceptó o bodega la canceló, deja de verse.
    await cargar()
  }
}
</script>

<template>
  <div class="ventana-inventario-tienda">
    <p v-if="error" class="form-error">{{ error }}</p>

    <SkeletonList v-if="cargando" :cantidad="3" />

    <template v-else>
      <h4>Inventario de la tienda</h4>
      <input
        v-if="existencias.length > 0"
        v-model="busqueda"
        class="form-input"
        type="search"
        placeholder="Buscar en el inventario…"
      />
      <!-- Mismos encabezados que Productos → Inventario (bodega): «Inv. físico»
           y «Apt. venta». «Apt. venta» es el ATP: lo que todavía se puede
           prometer y el número para decidir si se resurte. El físico solo engaña
           porque incluye piezas comprometidas en pedidos sin entregar; vuelven a
           estar aptas si el pedido se cancela. El grupo va bajo el nombre para
           que las cuatro columnas quepan en el teléfono. -->
      <div v-if="visibles.length > 0" class="tabla-envoltorio">
        <table class="tabla">
          <thead>
            <!-- Tocar un encabezado ordena: ascendente, descendente y vuelta al
                 orden en que llega. La flecha dice cómo está. -->
            <tr>
              <th
                v-for="c in COLUMNAS"
                :key="c.columna"
                :class="c.clase"
                :aria-sort="ariaSort(c.columna)"
              >
                <button
                  type="button"
                  class="ordenar"
                  :class="{ activo: orden?.columna === c.columna }"
                  :title="`Ordenar por ${c.nombre}`"
                  @click="ordenarPor(c.columna)"
                >
                  <span class="titulo">{{ c.titulo }}</span>
                  <span class="flecha" aria-hidden="true">{{
                    orden?.columna !== c.columna ? '↕' : orden.direccion === 'asc' ? '▲' : '▼'
                  }}</span>
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="e in visibles" :key="e.productoId">
              <td>
                <span class="folio">{{ e.nombre }}</span>
                <span class="sub">{{ e.unidad }} · {{ e.categoria }}</span>
                <!-- Interruptor de esta tienda: apagado sale agotado aquí (su
                     Tienda, su mostrador, su recoger) y en las demás no cambia. -->
                <label
                  class="habilitar"
                  :class="{ apagado: !e.habilitado }"
                  :title="
                    e.habilitado
                      ? 'A la venta en esta tienda'
                      : 'Agotado solo en esta tienda: las demás no cambian'
                  "
                >
                  <span class="switch">
                    <input
                      type="checkbox"
                      :checked="e.habilitado"
                      :disabled="cambiando.has(e.productoId)"
                      @change="alternarHabilitado(e)"
                    />
                    <span class="slider-switch" />
                  </span>
                  <span class="habilitar-texto">
                    {{ e.habilitado ? 'A la venta' : 'Agotado en esta tienda' }}
                  </span>
                </label>
              </td>
              <td class="num">{{ e.cantidad }}</td>
              <td class="num" :class="{ apartado: e.comprometido > 0 }">{{ e.comprometido }}</td>
              <td class="num disponible" :class="{ cero: e.disponible === 0 }">
                {{ e.disponible }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="empty-block">
        {{
          existencias.length === 0
            ? 'La tienda todavía no tiene inventario: se carga al aceptar una transferencia.'
            : 'Ningún producto coincide con la búsqueda.'
        }}
      </p>

      <!-- Las transferencias van debajo del inventario y plegadas: es lo que
           se consulta todo el día; lo que llega se avisa con la cuenta. -->
      <h4>
        <button
          type="button"
          class="titulo-plegable"
          :aria-expanded="verPorAceptar"
          @click="verPorAceptar = !verPorAceptar"
        >
          <span class="chevron" :class="{ abierto: verPorAceptar }">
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
          </span>
          Transferencias por aceptar
          <span v-if="pendientes.length > 0" class="cuenta">
            · {{ pendientes.length }} pendiente{{ pendientes.length === 1 ? '' : 's' }}
          </span>
        </button>
      </h4>
      <template v-if="verPorAceptar">
        <!-- Una caja por transferencia: arriba quién y cuándo con su botón, y
             abajo un renglón por producto. En una sola fila los productos se
             amontonaban en una celda y no se distinguía uno de otro. -->
        <template v-if="pendientes.length > 0">
          <div v-for="t in pendientes" :key="t.id" class="tabla-envoltorio transferencia">
            <div class="encabezado">
              <div>
                <span class="folio">{{ t.folio }}</span>
                <span class="sub">
                  {{ fechaHora(t.creadoEn) }} · Desde {{ t.origen?.nombre ?? 'Bodega' }} · Envía
                  {{ t.empleado }}
                </span>
                <span v-if="t.observaciones" class="sub">{{ t.observaciones }}</span>
              </div>
              <button
                type="button"
                class="btn-primary aceptar"
                :disabled="aceptando !== ''"
                @click="aceptar(t)"
              >
                {{ aceptando === t.id ? 'Aceptando…' : 'Aceptar' }}
              </button>
            </div>
            <table class="tabla">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th class="num">Cantidad</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="l in t.lineas" :key="l.productoId">
                  <td>{{ l.producto }}</td>
                  <td class="num">{{ l.cantidad }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
        <p v-else class="empty-block">No hay transferencias por aceptar.</p>
      </template>

      <TransferirDesdeTienda :tienda="tienda" :existencias="existencias" @cambio="cargar(false)" />
    </template>
  </div>
</template>

<style scoped>
h4 {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 13px;
  color: var(--ink);
  margin: 18px 0 10px;
}

.transferencia + .transferencia {
  margin-top: 12px;
}

.encabezado {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--line);
}

.folio,
.sub {
  display: block;
}

/* Fuera de la tabla no le llega el `.tabla .folio` de base.css. */
.encabezado .folio {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 12px;
  color: var(--ink);
  letter-spacing: 0.03em;
}

.sub {
  font-size: 10.5px;
  color: var(--muted);
  margin-top: 2px;
}

.aceptar {
  width: auto;
  padding: 0 16px;
}

/* El encabezado entero es el botón de ordenar, y se lee igual que un
   encabezado. A diferencia de Facturación sí parte en renglones («Inv.» /
   «físico»): en el teléfono no caben las cuatro columnas de otro modo. */
.ordenar {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  max-width: 100%;
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  color: inherit;
  letter-spacing: inherit;
  text-transform: inherit;
  text-align: inherit;
  cursor: pointer;
}

.ordenar .titulo {
  white-space: pre-line;
}

.ordenar .flecha {
  font-size: 9px;
  opacity: 0.45;
}

/* La columna por la que se ordena se distingue: flecha y texto en terracota. */
.ordenar.activo,
.ordenar.activo .flecha {
  color: var(--terracotta-dark);
  opacity: 1;
}

td.num.disponible {
  font-weight: 700;
}

td.num.cero {
  color: var(--terracotta);
}

td.num.apartado {
  color: var(--gold);
  font-weight: 700;
}

/* El interruptor va bajo el nombre, como el badge que reemplaza, para no
   quitarle ancho a las columnas de números en el teléfono. */
.habilitar {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  cursor: pointer;
}

.habilitar .switch {
  width: 38px;
  height: 22px;
}

.habilitar .slider-switch::before {
  height: 16px;
  width: 16px;
}

.habilitar input:checked + .slider-switch::before {
  transform: translateX(16px);
}

.habilitar input:disabled + .slider-switch {
  opacity: 0.6;
  cursor: wait;
}

.habilitar-texto {
  font-size: 10.5px;
  font-weight: 700;
  color: var(--sage);
}

.habilitar.apagado .habilitar-texto {
  color: var(--terracotta);
}
</style>
