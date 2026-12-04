import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  EstadoPago,
  EstadoPedido,
  EstadoTransferencia,
  MetodoEntrega,
  Prisma,
  RolUsuario,
  Tienda,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { LineaAMover } from '../inventario/salidas-del-pedido';
import { GuardarTiendaDto } from './dto/tienda.dto';
import { HorarioSemanal, leerHorario } from '../configuracion/horario';
import { libreParaEntregar, repartirEntrega } from './venta-sin-inventario';

/**
 * Una fila del inventario de una tienda.
 *
 * `cantidad` es lo que hay en el anaquel y `disponible` lo que todavia se
 * puede prometer (ATP): la diferencia son pedidos confirmados sin entregar.
 * Van los tres numeros porque con solo la existencia el gerente veia piezas
 * de sobra, no resurtia, y la Tienda las ofrecia agotadas.
 */
export interface ExistenciaTiendaDto {
  productoId: string;
  nombre: string;
  categoria: string;
  unidad: string;
  cantidad: number;
  /**
   * Piezas de pedidos sin entregar (mostrador y app por recoger) de esta tienda
   * y las que van saliendo en transferencias que el destino no ha aceptado.
   */
  comprometido: number;
  /** Existencia menos comprometido, sin bajar de cero. Lo que se ofrece a la venta. */
  disponible: number;
  /**
   * Interruptor de esta tienda (`inventario_tienda.deshabilitado`). Apagado, el
   * producto sale agotado aqui aunque haya disponible; las demas tiendas no se
   * enteran.
   */
  habilitado: boolean;
}

/** Un producto del que la tienda no tiene lo que se le pide. */
export interface FaltanteEnTienda {
  productoId: string;
  nombre: string;
  pedido: number;
  /** Lo que queda libre: lo que hay menos lo ya prometido en pedidos sin entregar. */
  disponible: number;
  /** La tienda lo deshabilito: tenga lo que tenga, no lo vende. */
  deshabilitado: boolean;
}

/** Lo que el cliente necesita de una tienda para elegir donde recoge. */
export interface TiendaParaRecogerDto {
  id: string;
  nombre: string;
  direccion: string;
  /** Para enseñarlo al elegir tienda. `null` si no se ha capturado. */
  horario: HorarioSemanal | null;
}

/**
 * Donde se recoge un pedido de la app. `tienda` en `null` y sin error es que
 * el negocio no tiene tiendas activas: el pedido lo surte bodega, como antes
 * de que hubiera tiendas.
 */
export interface RecogidaResuelta {
  tienda: Tienda | null;
  error: { codigo: 'TIENDA_REQUERIDA' | 'TIENDA_NO_DISPONIBLE'; mensaje: string } | null;
}

/**
 * Las tiendas y lo que hay en cada una.
 *
 * El inventario de una tienda es al punto de venta lo que el camion es a la
 * ruta: sube cuando la tienda acepta una transferencia y baja cuando entrega
 * un pedido. Como los saldos de bodega, nadie lo pisa: se suma o se resta.
 */
@Injectable()
export class TiendasService {
  constructor(private readonly prisma: PrismaService) {}

  // ----------------------------------------------------------------
  // Catalogo de tiendas
  // ----------------------------------------------------------------

  /** Todas, tambien las apagadas: es la lista de Configuracion. */
  listar(): Promise<Tienda[]> {
    return this.prisma.tienda.findMany({ orderBy: { nombre: 'asc' } });
  }

  /** Las que se pueden elegir como destino o abrir en el punto de venta. */
  activas(): Promise<Tienda[]> {
    return this.prisma.tienda.findMany({ where: { activa: true }, orderBy: { nombre: 'asc' } });
  }

  /**
   * Las que el punto de venta le ofrece a quien entra. El cajero (PDV) con
   * tienda asignada solo tiene esa: abrir caja en otra seria cobrar en una
   * tienda que no es la suya. Si no tiene ninguna asignada ve todas, para que
   * una cuenta a medio configurar no se quede sin poder trabajar.
   */
  async activasPara(usuario: UsuarioAutenticado): Promise<Tienda[]> {
    if (usuario.rol === RolUsuario.PDV) {
      const ficha = await this.prisma.usuario.findUnique({
        where: { id: usuario.sub },
        select: { tiendaId: true },
      });
      if (ficha?.tiendaId) {
        return this.prisma.tienda.findMany({ where: { id: ficha.tiendaId, activa: true } });
      }
    }
    return this.activas();
  }

