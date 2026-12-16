/**
 * Cómo se enseña la ubicación del cliente en la barra de las pantallas de
 * servicio: «Monterrey, NL». Es texto corto para una barra de 430px, así que
 * el estado va abreviado.
 */

/** Quita acentos, mayúsculas y espacios de más: «Nuevo León» = «nuevo leon». */
function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Abreviaturas de los estados. Se comparan por el inicio del nombre porque
 * OpenStreetMap trae a veces el nombre oficial largo: «Veracruz de Ignacio de
 * la Llave», «Coahuila de Zaragoza», «Michoacán de Ocampo».
 *
 * «Ciudad de México» y «Estado de México» van antes que «México» a secas, que
 * solo cuenta si es el nombre completo.
 */
const ESTADOS: [string, string][] = [
  ['aguascalientes', 'AGS'],
  ['baja california sur', 'BCS'],
  ['baja california', 'BC'],
  ['campeche', 'CAMP'],
  ['chiapas', 'CHIS'],
  ['chihuahua', 'CHIH'],
  ['ciudad de mexico', 'CDMX'],
  ['cdmx', 'CDMX'],
  ['coahuila', 'COAH'],
  ['colima', 'COL'],
  ['durango', 'DGO'],
  ['estado de mexico', 'EDOMEX'],
  ['guanajuato', 'GTO'],
  ['guerrero', 'GRO'],
  ['hidalgo', 'HGO'],
  ['jalisco', 'JAL'],
  ['michoacan', 'MICH'],
  ['morelos', 'MOR'],
  ['nayarit', 'NAY'],
  ['nuevo leon', 'NL'],
  ['oaxaca', 'OAX'],
  ['puebla', 'PUE'],
  ['queretaro', 'QRO'],
  ['quintana roo', 'Q. ROO'],
  ['san luis potosi', 'SLP'],
  ['sinaloa', 'SIN'],
  ['sonora', 'SON'],
  ['tabasco', 'TAB'],
  ['tamaulipas', 'TAMPS'],
  ['tlaxcala', 'TLAX'],
  ['veracruz', 'VER'],
  ['yucatan', 'YUC'],
  ['zacatecas', 'ZAC'],
]

/** La abreviatura del estado, o `null` si no es un estado de México conocido. */
export function abreviarEstado(estado: string): string | null {
  const n = normalizar(estado)
  if (n === 'mexico') return 'EDOMEX'
  for (const [nombre, abreviatura] of ESTADOS) {
    if (n === nombre || n.startsWith(`${nombre} `)) return abreviatura
  }
  return null
}

/**
 * «Ciudad, EST» a partir de lo que se sepa. Casos que cubre:
 * - Solo ciudad o solo estado: se enseña lo que haya (el estado, completo).
 * - Estado fuera de la lista (otro país, nombre raro): va completo.
 * - La ciudad se llama como el estado (Ciudad de México, Campeche… con OSM a
 *   veces): se dice una sola vez.
 * - Nada, o solo espacios: `null`, y la barra ofrece activar la ubicación.
 */
export function nombreUbicacion(lugar: {
  ciudad?: string | null
  estado?: string | null
}): string | null {
  const ciudad = lugar.ciudad?.trim() || null
  const estado = lugar.estado?.trim() || null
  if (!ciudad) return estado
  if (!estado) return ciudad

  const abreviatura = abreviarEstado(estado)
  const mismoNombre =
    normalizar(ciudad) === normalizar(estado) ||
    (abreviatura !== null && abreviarEstado(ciudad) === abreviatura)
  if (mismoNombre) return ciudad
  return `${ciudad}, ${abreviatura ?? estado}`
}
