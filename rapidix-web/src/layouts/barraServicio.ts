/** Cómo se pinta la barra blanca de las pantallas de servicio (Recargas, Trámites…). */
export interface BarraServicio {
  /** El cuadro naranja: camión para la mayoría, caja para Mandados. */
  icono: 'camion' | 'caja'
  /** La ciudad va a la derecha del título o debajo de él, según el diseño de cada pantalla. */
  ubicacion: 'derecha' | 'abajo'
  /** El pin de la ciudad en naranja en vez de gris. */
  pinNaranja?: boolean
}
