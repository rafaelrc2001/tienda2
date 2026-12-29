import { Prisma } from '@prisma/client';
import { Comparado } from './conciliacion';

/**
 * Lo guardado en cada cuenta contra lo que suma su libro, sus pedidos y sus
 * solicitudes; y que cada movimiento empiece donde termino el anterior.
 *
 * Sin `asociadoId`, todas.
 */
export async function revisarCuentas(
  tx: Prisma.TransactionClient,
  asociadoId?: string,
): Promise<Comparado[]> {
  const filas = await tx.$queryRaw<
    {
      asociadoId: string;
      saldo: Prisma.Decimal;
      libro: Prisma.Decimal;
      ganancia: boolean;
      reservado: boolean;
      porLiquidar: boolean;
      cortes: number;
    }[]
  >`
    SELECT c."asociadoId", c."saldoActual" AS "saldo", COALESCE(m."saldo", 0) AS "libro",
           c."gananciaAcumulada" = COALESCE(m."ganancia", 0) AS "ganancia",
           c."reservado" = COALESCE(r."suma", 0) AS "reservado",
           c."porLiquidar" = COALESCE(l."suma", 0) AS "porLiquidar",
           COALESCE(m."cortes", 0)::int AS "cortes"
    FROM "cuentas_asociados" c
    LEFT JOIN (
      SELECT "asociadoId",
             SUM(CASE WHEN "tipo" = 'ABONO' THEN "monto" ELSE -"monto" END) AS "saldo",
             SUM(CASE WHEN "queEs" IN ('GANANCIA', 'BONIFICACION')
                      THEN CASE WHEN "tipo" = 'ABONO' THEN "monto" ELSE -"monto" END
                      ELSE 0 END) AS "ganancia",
             COUNT(*) FILTER (WHERE "saldoAnterior" <> "antes") AS "cortes"
      FROM (
        SELECT x.*, COALESCE(o."etiqueta", x."etiqueta") AS "queEs",
               LAG(x."saldoNuevo", 1, 0) OVER (PARTITION BY x."asociadoId" ORDER BY x."numero")
                 AS "antes"
        FROM "movimientos_billetera" x
        LEFT JOIN "movimientos_billetera" o ON o."id" = x."movimientoOrigenId"
        ${asociadoId ? Prisma.sql`WHERE x."asociadoId" = ${asociadoId}` : Prisma.empty}
      ) e
      GROUP BY 1
    ) m ON m."asociadoId" = c."asociadoId"
    LEFT JOIN (
      SELECT "asociadoId", SUM("monto") AS "suma" FROM "reservas_credito"
      WHERE "estado" = 'RESERVADA' GROUP BY 1
    ) r ON r."asociadoId" = c."asociadoId"
    LEFT JOIN (
      SELECT "asociadoId", SUM("monto") AS "suma" FROM "liquidaciones"
      WHERE "estado" NOT IN ('PAGADA', 'RECHAZADA') GROUP BY 1
    ) l ON l."asociadoId" = c."asociadoId"
    ${asociadoId ? Prisma.sql`WHERE c."asociadoId" = ${asociadoId}` : Prisma.empty}`;
  return filas.map((f) => {
    const problemas = [
      !f.saldo.equals(f.libro) && 'El saldo no es la suma de sus movimientos',
      !f.ganancia && 'Lo ganado no es la suma de sus ganancias',
      !f.reservado && 'Lo apartado no es lo de sus pedidos',
      !f.porLiquidar && 'Lo solicitado no es lo de sus solicitudes',
      f.cortes > 0 && 'Hay un salto entre dos movimientos',
    ].filter((p) => p !== false);
    return {
      concepto: 'cuentas',
      asociadoId: f.asociadoId,
      referencia: 'Cuenta corriente',
      esperado: f.saldo,
      enLibro: f.libro,
      problema: problemas.length > 0 ? problemas.join('. ') : null,
    };
  });
}