  /** Las tiendas entre las que el cliente elige al pedir «Recoger en tienda». */
  async paraRecoger(): Promise<TiendaParaRecogerDto[]> {
    const tiendas = await this.activas();
    return tiendas.map((t) => ({
      id: t.id,
      nombre: t.nombre,
      direccion: t.direccion,
      horario: leerHorario(t.horario),
    }));
  }

  /**
   * La tienda donde se recoge un pedido de la app, o por que no vale la que
   * mando el carrito. No lanza: la previsualizacion lo ensena como aviso y el
   * checkout lo convierte en su 409.
   *
   * Habiendo tiendas activas hay que elegir una: sin ella nadie sabria donde
   * preparar el pedido.
   */
  async resolverRecogida(tiendaId: string | undefined): Promise<RecogidaResuelta> {
    if (!tiendaId) {
      const hay = await this.prisma.tienda.count({ where: { activa: true } });
      return hay === 0
        ? { tienda: null, error: null }
        : {
            tienda: null,
            error: {
              codigo: 'TIENDA_REQUERIDA',
              mensaje: 'Elige en qué tienda recoges tu pedido.',
            },
          };
    }
    const tienda = await this.prisma.tienda.findUnique({ where: { id: tiendaId } });
    if (!tienda?.activa) {
      return {
        tienda: null,
        error: {
          codigo: 'TIENDA_NO_DISPONIBLE',
          mensaje: 'Esa tienda ya no está disponible para recoger: elige otra.',
        },
      };
    }
    return { tienda, error: null };
  }

  /**
   * La tienda, si existe y sigue activa. Una apagada no vende: quien la tenia
   * recordada en el navegador vuelve a ver la bodega hasta que elija otra.
   */
  async activa(id: string | undefined): Promise<Tienda | null> {
    if (!id) return null;
    const tienda = await this.prisma.tienda.findUnique({ where: { id } });
    return tienda?.activa ? tienda : null;
  }

  async crear(dto: GuardarTiendaDto): Promise<Tienda> {
    await this.exigirNombreLibre(dto.nombre);
    return this.prisma.tienda.create({ data: TiendasService.datos(dto) });
  }

  /**
   * No se apaga una tienda con pedidos de la app por recoger (409
   * `TIENDA_CON_PEDIDOS`): apagada ya no se abre en el punto de venta, y esos
   * pedidos tampoco salen en Operaciones, asi que nadie podria entregarlos.
   */
  async actualizar(id: string, dto: GuardarTiendaDto): Promise<Tienda> {
    const tienda = await this.exigir(id);
    await this.exigirNombreLibre(dto.nombre, id);
    if (tienda.activa && dto.activa === false) {
      const porRecoger = await this.prisma.pedido.count({
        where: {
          tiendaId: id,
          estado: { not: EstadoPedido.ENTREGADO },
          estadoPago: { not: EstadoPago.CANCELADO },
        },
      });
      if (porRecoger > 0) {
        throw new ConflictException({
          statusCode: 409,
          code: 'TIENDA_CON_PEDIDOS',
          message: `La tienda tiene ${porRecoger} pedido(s) por recoger: entrégalos o pide a Finanzas que los cancele antes de desactivarla.`,
        });
      }
    }
    return this.prisma.tienda.update({ where: { id }, data: TiendasService.datos(dto) });
  }

  async exigir(id: string): Promise<Tienda> {
    const tienda = await this.prisma.tienda.findUnique({ where: { id } });
    if (!tienda) throw new NotFoundException('Tienda no encontrada');
    return tienda;
  }

  // ----------------------------------------------------------------
  // Inventario de la tienda
  // ----------------------------------------------------------------

