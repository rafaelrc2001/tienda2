import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EstadoPago, MetodoPago, Prisma, RolUsuario, SalidaRutaCxc } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { actorDe } from '../pedidos/bitacora';
import { saldoDelPedido } from '../pedidos/cxc';
import { RegistrarPagoDto } from '../pedidos/dto/registrar-pago.dto';
import { FinanzasService } from '../pedidos/finanzas.service';
import { FlujoPedidosService } from '../pedidos/flujo-pedidos.service';
import { CorteDto, CortesService } from './cortes.service';
import { CerrarRutaCxcDto, CrearRutaCxcDto } from './dto/ruta-cxc.dto';
import {
  cuentaDeRutaCxc,
  debeTodavia,
  EstadoEnRuta,
  estadoEnRuta,
  rechazoDelAbono,
  salidaAlCerrar,
} from './rutas-cxc';

const Decimal = Prisma.Decimal;

/** Una ruta de cobranza en la lista de Rutas. */
export interface RutaCxcDto {
  id: string;
  /** Folio de cobranza (`RCX000123`). */
  folio: string;
  nombre: string | null;
  responsable: { id: string; nombre: string };
  creadoEn: string;
  /** `null` mientras viva. Cerrada se consulta, no se mueve. */
  cerradaEn: string | null;
  corteId: string | null;
  /** Los que siguen por cobrar en ella. */
  porCobrar: number;
  /** Lo abonado en ella, ya sumado: la pantalla no hace cuentas. */
  cobrado: number;
}

/** El corte de una ruta CXC: lo que dice el sistema que se cobro y que se entrega. */
export interface CuentaRutaCxcDto {
  cobrado: number;
  /** Lo que el cobrador trae en la mano: es lo que pide su corte. */
  efectivo: number;
  transferencia: number;
}

/** Un abono hecho en la ruta. */
export interface AbonoEnRutaDto {
  id: string;
  monto: number;
  metodo: MetodoPago;
  nota: string | null;
  creadoEn: string;
}

/** Una cuenta por cobrar como la ve el cobrador. */
export interface PedidoCobranzaDto {
  id: string;
  folio: string;
  clienteNombre: string;
  clienteTelefono: string;
  /** Snapshot de la direccion del pedido; `null` si se recogio en tienda. */
  direccion: Record<string, unknown> | null;
  cxcDesde: string | null;
  total: number;
  pagadoConBilletera: number;
  /** Todo lo pagado, en la ruta o fuera de ella. */
  pagado: number;
  /** Lo que debe ahora, ya calculado. Es el tope del abono. */
  saldo: number;
  /** Solo en los de la ruta: como va en ella. */
  estado: EstadoEnRuta | null;
  /** Solo en los de la ruta: lo que se le abono en ella. */
  abonos: AbonoEnRutaDto[];
}

/** La pantalla de una ruta: sus pedidos, lo cobrado y lo que se le puede asignar. */
export interface DetalleRutaCxcDto {
  ruta: RutaCxcDto;
  /** Si quien pregunta puede registrar abonos y cerrarla. */
  esResponsable: boolean;
  pedidos: PedidoCobranzaDto[];
  cuenta: CuentaRutaCxcDto;
  /** Las cuentas con saldo que no estan en otra ruta viva. Vacio si esta cerrada. */
  disponibles: PedidoCobranzaDto[];
  /** El corte que nacio al cerrarla; `null` mientras viva. */
  corte: CorteDto | null;
  /**
   * Si el corte es de quien pregunta: solo el responsable corrige lo que
   * declaro o entrega lo que debe (`exigirPropio`), como en un reparto.
   */
  cortePropio: boolean;
}

/** Las pestanas de la lista de rutas CXC. */
export enum FiltroRutasCxc {
  ABIERTAS = 'abiertas',
  CERRADAS = 'cerradas',
}

/** Una cuenta por cobrar que todavia debe: `CREDITO` es justo eso (ver `WHERE_CXC`). */
const CON_SALDO: Prisma.PedidoWhereInput = {
  cxcDesde: { not: null },
  estadoPago: EstadoPago.CREDITO,
};

