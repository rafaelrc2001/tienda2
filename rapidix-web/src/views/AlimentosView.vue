<script setup lang="ts">
/**
 * Alimentos Preparados: se eligen platillos por día, el lugar y el horario. Al
 * confirmar, la orden se guarda en la API y sale escrita por WhatsApp para que
 * el negocio la atienda a mano.
 *
 * Los platillos son los productos de la categoría Alimentos Preparados, dados de
 * alta en el panel. «Agregar» solo lleva la cuenta en esta pantalla, no toca el
 * carrito; los importes y el total los calcula la API.
 *
 * Los iconos están recortados del diseño que mandó el negocio.
 */
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { http } from '@/api/http'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import {
  CATEGORIA_ALIMENTOS,
  HORARIOS,
  SUBGRUPOS,
  diasDeEntrega,
  folioAlimentos,
  mensajeDeAlimentos,
  yaPaso,
  type ComandaDelDia,
} from '@/utils/alimentos'
import { dinero } from '@/utils/formato'
import { crearGeocodificador } from '@/utils/geocodificacion'
import { enlaceAlNegocio } from '@/utils/whatsapp'
import type {
  CategoriaConProductos,
  PedidoAlimentosCreado,
  Producto,
  SubgrupoAlimento,
  ValoracionAlimentos,
} from '@/api/tipos'
import iconoComida from '@/assets/servicios/alimentos/comida.png'
import iconoDesayunos from '@/assets/servicios/alimentos/desayunos.png'
import iconoLunch from '@/assets/servicios/alimentos/lunch.png'
import iconoSnacks from '@/assets/servicios/alimentos/snacks.png'
import iconoBebidas from '@/assets/servicios/alimentos/bebidas.png'
import iconoPin from '@/assets/servicios/alimentos/pin.png'
import iconoCasa from '@/assets/servicios/alimentos/casa.png'
import iconoReloj from '@/assets/servicios/alimentos/reloj.png'
import iconoComanda from '@/assets/servicios/alimentos/comanda.png'
import iconoCarrito from '@/assets/servicios/alimentos/carrito.png'
import iconoWhatsapp from '@/assets/servicios/alimentos/whatsapp.png'

const ICONOS: Record<SubgrupoAlimento, string> = {
  COMIDA: iconoComida,
  DESAYUNOS: iconoDesayunos,
  LUNCH: iconoLunch,
  SNACKS: iconoSnacks,
  BEBIDAS: iconoBebidas,
}

const auth = useAuthStore()
const ui = useUiStore()

// --- Platillos ---

const productos = ref<Producto[]>([])
const cargando = ref(true)
/** La API falló: es distinto de «no hay platillos». */
const fallo = ref(false)

async function cargar(): Promise<void> {
  cargando.value = true
  fallo.value = false
  try {
    const grupos = await http.get<CategoriaConProductos[]>('/productos', {
      query: { categoria: CATEGORIA_ALIMENTOS },
    })
    productos.value = grupos.flatMap((g) => g.productos)
  } catch {
    fallo.value = true
  } finally {
    cargando.value = false
  }
}
onMounted(cargar)

/**
 * Fotos verticales (botellas) por id: esas van con `contain` para no cortarles la
 * tapa; las demás llenan el recuadro con `cover`. Se decide al cargar la imagen
 * porque la API no trae sus medidas.
 */
const fotosVerticales = ref(new Set<string>())
function medirFoto(id: string, evento: Event): void {
  const img = evento.target as HTMLImageElement
  const vertical = img.naturalHeight > img.naturalWidth
  if (vertical === fotosVerticales.value.has(id)) return
  const siguiente = new Set(fotosVerticales.value)
  if (vertical) siguiente.add(id)
  else siguiente.delete(id)
  fotosVerticales.value = siguiente
}

const subgrupo = ref<SubgrupoAlimento>('COMIDA')

/**
 * Un platillo sin existencia no se pide, aunque el negocio tenga apagado el
 * control de inventario: la API lo rechaza (409 `SIN_EXISTENCIA_ALIMENTOS`).
 * Aquí solo se avisa antes, con «Agotado» y el «+» topado en lo que hay.
 */
function sinExistencia(p: Producto): boolean {
  return p.agotado || p.aptInventario <= 0
}

/** Los agotados van al final, como en la Tienda. */
const platillos = computed(() =>
  productos.value
    .filter((p) => p.subgrupo === subgrupo.value)
    .sort((a, b) => Number(sinExistencia(a)) - Number(sinExistencia(b))),
)

const nombrePestana = computed(() => SUBGRUPOS.find((s) => s.valor === subgrupo.value)?.etiqueta)

// --- ¿Cuándo lo necesitas? ---

const ahora = new Date()
const dias = diasDeEntrega(ahora)

type Modo = 'unico' | 'semana'
const modo = ref<Modo>('unico')

/** El día al que van los platillos que se agregan arriba. */
const diaActivo = ref(dias[0]!.clave)

/** Cuántos lleva de cada platillo, por día y por id. */
const pedidos = ref<Record<string, Record<string, number>>>({})

const cantidades = computed(() => pedidos.value[diaActivo.value] ?? {})

