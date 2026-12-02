import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EstadoTransferencia, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { InventarioService, MovimientoDeTransferencia } from '../inventario/inventario.service';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { TiendasService } from './tiendas.service';
import {
  BuscarTransferenciasDto,
  CrearTransferenciaDesdeTiendaDto,
  CrearTransferenciaDto,
} from './dto/transferencia.dto';

/** Una tienda en una punta de la transferencia. `null` en su lugar es bodega. */
export interface LugarDto {
  id: string;
  nombre: string;
}

export interface TransferenciaDto {
  id: string;
  folio: string;
  estado: EstadoTransferencia;
  /** De donde sale. `null` = bodega. */
  origen: LugarDto | null;
  /** A donde va. `null` = regresa a bodega. */
  destino: LugarDto | null;
  empleado: string;
  observaciones: string | null;
  creadaPor: string | null;
  creadoEn: string;
  resueltaPor: string | null;
  resueltaEn: string | null;
  piezas: number;
  lineas: { productoId: string; producto: string; unidad: string; cantidad: number }[];
}

const INCLUIR = {
  tienda: { select: { id: true, nombre: true } },
  origenTienda: { select: { id: true, nombre: true } },
  items: {
    include: { producto: { select: { nombre: true, unidad: true } } },
    orderBy: { producto: { nombre: 'asc' } },
  },
} satisfies Prisma.TransferenciaInclude;

type TransferenciaCompleta = Prisma.TransferenciaGetPayload<{ include: typeof INCLUIR }>;

const LIMITE = 100;

/** Quien da el paso: bodega (Productos -> Movimientos) o una tienda (PDV -> Inventario). */
export type LadoTransferencia = 'bodega' | 'tienda';

/**
 * Transferencias entre bodega y las tiendas: de bodega a una tienda, de una
 * tienda a otra y de una tienda de regreso a bodega.
 *
 * Siguen la logica del pedido en ruta, con el destino en el papel del camion:
 *
 *  - **crear** es armar el pedido: la mercancia se aparta en el origen y
 *    sigue en el estante. En bodega baja el apt.; en una tienda cuenta como
 *    comprometida (`TiendasService.prometido`) y deja de venderse;
 *  - **aceptar** es recolectar: sale del origen y entra al destino, las dos
 *    cosas o ninguna. A bodega entra a los dos saldos, otra vez a la venta;
 *  - **cancelar**, solo antes de aceptarse y solo desde el origen, libera lo
 *    apartado.
 *
 * Acepta el destino y cancela el origen, cada uno desde su pantalla: bodega
 * no acepta lo que va a una tienda ni una tienda cancela lo que mando bodega.
 *
 * Cada paso bloquea la fila de la transferencia, asi que aceptar y cancelar a
 * la vez no pueden pasar los dos.
 */
@Injectable()
export class TransferenciasService {
  private readonly logger = new Logger(TransferenciasService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventario: InventarioService,
    private readonly tiendas: TiendasService,
  ) {}

  /** De la mas reciente a la mas vieja. */
  async listar(filtros: BuscarTransferenciasDto): Promise<TransferenciaDto[]> {
    const transferencias = await this.prisma.transferencia.findMany({
      where: {
        ...(filtros.tiendaId && { tiendaId: filtros.tiendaId }),
        ...(filtros.origenTiendaId && { origenTiendaId: filtros.origenTiendaId }),
        ...(filtros.estado && { estado: filtros.estado }),
      },
      include: INCLUIR,
      orderBy: { creadoEn: 'desc' },
      take: LIMITE,
    });
    return transferencias.map((t) => TransferenciasService.aDto(t));
  }

  /**
   * Todo o nada, como un lote de movimientos: si a un producto no le alcanza
   * lo liberado para venta, no se aparta ninguno ni nace la transferencia.
   */
  async crear(dto: CrearTransferenciaDto, usuario: UsuarioAutenticado): Promise<TransferenciaDto> {
    const tienda = await this.tiendas.exigir(dto.tiendaId);
    if (!tienda.activa) {
      throw new ConflictException({
        statusCode: 409,
        code: 'TIENDA_INACTIVA',
        message: `La tienda «${tienda.nombre}» está desactivada.`,
      });
    }
    if (new Set(dto.lineas.map((l) => l.productoId)).size !== dto.lineas.length) {
      throw new ConflictException(
        'Hay un producto repetido en la transferencia: captúralo una sola vez.',
      );
    }

    const creada = await this.prisma.$transaction(async (tx) => {
      const transferencia = await tx.transferencia.create({
        data: {
          folio: await TransferenciasService.siguienteFolio(tx),
          tiendaId: tienda.id,
          empleado: dto.empleado.trim(),
          observaciones: dto.observaciones?.trim() || null,
          creadaPorId: usuario.sub,
          creadaPorNombre: usuario.nombre,
          items: { create: dto.lineas.map((l) => ({ ...l })) },
        },
        include: INCLUIR,
      });
      await this.inventario.apartarTransferencia(
        tx,
        TransferenciasService.paraBitacora(transferencia, transferencia.empleado, usuario),
        dto.lineas,
      );
      return transferencia;
    });

    this.logger.log(`Transferencia ${creada.folio} a ${tienda.nombre} por ${creada.empleado}`);
    return TransferenciasService.aDto(creada);
  }