const SELECT_PEDIDO = {
  id: true,
  folio: true,
  direccion: true,
  cxcDesde: true,
  estadoPago: true,
  total: true,
  pagadoConBilletera: true,
  cliente: { select: { nombre: true, telefono: true } },
  pagos: {
    orderBy: { creadoEn: 'asc' },
    select: { id: true, monto: true, metodo: true, nota: true, creadoEn: true, rutaCxcId: true },
  },
} satisfies Prisma.PedidoSelect;

type PedidoCobranza = Prisma.PedidoGetPayload<{ select: typeof SELECT_PEDIDO }>;

const INCLUIR_RUTA = {
  responsable: { select: { nombre: true } },
  abonos: { select: { monto: true, metodo: true } },
  _count: { select: { pedidos: { where: { salidaEn: null } } } },
} satisfies Prisma.RutaCxcInclude;

type RutaCompleta = Prisma.RutaCxcGetPayload<{ include: typeof INCLUIR_RUTA }>;

/**
 * Administracion -> Rutas -> Rutas CXC: el cobrador sale a cobrar cuentas por
 * cobrar, con la misma logica que una entrega de ruta.
 *
 *  - Se **crea** eligiendo al responsable del personal de Ruta.
 *  - Se le **asignan** cuentas con saldo. Un pedido solo puede estar en una
 *    ruta viva: lo garantiza el indice `rutas_cxc_pedidos_una_viva`.
 *  - El cobrador **abona** en cada pedido, parcial o hasta saldarlo, nunca de
 *    mas. El dinero queda con el, como el abono en la puerta de un reparto.
 *  - Al **cerrarla**, lo que no se cobro se suelta para otra ruta y nace el
 *    corte, que Finanzas acepta por el camino del de reparto.
 *
 * El pago que se registra fuera (Finanzas -> CXC) y salda la cuenta saca al
 * pedido de la ruta: lo hace `CxcService.registrarPago` con `salidaPorPagoFuera`.
 */
@Injectable()
export class RutasCxcService {
  private readonly logger = new Logger(RutasCxcService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly finanzas: FinanzasService,
    private readonly cortes: CortesService,
  ) {}

  /** El personal que puede cobrar una ruta: el mismo perfil que reparte (rol Ruta), activo. */
  async personal(): Promise<{ id: string; nombre: string }[]> {
    const usuarios = await this.prisma.usuario.findMany({
      where: { rol: RolUsuario.RUTA, activo: true },
      orderBy: { nombre: 'asc' },
      select: { id: true, nombre: true, apellidos: true },
    });
    return usuarios.map((u) => ({ id: u.id, nombre: `${u.nombre} ${u.apellidos}`.trim() }));
  }

  /**
   * Las rutas de una pestana. El administrador ve todas; el personal de Ruta,
   * las que cobra o las que dio de alta.
   */
  async listar(
    usuario: UsuarioAutenticado,
    filtro: FiltroRutasCxc,
    limite: number,
  ): Promise<{ rutas: RutaCxcDto[] }> {
    const rutas = await this.prisma.rutaCxc.findMany({
      where: {
        ...RutasCxcService.visibles(usuario),
        cerradaEn: filtro === FiltroRutasCxc.ABIERTAS ? null : { not: null },
      },
      orderBy: { creadoEn: 'desc' },
      take: limite,
      include: INCLUIR_RUTA,
    });
    return { rutas: rutas.map((r) => RutasCxcService.rutaDto(r)) };
  }

  /** "Crear Ruta CXC". El folio lo pone la API. */
  async crear(usuario: UsuarioAutenticado, dto: CrearRutaCxcDto): Promise<RutaCxcDto> {
    const responsable = await this.prisma.usuario.findUnique({
      where: { id: dto.responsableId },
      select: { rol: true, activo: true },
    });
    if (!responsable || responsable.rol !== RolUsuario.RUTA || !responsable.activo) {
      throw new ConflictException({
        statusCode: 409,
        code: 'RESPONSABLE_NO_VALIDO',
        message: 'El responsable tiene que ser alguien activo del personal de Ruta.',
      });
    }

    const ruta = await this.prisma.$transaction(async (tx) => {
      const filas = await tx.$queryRaw<
        { nextval: bigint }[]
      >`SELECT nextval('rutas_cxc_folio_seq')`;
      return tx.rutaCxc.create({
        data: {
          folio: `RCX${String(filas[0].nextval).padStart(6, '0')}`,
          nombre: dto.nombre?.trim() || null,
          responsableId: dto.responsableId,
          creadoPorId: usuario.sub,
        },
        include: INCLUIR_RUTA,
      });
    });
    this.logger.log(`Ruta CXC ${ruta.folio} creada por ${usuario.nombre}`);
    return RutasCxcService.rutaDto(ruta);
  }

