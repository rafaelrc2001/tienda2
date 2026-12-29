import { EstadoLiquidacion } from '@prisma/client';

/** Reglas de los fondeos y las liquidaciones (spec 05, 13). Funciones puras. */

const { SOLICITADA, EN_REVISION, APROBADA, EN_PROCESO, PAGADA, RECHAZADA } = EstadoLiquidacion;

/** Sin cerrar: su importe esta apartado en la cuenta. */
export const LIQUIDACION_VIVA: EstadoLiquidacion[] = [
  SOLICITADA,
  EN_REVISION,
  APROBADA,
  EN_PROCESO,
];

/**
 * «En revision» y «en proceso» informan al asociado, no son obligatorios: lo que
 * no se puede saltar es la autorizacion. Pagada y rechazada son el final.
 */
const PASOS: Record<EstadoLiquidacion, EstadoLiquidacion[]> = {
  SOLICITADA: [EN_REVISION, APROBADA, RECHAZADA],
  EN_REVISION: [APROBADA, RECHAZADA],
  APROBADA: [EN_PROCESO, PAGADA, RECHAZADA],
  EN_PROCESO: [PAGADA, RECHAZADA],
  PAGADA: [],
  RECHAZADA: [],
};

export const pasoValido = (de: EstadoLiquidacion, a: EstadoLiquidacion): boolean =>
  PASOS[de].includes(a);

/** Lo que es por sus primeros bytes; lo que diga el navegador no cuenta. */
export function tipoDeComprobante(b: Buffer): string | null {
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image/png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}
