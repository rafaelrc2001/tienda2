import { Prisma } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/jwt-payload';

/**
 * Auditoria del Centro de Asociados (spec 05, 15 y 16): el unico sitio que
 * escribe `auditoria_asociados`. Va dentro de la transaccion del cambio, asi que
 * no hay cambio sin renglon ni renglon de algo que no paso.
 */
export async function auditar(
  tx: Prisma.TransactionClient,
  actor: UsuarioAutenticado,
  /** Sin `asociadoId`: es del centro (una zona, una regla, un producto). */
  evento: { asociadoId?: string | null; accion: string; detalle: string },
): Promise<void> {
  await tx.auditoriaAsociado.create({
    data: {
      ...evento,
      actorId: actor.sub,
      actorNombre: actor.nombre,
      actorRol: actor.rol,
    },
  });
}

type Valor = string | number | boolean | null | undefined;

const decir = (v: Valor): string => {
  if (typeof v === 'boolean') return v ? 'Sí' : 'No';
  return v === null || v === undefined || v === '' ? '—' : String(v);
};

/** «Beneficiario: Ana → Luis»; null si no cambio nada. */
export function describirCambios(
  campos: [titulo: string, antes: Valor, despues: Valor][],
): string | null {
  const cambios = campos
    .map(([titulo, antes, despues]) => [titulo, decir(antes), decir(despues)])
    .filter(([, antes, despues]) => antes !== despues)
    .map(([titulo, antes, despues]) => `${titulo}: ${antes} → ${despues}`);
  return cambios.length > 0 ? cambios.join(' · ') : null;
}

export enum GrupoAuditoria {
  REGISTRO = 'registro',
  PEDIDOS = 'pedidos',
  INVENTARIO = 'inventario',
  DINERO = 'dinero',
  CONFIGURACION = 'configuracion',
}

/** Que acciones son de cada grupo: las exactas y las que empiezan asi. */
const ACCIONES: Record<GrupoAuditoria, { exactas: string[]; prefijos: string[] }> = {
  [GrupoAuditoria.REGISTRO]: {
    exactas: [
      'DATOS',
      'PAGOS',
      'UBICACION',
      'COBERTURA',
      'CATEGORIA',
      'PRODUCTO',
      'SOLICITUD',
      'ESTADO',
      'AUTORIZACION',
    ],
    prefijos: [],
  },
  [GrupoAuditoria.PEDIDOS]: { exactas: ['OPERACION', 'DISPONIBILIDAD'], prefijos: ['PEDIDO_'] },
  [GrupoAuditoria.INVENTARIO]: { exactas: ['INVENTARIO'], prefijos: [] },
  [GrupoAuditoria.DINERO]: {
    exactas: ['LIMITE_DEUDA', 'AJUSTE', 'REVERSION', 'DEPOSITO'],
    prefijos: ['FONDEO_', 'PAGO_'],
  },
  [GrupoAuditoria.CONFIGURACION]: { exactas: [], prefijos: ['CENTRO_'] },
};

/** Prisma no escapa los comodines de LIKE: sin esto «PAGO_» tambien encuentra «PAGOS». */
export const literal = (texto: string): string => texto.replace(/[\\%_]/g, '\\$&');

export function accionesDe(grupo: GrupoAuditoria): Prisma.AuditoriaAsociadoWhereInput {
  const { exactas, prefijos } = ACCIONES[grupo];
  return {
    OR: [
      { accion: { in: exactas } },
      ...prefijos.map((p) => ({ accion: { startsWith: literal(p) } })),
    ],
  };
}
