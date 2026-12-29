import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EjeBitacora,
  EstadoAsignacion,
  EstadoAsociado,
  EstadoAutorizacion,
  EstadoOrden,
  EstadoPago,
  EstadoPedido,
  Prisma,
} from '@prisma/client';
import { auditar } from './auditoria';
import { PrismaService } from '../prisma/prisma.service';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { CashbackService } from '../cashback/cashback.service';
import { controlaInventario } from '../catalogo/alimentos';
import { importeDeLinea } from '../catalogo/precios';
import { InventarioService } from '../inventario/inventario.service';
import { actorDe, registrarEnBitacora } from '../pedidos/bitacora';
import { pagoCubierto } from '../pedidos/flujo';
import { FlujoPedidosService } from '../pedidos/flujo-pedidos.service';
import { aplicarPago } from '../pedidos/pago';
import { CatalogoAsociadosService, CondicionesDto } from './catalogo-asociados.service';
import { disponibleParaOperar } from './cuenta';
import { DisponibilidadDto, OperacionDto, OrdenManualDto } from './dto/asociados.dto';
import { AutorMovimiento } from './libro-asociados.service';
import { ASIGNABLE, MotorAsignacionService } from './motor-asignacion.service';
import {
  condicionesDe,
  cuentasDeLinea,
  efectivoPorCobrar,
  modeloDe,
  MODELOS_POR_OPERACION,
} from './motor-financiero';
import { MotorFinancieroService } from './motor-financiero.service';
import {
  distanciaA,
  EN_CURSO,
  motivoNoElegible,
  OFRECIDAS,
  SIN_CERRAR,
  SIN_CREDITO,
  SIN_DUENO,
} from './ordenes';
import { ReservasAsociadosService } from './reservas-asociados.service';

type Tx = Prisma.TransactionClient;

const INCLUIR = {
  plataforma: { select: { nombre: true } },
  lineas: {
    include: { producto: { include: { categoria: true } }, regla: true },
    orderBy: { nombre: 'asc' },
  },
  pedido: {
    select: {
      estado: true,
      estadoPago: true,
      metodoPago: true,
      total: true,
      pagadoConBilletera: true,
      pagos: { select: { monto: true } },
    },
  },
  asociado: { select: { id: true, nombreProveedor: true, nombreCompleto: true, telefono: true } },
} satisfies Prisma.OrdenAsociadoInclude;

type OrdenLeida = Prisma.OrdenAsociadoGetPayload<{ include: typeof INCLUIR }>;

/** Cuanto tiempo se sospecha que la misma recarga es un doble toque. */
const MINUTOS_DUPLICADA = 5;

/** Recargas y servicios que este asociado puede pedir (7.5). */
const operable = (asociadoId: string) =>
  ({
    eliminadoEn: null,
    activo: true,
    modeloFinanciero: { in: MODELOS_POR_OPERACION },
    asociados: { some: { asociadoId, activo: true, estado: EstadoAutorizacion.AUTORIZADO } },
    categoria: {
      plataforma: {
        activa: true,
        asociados: { some: { asociadoId, activo: true, estado: EstadoAutorizacion.AUTORIZADO } },
      },
    },
  }) satisfies Prisma.ProductoWhereInput;

interface OrdenBaseDto {
  id: string;
  folio: string;
  categoria: string;
  estado: EstadoOrden;
  lineas: {
    nombre: string;
    unidad: string;
    cantidad: number;
    instrucciones: string | null;
  }[];
  instrucciones: string | null;
  tiempoEstimado: string | null;
  /**
   * Lo que le queda: su remuneracion o, si vende lo suyo, su venta menos la
   * comision. Null si el producto se quedo sin ganancia configurada.
   */
  ganancia: number | null;
  /** Lo que vale para el cliente; en una recarga, de cuanto es. */
  importe: number;
  /** Lo que le cobra la plataforma. En un pedido ya esta descontado de `ganancia`. */
  comision: number;
  vendeLoSuyo: boolean;
  /** Recarga o pago de servicio: el numero o contrato al que va. */
  cuentaDestino: string | null;
  /** Por que se cancelo, o que hay que corregir. */
  motivo: string | null;
  venceEn: string | null;
  creadoEn: string;
}

/** Una orden como la ve el asociado (7.3). */
export interface OrdenDelAsociadoDto extends OrdenBaseDto {
  /** La colonia y el CP. Es todo lo que se dice de la entrega antes de aceptarla. */
  zona: string | null;
  distanciaKm: number | null;
  /** Solo en las suyas y mientras las atiende: despues ya no le hace falta. */
  entrega: {
    nombre: string | null;
    telefono: string | null;
    direccion: string;
    referencias: string | null;
    lat: number | null;
    lng: number | null;
    /** Efectivo que se cobra en la puerta; cero si ya esta pagado o es a credito. */
    porCobrar: number;
  } | null;
  /** Por que no se puede iniciar o completar todavia. */
  bloqueo: string | null;
}

export interface PanelOperacionesDto {
  disponible: boolean;
  maxOrdenes: number | null;
  ofrecidas: OrdenDelAsociadoDto[];
  enCurso: OrdenDelAsociadoDto[];
  historial: OrdenDelAsociadoDto[];
  /** Pedidos con los que podria, pero que pasarian su limite de deuda (12). */
  sinCredito: number;
  /** Recargas y servicios (7.5): no se asignan, estan siempre a la mano. */
  operaciones: {
    productoId: string;
    nombre: string;
    categoria: string;
    ganancia: CondicionesDto;
    /** Null: el importe lo escribe el asociado. */
    precio: number | null;
    /** Con cuanto cuenta para pedirla: su saldo, y su limite si no es prepago. */
    disponible: number;
  }[];
}

export interface OrdenEnPanelDto extends OrdenBaseDto {
  /** Viene de un pedido de la app; si no, se capturo a mano. */
  dePedido: boolean;
  asociado: { id: string; nombre: string } | null;
  direccion: string;
  contactoNombre: string | null;
  contactoTelefono: string | null;
  referencias: string | null;
  /** Folio con el que el proveedor ejecuto la recarga o el pago. */
  referenciaEjecucion: string | null;
}