  /**
   * Lo que hay en la tienda. Salen tambien los productos que se quedaron en
   * cero: que algo se acabo es justo lo que la tienda necesita ver.
   */
  async inventario(tiendaId: string): Promise<ExistenciaTiendaDto[]> {
    await this.exigir(tiendaId);
    const [existencias, prometido] = await Promise.all([
      this.prisma.inventarioTienda.findMany({
        where: { tiendaId, producto: { eliminadoEn: null } },
        include: { producto: { include: { categoria: { select: { nombre: true } } } } },
        orderBy: [{ producto: { categoria: { nombre: 'asc' } } }, { producto: { nombre: 'asc' } }],
      }),
      this.prometido(tiendaId),
    ]);
    return existencias.map((e) => {
      const comprometido = prometido.get(e.productoId) ?? 0;
      return {
        productoId: e.productoId,
        nombre: e.producto.nombre,
        categoria: e.producto.categoria.nombre,
        unidad: e.producto.unidad,
        cantidad: e.cantidad,
        comprometido,
        disponible: Math.max(e.cantidad - comprometido, 0),
        habilitado: !e.deshabilitado,
      };
    });
  }

  /**
   * Interruptor de PDV -> Inventario: la tienda enciende o pone agotado uno de
   * sus productos sin tocar a las demas ni a bodega. Solo hay interruptor para
   * lo que la tienda ya tiene en su inventario: lo que nunca le llego ya sale
   * agotado por no tener piezas.
   *
   * El cajero con tienda asignada solo cambia los de la suya, por lo mismo
   * que solo abre caja en ella (`activasPara`).
   */
  async cambiarHabilitado(
    tiendaId: string,
    productoId: string,
    habilitado: boolean,
    usuario: UsuarioAutenticado,
  ): Promise<ExistenciaTiendaDto> {
    await this.exigirPropia(usuario, tiendaId);
    const { count } = await this.prisma.inventarioTienda.updateMany({
      where: { tiendaId, productoId, producto: { eliminadoEn: null } },
      data: { deshabilitado: !habilitado },
    });
    if (count === 0)
      throw new NotFoundException('La tienda no tiene ese producto en su inventario');
    const fila = (await this.inventario(tiendaId)).find((e) => e.productoId === productoId);
    if (!fila) throw new NotFoundException('La tienda no tiene ese producto en su inventario');
    return fila;
  }

  /**
   * Que quien entra puede trabajar en esa tienda (`activasPara`): el cajero
   * con tienda asignada solo en la suya. Lo que no es suyo se responde como
   * inexistente, igual que una tienda apagada.
   */
  async exigirPropia(usuario: UsuarioAutenticado, tiendaId: string): Promise<Tienda> {
    const tienda = (await this.activasPara(usuario)).find((t) => t.id === tiendaId);
    if (!tienda) throw new NotFoundException('Tienda no encontrada');
    return tienda;
  }

  /**
   * Los productos que la tienda deshabilito, de entre `ids`. Lo usa el carrito
   * para marcarlos agotados al recoger aqui, en lugar del `agotado` global.
   */
  async deshabilitados(tiendaId: string, ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const filas = await this.prisma.inventarioTienda.findMany({
      where: { tiendaId, productoId: { in: ids }, deshabilitado: true },
      select: { productoId: true },
    });
    return new Set(filas.map((f) => f.productoId));
  }

  /** Suma al inventario de la tienda lo que acaba de aceptar. */
  async entrar(
    tx: Prisma.TransactionClient,
    tiendaId: string,
    lineas: LineaAMover[],
  ): Promise<void> {
    for (const linea of lineas) {
      await tx.inventarioTienda.upsert({
        where: { tiendaId_productoId: { tiendaId, productoId: linea.productoId } },
        create: { tiendaId, productoId: linea.productoId, cantidad: linea.cantidad },
        update: { cantidad: { increment: linea.cantidad } },
      });
    }
  }