function fijar(id: string, cantidad: number): void {
  const delDia = { ...cantidades.value, [id]: cantidad }
  if (cantidad <= 0) {
    delete delDia[id]
    // Sin unidades la sección se va, y con ella lo que había escrito.
    escribirNota(id, '')
    abiertas.value[id] = false
  }
  pedidos.value[diaActivo.value] = delDia
}

/**
 * Cuántos lleva de un platillo en los días que se van a pedir. En «Toda la
 * semana» se suman todos: cada día aparta del mismo saldo.
 */
function pedidoEnTotal(id: string): number {
  return dias
    .filter((dia) => modo.value === 'semana' || dia.clave === diaActivo.value)
    .reduce((n, dia) => n + (pedidos.value[dia.clave]?.[id] ?? 0), 0)
}

/** Ya lleva todo lo que hay: el «+» no suma más. */
function alTope(p: Producto): boolean {
  return pedidoEnTotal(p.id) >= p.aptInventario
}

/** «Instrucciones especiales» por día y por platillo, como las cantidades. */
const notas = ref<Record<string, Record<string, string>>>({})
const notasDelDia = computed(() => notas.value[diaActivo.value] ?? {})

/** Qué platillos tienen desplegadas sus instrucciones. Solo es de la pantalla. */
const abiertas = ref<Record<string, boolean>>({})

function escribirNota(id: string, texto: string): void {
  const delDia = { ...notasDelDia.value, [id]: texto }
  if (!texto) delete delDia[id]
  notas.value[diaActivo.value] = delDia
}

/** Lo que se le pide valorar a la API: los días que cuentan, con sus platillos. */
const porValorar = computed(() =>
  dias
    .filter((dia) => modo.value === 'semana' || dia.clave === diaActivo.value)
    .map((dia) => ({
      fecha: dia.clave,
      items: Object.entries(pedidos.value[dia.clave] ?? {}).map(([productoId, cantidad]) => ({
        productoId,
        cantidad,
      })),
    }))
    .filter((d) => d.items.length > 0),
)
const clavePedido = computed(() => JSON.stringify(porValorar.value))

/** La última respuesta y el pedido al que corresponde. */
const valoracion = ref<{ clave: string; datos: ValoracionAlimentos } | null>(null)
const errorTotal = ref(false)

/** Solo si es de lo que hay en pantalla: entre un «+» y la respuesta, el total es el de antes. */
const vigente = computed(() =>
  valoracion.value?.clave === clavePedido.value ? valoracion.value.datos : null,
)
const total = computed(() => (porValorar.value.length === 0 ? 0 : (vigente.value?.total ?? null)))

async function valorar(): Promise<void> {
  const clave = clavePedido.value
  const enviados = porValorar.value
  errorTotal.value = false
  if (enviados.length === 0) return
  try {
    const datos = await http.post<ValoracionAlimentos>('/carrito/alimentos', { dias: enviados })
    // Cambió mientras respondía: ya va otra petición con lo nuevo.
    if (clave !== clavePedido.value) return
    valoracion.value = { clave, datos }
    if (datos.avisos.length > 0) quitarNoDisponibles(enviados, datos)
  } catch {
    if (clave === clavePedido.value) errorTotal.value = true
  }
}

/**
 * Lo que se agotó o se borró mientras armaba el pedido sale de él con su aviso:
 * mandarlo por WhatsApp sería pedir algo que no hay. Se vuelve a leer el
 * catálogo para que la tarjeta diga «Agotado».
 */
function quitarNoDisponibles(enviados: typeof porValorar.value, datos: ValoracionAlimentos): void {
  for (const [i, dia] of enviados.entries()) {
    const quedan = new Set(datos.dias[i]?.items.map((item) => item.productoId))
    pedidos.value[dia.fecha] = Object.fromEntries(
      dia.items.filter((x) => quedan.has(x.productoId)).map((x) => [x.productoId, x.cantidad]),
    )
  }
  for (const aviso of datos.avisos) ui.error(aviso)
  void cargar()
}

/** Se espera a que deje de tocar el «+» para no hacer una petición por pieza. */
let espera: ReturnType<typeof setTimeout> | undefined
watch(clavePedido, () => {
  clearTimeout(espera)
  errorTotal.value = false
  espera = setTimeout(valorar, 300)
})
onBeforeUnmount(() => clearTimeout(espera))

/** Lo pedido en cada día, con el importe que dio la API. */
const porDia = computed<ComandaDelDia[]>(() =>
  dias.map((dia) => {
    const importes = vigente.value?.dias.find((d) => d.fecha === dia.clave)?.items
    return {
      dia,
      lineas: productos.value.flatMap((p) => {
        const cantidad = pedidos.value[dia.clave]?.[p.id] ?? 0
        if (!cantidad) return []
        return [
          {
            id: p.id,
            nombre: p.nombre,
            imagen: p.imagenUrl,
            cantidad,
            importe: importes?.find((i) => i.productoId === p.id)?.importe ?? null,
            nota: notas.value[dia.clave]?.[p.id]?.trim() ?? '',
          },
        ]
      }),
    }
  }),
)

/** Lo que se pide de verdad: en «Pedido único» solo cuenta el día elegido. */
const comanda = computed(() =>
  porDia.value.filter(
    (d) => d.lineas.length > 0 && (modo.value === 'semana' || d.dia.clave === diaActivo.value),
  ),
)