  /** La ruta con sus pedidos, su cuenta y, si esta viva, lo que se le puede asignar. */
  async detalle(id: string, usuario: UsuarioAutenticado): Promise<DetalleRutaCxcDto> {
    const ruta = await this.prisma.rutaCxc.findFirst({
      where: { id, ...RutasCxcService.visibles(usuario) },
      include: INCLUIR_RUTA,
    });
    if (!ruta) throw new NotFoundException('Ruta CXC no encontrada');

    const [filas, disponibles, corte] = await Promise.all([
      // Los quitados no se ensenan: es como si no hubieran entrado. Un pedido
      // quitado y vuelto a asignar trae su fila nueva.
      this.prisma.rutaCxcPedido.findMany({
        // `not` solo no basta: en SQL deja fuera las filas vivas, de motivo null.
        where: {
          rutaCxcId: id,
          OR: [{ motivo: null }, { motivo: { not: SalidaRutaCxc.QUITADO } }],
        },
        orderBy: { asignadoEn: 'asc' },
        select: { salidaEn: true, motivo: true, pedido: { select: SELECT_PEDIDO } },
      }),
      ruta.cerradaEn === null ? this.disponibles() : Promise.resolve([]),
      ruta.corteId ? this.cortes.detalle(ruta.corteId) : Promise.resolve(null),
    ]);

    return {
      ruta: RutasCxcService.rutaDto(ruta),
      esResponsable: RutasCxcService.puedeCobrar(ruta, usuario),
      pedidos: filas.map((fila) => RutasCxcService.pedidoDto(fila.pedido, id, fila)),
      cuenta: RutasCxcService.cuentaDto(ruta.abonos),
      disponibles,
      corte,
      cortePropio: ruta.responsableId === usuario.sub,
    };
  }

  /**
   * Las cuentas con saldo que no estan en ninguna ruta viva: de la mas vieja a
   * la mas nueva, como en CXC.
   */
  private async disponibles(): Promise<PedidoCobranzaDto[]> {
    const pedidos = await this.prisma.pedido.findMany({
      where: { ...CON_SALDO, rutasCxc: { none: { salidaEn: null } } },
      orderBy: { cxcDesde: 'asc' },
      take: 500,
      select: SELECT_PEDIDO,
    });
    return pedidos
      .filter((p) => debeTodavia(p))
      .map((p) => RutasCxcService.pedidoDto(p, null, null));
  }

  /**
   * Asigna una cuenta por cobrar a la ruta. 409 `EN_OTRA_RUTA_CXC` si ya esta
   * en una ruta viva —esta u otra—, `NO_ES_CXC` si ya no debe y `RUTA_CERRADA`.
   */
  async asignar(id: string, pedidoId: string, usuario: UsuarioAutenticado): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const ruta = await RutasCxcService.bloquearViva(tx, id, usuario);
        if (!RutasCxcService.puedeOrganizar(ruta, usuario)) RutasCxcService.ajena();
        await FlujoPedidosService.bloquearFila(tx, pedidoId);

        const pedido = await tx.pedido.findUniqueOrThrow({
          where: { id: pedidoId },
          select: SELECT_PEDIDO,
        });
        if (!debeTodavia(pedido)) {
          throw new ConflictException({
            statusCode: 409,
            code: 'NO_ES_CXC',
            message: 'Ese pedido ya no tiene saldo por cobrar.',
          });
        }

        // La comprobacion solo da el mensaje bueno: lo que de verdad impide
        // dos rutas es el indice parcial, que atrapa la doble pulsacion.
        const viva = await tx.rutaCxcPedido.findFirst({
          where: { pedidoId, salidaEn: null },
          select: { rutaCxc: { select: { folio: true } } },
        });
        if (viva) RutasCxcService.enOtraRuta(viva.rutaCxc.folio);

