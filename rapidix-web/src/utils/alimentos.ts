import { dinero } from '@/utils/formato'

/**
 * Días, horarios y mensaje de un pedido de Alimentos Preparados.
 *
 * El pedido todavía no pasa por la API: se manda escrito por WhatsApp y el
 * negocio lo atiende a mano. Por eso los importes se suman aquí, con los precios
 * de ejemplo; cuando los platillos sean productos, el total lo dará el backend.
 */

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

/** Un rango de hoy que ya empezó no se puede pedir. */
export function yaPaso(horario: Horario, ahora: Date): boolean {
  return horario.inicio <= ahora.getHours() * 60 + ahora.getMinutes()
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

export interface LineaComanda {
  id: string
  nombre: string
  imagen: string
  cantidad: number
  importe: number
}

export interface ComandaDelDia {
  dia: DiaEntrega
  lineas: LineaComanda[]
}

export function totalDe(comanda: ComandaDelDia[]): number {
  return comanda.reduce((suma, d) => suma + d.lineas.reduce((s, l) => s + l.importe, 0), 0)
}

/** La orden como le llega al negocio. Los asteriscos son las negritas de WhatsApp. */
export function mensajeDeAlimentos(pedido: {
  cliente?: string | null
  comanda: ComandaDelDia[]
  direccion: string
  punto: { lat: number; lng: number } | null
  horario: string
}): string {
  const lineas = ['Hola, quiero pedir alimentos preparados:']
  if (pedido.cliente) lineas.push(`Cliente: ${pedido.cliente}`)
  for (const { dia, lineas: platillos } of pedido.comanda) {
    lineas.push('', `*${dia.etiqueta}* (${dia.clave.split('-').reverse().join('/')})`)
    for (const p of platillos) lineas.push(`${p.cantidad} × ${p.nombre} = ${dinero(p.importe)}`)
  }
  lineas.push('', `Entregar en: ${pedido.direccion}`)
  // La dirección sale del mapa y puede no traer número: el enlace lleva al punto exacto.
  if (pedido.punto) {
    const { lat, lng } = pedido.punto
    lineas.push(`Ubicación: https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`)
  }
  lineas.push(`Horario: ${pedido.horario}`, `*Total: ${dinero(totalDe(pedido.comanda))} MXN*`)
  return lineas.join('\n')
}
