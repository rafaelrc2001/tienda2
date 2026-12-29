import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CuentaAsociado,
  EstadoReservaCredito,
  EtiquetaMovimiento,
  MovimientoBilletera,
  Prisma,
  TipoMovimientoBilletera,
} from '@prisma/client';
import {
  Capacidad,
  creditoDisponible,
  efecto,
  esGanancia,
  estadoDeCuenta,
  saldoComprometido,
} from './cuenta';

type Tx = Prisma.TransactionClient;

/** Quien genera el movimiento: una persona del panel, el asociado o un proceso. */
export interface AutorMovimiento {
  id: string;
  nombre: string;
}

export interface NuevoMovimiento {
  asociadoId: string;
  tipo: TipoMovimientoBilletera;
  etiqueta: Exclude<EtiquetaMovimiento, 'REVERSION'>;
  concepto: string;
  /** Positivo. El signo lo pone `tipo`. */
  monto: Prisma.Decimal;
  /** La misma operacion, la misma clave: un reintento no duplica. */
  clave: string;
  autor: AutorMovimiento;
  plataformaClave?: string | null;
  productoId?: string | null;
  pedidoId?: string | null;
  ordenId?: string | null;
  referencia?: string | null;
  reglaId?: string | null;
  baseCalculo?: Prisma.Decimal | null;
  porcentaje?: Prisma.Decimal | null;
  valorComision?: Prisma.Decimal | null;
  liquidadoEn?: Date;
}

export interface Asentado {
  movimiento: MovimientoBilletera;
  /** Falso si la clave ya estaba: era un reintento y no se movio nada. */
  nuevo: boolean;
}

/**
 * El libro de la cuenta corriente (spec 05, 8 y 10): el unico sitio que escribe
 * `movimientos_billetera`, `reservas_credito` y los saldos de `cuentas_asociados`.
 *
 * Todo va dentro de la transaccion de quien opera, asi que el dinero y lo que
 * lo causo se guardan juntos o no se guardan. La fila de la cuenta se bloquea
 * al final del orden de bloqueos (pedido -> orden -> asociado -> cuenta).
 */
@Injectable()
export class LibroAsociadosService {
  /** Bloquea la cuenta: los movimientos de un asociado entran de uno en uno. */
  async bloquear(tx: Tx, asociadoId: string): Promise<CuentaAsociado> {
    await tx.$queryRaw`
      SELECT "id" FROM "cuentas_asociados" WHERE "asociadoId" = ${asociadoId} FOR UPDATE`;
    const cuenta = await tx.cuentaAsociado.findUnique({ where: { asociadoId } });
    if (!cuenta) throw new NotFoundException('Asociado no encontrado');
    return cuenta;
  }

  async registrar(tx: Tx, m: NuevoMovimiento): Promise<Asentado> {
    const cuenta = await this.bloquear(tx, m.asociadoId);
    const monto = m.monto.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const previo = await tx.movimientoBilletera.findUnique({
      where: { claveIdempotencia: m.clave },
    });
    if (previo) {
      if (
        previo.asociadoId !== m.asociadoId ||
        previo.tipo !== m.tipo ||
        previo.etiqueta !== m.etiqueta ||
        !previo.monto.equals(monto)
      ) {
        throw new ConflictException({
          statusCode: 409,
          code: 'MOVIMIENTO_DISTINTO',
          message: 'Esa operación ya se registró con otros datos.',
        });
      }
      return { movimiento: previo, nuevo: false };
    }

    const movimiento = await this.asentar(
      tx,
      cuenta,
      {
        asociadoId: m.asociadoId,
        tipo: m.tipo,
        etiqueta: m.etiqueta,
        concepto: m.concepto,
        monto,
        claveIdempotencia: m.clave,
        actorId: m.autor.id,
        actorNombre: m.autor.nombre,
        plataformaClave: m.plataformaClave,
        productoId: m.productoId,
        pedidoId: m.pedidoId,
        ordenId: m.ordenId,
        referencia: m.referencia,
        reglaId: m.reglaId,
        baseCalculo: m.baseCalculo,
        porcentaje: m.porcentaje,
        valorComision: m.valorComision,
        liquidadoEn: m.liquidadoEn,
      },
      esGanancia(m.etiqueta),
    );
    return { movimiento, nuevo: true };
  }