  /**
   * Resta del inventario de la tienda lo que se entrega a un cliente.
   *
   * Lo llama el punto de venta dentro de la transaccion que da por entregado
   * un pedido: el que se capturo en mostrador o el de la app que se recoge en
   * esa tienda. La condicion de saldo viaja en el `WHERE` del
   * propio `UPDATE`, igual que en bodega, asi que dos entregas simultaneas no
   * pueden dejar el saldo en negativo.
   *
   * `estricto` es el interruptor `controlInventario`: encendido, no se entrega
   * lo que la tienda no tiene. Apagado se resta hasta donde haya y la venta
   * sigue, por lo mismo que en bodega: nadie deja de vender por un saldo que
   * todavia no se ha capturado.
   *
   * Lo que la tienda debe de ventas sin inventario ya esta restado del saldo
   * pero sigue en el anaquel hasta que llegue lo que falta: cuenta como
   * existencia (`deuda`). Sin deudas, todo es como siempre.
   */
  async salir(
    tx: Prisma.TransactionClient,
    tiendaId: string,
    lineas: LineaAMover[],
    estricto: boolean,
  ): Promise<void> {
    const deudas = await this.deuda(
      tiendaId,
      lineas.map((l) => l.productoId),
      tx,
    );
    for (const linea of lineas) {
      if (linea.cantidad <= 0) continue;
      const deuda = deudas.get(linea.productoId) ?? 0;
      if (!estricto) {
        // Hasta donde haya: el piso es lo que se debe, no el cero.
        await tx.$executeRaw`
          UPDATE inventario_tienda
          SET cantidad = GREATEST(cantidad - ${linea.cantidad}, LEAST(cantidad, ${-deuda})),
              "actualizadoEn" = now()
          WHERE "tiendaId" = ${tiendaId} AND "productoId" = ${linea.productoId}
        `;
        continue;
      }
      const { count } = await tx.inventarioTienda.updateMany({
        where: {
          tiendaId,
          productoId: linea.productoId,
          cantidad: { gte: linea.cantidad - deuda },
        },
        data: { cantidad: { decrement: linea.cantidad } },
      });
      if (count === 0) {
        const producto = await tx.producto.findUnique({
          where: { id: linea.productoId },
          select: { nombre: true },
        });
        throw new ConflictException({
          statusCode: 409,
          code: 'SIN_EXISTENCIA_EN_TIENDA',
          message: `La tienda no tiene ${linea.cantidad} de ${producto?.nombre ?? 'ese producto'}.`,
        });
      }
    }
  }

  /**
   * La salida de un pedido vendido sin inventario: se resta todo lo vendido
   * aunque el saldo quede negativo, y devuelve lo que no habia para el, que es
   * lo que la tienda le queda debiendo al cliente (`repartirEntrega`).
   *
   * Lo que hay para el se cuenta igual que al vendérselo (`libreParaEntregar`):
   * las piezas prometidas a otros pedidos sin entregar no se le dan, asi que
   * se debe lo que la caja aviso y esos pedidos se siguen pudiendo entregar.
   *
   * Cada fila se bloquea antes de leerla: dos entregas a la vez no pueden
   * contar las mismas piezas como entregadas.
   */
  async salirSinTope(
    tx: Prisma.TransactionClient,
    tiendaId: string,
    lineas: LineaAMover[],
  ): Promise<LineaAMover[]> {
    const porProducto = new Map<string, number>();
    for (const l of lineas) {
      if (l.cantidad <= 0) continue;
      porProducto.set(l.productoId, (porProducto.get(l.productoId) ?? 0) + l.cantidad);
    }
    const ids = [...porProducto.keys()];
    if (ids.length === 0) return [];
    await tx.$queryRaw`
      SELECT 1 FROM inventario_tienda
      WHERE "tiendaId" = ${tiendaId} AND "productoId" IN (${Prisma.join(ids)})
      FOR UPDATE
    `;
    const [saldos, prometido, deudas] = await Promise.all([
      tx.inventarioTienda.findMany({
        where: { tiendaId, productoId: { in: ids } },
        select: { productoId: true, cantidad: true },
      }),
      this.prometido(tiendaId, ids, tx),
      this.deuda(tiendaId, ids, tx),
    ]);
    const saldoDe = new Map(saldos.map((s) => [s.productoId, s.cantidad]));

    const pendientes: LineaAMover[] = [];
    for (const [productoId, cantidad] of porProducto) {
      const libre = libreParaEntregar({
        saldo: saldoDe.get(productoId) ?? 0,
        deuda: deudas.get(productoId) ?? 0,
        prometido: prometido.get(productoId) ?? 0,
        propias: cantidad,
      });
      const reparto = repartirEntrega(cantidad, libre);
      await tx.inventarioTienda.upsert({
        where: { tiendaId_productoId: { tiendaId, productoId } },
        create: { tiendaId, productoId, cantidad: -cantidad },
        update: { cantidad: { decrement: cantidad } },
      });
      if (reparto.pendientes > 0) pendientes.push({ productoId, cantidad: reparto.pendientes });
    }
    return pendientes;
  }

