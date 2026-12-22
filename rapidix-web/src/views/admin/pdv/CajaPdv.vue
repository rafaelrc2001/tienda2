<script setup lang="ts">
/**
 * PDV → Punto de Venta: la caja de un turno abierto, en tres pasos.
 *
 * Los pasos van en una fila de pestañas y solo se ve uno a la vez: abrir uno
 * esconde los otros dos, y se puede volver a cualquiera sin perder la orden.
 * Así la caja no crece hacia abajo ni obliga a desplazarse para cobrar. Cada
 * pestaña enseña en pequeño lo que ya lleva: quién es el cliente, cuántas
 * piezas y cuánto se va a cobrar.
 *
 *  1. **Teléfono o nombre del cliente**, con su teclado: como en el login de
 *     la app, el mismo campo acepta los dos. Desde el tercer dígito (o la
 *     segunda letra) despliega a los registrados que coinciden y se toca uno;
 *     un teléfono que no está registrado pide el nombre para darlo de alta.
 *  2. **Tienda**: el catálogo, en el orden que ese cliente vería en la Tienda,
 *     con «repite tu última compra».
 *  3. **Pedido**: el resumen, cómo se lo lleva, cómo paga y los tres botones.
 *
 * Es el checkout de la app hecho por el cajero. Ningún importe se calcula
 * aquí: cada cambio de la orden se manda a previsualizar y se pinta lo que
 * responde la API. Las respuestas viejas se descartan por número de petición.
 *
 * El catálogo enseña todos los productos, pero solo se vende lo que tiene la
 * tienda del turno: el resto sale como agotado y la cantidad se topa a lo que
 * hay. «Confirmar pedido» lo crea y lo deja pagado: el PDV cobra de contado,
 * se lo lleve o vaya a domicilio. «Entregado» lo da por entregado, y es cuando la mercancía sale
 * del inventario de la tienda. Un pedido a domicilio se confirma aquí y sigue
 * por Operaciones y Rutas.
 *
 * Con `correccion` la caja abre ya llena con un pedido del turno que se
 * capturó mal (Pedidos del turno → «Editar»): su cliente, lo que llevaba y
 * cómo pagó. Todo se puede cambiar, también el cliente, y «Guardar
 * corrección» cancela el equivocado y captura el bueno en su lugar. La API
 * cuenta como disponible lo que el equivocado tenía, así que el catálogo y la
 * previsualización lo piden con `reemplaza`. Si ya se había entregado, el
 * bueno nace entregado.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ErrorApi, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { dinero, salioDelMostrador, textoPendientes } from '@/utils/formato'
import { filtrarPorTexto } from '@/utils/busqueda'
import { usarCuentasTransferencia } from '@/utils/cuentasTransferencia'
import ComprobanteWhatsApp from '@/components/ComprobanteWhatsApp.vue'
import DatosTransferencia from '@/components/DatosTransferencia.vue'
import PanelUltimoPedido from '@/components/tienda/PanelUltimoPedido.vue'
import iconoPublicoGeneral from '@/assets/pdv/publico-general.png'
import type {
  CatalogoPdv,
  ClientePdv,
  CorreccionPdv,
  MetodoEntrega,
  MetodoPago,
  Pedido,
  PrevisualizacionCarrito,
  ProductoPdv,
  TurnoPdv,
  UltimoPedido,
} from '@/api/tipos'

const props = defineProps<{ turno: TurnoPdv; correccion?: CorreccionPdv | null }>()
const emit = defineEmits<{ terminarCorreccion: [] }>()

/** El pedido que se está corrigiendo, para el `reemplaza` de la API. */
const reemplaza = computed(() => props.correccion?.pedido.id ?? null)

const ui = useUiStore()

const TECLAS = ['1', '2', '3', '4', '5', '6', '7', '8', '9']
const DIGITOS_TELEFONO = 10
/** Lo que se espera tras el último cambio antes de pedir el desglose. */
const ESPERA_MS = 250
/** Lo que hay que bajar para que el bloque de repetir compra se pliegue. */
const SCROLL_PARA_PLEGAR = 60

const raiz = ref<HTMLElement | null>(null)

// ---- Pasos ----
type Paso = 'telefono' | 'tienda' | 'pedido'
/** El único paso a la vista. Los otros dos siguen montados, con lo que llevan. */
const paso = ref<Paso>('telefono')

// ---- Cliente ----
/** Lo que hay en el visor: dígitos del teléfono o, si lleva letras, un nombre. */
const telefono = ref('')
const cliente = ref<ClientePdv | null>(null)
const buscando = ref(false)
/** El teléfono no está registrado: falta su nombre para darlo de alta. */
const pidiendoNombre = ref(false)
const nombreNuevo = ref('')
const errorCliente = ref('')
/** Registrados cuyo teléfono o nombre contiene lo escrito. Se toca uno y se atiende. */
const sugerencias = ref<ClientePdv[]>([])
/** A partir de cuántos dígitos se propone: con menos, casi todos coinciden. */
const DIGITOS_PARA_SUGERIR = 3
/** Con una letra ya basta, pero «a» casa con media cartera: desde dos. */
const LETRAS_PARA_SUGERIR = 2
const LARGO_NOMBRE = 80

/**
 * Se buscó por nombre y no por número. Basta con una letra: un teléfono solo
 * lleva dígitos. Es el mismo criterio que el login y que la API.
 */
const porNombre = computed(() => /\p{L}/u.test(telefono.value))

// ---- Catálogo ----
const catalogo = ref<CatalogoPdv | null>(null)
const familia = ref('')
/** Con texto busca en todas las familias, no solo en la pestaña abierta. */
const busqueda = ref('')
const ultimo = ref<UltimoPedido | null>(null)
/** La última compra plegada a su cabecera: se abre de nuevo con la flecha. */
const plegado = ref(false)

// ---- Orden ----
/** `productoId` → piezas. Solo esto y el pago viajan a la API: nunca precios. */
const cantidades = ref<Record<string, number>>({})
const metodoEntrega = ref<MetodoEntrega>('TIENDA')
const metodoPago = ref<MetodoPago>('EFECTIVO')
/**
 * «Requiere factura», como el del carrito de la Tienda: nace apagado, queda en
 * el pedido y con transferencia decide la cuenta que se le dicta al cliente.
 */
const requiereFactura = ref(false)
const pagoCon = ref('')
const usarBilletera = ref(false)
/** Cuánto se descuenta de la billetera. Vacío es «todo lo que quepa en el total». */
const montoBilletera = ref('')
const previa = ref<PrevisualizacionCarrito | null>(null)
const calculando = ref(false)

// ---- Pedido ya confirmado ----
const pedido = ref<Pedido | null>(null)
const confirmando = ref(false)
const entregando = ref(false)
const errorOrden = ref('')
/**
 * El pedido recién entregado, para mandarle su comprobante por WhatsApp. Va
 * aparte de `pedido`: la caja ya se limpió para el siguiente cliente y esto
 * sigue en pantalla hasta que se envía o se cierra.
 */
const comprobante = ref<Pedido | null>(null)

const items = computed(() =>
  Object.entries(cantidades.value)
    .filter(([, cantidad]) => cantidad > 0)
    .map(([productoId, cantidad]) => ({ productoId, cantidad })),
)

/** Piezas en la orden. Es un conteo para la pestaña, no un importe. */
const piezas = computed(() => items.value.reduce((suma, i) => suma + i.cantidad, 0))

/** Las tres pestañas, con lo que cada una ya lleva resuelto. */
const pasos = computed<{ id: Paso; titulo: string; resumen: string }[]>(() => [
  { id: 'telefono', titulo: 'Teléfono', resumen: cliente.value?.nombre ?? 'Sin cliente' },
  {
    id: 'tienda',
    titulo: 'Tienda',
    resumen:
      piezas.value === 0
        ? 'Sin productos'
        : `${piezas.value} pieza${piezas.value === 1 ? '' : 's'}`,
  },
  {
    id: 'pedido',
    titulo: 'Pedido',
    resumen: pedido.value?.folio ?? (previa.value ? dinero(previa.value.aPagar) : 'Sin total'),
  },
])

/** Lo que el pedido le dejaría en su monedero. En cero con la orden vacía. */
const monedero = computed(() => previa.value?.cashbackBilletera ?? 0)

/** Sin cliente no hay catálogo ni pedido que abrir: primero el teléfono. */
function abrir(destino: Paso): void {
  if (destino !== 'telefono' && !cliente.value) return
  paso.value = destino
}

/**
 * Lo que enseña la rejilla: la familia abierta o, con algo escrito, lo que
 * coincide en cualquier familia y en el orden del catálogo. El cajero que
 * sabe qué le piden no tiene que adivinar en qué pestaña está.
 */
const productos = computed<ProductoPdv[]>(() => {
  const familias = catalogo.value?.familias ?? []
  if (busqueda.value.trim()) {
    return filtrarPorTexto(
      familias.flatMap((f) => f.productos),
      busqueda.value,
      (p) => [p.nombre, p.categoria],
    )
  }
  return familias.find((f) => f.categoria === familia.value)?.productos ?? []
})

/** Tocar una familia deja la búsqueda: si no, la pestaña no cambiaría nada. */
function abrirFamilia(categoria: string): void {
  familia.value = categoria
  busqueda.value = ''
}

/** La orden deja de editarse en cuanto hay pedido: lo confirmado ya tiene folio. */
const bloqueada = computed(() => pedido.value !== null)

const puedeConfirmar = computed(
  () =>
    cliente.value !== null &&
    !bloqueada.value &&
    !confirmando.value &&
    !calculando.value &&
    items.value.length > 0 &&
    previa.value !== null &&
    previa.value.puedePedir &&
    previa.value.pago.errorPago === null &&
    !billeteraRechazada.value &&
    !faltaPagoCon.value,
)

/** Queda algo por cobrar en efectivo o por transferencia: la billetera no lo cubrió todo. */
const hayQueCobrar = computed(() => previa.value !== null && previa.value.aPagar > 0)

/**
 * Las cuentas para transferir, con la misma regla que el carrito de la Tienda
 * (`cuentasTransferencia.ts`): la principal con factura, la secundaria sin
 * ella. Se piden la primera vez que se elige transferencia.
 */
const cuentas = usarCuentasTransferencia()
const cuentaTransferencia = computed(() => cuentas.cuentaPara(requiereFactura.value))
watch(metodoPago, (metodo) => {
  if (metodo === 'TRANSFERENCIA') void cuentas.cargar()
})

/** Tiene crédito (el check de su ficha) y queda algo por cobrar: pagar le es opcional. */
const conCredito = computed(() => hayQueCobrar.value && cliente.value?.credito === true)