/** Los siete días como se pintan; en «Pedido único» los demás salen vacíos. */
const tarjetasDia = computed(() =>
  porDia.value.map(({ dia }) => ({
    dia,
    lineas: comanda.value.find((c) => c.dia.clave === dia.clave)?.lineas ?? [],
  })),
)

/**
 * En «Toda la semana» tocar un día es pasar a llenarlo. En «Pedido único» es
 * cambiar la fecha, así que lo pedido se va con él. Se intercambia con lo que
 * tuviera ese día para no perder lo armado si vuelve a «Toda la semana».
 */
function elegirDia(clave: string): void {
  if (modo.value === 'unico' && clave !== diaActivo.value) {
    const suyo = pedidos.value[clave] ?? {}
    pedidos.value[clave] = cantidades.value
    pedidos.value[diaActivo.value] = suyo
    // Las instrucciones viajan con sus platillos.
    const suyas = notas.value[clave] ?? {}
    notas.value[clave] = notasDelDia.value
    notas.value[diaActivo.value] = suyas
  }
  diaActivo.value = clave
}

function cambiarModo(nuevo: Modo): void {
  // Si el día abierto está vacío, el pedido único se queda con el primero que sí tiene algo.
  if (nuevo === 'unico' && Object.keys(cantidades.value).length === 0) {
    const conAlgo = porDia.value.find((d) => d.lineas.length > 0)
    if (conAlgo) diaActivo.value = conAlgo.dia.clave
  }
  modo.value = nuevo
}

// --- ¿Dónde entregamos? ---

/* El mismo mapa del perfil y de envíos (Leaflet), que se baja solo al abrirlo. */
const mapaFallo = ref(false)
const MapaDireccion = defineAsyncComponent({
  loader: () => import('@/components/MapaDireccion.vue'),
  onError: (_error, _reintentar, rendirse) => {
    mapaFallo.value = true
    rendirse()
  },
})

const mapaAbierto = ref(false)
const punto = ref<{ lat: number; lng: number } | null>(null)
const direccion = ref('')
const buscandoDireccion = ref(false)
/** Del pin: hay asociados que cubren por colonia y no por distancia. */
const zona = ref<{ colonia?: string; cp?: string }>({})
/** Opcionales: van en el mensaje solo si los llena. */
const referencia = ref('')
const recibe = ref('')

const geocodificador = crearGeocodificador(
  (campos) => {
    const partes = [campos?.calle, campos?.colonia, campos?.ciudad].filter(Boolean)
    // Sin respuesta quedan las coordenadas: el punto es válido aunque no tenga nombre.
    direccion.value = partes.join(', ') || coordenadas()
    zona.value = { colonia: campos?.colonia, cp: campos?.cp }
  },
  (ocupado) => {
    buscandoDireccion.value = ocupado
  },
)
onBeforeUnmount(() => geocodificador.detener())

function coordenadas(): string {
  return punto.value ? `${punto.value.lat.toFixed(5)}, ${punto.value.lng.toFixed(5)}` : ''
}

function moverPunto(nuevo: { lat: number; lng: number }): void {
  punto.value = nuevo
  // La dirección anterior ya no es la del pin: mientras llega la nueva no se enseña.
  direccion.value = coordenadas()
  zona.value = {}
  geocodificador.buscar(nuevo.lat, nuevo.lng)
}

// --- Horario de entrega ---

const horario = ref<number | null>(null)

/*
 * La hora con la que se recortan los horarios de hoy. Se refresca cada minuto:
 * con el tiempo de preparación, quien deja la pantalla abierta un rato podría
 * elegir un rango que ya no da tiempo.
 */
const reloj = ref(new Date())
const tic = setInterval(() => (reloj.value = new Date()), 60_000)
onBeforeUnmount(() => clearInterval(tic))

/** El horario es uno para todos los días: si uno es hoy, lo que ya pasó no sirve. */
const hoy = computed(() => comanda.value.find((d) => d.dia.esHoy))

/** Lo que tarda lo más lento de lo pedido para hoy: hasta entonces no se puede entregar. */
const preparacionHoy = computed(() =>
  Math.max(
    0,
    ...(hoy.value?.lineas ?? []).map(
      (l) => productos.value.find((p) => p.id === l.id)?.tiempoPreparacion ?? 0,
    ),
  ),
)

const horarios = computed(() =>
  HORARIOS.map((h) => ({
    ...h,
    pasado: !!hoy.value && yaPaso(h, reloj.value, preparacionHoy.value),
  })),
)
/* Los que ya pasaron no se muestran: en la lista nativa de iPhone un rango
   deshabilitado solo se ve un poco más claro y confunde. */
const horariosDisponibles = computed(() => horarios.value.filter((h) => !h.pasado))
const hoySinHorario = computed(() => !!hoy.value && horarios.value.every((h) => h.pasado))
watch(horarios, (lista) => {
  if (lista.find((h) => h.inicio === horario.value)?.pasado) horario.value = null
})

// --- WhatsApp ---

const enlaceDudas = enlaceAlNegocio('Quiero saber más sobre alimentos preparados.')

