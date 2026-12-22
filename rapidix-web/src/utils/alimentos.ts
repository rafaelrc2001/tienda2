import { dinero, fechaNumerica } from '@/utils/formato'
import type { Pedido, SubgrupoAlimento } from '@/api/tipos'

/**
 * Subgrupos, días, horarios y mensaje de un pedido de Alimentos Preparados.
 *
 * Al confirmar, el pedido se guarda en la API (`POST /alimentos/pedidos`) y
 * luego sale escrito por WhatsApp, con su folio, para que el negocio lo atienda
 * a mano. Los importes los pone la API; aquí no se suma nada.
 */

/** La categoría cuyos productos son platillos. La siembra el backend con este nombre. */
export const CATEGORIA_ALIMENTOS = 'Alimentos Preparados'

/** Compara como el backend: sin mayúsculas ni espacios de sobra. */
export function esCategoriaAlimentos(categoria: string): boolean {
  return categoria.trim().replace(/\s+/g, ' ').toLowerCase() === CATEGORIA_ALIMENTOS.toLowerCase()
}

/** En el orden de las pestañas; el panel ofrece las mismas en el alta. */
export const SUBGRUPOS: { valor: SubgrupoAlimento; etiqueta: string }[] = [
  { valor: 'COMIDA', etiqueta: 'Comida' },
  { valor: 'DESAYUNOS', etiqueta: 'Desayunos' },
  { valor: 'LUNCH', etiqueta: 'Lunch' },
  { valor: 'SNACKS', etiqueta: 'Snacks' },
  { valor: 'BEBIDAS', etiqueta: 'Bebidas' },
]

/** Se entrega de 7 de la mañana a 4 de la tarde, en rangos de media hora. */
const APERTURA_MIN = 7 * 60
const CIERRE_MIN = 16 * 60
const RANGO_MIN = 30
const DIAS_VISIBLES = 7

const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

export interface DiaEntrega {
  /** `2026-12-17`, en la hora del teléfono. */
  clave: string
  /** «Jue 17» */
  etiqueta: string
  esHoy: boolean
}

export interface Horario {
  /** Minutos desde la medianoche en que empieza el rango. */
  inicio: number
  etiqueta: string
}

function hora(minutos: number): string {
  const h = Math.floor(minutos / 60)
  return `${h % 12 || 12}:${String(minutos % 60).padStart(2, '0')}`
}

/** «7:00 – 7:30 AM». El AM/PM es el del final del rango, como en el diseño. */
function etiquetaRango(inicio: number): string {
  const fin = inicio + RANGO_MIN
  return `${hora(inicio)} – ${hora(fin)} ${fin < 12 * 60 ? 'AM' : 'PM'}`
}

export const HORARIOS: Horario[] = Array.from(
  { length: (CIERRE_MIN - APERTURA_MIN) / RANGO_MIN },
  (_, i) => {
    const inicio = APERTURA_MIN + i * RANGO_MIN
    return { inicio, etiqueta: etiquetaRango(inicio) }
  },
)

/**
 * Un rango de hoy que ya empezó no se puede pedir, ni uno que empieza antes de
 * que el platillo esté listo: con `preparacion` minutos, el primero que sirve es
 * el que arranca a esa hora o después.
 */
export function yaPaso(horario: Horario, ahora: Date, preparacion = 0): boolean {
  const minuto = ahora.getHours() * 60 + ahora.getMinutes()
  return horario.inicio <= minuto || horario.inicio < minuto + preparacion
}

/** Los próximos siete días. Hoy solo entra si le queda algún horario libre. */
export function diasDeEntrega(ahora: Date): DiaEntrega[] {
  const salto = HORARIOS.every((h) => yaPaso(h, ahora)) ? 1 : 0
  return Array.from({ length: DIAS_VISIBLES }, (_, i) => {
    const d = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() + i + salto)
    // A mano y no con `toISOString`, que pasa a UTC y de noche cambia de día.
    const mes = String(d.getMonth() + 1).padStart(2, '0')
    const dia = String(d.getDate()).padStart(2, '0')
    return {
      clave: `${d.getFullYear()}-${mes}-${dia}`,
      etiqueta: `${DIAS[d.getDay()]} ${d.getDate()}`,
      esHoy: i + salto === 0,
    }
  })
}