  /**
   * PDV -> Inventario: la tienda manda mercancia a otra tienda o, sin
   * `destinoTiendaId`, de regreso a bodega.
   *
   * Nada se mueve todavia: las piezas siguen en su anaquel, pero desde ahora
   * cuentan como comprometidas y la tienda ya no las vende. Todo o nada: si a
   * un producto no le alcanza lo libre, no nace la transferencia (409
   * `SIN_EXISTENCIA_EN_TIENDA`).
   */
  async crearDesdeTienda(
    origenId: string,
    dto: CrearTransferenciaDesdeTiendaDto,
    usuario: UsuarioAutenticado,
  ): Promise<TransferenciaDto> {
    const origen = await this.tiendas.exigirPropia(usuario, origenId);
    if (dto.destinoTiendaId) {
      if (dto.destinoTiendaId === origen.id) {
        throw new ConflictException({
          statusCode: 409,
          code: 'MISMA_TIENDA',
          message: 'El destino tiene que ser otra tienda o bodega.',
        });
      }
      const destino = await this.tiendas.exigir(dto.destinoTiendaId);
      if (!destino.activa) {
        throw new ConflictException({
          statusCode: 409,
          code: 'TIENDA_INACTIVA',
          message: `La tienda «${destino.nombre}» está desactivada.`,
        });
      }
    }
    if (new Set(dto.lineas.map((l) => l.productoId)).size !== dto.lineas.length) {
      throw new ConflictException(
        'Hay un producto repetido en la transferencia: captúralo una sola vez.',
      );
    }

    const creada = await this.prisma.$transaction(async (tx) => {
      await this.tiendas.exigirParaTransferir(tx, origen.id, dto.lineas);
      return tx.transferencia.create({
        data: {
          folio: await TransferenciasService.siguienteFolio(tx),
          origenTiendaId: origen.id,
          tiendaId: dto.destinoTiendaId ?? null,
          empleado: dto.empleado.trim(),
          observaciones: dto.observaciones?.trim() || null,
          creadaPorId: usuario.sub,
          creadaPorNombre: usuario.nombre,
          items: { create: dto.lineas.map((l) => ({ ...l })) },
        },
        include: INCLUIR,
      });
    });

    this.logger.log(
      `Transferencia ${creada.folio} de ${origen.nombre} a ` +
        `${creada.tienda?.nombre ?? 'bodega'} por ${creada.empleado}`,
    );
    return TransferenciasService.aDto(creada);
  }

  /**
   * "Recolectar": el destino recibe la mercancia. Sale del origen y entra al
   * destino, las dos cosas o ninguna. `lado` es desde donde se acepta: una
   * tienda acepta lo que va a ella y bodega lo que le regresan.
   */
  async aceptar(
    id: string,
    usuario: UsuarioAutenticado,
    lado: LadoTransferencia,
  ): Promise<TransferenciaDto> {
    const aceptada = await this.prisma.$transaction(async (tx) => {
      const transferencia = await TransferenciasService.bloquearPendiente(tx, id);
      const destinoId = transferencia.tiendaId;
      if (lado === 'tienda' && !destinoId) {
        throw TransferenciasService.otroLado('regresa a bodega: la acepta bodega');
      }
      if (lado === 'bodega' && destinoId) {
        throw TransferenciasService.otroLado('va a una tienda: la acepta la tienda');
      }
      if (destinoId) await this.tiendas.exigirPropia(usuario, destinoId);

      const lineas = transferencia.items.map((i) => ({
        productoId: i.productoId,
        cantidad: i.cantidad,
      }));
      // Quien la recibe es quien firma el movimiento de bodega.
      const bitacora = TransferenciasService.paraBitacora(transferencia, usuario.nombre, usuario);

      // Sale del origen.
      if (transferencia.origenTiendaId) {
        // Estricto: lo comprometido no se pudo vender, asi que tiene que estar.
        await this.tiendas.salir(tx, transferencia.origenTiendaId, lineas, true);
      } else {
        await this.inventario.sacarTransferencia(tx, bitacora, lineas);
      }

      // Entra al destino.
      if (destinoId) {
        await this.tiendas.entrar(tx, destinoId, lineas);
      } else {
        await this.inventario.recibirTransferencia(tx, bitacora, lineas);
      }

      return TransferenciasService.resolver(tx, id, EstadoTransferencia.ACEPTADA, usuario);
    });

    this.logger.log(
      `${aceptada.tienda?.nombre ?? 'Bodega'} aceptó la transferencia ${aceptada.folio}`,
    );
    return TransferenciasService.aDto(aceptada);
  }

