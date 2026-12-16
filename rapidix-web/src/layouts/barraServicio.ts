/** Cómo se pinta la barra naranja de las pantallas de servicio (Recargas, Trámites…). */
export interface BarraServicio {
  /** El icono del Home de ese servicio, a color y en su cuadro blanco como en el Home. */
  icono: 'recargas' | 'servicios' | 'tramites' | 'mandados'
  /** La ciudad va a la derecha del título o debajo de él, según el diseño de cada pantalla. */
  ubicacion: 'derecha' | 'abajo'
  /** El pin de la ciudad en naranja en vez de gris. */
  pinNaranja?: boolean
}
