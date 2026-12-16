/** Cómo se pinta la barra blanca de las pantallas de servicio (Recargas, Trámites…). */
export interface BarraServicio {
  /** El icono del Home de ese servicio, que en la barra va con filtro naranja. */
  icono: 'recargas' | 'servicios' | 'tramites' | 'mandados'
  /** La ciudad va a la derecha del título o debajo de él, según el diseño de cada pantalla. */
  ubicacion: 'derecha' | 'abajo'
  /** El pin de la ciudad en naranja en vez de gris. */
  pinNaranja?: boolean
}