        await tx.rutaCxcPedido.create({ data: { rutaCxcId: id, pedidoId } });
      });
    } catch (fallo) {
      if (fallo instanceof Prisma.PrismaClientKnownRequestError && fallo.code === 'P2002') {
        RutasCxcService.enOtraRuta(null);
      }
      throw fallo;
    }
  }

  /** Lo quita de la ruta viva. Sus abonos se quedan en ella: ese dinero ya lo trae el cobrador. */
  async quitar(id: string, pedidoId: string, usuario: UsuarioAutenticado): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const ruta = await RutasCxcService.bloquearViva(tx, id, usuario);
      if (!RutasCxcService.puedeOrganizar(ruta, usuario)) RutasCxcService.ajena();
      const { count } = await tx.rutaCxcPedido.updateMany({
        where: { rutaCxcId: id, pedidoId, salidaEn: null },
        data: { salidaEn: new Date(), motivo: SalidaRutaCxc.QUITADO },
      });
      if (count === 0) RutasCxcService.noEstaEnRuta();
    });
  }

  /**
   * El cobrador registra un abono. Todo en una transaccion, con la ruta y el
   * pedido bloqueados (en ese orden, el mismo que al cerrar):
   *
   *  1. El pedido tiene que seguir vivo en esta ruta.
   *  2. El abono se mide contra el saldo **de ahora** (`rechazoDelAbono`):
   *     parcial o igual al saldo vale; cero, negativo o de mas, no. Lo valida el
   *     backend: el saldo pudo bajar por un pago en tienda desde que el
   *     cobrador lo vio.
   *  3. Queda como `PagoPedido` de la ruta, sin ingreso propio: el dinero lo
   *     trae el cobrador y entra con su corte.
   *  4. Si salda la cuenta, el pedido pasa a PAGADO (`marcarPagado`), igual que
   *     el pago que salda una CXC en Finanzas.
   */
  async abonar(
    id: string,
    pedidoId: string,
    dto: RegistrarPagoDto,
    usuario: UsuarioAutenticado,
  ): Promise<DetalleRutaCxcDto> {
    await this.prisma.$transaction(async (tx) => {
      const ruta = await RutasCxcService.bloquearViva(tx, id, usuario);
      if (!RutasCxcService.puedeCobrar(ruta, usuario)) {
        throw new ForbiddenException('Solo el responsable de la ruta registra abonos en ella.');
      }
      await FlujoPedidosService.bloquearFila(tx, pedidoId);

      const enRuta = await tx.rutaCxcPedido.findFirst({
        where: { rutaCxcId: id, pedidoId, salidaEn: null },
        select: { id: true },
      });
      if (!enRuta) RutasCxcService.noEstaEnRuta();

      const pedido = await tx.pedido.findUniqueOrThrow({
        where: { id: pedidoId },
        select: SELECT_PEDIDO,
      });
      const monto = new Decimal(dto.monto);
      const rechazo = rechazoDelAbono(pedido, monto);
      if (rechazo) {
        throw new ConflictException({
          statusCode: 409,
          code: rechazo,
          message:
            rechazo === 'MONTO_INVALIDO'
              ? 'Un abono tiene que ser mayor que cero.'
              : rechazo === 'NO_ES_CXC'
                ? 'Ese pedido ya no tiene saldo por cobrar.'
                : `El abono pasa de lo que se debe: quedan $${saldoDelPedido(pedido).toFixed(2)}.`,
        });
      }

      await tx.pagoPedido.create({
        data: {
          pedidoId,
          monto,
          metodo: dto.metodo,
          nota: dto.nota?.trim() || null,
          rutaCxcId: id,
          registradoPorId: usuario.sub,
        },
      });

      const saldo = saldoDelPedido({ ...pedido, pagos: [...pedido.pagos, { monto }] });
      if (saldo.isZero()) {
        await this.finanzas.marcarPagado(
          tx,
          pedidoId,
          actorDe(usuario),
          `Cobrado en la ruta ${ruta.folio}.`,
        );
      }
      this.logger.log(
        `Abono de $${monto.toFixed(2)} al pedido ${pedido.folio} en la ruta ${ruta.folio} ` +
          `por ${usuario.nombre}: ` +
          (saldo.isZero() ? 'cuenta saldada' : `quedan $${saldo.toFixed(2)}`),
      );
    });
    return this.detalle(id, usuario);
  }

  /**
   * "Cerrar ruta", con su corte. En una transaccion, con la ruta bloqueada:
   *
   *  1. Cada pedido que sigue en ella sale: NO_COBRADO si todavia debe —y con
   *     eso queda libre para otra ruta— o COBRADO si no.
   *  2. Nace el corte del responsable con lo cobrado en efectivo como lo
   *     calculado y lo que declara al lado, como el de un reparto. No hay
   *     mercancia, asi que su devolucion nace aceptada: Finanzas pasa directo
   *     a aceptar el dinero y la entrega.
   *  3. La ruta queda cerrada y atada a su corte.
   */
  async cerrar(id: string, dto: CerrarRutaCxcDto, usuario: UsuarioAutenticado): Promise<CorteDto> {
    const corteId = await this.prisma.$transaction(async (tx) => {
      const ruta = await RutasCxcService.bloquearViva(tx, id, usuario);
      if (!RutasCxcService.puedeCobrar(ruta, usuario)) {
        throw new ForbiddenException('Solo el responsable de la ruta la cierra.');
      }

      const vivas = await tx.rutaCxcPedido.findMany({
        where: { rutaCxcId: id, salidaEn: null },
        orderBy: { pedidoId: 'asc' },
        select: { id: true, pedidoId: true },
      });
      const ahora = new Date();
      for (const fila of vivas) {
        // Bloqueado: un pago en tienda a la vez decidiria con otro saldo.
        await FlujoPedidosService.bloquearFila(tx, fila.pedidoId);
        const pedido = await tx.pedido.findUniqueOrThrow({
          where: { id: fila.pedidoId },
          select: SELECT_PEDIDO,
        });
        await tx.rutaCxcPedido.update({
          where: { id: fila.id },
          data: { salidaEn: ahora, motivo: salidaAlCerrar(pedido) },
        });
      }

      const abonos = await tx.pagoPedido.findMany({
        where: { rutaCxcId: id },
        select: { monto: true, metodo: true },
      });
      const cuenta = cuentaDeRutaCxc(abonos);
      const corte = await tx.corte.create({
        data: {
          repartidorId: ruta.responsableId,
          montoCalculado: cuenta.efectivo,
          montoDeclarado: new Decimal(dto.montoDeclarado),
          notas: dto.notas?.trim() || null,
          devolucionAceptadaEn: ahora,
        },
      });
      await tx.rutaCxc.update({ where: { id }, data: { cerradaEn: ahora, corteId: corte.id } });

      this.logger.log(
        `Ruta CXC ${ruta.folio} cerrada por ${usuario.nombre}: cobrado $${cuenta.cobrado.toFixed(2)} ` +
          `(efectivo $${cuenta.efectivo.toFixed(2)}), declarado $${dto.montoDeclarado}`,
      );
      return corte.id;
    });
    return this.cortes.detalle(corteId);
  }

  // ----------------------------------------------------------------

  /** El administrador ve todas; el personal de Ruta, las que cobra o dio de alta. */
  private static visibles(usuario: UsuarioAutenticado): Prisma.RutaCxcWhereInput {
    if (usuario.rol === RolUsuario.ADMINISTRADOR) return {};
    return { OR: [{ responsableId: usuario.sub }, { creadoPorId: usuario.sub }] };
  }

  /** Abonar y cerrar: el responsable, o el administrador. */
  private static puedeCobrar(
    ruta: { responsableId: string },
    usuario: UsuarioAutenticado,
  ): boolean {
    return ruta.responsableId === usuario.sub || usuario.rol === RolUsuario.ADMINISTRADOR;
  }

  /** Asignar y quitar: ademas, quien la dio de alta. */
  private static puedeOrganizar(
    ruta: { responsableId: string; creadoPorId: string },
    usuario: UsuarioAutenticado,
  ): boolean {
    return RutasCxcService.puedeCobrar(ruta, usuario) || ruta.creadoPorId === usuario.sub;
  }

  /** La ruta, bloqueada, si se ve y sigue viva. */
  private static async bloquearViva(
    tx: Prisma.TransactionClient,
    id: string,
    usuario: UsuarioAutenticado,
  ): Promise<{ folio: string; responsableId: string; creadoPorId: string }> {
    await tx.$queryRaw`SELECT id FROM rutas_cxc WHERE id = ${id} FOR UPDATE`;
    const ruta = await tx.rutaCxc.findFirst({
      where: { id, ...RutasCxcService.visibles(usuario) },
      select: { folio: true, responsableId: true, creadoPorId: true, cerradaEn: true },
    });
    if (!ruta) throw new NotFoundException('Ruta CXC no encontrada');
    if (ruta.cerradaEn !== null) {
      throw new ConflictException({
        statusCode: 409,
        code: 'RUTA_CERRADA',
        message: 'Esa ruta ya se cerró: se consulta, no se mueve.',
      });
    }
    return ruta;
  }

  private static ajena(): never {
    throw new ForbiddenException('Esa ruta no es tuya.');
  }

  private static enOtraRuta(folio: string | null): never {
    throw new ConflictException({
      statusCode: 409,
      code: 'EN_OTRA_RUTA_CXC',
      message: folio
        ? `Ese pedido ya está en la ruta ${folio}.`
        : 'Ese pedido ya está en otra ruta. Actualiza la pantalla.',
    });
  }

  private static noEstaEnRuta(): never {
    throw new ConflictException({
      statusCode: 409,
      code: 'NO_ESTA_EN_RUTA',
      message: 'Ese pedido ya no está en la ruta. Actualiza la pantalla.',
    });
  }

  private static rutaDto(ruta: RutaCompleta): RutaCxcDto {
    return {
      id: ruta.id,
      folio: ruta.folio,
      nombre: ruta.nombre,
      responsable: { id: ruta.responsableId, nombre: ruta.responsable.nombre },
      creadoEn: ruta.creadoEn.toISOString(),
      cerradaEn: ruta.cerradaEn?.toISOString() ?? null,
      corteId: ruta.corteId,
      porCobrar: ruta._count.pedidos,
      cobrado: cuentaDeRutaCxc(ruta.abonos).cobrado.toNumber(),
    };
  }

  private static cuentaDto(
    abonos: { monto: Prisma.Decimal; metodo: MetodoPago }[],
  ): CuentaRutaCxcDto {
    const cuenta = cuentaDeRutaCxc(abonos);
    return {
      cobrado: cuenta.cobrado.toNumber(),
      efectivo: cuenta.efectivo.toNumber(),
      transferencia: cuenta.transferencia.toNumber(),
    };
  }

  /** `rutaId` y `fila` solo en los pedidos de una ruta; `null` en los disponibles. */
  private static pedidoDto(
    pedido: PedidoCobranza,
    rutaId: string | null,
    fila: { salidaEn: Date | null; motivo: SalidaRutaCxc | null } | null,
  ): PedidoCobranzaDto {
    const enRuta = pedido.pagos.filter((p) => rutaId !== null && p.rutaCxcId === rutaId);
    const abonadoEnRuta = enRuta.reduce((s, p) => s.add(p.monto), new Decimal(0));
    const pagado = pedido.pagos.reduce((s, p) => s.add(p.monto), new Decimal(0));
    return {
      id: pedido.id,
      folio: pedido.folio,
      clienteNombre: pedido.cliente.nombre,
      clienteTelefono: pedido.cliente.telefono,
      direccion: (pedido.direccion as Record<string, unknown> | null) ?? null,
      cxcDesde: pedido.cxcDesde?.toISOString() ?? null,
      total: pedido.total.toNumber(),
      pagadoConBilletera: pedido.pagadoConBilletera.toNumber(),
      pagado: pagado.toNumber(),
      saldo: saldoDelPedido(pedido).toNumber(),
      estado: fila ? estadoEnRuta(fila, debeTodavia(pedido), abonadoEnRuta) : null,
      abonos: enRuta.map((p) => ({
        id: p.id,
        monto: p.monto.toNumber(),
        metodo: p.metodo,
        nota: p.nota,
        creadoEn: p.creadoEn.toISOString(),
      })),
    };
  }
}
