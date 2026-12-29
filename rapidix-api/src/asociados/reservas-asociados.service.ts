import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { EstadoReserva, Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Las piezas de los pedidos en el inventario de los asociados (spec 05, 6).
 *
 * Todo va dentro de la transaccion de quien mueve el pedido y se puede repetir
 * sin mover dos veces las piezas.
 */
@Injectable()
export class ReservasAsociadosService {
  /** Aparta las piezas del pedido, todas o ninguna. 409 si no alcanzan. */
  async reservar(
    tx: Tx,
    asociadoId: string,
    pedidoId: string,
    lineas: { productoId: string; cantidad: number }[],
  ): Promise<void> {
    // El pedido se bloquea primero: dos aceptaciones a la vez van una tras otra.
    await tx.$queryRaw`SELECT "id" FROM "pedidos" WHERE "id" = ${pedidoId} FOR UPDATE`;
    const vivas = await tx.reservaInventario.findMany({
      where: { pedidoId, estado: { not: EstadoReserva.LIBERADA } },
    });
    if (vivas.length > 0) {
      if (vivas.every((r) => r.asociadoId === asociadoId)) return;
      throw new ConflictException({
        statusCode: 409,
        code: 'PEDIDO_YA_TOMADO',
        message: 'Otro asociado ya tomó este pedido.',
      });
    }

    const cantidades = new Map<string, number>();
    for (const l of lineas) {
      if (!Number.isInteger(l.cantidad) || l.cantidad <= 0) {
        throw new BadRequestException('La cantidad a reservar no es válida.');
      }
      cantidades.set(l.productoId, (cantidades.get(l.productoId) ?? 0) + l.cantidad);
    }
    // Siempre en el mismo orden, para que dos pedidos no se bloqueen entre si.
    for (const [productoId, cantidad] of ReservasAsociadosService.enOrden(cantidades)) {
      const apartadas = await tx.$executeRaw`
        UPDATE "inventarios_asociados"
        SET "reservado" = "reservado" + ${cantidad}, "actualizadoEn" = now()
        WHERE "asociadoId" = ${asociadoId} AND "productoId" = ${productoId}
          AND "total" - "reservado" >= ${cantidad}`;
      if (apartadas === 0) {
        throw new ConflictException({
          statusCode: 409,
          code: 'SIN_EXISTENCIA',
          message: 'No hay existencia suficiente para este pedido.',
        });
      }
      await tx.reservaInventario.create({ data: { asociadoId, productoId, pedidoId, cantidad } });
    }
  }

  /** Se entrego: las piezas salen del total y dejan de estar reservadas. */
  entregar(tx: Tx, pedidoId: string): Promise<void> {
    return this.resolver(tx, pedidoId, EstadoReserva.ENTREGADA);
  }

  /** Se cancelo antes de entregar: las piezas vuelven a estar disponibles. */
  liberar(tx: Tx, pedidoId: string): Promise<void> {
    return this.resolver(tx, pedidoId, EstadoReserva.LIBERADA);
  }

  private async resolver(
    tx: Tx,
    pedidoId: string,
    estado: typeof EstadoReserva.ENTREGADA | typeof EstadoReserva.LIBERADA,
  ): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "pedidos" WHERE "id" = ${pedidoId} FOR UPDATE`;
    const reservas = await tx.reservaInventario.findMany({
      where: { pedidoId, estado: EstadoReserva.RESERVADA },
      orderBy: { productoId: 'asc' },
    });
    for (const { id, asociadoId, productoId, cantidad } of reservas) {
      await tx.reservaInventario.update({
        where: { id },
        data: { estado, resueltoEn: new Date() },
      });
      await tx.inventarioAsociado.update({
        where: { asociadoId_productoId: { asociadoId, productoId } },
        data: {
          reservado: { decrement: cantidad },
          ...(estado === EstadoReserva.ENTREGADA && { total: { decrement: cantidad } }),
        },
      });
    }
  }

  private static enOrden(cantidades: Map<string, number>): [string, number][] {
    return [...cantidades].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  }
}