  /**
   * Deshace un movimiento con otro igual y contrario, ligado al original y con
   * su mismo pedido, producto y categoria. Es siempre por el total: para
   * corregir una parte se revierte y se registra el bueno.
   */
  async revertir(
    tx: Tx,
    asociadoId: string,
    movimientoId: string,
    motivo: string,
    autor: AutorMovimiento,
  ): Promise<Asentado> {
    const cuenta = await this.bloquear(tx, asociadoId);
    const original = await tx.movimientoBilletera.findFirst({
      where: { id: movimientoId, asociadoId },
      include: { reversion: true },
    });
    if (!original) throw new NotFoundException('Movimiento no encontrado');
    if (original.reversion) return { movimiento: original.reversion, nuevo: false };
    if (original.etiqueta === EtiquetaMovimiento.REVERSION) {
      throw new ConflictException({
        statusCode: 409,
        code: 'YA_ES_REVERSION',
        message: 'Una reversión no se revierte: registra un ajuste.',
      });
    }

    const movimiento = await this.asentar(
      tx,
      cuenta,
      {
        asociadoId,
        tipo:
          original.tipo === TipoMovimientoBilletera.CARGO
            ? TipoMovimientoBilletera.ABONO
            : TipoMovimientoBilletera.CARGO,
        etiqueta: EtiquetaMovimiento.REVERSION,
        concepto: `Corrección de «${original.concepto}»: ${motivo}`,
        monto: original.monto,
        movimientoOrigenId: original.id,
        claveIdempotencia: `reversion:${original.id}`,
        actorId: autor.id,
        actorNombre: autor.nombre,
        plataformaClave: original.plataformaClave,
        productoId: original.productoId,
        pedidoId: original.pedidoId,
        ordenId: original.ordenId,
        reglaId: original.reglaId,
      },
      esGanancia(original.etiqueta),
    );
    return { movimiento, nuevo: true };
  }

  /** Cuanto puede deber (8.2). Cambia el estado de la cuenta, no su saldo. */
  async fijarLimite(tx: Tx, asociadoId: string, limite: Prisma.Decimal): Promise<Prisma.Decimal> {
    const cuenta = await this.bloquear(tx, asociadoId);
    await tx.cuentaAsociado.update({
      where: { asociadoId },
      data: {
        limiteDeuda: limite,
        estadoCuenta: LibroAsociadosService.estado({ ...cuenta, limiteDeuda: limite }),
      },
    });
    return cuenta.limiteDeuda;
  }

  // ----------------------------------------------------------------
  // Reservas de credito (12.4)
  // ----------------------------------------------------------------

  /**
   * Aparta lo que una orden aceptada le va a restar. Validar y apartar van con
   * la cuenta bloqueada: dos a la vez no pasan juntas del limite. Lo que no
   * resta nada no se aparta ni se bloquea (12.3).
   */
  async reservar(
    tx: Tx,
    asociadoId: string,
    ordenId: string,
    monto: Prisma.Decimal,
  ): Promise<void> {
    if (monto.isZero()) return;
    const cuenta = await this.bloquear(tx, asociadoId);
    const credito = creditoDisponible(cuenta);
    if (monto.greaterThan(credito)) {
      const quedan = Prisma.Decimal.max(credito, 0).toFixed(2);
      throw new ConflictException({
        statusCode: 409,
        code: 'LIMITE_DEUDA',
        message: `Este pedido pasa del límite de deuda: compromete $${monto.toFixed(2)} y quedan $${quedan} disponibles.`,
      });
    }
    await tx.reservaCredito.create({ data: { asociadoId, ordenId, monto } });
    await this.moverReservado(tx, cuenta, monto);
  }

