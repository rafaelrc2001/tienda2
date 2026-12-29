import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EstadoAutorizacion, EstadoOrden, Prisma, TipoGanancia } from '@prisma/client';
import { Asientos } from './conciliacion';
import { disponibleParaOperar, efecto } from './cuenta';
import { AutorMovimiento, LibroAsociadosService } from './libro-asociados.service';
import {
  abonosDeOperacion,
  Asiento,
  asientosDeDeposito,
  asientosDeOrden,
  cargosDeOperacion,
  efectivoPorCobrar,
  exposicionDe,
  LineaAceptada,
} from './motor-financiero';

type Tx = Prisma.TransactionClient;

const PARA_CUENTAS = {
  lineas: {
    include: {
      regla: true,
      producto: { select: { categoria: { select: { plataformaClave: true } } } },
    },
  },
  pedido: {
    select: {
      total: true,
      pagadoConBilletera: true,
      metodoPago: true,
      estadoPago: true,
      pagos: { select: { monto: true } },
    },
  },
} satisfies Prisma.OrdenAsociadoInclude;

/** Productos cuyo deposito se le puede recibir a un asociado. */
export const fondeableDe = (asociadoId: string) =>
  ({
    eliminadoEn: null,
    activo: true,
    requiereFondeo: true,
    asociados: { some: { asociadoId, activo: true, estado: EstadoAutorizacion.AUTORIZADO } },
  }) satisfies Prisma.ProductoWhereInput;

/** El porcentaje que se bonifica al depositar; null si gana de otra forma. */
export function bonificacionDe(c: {
  tipoGanancia: TipoGanancia | null;
  baseCalculo: string | null;
  valorGanancia: Prisma.Decimal | null;
}): Prisma.Decimal | null {
  return c.tipoGanancia === TipoGanancia.PORCENTAJE && c.baseCalculo === 'IMPORTE_DEPOSITADO'
    ? c.valorGanancia
    : null;
}

/**
 * Motor financiero (spec 05, 9): convierte lo que pasa en una orden en cargos y
 * abonos del libro. Las reglas son las de `motor-financiero.ts`; ninguna
 * pantalla ni otro servicio decide importes.
 *
 * Todo corre dentro de la transaccion de quien opera y con claves derivadas de
 * la orden, asi que repetirlo no cobra ni paga dos veces.
 */
@Injectable()
export class MotorFinancieroService {
  constructor(private readonly libro: LibroAsociadosService) {}

  /**
   * La acepto: aparta lo que le va a restar a su cuenta, o 409 `LIMITE_DEUDA`
   * (12.4). Se llama con las condiciones ya congeladas en la orden.
   */
  async comprometer(tx: Tx, ordenId: string): Promise<void> {
    const orden = await this.leer(tx, ordenId);
    await this.libro.reservar(
      tx,
      orden.asociadoId,
      ordenId,
      MotorFinancieroService.exposicion(orden),
    );
  }

  /**
   * Cambio el precio o el pago de un pedido que ya tiene asociado. No se le
   * puede negar: se corrige lo apartado, y si pasa del limite frena lo que siga.
   */
  async recomprometer(tx: Tx, ordenId: string): Promise<void> {
    const orden = await this.leer(tx, ordenId);
    await this.libro.corregirReserva(
      tx,
      orden.asociadoId,
      ordenId,
      MotorFinancieroService.exposicion(orden),
    );
  }

  /** Ya no la va a terminar: lo apartado queda libre. */
  async liberar(tx: Tx, ordenId: string): Promise<void> {
    await this.libro.cerrarReserva(tx, ordenId, 'LIBERADA');
  }

  /** La orden termino: sus cargos y abonos. `cobrado` ya esta guardado en ella. */
  async liquidarOrden(tx: Tx, ordenId: string, autor: AutorMovimiento): Promise<void> {
    const orden = await this.leer(tx, ordenId);
    await this.libro.cerrarReserva(tx, ordenId, 'APLICADA');
    await this.asentar(
      tx,
      orden,
      asientosDeOrden({
        folio: orden.folio,
        plataformaClave: orden.plataformaClave,
        cobrado: orden.cobrado ?? new Prisma.Decimal(0),
        lineas: MotorFinancieroService.lineas(orden),
      }),
      autor,
    );
  }