/**
 * Sale a crédito: no se le cobra en caja y se le cobra desde Finanzas → CXC.
 * Con la misma regla que la API: si dice con cuánto paga, o paga por
 * transferencia, es una venta de contado como cualquiera.
 */
const aCredito = computed(
  () => conCredito.value && metodoPago.value === 'EFECTIVO' && pagoCon.value === '',
)

/**
 * En el mostrador el efectivo se recibe en el momento: sin decir con cuánto
 * paga no se confirma. La API lo deja opcional porque en la app el cliente
 * todavía no tiene el billete en la mano, y al cliente con crédito también.
 */
const faltaPagoCon = computed(
  () =>
    hayQueCobrar.value &&
    !conCredito.value &&
    metodoPago.value === 'EFECTIVO' &&
    pagoCon.value === '',
)

/** El cajero tecleó un monto de billetera que la API no acepta tal cual. */
const billeteraRechazada = computed(
  () =>
    usarBilletera.value &&
    montoBilletera.value !== '' &&
    (previa.value?.pago.errorBilletera ?? null) !== null,
)

const puedeEntregar = computed(
  () =>
    pedido.value !== null &&
    pedido.value.metodoEntrega === 'TIENDA' &&
    // El corregido de uno que ya se había entregado nace entregado.
    !salioDelMostrador(pedido.value.estado) &&
    !entregando.value,
)

/**
 * La línea del producto tal como la valoró la API: precio que rige, el tachado
 * de la lista anterior, cuánto ahorra y el «te faltan N». Es lo mismo que pinta
 * la tarjeta de la Tienda, y sale del mismo cálculo del carrito.
 */
function lineaDe(producto: ProductoPdv) {
  return previa.value?.items.find((i) => i.productoId === producto.id) ?? null
}

/** Precio por pieza de un producto: el de su línea ya valorada, o el de venta. */
function precioDe(producto: ProductoPdv): number {
  return lineaDe(producto)?.precioUnitario ?? producto.precioVenta
}

/**
 * Pisos de respaldo, como en la Tienda: sin listas de volumen los atajos son 5
 * y 10, pero no se anuncian como descuento —el precio no baja— ni van en amarillo.
 */
const PISOS_RESPALDO = [5, 10]

function atajosDe(producto: ProductoPdv): { piso: number; precio: number | null }[] {
  return producto.escalones.length > 0
    ? producto.escalones
    : PISOS_RESPALDO.map((piso) => ({ piso, precio: null }))
}

/**
 * «Lo quiero»: suma lo que falta para la siguiente lista, como en la Tienda.
 * `fijar` sigue topando a lo que hay en la tienda.
 */
function aceptarUpsell(producto: ProductoPdv): void {
  const oferta = lineaDe(producto)?.upsell
  if (oferta) sumar(producto.id, oferta.faltan)
}

// ----------------------------------------------------------------
// Cliente
// ----------------------------------------------------------------

/** El teclado numérico es del teléfono: con un nombre en el visor no le añade dígitos. */
function teclear(digito: string): void {
  if (cliente.value || porNombre.value || telefono.value.length >= DIGITOS_TELEFONO) return
  telefono.value += digito
}

function borrar(): void {
  if (cliente.value) return
  telefono.value = telefono.value.slice(0, -1)
}

let peticionSugerencias = 0
let esperaSugerencias: ReturnType<typeof setTimeout> | undefined

function pedirSugerencias(q: string): Promise<ClientePdv[]> {
  return http.get<ClientePdv[]>(`/admin/pdv/clientes/sugerencias?q=${encodeURIComponent(q)}`)
}

/** Lo escrito alcanza para proponer: dos letras de un nombre o tres dígitos. */
function bastaParaSugerir(escrito: string): boolean {
  const limpio = escrito.trim()
  return porNombre.value
    ? limpio.length >= LETRAS_PARA_SUGERIR
    : limpio.length >= DIGITOS_PARA_SUGERIR
}

/**
 * Se piden con una pausa, no en cada tecla, y las respuestas viejas se
 * descartan: la lista siempre es la de lo que está en el visor.
 */
watch(telefono, (escrito) => {
  const numero = ++peticionSugerencias
  clearTimeout(esperaSugerencias)
  // Cambió el visor: el alta que se pedía era para otro teléfono.
  pidiendoNombre.value = false
  if (cliente.value || !bastaParaSugerir(escrito)) {
    sugerencias.value = []
    return
  }
  esperaSugerencias = setTimeout(async () => {
    try {
      const encontrados = await pedirSugerencias(escrito.trim())
      if (numero === peticionSugerencias) sugerencias.value = encontrados
    } catch {
      // Es una ayuda: si falla, el cajero termina de teclear e ingresa como siempre.
      if (numero === peticionSugerencias) sugerencias.value = []
    }
  }, ESPERA_MS)
})

/** Los últimos 10 dígitos: como se teclea en el mostrador, sin la lada con que se guardó. */
function telefonoLocal(guardado: string): string {
  return guardado.replace(/\D/g, '').slice(-DIGITOS_TELEFONO)
}

async function elegir(sugerido: ClientePdv): Promise<void> {
  errorCliente.value = ''
  telefono.value = telefonoLocal(sugerido.telefono)
  buscando.value = true
  try {
    await atender(sugerido)
  } catch (fallo) {
    cliente.value = null
    errorCliente.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos cargar al cliente.'
  } finally {
    buscando.value = false
  }
}

/**
 * Con letras se deja tal cual, que es un nombre; sin ellas se queda en los
 * dígitos del teléfono, sin espacios ni guiones de cuando se pega.
 */
function alEscribirTelefono(evento: Event): void {
  const entrada = evento.target as HTMLInputElement
  telefono.value = /\p{L}/u.test(entrada.value)
    ? entrada.value.slice(0, LARGO_NOMBRE)
    : entrada.value.replace(/\D/g, '').slice(0, DIGITOS_TELEFONO)
  entrada.value = telefono.value
}

/**
 * «Ingresar» con un nombre: si solo uno coincide se le atiende; si hay varios
 * se deja la lista a la vista para tocar el bueno. Un nombre no da de alta a
 * nadie: para eso hace falta su teléfono.
 */
async function ingresarPorNombre(): Promise<void> {
  const nombre = telefono.value.trim()
  if (nombre.length < LETRAS_PARA_SUGERIR) {
    errorCliente.value = 'Escribe el nombre del cliente.'
    return
  }
  buscando.value = true
  try {
    // Se pide de nuevo: la lista en pantalla puede venir de lo que había antes de la pausa.
    peticionSugerencias++
    clearTimeout(esperaSugerencias)
    const encontrados = await pedirSugerencias(nombre)
    sugerencias.value = encontrados
    if (encontrados.length === 1) {
      await atender(encontrados[0])
      telefono.value = telefonoLocal(encontrados[0].telefono)
    } else if (encontrados.length === 0) {
      errorCliente.value =
        'No encontramos a nadie con ese nombre. Escribe su teléfono para registrarlo.'
    } else {
      errorCliente.value = 'Hay varios clientes con ese nombre: toca el que es en la lista.'
    }
  } catch (fallo) {
    cliente.value = null
    errorCliente.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos buscar al cliente.'
  } finally {
    buscando.value = false
  }
}

async function ingresar(): Promise<void> {
  errorCliente.value = ''
  if (porNombre.value) {
    await ingresarPorNombre()
    return
  }
  if (telefono.value.length !== DIGITOS_TELEFONO) {
    errorCliente.value = 'El teléfono debe tener 10 dígitos.'
    return
  }
  buscando.value = true
  try {
    const encontrado = await http.get<ClientePdv | null>(
      `/admin/pdv/clientes?telefono=${telefono.value}`,
    )
    if (encontrado) await atender(encontrado)
    else pidiendoNombre.value = true
  } catch (fallo) {
    errorCliente.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos buscar al cliente.'
  } finally {
    buscando.value = false
  }
}

/**
 * «Público en general»: quien compra sin dar sus datos. Es el cliente que el
 * negocio ya tiene dado de alta como «X Publico en General»; el botón lo busca
 * por su teléfono para no teclearlo en cada venta. Si no existiera, se da de
 * alta con los mismos endpoints que un cliente nuevo.
 */
const TELEFONO_PUBLICO_GENERAL = '9212566648'
const NOMBRE_PUBLICO_GENERAL = 'X Publico en General'

async function atenderPublicoGeneral(): Promise<void> {
  if (cliente.value || buscando.value) return
  errorCliente.value = ''
  telefono.value = TELEFONO_PUBLICO_GENERAL
  buscando.value = true
  try {
    const encontrado =
      (await http.get<ClientePdv | null>(
        `/admin/pdv/clientes?telefono=${TELEFONO_PUBLICO_GENERAL}`,
      )) ??
      (await http.post<ClientePdv>('/admin/pdv/clientes', {
        telefono: TELEFONO_PUBLICO_GENERAL,
        nombre: NOMBRE_PUBLICO_GENERAL,
      }))
    await atender(encontrado)
  } catch (fallo) {
    cliente.value = null
    errorCliente.value =
      fallo instanceof ErrorApi ? fallo.message : 'No pudimos cargar a Público en General.'
  } finally {
    buscando.value = false
  }
}

async function registrar(): Promise<void> {
  errorCliente.value = ''
  if (nombreNuevo.value.trim().length < 2) {
    errorCliente.value = 'Escribe el nombre del cliente.'
    return
  }
  buscando.value = true
  try {
    await atender(
      await http.post<ClientePdv>('/admin/pdv/clientes', {
        telefono: telefono.value,
        nombre: nombreNuevo.value.trim(),
      }),
    )
  } catch (fallo) {
    errorCliente.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos registrarlo.'
  } finally {
    buscando.value = false
  }
}

/** Con el cliente identificado se carga su catálogo y su última compra. */
async function atender(encontrado: ClientePdv): Promise<void> {
  cliente.value = encontrado
  pidiendoNombre.value = false
  peticionSugerencias++
  clearTimeout(esperaSugerencias)
  sugerencias.value = []
  const [suCatalogo, suUltimo] = await Promise.all([
    http.get<CatalogoPdv>(
      `/admin/pdv/clientes/${encontrado.id}/catalogo?tiendaId=${props.turno.tienda.id}` +
        (reemplaza.value ? `&reemplaza=${reemplaza.value}` : ''),
    ),
    // Valorado contra esta tienda: lo agotado es lo que ella no tiene, no lo de bodega.
    http.get<UltimoPedido | null>(
      `/admin/pdv/clientes/${encontrado.id}/ultimo-pedido?tiendaId=${props.turno.tienda.id}`,
    ),
  ])
  catalogo.value = suCatalogo
  familia.value = suCatalogo.familias[0]?.categoria ?? ''
  busqueda.value = ''
  ultimo.value = suUltimo
  plegado.value = false
  // Identificado el cliente, lo siguiente es elegir qué se lleva.
  paso.value = 'tienda'
}