  /** Lo apartado para una orden pasa a ser `monto`, sin mirar el limite. */
  async corregirReserva(
    tx: Tx,
    asociadoId: string,
    ordenId: string,
    monto: Prisma.Decimal,
  ): Promise<void> {
    const cuenta = await this.bloquear(tx, asociadoId);
    const viva = await tx.reservaCredito.findFirst({
      where: { ordenId, estado: EstadoReservaCredito.RESERVADA },
    });
    const diferencia = monto.minus(viva?.monto ?? 0);
    if (diferencia.isZero()) return;
    if (monto.isZero()) return this.cerrarReserva(tx, ordenId, EstadoReservaCredito.LIBERADA);
    if (viva) await tx.reservaCredito.update({ where: { id: viva.id }, data: { monto } });
    else await tx.reservaCredito.create({ data: { asociadoId, ordenId, monto } });
    await this.moverReservado(tx, cuenta, diferencia);
  }

  /** Cierra la reserva viva de una orden, si tiene. Repetirlo no hace nada. */
  async cerrarReserva(
    tx: Tx,
    ordenId: string,
    estado: Exclude<EstadoReservaCredito, 'RESERVADA'>,
  ): Promise<void> {
    const viva = await tx.reservaCredito.findFirst({
      where: { ordenId, estado: EstadoReservaCredito.RESERVADA },
      select: { id: true, asociadoId: true },
    });
    if (!viva) return;
    const cuenta = await this.bloquear(tx, viva.asociadoId);
    // Se relee con la cuenta bloqueada: otro pudo cerrarla mientras esperaba.
    const { monto, estado: hoy } = await tx.reservaCredito.findUniqueOrThrow({
      where: { id: viva.id },
    });
    if (hoy !== EstadoReservaCredito.RESERVADA) return;
    await tx.reservaCredito.update({
      where: { id: viva.id },
      data: { estado, resueltoEn: new Date() },
    });
    await this.moverReservado(tx, cuenta, monto.negated());
  }

  /** Aparta (o suelta, en negativo) un pago solicitado. La cuenta ya va bloqueada. */
  async apartarPago(tx: Tx, cuenta: CuentaAsociado, cambio: Prisma.Decimal): Promise<void> {
    const porLiquidar = cuenta.porLiquidar.plus(cambio);
    await tx.cuentaAsociado.update({
      where: { id: cuenta.id },
      data: { porLiquidar, estadoCuenta: LibroAsociadosService.estado({ ...cuenta, porLiquidar }) },
    });
  }

  private async moverReservado(
    tx: Tx,
    cuenta: CuentaAsociado,
    cambio: Prisma.Decimal,
  ): Promise<void> {
    const reservado = cuenta.reservado.plus(cambio);
    await tx.cuentaAsociado.update({
      where: { id: cuenta.id },
      data: { reservado, estadoCuenta: LibroAsociadosService.estado({ ...cuenta, reservado }) },
    });
  }

  /** Lo comprometido ya ocupa limite: es lo que decide si cabe algo mas. */
  private static estado(c: Capacidad) {
    return estadoDeCuenta(saldoComprometido(c), c.limiteDeuda);
  }

  /** Escribe el renglon y pone al dia las proyecciones de la cuenta. */
  private async asentar(
    tx: Tx,
    cuenta: CuentaAsociado,
    datos: Omit<
      Prisma.MovimientoBilleteraUncheckedCreateInput,
      'saldoAnterior' | 'saldoNuevo' | 'monto'
    > & { monto: Prisma.Decimal },
    mueveGanancia: boolean,
  ): Promise<MovimientoBilletera> {
    if (!datos.monto.isPositive() || datos.monto.isZero()) {
      throw new Error(`Movimiento sin importe: ${datos.claveIdempotencia}`);
    }
    const cambio = efecto(datos.tipo, datos.monto);
    const saldoNuevo = cuenta.saldoActual.plus(cambio);
    const movimiento = await tx.movimientoBilletera.create({
      data: { ...datos, saldoAnterior: cuenta.saldoActual, saldoNuevo },
    });
    await tx.cuentaAsociado.update({
      where: { id: cuenta.id },
      data: {
        saldoActual: saldoNuevo,
        estadoCuenta: LibroAsociadosService.estado({ ...cuenta, saldoActual: saldoNuevo }),
        ...(mueveGanancia && { gananciaAcumulada: cuenta.gananciaAcumulada.plus(cambio) }),
      },
    });
    return movimiento;
  }
}
