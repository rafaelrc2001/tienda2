<script setup lang="ts">
/**
 * PDV → Inventario, «Transferir»: la tienda manda mercancía a otra tienda o
 * de regreso a bodega, y ve en qué van las que ya mandó.
 *
 * Es la transferencia de bodega al revés. Al mandarla nada se mueve todavía:
 * las piezas siguen en el anaquel pero pasan a **comprometidas** y la tienda
 * ya no las vende. Salen de aquí cuando el destino la acepta (la otra tienda
 * en su PDV, bodega en Productos → Movimientos). Mientras no la acepten, esta
 * tienda la puede cancelar y las piezas vuelven a estar libres.
 *
 * Solo se ofrece lo que tiene piezas libres: lo comprometido en pedidos o en
 * otra transferencia ya tiene dueño. La API lo vuelve a comprobar.
 */
import { computed, onMounted, ref } from 'vue'
import { ErrorApi, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { fechaNumerica } from '@/utils/formato'
import type { ExistenciaTienda, Tienda, Transferencia } from '@/api/tipos'
import { nombreEstadoTransferencia, soloNumeros } from '../productos/etiquetas'

const props = defineProps<{ tienda: Tienda; existencias: ExistenciaTienda[] }>()
/** Mandar o cancelar cambia lo comprometido: la ventana recarga el inventario. */
const emit = defineEmits<{ cambio: [] }>()

const ui = useUiStore()

/** Valor del destino en el `select`: el id de la tienda o `BODEGA`. */
const BODEGA = 'BODEGA'

const destinos = ref<Tienda[]>([])
const enviadas = ref<Transferencia[]>([])
const abierto = ref(false)
/** La lista de enviadas nace cerrada, como «Por aceptar». */
const verEnviadas = ref(false)

const destino = ref(BODEGA)
const empleado = ref('')
const observaciones = ref('')
const busqueda = ref('')
/** `productoId` → piezas. Fuera del DOM para que buscar no borre lo capturado. */
const cantidades = ref<Record<string, number>>({})
const error = ref('')
const mandando = ref(false)
const cancelando = ref('')

const conLibres = computed(() => props.existencias.filter((e) => e.disponible > 0))

const visibles = computed<ExistenciaTienda[]>(() => {
  const termino = busqueda.value.trim().toLowerCase()
  if (!termino) return conLibres.value
  return conLibres.value.filter((e) => `${e.nombre} ${e.categoria}`.toLowerCase().includes(termino))
})

const lineas = computed(() =>
  Object.entries(cantidades.value)
    .filter(([, cantidad]) => cantidad > 0)
    .map(([productoId, cantidad]) => ({ productoId, cantidad })),
)
const piezas = computed(() => lineas.value.reduce((suma, l) => suma + l.cantidad, 0))

const nombreDestino = computed(() =>
  destino.value === BODEGA
    ? 'bodega'
    : (destinos.value.find((t) => t.id === destino.value)?.nombre ?? 'otra tienda'),
)

onMounted(cargar)

async function cargar(): Promise<void> {
  try {
    const id = props.tienda.id
    const [posibles, mandadas] = await Promise.all([
      http.get<Tienda[]>(`/admin/pdv/tiendas/${id}/destinos`),
      http.get<Transferencia[]>(`/admin/pdv/transferencias?origenTiendaId=${id}`),
    ])
    destinos.value = posibles
    enviadas.value = mandadas
    if (destino.value !== BODEGA && !posibles.some((t) => t.id === destino.value)) {
      destino.value = BODEGA
    }
  } catch (fallo) {
    ui.errorDeApi(fallo)
  }
}

/** Solo enteros, y nunca más de lo libre: el resto se queda en el anaquel. */
function anotar(existencia: ExistenciaTienda, valor: string): void {
  const cantidad = Number.parseInt(valor, 10)
  if (Number.isFinite(cantidad) && cantidad > 0) {
    cantidades.value = {
      ...cantidades.value,
      [existencia.productoId]: Math.min(cantidad, existencia.disponible),
    }
    return
  }
  const { [existencia.productoId]: _fuera, ...resto } = cantidades.value
  cantidades.value = resto
}

function cerrar(): void {
  abierto.value = false
  cantidades.value = {}
  busqueda.value = ''
  error.value = ''
}

async function mandar(): Promise<void> {
  error.value = ''
  if (empleado.value.trim().length < 2) {
    error.value = 'Escribe quién mueve la mercancía.'
    return
  }
  if (lineas.value.length === 0) {
    error.value = 'Captura la cantidad de al menos un producto.'
    return
  }
  if (
    !confirm(
      `¿Mandar ${piezas.value} pieza(s) a ${nombreDestino.value}? ` +
        'Dejan de venderse aquí y salen del inventario cuando el destino las acepte.',
    )
  ) {
    return
  }

  mandando.value = true
  try {
    const creada = await http.post<Transferencia>(
      `/admin/pdv/tiendas/${props.tienda.id}/transferencias`,
      {
        ...(destino.value !== BODEGA && { destinoTiendaId: destino.value }),
        empleado: empleado.value.trim(),
        ...(observaciones.value.trim() && { observaciones: observaciones.value.trim() }),
        lineas: lineas.value,
      },
    )
    ui.exito(`Transferencia ${creada.folio} a ${nombreDestino.value} · ${creada.piezas} pieza(s)`)
    // El empleado se queda: suele ser el mismo para la siguiente.
    observaciones.value = ''
    cerrar()
    emit('cambio')
    await cargar()
  } catch (fallo) {
    // El 409 dice de qué producto no alcanza y cuánto hay libre.
    error.value = fallo instanceof ErrorApi ? fallo.message : 'No se pudo transferir.'
    if (!(fallo instanceof ErrorApi)) ui.errorDeApi(fallo)
  } finally {
    mandando.value = false
  }
}

async function cancelar(transferencia: Transferencia): Promise<void> {
  if (
    !confirm(
      `¿Cancelar la transferencia ${transferencia.folio}? Sus piezas vuelven a estar libres para vender.`,
    )
  ) {
    return
  }
  cancelando.value = transferencia.id
  try {
    await http.post(`/admin/pdv/transferencias/${transferencia.id}/cancelar`)
    ui.exito(`Transferencia ${transferencia.folio} cancelada`)
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    cancelando.value = ''
    // También tras un fallo: si el destino ya la aceptó, tiene que verse.
    emit('cambio')
    await cargar()
  }
}
</script>

<template>
  <div class="transferir">
    <div class="titulo-seccion">
      <h4>Transferir mercancía</h4>
      <button
        v-if="!abierto"
        type="button"
        class="btn-secondary nueva"
        :disabled="conLibres.length === 0"
        @click="abierto = true"
      >
        Nueva transferencia
      </button>
    </div>

    <!-- Captura: bloque gris con borde y los campos blancos dentro. -->
    <section v-if="abierto" class="captura">
      <label class="form-label" for="tr-destino">Destino</label>
      <select id="tr-destino" v-model="destino" class="select-input">
        <option :value="BODEGA">Bodega</option>
        <option v-for="t in destinos" :key="t.id" :value="t.id">{{ t.nombre }}</option>
      </select>

      <label class="form-label" for="tr-empleado">Empleado</label>
      <input
        id="tr-empleado"
        v-model="empleado"
        class="form-input"
        placeholder="Quién mueve la mercancía"
      />

      <label class="form-label" for="tr-obs">Observaciones</label>
      <input
        id="tr-obs"
        v-model="observaciones"
        class="form-input"
        placeholder="Notas adicionales"
      />

      <input v-model="busqueda" class="form-input" type="search" placeholder="Buscar producto…" />

      <div v-if="visibles.length > 0" class="tabla-envoltorio">
        <table class="tabla">
          <thead>
            <tr>
              <th>Producto</th>
              <th class="num">Libres</th>
              <th class="num">Cantidad</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="e in visibles" :key="e.productoId">
              <td>
                <span class="nombre">{{ e.nombre }}</span>
                <span class="sub">{{ e.unidad }} · {{ e.categoria }}</span>
              </td>
              <td class="num">{{ e.disponible }}</td>
              <td class="num">
                <input
                  class="cantidad"
                  :class="{ capturada: (cantidades[e.productoId] ?? 0) > 0 }"
                  type="number"
                  min="1"
                  :max="e.disponible"
                  step="1"
                  inputmode="numeric"
                  :value="cantidades[e.productoId] ?? ''"
                  :aria-label="`Cantidad de ${e.nombre}`"
                  @keydown="soloNumeros"
                  @input="anotar(e, ($event.target as HTMLInputElement).value)"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="empty-block">Ningún producto con piezas libres coincide con la búsqueda.</p>

      <p class="resumen">
        {{ lineas.length }} producto{{ lineas.length === 1 ? '' : 's' }} · {{ piezas }} pieza{{
          piezas === 1 ? '' : 's'
        }}
        a {{ nombreDestino }}
      </p>
      <p v-if="error" class="form-error">{{ error }}</p>

      <div class="acciones">
        <button
          type="button"
          class="btn-primary"
          :disabled="mandando || lineas.length === 0"
          @click="mandar"
        >
          {{ mandando ? 'Transfiriendo…' : 'Transferir' }}
        </button>
        <button type="button" class="btn-secondary" :disabled="mandando" @click="cerrar">
          Cerrar
        </button>
      </div>
    </section>

    <template v-if="enviadas.length > 0">
      <h4>
        <button
          type="button"
          class="titulo-plegable"
          :aria-expanded="verEnviadas"
          @click="verEnviadas = !verEnviadas"
        >
          <span class="chevron" :class="{ abierto: verEnviadas }">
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
          Transferencias enviadas
        </button>
      </h4>
      <div v-if="verEnviadas" class="tabla-envoltorio">
        <table class="tabla">
          <thead>
            <tr>
              <th>Folio</th>
              <th>Destino</th>
              <th>Productos</th>
              <th>Estatus</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="t in enviadas" :key="t.id">
              <td>
                <span class="folio">{{ t.folio }}</span>
                <span class="sub">{{ fechaNumerica(t.creadoEn) }}</span>
              </td>
              <td>{{ t.destino?.nombre ?? 'Bodega' }}</td>
              <td>
                <span v-for="l in t.lineas" :key="l.productoId" class="linea">
                  {{ l.cantidad }} × {{ l.producto }}
                </span>
              </td>
              <td>
                <span class="mini-tag" :class="{ aceptada: t.estado === 'ACEPTADA' }">
                  {{ nombreEstadoTransferencia(t.estado) }}
                </span>
                <button
                  v-if="t.estado === 'PENDIENTE'"
                  type="button"
                  class="enlace cancelar"
                  :disabled="cancelando !== ''"
                  @click="cancelar(t)"
                >
                  {{ cancelando === t.id ? 'Cancelando…' : 'Cancelar' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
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

.titulo-seccion {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.nueva {
  width: auto;
  padding: 6px 14px;
  font-size: 11.5px;
}

.captura {
  background: var(--cream);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 14px;
  margin-bottom: 4px;
}

.captura .tabla-envoltorio {
  margin-bottom: 10px;
}

.nombre,
.folio,
.sub,
.linea {
  display: block;
}

.nombre {
  font-weight: 700;
  color: var(--ink);
}

.sub {
  font-size: 10.5px;
  color: var(--muted);
  margin-top: 2px;
}

/* 16px evita el zoom de Safari al enfocar; se encoge la caja, no la letra. */
.cantidad {
  width: 70px;
  font-size: 16px;
  transform: scale(0.9);
  text-align: right;
  padding: 5px 7px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--white);
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.cantidad:focus {
  outline: none;
  border-color: var(--terracotta);
}

.cantidad.capturada {
  border-color: var(--sage);
  font-weight: 700;
}

.resumen {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 11.5px;
  color: var(--sage);
  margin: 0 0 10px;
}

.acciones {
  display: flex;
  gap: 8px;
}

.acciones .btn-primary,
.acciones .btn-secondary {
  width: auto;
  padding: 0 20px;
}

.mini-tag.aceptada {
  background: rgba(76, 175, 80, 0.15);
  color: var(--sage);
}

.cancelar {
  display: block;
  margin-top: 6px;
  color: var(--terracotta-dark);
}
</style>