/**
 * El folio como se lee en WhatsApp y en Operaciones: «A-12». La letra lo
 * distingue de los folios de la Tienda, que van en otra numeración.
 */
export function folioAlimentos(folio: number): string {
  return `A-${folio}`
}

/** «Sáb 19/12» de un `2026-12-19`, sin pasar por UTC (de noche cambiaría de día). */
export function diaCorto(clave: string): string {
  const [anio, mes, dia] = clave.split('-').map(Number)
  const fecha = new Date(anio!, mes! - 1, dia!)
  return `${DIAS[fecha.getDay()]} ${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}`
}

/**
 * La columna Fecha de Operaciones y Rutas: en un pedido de Alimentos, cuándo
 * hay que entregarlo («Mar 22/12 · 10:00 – 10:30 AM»), que es lo que ordena la
 * cocina y la ruta; en los demás, cuándo se pidió.
 */
export function fechaDePedido(pedido: Pick<Pedido, 'alimentos' | 'creadoEn'>): string {
  return pedido.alimentos
    ? `${diaCorto(pedido.alimentos.fecha)} · ${pedido.alimentos.horario}`
    : fechaNumerica(pedido.creadoEn)
}

/**
 * La colonia de la dirección congelada en un pedido a domicilio. Los de
 * Alimentos no la llevan aparte: su dirección es la línea del mapa, en `calle`.
 */
export function coloniaDePedido(pedido: Pick<Pedido, 'direccion'>): string {
  const d = pedido.direccion as Record<string, string | null> | null
  return d?.colonia || d?.calle || '—'
}

export interface LineaComanda {
  id: string
  nombre: string
  imagen: string | null
  cantidad: number
  /** Lo que dice la API. `null` mientras responde. */
  importe: number | null
  /** «Instrucciones especiales» que escribió para este platillo; vacío si no hay. */
  nota?: string
}

export interface ComandaDelDia {
  dia: DiaEntrega
  lineas: LineaComanda[]
}

/** La orden como le llega al negocio. Los asteriscos son las negritas de WhatsApp. */
export function mensajeDeAlimentos(pedido: {
  /** El número con que quedó guardado; el negocio lo busca con él en el panel. */
  folio?: number
  cliente?: string | null
  comanda: ComandaDelDia[]
  total: number
  direccion: string
  punto: { lat: number; lng: number } | null
  /** Señas para encontrar el domicilio (portón verde, junto a la tienda…). */
  referencia?: string
  /** Quién recibe el pedido, si no es el cliente. */
  recibe?: string
  horario: string
}): string {
  const lineas = ['Hola, quiero pedir alimentos preparados:']
  if (pedido.folio !== undefined) lineas.push(`*Pedido ${folioAlimentos(pedido.folio)}*`)
  if (pedido.cliente) lineas.push(`Cliente: ${pedido.cliente}`)
  for (const { dia, lineas: platillos } of pedido.comanda) {
    lineas.push('', `*${dia.etiqueta}* (${dia.clave.split('-').reverse().join('/')})`)
    for (const p of platillos) {
      lineas.push(`${p.cantidad} × ${p.nombre} = ${dinero(p.importe ?? 0)}`)
      // En un renglón: los saltos que escriba partirían la lista del día.
      const nota = p.nota?.replace(/\s+/g, ' ').trim()
      if (nota) lineas.push(`   Instrucciones: ${nota}`)
    }
  }
  lineas.push('', `Entregar en: ${pedido.direccion}`)
  // La dirección sale del mapa y puede no traer número: el enlace lleva al punto exacto.
  if (pedido.punto) {
    const { lat, lng } = pedido.punto
    lineas.push(`Ubicación: https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`)
  }
  const referencia = pedido.referencia?.replace(/\s+/g, ' ').trim()
  if (referencia) lineas.push(`Referencia: ${referencia}`)
  const recibe = pedido.recibe?.trim()
  if (recibe) lineas.push(`Recibe: ${recibe}`)
  lineas.push(`Horario: ${pedido.horario}`, `*Total: ${dinero(pedido.total)} MXN*`)
  return lineas.join('\n')
}