// ----------------------------------------------------------------
// Orden
// ----------------------------------------------------------------

/** Lo más que cabe en el campo de cantidad (tres dígitos). */
const SIN_TOPE = 999

/**
 * Lo que la tienda del turno puede vender de cada producto. Un agotado —sin
 * existencias en esta tienda o deshabilitado en su PDV → Inventario— tiene tope cero.
 * Si la tienda vende sin inventario no hay tope: lo que falte se le queda
 * debiendo al cliente, y la previsualización avisa cuánto.
 */
const topes = computed(() => {
  const mapa = new Map<string, number>()
  const sinTope = catalogo.value?.ventaSinInventario === true
  for (const f of catalogo.value?.familias ?? []) {
    for (const p of f.productos) mapa.set(p.id, p.agotado ? 0 : sinTope ? SIN_TOPE : p.enTienda)
  }
  return mapa
})

function topeDe(productoId: string): number {
  return topes.value.get(productoId) ?? 0
}

/** Nunca pasa de lo que hay en la tienda: pedir de más se queda en el tope. */
function fijar(productoId: string, pedida: number): void {
  if (bloqueada.value) return
  const cantidad = Math.min(pedida, topeDe(productoId))
  if (cantidad > 0) {
    cantidades.value = { ...cantidades.value, [productoId]: cantidad }
    return
  }
  const { [productoId]: _fuera, ...resto } = cantidades.value
  cantidades.value = resto
}

function sumar(productoId: string, delta: number): void {
  fijar(productoId, (cantidades.value[productoId] ?? 0) + delta)
}

/**
 * El último atajo («+60», «+120») tocado en cada producto: es el que queda
 * prendido en amarillo. Solo se pinta mientras el producto lleva algo en la
 * orden, así que el bote, el «−» hasta cero o cobrar la venta lo apagan.
 */
const ultimoAtajo = ref<Record<string, number>>({})

function sumarAtajo(productoId: string, piso: number): void {
  if (bloqueada.value) return
  sumar(productoId, piso)
  ultimoAtajo.value = { ...ultimoAtajo.value, [productoId]: piso }
}

function atajoPrendido(productoId: string, piso: number): boolean {
  return (cantidades.value[productoId] ?? 0) > 0 && ultimoAtajo.value[productoId] === piso
}

/** Cantidad tecleada: solo dígitos, hasta tres. Vacío mientras se escribe cuenta como cero. */
function alEscribirCantidad(productoId: string, evento: Event): void {
  const entrada = evento.target as HTMLInputElement
  const digitos = entrada.value.replace(/\D/g, '').slice(0, 3)
  fijar(productoId, Number(digitos))
  // Lo que quedó tras el tope, para que el campo no diga más de lo que hay.
  entrada.value = digitos === '' ? '' : String(cantidades.value[productoId] ?? 0)
}

/** Al salir, el campo vuelve a decir lo que hay en la orden: nunca se queda vacío. */
function alSalirDeCantidad(productoId: string, evento: Event): void {
  ;(evento.target as HTMLInputElement).value = String(cantidades.value[productoId] ?? 0)
}

// ----------------------------------------------------------------
// Teclado de cantidad
// ----------------------------------------------------------------

/**
 * La cantidad se captura con un teclado propio, no con el del dispositivo: en
 * la tableta de la caja el del sistema tapa media pantalla —el catálogo y la
 * barra de compra— para teclear dos dígitos. El campo lleva `inputmode="none"`
 * para que el sistema no saque el suyo; un teclado físico sigue sirviendo.
 *
 * Sale al tocar la cantidad, al lado de la tarjeta del producto, y se va con
 * «Listo» (o Enter) o al tocar fuera.
 *
 * El mismo teclado captura los dos importes del pedido —con cuánto paga y
 * cuánto descuenta de su billetera—, con punto decimal y junto a su campo.
 */
const tecleando = ref<string | null>(null)

type CampoMonto = 'pagoCon' | 'billetera'
/** El importe que se está capturando con el teclado, si es uno de los dos. */
const montoTecleado = ref<CampoMonto | null>(null)
const MONTOS = {
  pagoCon: { valor: pagoCon, titulo: '¿Con cuánto paga?' },
  billetera: { valor: montoBilletera, titulo: 'De su Monedero electrónico' },
}
const tecladoCantidad = ref<HTMLElement | null>(null)
/** Dónde va, pegado a la tarjeta. `null`: no cabe a los lados y va al pie. */
const posicion = ref<{ top: string; left: string } | null>(null)
/** El campo que lo abrió: de él sale la tarjeta a la que se pega. */
let ancla: HTMLElement | null = null
/** Recién abierto, el primer dígito sustituye a lo que había: no se le añade. */
let sustituir = false
const HUECO_TECLADO = 8

const nombreTecleado = computed(
  () => productos.value.find((p) => p.id === tecleando.value)?.nombre ?? '',
)

/** Lo que el teclado enseña arriba: de qué es y lo que lleva tecleado. */
const tituloTeclado = computed(() =>
  montoTecleado.value ? MONTOS[montoTecleado.value].titulo : nombreTecleado.value,
)
const valorTeclado = computed(() => {
  if (montoTecleado.value) return `$${MONTOS[montoTecleado.value].valor.value || '0'}`
  return String(tecleando.value ? (cantidades.value[tecleando.value] ?? 0) : 0)
})