/** Sin platillos, lugar u horario el botón queda apagado. */
const completo = computed(
  () => comanda.value.length > 0 && direccion.value.trim() !== '' && horario.value !== null,
)

/** Mientras se busca la dirección del pin no se sabe ni la calle ni la colonia. */
const puedeConfirmar = computed(
  () => completo.value && total.value !== null && !buscandoDireccion.value,
)
const enviando = ref(false)

/**
 * Guarda el pedido y después abre WhatsApp con el mensaje, folio incluido. Si
 * no se guarda (se agotó algo, sin red…), no se abre nada: el mensaje sería de
 * un pedido que el negocio no tiene.
 */
async function confirmar(): Promise<void> {
  if (!puedeConfirmar.value || enviando.value || horario.value === null) return
  const etiquetaHorario = HORARIOS.find((h) => h.inicio === horario.value)?.etiqueta ?? ''
  // Antes del primer `await`: después Safari de iPhone ya no la deja abrir.
  const ventana = window.open('', '_blank')
  enviando.value = true
  try {
    const creado = await http.post<PedidoAlimentosCreado>('/alimentos/pedidos', {
      modo: modo.value === 'unico' ? 'UNICO' : 'SEMANA',
      dias: comanda.value.map(({ dia, lineas }) => ({
        fecha: dia.clave,
        items: lineas.map((l) => ({
          productoId: l.id,
          cantidad: l.cantidad,
          ...(l.nota ? { instrucciones: l.nota } : {}),
        })),
      })),
      direccion: direccion.value.trim(),
      ...zona.value,
      lat: punto.value?.lat ?? null,
      lng: punto.value?.lng ?? null,
      referencia: referencia.value.trim(),
      recibe: recibe.value.trim(),
      horarioInicio: horario.value,
      horario: etiquetaHorario,
    })
    const enlace = enlaceAlNegocio(
      mensajeDeAlimentos({
        folio: creado.folio,
        cliente: auth.usuario?.nombre,
        comanda: comanda.value,
        total: creado.total,
        direccion: direccion.value.trim(),
        punto: punto.value,
        referencia: referencia.value,
        recibe: recibe.value,
        horario: etiquetaHorario,
      }),
    )
    // Sin ventana (bloqueada) se va en esta misma pestaña.
    if (ventana) ventana.location.href = enlace
    else window.location.href = enlace
    ui.exito(`Pedido ${folioAlimentos(creado.folio)} guardado.`)
    vaciar()
    nuevoPedido()
  } catch (fallo) {
    ventana?.close()
    ui.errorDeApi(fallo)
    // Lo agotado o borrado se ve al volver a leer el catálogo y valorar.
    void cargar()
    void valorar()
  } finally {
    enviando.value = false
  }
}

/** Ya guardado: lo de la pantalla no se debe poder mandar dos veces. */
function vaciar(): void {
  pedidos.value = {}
  notas.value = {}
  abiertas.value = {}
}

const raiz = ref<HTMLElement | null>(null)

/**
 * Al volver de WhatsApp el cliente se quedaba abajo, con el pedido vacío y el
 * botón apagado, como si la pantalla se hubiera trabado. Se sube al principio
 * para empezar otro pedido, y se vuelve a leer el catálogo: lo que se acaba de
 * pedir pudo dejar platillos agotados. Quien desplaza es `.app-screen`.
 */
function nuevoPedido(): void {
  diaActivo.value = dias[0]!.clave
  raiz.value?.closest('.app-screen')?.scrollTo({ top: 0 })
  void cargar()
}

// Las filas de la pestaña anterior no deben quedar a media pista al volver.
const pista = ref<HTMLElement | null>(null)

function elegir(clave: SubgrupoAlimento): void {
  subgrupo.value = clave
  pista.value?.scrollTo({ left: 0 })
}
</script>