  /**
   * Que la tienda ya tiene lo que le debe a un cliente, antes de darselo: 409
   * `SIN_EXISTENCIA_EN_TIENDA` con lo que todavia no llega. No mueve el saldo:
   * esas piezas salieron al venderse.
   *
   * En el anaquel hay saldo mas lo que se debe (`libreParaEntregar`), y lo
   * prometido a pedidos sin entregar es de ellos. Con `controlInventario`
   * apagado no se revisa, como en `salir`: el saldo puede no estar capturado.
   */
  async exigirParaPendientes(
    tx: Prisma.TransactionClient,
    tiendaId: string,
    lineas: (LineaAMover & { nombre: string })[],
    estricto: boolean,
  ): Promise<void> {
    if (!estricto || lineas.length === 0) return;
    const ids = lineas.map((l) => l.productoId);
    await tx.$queryRaw`
      SELECT 1 FROM inventario_tienda
      WHERE "tiendaId" = ${tiendaId} AND "productoId" IN (${Prisma.join(ids)})
      FOR UPDATE
    `;
    const [saldos, prometido, deudas] = await Promise.all([
      tx.inventarioTienda.findMany({
        where: { tiendaId, productoId: { in: ids } },
        select: { productoId: true, cantidad: true },
      }),
      this.prometido(tiendaId, ids, tx),
      this.deuda(tiendaId, ids, tx),
    ]);
    const saldoDe = new Map(saldos.map((s) => [s.productoId, s.cantidad]));
    const faltan = lineas.filter(
      (l) =>
        libreParaEntregar({
          saldo: saldoDe.get(l.productoId) ?? 0,
          deuda: deudas.get(l.productoId) ?? 0,
          prometido: prometido.get(l.productoId) ?? 0,
          propias: 0,
        }) < l.cantidad,
    );
    if (faltan.length > 0) {
      throw new ConflictException({
        statusCode: 409,
        code: 'SIN_EXISTENCIA_EN_TIENDA',
        message:
          'La tienda todavía no tiene lo que se debe de ' +
          faltan.map((l) => `${l.nombre} (${l.cantidad})`).join(', ') +
          ': recíbelo antes de entregarlo.',
      });
    }
  }

  /**
   * Lo que la tienda le debe a sus clientes de ventas sin inventario:
   * `productoId` -> piezas. Ya salio del saldo, que por eso esta negativo, y
   * no ha llegado. Un pedido cancelado ya no debe nada.
   */
  private async deuda(
    tiendaId: string,
    ids: string[],
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const grupos = await db.pedidoPendiente.groupBy({
      by: ['productoId'],
      where: {
        productoId: { in: ids },
        entregadoEn: null,
        pedido: { turno: { tiendaId }, estadoPago: { not: EstadoPago.CANCELADO } },
      },
      _sum: { cantidad: true },
    });
    return new Map(grupos.map((g) => [g.productoId, g._sum.cantidad ?? 0]));
  }