function abrirTeclado(productId: string, evento: FocusEvent): void {
  const entrada = evento.target as HTMLInputElement
  entrada.select()
  ancla = entrada
  montoTecleado.value = null
  tecleando.value = productId
  sustituir = true
  void nextTick(() => {
    ubicarTeclado()
    // Al pie puede tapar la tarjeta que se está capturando: se sube a la vista.
    if (!posicion.value) entrada.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
}

function abrirTecladoDeMonto(campo: CampoMonto, evento: FocusEvent): void {
  const entrada = evento.target as HTMLInputElement
  entrada.select()
  ancla = entrada
  tecleando.value = null
  montoTecleado.value = campo
  sustituir = true
  void nextTick(ubicarTeclado)
}

function cerrarTeclado(): void {
  tecleando.value = null
  montoTecleado.value = null
  ancla = null
}

/**
 * Un importe a medio teclear: solo dígitos y un punto, con dos decimales como
 * mucho. Se guarda como texto para que «50.» no se pierda antes del centavo;
 * nunca queda un punto suelto, que no sería un número al mandarlo.
 */
function limpiarMonto(texto: string): string {
  const [entero = '', ...decimales] = texto.replace(/[^\d.]/g, '').split('.')
  if (decimales.length === 0) return entero.slice(0, 7)
  return `${entero.slice(0, 7) || '0'}.${decimales.join('').slice(0, 2)}`
}

/** Con teclado físico se escribe en el campo: pasa por el mismo filtro. */
function alEscribirMonto(campo: CampoMonto, evento: Event): void {
  const entrada = evento.target as HTMLInputElement
  MONTOS[campo].valor.value = limpiarMonto(entrada.value)
  entrada.value = MONTOS[campo].valor.value
}

/** Una tecla del teclado propio: va a la cantidad o al importe que lo abrió. */
function pulsarTecla(tecla: string): void {
  const campo = montoTecleado.value
  if (!campo) {
    if (tecla !== '.') teclearCantidad(tecla)
    return
  }
  const destino = MONTOS[campo].valor
  const actual = sustituir ? '' : String(destino.value)
  sustituir = false
  destino.value = limpiarMonto(actual + tecla)
}

function borrarTecla(): void {
  const campo = montoTecleado.value
  if (!campo) {
    borrarCantidad()
    return
  }
  sustituir = false
  MONTOS[campo].valor.value = String(MONTOS[campo].valor.value).slice(0, -1)
}

/**
 * A la derecha de la tarjeta —o del bloque del importe—; si no cabe, a la
 * izquierda; si tampoco, al pie.
 */
function ubicarTeclado(): void {
  const teclado = tecladoCantidad.value
  const tarjeta = ancla?.closest('.producto, .zona-captura')
  if (!teclado || !tarjeta) return
  const r = tarjeta.getBoundingClientRect()
  const ancho = teclado.offsetWidth
  const alto = teclado.offsetHeight
  let left = r.right + HUECO_TECLADO
  if (left + ancho > window.innerWidth - HUECO_TECLADO) left = r.left - ancho - HUECO_TECLADO
  if (left < HUECO_TECLADO) {
    posicion.value = null
    return
  }
  const top = Math.min(
    Math.max(r.top + (r.height - alto) / 2, HUECO_TECLADO),
    window.innerHeight - alto - HUECO_TECLADO,
  )
  posicion.value = { top: `${top}px`, left: `${left}px` }
}

/** Hasta tres dígitos, como al teclearla; `fijar` la topa a lo que hay en tienda. */
function teclearCantidad(digito: string): void {
  const id = tecleando.value
  if (!id) return
  const actual = sustituir ? '' : String(cantidades.value[id] ?? 0)
  sustituir = false
  fijar(id, Number((actual + digito).slice(0, 3)))
}

function borrarCantidad(): void {
  const id = tecleando.value
  if (!id) return
  sustituir = false
  fijar(id, Number(String(cantidades.value[id] ?? 0).slice(0, -1)))
}

/** Tocar fuera lo cierra; tocar otra cantidad no, que lo pasa a ese producto. */
function alTocarFuera(evento: PointerEvent): void {
  if (!tecleando.value && !montoTecleado.value) return
  const tocado = evento.target as HTMLElement | null
  if (tecladoCantidad.value?.contains(tocado) || tocado?.closest('.cantidad, .con-teclado')) return
  cerrarTeclado()
}

/**
 * «Sí, usar este pedido»: la orden pasa a ser lo de su última compra que esta
 * tienda tiene, hasta donde alcance.
 */
function repetirUltimo(): void {
  if (!ultimo.value || bloqueada.value) return
  cantidades.value = Object.fromEntries(
    ultimo.value.items
      .filter((i) => i.disponible)
      .map((i): [string, number] => [i.productoId, Math.min(i.cantidad, topeDe(i.productoId))])
      .filter(([, cantidad]) => cantidad > 0),
  )
  ultimo.value = null
}

let peticion = 0
let temporizador: ReturnType<typeof setTimeout> | undefined

async function previsualizar(): Promise<void> {
  const numero = ++peticion
  if (!cliente.value || items.value.length === 0) {
    previa.value = null
    calculando.value = false
    return
  }
  try {
    const respuesta = await http.post<PrevisualizacionCarrito>(
      `/admin/pdv/turnos/${props.turno.id}/previsualizar`,
      {
        clienteId: cliente.value.id,
        ...(reemplaza.value && { reemplaza: reemplaza.value }),
        items: items.value,
        metodoEntrega: metodoEntrega.value,
        metodoPago: metodoPago.value,
        ...(metodoPago.value === 'EFECTIVO' && pagoCon.value && { pagoCon: Number(pagoCon.value) }),
        // Sin monto se pide todo el saldo: la API aplica lo que cabe en el total.
        ...(usarBilletera.value && {
          usarBilletera:
            montoBilletera.value === ''
              ? cliente.value.saldoBilletera
              : Number(montoBilletera.value),
        }),
      },
    )
    // Otra petición salió después: esta ya no describe la orden en pantalla.
    if (numero !== peticion) return
    previa.value = respuesta
    errorOrden.value = ''
  } catch (fallo) {
    if (numero !== peticion) return
    errorOrden.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos calcular la orden.'
  } finally {
    if (numero === peticion) calculando.value = false
  }
}

watch(
  [items, metodoEntrega, metodoPago, pagoCon, usarBilletera, montoBilletera, cliente],
  () => {
    if (bloqueada.value) return
    calculando.value = items.value.length > 0 && cliente.value !== null
    clearTimeout(temporizador)
    temporizador = setTimeout(() => void previsualizar(), ESPERA_MS)
  },
  { deep: true },
)

/**
 * Quien desplaza es `.app-screen`, no la ventana. Bajar por el catálogo pliega
 * la última compra; subir no la vuelve a abrir —eso lo hace la flecha—, porque
 * al plegarse la página se acorta y el propio recorte del scroll la reabriría.
 */
let contenedor: HTMLElement | null = null
let scrollAnterior = 0

function alDesplazar(): void {
  if (!contenedor) return
  const ahora = contenedor.scrollTop
  if (paso.value === 'tienda' && ahora > scrollAnterior && ahora > SCROLL_PARA_PLEGAR) {
    plegado.value = true
  }
  scrollAnterior = ahora
  // El teclado de cantidad sigue a su tarjeta mientras se desplaza el catálogo.
  if (tecleando.value || montoTecleado.value) ubicarTeclado()
}

// Cambiar de paso, de familia o de forma de pago quita de la vista lo que se capturaba.
watch([paso, familia, bloqueada, metodoPago, usarBilletera], cerrarTeclado)

onMounted(() => {
  contenedor = raiz.value?.closest('.app-screen') as HTMLElement | null
  contenedor?.addEventListener('scroll', alDesplazar, { passive: true })
  document.addEventListener('pointerdown', alTocarFuera)
  window.addEventListener('resize', ubicarTeclado)
  if (props.correccion) void cargarCorreccion(props.correccion)
})

onBeforeUnmount(() => {
  clearTimeout(temporizador)
  clearTimeout(esperaSugerencias)
  contenedor?.removeEventListener('scroll', alDesplazar)
  document.removeEventListener('pointerdown', alTocarFuera)
  window.removeEventListener('resize', ubicarTeclado)
})

async function confirmar(): Promise<void> {
  if (!puedeConfirmar.value || !cliente.value || !previa.value) return
  confirmando.value = true
  errorOrden.value = ''
  const orden = {
    clienteId: cliente.value.id,
    items: items.value,
    metodoEntrega: metodoEntrega.value,
    metodoPago: metodoPago.value,
    ...(metodoPago.value === 'EFECTIVO' && pagoCon.value && { pagoCon: Number(pagoCon.value) }),
    // Lo que la API dijo que cabía, no el saldo entero: de más, el pedido se rechaza.
    ...(previa.value.billetera > 0 && { usarBilletera: previa.value.billetera }),
    requiereFactura: requiereFactura.value,
  }
  try {
    if (props.correccion) {
      const nuevo = await http.post<Pedido>(
        `/admin/pdv/pedidos/${props.correccion.pedido.id}/corregir`,
        orden,
      )
      ui.exito(`Pedido ${props.correccion.pedido.folio} corregido: ahora es el ${nuevo.folio}`)
      pedido.value = nuevo
      // Ya entregado: el cliente se fue con la mercancía, se le manda el comprobante bueno.
      if (salioDelMostrador(nuevo.estado)) {
        comprobante.value = nuevo
        avisarPendientes(nuevo)
      }
    } else {
      pedido.value = await http.post<Pedido>(`/admin/pdv/turnos/${props.turno.id}/pedidos`, orden)
      ui.exito(`Pedido ${pedido.value.folio} confirmado`)
    }
  } catch (fallo) {
    errorOrden.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos confirmar el pedido.'
  } finally {
    confirmando.value = false
  }
}

/**
 * Abre la caja con el pedido que se va a corregir: su cliente, lo que llevaba
 * y cómo pagó. Con cuánto pagó en efectivo se vuelve a preguntar: el total
 * corregido puede ser otro.
 */
async function cargarCorreccion(datos: CorreccionPdv): Promise<void> {
  telefono.value = telefonoLocal(datos.cliente.telefono)
  buscando.value = true
  try {
    await atender(datos.cliente)
  } catch (fallo) {
    errorCliente.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos cargar al cliente.'
  } finally {
    buscando.value = false
  }
  cantidades.value = Object.fromEntries(datos.items.map((i) => [i.productoId, i.cantidad]))
  metodoEntrega.value = datos.metodoEntrega
  metodoPago.value = datos.metodoPago
  requiereFactura.value = datos.requiereFactura
  if (datos.usarBilletera > 0) {
    usarBilletera.value = true
    montoBilletera.value = String(datos.usarBilletera)
  }
  // La repetición de la última compra no aplica: la orden ya es la del pedido.
  ultimo.value = null
  paso.value = 'pedido'
}

/**
 * «Cambiar de cliente». Corrigiendo, el error pudo ser justo el cliente: se
 * cambia sin perder lo que lleva la orden. Fuera de una corrección es
 * «Limpiar orden».
 */
function cambiarDeCliente(): void {
  if (!props.correccion || pedido.value) {
    limpiar()
    return
  }
  peticion++
  clearTimeout(temporizador)
  telefono.value = ''
  cliente.value = null
  pidiendoNombre.value = false
  nombreNuevo.value = ''
  errorCliente.value = ''
  catalogo.value = null
  familia.value = ''
  ultimo.value = null
  // El monedero era del otro cliente.
  usarBilletera.value = false
  montoBilletera.value = ''
  previa.value = null
  calculando.value = false
  paso.value = 'telefono'
}

/**
 * «Cancelar corrección»: el pedido se queda como estaba y la caja vuelve a
 * estar libre. Es `limpiar`, que en una corrección avisa de que terminó.
 */
function cancelarCorreccion(): void {
  limpiar()
}

async function entregar(): Promise<void> {
  if (!puedeEntregar.value || !pedido.value) return
  entregando.value = true
  errorOrden.value = ''
  try {
    const entregado = await http.post<Pedido>(`/admin/pdv/pedidos/${pedido.value.id}/entregar`)
    ui.exito(`Pedido ${entregado.folio} entregado`)
    avisarPendientes(entregado)
    comprobante.value = entregado
    limpiar()
  } catch (fallo) {
    errorOrden.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos entregar el pedido.'
  } finally {
    entregando.value = false
  }
}

/**
 * Vendido sin inventario: el cliente se llevó lo que había y el cajero tiene
 * que saber qué le quedó debiendo. Sigue a la vista en Corte de caja.
 */
function avisarPendientes(entregado: Pedido): void {
  if (entregado.pendientes.length === 0) return
  ui.info(`Se le queda debiendo: ${textoPendientes(entregado.pendientes)}`)
}

/**
 * «Limpiar orden»: la caja queda lista para el siguiente cliente. Un pedido ya
 * confirmado no se borra con esto —sigue en la tabla del turno, en la pestaña
 * Corte de caja, de donde se puede entregar—: aquí solo se suelta la pantalla.
 */
function limpiar(): void {
  peticion++
  clearTimeout(temporizador)
  telefono.value = ''
  cliente.value = null
  pidiendoNombre.value = false
  nombreNuevo.value = ''
  errorCliente.value = ''
  catalogo.value = null
  familia.value = ''
  ultimo.value = null
  cantidades.value = {}
  metodoEntrega.value = 'TIENDA'
  metodoPago.value = 'EFECTIVO'
  requiereFactura.value = false
  pagoCon.value = ''
  usarBilletera.value = false
  montoBilletera.value = ''
  previa.value = null
  calculando.value = false
  pedido.value = null
  errorOrden.value = ''
  paso.value = 'telefono'
  // Con la corrección ya guardada, limpiar es volver a la caja de siempre.
  if (props.correccion) emit('terminarCorreccion')
}
</script>

<template>
  <div ref="raiz" class="caja">
    <div v-if="correccion" class="aviso-correccion">
      <p v-if="!pedido">
        Corrigiendo el pedido <strong>{{ correccion.pedido.folio }}</strong>. Cambia lo que haga
        falta y toca «Guardar corrección»: ese pedido se cancela y lo sustituye uno nuevo.
      </p>
      <p v-else>
        El pedido <strong>{{ correccion.pedido.folio }}</strong> quedó cancelado y lo sustituye el
        <strong>{{ pedido.folio }}</strong>.
      </p>
      <button v-if="!pedido" type="button" :disabled="confirmando" @click="cancelarCorreccion">
        Cancelar corrección
      </button>
    </div>

    <div class="pasos" role="tablist" aria-label="Pasos de la orden">
      <button
        v-for="(p, i) in pasos"
        :key="p.id"
        type="button"
        role="tab"
        class="paso"
        :class="{ activo: paso === p.id }"
        :aria-selected="paso === p.id"
        :disabled="p.id !== 'telefono' && !cliente"
        @click="abrir(p.id)"
      >
        <span class="paso-numero">{{ i + 1 }}</span>
        <span class="paso-texto">
          <span class="paso-titulo">{{ p.titulo }}</span>
          <span class="paso-resumen">{{ p.resumen }}</span>
        </span>
      </button>
    </div>

    <!-- 1. Teléfono del cliente -->
    <section v-show="paso === 'telefono'" class="columna col-telefono">
      <label class="titulo-columna" for="pdv-telefono">Teléfono o nombre del cliente</label>
      <div class="visor-fila">
        <!-- Texto y no `numeric`: con el teclado numérico del sistema no se escribe un nombre. -->
        <input
          id="pdv-telefono"
          class="visor"
          type="text"
          autocomplete="off"
          placeholder="Ej. 5512245678 o Ana López"
          :value="telefono"
          :disabled="cliente !== null"
          @input="alEscribirTelefono"
          @keydown.enter="ingresar"
        />
        <!-- Un toque y se atiende a Público en General, sin teclear nada. -->
        <button
          type="button"
          class="btn-publico"
          title="Público en General"
          aria-label="Atender a Público en General"
          :disabled="cliente !== null || buscando"
          @click="atenderPublicoGeneral"
        >
          <span
            class="icono-publico"
            :style="{ '--icono': `url(${iconoPublicoGeneral})` }"
            aria-hidden="true"
          />
        </button>
      </div>

      <ul
        v-if="sugerencias.length > 0 && !cliente"
        class="sugerencias"
        aria-label="Clientes registrados"
      >
        <!-- En grande va lo que se está buscando; debajo, lo que lo confirma. -->
        <li v-for="s in sugerencias" :key="s.id">
          <button type="button" :disabled="buscando" @click="elegir(s)">
            <span class="s-principal">{{ porNombre ? s.nombre : telefonoLocal(s.telefono) }}</span>
            <span class="s-secundario">{{ porNombre ? telefonoLocal(s.telefono) : s.nombre }}</span>
          </button>
        </li>
      </ul>

      <div class="teclado">
        <button
          v-for="tecla in TECLAS"
          :key="tecla"
          type="button"
          class="tecla"
          :disabled="cliente !== null"
          @click="teclear(tecla)"
        >
          {{ tecla }}
        </button>
        <span />
        <button type="button" class="tecla" :disabled="cliente !== null" @click="teclear('0')">
          0
        </button>
        <button
          type="button"
          class="tecla"
          aria-label="Borrar"
          :disabled="cliente !== null"
          @click="borrar"
        >
          ⌫
        </button>
      </div>

      <div v-if="pidiendoNombre" class="zona-captura">
        <label class="form-label" for="pdv-nombre">Cliente nuevo: ¿cómo se llama?</label>
        <input
          id="pdv-nombre"
          v-model="nombreNuevo"
          class="form-input"
          placeholder="Nombre del cliente"
          @keydown.enter="registrar"
        />
      </div>

      <p v-if="errorCliente" class="form-error">{{ errorCliente }}</p>

      <button
        v-if="!cliente"
        type="button"
        class="btn-ingresar"
        :disabled="buscando"
        @click="pidiendoNombre ? registrar() : ingresar()"
      >
        {{ buscando ? 'Buscando…' : pidiendoNombre ? 'Registrar' : 'Ingresar' }}
      </button>

      <template v-else>
        <p class="atendiendo">
          Atendiendo a <strong>{{ cliente.nombre }}</strong>
        </p>
        <button type="button" class="btn-ingresar seguir" @click="abrir('tienda')">
          Ir a la tienda →
        </button>
        <button
          type="button"
          class="btn-ingresar"
          :disabled="confirmando || entregando"
          @click="cambiarDeCliente"
        >
          Cambiar de cliente
        </button>
      </template>
    </section>

    <!-- 2. Cliente y catálogo -->
    <section v-show="paso === 'tienda'" class="columna col-catalogo">
      <template v-if="cliente">
        <p class="saludo">
          Hola: <strong>{{ cliente.nombre }}</strong>
          <span v-if="cliente.esNuevo" class="mini-tag">Primera compra</span>
        </p>

        <!-- El mismo panel de la Tienda: se pliega al bajar y se abre con la flecha. -->
        <PanelUltimoPedido
          v-if="ultimo && !bloqueada"
          class="ultima-compra"
          :pedido="ultimo"
          :colapsado="plegado"
          :ocupado="false"
          @usar="repetirUltimo"
          @descartar="ultimo = null"
          @expandir="plegado = false"
          @contraer="plegado = true"
        />

        <div class="familias" role="tablist" aria-label="Familias">
          <button
            v-for="f in catalogo?.familias ?? []"
            :key="f.categoria"
            type="button"
            role="tab"
            class="familia"
            :class="{ activa: !busqueda.trim() && familia === f.categoria }"
            :aria-selected="!busqueda.trim() && familia === f.categoria"
            @click="abrirFamilia(f.categoria)"
          >
            {{ f.categoria }}
          </button>
        </div>

        <div class="buscador">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2" />
            <path
              d="M21 21l-4.35-4.35"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            />
          </svg>
          <input v-model="busqueda" type="search" placeholder="Buscar producto en la tienda..." />
          <!-- X propia: Safari de iPhone no pinta la de `type="search"`. -->
          <button
            v-if="busqueda"
            type="button"
            class="limpiar"
            aria-label="Borrar búsqueda"
            @click="busqueda = ''"
          >
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M6 6l12 12M18 6 6 18"
                stroke="currentColor"
                stroke-width="2.4"
                stroke-linecap="round"
              />
            </svg>
          </button>
        </div>

        <p v-if="busqueda.trim() && productos.length === 0" class="empty-block">
          Ningún producto coincide con «{{ busqueda.trim() }}».
        </p>

        <div class="productos">
          <article
            v-for="p in productos"
            :key="p.id"
            class="producto"
            :class="{ agotado: p.agotado, elegido: (cantidades[p.id] ?? 0) > 0 }"
          >
            <div class="foto" :class="{ 'sin-foto': !p.imagenUrl }">
              <img v-if="p.imagenUrl" :src="p.imagenUrl" :alt="p.nombre" loading="lazy" />
              <span v-if="p.agotado" class="cinta">Agotado</span>
            </div>
            <p class="p-nombre">{{ p.nombre }}</p>
            <p class="p-precio">
              <s v-if="(lineaDe(p)?.precioLista ?? null) !== null" class="tachado">{{
                dinero(lineaDe(p)?.precioLista ?? 0)
              }}</s>
              {{ dinero(precioDe(p)) }} <span>{{ p.unidad }}</span>
            </p>
            <p v-if="(lineaDe(p)?.ahorro ?? 0) > 0" class="p-ahorro">
              Ahorras {{ dinero(lineaDe(p)?.ahorro ?? 0) }}
            </p>
            <!-- Lo que hay en esta tienda: es el tope de lo que se puede vender. -->
            <p class="p-existencia">
              {{ p.agotado ? 'Sin existencias en tienda' : `En tienda: ${p.enTienda}` }}
            </p>
            <div class="stepper">
              <button
                type="button"
                class="menos"
                :aria-label="`Quitar uno de ${p.nombre}`"
                :disabled="bloqueada || (cantidades[p.id] ?? 0) === 0"
                @click="sumar(p.id, -1)"
              >
                −
              </button>
              <!--
                También se teclea: para 24 piezas no hay que pulsar «+» 24 veces.
                `inputmode="none"`: el teclado es el nuestro, no el del dispositivo.
              -->
              <input
                class="cantidad"
                :class="{ tecleando: tecleando === p.id }"
                type="text"
                inputmode="none"
                autocomplete="off"
                :aria-label="`Cantidad de ${p.nombre}`"
                :value="cantidades[p.id] ?? 0"
                :disabled="bloqueada || p.agotado"
                @focus="abrirTeclado(p.id, $event)"
                @input="alEscribirCantidad(p.id, $event)"
                @blur="alSalirDeCantidad(p.id, $event)"
                @keydown.enter="(($event.target as HTMLInputElement).blur(), cerrarTeclado())"
              />
              <button
                type="button"
                :aria-label="`Agregar uno de ${p.nombre}`"
                :disabled="bloqueada || (cantidades[p.id] ?? 0) >= topeDe(p.id)"
                @click="sumar(p.id, 1)"
              >
                +
              </button>
            </div>
            <!--
              HU-10, como en la Tienda: aparece cuando ya se lleva el 85 % del
              siguiente piso. Si esa lista no sale más barata no hay ahorro que
              prometer y la frase se queda en el precio.
            -->
            <div v-if="lineaDe(p)?.upsell && !bloqueada" class="upsell">
              <p>
                Te faltan <strong>{{ lineaDe(p)?.upsell?.faltan }} {{ p.unidad }}</strong> para
                pagar {{ dinero(lineaDe(p)?.upsell?.precioSiguiente ?? 0) }} c/u<template
                  v-if="(lineaDe(p)?.upsell?.ahorro ?? 0) > 0"
                >
                  y ahorrar {{ dinero(lineaDe(p)?.upsell?.ahorro ?? 0) }}</template
                >
              </p>
              <button
                type="button"
                :disabled="(cantidades[p.id] ?? 0) >= topeDe(p.id)"
                @click="aceptarUpsell(p)"
              >
                Lo quiero
              </button>
            </div>
            <div class="escalones">
              <span class="lleva" :class="{ promesa: p.escalones.length > 0 }">
                {{ p.escalones.length > 0 ? 'Lleva más, paga menos' : 'Compra por' }}
              </span>
              <button
                v-for="a in atajosDe(p)"
                :key="a.piso"
                type="button"
                :class="{ promesa: a.precio !== null, activo: atajoPrendido(p.id, a.piso) }"
                :aria-pressed="atajoPrendido(p.id, a.piso)"
                :disabled="bloqueada || (cantidades[p.id] ?? 0) >= topeDe(p.id)"
                :title="a.precio !== null ? `Desde ${a.piso}: ${dinero(a.precio)} c/u` : undefined"
                :aria-label="`Sumar ${a.piso} de ${p.nombre}`"
                @click="sumarAtajo(p.id, a.piso)"
              >
                <!-- Cada toque suma: tres a «+60» son 180. El tope de la tienda se respeta. -->
                +{{ a.piso }}
              </button>
              <!-- El mismo bote de la orden: suelta todo lo agregado de este producto. -->
              <button
                type="button"
                class="quitar"
                :aria-label="`Quitar todo ${p.nombre}`"
                title="Quitar todo"
                :disabled="bloqueada || (cantidades[p.id] ?? 0) === 0"
                @click="fijar(p.id, 0)"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 6h18" />
                  <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                  <path d="M10 11v6M14 11v6" />
                </svg>
              </button>
            </div>
          </article>
        </div>

        <!--
          La barra de compra de la Tienda: lo que suman los productos y lo que
          el pedido le dejaría en su monedero. Aquí va siempre a la vista, con
          la orden vacía en ceros: el cajero la tiene de referencia desde que
          abre el catálogo.
        -->
        <div class="barra-compra">
          <span
            class="cashback-tile"
            :aria-label="`Gana ${dinero(monedero)} en su Monedero electrónico`"
            :title="`Gana ${dinero(monedero)} en su Monedero electrónico`"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M6 8V6.5A2 2 0 0 1 8 4.5h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-2" />
              <rect x="2" y="8.5" width="16" height="11" rx="2" />
              <circle cx="10" cy="14" r="2.3" />
            </svg>
            <span class="cashback-monto">{{ dinero(monedero) }}</span>
          </span>

          <button
            type="button"
            class="comprar"
            :disabled="items.length === 0"
            @click="abrir('pedido')"
          >
            Comprar ahora:
            <span class="amt">
              {{ previa ? dinero(previa.subtotal) : items.length === 0 ? dinero(0) : '…' }}
            </span>
          </button>
        </div>
      </template>
    </section>

    <!--
      El teclado propio, de cantidades e importes. Va en `body` para que su
      posición fija no dependa de quién desplaza: se coloca junto a lo que lo abrió.
    -->
    <Teleport to="body">
      <div
        v-if="tecleando || montoTecleado"
        ref="tecladoCantidad"
        class="teclado-cantidad"
        :class="{ 'al-pie': !posicion }"
        :style="posicion ?? undefined"
        role="group"
        :aria-label="`Teclado: ${tituloTeclado}`"
      >
        <p class="teclado-producto">
          <span>{{ tituloTeclado }}</span>
          <strong>{{ valorTeclado }}</strong>
        </p>
        <div class="teclado">
          <button
            v-for="tecla in TECLAS"
            :key="tecla"
            type="button"
            class="tecla"
            @click="pulsarTecla(tecla)"
          >
            {{ tecla }}
          </button>
          <!-- Un importe lleva punto decimal; una cantidad son piezas enteras. -->
          <button v-if="montoTecleado" type="button" class="tecla" @click="pulsarTecla('.')">
            .
          </button>
          <button v-else type="button" class="tecla" aria-label="Borrar" @click="borrarTecla">
            ⌫
          </button>
          <button type="button" class="tecla" @click="pulsarTecla('0')">0</button>
          <button
            v-if="montoTecleado"
            type="button"
            class="tecla"
            aria-label="Borrar"
            @click="borrarTecla"
          >
            ⌫
          </button>
          <button
            type="button"
            class="tecla listo"
            :class="{ ancha: montoTecleado }"
            aria-label="Listo"
            @click="cerrarTeclado"
          >
            ↵
          </button>
        </div>
      </div>
    </Teleport>

    <ComprobanteWhatsApp v-if="comprobante" :pedido="comprobante" @cerrar="comprobante = null" />

    <!-- 3. Resumen del pedido -->
    <section v-show="paso === 'pedido'" class="columna col-resumen">
      <h3 class="resumen-titulo">
        Resumen del pedido
        <span v-if="pedido" class="mini-tag">{{ pedido.folio }}</span>
      </h3>

      <p v-if="items.length === 0" class="empty-block">
        La orden está vacía. Agrega productos en el paso «Tienda».
      </p>

      <!--
        En pantalla ancha el pedido va en dos mitades —qué lleva y cómo lo
        paga— para que los botones queden a la vista sin desplazarse.
      -->
      <div class="resumen-cuerpo">
        <div v-if="items.length > 0" class="resumen-mitad">
          <table class="tabla-lineas">
            <thead>
              <tr>
                <th>Producto</th>
                <th class="num">Precio</th>
                <th class="num">Cant.</th>
                <th class="num">Importe</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="linea in previa?.items ?? []" :key="linea.productoId">
                <td>
                  {{ linea.nombre }}
                  <span v-if="linea.agotado" class="aviso-linea">Agotado</span>
                </td>
                <td class="num">{{ dinero(linea.precioUnitario) }}</td>
                <td class="num cant">
                  <button
                    type="button"
                    :aria-label="`Quitar uno de ${linea.nombre}`"
                    :disabled="bloqueada"
                    @click="sumar(linea.productoId, -1)"
                  >
                    −
                  </button>
                  {{ linea.cantidad }}
                  <button
                    type="button"
                    :aria-label="`Agregar uno de ${linea.nombre}`"
                    :disabled="bloqueada || linea.cantidad >= topeDe(linea.productoId)"
                    @click="sumar(linea.productoId, 1)"
                  >
                    +
                  </button>
                </td>
                <td class="num">
                  <div class="celda-importe">
                    {{ dinero(linea.importe) }}
                    <!-- El mismo bote rojo del carrito de la app: quita la línea entera. -->
                    <button
                      type="button"
                      class="quitar"
                      :aria-label="`Quitar ${linea.nombre}`"
                      :disabled="bloqueada"
                      @click="fijar(linea.productoId, 0)"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M3 6h18" />
                        <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
                        <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                        <path d="M10 11v6M14 11v6" />
                      </svg>
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
            <tfoot v-if="previa">
              <tr>
                <td colspan="3">Subtotal</td>
                <td class="num">{{ dinero(previa.subtotal) }}</td>
              </tr>
              <tr v-if="previa.envio > 0">
                <td colspan="3">Envío</td>
                <td class="num">{{ dinero(previa.envio) }}</td>
              </tr>
              <tr v-if="previa.billetera > 0">
                <td colspan="3">Monedero electrónico</td>
                <td class="num">−{{ dinero(previa.billetera) }}</td>
              </tr>
            </tfoot>
          </table>

          <p class="subtitulo">Método de envío</p>
          <label class="opcion">
            <input v-model="metodoEntrega" type="radio" value="TIENDA" :disabled="bloqueada" />
            Recoger en tienda
          </label>
          <label class="opcion" :class="{ apagada: !cliente?.direccion }">
            <input
              v-model="metodoEntrega"
              type="radio"
              value="DOMICILIO"
              :disabled="bloqueada || !cliente?.direccion"
            />
            Envío a domicilio
            <span class="nota-opcion">
              {{ cliente?.direccion ?? 'Sin dirección completa en su perfil' }}
            </span>
          </label>

          <div v-if="previa" class="totales" :class="{ calculando }">
            <p class="a-pagar">
              <span>Total a pagar</span><span>{{ dinero(previa.aPagar) }}</span>
            </p>
            <p v-if="previa.cashbackBilletera > 0" class="cashback">
              Gana {{ dinero(previa.cashbackBilletera) }} en su Monedero electrónico
            </p>
          </div>
        </div>

        <div class="resumen-mitad">
          <template v-if="items.length > 0">
            <!--
              Antes de la pregunta del pago, como en el carrito de la Tienda.
              Queda en el pedido y, con transferencia, decide la cuenta que se
              le dicta: la principal con factura, la secundaria sin ella.
            -->
            <label class="opcion">
              <input v-model="requiereFactura" type="checkbox" :disabled="bloqueada" />
              Requiere factura
            </label>
            <p class="subtitulo">¿Cómo va a pagar?</p>
            <!-- Siempre a la vista: sin saldo se ve apagada, no desaparece. -->
            <label class="opcion" :class="{ apagada: !cliente || cliente.saldoBilletera <= 0 }">
              <input
                v-model="usarBilletera"
                type="checkbox"
                :disabled="bloqueada || !cliente || cliente.saldoBilletera <= 0"
              />
              Monedero electrónico
              <span class="nota-opcion disponible">
                Disponible: {{ dinero(cliente?.saldoBilletera ?? 0) }}
              </span>
            </label>
            <div v-if="usarBilletera" class="zona-captura">
              <label class="form-label" for="pdv-billetera">
                ¿Cuánto descuenta de su Monedero electrónico?
              </label>
              <!-- Como la cantidad: teclado propio, no el del dispositivo. -->
              <input
                id="pdv-billetera"
                class="form-input con-teclado"
                :class="{ tecleando: montoTecleado === 'billetera' }"
                type="text"
                inputmode="none"
                autocomplete="off"
                :value="montoBilletera"
                @focus="abrirTecladoDeMonto('billetera', $event)"
                @input="alEscribirMonto('billetera', $event)"
                @keydown.enter="(($event.target as HTMLInputElement).blur(), cerrarTeclado())"
                :placeholder="previa ? `Todo lo que cabe: ${dinero(previa.billetera)}` : ''"
                :disabled="bloqueada"
              />
              <p v-if="billeteraRechazada" class="resultado-pago falta">
                {{ previa?.pago.errorBilletera?.mensaje }}
              </p>
              <p v-else-if="previa" class="resultado-pago">
                Se descuentan: −{{ dinero(previa.billetera) }}
              </p>
            </div>
            <p v-if="previa && !hayQueCobrar" class="nota-pago">
              El Monedero electrónico cubre el pedido completo: no hay nada más que cobrar.
            </p>
            <p v-else-if="aCredito" class="nota-pago">
              Cliente con crédito: pagar es opcional. Si no dice con cuánto paga, el pedido queda a
              crédito y se cobra desde Finanzas → CXC.
            </p>
            <p v-else-if="conCredito" class="nota-pago">
              Cliente con crédito, pero paga ahora: es una venta de contado.
            </p>
            <label class="opcion">
              <input v-model="metodoPago" type="radio" value="EFECTIVO" :disabled="bloqueada" />
              Efectivo
            </label>
            <div v-if="metodoPago === 'EFECTIVO' && hayQueCobrar" class="zona-captura">
              <label class="form-label" for="pdv-pago-con">
                ¿Con cuánto paga?{{ conCredito ? ' (opcional)' : '' }}
              </label>
              <input
                id="pdv-pago-con"
                class="form-input con-teclado"
                :class="{ tecleando: montoTecleado === 'pagoCon' }"
                type="text"
                inputmode="none"
                autocomplete="off"
                :value="pagoCon"
                @focus="abrirTecladoDeMonto('pagoCon', $event)"
                @input="alEscribirMonto('pagoCon', $event)"
                @keydown.enter="(($event.target as HTMLInputElement).blur(), cerrarTeclado())"
                :placeholder="previa ? dinero(previa.aPagar) : ''"
                :disabled="bloqueada"
              />
              <p v-if="previa?.pago.cambio != null" class="resultado-pago">
                Cambio: {{ dinero(previa.pago.cambio) }}
              </p>
              <p v-else-if="previa?.pago.falta != null" class="resultado-pago falta">
                Falta: {{ dinero(previa.pago.falta) }}
              </p>
              <p v-else-if="faltaPagoCon" class="nota-pago">
                Escribe con cuánto paga para confirmar el pedido.
              </p>
            </div>
            <label class="opcion">
              <input
                v-model="metodoPago"
                type="radio"
                value="TRANSFERENCIA"
                :disabled="bloqueada"
              />
              Transferencia electrónica
            </label>
            <!-- La cuenta que se le dicta al cliente, según «Requiere factura». -->
            <div v-if="metodoPago === 'TRANSFERENCIA' && hayQueCobrar" class="zona-captura">
              <DatosTransferencia
                v-if="cuentaTransferencia"
                :cuenta="cuentaTransferencia"
                :monto="previa?.aPagar ?? null"
              />
              <p v-else-if="cuentas.cargando.value" class="nota-pago">Cargando la cuenta…</p>
              <p v-else class="nota-pago">
                No hay cuenta con tarjeta ni CLABE para transferir: configúrala en Administrador →
                Configuración → Banco.
              </p>
            </div>

            <!-- El monto que no alcanza ya se dice en grande como «Falta». -->
            <p v-if="previa?.pago.errorPago && previa.pago.falta == null" class="form-error">
              {{ previa.pago.errorPago.mensaje }}
            </p>
            <p v-for="(aviso, i) in previa?.avisos ?? []" :key="i" class="form-error">
              {{ aviso }}
            </p>
          </template>

          <p v-if="errorOrden" class="form-error">{{ errorOrden }}</p>
          <p v-if="pedido && pedido.metodoEntrega === 'DOMICILIO'" class="nota-domicilio">
            Va a domicilio: lo prepara Operaciones y lo entrega Rutas.
          </p>

          <div class="botones">
            <button
              type="button"
              class="btn-caja confirmar"
              :disabled="!puedeConfirmar"
              @click="confirmar"
            >
              {{
                confirmando
                  ? correccion
                    ? 'Guardando…'
                    : 'Confirmando…'
                  : correccion && !pedido
                    ? 'Guardar corrección'
                    : 'Confirmar pedido'
              }}
            </button>
            <button
              type="button"
              class="btn-caja entregado"
              :disabled="!puedeEntregar"
              @click="entregar"
            >
              {{ entregando ? 'Entregando…' : 'Entregado' }}
            </button>
            <button
              type="button"
              class="btn-caja limpiar"
              :disabled="confirmando || entregando"
              @click="limpiar"
            >
              Limpiar orden
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.caja {
  display: grid;
  gap: 12px;
  grid-template-columns: minmax(0, 1fr);
}

/* Corrigiendo: que no se confunda con una venta nueva. En dorado, como un aviso. */
.aviso-correccion {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  background: var(--cream);
  border: 1.5px solid var(--gold);
  border-radius: 12px;
  padding: 9px 12px;
}

.aviso-correccion p {
  margin: 0;
  font-size: 12px;
  color: var(--ink);
  line-height: 1.4;
}

.aviso-correccion button {
  flex-shrink: 0;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--white);
  color: var(--terracotta-dark);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 11.5px;
  padding: 7px 12px;
  cursor: pointer;
}

/*
 * Los tres pasos en fila: es lo único que siempre está a la vista. Se pegan
 * arriba al desplazarse por el catálogo, para poder saltar a otro paso sin
 * tener que subir. El fondo tapa lo que pasa por debajo.
 */
.pasos {
  position: sticky;
  top: 0;
  z-index: 4;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  padding: 4px 0 6px;
  background: var(--cream);
}

.paso {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  border: 1.5px solid var(--line);
  border-radius: 12px;
  background: var(--white);
  padding: 8px 10px;
  text-align: left;
  cursor: pointer;
}

.paso:disabled {
  opacity: 0.5;
  cursor: default;
}

.paso.activo {
  border-color: var(--terracotta);
  background: var(--terracotta);
}

.paso-numero {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--cream-2);
  color: var(--terracotta-dark);
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.paso.activo .paso-numero {
  background: var(--white);
}

.paso-texto {
  min-width: 0;
}

.paso-titulo,
.paso-resumen {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.paso-titulo {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 12.5px;
  color: var(--ink);
}

.paso-resumen {
  font-size: 10.5px;
  color: var(--muted);
}

.paso.activo .paso-titulo,
.paso.activo .paso-resumen {
  color: var(--white);
}

/* El teléfono y el pedido no necesitan todo el ancho: centrados se leen mejor. */
.col-telefono {
  width: 100%;
  max-width: 360px;
  margin: 0 auto;
}

.col-resumen {
  width: 100%;
  max-width: 620px;
  margin: 0 auto;
}

@media (min-width: 900px) {
  .col-resumen {
    max-width: 1000px;
  }

  .resumen-cuerpo {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
    gap: 0 28px;
    align-items: start;
  }

  .subtitulo.primero {
    margin-top: 0;
  }
}

.columna {
  background: var(--white);
  border-radius: 14px;
  box-shadow: var(--shadow);
  padding: 14px;
  min-width: 0;
}

.titulo-columna {
  display: block;
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--ink);
  margin-bottom: 8px;
}

/* ---- Teléfono ---- */

.visor {
  width: 100%;
  font-size: 22px;
  font-family: var(--font-heading);
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--ink);
  background: var(--white);
  border: 1.5px solid var(--line);
  border-radius: 11px;
  padding: 10px 12px;
  margin-bottom: 10px;
  outline: none;
}