  /**
   * Cobra una recarga o un recibo al pedirlo, o 409 `SALDO_INSUFICIENTE`. La
   * cuenta queda bloqueada hasta el final de la transaccion: dos a la vez no
   * gastan el mismo saldo.
   *
   * `prepago`: solo con lo depositado o ganado; si no, tambien con su limite. En
   * ningun caso con lo que ya comprometio en sus pedidos.
   */
  async cobrarOperacion(
    tx: Tx,
    ordenId: string,
    costo: Prisma.Decimal,
    prepago: boolean,
    autor: AutorMovimiento,
  ): Promise<void> {
    const orden = await this.leer(tx, ordenId);
    const [linea] = MotorFinancieroService.lineas(orden);
    const cargos = cargosDeOperacion(linea, costo, orden.cuentaDestino ?? '');
    const total = cargos.reduce((s, c) => s.plus(c.monto), new Prisma.Decimal(0));
    const cuenta = await this.libro.bloquear(tx, orden.asociadoId);
    const disponible = disponibleParaOperar(cuenta, prepago);
    if (disponible.lessThan(total)) {
      throw new ConflictException({
        statusCode: 409,
        code: 'SALDO_INSUFICIENTE',
        message: `Tu saldo no alcanza: se necesitan $${total.toFixed(2)} y tienes $${disponible.toFixed(2)} disponibles.`,
      });
    }
    await this.asentar(tx, orden, cargos, autor);
  }

  /** La plataforma ya la ejecuto: se reconoce lo que gana. */
  async pagarOperacion(tx: Tx, ordenId: string, autor: AutorMovimiento): Promise<void> {
    const orden = await this.leer(tx, ordenId);
    const [linea] = MotorFinancieroService.lineas(orden);
    await this.asentar(tx, orden, abonosDeOperacion(linea), autor);
  }

  /** No se pudo ejecutar: se le regresa todo lo que se le cobro. */
  async devolverOperacion(
    tx: Tx,
    ordenId: string,
    motivo: string,
    autor: AutorMovimiento,
  ): Promise<void> {
    const cobrados = await tx.movimientoBilletera.findMany({
      where: { ordenId, movimientoOrigenId: null, reversion: null },
      orderBy: { numero: 'asc' },
    });
    for (const m of cobrados) await this.libro.revertir(tx, m.asociadoId, m.id, motivo, autor);
  }

  /**
   * Un deposito que la plataforma ya valido (9.2 y 9.6 A). Lo depositado y su
   * bonificacion van por separado: solo la segunda es ganancia.
   */
  async depositar(
    tx: Tx,
    d: {
      asociadoId: string;
      productoId: string;
      importe: Prisma.Decimal;
      referencia: string;
      clave: string;
      autor: AutorMovimiento;
    },
  ): Promise<{ nuevo: boolean; total: Prisma.Decimal }> {
    // La misma transferencia no se acredita dos veces, ni a dos asociados.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`deposito:${d.referencia}`}))`;
    const repetido = await tx.movimientoBilletera.findFirst({
      where: {
        etiqueta: 'FONDEO',
        referencia: d.referencia,
        reversion: null,
        claveIdempotencia: { not: `deposito:${d.clave}:deposito` },
      },
    });
    if (repetido) {
      throw new ConflictException({
        statusCode: 409,
        code: 'DEPOSITO_DUPLICADO',
        message: 'Ya se registró un depósito con esa referencia.',
      });
    }
    const producto = await tx.producto.findFirst({
      where: { id: d.productoId, ...fondeableDe(d.asociadoId) },
      include: {
        categoria: { select: { plataformaClave: true } },
        reglasComision: { where: { vigenteHasta: null }, take: 1 },
      },
    });
    if (!producto) throw new NotFoundException('El asociado no tiene ese producto autorizado.');
    const regla = producto.reglasComision.at(0);
    const asientos = asientosDeDeposito({
      importe: d.importe,
      plataformaClave: producto.categoria.plataformaClave,
      productoId: producto.id,
      reglaId: regla?.id ?? null,
      porcentaje: regla ? bonificacionDe(regla) : null,
    });
    let nuevo = false;
    for (const { parte, ...a } of asientos) {
      const r = await this.libro.registrar(tx, {
        ...a,
        asociadoId: d.asociadoId,
        clave: `deposito:${d.clave}:${parte}`,
        referencia: d.referencia,
        autor: d.autor,
      });
      nuevo ||= r.nuevo;
    }
    return { nuevo, total: asientos.reduce((s, a) => s.plus(a.monto), new Prisma.Decimal(0)) };
  }