export interface OrdenDetalleDto extends OrdenEnPanelDto {
  candidatos: {
    id: string;
    nombre: string;
    distanciaKm: number | null;
    enCurso: number;
    /** Por que no puede con ella; null si puede. */
    motivo: string | null;
    asignacion: EstadoAsignacion | null;
  }[];
}

export enum FiltroOrdenes {
  /** Lo que espera algo del administrador: validar, o que no la tomo nadie. */
  POR_ATENDER = 'por-atender',
  DISPONIBLES = 'disponibles',
  EN_CURSO = 'en-curso',
  COMPLETADAS = 'completadas',
  CANCELADAS = 'canceladas',
}

const ESTADOS_DE: Record<FiltroOrdenes, EstadoOrden[]> = {
  [FiltroOrdenes.POR_ATENDER]: [
    EstadoOrden.POR_VALIDAR,
    EstadoOrden.NUEVA,
    EstadoOrden.VENCIDA,
    EstadoOrden.RECHAZADA,
  ],
  [FiltroOrdenes.DISPONIBLES]: [EstadoOrden.DISPONIBLE],
  [FiltroOrdenes.EN_CURSO]: EN_CURSO,
  [FiltroOrdenes.COMPLETADAS]: [EstadoOrden.COMPLETADA],
  [FiltroOrdenes.CANCELADAS]: [EstadoOrden.CANCELADA],
};

const autorDe = (actor: UsuarioAutenticado): AutorMovimiento => ({
  id: actor.sub,
  nombre: actor.nombre,
});

function conflicto(code: string, message: string): ConflictException {
  return new ConflictException({ statusCode: 409, code, message });
}

/**
 * Las ordenes de los asociados: aceptarlas, atenderlas y supervisarlas (spec
 * 05, 7). Quien puede con cada una lo decide `MotorAsignacionService`.
 *
 * Los candados van siempre en este orden: el de asignacion, el pedido, la orden
 * y el asociado. Asi dos acciones a la vez esperan en vez de trabarse.
 */