.visor:focus {
  border-color: var(--terracotta);
}

.visor:disabled {
  background: var(--cream);
  color: var(--muted);
}

/* El botón de Público en General va dentro del visor, a la derecha. */
.visor-fila {
  position: relative;
}

.visor-fila .visor {
  padding-right: 52px;
}

.btn-publico {
  position: absolute;
  top: 0;
  right: 4px;
  /* Lo alto del visor, sin su margen de abajo. */
  bottom: 10px;
  width: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: none;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

/* El PNG es negro sobre transparente: se usa como máscara para pintarlo con
   el verde de la paleta. Safari de iPhone aún pide el prefijo -webkit-. */
.icono-publico {
  width: 30px;
  height: 30px;
  background-color: var(--verde);
  -webkit-mask: var(--icono) center / contain no-repeat;
  mask: var(--icono) center / contain no-repeat;
}

.btn-publico:disabled {
  cursor: default;
  opacity: 0.35;
}

.sugerencias {
  list-style: none;
  margin: -4px 0 10px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 11px;
  overflow: hidden;
}

.sugerencias li + li {
  border-top: 1px solid var(--line);
}

.sugerencias button {
  display: block;
  width: 100%;
  text-align: left;
  border: none;
  background: var(--white);
  padding: 8px 12px;
  cursor: pointer;
}

.sugerencias button:hover,
.sugerencias button:focus-visible {
  background: var(--cream);
}

.s-principal {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 13px;
  letter-spacing: 0.04em;
  color: var(--ink);
}

.s-secundario {
  display: block;
  font-size: 11px;
  color: var(--muted);
}

.teclado {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  background: var(--cream);
  border-radius: 12px;
  padding: 8px;
  margin-bottom: 10px;
}

.tecla {
  height: 52px;
  border: none;
  border-radius: 10px;
  background: var(--white);
  box-shadow: var(--shadow);
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 20px;
  color: var(--ink);
  cursor: pointer;
}

.tecla:disabled {
  opacity: 0.45;
  cursor: default;
}

.zona-captura {
  background: var(--cream);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 10px 12px 2px;
  margin-bottom: 10px;
}

.btn-ingresar {
  width: 100%;
  height: 46px;
  border: none;
  border-radius: 11px;
  background: var(--cream-2);
  color: var(--ink);
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 13px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  cursor: pointer;
}

.btn-ingresar:disabled {
  opacity: 0.6;
}

.btn-ingresar + .btn-ingresar {
  margin-top: 8px;
}

.btn-ingresar.seguir {
  background: var(--sage);
  color: var(--white);
}

.atendiendo {
  font-size: 12.5px;
  color: var(--muted);
  margin: 0 0 10px;
  text-align: center;
}

.atendiendo strong {
  color: var(--ink);
}

/* ---- Cliente y última compra ---- */

/* Una sola línea: el nombre largo se corta, no empuja el catálogo hacia abajo. */
.saludo {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  color: var(--ink);
  margin: 0 0 10px;
  white-space: nowrap;
}

.saludo strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--font-heading);
  font-weight: 800;
}

