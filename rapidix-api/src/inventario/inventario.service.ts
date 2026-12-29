import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  AfectaInventario,
  MotivoMovimiento,
  MovimientoInventario,
  Prisma,
  TipoMovimiento,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EN_CATALOGO } from '../catalogo/filtros';
import { BuscarMovimientosDto, RegistrarMovimientosDto } from './dto/movimiento.dto';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import {
  devolucionesDeRuta,
  LineaAMover,
  regresosDeRuta,
  salidasAlEntregar,
  salidasARuta,
} from './salidas-del-pedido';

/** Saldo de un producto, tal como lo pinta la ventana de Inventario. */
export interface SaldoProductoDto {
  id: string;
  nombre: string;
  categoria: string;
  unidad: string;
  /** Existencia fisica en bodega. */
  inventario: number;
  /** Lo liberado para venta. */
  aptInventario: number;
  /** Lo que va arriba de los camiones ahora mismo. Sigue contando en el fisico. */
  inventarioEnRuta: number;
  /**
   * Fisico menos apartado. Es el numero que delata un descuadre: si no hay
   * nada en cuarentena deberia ser cero.
   */
  diferencia: number;
  agotado: boolean;
}

export interface MovimientoDto {
  id: string;
  productoId: string;
  producto: string;
  tipo: TipoMovimiento;
  afecta: AfectaInventario;
  motivo: MotivoMovimiento;
  cantidad: number;
  empleado: string;
  observaciones: string | null;
  usuarioNombre: string | null;
  pedidoId: string | null;
  fisicoAntes: number;
  fisicoDespues: number;
  aptAntes: number;
  aptDespues: number;
  creadoEn: string;
}

export interface ResumenLoteDto {
  productos: number;
  piezas: number;
  movimientos: MovimientoDto[];
}

/** Lo que hace falta para aplicar un movimiento, venga de donde venga. */
interface Aplicacion {
  productoId: string;
  cantidad: number;
  tipo: TipoMovimiento;
  afecta: AfectaInventario;
  motivo: MotivoMovimiento;
  empleado: string;
  observaciones?: string | null;
  usuarioId?: string | null;
  usuarioNombre?: string | null;
  pedidoId?: string | null;
  transferenciaId?: string | null;
}

/** La transferencia que provoca un movimiento de bodega, y quien lo hace. */
export interface MovimientoDeTransferencia {
  id: string;
  folio: string;
  /** La otra punta: la tienda a la que va o, si regresa a bodega, de la que viene. */
  tienda: string;
  empleado: string;
  usuarioId: string | null;
  usuarioNombre: string | null;
}

const LIMITE_HISTORIAL = 50;

type ProductoConCategoria = Prisma.ProductoGetPayload<{
  include: { categoria: { select: { nombre: true } } };
}>;

type MovimientoConProducto = MovimientoInventario & { producto: { nombre: string } };

/**
 * Bodega: los dos saldos de cada producto y la bitacora que los explica.
 *
 * La regla de la que cuelga todo lo demas: **aqui nadie escribe un saldo, solo
 * lo suma o lo resta**. Un SET pisaria lo que otro acaba de mover y dejaria la
 * bitacora mintiendo. Por eso no hay un "ajustar inventario a N": para corregir
 * se registra el movimiento que falta, con su motivo AJUSTE, y queda escrito.
 */
