import { ConflictException } from '@nestjs/common';
import { EjeBitacora, EstadoPago, Prisma } from '@prisma/client';
import type { CashbackService } from '../cashback/cashback.service';
import { ActorDeBitacora, registrarEnBitacora } from './bitacora';

/**
 * Escribe el cambio de estatus de pago, con la fila ya bloqueada y la decision
 * ya tomada: el estatus, su renglon de bitacora y, si queda pagado, el cashback.
 *
 * Es el unico sitio que escribe `estadoPago` de un pedido que ya existe. Vive
 * fuera de `FinanzasService` porque tambien lo usa el Centro de Asociados al
 * entregar en efectivo, y ese modulo no puede importar el de Pedidos.
 */
export async function aplicarPago(
  tx: Prisma.TransactionClient,
  cashback: CashbackService,
  pedido: { id: string; estadoPago: EstadoPago },
  destino: EstadoPago,
  quien: ActorDeBitacora,
  nota?: string,
): Promise<void> {
  // El estado de origen viaja en el `where` como ultima red: si alguien
  // cambio el pago entre el bloqueo y esto, no se pisa su decision.
  const { count } = await tx.pedido.updateMany({
    where: { id: pedido.id, estadoPago: pedido.estadoPago },
    data: {
      estadoPago: destino,
      ...(destino === EstadoPago.PAGADO && { pagoValidadoEn: new Date() }),
    },
  });
  if (count === 0) {
    throw new ConflictException({
      statusCode: 409,
      code: 'PEDIDO_CAMBIO',
      message: 'El pedido cambió mientras tanto. Actualiza la pantalla.',
    });
  }

  await registrarEnBitacora(
    tx,
    pedido.id,
    {
      eje: EjeBitacora.PAGO,
      estadoAnterior: pedido.estadoPago,
      estadoNuevo: destino,
      nota,
    },
    quien,
  );

  if (destino === EstadoPago.PAGADO) {
    // Idempotente: un pedido que ya paso por PAGADO no vuelve a acreditar.
    await cashback.acreditarPedido(tx, pedido.id);
  }
}