.saludo .mini-tag {
  flex-shrink: 0;
}

/* El panel trae los márgenes de la Tienda; aquí ya va dentro de la columna. */
.col-catalogo .ultima-compra {
  margin: 0 0 12px;
}

/* ---- Catálogo ---- */

.familias {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 6px;
  margin-bottom: 10px;
}

.familia {
  flex-shrink: 0;
  border: none;
  border-radius: 10px 10px 0 0;
  padding: 9px 14px;
  background: var(--cream-2);
  color: var(--ink);
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 12.5px;
  cursor: pointer;
}

.familia.activa {
  background: var(--terracotta);
  color: var(--white);
}

/* La misma barra de búsqueda de la Tienda, pegada bajo las familias. */
.buscador {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  background: var(--white);
  border: 1.5px solid var(--line);
  border-radius: 14px;
  padding: 10px 14px;
}

.buscador input {
  border: none;
  outline: none;
  flex: 1;
  min-width: 0;
  font-family: var(--font-body);
  font-size: 13.5px;
  background: transparent;
  color: var(--ink);
}

/* Se oculta la X nativa: en Chrome saldría duplicada junto a la propia. */
.buscador input::-webkit-search-cancel-button {
  -webkit-appearance: none;
  appearance: none;
}

.buscador svg {
  width: 16px;
  height: 16px;
  color: var(--muted);
  flex-shrink: 0;
}