  /**
   * Los movimientos que cada orden deberia tener y los que tiene, por clave
   * (16). Se vuelven a sacar de sus condiciones congeladas con las mismas reglas
   * que los escribieron.
   *
   * Una correccion a mano sobre algo terminado no es una diferencia: es un
   * movimiento aparte, con su motivo. En lo que no se termino si cuenta, porque
   * ahi todo lo cobrado se devuelve.
   */
  async paraConciliar(
    tx: Tx,
    where: Prisma.OrdenAsociadoWhereInput,
    cuantas: number,
    despuesDe?: string,
  ): Promise<
    { id: string; folio: string; asociadoId: string; esperados: Asientos; enLibro: Asientos }[]
  > {
    const ordenes = await tx.ordenAsociado.findMany({
      where: { AND: [where, { asociadoId: { not: null } }] },
      include: {
        ...PARA_CUENTAS,
        movimientos: {
          where: { movimientoOrigenId: null },
          include: { reversion: { select: { id: true } } },
        },
      },
      orderBy: { id: 'asc' },
      take: cuantas,
      ...(despuesDe && { cursor: { id: despuesDe }, skip: 1 }),
    });
    return ordenes.map((o) => {
      const terminada = o.estado === EstadoOrden.COMPLETADA;
      const vivos = o.movimientos.filter((m) => terminada || !m.reversion);
      // Lo que costo la recarga no queda en la orden: se comprueba que se cobro.
      const costo =
        o.movimientos.find((m) => m.etiqueta === 'COSTO_SERVICIO')?.monto ??
        o.lineas.at(0)?.precioUnitario;
      const lineas = MotorFinancieroService.lineas(o);
      let asientos: Asiento[] = [];
      if (o.claveOperacion !== null) {
        if (terminada || o.estado === EstadoOrden.POR_VALIDAR) {
          asientos = cargosDeOperacion(lineas[0], costo ?? new Prisma.Decimal(0), '');
        }
        if (terminada) asientos.push(...abonosDeOperacion(lineas[0]));
      } else if (terminada) {
        asientos = asientosDeOrden({
          folio: o.folio,
          plataformaClave: o.plataformaClave,
          cobrado: o.cobrado ?? new Prisma.Decimal(0),
          lineas,
        });
      }
      return {
        id: o.id,
        folio: o.folio,
        asociadoId: o.asociadoId!,
        esperados: new Map(
          asientos.map((a) => [
            `orden:${o.id}:${a.parte}`,
            // Al centavo, como los escribe el libro.
            efecto(a.tipo, a.monto.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)),
          ]),
        ),
        enLibro: new Map(vivos.map((m) => [m.claveIdempotencia, efecto(m.tipo, m.monto)])),
      };
    });
  }

  // ----------------------------------------------------------------
  // Internos
  // ----------------------------------------------------------------

  private async leer(tx: Tx, ordenId: string) {
    const orden = await tx.ordenAsociado.findUniqueOrThrow({
      where: { id: ordenId },
      include: PARA_CUENTAS,
    });
    if (!orden.asociadoId) throw new Error(`La orden ${orden.folio} no tiene asociado`);
    return { ...orden, asociadoId: orden.asociadoId };
  }

  /** `cobrado` manda si ya la entrego y solo espera validacion. */
  private static exposicion(
    orden: Prisma.OrdenAsociadoGetPayload<{ include: typeof PARA_CUENTAS }>,
  ): Prisma.Decimal {
    return exposicionDe(
      orden.cobrado ?? efectivoPorCobrar(orden),
      MotorFinancieroService.lineas(orden),
    );
  }

  private static lineas(
    orden: Prisma.OrdenAsociadoGetPayload<{ include: typeof PARA_CUENTAS }>,
  ): LineaAceptada[] {
    return orden.lineas.map((l) => ({
      id: l.id,
      productoId: l.productoId,
      nombre: l.nombre,
      cantidad: l.cantidad,
      precioUnitario: l.precioUnitario,
      plataformaClave: l.producto.categoria.plataformaClave,
      reglaId: l.reglaId,
      ganancia: l.ganancia ?? new Prisma.Decimal(0),
      comision: l.comision ?? new Prisma.Decimal(0),
      regla: l.regla,
    }));
  }

  private async asentar(
    tx: Tx,
    orden: { id: string; asociadoId: string; pedidoId: string | null },
    asientos: Asiento[],
    autor: AutorMovimiento,
  ): Promise<void> {
    for (const { parte, ...a } of asientos) {
      await this.libro.registrar(tx, {
        ...a,
        asociadoId: orden.asociadoId,
        ordenId: orden.id,
        pedidoId: orden.pedidoId,
        clave: `orden:${orden.id}:${parte}`,
        autor,
      });
    }
  }
}