  /**
   * Piezas prometidas de la tienda: `productoId` -> piezas. Las de pedidos sin
   * entregar —los de mostrador de sus turnos y los de la app que se recogen
   * aqui; un cancelado ya no aparta nada— y las que manda en transferencias
   * pendientes: siguen en el anaquel hasta que el destino las acepta, pero ya
   * tienen dueño. Lo comparten `disponibles` (lo que se vende), `inventario`
   * (lo que ve el gerente) y `exigirParaTransferir` para que no diverjan.
   *
   * Un pedido PENDIENTE_ENTREGA no promete nada: al entregarse ya salio entero
   * del saldo, y lo que se debe es lo que lo dejo negativo.
   */
  private async prometido(
    tiendaId: string,
    ids?: string[],
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Map<string, number>> {
    const [enPedidos, enTransferencias] = await Promise.all([
      db.pedidoItem.groupBy({
        by: ['productoId'],
        where: {
          ...(ids && { productoId: { in: ids } }),
          pedido: {
            OR: [{ turno: { tiendaId } }, { tiendaId }],
            metodoEntrega: MetodoEntrega.TIENDA,
            estado: { notIn: [EstadoPedido.ENTREGADO, EstadoPedido.PENDIENTE_ENTREGA] },
            estadoPago: { not: EstadoPago.CANCELADO },
          },
        },
        _sum: { cantidad: true },
      }),
      db.transferenciaItem.groupBy({
        by: ['productoId'],
        where: {
          ...(ids && { productoId: { in: ids } }),
          transferencia: { origenTiendaId: tiendaId, estado: EstadoTransferencia.PENDIENTE },
        },
        _sum: { cantidad: true },
      }),
    ]);
    const prometido = new Map<string, number>();
    for (const p of [...enPedidos, ...enTransferencias]) {
      prometido.set(p.productoId, (prometido.get(p.productoId) ?? 0) + (p._sum.cantidad ?? 0));
    }
    return prometido;
  }

  /**
   * Que la tienda puede mandar esas lineas en una transferencia: a cada
   * producto le alcanza lo que hay menos lo ya prometido. 409
   * `SIN_EXISTENCIA_EN_TIENDA` con todos los que no alcanzan.
   *
   * A diferencia de `faltantes`, no mira el interruptor: un producto que la
   * tienda puso agotado se puede regresar a bodega o mandar a otra tienda.
   *
   * Bloquea antes las filas del anaquel: dos transferencias a la vez no pueden
   * prometer la misma pieza. La segunda espera y ya cuenta la primera.
   */
  async exigirParaTransferir(
    tx: Prisma.TransactionClient,
    tiendaId: string,
    lineas: LineaAMover[],
  ): Promise<void> {
    const ids = lineas.map((l) => l.productoId);
    if (ids.length === 0) return;
    await tx.$queryRaw`
      SELECT 1 FROM inventario_tienda
      WHERE "tiendaId" = ${tiendaId} AND "productoId" IN (${Prisma.join(ids)})
      FOR UPDATE
    `;
    const [existencias, prometido, productos] = await Promise.all([
      tx.inventarioTienda.findMany({
        where: { tiendaId, productoId: { in: ids } },
        select: { productoId: true, cantidad: true },
      }),
      this.prometido(tiendaId, ids, tx),
      tx.producto.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } }),
    ]);
    const hay = new Map(existencias.map((e) => [e.productoId, e.cantidad]));
    const nombres = new Map(productos.map((p) => [p.id, p.nombre]));

    const mensajes: string[] = [];
    for (const l of lineas) {
      const libre = Math.max((hay.get(l.productoId) ?? 0) - (prometido.get(l.productoId) ?? 0), 0);
      if (l.cantidad > libre) {
        const nombre = nombres.get(l.productoId) ?? 'Ese producto';
        mensajes.push(
          libre === 0
            ? `${nombre}: la tienda no tiene piezas libres.`
            : `${nombre}: mandas ${l.cantidad} y la tienda solo tiene ${libre} libres.`,
        );
      }
    }
    if (mensajes.length > 0) {
      throw new ConflictException({
        statusCode: 409,
        code: 'SIN_EXISTENCIA_EN_TIENDA',
        message: mensajes.join(' '),
      });
    }
  }

  /**
   * Lo que la tienda puede vender de cada producto: `productoId` -> piezas.
   * El que no aparece esta en cero. Sin `ids`, todos los que tiene.
   *
   * No mira `controlInventario`: lo que hay en la tienda entro por
   * transferencias aceptadas, asi que es un saldo capturado y no el cero con
   * el que nace la bodega.
   *
   * El saldo baja hasta la entrega, asi que a lo que hay se le quita lo que
   * ya esta prometido en pedidos sin entregar —los de mostrador de sus turnos
   * y los de la app que se recogen aqui—: si no, dos pedidos confirmarian la
   * misma pieza y el segundo chocaria al entregarse.
   *
   * `liberadas` son las piezas de un pedido del mostrador que se esta
   * corrigiendo: al cancelarlo vuelven al anaquel —o dejan de estar
   * prometidas—, asi que el corregido puede volver a venderlas.
   *
   * Lo que la tienda deshabilito vale cero tenga lo que tenga: asi el
   * catalogo lo pinta agotado y `faltantes` no lo deja vender, sin que cada
   * quien tenga que acordarse del interruptor.
   */
  async disponibles(
    tiendaId: string,
    ids?: string[],
    liberadas: LineaAMover[] = [],
  ): Promise<Map<string, number>> {
    const [existencias, prometido] = await Promise.all([
      this.prisma.inventarioTienda.findMany({
        where: { tiendaId, ...(ids && { productoId: { in: ids } }) },
        select: { productoId: true, cantidad: true, deshabilitado: true },
      }),
      this.prometido(tiendaId, ids),
    ]);

    const deshabilitados = new Set(
      existencias.filter((e) => e.deshabilitado).map((e) => e.productoId),
    );
    const disponibles = new Map(
      existencias.map((e) => [
        e.productoId,
        e.deshabilitado ? 0 : Math.max(e.cantidad - (prometido.get(e.productoId) ?? 0), 0),
      ]),
    );
    for (const l of liberadas) {
      if (ids && !ids.includes(l.productoId)) continue;
      if (deshabilitados.has(l.productoId)) continue;
      disponibles.set(l.productoId, (disponibles.get(l.productoId) ?? 0) + l.cantidad);
    }
    return disponibles;
  }

  /**
   * Lo que la tienda no alcanza a surtir de esas lineas. Vacio es que hay de
   * todo.
   *
   * Lo llaman el punto de venta y el checkout de la app (al recoger en
   * tienda) antes de confirmar un pedido: no se vende lo que no esta en el
   * anaquel.
   */
  async faltantes(
    tiendaId: string,
    lineas: LineaAMover[],
    /** Las de un pedido que se esta corrigiendo (`disponibles`). */
    liberadas: LineaAMover[] = [],
  ): Promise<FaltanteEnTienda[]> {
    const pedidas = new Map<string, number>();
    for (const l of lineas) {
      if (l.cantidad <= 0) continue;
      pedidas.set(l.productoId, (pedidas.get(l.productoId) ?? 0) + l.cantidad);
    }
    const ids = [...pedidas.keys()];
    if (ids.length === 0) return [];

    const [disponibles, deshabilitados, productos] = await Promise.all([
      this.disponibles(tiendaId, ids, liberadas),
      this.deshabilitados(tiendaId, ids),
      this.prisma.producto.findMany({
        where: { id: { in: ids } },
        select: { id: true, nombre: true },
      }),
    ]);
    const nombres = new Map(productos.map((p) => [p.id, p.nombre]));

    const faltantes: FaltanteEnTienda[] = [];
    for (const [productoId, pedido] of pedidas) {
      const disponible = disponibles.get(productoId) ?? 0;
      if (pedido > disponible) {
        faltantes.push({
          productoId,
          nombre: nombres.get(productoId) ?? 'Ese producto',
          pedido,
          disponible,
          deshabilitado: deshabilitados.has(productoId),
        });
      }
    }
    return faltantes;
  }

  /** El faltante dicho como se lo lee el cajero. */
  static mensajeDeFaltante(f: FaltanteEnTienda): string {
    if (f.deshabilitado) return `${f.nombre}: está agotado en esta tienda.`;
    return f.disponible === 0
      ? `${f.nombre}: la tienda no tiene existencias.`
      : `${f.nombre}: pides ${f.pedido} y la tienda solo tiene ${f.disponible}.`;
  }

  // ----------------------------------------------------------------

  private async exigirNombreLibre(nombre: string, salvoId?: string): Promise<void> {
    const otra = await this.prisma.tienda.findFirst({
      where: {
        nombre: { equals: nombre.trim(), mode: 'insensitive' },
        ...(salvoId && { id: { not: salvoId } }),
      },
      select: { id: true },
    });
    if (otra) throw new ConflictException('Ya existe una tienda con ese nombre.');
  }

  private static datos(dto: GuardarTiendaDto) {
    return {
      nombre: dto.nombre.trim(),
      direccion: dto.direccion.trim(),
      responsable: dto.responsable.trim(),
      ...(dto.activa !== undefined && { activa: dto.activa }),
      ...(dto.permitirVentaSinInventario !== undefined && {
        permitirVentaSinInventario: dto.permitirVentaSinInventario,
      }),
      ...(dto.emisorRfc !== undefined && { emisorRfc: dto.emisorRfc || null }),
      // Se guarda normalizado (los siete dias, los cerrados en null) para que
      // quien lo lea no tenga que adivinar que significa un dia ausente.
      ...(dto.horario !== undefined && {
        horario: dto.horario ? (leerHorario(dto.horario) as Prisma.InputJsonObject) : Prisma.DbNull,
      }),
    };
  }
}