/* Área de toque de 26px aunque el ícono sea pequeño. */
.buscador .limpiar {
  width: 26px;
  height: 26px;
  margin: -5px -6px -5px 0;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  background: var(--cream-2);
  padding: 0;
  cursor: pointer;
}

.buscador .limpiar svg {
  width: 12px;
  height: 12px;
}

.productos {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 12px;
}

/* En la pantalla de la caja sobra ancho: tarjetas grandes, que se tocan sin apuntar. */
@media (min-width: 900px) {
  .productos {
    grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  }
}

.producto {
  border: 1.5px solid var(--line);
  border-radius: 12px;
  padding: 8px 8px 12px;
  text-align: center;
  background: var(--white);
}

.producto.elegido {
  border-color: var(--sage);
}

.producto.agotado {
  opacity: 0.55;
}

.foto {
  position: relative;
  aspect-ratio: 4 / 3;
  border-radius: 9px;
  overflow: hidden;
  /* Blanco como el fondo de las fotos, para que el aire de `contain` no se note. */
  background: var(--white);
}

/* Sin foto el recuadro va en crema, para que se lea como imagen pendiente. */
.foto.sin-foto {
  background: var(--cream);
}

/* `contain`: la foto entra completa en el recuadro, sin recortarse. */
.foto img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.cinta {
  position: absolute;
  top: 6px;
  left: 0;
  background: var(--terracotta-dark);
  color: var(--white);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 9.5px;
  text-transform: uppercase;
  padding: 2px 8px;
  border-radius: 0 6px 6px 0;
}

