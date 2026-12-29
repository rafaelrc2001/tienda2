import { EstadoAsociado } from '@prisma/client';

/**
 * A que estados puede pasar el administrador a un asociado (spec 05, 14.1).
 * BORRADOR no esta: ahi la solicitud es todavia del asociado.
 */
const TRANSICIONES: Readonly<Record<EstadoAsociado, readonly EstadoAsociado[]>> = {
  BORRADOR: [],
  PENDIENTE: [EstadoAsociado.ACTIVO, EstadoAsociado.RECHAZADO],
  ACTIVO: [EstadoAsociado.SUSPENDIDO],
  SUSPENDIDO: [EstadoAsociado.ACTIVO],
  RECHAZADO: [],
};

export function puedePasarA(actual: EstadoAsociado, nuevo: EstadoAsociado): boolean {
  return TRANSICIONES[actual].includes(nuevo);
}

export interface DatosDeAlta {
  nombreCompleto: string | null;
  nombreProveedor: string | null;
  direccion: string | null;
  tieneUbicacion: boolean;
  beneficiario: string | null;
  tieneCobertura: boolean;
  productos: number;
}

/**
 * Lo que le falta para mandar su solicitud (spec 05, 3.1 a 3.3), dicho como se
 * le lee. La tarjeta no se exige: no hay proveedor de pagos que la proteja.
 */
export function faltantesDeAlta(d: DatosDeAlta): string[] {
  const faltan: string[] = [];
  if (!d.nombreCompleto) faltan.push('Tu nombre completo');
  if (!d.nombreProveedor) faltan.push('El nombre de tu negocio');
  if (!d.beneficiario) faltan.push('El nombre del beneficiario de tus pagos');
  if (!d.tieneUbicacion || !d.direccion) faltan.push('La ubicación y dirección de tu negocio');
  if (!d.tieneCobertura) faltan.push('Tu zona de cobertura');
  if (d.productos === 0) faltan.push('Al menos un producto');
  return faltan;
}