@Injectable()
export class InventarioService {
  private readonly logger = new Logger(InventarioService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ----------------------------------------------------------------
  // Consulta
  // ----------------------------------------------------------------

  /**
   * Saldo de todos los productos, incluidos los agotados.
   *
   * Los agotados tambien salen a proposito: un producto retirado de la Tienda
   * sigue teniendo mercancia en bodega, y si no apareciera aqui no habria
   * forma de darle salida. Los eliminados no: ya no forman parte del catalogo.
   */
  async saldos(): Promise<SaldoProductoDto[]> {
    const productos = await this.prisma.producto.findMany({
      where: EN_CATALOGO,
      include: { categoria: { select: { nombre: true } } },
      orderBy: [{ categoria: { nombre: 'asc' } }, { nombre: 'asc' }],
    });
    return productos.map((p) => InventarioService.aSaldo(p));
  }

  /** Historial de movimientos, del mas reciente al mas viejo (M-11). */
  async historial(filtros: BuscarMovimientosDto): Promise<MovimientoDto[]> {
    const movimientos = await this.prisma.movimientoInventario.findMany({
      where: {
        ...(filtros.productoId && { productoId: filtros.productoId }),
        ...(filtros.motivo && { motivo: filtros.motivo }),
      },
      orderBy: { creadoEn: 'desc' },
      take: filtros.limite ?? LIMITE_HISTORIAL,
      include: { producto: { select: { nombre: true } } },
    });
    return movimientos.map((m) => InventarioService.aDto(m));
  }

  // ----------------------------------------------------------------
  // Registro
  // ----------------------------------------------------------------

  /**
   * Registra un lote entero (M-1, M-5).
   *
   * Todo o nada: una sola transaccion para los N renglones. Si el producto 3
   * no tiene saldo, los productos 1 y 2 tampoco se guardan. La alternativa
   * —guardar lo que alcance— dejaria al encargado adivinando cuales de sus
   * veinte renglones entraron.
   */
  async registrarLote(
    dto: RegistrarMovimientosDto,
    usuario: UsuarioAutenticado | undefined,
  ): Promise<ResumenLoteDto> {
    // VENTA, ENTREGA y RUTA no se capturan a mano: las escribe el pedido al
    // confirmarse, al entregarse y al subir o bajar del camion. Dejarlas aqui
    // permitiria descontar dos veces la misma venta. TRANSFERENCIA tampoco: la
    // escribe la transferencia a tienda, que ademas carga el inventario de esta.
    if (dto.motivo === MotivoMovimiento.TRANSFERENCIA) {
      throw new ConflictException(
        'El motivo «Transferencia» lo registra la transferencia a una tienda, no se captura a mano.',
      );
    }
    if (dto.motivo === MotivoMovimiento.VENTA) {
      throw new ConflictException(
        'El motivo «Venta» lo registra el pedido al confirmarse, no se captura a mano.',
      );
    }
    if (dto.motivo === MotivoMovimiento.ENTREGA) {
      throw new ConflictException(
        'El motivo «Entrega» lo registra el pedido al entregarse, no se captura a mano.',
      );
    }
    if (dto.motivo === MotivoMovimiento.RUTA) {
      throw new ConflictException(
        'El motivo «Ruta» lo registra el pedido al subir o bajar del camión, no se captura a mano.',
      );
    }

    // Un mismo producto dos veces en el lote se aplicaria dos veces contra el
    // saldo, y el segundo renglon congelaria un "antes" que ya no es el de la
    // captura. Es un dedazo, no un caso de uso.
    if (InventarioService.hayRepetidos(dto.lineas.map((l) => l.productoId))) {
      throw new ConflictException('Hay un producto repetido en el lote: captúralo una sola vez.');
    }

    const movimientos = await this.prisma.$transaction(async (tx) => {
      const hechos: MovimientoConProducto[] = [];
      for (const linea of dto.lineas) {
        hechos.push(
          await this.aplicar(tx, {
            productoId: linea.productoId,
            cantidad: linea.cantidad,
            tipo: dto.tipo,
            afecta: dto.afecta,
            motivo: dto.motivo,
            empleado: dto.empleado.trim(),
            observaciones: dto.observaciones?.trim() || null,
            usuarioId: usuario?.sub ?? null,
            usuarioNombre: usuario?.nombre ?? null,
          }),
        );
      }
      return hechos;
    });

    const piezas = dto.lineas.reduce((suma, l) => suma + l.cantidad, 0);
    this.logger.log(
      `${dto.tipo} de ${piezas} pieza(s) en ${movimientos.length} producto(s) por ${dto.empleado}`,
    );
    return {
      productos: movimientos.length,
      piezas,
      movimientos: movimientos.map((m) => InventarioService.aDto(m)),
    };
  }

  /**
   * Descuenta lo vendido, dentro de la transaccion del pedido.
   *
   * Solo se llama cuando `controlInventario` esta encendido. Mientras esta
   * apagado el pedido ni consulta ni toca el saldo: es lo que permite estrenar
   * el modulo sin bloquear las ventas mientras se captura la existencia real.
   */
  async registrarVenta(
    tx: Prisma.TransactionClient,
    pedidoId: string,
    folio: string,
    lineas: { productoId: string; cantidad: number }[],
  ): Promise<void> {
    for (const linea of lineas) {
      await this.aplicar(tx, {
        productoId: linea.productoId,
        cantidad: linea.cantidad,
        tipo: TipoMovimiento.SALIDA,
        // La venta solo compromete lo liberado para venta: la mercancia sigue
        // en bodega hasta que sale fisicamente, y eso lo registra
        // `registrarEntrega()`. Las devoluciones copian este alcance, asi que
        // cancelar o rechazar en la puerta tampoco toca el fisico.
        afecta: AfectaInventario.APT,
        motivo: MotivoMovimiento.VENTA,
        empleado: 'Venta en línea',
        observaciones: `Pedido ${folio}`,
        pedidoId,
      });
    }
  }

  /**
   * Saca del fisico lo que el cliente se llevo, al entregarse el pedido.
   *
   * Es el segundo momento de la venta en tienda: `registrarVenta()` aparto la
   * mercancia (APT) y aqui sale de verdad de bodega (FISICO), el pedido
   * entero. A domicilio ese momento es recolectar (`registrarSalidaARuta()`),
   * asi que al entregarse ya no queda nada que sacar; solo el pedido que subio
   * al camion antes de que existiera la salida a ruta lo saca aqui, y entonces
   * llega lo que el cliente acepto.
   *
   * Como las devoluciones, se deduce de **lo que de verdad paso**: solo sale
   * del fisico lo que se aparto con una VENTA de solo APT y no ha salido aun,
   * ni con una ENTREGA ni a ruta. Asi un pedido hecho con el control apagado
   * —sin VENTA— no descuenta nada, y uno de antes de separar los dos momentos
   * —que vendio con AMBOS y ya bajo el fisico— tampoco lo baja dos veces.
   *
   * Devuelve cuantas piezas salieron.
   */
  async registrarEntrega(
    tx: Prisma.TransactionClient,
    pedidoId: string,
    folio: string,
    lineas: { productoId: string; cantidad: number }[],
    quien: { usuarioId: string | null; usuarioNombre: string },
  ): Promise<number> {
    // Con las salidas a ruta: sin ellas un pedido recolectado bajaria el
    // fisico otra vez en la puerta del cliente.
    const movimientos = await InventarioService.movimientosDeRuta(tx, pedidoId);

    let piezas = 0;
    for (const salida of salidasAlEntregar(movimientos, lineas)) {
      await this.aplicar(tx, {
        productoId: salida.productoId,
        cantidad: salida.cantidad,
        tipo: TipoMovimiento.SALIDA,
        afecta: AfectaInventario.FISICO,
        motivo: MotivoMovimiento.ENTREGA,
        empleado: quien.usuarioNombre,
        observaciones: `Entrega del pedido ${folio}`,
        usuarioId: quien.usuarioId,
        usuarioNombre: quien.usuarioNombre,
        pedidoId,
      });
      piezas += salida.cantidad;
    }
    return piezas;
  }

  /**
   * Regresa a bodega lo que un pedido se llevo, al cancelarlo.
   *
   * No se reconstruye desde las lineas del pedido sino desde **lo que de
   * verdad salio**: sus movimientos de VENTA. Un pedido hecho con el control
   * de inventario apagado no tiene ninguno, y entonces no hay nada que
   * devolver; sumar sus lineas "por si acaso" inflaria el saldo con mercancia
   * que nunca se descontó.
   *
   * Devuelve cuantas piezas volvieron, para el mensaje de quien cancela.
   */
  async devolverPedido(
    tx: Prisma.TransactionClient,
    pedidoId: string,
    folio: string,
    quien: { usuarioId: string | null; usuarioNombre: string },
  ): Promise<number> {
    const ventas = await tx.movimientoInventario.findMany({
      where: { pedidoId, motivo: MotivoMovimiento.VENTA, tipo: TipoMovimiento.SALIDA },
      select: { productoId: true, cantidad: true, afecta: true },
    });

    let piezas = 0;
    for (const venta of ventas) {
      await this.aplicar(tx, {
        productoId: venta.productoId,
        cantidad: venta.cantidad,
        tipo: TipoMovimiento.ENTRADA,
        // Se deshace exactamente lo que se hizo, con el mismo alcance.
        afecta: venta.afecta,
        motivo: MotivoMovimiento.DEVOLUCION,
        empleado: quien.usuarioNombre,
        observaciones: `Cancelación del pedido ${folio}`,
        usuarioId: quien.usuarioId,
        usuarioNombre: quien.usuarioNombre,
        pedidoId,
      });
      piezas += venta.cantidad;
    }
    return piezas;
  }

  /**
   * Libera para venta lo que el cliente rechazo en la puerta, al cerrar el corte.
   *
   * Solo aplica a pedidos ENTREGADOS: lo rechazado ya no es de nadie y vuelve
   * a estar disponible. Un pedido que no se entrego regresa a "Listo para
   * entrega" y sigue siendo del cliente, asi que conserva su apartado.
   *
   * A diferencia de `devolverPedido()`, aqui la devolucion es **parcial**: el
   * cliente pudo quedarse con parte del renglon. Por eso las cantidades llegan
   * contadas desde la carga del repartidor en vez de deducirse del pedido.
   *
   * Lo que si se conserva es el principio: nunca entra mas de lo que salio. Se
   * comprueba contra los movimientos de VENTA del pedido, asi que un pedido
   * hecho con el control de inventario apagado —que no tiene ninguno— no
   * devuelve nada, y devolver dos veces el mismo renglon tampoco infla el
   * saldo.
   *
   * Devuelve cuantas piezas volvieron, para el resumen del corte.
   */
  async devolverDeRuta(
    tx: Prisma.TransactionClient,
    pedidoId: string,
    folio: string,
    lineas: { productoId: string; cantidad: number }[],
    quien: { usuarioId: string | null; usuarioNombre: string },
  ): Promise<number> {
    const movimientos = await tx.movimientoInventario.findMany({
      where: { pedidoId, motivo: { in: [MotivoMovimiento.VENTA, MotivoMovimiento.DEVOLUCION] } },
      select: { productoId: true, cantidad: true, tipo: true, afecta: true, motivo: true },
    });

    let piezas = 0;
    for (const devolucion of devolucionesDeRuta(movimientos, lineas)) {
      await this.aplicar(tx, {
        productoId: devolucion.productoId,
        cantidad: devolucion.cantidad,
        tipo: TipoMovimiento.ENTRADA,
        // Se deshace con el mismo alcance con el que se hizo la venta.
        afecta: devolucion.afecta,
        motivo: MotivoMovimiento.DEVOLUCION,
        empleado: quien.usuarioNombre,
        observaciones: `Rechazado en la entrega del pedido ${folio}`,
        usuarioId: quien.usuarioId,
        usuarioNombre: quien.usuarioNombre,
        pedidoId,
      });
      piezas += devolucion.cantidad;
    }
    return piezas;
  }

  // ----------------------------------------------------------------
  // En ruta
  // ----------------------------------------------------------------

  /**
   * Saca del fisico lo que sube al camion, al recolectar un pedido.
   *
   * Es el segundo momento de la venta a domicilio: `registrarVenta()` aparto
   * la mercancia (APT) y aqui deja el estante (FISICO). Desde este instante lo
   * cuenta `inventarioEnRuta`, que lleva `subirARuta()` por su lado.
   *
   * Como las demas cuentas del pedido, se deduce de **lo que de verdad paso**:
   * solo sale lo apartado con una VENTA de solo APT que sigue en bodega. Un
   * pedido hecho con el control apagado —sin VENTA— no descuenta nada.
   *
   * Si el fisico no alcanza, `aplicar()` lanza y la recoleccion entera se
   * deshace: no puede subir al camion lo que no esta en el estante.
   *
   * Devuelve cuantas piezas salieron.
   */
  async registrarSalidaARuta(
    tx: Prisma.TransactionClient,
    pedidoId: string,
    folio: string,
    lineas: LineaAMover[],
    quien: { usuarioId: string | null; usuarioNombre: string },
  ): Promise<number> {
    const movimientos = await InventarioService.movimientosDeRuta(tx, pedidoId);

    let piezas = 0;
    for (const salida of salidasARuta(movimientos, lineas)) {
      await this.aplicar(tx, {
        productoId: salida.productoId,
        cantidad: salida.cantidad,
        tipo: TipoMovimiento.SALIDA,
        afecta: AfectaInventario.FISICO,
        motivo: MotivoMovimiento.RUTA,
        empleado: quien.usuarioNombre,
        observaciones: `Sale a ruta el pedido ${folio}`,
        usuarioId: quien.usuarioId,
        usuarioNombre: quien.usuarioNombre,
        pedidoId,
      });
      piezas += salida.cantidad;
    }
    return piezas;
  }

  /**
   * Devuelve al fisico lo que baja del camion: el pedido que se quita de la
   * entrega antes de salir y lo que el corte descarga.
   *
   * Solo mueve el FISICO. Lo que un cliente rechazo se libera para venta
   * aparte, con `devolverDeRuta()`; el pedido que regresa entero sigue siendo
   * de su cliente y conserva su apartado.
   *
   * Nunca entra mas de lo que subio: el tope es lo que el pedido tiene fuera
   * por RUTA. Uno recolectado con el control apagado, o antes de que existiera
   * RUTA, no devuelve nada, y descargar dos veces tampoco infla el saldo.
   *
   * Devuelve cuantas piezas volvieron.
   */
  async registrarRegresoDeRuta(
    tx: Prisma.TransactionClient,
    pedidoId: string,
    folio: string,
    lineas: LineaAMover[],
    quien: { usuarioId: string | null; usuarioNombre: string },
  ): Promise<number> {
    const movimientos = await InventarioService.movimientosDeRuta(tx, pedidoId);

    let piezas = 0;
    for (const regreso of regresosDeRuta(movimientos, lineas)) {
      await this.aplicar(tx, {
        productoId: regreso.productoId,
        cantidad: regreso.cantidad,
        tipo: TipoMovimiento.ENTRADA,
        afecta: AfectaInventario.FISICO,
        motivo: MotivoMovimiento.RUTA,
        empleado: quien.usuarioNombre,
        observaciones: `Regresa de ruta el pedido ${folio}`,
        usuarioId: quien.usuarioId,
        usuarioNombre: quien.usuarioNombre,
        pedidoId,
      });
      piezas += regreso.cantidad;
    }
    return piezas;
  }

  // ----------------------------------------------------------------
  // Transferencias con tiendas
  // ----------------------------------------------------------------

  /**
   * Aparta en bodega lo que se va a mandar a una tienda, al crear la
   * transferencia.
   *
   * Es la misma logica que el pedido en ruta: aqui solo baja lo liberado para
   * venta (APT) —la mercancia ya tiene destino y no puede venderse en linea—,
   * y el fisico no se mueve hasta que la tienda la acepta.
   *
   * A diferencia de la venta, no mira `controlInventario`: es un movimiento de
   * bodega capturado por una persona, igual que los de la ventana Movimientos,
   * y no se puede mandar a una tienda lo que no hay.
   */
  async apartarTransferencia(
    tx: Prisma.TransactionClient,
    transferencia: MovimientoDeTransferencia,
    lineas: LineaAMover[],
  ): Promise<void> {
    await this.moverTransferencia(tx, transferencia, lineas, {
      tipo: TipoMovimiento.SALIDA,
      afecta: AfectaInventario.APT,
      observaciones: `Transferencia ${transferencia.folio} a ${transferencia.tienda}`,
    });
  }

  /**
   * Saca del fisico lo que la tienda acepta: el "recolectar" de la
   * transferencia. Si el fisico no alcanza, `aplicar()` lanza y la aceptacion
   * entera se deshace.
   */
  async sacarTransferencia(
    tx: Prisma.TransactionClient,
    transferencia: MovimientoDeTransferencia,
    lineas: LineaAMover[],
  ): Promise<void> {
    await this.moverTransferencia(tx, transferencia, lineas, {
      tipo: TipoMovimiento.SALIDA,
      afecta: AfectaInventario.FISICO,
      observaciones: `${transferencia.tienda} aceptó la transferencia ${transferencia.folio}`,
    });
  }

  /**
   * Mete a bodega lo que una tienda regresa, al aceptar bodega la
   * transferencia. Entra a los dos saldos (AMBOS): vuelve al estante y queda
   * otra vez a la venta, como una compra que llega.
   */
  async recibirTransferencia(
    tx: Prisma.TransactionClient,
    transferencia: MovimientoDeTransferencia,
    lineas: LineaAMover[],
  ): Promise<void> {
    await this.moverTransferencia(tx, transferencia, lineas, {
      tipo: TipoMovimiento.ENTRADA,
      afecta: AfectaInventario.AMBOS,
      observaciones: `Bodega aceptó la transferencia ${transferencia.folio} de ${transferencia.tienda}`,
    });
  }

  /** Libera lo apartado de una transferencia que se cancela antes de aceptarse. */
  async liberarTransferencia(
    tx: Prisma.TransactionClient,
    transferencia: MovimientoDeTransferencia,
    lineas: LineaAMover[],
  ): Promise<void> {
    await this.moverTransferencia(tx, transferencia, lineas, {
      tipo: TipoMovimiento.ENTRADA,
      afecta: AfectaInventario.APT,
      observaciones: `Cancelación de la transferencia ${transferencia.folio}`,
    });
  }

  private async moverTransferencia(
    tx: Prisma.TransactionClient,
    transferencia: MovimientoDeTransferencia,
    lineas: LineaAMover[],
    como: { tipo: TipoMovimiento; afecta: AfectaInventario; observaciones: string },
  ): Promise<void> {
    for (const linea of lineas) {
      await this.aplicar(tx, {
        productoId: linea.productoId,
        cantidad: linea.cantidad,
        tipo: como.tipo,
        afecta: como.afecta,
        motivo: MotivoMovimiento.TRANSFERENCIA,
        empleado: transferencia.empleado,
        observaciones: como.observaciones,
        usuarioId: transferencia.usuarioId,
        usuarioNombre: transferencia.usuarioNombre,
        transferenciaId: transferencia.id,
      });
    }
  }

  /** Los movimientos del pedido que deciden que hay en el estante y que en el camion. */
  private static movimientosDeRuta(tx: Prisma.TransactionClient, pedidoId: string) {
    return tx.movimientoInventario.findMany({
      where: {
        pedidoId,
        motivo: { in: [MotivoMovimiento.VENTA, MotivoMovimiento.ENTREGA, MotivoMovimiento.RUTA] },
      },
      select: { productoId: true, cantidad: true, tipo: true, afecta: true, motivo: true },
    });
  }

  /**
   * Suma al saldo en ruta lo que sube al camion, al recolectar un pedido.
   *
   * A diferencia de los otros dos saldos, este no pasa por `aplicar()` ni deja
   * renglon en la bitacora: no es un movimiento de bodega —el fisico no cambia
   * hasta que el pedido se entrega— y su historial ya esta escrito, renglon
   * por renglon, en `carga_repartidor`.
   *
   * Tampoco mira `controlInventario`: cuenta lo que va en los camiones, y eso
   * se sabe aunque nadie haya capturado todavia la existencia de bodega. Si
   * dependiera del interruptor, encenderlo o apagarlo con un camion en la
   * calle dejaria el saldo descuadrado.
   */
  async subirARuta(tx: Prisma.TransactionClient, lineas: LineaAMover[]): Promise<void> {
    await InventarioService.moverEnRuta(tx, lineas, 1);
  }

  /**
   * Resta del saldo en ruta lo que deja de ir en el camion: lo que el cliente
   * se quedo, el pedido que se quita antes de salir y lo que el corte descarga.
   */
  async bajarDeRuta(tx: Prisma.TransactionClient, lineas: LineaAMover[]): Promise<void> {
    await InventarioService.moverEnRuta(tx, lineas, -1);
  }

  /**
   * Suma o resta, nunca pisa: igual que los otros saldos, y por lo mismo.
   *
   * El `GREATEST` es la unica diferencia con `aplicar()`: alla una salida sin
   * saldo se rechaza, aqui se queda en cero. Este saldo es informativo, y un
   * descuadre suyo no puede ser lo que impida cerrar una entrega en la puerta
   * del cliente.
   */
  private static async moverEnRuta(
    tx: Prisma.TransactionClient,
    lineas: LineaAMover[],
    signo: 1 | -1,
  ): Promise<void> {
    // Un producto que viene en varios renglones se mueve en un solo UPDATE.
    const porProducto = new Map<string, number>();
    for (const l of lineas) {
      if (l.cantidad <= 0) continue;
      porProducto.set(l.productoId, (porProducto.get(l.productoId) ?? 0) + l.cantidad);
    }
    for (const [productoId, cantidad] of porProducto) {
      await tx.$executeRaw`
        UPDATE productos
        SET "inventarioEnRuta" = GREATEST("inventarioEnRuta" + ${signo * cantidad}, 0)
        WHERE id = ${productoId}
      `;
    }
  }

  /**
   * Aplica **un** movimiento y deja su renglon. Es el unico sitio donde
   * cambian `inventario` y `aptInventario` (`inventarioEnRuta` va por
   * `moverEnRuta()`).
   *
   * La condicion de saldo viaja dentro del `WHERE` del propio `UPDATE`, no en
   * un `SELECT` previo: Postgres serializa los UPDATE sobre la misma fila, asi
   * que dos salidas simultaneas del mismo producto no pueden dejar el saldo en
   * negativo. Si la fila no cumplia la condicion no se actualizo ninguna
   * (`P2025`), y eso significa que no alcanzaba.
   */
  private async aplicar(
    tx: Prisma.TransactionClient,
    a: Aplicacion,
  ): Promise<MovimientoConProducto> {
    const producto = await tx.producto.findFirst({
      where: { id: a.productoId, ...EN_CATALOGO },
      select: { id: true, nombre: true, inventario: true, aptInventario: true },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado');

    const signo = a.tipo === TipoMovimiento.SALIDA ? -1 : 1;
    const deltaFisico = a.afecta === AfectaInventario.APT ? 0 : signo * a.cantidad;
    const deltaApt = a.afecta === AfectaInventario.FISICO ? 0 : signo * a.cantidad;

    // Solo las salidas necesitan guardia: una entrada nunca deja negativo.
    // El tipo se acota a los dos saldos a proposito: un `ProductoWhereInput`
    // entero traeria tambien `id`, y al mezclarlo con el de abajo `update`
    // dejaria de ver una clave unica.
    const guardia: { inventario?: Prisma.IntFilter; aptInventario?: Prisma.IntFilter } = {};
    if (deltaFisico < 0) guardia.inventario = { gte: -deltaFisico };
    if (deltaApt < 0) guardia.aptInventario = { gte: -deltaApt };

    let actualizado: { inventario: number; aptInventario: number; agotado: boolean };
    try {
      actualizado = await tx.producto.update({
        where: { id: a.productoId, ...guardia },
        data: {
          ...(deltaFisico !== 0 && { inventario: { increment: deltaFisico } }),
          ...(deltaApt !== 0 && { aptInventario: { increment: deltaApt } }),
        },
        select: { inventario: true, aptInventario: true, agotado: true },
      });
    } catch (fallo) {
      if (fallo instanceof Prisma.PrismaClientKnownRequestError && fallo.code === 'P2025') {
        throw new ConflictException(
          `Saldo insuficiente de ${producto.nombre}: se quieren sacar ${a.cantidad} ` +
            `y hay ${producto.inventario} en físico / ${producto.aptInventario} apartados para venta.`,
        );
      }
      throw fallo;
    }

    // El "antes" no se consulta: se deduce de lo que acabamos de mover. Un
    // SELECT previo podria leer un saldo que otra transaccion ya cambio, y la
    // bitacora congelaria un numero que nunca fue cierto.
    const fisicoDespues = actualizado.inventario;
    const aptDespues = actualizado.aptInventario;

    await this.sincronizarAgotado(tx, a.productoId, actualizado.agotado, aptDespues, deltaApt);

    return tx.movimientoInventario.create({
      data: {
        productoId: a.productoId,
        tipo: a.tipo,
        afecta: a.afecta,
        motivo: a.motivo,
        cantidad: a.cantidad,
        empleado: a.empleado,
        observaciones: a.observaciones ?? null,
        usuarioId: a.usuarioId ?? null,
        usuarioNombre: a.usuarioNombre ?? null,
        pedidoId: a.pedidoId ?? null,
        transferenciaId: a.transferenciaId ?? null,
        fisicoAntes: fisicoDespues - deltaFisico,
        fisicoDespues,
        aptAntes: aptDespues - deltaApt,
        aptDespues,
      },
      include: { producto: { select: { nombre: true } } },
    });
  }

  /**
   * Enciende y apaga el interruptor de agotado siguiendo al saldo de venta.
   *
   * Quedarse sin existencia es la razon mas comun de agotarse, y esperar a que
   * alguien lo marque a mano es esperar a vender lo que no hay. Solo se toca
   * cuando el movimiento cambio el saldo de venta: una entrada a cuarentena
   * —que no libera nada— deja el interruptor como estaba, igual que el marcado
   * manual, que sigue valiendo hasta el siguiente movimiento que si mueva ese
   * saldo.
   */
  private async sincronizarAgotado(
    tx: Prisma.TransactionClient,
    productoId: string,
    agotadoActual: boolean,
    aptDespues: number,
    deltaApt: number,
  ): Promise<void> {
    if (deltaApt === 0) return;
    const agotado = aptDespues === 0;
    if (agotado === agotadoActual) return;
    await tx.producto.update({ where: { id: productoId }, data: { agotado } });
  }

  // ----------------------------------------------------------------
  // Mapeo
  // ----------------------------------------------------------------

  private static aSaldo(p: ProductoConCategoria): SaldoProductoDto {
    return {
      id: p.id,
      nombre: p.nombre,
      categoria: p.categoria.nombre,
      unidad: p.unidad,
      inventario: p.inventario,
      aptInventario: p.aptInventario,
      inventarioEnRuta: p.inventarioEnRuta,
      diferencia: p.inventario - p.aptInventario,
      agotado: p.agotado,
    };
  }

  private static aDto(m: MovimientoConProducto): MovimientoDto {
    return {
      id: m.id,
      productoId: m.productoId,
      producto: m.producto.nombre,
      tipo: m.tipo,
      afecta: m.afecta,
      motivo: m.motivo,
      cantidad: m.cantidad,
      empleado: m.empleado,
      observaciones: m.observaciones,
      usuarioNombre: m.usuarioNombre,
      pedidoId: m.pedidoId,
      fisicoAntes: m.fisicoAntes,
      fisicoDespues: m.fisicoDespues,
      aptAntes: m.aptAntes,
      aptDespues: m.aptDespues,
      creadoEn: m.creadoEn.toISOString(),
    };
  }

  private static hayRepetidos(ids: string[]): boolean {
    return new Set(ids).size !== ids.length;
  }
}