.p-nombre {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  text-transform: uppercase;
  color: var(--ink);
  line-height: 1.25;
  margin: 8px 0 4px;
  min-height: 2.5em;
}

.p-precio {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 19px;
  color: var(--ink);
  margin: 0 0 8px;
}

.p-existencia {
  font-size: 10.5px;
  color: var(--muted);
  margin: -4px 0 8px;
}

.p-precio span {
  font-weight: 400;
  font-size: 11px;
  color: var(--muted);
}

/*
 * Ocupa el ancho de la tarjeta y no más: en el teléfono las tarjetas bajan a
 * 150px y los dos botones con el campo a su ancho fijo se salían por el borde.
 * Los botones no ceden —son el blanco del dedo—; quien se encoge es el campo.
 *
 * Va en rejilla y no en flex: las tres columnas quedan fijadas por el
 * contenedor y no por lo que cada control diga medir, que en Safari de iPhone
 * no coincide con el resto (el campo no cedía y el «+» acababa descentrado).
 */
.stepper {
  display: grid;
  grid-template-columns: 42px minmax(0, 58px) 42px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 13px;
}

/* Botones de dedo: en la caja se toca, no se apunta con ratón. */
.producto .stepper button {
  width: 42px;
  height: 42px;
  font-size: 22px;
}

/* Blanco con borde: se ve que ahí se escribe. El ancho lo da su columna. */
.cantidad {
  min-width: 0;
  width: 100%;
  margin: 0;
  -webkit-appearance: none;
  appearance: none;
  height: 42px;
  border: 1.5px solid var(--line);
  border-radius: 10px;
  background: var(--white);
  color: var(--ink);
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 18px;
  text-align: center;
  outline: none;
  padding: 0;
}

.cantidad:focus,
.cantidad.tecleando {
  border-color: var(--terracotta);
}

/*
 * El teclado de cantidad: flota junto a la tarjeta que se captura (la posición
 * la pone `ubicarTeclado`). Donde no cabe a los lados —el teléfono— va al pie.
 */
.teclado-cantidad {
  position: fixed;
  z-index: 30;
  width: 216px;
  padding: 8px;
  border-radius: 14px;
  background: var(--white);
  border: 1.5px solid var(--terracotta);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.22);
}

.teclado-cantidad.al-pie {
  left: 50%;
  bottom: 8px;
  transform: translateX(-50%);
}

.teclado-cantidad .teclado {
  margin-bottom: 0;
}

.teclado-producto {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 0 2px 6px;
  font-family: var(--font-heading);
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  color: var(--muted);
}

.teclado-producto span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.teclado-producto strong {
  font-size: 18px;
  font-weight: 800;
  color: var(--ink);
}

.tecla.listo {
  background: var(--sage);
  color: var(--white);
}

/* Con el punto decimal ya no cabe en la última fila: ocupa una propia. */
.tecla.listo.ancha {
  grid-column: 1 / -1;
}

.form-input.tecleando {
  border-color: var(--terracotta);
}

.cantidad:disabled {
  opacity: 0.5;
}

.stepper button.menos:not(:disabled) {
  border-color: var(--terracotta);
  color: var(--terracotta-dark);
}

/* La barra de compra de la Tienda, pegada al pie de la columna. */
.barra-compra {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: stretch;
  gap: 8px;
  margin: 12px -14px -14px;
  padding: 8px 10px;
  background: var(--cream);
  border-radius: 0 0 14px 14px;
  z-index: 3;
}

.cashback-tile {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  min-width: 52px;
  padding: 4px 8px;
  border-radius: 10px;
  /* Amarillo del ahorro con texto oscuro: sobre amarillo el blanco no se lee. */
  background: var(--amarillo);
  color: var(--ink);
  box-shadow: var(--shadow);
}

.cashback-tile svg {
  width: 20px;
  height: 20px;
}

.cashback-monto {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 10.5px;
  line-height: 1;
}

.comprar {
  flex: 1;
  min-width: 0;
  background: var(--verde-compra);
  color: var(--white);
  border: none;
  border-radius: 10px;
  padding: 11px 16px;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 14px;
  letter-spacing: 0.2px;
  text-align: center;
  cursor: pointer;
}

.comprar .amt {
  font-weight: 800;
}

.comprar:disabled {
  opacity: 0.55;
  cursor: default;
}

/*
 * Safari de iPhone le pone a los botones su propio relleno, margen y aspecto:
 * en un círculo de ancho fijo ese relleno se come el hueco del signo y lo deja
 * corrido. Se anulan y el signo se centra con flex, no con la línea de texto.
 */
.stepper button,
.cant button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  margin: 0;
  -webkit-appearance: none;
  appearance: none;
  vertical-align: middle;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 1px solid var(--line);
  background: var(--white);
  color: var(--ink);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.stepper button:disabled,
.cant button:disabled,
.quitar:disabled {
  opacity: 0.4;
  cursor: default;
}

.escalones {
  display: flex;
  /* Con muchos pisos en una tarjeta estrecha bajan de renglón en vez de salirse. */
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 4px;
  margin-top: 6px;
}

.lleva {
  background: var(--cream-2);
  color: var(--muted);
  border-radius: 5px;
  padding: 2px 4px;
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 8px;
  text-transform: uppercase;
  line-height: 1.15;
  max-width: 58px;
}

/*
 * El amarillo del ahorro, como en la Tienda: `--gold` es el naranja de acción.
 * Solo cuando el descuento por volumen es real; con los pisos de respaldo el
 * precio no baja y no se promete nada.
 */
.lleva.promesa {
  background: var(--amarillo);
  color: var(--ink);
}

.escalones button {
  min-width: 34px;
  height: 30px;
  border: 1.5px solid var(--line);
  border-radius: 6px;
  background: var(--white);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 10.5px;
  color: var(--ink);
  cursor: pointer;
}

.escalones button:disabled {
  opacity: 0.35;
  cursor: default;
}

/* El último atajo tocado, siempre en amarillo: haya o no descuento por volumen. */
.escalones button.activo {
  border-color: var(--amarillo-dark);
  background: var(--amarillo);
  color: var(--ink);
}

/* Los pisos son la otra mitad de la promesa: llevan su mismo amarillo. */
.escalones button.promesa {
  border-color: var(--amarillo-dark);
}

/* El piso cuyo rango rige se rellena; texto oscuro, que el blanco sobre amarillo no se lee. */
.escalones button.promesa.activo {
  background: var(--amarillo);
  color: var(--ink);
}

/* El bote junto a los pisos: `.escalones button` le pondría el blanco de los pisos. */
.escalones .quitar {
  min-width: 0;
  width: 30px;
  height: 30px;
  border-radius: 6px;
  border-color: color-mix(in srgb, var(--terracotta) 35%, var(--white));
  background: color-mix(in srgb, var(--terracotta) 10%, var(--white));
  color: var(--terracotta-dark);
}

/* El precio de la lista anterior, pequeño y a la izquierda del que se cobra. */
.p-precio .tachado {
  font-family: var(--font-body);
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
  margin-right: 4px;
}

.p-ahorro {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 11px;
  color: var(--sage);
  margin: 2px 0 0;
}

/* Sin recuadro: es un aviso dentro de la tarjeta, no una segunda tarjeta. */
.upsell {
  margin-top: 6px;
}

.upsell p {
  font-size: 10.5px;
  line-height: 1.3;
  color: var(--ink);
  margin: 0 0 4px;
}

/* Verde: la acción de ahorrar, distinta del amarillo de los pisos. */
.upsell button {
  width: 100%;
  border: none;
  background: var(--sage);
  color: var(--white);
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 11px;
  border-radius: 7px;
  padding: 5px 6px;
  cursor: pointer;
}

.upsell button:disabled {
  opacity: 0.4;
  cursor: default;
}

/* ---- Resumen ---- */

.resumen-titulo {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 14px;
  color: var(--sage);
  margin: 0 0 10px;
}

.col-resumen .tabla-lineas {
  width: 100%;
}

.cant {
  white-space: nowrap;
}

.cant button {
  width: 20px;
  height: 20px;
  font-size: 12px;
}

.celda-importe {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.quitar {
  width: 28px;
  height: 28px;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border-radius: 8px;
  border: 1.5px solid color-mix(in srgb, var(--terracotta) 35%, var(--white));
  background: color-mix(in srgb, var(--terracotta) 10%, var(--white));
  color: var(--terracotta-dark);
  cursor: pointer;
}

.quitar svg {
  width: 15px;
  height: 15px;
}

.aviso-linea {
  display: block;
  font-size: 10px;
  color: var(--terracotta);
}

.subtitulo {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--muted);
  margin: 14px 0 6px;
}

.opcion {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12px;
  color: var(--ink);
  padding: 7px 0;
  border-bottom: 1px solid var(--line);
  cursor: pointer;
}

.opcion input {
  accent-color: var(--sage);
}

.opcion.apagada {
  color: var(--muted);
  cursor: default;
}

.nota-opcion {
  flex-basis: 100%;
  font-family: var(--font-body);
  font-weight: 400;
  font-size: 10.5px;
  color: var(--muted);
  padding-left: 22px;
}

.nota-opcion.disponible {
  color: var(--sage);
  font-weight: 700;
}

.totales {
  margin-top: 12px;
  border-top: 2px solid var(--sage);
  padding-top: 8px;
}

.totales.calculando {
  opacity: 0.5;
}

.a-pagar {
  display: flex;
  justify-content: space-between;
  font-family: var(--font-heading);
  font-weight: 800;
  margin: 0 0 4px;
  font-size: 17px;
  color: var(--ink);
  text-transform: uppercase;
}

.cashback,
.nota-pago,
.nota-domicilio {
  font-size: 11px;
  color: var(--muted);
  margin: 0 0 8px;
}

/* El cambio y lo que falta se leen de lejos: es lo que el cajero dice en voz alta. */
.resultado-pago {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 20px;
  color: var(--sage);
  margin: 2px 0 8px;
}

.resultado-pago.falta {
  color: var(--terracotta-dark);
}

.col-resumen .zona-captura {
  margin: 6px 0;
}

.botones {
  display: grid;
  gap: 8px;
  margin-top: 14px;
}

.btn-caja {
  height: 48px;
  border: none;
  border-radius: 11px;
  color: var(--white);
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 13.5px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  cursor: pointer;
}

.btn-caja:disabled {
  opacity: 0.4;
  cursor: default;
}

.btn-caja.confirmar {
  background: var(--sage);
}

.btn-caja.entregado {
  background: var(--terracotta);
}

.btn-caja.limpiar {
  background: var(--muted);
}
</style>
