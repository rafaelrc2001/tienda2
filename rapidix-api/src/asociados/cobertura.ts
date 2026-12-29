/**
 * Geometria de la cobertura de un asociado (spec 05, seccion 5). Funciones
 * puras: de aqui sale si una entrega cae dentro de su zona.
 */
export interface Punto {
  lat: number;
  lng: number;
}

export interface ColoniaCobertura {
  nombre: string;
  cp: string | null;
}

/** La union de lo que eligio. Las zonas ya vienen resueltas a sus poligonos. */
export interface Cobertura {
  radio: { centro: Punto; km: number } | null;
  colonias: ColoniaCobertura[];
  poligonos: Punto[][];
}

/** Donde se entrega. Un pedido puede traer solo parte de esto. */
export interface Destino {
  punto: Punto | null;
  colonia?: string | null;
  cp?: string | null;
}

const RADIO_TIERRA_KM = 6371;
const rad = (grados: number): number => (grados * Math.PI) / 180;

/** Distancia en linea recta (haversine). */
export function distanciaKm(a: Punto, b: Punto): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * RADIO_TIERRA_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Rayo horizontal: impar de cruces = dentro. Vale para poligonos concavos. */
export function dentroDePoligono(p: Punto, poligono: Punto[]): boolean {
  let dentro = false;
  for (let i = 0, j = poligono.length - 1; i < poligono.length; j = i++) {
    const a = poligono[i];
    const b = poligono[j];
    const cruza =
      a.lat > p.lat !== b.lat > p.lat &&
      p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng;
    if (cruza) dentro = !dentro;
  }
  return dentro;
}

/** "Col. Centro " y "centro" son la misma. */
export function normalizarColonia(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^\s*(colonia|col\.?)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function mismaColonia(c: ColoniaCobertura, d: Destino): boolean {
  if (!d.colonia || normalizarColonia(c.nombre) !== normalizarColonia(d.colonia)) return false;
  // Hay una "Centro" en cada ciudad: si se conocen los dos CP, tienen que casar.
  return !c.cp || !d.cp || c.cp === d.cp.trim();
}

/** Si la entrega cae en la cobertura: basta con que una de sus partes la cubra. */
export function cubre(cobertura: Cobertura, destino: Destino): boolean {
  if (cobertura.colonias.some((c) => mismaColonia(c, destino))) return true;
  const { punto } = destino;
  if (!punto) return false;
  if (cobertura.radio && distanciaKm(cobertura.radio.centro, punto) <= cobertura.radio.km) {
    return true;
  }
  return cobertura.poligonos.some((p) => dentroDePoligono(punto, p));
}