  /**
   * Solo mientras esta pendiente —lo aceptado ya es inventario del destino— y
   * solo desde el origen. La de bodega libera lo apartado; la de una tienda no
   * tiene nada que mover: al dejar de estar pendiente sus piezas dejan de
   * contar como comprometidas.
   */
  async cancelar(
    id: string,
    usuario: UsuarioAutenticado,
    lado: LadoTransferencia,
  ): Promise<TransferenciaDto> {
    const cancelada = await this.prisma.$transaction(async (tx) => {
      const transferencia = await TransferenciasService.bloquearPendiente(tx, id);
      const origenId = transferencia.origenTiendaId;
      if (lado === 'tienda' && !origenId) {
        throw TransferenciasService.otroLado('la mandó bodega: la cancela bodega');
      }
      if (lado === 'bodega' && origenId) {
        throw TransferenciasService.otroLado('la mandó una tienda: la cancela esa tienda');
      }

      if (origenId) {
        await this.tiendas.exigirPropia(usuario, origenId);
      } else {
        await this.inventario.liberarTransferencia(
          tx,
          TransferenciasService.paraBitacora(transferencia, usuario.nombre, usuario),
          transferencia.items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad })),
        );
      }
      return TransferenciasService.resolver(tx, id, EstadoTransferencia.CANCELADA, usuario);
    });
    return TransferenciasService.aDto(cancelada);
  }

  // ----------------------------------------------------------------

  /**
   * Bloquea la fila hasta el final de la transaccion y exige que siga
   * pendiente. Sin el bloqueo, dos pulsaciones de "Aceptar" sacarian dos veces
   * la mercancia de bodega.
   */
  private static async bloquearPendiente(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<TransferenciaCompleta> {
    const filas = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM transferencias WHERE id = ${id} FOR UPDATE
    `;
    if (filas.length === 0) throw new NotFoundException('Transferencia no encontrada');

    const transferencia = await tx.transferencia.findUniqueOrThrow({
      where: { id },
      include: INCLUIR,
    });
    if (transferencia.estado !== EstadoTransferencia.PENDIENTE) {
      throw new ConflictException({
        statusCode: 409,
        code: 'TRANSFERENCIA_RESUELTA',
        message:
          transferencia.estado === EstadoTransferencia.ACEPTADA
            ? `La transferencia ${transferencia.folio} ya fue aceptada.`
            : `La transferencia ${transferencia.folio} fue cancelada.`,
      });
    }
    return transferencia;
  }

  /** 409 de quien intenta un paso que le toca a la otra punta. */
  private static otroLado(motivo: string): ConflictException {
    return new ConflictException({
      statusCode: 409,
      code: 'TRANSFERENCIA_DE_OTRO_LADO',
      message: `Esta transferencia ${motivo}.`,
    });
  }

  private static resolver(
    tx: Prisma.TransactionClient,
    id: string,
    estado: EstadoTransferencia,
    usuario: UsuarioAutenticado,
  ): Promise<TransferenciaCompleta> {
    return tx.transferencia.update({
      where: { id },
      data: {
        estado,
        resueltaPorId: usuario.sub,
        resueltaPorNombre: usuario.nombre,
        resueltaEn: new Date(),
      },
      include: INCLUIR,
    });
  }

  /**
   * Lo que lleva el renglon de bodega. `tienda` es la otra punta: el destino
   * si sale de bodega, el origen si regresa a ella.
   */
  private static paraBitacora(
    transferencia: TransferenciaCompleta,
    empleado: string,
    usuario: UsuarioAutenticado,
  ): MovimientoDeTransferencia {
    return {
      id: transferencia.id,
      folio: transferencia.folio,
      tienda: (transferencia.tienda ?? transferencia.origenTienda)?.nombre ?? 'una tienda',
      empleado,
      usuarioId: usuario.sub,
      usuarioNombre: usuario.nombre,
    };
  }

  /** Folio servido por una secuencia de Postgres, como el de pedidos y repartos. */
  private static async siguienteFolio(tx: Prisma.TransactionClient): Promise<string> {
    const filas = await tx.$queryRaw<
      { nextval: bigint }[]
    >`SELECT nextval('transferencias_folio_seq')`;
    return `TRA${String(filas[0].nextval).padStart(6, '0')}`;
  }

  private static aDto(t: TransferenciaCompleta): TransferenciaDto {
    return {
      id: t.id,
      folio: t.folio,
      estado: t.estado,
      origen: t.origenTienda,
      destino: t.tienda,
      empleado: t.empleado,
      observaciones: t.observaciones,
      creadaPor: t.creadaPorNombre,
      creadoEn: t.creadoEn.toISOString(),
      resueltaPor: t.resueltaPorNombre,
      resueltaEn: t.resueltaEn?.toISOString() ?? null,
      piezas: t.items.reduce((suma, i) => suma + i.cantidad, 0),
      lineas: t.items.map((i) => ({
        productoId: i.productoId,
        producto: i.producto.nombre,
        unidad: i.producto.unidad,
        cantidad: i.cantidad,
      })),
    };
  }
}