@Injectable()
export class OrdenesAsociadosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly motor: MotorAsignacionService,
    private readonly reservas: ReservasAsociadosService,
    private readonly bodega: InventarioService,
    private readonly finanzas: MotorFinancieroService,
    private readonly cashback: CashbackService,
  ) {}

  // ----------------------------------------------------------------
  // Panel del asociado
  // ----------------------------------------------------------------

  async panel(asociadoId: string): Promise<PanelOperacionesDto> {
    await this.motor.vencer();
    const asociado = await this.prisma.asociado.findUnique({
      where: { id: asociadoId },
      include: { cuenta: true },
    });
    if (!asociado) throw new NotFoundException('Asociado no encontrado');

    const [abiertas, enCurso, historial, productos] = await Promise.all([
      this.prisma.ordenAsociado.findMany({
        where: {
          estado: { in: OFRECIDAS },
          // La que ya rechazo o le quitaron no se le vuelve a ofrecer.
          asignaciones: {
            none: { asociadoId, estado: { not: EstadoAsignacion.CANDIDATO } },
          },
          OR: [
            { pedidoId: null },
            { pedido: { estadoPago: { notIn: [EstadoPago.RETENER, EstadoPago.CANCELADO] } } },
          ],
        },
        include: INCLUIR,
        orderBy: { creadoEn: 'asc' },
        take: 200,
      }),
      this.prisma.ordenAsociado.findMany({
        where: { asociadoId, estado: { in: SIN_CERRAR } },
        include: INCLUIR,
        orderBy: { aceptadaEn: 'asc' },
      }),
      this.prisma.ordenAsociado.findMany({
        where: { asociadoId, estado: { in: [EstadoOrden.COMPLETADA, EstadoOrden.CANCELADA] } },
        include: INCLUIR,
        orderBy: { actualizadoEn: 'desc' },
        take: 30,
      }),
      this.prisma.producto.findMany({
        where: operable(asociadoId),
        include: { categoria: { include: { plataforma: { select: { nombre: true } } } } },
        orderBy: { nombre: 'asc' },
      }),
    ]);

    // La elegibilidad se mira ahora, no la de cuando se ofrecio: pudo cambiar su
    // zona, sus productos o su existencia.
    const [yo] = await this.motor.cargar(
      this.prisma,
      [...abiertas, ...enCurso].flatMap((o) => o.lineas.map((l) => l.productoId)),
      asociadoId,
    );
    const { cuenta } = asociado;
    const evaluadas = abiertas.map((orden) => ({
      orden,
      motivo: motivoNoElegible(yo, MotorAsignacionService.porAsignar(orden)),
    }));
    const distancia = (o: OrdenLeida): number | null =>
      distanciaA(yo, MotorAsignacionService.porAsignar(o).destino);
    return {
      disponible: asociado.disponible,
      maxOrdenes: asociado.maxOrdenes,
      ofrecidas: evaluadas
        .filter((e) => e.motivo === null)
        .map(({ orden: o }) => OrdenesAsociadosService.paraAsociado(o, distancia(o))),
      enCurso: enCurso.map((o) => OrdenesAsociadosService.paraAsociado(o, distancia(o))),
      sinCredito: evaluadas.filter((e) => e.motivo === SIN_CREDITO).length,
      historial: historial.map((o) => OrdenesAsociadosService.paraAsociado(o, null)),
      operaciones: productos.flatMap((p) => {
        const ganancia = CatalogoAsociadosService.gananciaDe(p);
        return ganancia
          ? [
              {
                productoId: p.id,
                nombre: p.nombre,
                categoria: p.categoria.plataforma.nombre,
                ganancia,
                precio: p.precioVenta.isZero() ? null : p.precioVenta.toNumber(),
                disponible: cuenta ? disponibleParaOperar(cuenta, p.requiereFondeo).toNumber() : 0,
              },
            ]
          : [];
      }),
    };
  }

  async guardarDisponibilidad(
    asociadoId: string,
    dto: DisponibilidadDto,
    actor: UsuarioAutenticado,
  ): Promise<PanelOperacionesDto> {
    await this.prisma.$transaction(async (tx) => {
      await tx.asociado.update({
        where: { id: asociadoId },
        data: { disponible: dto.disponible, maxOrdenes: dto.maxOrdenes ?? null },
      });
      const tope = dto.maxOrdenes ? `máximo ${dto.maxOrdenes} a la vez` : 'sin tope';
      await this.auditar(
        tx,
        asociadoId,
        actor,
        'DISPONIBILIDAD',
        `${dto.disponible ? 'Recibe pedidos' : 'No recibe pedidos'} · ${tope}`,
      );
    });
    return this.panel(asociadoId);
  }

  /** El primero que acepta se la queda; los demas reciben 409 `ORDEN_NO_DISPONIBLE`. */
  async aceptar(ordenId: string, actor: UsuarioAutenticado): Promise<PanelOperacionesDto> {
    await this.prisma.$transaction((tx) => this.tomar(tx, ordenId, actor.sub, actor, false));
    return this.panel(actor.sub);
  }

  async rechazar(
    ordenId: string,
    motivo: string | undefined,
    actor: UsuarioAutenticado,
  ): Promise<PanelOperacionesDto> {
    await this.prisma.$transaction(async (tx) => {
      const orden = await this.bloquearOrden(tx, ordenId);
      const [yo] = await this.motor.evaluar(tx, ordenId, actor.sub);
      if (!OFRECIDAS.includes(orden.estado) || yo?.motivo !== null) {
        throw conflicto('ORDEN_NO_DISPONIBLE', 'Este pedido ya no está disponible.');
      }
      await this.marcar(tx, ordenId, actor.sub, EstadoAsignacion.RECHAZADA, motivo);
      await this.auditar(
        tx,
        actor.sub,
        actor,
        'PEDIDO_RECHAZADO',
        [`Rechazó ${orden.folio}`, motivo].filter(Boolean).join(': '),
      );
      // El plazo no se reinicia por un rechazo: solo se cierra si no queda nadie.
      const quedan = await this.quedaAlguien(tx, ordenId);
      if (!quedan) {
        await tx.ordenAsociado.update({
          where: { id: ordenId },
          data: { estado: EstadoOrden.RECHAZADA, venceEn: null },
        });
      }
    });
    return this.panel(actor.sub);
  }

  async iniciar(ordenId: string, actor: UsuarioAutenticado): Promise<PanelOperacionesDto> {
    await this.prisma.$transaction(async (tx) => {
      const orden = await this.exigirMia(tx, ordenId, actor.sub, EstadoOrden.ACEPTADA);
      if (orden.pedidoId) {
        await this.moverPedido(
          tx,
          orden.pedidoId,
          EstadoPedido.CONFIRMADO,
          EstadoPedido.EN_PREPARACION,
          actor,
        );
      }
      await tx.ordenAsociado.update({
        where: { id: ordenId },
        data: { estado: EstadoOrden.EN_PROCESO, iniciadaEn: new Date() },
      });
      await this.auditar(tx, actor.sub, actor, 'PEDIDO_INICIADO', `Empezó ${orden.folio}`);
    });
    return this.panel(actor.sub);
  }

  /**
   * Pide una recarga o el pago de un recibo (7.5). Se le cobra al momento de su
   * cuenta y queda POR_VALIDAR hasta que la plataforma la ejecute.
   */
  async operar(dto: OperacionDto, actor: UsuarioAutenticado): Promise<PanelOperacionesDto> {
    await this.prisma.$transaction(async (tx) => {
      // De uno en uno por asociado: asi se ve la duplicada que va entrando.
      await tx.$queryRaw`SELECT "id" FROM "asociados" WHERE "id" = ${actor.sub} FOR UPDATE`;
      const previa = await tx.ordenAsociado.findUnique({ where: { claveOperacion: dto.clave } });
      if (previa) {
        if (previa.asociadoId === actor.sub) return;
        throw conflicto('OPERACION_DUPLICADA', 'Esa operación ya se registró.');
      }
      const asociado = await tx.asociado.findUnique({ where: { id: actor.sub } });
      if (asociado?.estado !== EstadoAsociado.ACTIVO) {
        throw conflicto('NO_ELEGIBLE', 'Tu cuenta no está activa.');
      }
      const producto = await tx.producto.findFirst({
        where: { id: dto.productoId, ...operable(actor.sub) },
        include: {
          categoria: true,
          reglasComision: { where: { vigenteHasta: null }, take: 1 },
        },
      });
      const regla = producto?.reglasComision.at(0);
      if (!producto || !regla) throw new NotFoundException('Ese producto no está disponible.');

      const fijo = !producto.precioVenta.isZero();
      if (!fijo && !dto.importe) throw new BadRequestException('Escribe el importe.');
      const importe = fijo ? producto.precioVenta : new Prisma.Decimal(dto.importe!);
      // Con importe libre no hay un costo que configurar: cuesta lo que se pide.
      const costo = fijo && !producto.precioCosto.isZero() ? producto.precioCosto : importe;
      const cuentaDestino = dto.cuenta.replace(/\s+/g, '');

      const gemela = await tx.ordenAsociado.findFirst({
        where: {
          asociadoId: actor.sub,
          cuentaDestino,
          lineas: { some: { productoId: producto.id, precioUnitario: importe } },
          OR: [
            { estado: EstadoOrden.POR_VALIDAR },
            {
              estado: EstadoOrden.COMPLETADA,
              creadoEn: { gte: new Date(Date.now() - MINUTOS_DUPLICADA * 60_000) },
            },
          ],
        },
      });
      if (gemela) {
        throw conflicto(
          'OPERACION_DUPLICADA',
          `Ya pediste esa misma operación (${gemela.folio}). Espera a que termine para repetirla.`,
        );
      }

      const { ganancia, comision } = cuentasDeLinea(regla, {
        cantidad: 1,
        precioUnitario: importe,
        costoBase: producto.precioCosto,
      });
      const orden = await tx.ordenAsociado.create({
        data: {
          folio: await this.folioNuevo(tx),
          plataformaClave: producto.categoria.plataformaClave,
          estado: EstadoOrden.POR_VALIDAR,
          asociadoId: actor.sub,
          direccion: '',
          claveOperacion: dto.clave,
          cuentaDestino,
          ganancia,
          aceptadaEn: new Date(),
          lineas: {
            create: {
              productoId: producto.id,
              nombre: producto.nombre,
              unidad: producto.unidad,
              cantidad: 1,
              precioUnitario: importe,
              reglaId: regla.id,
              ganancia,
              comision,
            },
          },
        },
      });
      await this.finanzas.cobrarOperacion(
        tx,
        orden.id,
        costo,
        producto.requiereFondeo,
        autorDe(actor),
      );
      await this.auditar(
        tx,
        actor.sub,
        actor,
        'OPERACION',
        `${orden.folio}: ${producto.nombre} de $${importe.toFixed(2)} a ${cuentaDestino}`,
      );
    });
    return this.panel(actor.sub);
  }

  /** Entregada: las piezas salen de su existencia y el pedido queda ENTREGADO. */
  async completar(ordenId: string, actor: UsuarioAutenticado): Promise<PanelOperacionesDto> {
    await this.prisma.$transaction(async (tx) => {
      const orden = await this.exigirMia(tx, ordenId, actor.sub, EstadoOrden.EN_PROCESO);
      const { pedido, lineas } = await tx.ordenAsociado.findUniqueOrThrow({
        where: { id: ordenId },
        include: INCLUIR,
      });
      const cobrado = efectivoPorCobrar({ ...orden, pedido, lineas });
      if (orden.pedidoId && pedido) {
        await this.moverPedido(
          tx,
          orden.pedidoId,
          EstadoPedido.EN_PREPARACION,
          EstadoPedido.ENTREGADO,
          actor,
        );
        await FlujoPedidosService.abrirCxc(tx, orden.pedidoId);
        await this.reservas.entregar(tx, orden.pedidoId);
        // El cliente ya pago: quien debe ahora es el asociado, y se le carga en
        // su cuenta. Es lo mismo que aceptar el efectivo de un corte de ruta.
        if (cobrado.greaterThan(0)) {
          await aplicarPago(
            tx,
            this.cashback,
            { id: orden.pedidoId, estadoPago: pedido.estadoPago },
            EstadoPago.PAGADO,
            actorDe(actor),
            'Lo cobró el asociado en efectivo',
          );
        }
      }
      // Lo que la plataforma compra se paga cuando ella lo da por bueno (9.6 B).
      const seValida = lineas.some((l) => modeloDe(l.regla?.modeloFinanciero ?? null).seValida);
      await tx.ordenAsociado.update({
        where: { id: ordenId },
        data: seValida
          ? { estado: EstadoOrden.POR_VALIDAR, cobrado, motivo: null }
          : { estado: EstadoOrden.COMPLETADA, cobrado, completadaEn: new Date() },
      });
      if (!seValida) await this.finanzas.liquidarOrden(tx, ordenId, autorDe(actor));
      await this.auditar(
        tx,
        actor.sub,
        actor,
        'PEDIDO_COMPLETADO',
        seValida ? `Entregó ${orden.folio} a validación` : `Completó ${orden.folio}`,
      );
    });
    return this.panel(actor.sub);
  }

  /** Se arrepiente antes de empezar: vuelve a ofrecerse a los demas. */
  async devolver(
    ordenId: string,
    motivo: string | undefined,
    actor: UsuarioAutenticado,
  ): Promise<PanelOperacionesDto> {
    await this.prisma.$transaction(async (tx) => {
      await this.motor.bloquear(tx);
      const orden = await this.exigirMia(tx, ordenId, actor.sub, EstadoOrden.ACEPTADA);
      await this.soltar(tx, orden, EstadoAsignacion.RECHAZADA, motivo, actor);
    });
    return this.panel(actor.sub);
  }

  // ----------------------------------------------------------------
  // Panel de administracion
  // ----------------------------------------------------------------

  async listar(
    filtro: FiltroOrdenes,
  ): Promise<{ ordenes: OrdenEnPanelDto[]; conteos: Record<FiltroOrdenes, number> }> {
    await this.motor.vencer();
    const filtros = Object.values(FiltroOrdenes);
    const [ordenes, porEstado] = await Promise.all([
      this.prisma.ordenAsociado.findMany({
        where: { estado: { in: ESTADOS_DE[filtro] } },
        include: INCLUIR,
        orderBy: { creadoEn: 'desc' },
        take: 200,
      }),
      this.prisma.ordenAsociado.groupBy({ by: ['estado'], _count: { _all: true } }),
    ]);
    const conteos = Object.fromEntries(
      filtros.map((f) => [
        f,
        porEstado
          .filter((e) => ESTADOS_DE[f].includes(e.estado))
          .reduce((s, e) => s + e._count._all, 0),
      ]),
    ) as Record<FiltroOrdenes, number>;
    return { ordenes: ordenes.map((o) => OrdenesAsociadosService.paraPanel(o)), conteos };
  }

  async detalle(ordenId: string): Promise<OrdenDetalleDto> {
    await this.motor.vencer();
    const orden = await this.prisma.ordenAsociado.findUnique({
      where: { id: ordenId },
      include: { ...INCLUIR, asignaciones: true },
    });
    if (!orden) throw new NotFoundException('Orden no encontrada');
    const evaluados = SIN_DUENO.includes(orden.estado)
      ? await this.motor.evaluar(this.prisma, ordenId)
      : [];
    const asignaciones = new Map(orden.asignaciones.map((a) => [a.asociadoId, a.estado]));
    return {
      ...OrdenesAsociadosService.paraPanel(orden),
      candidatos: evaluados
        .map((e) => ({
          id: e.asociado.id,
          nombre: e.asociado.nombre,
          distanciaKm: e.distanciaKm,
          enCurso: e.asociado.enCurso,
          motivo: e.motivo,
          asignacion: asignaciones.get(e.asociado.id) ?? null,
        }))
        // Los que pueden, primero; entre ellos ya vienen por cercania.
        .sort((a, b) => Number(a.motivo !== null) - Number(b.motivo !== null)),
    };
  }

  /** Lo que se puede capturar a mano: envios y tramites, no mercancia. */
  async productosManuales(): Promise<
    { id: string; nombre: string; categoria: string; precio: number }[]
  > {
    const productos = await this.prisma.producto.findMany({
      where: OrdenesAsociadosService.CAPTURABLE,
      include: { categoria: { include: { plataforma: { select: { nombre: true } } } } },
      orderBy: { nombre: 'asc' },
    });
    return productos.map((p) => ({
      id: p.id,
      nombre: p.nombre,
      categoria: p.categoria.plataforma.nombre,
      precio: p.precioVenta.toDecimalPlaces(2).toNumber(),
    }));
  }

  async crear(dto: OrdenManualDto, actor: UsuarioAutenticado): Promise<OrdenDetalleDto> {
    const id = await this.prisma.$transaction(async (tx) => {
      const producto = await tx.producto.findFirst({
        where: { id: dto.productoId, ...OrdenesAsociadosService.CAPTURABLE },
        include: { categoria: true },
      });
      if (!producto) throw new NotFoundException('Ese producto no se puede asignar.');
      const orden = await tx.ordenAsociado.create({
        data: {
          folio: await this.folioNuevo(tx),
          plataformaClave: producto.categoria.plataformaClave,
          cobraAsociado: dto.cobraAsociado ?? false,
          contactoNombre: dto.contactoNombre,
          contactoTelefono: dto.contactoTelefono,
          direccion: dto.direccion,
          referencias: dto.referencias || null,
          colonia: dto.colonia || null,
          cp: dto.cp || null,
          lat: dto.lat ?? null,
          lng: dto.lng ?? null,
          instrucciones: dto.instrucciones || null,
          tiempoEstimado: dto.tiempoEstimado || null,
          lineas: {
            create: {
              productoId: producto.id,
              nombre: producto.nombre,
              unidad: producto.unidad,
              cantidad: dto.cantidad,
              precioUnitario: dto.precio,
            },
          },
        },
        select: { id: true, folio: true },
      });
      await this.auditar(
        tx,
        null,
        actor,
        'PEDIDO_CAPTURADO',
        `Capturó ${orden.folio}: ${dto.cantidad} × ${producto.nombre} a $${dto.precio.toFixed(2)}`,
      );
      await this.motor.ofrecer(tx, orden.id);
      return orden.id;
    });
    return this.detalle(id);
  }

  /** Se vuelve a ofrecer a todos los que puedan, tambien a quien la rechazo. */
  async reofrecer(ordenId: string, actor: UsuarioAutenticado): Promise<OrdenDetalleDto> {
    await this.prisma.$transaction(async (tx) => {
      const orden = await this.bloquearOrden(tx, ordenId);
      this.exigirSinDueno(orden);
      await tx.asignacionPedido.deleteMany({ where: { ordenId } });
      await this.auditar(tx, null, actor, 'PEDIDO_REOFRECIDO', `Volvió a ofrecer ${orden.folio}`);
      await this.motor.ofrecer(tx, ordenId);
    });
    return this.detalle(ordenId);
  }

  /** Se la da a uno en concreto, con las mismas condiciones que si la aceptara. */
  async asignar(
    ordenId: string,
    asociadoId: string,
    actor: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    await this.prisma.$transaction((tx) => this.tomar(tx, ordenId, asociadoId, actor, true));
    return this.detalle(ordenId);
  }

  async retirar(
    ordenId: string,
    motivo: string | undefined,
    actor: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    await this.prisma.$transaction(async (tx) => {
      await this.motor.bloquear(tx);
      const orden = await this.bloquearOrden(tx, ordenId);
      if (!EN_CURSO.includes(orden.estado)) {
        throw conflicto('ORDEN_CAMBIO', 'Esa orden no la tiene ningún asociado.');
      }
      if (orden.pedidoId && orden.estado === EstadoOrden.EN_PROCESO) {
        await this.moverPedido(
          tx,
          orden.pedidoId,
          EstadoPedido.EN_PREPARACION,
          EstadoPedido.CONFIRMADO,
          actor,
          'Se le retiró al asociado',
        );
      }
      await this.soltar(tx, orden, EstadoAsignacion.RETIRADA, motivo, actor);
    });
    return this.detalle(ordenId);
  }

  /**
   * Bodega ya puede con el: el pedido vuelve a Operaciones y aparta como
   * cualquier otro. Si no le alcanza, `registrarVenta` responde 409 y no cambia
   * nada.
   */
  async mandarABodega(ordenId: string, actor: UsuarioAutenticado): Promise<OrdenDetalleDto> {
    await this.prisma.$transaction(async (tx) => {
      const orden = await this.bloquearOrden(tx, ordenId);
      this.exigirSinDueno(orden);
      if (!orden.pedidoId) {
        throw new BadRequestException('Esta orden no es de un pedido: bodega no la puede surtir.');
      }
      const pedido = await tx.pedido.findUniqueOrThrow({
        where: { id: orden.pedidoId },
        include: { items: true },
      });
      const config = await tx.configuracionNegocio.findUnique({ where: { id: 1 } });
      if (
        controlaInventario(config?.controlInventario ?? false, pedido.pedidoAlimentosId !== null)
      ) {
        await this.bodega.registrarVenta(
          tx,
          pedido.id,
          pedido.folio,
          pedido.items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad })),
        );
      }
      await tx.pedido.update({ where: { id: pedido.id }, data: { surteAsociado: false } });
      await tx.ordenAsociado.update({
        where: { id: ordenId },
        data: { estado: EstadoOrden.CANCELADA, motivo: 'Lo surte bodega', venceEn: null },
      });
      await this.auditar(tx, null, actor, 'PEDIDO_A_BODEGA', `Mandó ${orden.folio} a bodega`);
      await registrarEnBitacora(
        tx,
        pedido.id,
        {
          eje: EjeBitacora.PEDIDO,
          estadoAnterior: pedido.estado,
          estadoNuevo: pedido.estado,
          nota: 'Pasó de asociados a bodega',
        },
        actorDe(actor),
      );
    });
    return this.detalle(ordenId);
  }

  /** Se da por bueno: el tramite se paga, o la recarga ya se ejecuto. */
  async validar(
    ordenId: string,
    referencia: string | undefined,
    actor: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    await this.prisma.$transaction(async (tx) => {
      const orden = await this.exigirPorValidar(tx, ordenId);
      const esOperacion = orden.claveOperacion !== null;
      if (esOperacion && !referencia) {
        throw new BadRequestException('Escribe el folio con el que se ejecutó.');
      }
      await tx.ordenAsociado.update({
        where: { id: ordenId },
        data: {
          estado: EstadoOrden.COMPLETADA,
          completadaEn: new Date(),
          referenciaEjecucion: referencia || null,
        },
      });
      if (esOperacion) await this.finanzas.pagarOperacion(tx, ordenId, autorDe(actor));
      else await this.finanzas.liquidarOrden(tx, ordenId, autorDe(actor));
      await this.auditar(
        tx,
        orden.asociadoId!,
        actor,
        'PEDIDO_VALIDADO',
        [`${esOperacion ? 'Se ejecutó' : 'Se validó'} ${orden.folio}`, referencia]
          .filter(Boolean)
          .join(' · ref. '),
      );
    });
    return this.detalle(ordenId);
  }

  /**
   * No se da por bueno. El tramite vuelve al asociado para corregirse; la
   * recarga que no se pudo hacer se cancela y se le regresa lo cobrado.
   */
  async noValidar(
    ordenId: string,
    motivo: string,
    actor: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    await this.prisma.$transaction(async (tx) => {
      const orden = await this.exigirPorValidar(tx, ordenId);
      const esOperacion = orden.claveOperacion !== null;
      await tx.ordenAsociado.update({
        where: { id: ordenId },
        data: esOperacion
          ? { estado: EstadoOrden.CANCELADA, motivo }
          : { estado: EstadoOrden.EN_PROCESO, motivo, cobrado: null },
      });
      if (esOperacion) {
        await this.finanzas.devolverOperacion(tx, ordenId, motivo, autorDe(actor));
      }
      await this.auditar(
        tx,
        orden.asociadoId!,
        actor,
        'PEDIDO_NO_VALIDADO',
        `${esOperacion ? 'No se pudo ejecutar' : 'Se devolvió a corregir'} ${orden.folio}: ${motivo}`,
      );
    });
    return this.detalle(ordenId);
  }

  /** Solo las capturadas a mano: la de un pedido se cancela con el pedido. */
  async cancelar(
    ordenId: string,
    motivo: string | undefined,
    actor: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    await this.prisma.$transaction(async (tx) => {
      const orden = await this.bloquearOrden(tx, ordenId);
      if (orden.pedidoId) {
        throw conflicto(
          'ORDEN_DE_PEDIDO',
          'Cancela el pedido desde Finanzas: su orden se cancela con él.',
        );
      }
      if (![...SIN_DUENO, ...EN_CURSO].includes(orden.estado)) {
        throw conflicto('ORDEN_CAMBIO', 'Esa orden ya se cerró.');
      }
      await tx.ordenAsociado.update({
        where: { id: ordenId },
        data: { estado: EstadoOrden.CANCELADA, motivo: motivo || null, venceEn: null },
      });
      await this.finanzas.liberar(tx, ordenId);
      await this.auditar(
        tx,
        orden.asociadoId,
        actor,
        'PEDIDO_CANCELADO',
        [`Canceló ${orden.folio}`, motivo].filter(Boolean).join(': '),
      );
    });
    return this.detalle(ordenId);
  }

  // ----------------------------------------------------------------
  // Internos
  // ----------------------------------------------------------------

  private static readonly CAPTURABLE = {
    ...ASIGNABLE,
    // Sin pedido no hay donde apartar piezas.
    requiereInventario: false,
    categoria: { plataforma: { ...ASIGNABLE.categoria.plataforma, enTienda: false } },
  } satisfies Prisma.ProductoWhereInput;

  /**
   * Le da la orden a un asociado, todo o nada: comprueba que siga libre y que
   * el siga pudiendo, aparta sus piezas y congela la ganancia (4.3).
   */
  private async tomar(
    tx: Tx,
    ordenId: string,
    asociadoId: string,
    actor: UsuarioAutenticado,
    porAdministrador: boolean,
  ): Promise<void> {
    await this.motor.bloquear(tx);
    const orden = await this.bloquearOrden(tx, ordenId);
    // Doble toque en «Aceptar»: ya es suya.
    if (orden.asociadoId === asociadoId && EN_CURSO.includes(orden.estado)) return;
    if (orden.asociadoId) {
      throw conflicto('ORDEN_NO_DISPONIBLE', 'Otro asociado ya tomó este pedido.');
    }
    const vencida = orden.venceEn !== null && orden.venceEn <= new Date();
    const libre = porAdministrador
      ? SIN_DUENO.includes(orden.estado)
      : OFRECIDAS.includes(orden.estado) && !vencida;
    if (!libre) throw conflicto('ORDEN_NO_DISPONIBLE', 'Este pedido ya no está disponible.');

    // Su fila se bloquea para que dos aceptaciones suyas no pasen de su tope.
    await tx.$queryRaw`SELECT "id" FROM "asociados" WHERE "id" = ${asociadoId} FOR UPDATE`;
    const [yo] = await this.motor.evaluar(tx, ordenId, asociadoId);
    if (!yo) throw new NotFoundException('Asociado no encontrado');
    // El limite lo comprueba `comprometer`, con la cuenta ya bloqueada.
    if (yo.motivo && yo.motivo !== SIN_CREDITO)
      throw conflicto('NO_ELEGIBLE', `No se puede asignar: ${yo.motivo}.`);
    if (!porAdministrador) {
      const previa = await tx.asignacionPedido.findUnique({
        where: { ordenId_asociadoId: { ordenId, asociadoId } },
      });
      if (previa && previa.estado !== EstadoAsignacion.CANDIDATO) {
        throw conflicto('ORDEN_NO_DISPONIBLE', 'Este pedido ya no está disponible para ti.');
      }
    }
    if (orden.pedidoId) await this.exigirPedidoVivo(tx, orden.pedidoId);

    const lineas = await tx.ordenAsociadoLinea.findMany({
      where: { ordenId },
      include: { producto: true },
    });
    if (orden.pedidoId) {
      const fisicas = lineas.filter((l) => l.producto.requiereInventario);
      if (fisicas.length > 0) {
        await this.reservas.reservar(tx, asociadoId, orden.pedidoId, fisicas);
      }
    }
    let total = new Prisma.Decimal(0);
    for (const linea of lineas) {
      const regla = await tx.reglaComision.findFirst({
        where: { productoId: linea.productoId, vigenteHasta: null },
      });
      if (!regla) {
        throw conflicto('SIN_GANANCIA', `${linea.nombre} no tiene ganancia configurada.`);
      }
      const { ganancia, comision, neto } = cuentasDeLinea(regla, {
        cantidad: linea.cantidad,
        precioUnitario: linea.precioUnitario,
        costoBase: linea.producto.precioCosto,
      });
      total = total.add(neto);
      await tx.ordenAsociadoLinea.update({
        where: { id: linea.id },
        data: { reglaId: regla.id, ganancia, comision },
      });
    }
    await tx.ordenAsociado.update({
      where: { id: ordenId },
      data: {
        estado: EstadoOrden.ACEPTADA,
        asociadoId,
        ganancia: total,
        aceptadaEn: new Date(),
        venceEn: null,
      },
    });
    await this.finanzas.comprometer(tx, ordenId);
    const datos = {
      estado: EstadoAsignacion.ACEPTADA,
      distanciaKm: yo.distanciaKm,
      motivo: null,
      asignadoPorNombre: porAdministrador ? actor.nombre : null,
      resueltoEn: new Date(),
    };
    await tx.asignacionPedido.upsert({
      where: { ordenId_asociadoId: { ordenId, asociadoId } },
      create: { ordenId, asociadoId, ...datos },
      update: datos,
    });
    await this.auditar(
      tx,
      asociadoId,
      actor,
      porAdministrador ? 'PEDIDO_ASIGNADO' : 'PEDIDO_ACEPTADO',
      `${porAdministrador ? 'Se le asignó' : 'Aceptó'} ${orden.folio} · ganancia $${total.toFixed(2)}`,
    );
  }

  /** La orden deja de ser de su asociado y se vuelve a ofrecer. */
  private async soltar(
    tx: Tx,
    orden: { id: string; folio: string; pedidoId: string | null; asociadoId: string | null },
    asignacion: EstadoAsignacion,
    motivo: string | undefined,
    actor: UsuarioAutenticado,
  ): Promise<void> {
    const asociadoId = orden.asociadoId!;
    const retirada = asignacion === EstadoAsignacion.RETIRADA;
    if (orden.pedidoId) await this.reservas.liberar(tx, orden.pedidoId);
    await this.finanzas.liberar(tx, orden.id);
    await tx.ordenAsociadoLinea.updateMany({
      where: { ordenId: orden.id },
      data: { reglaId: null, ganancia: null, comision: null },
    });
    await tx.ordenAsociado.update({
      where: { id: orden.id },
      data: {
        estado: EstadoOrden.NUEVA,
        asociadoId: null,
        ganancia: null,
        aceptadaEn: null,
        iniciadaEn: null,
        motivo: null,
      },
    });
    await this.marcar(tx, orden.id, asociadoId, asignacion, motivo);
    await this.auditar(
      tx,
      asociadoId,
      actor,
      retirada ? 'PEDIDO_RETIRADO' : 'PEDIDO_DEVUELTO',
      [`${retirada ? 'Se le retiró' : 'Devolvió'} ${orden.folio}`, motivo]
        .filter(Boolean)
        .join(': '),
    );
    await this.motor.ofrecer(tx, orden.id);
  }

  private async quedaAlguien(tx: Tx, ordenId: string): Promise<boolean> {
    const descartados = await tx.asignacionPedido.findMany({
      where: { ordenId, estado: { not: EstadoAsignacion.CANDIDATO } },
      select: { asociadoId: true },
    });
    const fuera = new Set(descartados.map((d) => d.asociadoId));
    return (await this.motor.evaluar(tx, ordenId)).some(
      (e) => e.motivo === null && !fuera.has(e.asociado.id),
    );
  }

  /** El pedido primero y la orden despues, como la cancelacion de Finanzas. */
  private async bloquearOrden(tx: Tx, id: string) {
    const previa = await tx.ordenAsociado.findUnique({
      where: { id },
      select: { pedidoId: true },
    });
    if (!previa) throw new NotFoundException('Orden no encontrada');
    if (previa.pedidoId) await FlujoPedidosService.bloquearFila(tx, previa.pedidoId);
    await tx.$queryRaw`SELECT "id" FROM "ordenes_asociados" WHERE "id" = ${id} FOR UPDATE`;
    return tx.ordenAsociado.findUniqueOrThrow({ where: { id } });
  }

  private async exigirMia(tx: Tx, ordenId: string, asociadoId: string, estado: EstadoOrden) {
    const orden = await this.bloquearOrden(tx, ordenId);
    // De otro es como si no existiera: no se le dice ni que hay una.
    if (orden.asociadoId !== asociadoId) throw new NotFoundException('Orden no encontrada');
    if (orden.estado !== estado) {
      throw conflicto('ORDEN_CAMBIO', 'El pedido cambió mientras tanto. Actualiza la pantalla.');
    }
    return orden;
  }

  private async exigirPorValidar(tx: Tx, ordenId: string) {
    const orden = await this.bloquearOrden(tx, ordenId);
    if (orden.estado !== EstadoOrden.POR_VALIDAR) {
      throw conflicto('ORDEN_CAMBIO', 'Esa orden no está esperando validación.');
    }
    return orden;
  }

  /** `AS000001`: lo que no viene de un pedido lleva su propia numeracion. */
  private async folioNuevo(tx: Tx): Promise<string> {
    const [{ nextval }] = await tx.$queryRaw<
      { nextval: bigint }[]
    >`SELECT nextval('ordenes_asociados_folio_seq')`;
    return `AS${String(nextval).padStart(6, '0')}`;
  }

  private exigirSinDueno(orden: { estado: EstadoOrden }): void {
    if (!SIN_DUENO.includes(orden.estado)) {
      throw conflicto('ORDEN_CAMBIO', 'Esa orden ya la tiene un asociado o ya se cerró.');
    }
  }

  private async exigirPedidoVivo(tx: Tx, pedidoId: string) {
    const pedido = await tx.pedido.findUniqueOrThrow({ where: { id: pedidoId } });
    if (pedido.estadoPago === EstadoPago.CANCELADO) {
      throw conflicto('PEDIDO_CANCELADO', 'El pedido se canceló.');
    }
    if (pedido.estadoPago === EstadoPago.RETENER) {
      throw conflicto('PAGO_RETENIDO', 'Finanzas retuvo el pedido: espera a que lo libere.');
    }
    return pedido;
  }

  /**
   * El eje fisico del pedido. Un asociado no pasa por los pasos de bodega y de
   * ruta, asi que va directo de preparacion a entregado; el candado del pago al
   * entregar es el mismo de siempre.
   */
  private async moverPedido(
    tx: Tx,
    pedidoId: string,
    de: EstadoPedido,
    a: EstadoPedido,
    actor: UsuarioAutenticado,
    nota?: string,
  ): Promise<void> {
    const atras = a === EstadoPedido.CONFIRMADO;
    if (!atras) {
      const pedido = await this.exigirPedidoVivo(tx, pedidoId);
      if (a === EstadoPedido.ENTREGADO && !pagoCubierto(pedido.metodoPago, pedido.estadoPago)) {
        throw conflicto('PAGO_NO_CUBIERTO', 'Falta confirmar el pago: todavía no lo entregues.');
      }
    }
    await FlujoPedidosService.aplicar(
      tx,
      pedidoId,
      { de, a, seccion: 'asociados', exigeLiberado: true },
      actorDe(actor),
      nota,
    );
  }

  private async marcar(
    tx: Tx,
    ordenId: string,
    asociadoId: string,
    estado: EstadoAsignacion,
    motivo?: string,
  ): Promise<void> {
    const datos = { estado, motivo: motivo || null, resueltoEn: new Date() };
    await tx.asignacionPedido.upsert({
      where: { ordenId_asociadoId: { ordenId, asociadoId } },
      create: { ordenId, asociadoId, ...datos },
      update: datos,
    });
  }

  private async auditar(
    tx: Tx,
    /** Null: todavia no es de nadie. */
    asociadoId: string | null,
    actor: UsuarioAutenticado,
    accion: string,
    detalle: string,
  ): Promise<void> {
    await auditar(tx, actor, { asociadoId, accion, detalle });
  }

  // ----------------------------------------------------------------
  // Al cable
  // ----------------------------------------------------------------

  private static base(o: OrdenLeida): OrdenBaseDto {
    const hoy = o.ganancia ? null : OrdenesAsociadosService.cuentasHoy(o);
    return {
      id: o.id,
      folio: o.folio,
      categoria: o.plataforma.nombre,
      estado: o.estado,
      lineas: o.lineas.map((l) => ({
        nombre: l.nombre,
        unidad: l.unidad,
        cantidad: l.cantidad,
        instrucciones: l.instrucciones,
      })),
      instrucciones: o.instrucciones,
      tiempoEstimado: o.tiempoEstimado,
      ganancia: (o.ganancia ?? hoy?.neto)?.toNumber() ?? null,
      importe: o.lineas
        .reduce(
          (s, l) => s.plus(importeDeLinea(l.precioUnitario, l.cantidad)),
          new Prisma.Decimal(0),
        )
        .toNumber(),
      comision: (
        hoy?.comision ?? o.lineas.reduce((s, l) => s.plus(l.comision ?? 0), new Prisma.Decimal(0))
      ).toNumber(),
      vendeLoSuyo: o.lineas.some(
        (l) =>
          modeloDe(l.regla?.modeloFinanciero ?? l.producto.modeloFinanciero).vendeLoSuyo === true,
      ),
      cuentaDestino: o.cuentaDestino,
      motivo: o.motivo,
      venceEn: o.venceEn?.toISOString() ?? null,
      creadoEn: o.creadoEn.toISOString(),
    };
  }

  /** Lo que le quedaria y pagaria quien la acepte ahora. */
  private static cuentasHoy(
    o: OrdenLeida,
  ): { neto: Prisma.Decimal; comision: Prisma.Decimal } | null {
    let neto = new Prisma.Decimal(0);
    let comision = new Prisma.Decimal(0);
    for (const { producto: p, cantidad, precioUnitario } of o.lineas) {
      const condiciones = condicionesDe(p);
      if (!condiciones) return null;
      const cuentas = cuentasDeLinea(condiciones, {
        cantidad,
        precioUnitario,
        costoBase: p.precioCosto,
      });
      neto = neto.plus(cuentas.neto);
      comision = comision.plus(cuentas.comision);
    }
    return { neto, comision };
  }

  private static paraAsociado(o: OrdenLeida, distancia: number | null): OrdenDelAsociadoDto {
    const atiende = EN_CURSO.includes(o.estado);
    const p = o.pedido;
    return {
      ...OrdenesAsociadosService.base(o),
      zona: [o.colonia, o.cp && `CP ${o.cp}`].filter(Boolean).join(', ') || null,
      distanciaKm: distancia,
      entrega: atiende
        ? {
            nombre: o.contactoNombre,
            telefono: o.contactoTelefono,
            direccion: o.direccion,
            referencias: o.referencias,
            lat: o.lat?.toNumber() ?? null,
            lng: o.lng?.toNumber() ?? null,
            porCobrar: efectivoPorCobrar(o).toNumber(),
          }
        : null,
      bloqueo:
        !atiende || !p
          ? null
          : p.estadoPago === EstadoPago.RETENER
            ? 'Finanzas retuvo el pedido: espera a que lo libere.'
            : o.estado === EstadoOrden.EN_PROCESO && !pagoCubierto(p.metodoPago, p.estadoPago)
              ? 'Falta confirmar el pago: todavía no lo entregues.'
              : null,
    };
  }

  private static paraPanel(o: OrdenLeida): OrdenEnPanelDto {
    return {
      ...OrdenesAsociadosService.base(o),
      dePedido: o.pedidoId !== null,
      asociado: o.asociado && {
        id: o.asociado.id,
        nombre: o.asociado.nombreProveedor ?? o.asociado.nombreCompleto ?? o.asociado.telefono,
      },
      direccion: o.direccion,
      contactoNombre: o.contactoNombre,
      contactoTelefono: o.contactoTelefono,
      referencias: o.referencias,
      referenciaEjecucion: o.referenciaEjecucion,
    };
  }
}