<template>
  <div ref="raiz" class="alimentos">
    <!-- El título va en la barra naranja; el subtítulo se queda en la pantalla. -->
    <Teleport defer to="#topbar-titulo">
      <h1 class="titulo">Alimentos Preparados</h1>
    </Teleport>
    <p class="subtitulo">Olvídate del lunch, comida… ¡Nosotros lo resolvemos!</p>

    <div class="pestanas" role="tablist" aria-label="Subgrupo">
      <button
        v-for="pestana in SUBGRUPOS"
        :key="pestana.valor"
        type="button"
        role="tab"
        class="pestana"
        :class="{ activa: subgrupo === pestana.valor }"
        :aria-selected="subgrupo === pestana.valor"
        @click="elegir(pestana.valor)"
      >
        <img :src="ICONOS[pestana.valor]" alt="" />
        {{ pestana.etiqueta }}
      </button>
    </div>

    <div v-if="cargando && productos.length === 0" class="platillos" aria-hidden="true">
      <div v-for="n in 3" :key="n" class="platillo esqueleto" />
    </div>
    <div v-else-if="fallo && productos.length === 0" class="empty-block">
      No pudimos cargar los platillos.
      <button type="button" class="btn-secondary reintentar" @click="cargar">Reintentar</button>
    </div>
    <p v-else-if="platillos.length === 0" class="empty-block">
      Todavía no hay platillos en {{ nombrePestana }}.
    </p>
    <div v-else ref="pista" class="platillos" role="tabpanel">
      <article
        v-for="platillo in platillos"
        :key="platillo.id"
        class="platillo"
        :class="{ agotado: sinExistencia(platillo) }"
      >
        <!-- Sin foto el recuadro queda vacío, como en la Tienda. -->
        <img
          v-if="platillo.imagenUrl"
          class="foto"
          :class="{ vertical: fotosVerticales.has(platillo.id) }"
          :src="platillo.imagenUrl"
          :alt="platillo.nombre"
          @load="medirFoto(platillo.id, $event)"
        />
        <div v-else class="foto" />
        <div class="cuerpo">
          <p class="nombre">{{ platillo.nombre }}</p>
          <p v-if="platillo.descripcion" class="descripcion">{{ platillo.descripcion }}</p>
          <p class="precio">{{ dinero(platillo.precioVenta) }} <span class="moneda">MXN</span></p>

          <p v-if="sinExistencia(platillo)" class="agregar sin-existencia">Agotado</p>
          <div v-else-if="cantidades[platillo.id]" class="stepper">
            <button
              type="button"
              class="menos"
              :aria-label="`Quitar un ${platillo.nombre}`"
              @click="fijar(platillo.id, (cantidades[platillo.id] ?? 0) - 1)"
            >
              −
            </button>
            <span class="cuenta" aria-live="polite">{{ cantidades[platillo.id] }}</span>
            <button
              type="button"
              class="mas"
              :disabled="alTope(platillo)"
              :aria-label="`Añadir un ${platillo.nombre}`"
              @click="fijar(platillo.id, (cantidades[platillo.id] ?? 0) + 1)"
            >
              +
            </button>
          </div>
          <button
            v-else
            type="button"
            class="agregar"
            :disabled="alTope(platillo)"
            @click="fijar(platillo.id, 1)"
          >
            + Agregar
          </button>

          <!-- Aparece con la primera unidad; se despliega solo si quiere escribir algo. -->
          <div v-if="!sinExistencia(platillo) && cantidades[platillo.id]" class="instrucciones">
            <button
              type="button"
              class="instrucciones-boton"
              :aria-expanded="abiertas[platillo.id] === true"
              :aria-controls="`nota-${platillo.id}`"
              @click="abiertas[platillo.id] = !abiertas[platillo.id]"
            >
              Instrucciones especiales
              <svg
                class="doble-flecha"
                :class="{ abierta: abiertas[platillo.id] }"
                viewBox="0 0 12 12"
                aria-hidden="true"
              >
                <path d="M3 2.5l3 3 3-3M3 6.5l3 3 3-3" />
              </svg>
            </button>
            <textarea
              v-if="abiertas[platillo.id]"
              :id="`nota-${platillo.id}`"
              class="form-textarea nota-platillo"
              rows="2"
              maxlength="200"
              :aria-label="`Instrucciones especiales para ${platillo.nombre}`"
              placeholder="Ej. sin cebolla, salsa aparte…"
              :value="notasDelDia[platillo.id] ?? ''"
              @input="escribirNota(platillo.id, ($event.target as HTMLTextAreaElement).value)"
            />
          </div>
        </div>
      </article>
    </div>

    <section class="bloque">
      <div class="bloque-cabeza">
        <h2 class="bloque-titulo">¿Cuándo lo necesitas?</h2>
        <div class="modos" role="group" aria-label="Tipo de pedido">
          <button
            type="button"
            :class="{ activo: modo === 'unico' }"
            :aria-pressed="modo === 'unico'"
            @click="cambiarModo('unico')"
          >
            Pedido único
          </button>
          <button
            type="button"
            :class="{ activo: modo === 'semana' }"
            :aria-pressed="modo === 'semana'"
            @click="cambiarModo('semana')"
          >
            Toda la semana
          </button>
        </div>
      </div>

      <div class="dias">
        <button
          v-for="{ dia, lineas } in tarjetasDia"
          :key="dia.clave"
          type="button"
          class="dia"
          :class="{ activo: dia.clave === diaActivo }"
          :aria-pressed="dia.clave === diaActivo"
          @click="elegirDia(dia.clave)"
        >
          <span class="dia-cabeza">
            {{ dia.etiqueta }}
            <span class="palomita" :class="{ puesta: lineas.length > 0 }" aria-hidden="true">
              <svg v-if="lineas.length > 0" viewBox="0 0 12 12">
                <path d="M2.5 6.2l2.4 2.4 4.6-5" />
              </svg>
            </span>
          </span>
          <img v-if="lineas[0]?.imagen" class="dia-foto" :src="lineas[0].imagen" alt="" />
          <span v-else class="dia-foto" />
          <span class="dia-platillo">{{ lineas[0]?.nombre ?? 'Sin elegir' }}</span>
          <span v-if="lineas.length > 1" class="dia-mas">+{{ lineas.length - 1 }} más</span>
        </button>
      </div>
    </section>

    <section class="bloque">
      <h2 class="bloque-titulo"><img :src="iconoPin" alt="" />¿Dónde entregamos?</h2>
      <!-- Sin mapa (no cargó Leaflet) queda escribir la dirección. -->
      <input
        v-if="mapaFallo"
        v-model="direccion"
        class="form-input campo"
        type="text"
        autocomplete="street-address"
        aria-label="Lugar de entrega"
        placeholder="Calle, número, colonia y ciudad"
      />
      <template v-else>
        <button
          type="button"
          class="lugar"
          :aria-expanded="mapaAbierto"
          @click="mapaAbierto = !mapaAbierto"
        >
          <img :src="iconoCasa" alt="" />
          <span class="lugar-texto" :class="{ vacio: !direccion }">
            {{
              buscandoDireccion
                ? 'Buscando la dirección…'
                : direccion || 'Elige el lugar en el mapa'
            }}
          </span>
          <svg
            class="flecha"
            :class="{ abierta: mapaAbierto }"
            viewBox="0 0 12 12"
            aria-hidden="true"
          >
            <path d="M4 2l4 4-4 4" />
          </svg>
        </button>
        <div v-if="mapaAbierto" class="elegir-mapa">
          <MapaDireccion
            :lat="punto?.lat ?? null"
            :lng="punto?.lng ?? null"
            pista="Arrastra el marcador o toca el mapa en el lugar exacto de entrega."
            @mover="moverPunto"
          />
          <button
            v-if="punto"
            type="button"
            class="btn-secondary listo"
            @click="mapaAbierto = false"
          >
            Usar este lugar
          </button>
        </div>
      </template>

      <label class="etiqueta-campo" for="alimentos-referencia">Referencia domicilio</label>
      <input
        id="alimentos-referencia"
        v-model="referencia"
        class="form-input campo"
        type="text"
        maxlength="200"
        placeholder="Ej. portón verde, junto a la farmacia"
      />
      <label class="etiqueta-campo" for="alimentos-recibe">Recibe</label>
      <input
        id="alimentos-recibe"
        v-model="recibe"
        class="form-input campo"
        type="text"
        maxlength="80"
        autocomplete="name"
        placeholder="Nombre de quien recibe"
      />

      <label class="bloque-titulo chico" for="alimentos-horario">
        <img :src="iconoReloj" alt="" />Horarios disponibles
      </label>
      <select id="alimentos-horario" v-model="horario" class="select-input campo">
        <option :value="null" disabled>Elige un horario</option>
        <option v-for="h in horariosDisponibles" :key="h.inicio" :value="h.inicio">
          {{ h.etiqueta }}
        </option>
      </select>
      <p v-if="hoySinHorario" class="nota" role="alert">
        Hoy ya no da tiempo de prepararlo: elige otro día.
      </p>
    </section>

    <section class="bloque">
      <h2 class="bloque-titulo"><img :src="iconoComanda" alt="" />Tu pedido</h2>
      <p v-if="comanda.length === 0" class="nota">Aún no agregas platillos.</p>
      <template v-for="{ dia, lineas } in comanda" :key="dia.clave">
        <p class="comanda-dia">{{ dia.etiqueta }}</p>
        <template v-for="linea in lineas" :key="linea.id">
          <p class="comanda-linea">
            <span>{{ linea.cantidad }} × {{ linea.nombre }}</span>
            <span>{{ linea.importe === null ? '…' : dinero(linea.importe) }}</span>
          </p>
          <p v-if="linea.nota" class="comanda-nota">{{ linea.nota }}</p>
        </template>
      </template>
      <p class="comanda-total">
        <span>Total:</span>
        <strong>{{ total === null ? '…' : dinero(total) }} <span class="moneda">MXN</span></strong>
      </p>
      <p v-if="errorTotal" class="nota" role="alert">
        No pudimos calcular el total.
        <button type="button" class="btn-secondary reintentar" @click="valorar">Reintentar</button>
      </p>
    </section>

    <div class="acciones">
      <a :href="enlaceDudas" class="dudas" target="_blank" rel="noopener">
        <img :src="iconoWhatsapp" alt="" />
        <span>¿Dudas? Escríbenos por WhatsApp<strong>921 145 5847</strong></span>
      </a>
      <button
        type="button"
        class="btn-primary confirmar"
        :disabled="!puedeConfirmar || enviando"
        @click="confirmar"
      >
        <img :src="iconoCarrito" alt="" />{{ enviando ? 'Guardando…' : 'Confirmar Pedido →' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
/*
 * Va en la barra naranja (Teleport), en blanco. A 19px se encimaba con «Regresar»
 * en el iPhone: en una línea y, si aun así no cabe, con puntos suspensivos.
 */
.titulo {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 17px;
  line-height: 1.2;
  color: var(--white);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin: 0 4px;
}

.subtitulo {
  font-size: 13px;
  color: var(--muted);
  margin: 14px 18px 0;
}

/*
 * Las pestañas, los platillos y los días se deslizan de lado cuando no caben. El relleno
 * final va en `::after` porque Safari ignoraba el `padding-right` de un
 * contenedor flex con scroll.
 */
.pestanas,
.platillos,
.dias {
  display: flex;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
}

.pestanas::-webkit-scrollbar,
.platillos::-webkit-scrollbar,
.dias::-webkit-scrollbar {
  display: none;
}

.pestanas::after,
.platillos::after,
.dias::after {
  content: '';
  flex: 0 0 10px;
}

.pestanas {
  gap: 8px;
  padding: 10px 0 6px 18px;
  margin-bottom: 8px;
}

.pestana {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  margin: 0;
  padding: 7px 14px 7px 10px;
  background: var(--white);
  border: 1.5px solid var(--line);
  border-radius: 999px;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 13px;
  color: var(--ink);
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.pestana img {
  display: block;
  width: 20px;
  height: 20px;
  object-fit: contain;
}

.pestana.activa {
  background: var(--terracotta);
  border-color: var(--terracotta);
  color: var(--white);
}

/* En la pestaña elegida el icono va en blanco, como el de «Comida» en el diseño. */
.pestana.activa img {
  filter: brightness(0) invert(1);
}

/*
 * La pista tiene relleno arriba y abajo para que `overflow` no corte la sombra
 * de las tarjetas.
 */
.platillos {
  gap: 10px;
  padding: 2px 0 12px 18px;
  scroll-snap-type: x proximity;
  scroll-padding-left: 18px;
}

/* Dos tarjetas a la vista y la tercera asomando, para que se note que hay más. */
.platillo {
  flex: 0 0 180px;
  display: flex;
  flex-direction: column;
  background: var(--white);
  border-radius: var(--radius-md);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
  overflow: hidden;
  scroll-snap-align: start;
}

/*
 * Sin foto, el recuadro es crema. Con foto horizontal, `cover`: llena todo el
 * recuadro. Con foto vertical (botellas), `contain`: entra completa sin perder la
 * tapa, y lo que sobra queda en blanco, igual que el fondo de las fotos.
 */
.foto {
  display: block;
  width: 100%;
  height: 150px;
  background: var(--cream-2);
}

img.foto {
  object-fit: cover;
  background: var(--white);
}

img.foto.vertical {
  object-fit: contain;
}

/* Columna: el botón baja al pie para que todos queden a la misma altura. */
.cuerpo {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 8px 10px 10px;
  text-align: center;
}

.nombre {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 13px;
  line-height: 1.25;
  color: var(--ink);
  margin: 0;
}

.descripcion {
  font-size: 11px;
  line-height: 1.3;
  color: var(--muted);
  margin: 3px 0 0;
}

.precio {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 16px;
  color: var(--terracotta);
  margin: auto 0 0;
  padding-top: 6px;
}

.moneda {
  font-size: 10px;
  font-weight: 700;
}

/* Apagado como en la Tienda: se ve que existe, pero no se puede pedir. */
.platillo.agotado .foto,
.platillo.agotado .nombre,
.platillo.agotado .descripcion,
.platillo.agotado .precio {
  filter: grayscale(100%);
  opacity: 0.5;
}

.agregar.sin-existencia {
  line-height: 32px;
  margin-bottom: 0;
  color: var(--muted);
  cursor: default;
}

.esqueleto {
  height: 290px;
  background: var(--cream-2);
}

.reintentar {
  display: block;
  margin: 10px auto 0;
}

.agregar,
.stepper {
  width: 100%;
  height: 32px;
  margin-top: 8px;
}

.agregar {
  padding: 0;
  background: var(--cream-2);
  border: none;
  border-radius: 999px;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  color: var(--ink);
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.stepper {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

/*
 * Safari de iPhone le pone a los botones su propio relleno: en un círculo de
 * ancho fijo descentra el signo. Se anula y el signo se centra con flex.
 */
.stepper button {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 30px;
  height: 30px;
  padding: 0;
  margin: 0;
  border-radius: 50%;
  font-weight: 800;
  font-size: 17px;
  line-height: 1;
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.stepper .menos {
  background: var(--white);
  border: 1.5px solid var(--line);
  color: var(--ink);
}

.stepper .mas {
  background: var(--terracotta);
  border: none;
  color: var(--white);
}

/* Ya lleva todo lo que hay del platillo. */
.stepper .mas:disabled,
.agregar:disabled {
  opacity: 0.4;
  cursor: default;
}

.instrucciones {
  width: 100%;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
}

.instrucciones-boton {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  margin: 0;
  padding: 2px 0;
  background: none;
  border: none;
  font-family: var(--font-heading);
  font-weight: 600;
  font-size: 12px;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.doble-flecha {
  display: block;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  fill: none;
  stroke: var(--terracotta);
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.15s ease;
}

/* Abierta apunta hacia arriba: tocarla otra vez contrae la sección. */
.doble-flecha.abierta {
  transform: rotate(180deg);
}

/* 16px: con menos, Safari de iPhone hace zoom al enfocar. */
.nota-platillo {
  display: block;
  margin: 6px 0 0;
  padding: 8px 10px;
  font-size: 16px;
  line-height: 1.3;
}

.cuenta {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 15px;
  color: var(--ink);
}

.bloque {
  margin: 0 18px 12px;
  padding: 14px;
  background: var(--white);
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
}

/*
 * Título y selector en una fila. En el iPhone no caben los dos en una línea: el
 * título se parte en dos renglones y el selector conserva su tamaño.
 */
.bloque-cabeza {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.bloque-cabeza .bloque-titulo {
  flex: 1;
  min-width: 0;
  line-height: 1.25;
}

.bloque-cabeza .modos {
  flex-shrink: 0;
}

.bloque-titulo {
  display: flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 15px;
  color: var(--ink);
  margin: 0;
}

.bloque-titulo img {
  width: 20px;
  height: 20px;
  object-fit: contain;
}

.bloque-titulo.chico {
  font-size: 13px;
  margin-top: 14px;
}

.bloque-titulo.chico img {
  width: 17px;
  height: 17px;
}

.nota {
  font-size: 12px;
  color: var(--muted);
  margin: 8px 0 0;
}

.modos {
  display: flex;
  padding: 3px;
  background: var(--cream-2);
  border: 1px solid var(--line);
  border-radius: 999px;
}

.modos button {
  margin: 0;
  padding: 6px 11px;
  background: none;
  border: none;
  border-radius: 999px;
  font-family: var(--font-heading);
  font-weight: 600;
  font-size: 11.5px;
  color: var(--ink);
  white-space: nowrap;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.modos button.activo {
  background: var(--terracotta);
  color: var(--white);
}

/* La fila llega a las orillas del bloque: así se ve cortado el día que sigue. */
.dias {
  gap: 6px;
  margin: 10px -14px 0;
  padding-left: 14px;
}

.dia {
  flex: 0 0 84px;
  display: flex;
  flex-direction: column;
  align-items: center;
  margin: 0;
  padding: 7px 5px 8px;
  background: var(--cream-2);
  border: 1.5px solid var(--line);
  border-radius: 12px;
  font-family: var(--font-body);
  color: var(--ink);
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.dia.activo {
  background: var(--white);
  border-color: var(--terracotta);
}

.dia-cabeza {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 11.5px;
  white-space: nowrap;
}

.palomita {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  border: 1.5px solid var(--line);
  border-radius: 50%;
  background: var(--white);
}

.palomita.puesta {
  background: var(--sage);
  border-color: var(--sage);
}

.palomita svg,
.flecha {
  display: block;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.palomita svg {
  color: var(--white);
}

.dia-foto {
  display: block;
  width: 100%;
  height: 44px;
  margin: 6px 0 5px;
  border-radius: 8px;
  background: var(--neutro);
  object-fit: cover;
}

.dia-platillo {
  font-size: 10.5px;
  line-height: 1.25;
}

.dia-mas {
  font-size: 10px;
  color: var(--muted);
}

.lugar {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  margin: 10px 0 0;
  padding: 11px 12px;
  background: var(--cream-2);
  border: 1.5px solid var(--line);
  border-radius: 11px;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.lugar img {
  width: 18px;
  height: 18px;
  object-fit: contain;
}

.lugar-texto {
  flex: 1;
  min-width: 0;
  font-family: var(--font-body);
  font-size: 13px;
  line-height: 1.3;
}

.lugar-texto.vacio {
  color: var(--muted);
}

.flecha {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  transition: transform 0.15s ease;
}

.flecha.abierta {
  transform: rotate(90deg);
}

/*
 * `isolation`: Leaflet usa z-index de hasta 1000 y sin esto sus controles se
 * encimarían en las barras fijas. Alto en dvh para no tapar la pantalla del iPhone.
 */
.elegir-mapa {
  margin-top: 10px;
  isolation: isolate;
}

.elegir-mapa :deep(.mapa) {
  height: 320px;
  height: min(320px, 45dvh);
}

.listo {
  display: block;
  width: 100%;
  margin-top: 6px;
}

.etiqueta-campo {
  display: block;
  font-family: var(--font-heading);
  font-weight: 600;
  font-size: 12.5px;
  color: var(--ink);
  margin: 12px 0 0;
}

/* 16px evita que Safari de iPhone haga zoom al enfocar el campo. */
.campo {
  font-size: 16px;
  margin: 8px 0 0;
}

.comanda-dia {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12px;
  color: var(--terracotta-dark);
  margin: 10px 0 0;
}

.comanda-linea,
.comanda-total {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.comanda-linea {
  font-size: 13px;
  color: var(--ink);
  margin: 4px 0 0;
}

/* Lo que escribió puede ser largo: se parte en renglones en vez de salirse. */
.comanda-nota {
  font-size: 12px;
  font-style: italic;
  line-height: 1.3;
  color: var(--muted);
  overflow-wrap: anywhere;
  margin: 2px 0 0 12px;
}

.comanda-total {
  align-items: baseline;
  margin: 12px 0 0;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 15px;
  color: var(--ink);
}

.comanda-total strong {
  font-size: 19px;
  font-weight: 800;
  color: var(--terracotta);
}

/* Lado a lado como en el diseño; en pantallas muy angostas el segundo baja. */
.acciones {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 18px;
}

.dudas,
.confirmar {
  flex: 1 1 150px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 52px;
  padding: 8px 10px;
  border-radius: 13px;
  text-decoration: none;
}

.dudas {
  background: var(--ink);
  color: var(--white);
  font-size: 10px;
  line-height: 1.25;
}

.dudas strong {
  display: block;
  font-family: var(--font-heading);
  font-size: 14px;
}

.dudas img {
  width: 30px;
  height: 30px;
  object-fit: contain;
}

/* En una línea: con el ancho justo del teléfono la flecha se caía al renglón de abajo. */
.confirmar {
  gap: 6px;
  padding: 8px;
  font-size: 12px;
  white-space: nowrap;
}

.confirmar img {
  width: 20px;
  height: 20px;
  object-fit: contain;
}
</style>
