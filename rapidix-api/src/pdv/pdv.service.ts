import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  ConceptoIngreso,
  EjeBitacora,
  EstadoCorte,
  EstadoPago,
  EstadoPedido,
  MetodoEntrega,
  MetodoPago,
  Prisma,
  RolUsuario,
  TurnoPdv,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { ConfiguracionService } from '../configuracion/configuracion.service';
import {
  CatalogoRecomendadoDto,
  FamiliaRecomendadaDto,
  ProductoRecomendadoDto,
  RecomendacionesService,
} from '../catalogo/recomendaciones.service';
import { actorDe, registrarEnBitacora } from '../pedidos/bitacora';
import { CarritoService, PrevisualizacionCarritoDto } from '../pedidos/carrito.service';
import { DireccionEntregaDto } from '../pedidos/dto/carrito.dto';
import { FinanzasService } from '../pedidos/finanzas.service';
import {
  ESTADOS_POR_SURTIR,
  FlujoPedidosService,
  PedidoEnPantallaDto,
} from '../pedidos/flujo-pedidos.service';
import { IngresosService } from '../ingresos/ingresos.service';
import { FiltroCortes } from '../rutas/cortes.service';
import { RegistrarAbonoDto } from '../rutas/dto/corte.dto';
import {
  abonoPendiente,
  adeudoDelCorte,
  CorteEnCuenta,
  estadoTrasAceptar,
  TOLERANCIA,
} from '../rutas/estado-del-corte';
import { PedidoDto, PedidosService, UltimoPedidoDto } from '../pedidos/pedidos.service';
import { TiendasService } from '../tiendas/tiendas.service';
import { avisoDeFaltante, faltantesQueBloquean } from '../tiendas/venta-sin-inventario';
import {
  PedidoDelTurno,
  productosEntregados,
  salioDelMostrador,
  productosVendidos,
  totalesDelTurno,
} from './corte-de-caja';
import { bloqueoDeCorreccion, saldoTrasCancelar } from './correccion';
import {
  AbrirTurnoDto,
  CorteDeCajaDto,
  CrearPedidoPdvDto,
  PrevisualizarPdvDto,
  RegistrarClienteDto,
} from './dto/pdv.dto';

const Decimal = Prisma.Decimal;

/** El cliente tal como lo necesita el mostrador. */
export interface ClientePdvDto {
  id: string;
  nombre: string;
  telefono: string;
  /** Todavia no ha comprado: es un prospecto, y este pedido lo convierte. */
  esNuevo: boolean;
  saldoBilletera: number;
  /** La direccion de su perfil en una linea, o `null` si no esta completa. */
  direccion: string | null;
  /**
   * Tiene credito: pagar en caja le es opcional; si no paga, su pedido nace a
   * credito. Un prospecto nunca lo tiene.
   */
  credito: boolean;
}

export interface TurnoDto {
  id: string;
  folio: string;
  tienda: { id: string; nombre: string };
  cajero: string;
  abiertoEn: string;
  /** `null` mientras el turno sigue abierto. */
  cerradoEn: string | null;
  totales: {
    pedidos: number;
    cobrados: number;
    porEntregar: number;
    aDomicilio: number;
    cancelados: number;
    ventas: number;
    efectivo: number;
    transferencia: number;
    billetera: number;
    /** Los que salieron a credito y lo que valen: no son dinero de la caja. */
    aCredito: number;
    credito: number;
    /** Cobrados mas a credito, y lo que suman todas las formas de pago. */
    vendidos: number;
    totalVendido: number;
  };
  /** Lo que el cajero conto en el corte. */
  efectivoDeclarado: number | null;
  /** Declarado menos calculado: negativo es faltante. */
  diferencia: number | null;
  notas: string | null;
  /** En que va el corte en Finanzas. `null` mientras el turno sigue abierto. */
  corte: CorteDeTurnoDto | null;
}

/** El corte de caja visto desde Finanzas: lo aceptado, lo que falta y sus abonos. */
export interface CorteDeTurnoDto {
  estado: EstadoCorte;
  /** El dinero aceptado al revisar el corte. `null` mientras Finanzas no lo acepte. */
  efectivoRecibido: number | null;
  recibidoEn: string | null;
  recibidoPorNombre: string | null;
  /**
   * El adeudo del cajero: lo calculado menos el dinero aceptado y los abonos
   * aceptados. Cero mientras Finanzas no acepte el dinero.
   */
  saldoPendiente: number;
  /**
   * Lo que "Aceptar dinero" aceptaria ahora: lo declarado si el corte sigue
   * sin aceptar, el abono pendiente si lo hay, o `null` si no hay dinero
   * esperando.
   */
  dineroPorAceptar: number | null;
  abonos: {
    id: string;
    monto: number;
    registradoPorNombre: string;
    nota: string | null;
    creadoEn: string;
    /** `null` mientras Finanzas no lo acepte: aun no cuenta contra el adeudo. */
    aceptadoEn: string | null;
  }[];
}

/** Los cortes de caja de una pestana de Finanzas, con cuantos hay en cada una. */
export interface ListadoCortesDeCajaDto {
  turnos: TurnoDto[];
  conteos: Record<FiltroCortes, number>;
}

/** Las mismas pestanas que los cortes de ruta: una por estatus. */
const WHERE_CORTES_DE_CAJA: Record<FiltroCortes, Prisma.TurnoPdvWhereInput> = {
  [FiltroCortes.POR_ACEPTAR]: { estadoCorte: EstadoCorte.LIQUIDADO },
  [FiltroCortes.CON_ADEUDO]: { estadoCorte: EstadoCorte.ACEPTADO },
  [FiltroCortes.CERRADOS]: { estadoCorte: EstadoCorte.CERRADO },
};

/** El catalogo de la Tienda con lo que esa tienda puede vender de cada producto. */
export type CatalogoPdvDto = Omit<CatalogoRecomendadoDto, 'familias'> & {
  /**
   * La tienda vende sin inventario: `enTienda` deja de ser tope y lo que falte
   * se queda debiendo. Lo que ella deshabilito sigue saliendo agotado.
   */
  ventaSinInventario: boolean;
  familias: (Omit<FamiliaRecomendadaDto, 'productos'> & {
    /** `agotado` ya dice si la tienda no lo vende; `enTienda` es lo que tiene libre. */
    productos: (ProductoRecomendadoDto & { enTienda: number })[];
  })[];
};

/** Un producto con todo lo que el turno entrego de el en el mostrador. */
export interface ProductoEntregadoDto {
  productoId: string;
  nombre: string;
  unidad: string;
  cantidad: number;
  importe: number;
}

export type TurnoConPedidosDto = TurnoDto & {
  pedidos: PedidoDto[];
  /** Lo que salio de la tienda, sumado por producto. */
  productosEntregados: ProductoEntregadoDto[];
  /** Lo que el turno vendio, del mas vendido al menos: ver `productosVendidos`. */
  productosVendidos: ProductoEntregadoDto[];
  /**
   * Los ids de los pedidos que todavia se pueden corregir (`bloqueoDeCorreccion`).
   * Vacio en un turno cortado. Lo decide la API para que el boton «Editar» no
   * lleve copia de la regla.
   */
  corregibles: string[];
};

/** Un pedido del turno abierto en la caja para corregirlo. */
export interface CorreccionPdvDto {
  pedido: { id: string; folio: string; entregado: boolean };
  /** Con el monedero que le quedara al cancelar el pedido equivocado. */
  cliente: ClientePdvDto;
  items: { productoId: string; cantidad: number }[];
  metodoEntrega: MetodoEntrega;
  metodoPago: MetodoPago;
  /** Lo que pago con su monedero. */
  usarBilletera: number;
  /** La casilla "Requiere factura" del pedido: la caja la abre como estaba. */
  requiereFactura: boolean;
}

const INCLUIR_TURNO = {
  tienda: { select: { id: true, nombre: true } },
  pedidos: {
    select: {
      estado: true,
      estadoPago: true,
      metodoPago: true,
      metodoEntrega: true,
      total: true,
      pagadoConBilletera: true,
    },
  },
  abonos: { orderBy: { creadoEn: 'asc' } },
} satisfies Prisma.TurnoPdvInclude;

type TurnoCompleto = Prisma.TurnoPdvGetPayload<{ include: typeof INCLUIR_TURNO }>;

/** Los campos del perfil de los que sale la direccion de un envio. */
const CAMPOS_DIRECCION = {
  id: true,
  nombre: true,
  telefono: true,
  quienRecibe: true,
  calle: true,
  colonia: true,
  cp: true,
  ciudad: true,
  estado: true,
  referencias: true,
  lat: true,
  lng: true,
} as const;

type PerfilConDireccion = Prisma.ProspectoGetPayload<{ select: typeof CAMPOS_DIRECCION }>;

const LIMITE_TURNOS = 60;
/** Cuantos telefonos se proponen mientras el cajero teclea. */
const LIMITE_SUGERENCIAS = 6;
const LIMITE_PEDIDOS = 500;

/**
 * El punto de venta: turnos de caja, los pedidos que se capturan, se
 * entregan y se cobran en el mostrador, y los de la app que el cliente pasa a
 * recoger a la tienda.
 *
 * No repite nada del checkout. El carrito se valora con `CarritoService` y el
 * pedido lo crea `PedidosService.crear`, los mismos que usa la app: aqui solo
 * se decide para que cliente, en que turno y quien lo firma.
 */
@Injectable()
export class PdvService {
  private readonly logger = new Logger(PdvService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pedidos: PedidosService,
    private readonly carrito: CarritoService,
    private readonly finanzas: FinanzasService,
    private readonly recomendaciones: RecomendacionesService,
    private readonly tiendas: TiendasService,
    private readonly configuracion: ConfiguracionService,
    private readonly ingresos: IngresosService,
  ) {}

  // ----------------------------------------------------------------
  // Turnos
  // ----------------------------------------------------------------

  /** El turno abierto de quien pregunta en esa tienda, con sus pedidos, o `null`. */
  async turnoAbierto(
    tiendaId: string,
    usuario: UsuarioAutenticado,
  ): Promise<TurnoConPedidosDto | null> {
    const turno = await this.prisma.turnoPdv.findFirst({
      where: { tiendaId, cajeroId: usuario.sub, cerradoEn: null },
      include: INCLUIR_TURNO,
    });
    return turno ? this.conPedidos(turno) : null;
  }

  /**
   * "Crear turno". Tener ya uno abierto en esa tienda es 409 `TURNO_ABIERTO`;
   * el indice parcial `turnos_pdv_uno_abierto_por_tienda` es quien de verdad
   * lo impide, y su P2002 se traduce al mismo codigo. En otra tienda si puede
   * abrir: cada tienda lleva su caja.
   */
  async abrir(dto: AbrirTurnoDto, usuario: UsuarioAutenticado): Promise<TurnoConPedidosDto> {
    const tienda = await this.tiendas.exigir(dto.tiendaId);
    if (!tienda.activa) {
      throw new ConflictException({
        statusCode: 409,
        code: 'TIENDA_INACTIVA',
        message: `La tienda «${tienda.nombre}» está desactivada.`,
      });
    }

    try {
      const turno = await this.prisma.$transaction(async (tx) =>
        tx.turnoPdv.create({
          data: {
            folio: await PdvService.siguienteFolio(tx),
            tiendaId: tienda.id,
            cajeroId: usuario.sub,
            cajeroNombre: usuario.nombre,
          },
          include: INCLUIR_TURNO,
        }),
      );
      this.logger.log(`Turno ${turno.folio} abierto en ${tienda.nombre} por ${usuario.nombre}`);
      return {
        ...PdvService.aDto(turno),
        pedidos: [],
        productosEntregados: [],
        productosVendidos: [],
        corregibles: [],
      };
    } catch (fallo) {
      if (fallo instanceof Prisma.PrismaClientKnownRequestError && fallo.code === 'P2002') {
        throw new ConflictException({
          statusCode: 409,
          code: 'TURNO_ABIERTO',
          message:
            'Ya tienes un turno abierto en esta tienda: haz su corte de caja antes de crear otro.',
        });
      }
      throw fallo;
    }
  }

  /**
   * Corte de caja: los turnos de esa tienda, del mas reciente al mas viejo. El
   * cajero ve los suyos; el administrador, los de todos.
   */
  async listar(tiendaId: string, usuario: UsuarioAutenticado): Promise<TurnoDto[]> {
    const turnos = await this.prisma.turnoPdv.findMany({
      where: { tiendaId, ...(!PdvService.esAdmin(usuario) && { cajeroId: usuario.sub }) },
      include: INCLUIR_TURNO,
      orderBy: { abiertoEn: 'desc' },
      take: LIMITE_TURNOS,
    });
    return turnos.map((t) => PdvService.aDto(t));
  }

  async detalle(id: string, usuario: UsuarioAutenticado): Promise<TurnoConPedidosDto> {
    const turno = await this.prisma.turnoPdv.findUnique({ where: { id }, include: INCLUIR_TURNO });
    if (!turno) throw new NotFoundException('Turno no encontrado');
    PdvService.exigirPropio(turno, usuario);
    return this.conPedidos(turno);
  }

  /**
   * El corte de caja: cierra el turno y congela lo que el sistema dice que hay
   * en efectivo junto a lo que el cajero conto.
   *
   * No se cierra con pedidos para llevar sin entregar (409
   * `TURNO_CON_PENDIENTES`): su dinero no esta ni cobrado ni descartado, y el
   * corte saldria con una cifra que cambiaria despues.
   *
   * Nace LIQUIDADO: desde aqui lo ve Finanzas en "Por aceptar", y hasta que lo
   * acepta ese efectivo no esta en Ingresos.
   */
  async cerrar(
    id: string,
    dto: CorteDeCajaDto,
    usuario: UsuarioAutenticado,
  ): Promise<TurnoConPedidosDto> {
    const cerrado = await this.prisma.$transaction(async (tx) => {
      // Bloqueada: un pedido no puede entregarse a medio corte, ni al reves.
      const turno = await PdvService.bloquearAbierto(tx, id, usuario);
      const totales = totalesDelTurno(turno.pedidos);
      if (totales.porEntregar > 0) {
        throw new ConflictException({
          statusCode: 409,
          code: 'TURNO_CON_PENDIENTES',
          message: `Hay ${totales.porEntregar} pedido(s) sin entregar: entrégalos o pide a Finanzas que los cancele antes del corte.`,
        });
      }
      return tx.turnoPdv.update({
        where: { id },
        data: {
          cerradoEn: new Date(),
          efectivoCalculado: totales.efectivo,
          efectivoDeclarado: new Decimal(dto.efectivoDeclarado),
          notas: dto.notas?.trim() || null,
          estadoCorte: EstadoCorte.LIQUIDADO,
        },
        include: INCLUIR_TURNO,
      });
    });
    this.logger.log(`Corte de caja del turno ${cerrado.folio} por ${usuario.nombre}`);
    return this.conPedidos(cerrado);
  }

  // ----------------------------------------------------------------
  // El dinero del corte, despues de hecho
  // ----------------------------------------------------------------

  /**
   * "Corregir lo que declare": el cajero conto mal, o aparecio el billete que
   * faltaba. Pisa lo declarado; solo mientras Finanzas no lo acepte (409
   * `DINERO_YA_ACEPTADO`): aceptado ya es un ingreso, y lo que falte se cubre
   * con abonos.
   */
  async corregirDeclarado(
    id: string,
    dto: CorteDeCajaDto,
    usuario: UsuarioAutenticado,
  ): Promise<TurnoDto> {
    await this.prisma.$transaction(async (tx) => {
      const turno = await PdvService.bloquearCortado(tx, id);
      PdvService.exigirPropio(turno, usuario);
      if (turno.recibidoEn !== null) {
        throw PdvService.conflicto(
          'DINERO_YA_ACEPTADO',
          'Finanzas ya aceptó ese dinero: lo que falte se entrega como abono.',
        );
      }
      await tx.turnoPdv.update({
        where: { id },
        data: {
          efectivoDeclarado: new Decimal(dto.efectivoDeclarado),
          ...(dto.notas !== undefined && { notas: dto.notas.trim() || null }),
        },
      });
    });
    return this.dtoDe(id);
  }

  /**
   * El cajero entrega mas dinero contra el adeudo de su corte. Como el abono
   * del repartidor: nace pendiente, no baja el adeudo hasta que Finanzas lo
   * acepta, y mientras tanto el corte vuelve a LIQUIDADO. Solo cabe uno
   * pendiente (409 `ABONO_PENDIENTE`), solo con el corte ya aceptado (409
   * `CORTE_SIN_ACEPTAR`: antes se corrige lo declarado) y nunca por mas de lo
   * que falta (409 `ABONO_EXCEDE_FALTANTE`).
   */
  async abonar(id: string, dto: RegistrarAbonoDto, usuario: UsuarioAutenticado): Promise<TurnoDto> {
    await this.prisma.$transaction(async (tx) => {
      // Bloqueado: dos abonos a la vez leerian el mismo adeudo y juntos lo pasarian.
      const turno = await PdvService.bloquearCortado(tx, id);
      PdvService.exigirPropio(turno, usuario);

      if (abonoPendiente(turno.abonos)) {
        throw PdvService.conflicto(
          'ABONO_PENDIENTE',
          'Ya hay un abono esperando a que Finanzas lo acepte. ' +
            'Si te equivocaste, cancélalo y regístralo de nuevo.',
        );
      }
      if (turno.recibidoEn === null) {
        throw PdvService.conflicto(
          'CORTE_SIN_ACEPTAR',
          'Finanzas todavía no acepta ese corte: corrige lo que declaraste.',
        );
      }

      const adeudo = adeudoDelCorte(PdvService.enCuenta(turno));
      const monto = new Decimal(dto.monto);
      if (monto.gt(adeudo.add(TOLERANCIA))) {
        throw PdvService.conflicto(
          'ABONO_EXCEDE_FALTANTE',
          adeudo.isZero()
            ? 'Ese corte ya está saldado: no hay nada que abonar.'
            : `El abono pasa de lo que falta: quedan $${adeudo.toFixed(2)}.`,
        );
      }

      await tx.turnoAbono.create({
        data: {
          turnoId: id,
          monto,
          registradoPorId: usuario.sub,
          registradoPorNombre: usuario.nombre,
          nota: dto.nota?.trim() || null,
        },
      });
      await tx.turnoPdv.update({
        where: { id },
        data: {
          estadoCorte: estadoTrasAceptar({
            ...PdvService.enCuenta(turno),
            abonos: [...turno.abonos, { monto, aceptadoEn: null }],
          }),
        },
      });
    });
    return this.dtoDe(id);
  }

  /**
   * Cancela el abono pendiente: se equivoco de monto o ese dinero no llego a
   * Finanzas. Se borra —nunca conto— y el corte vuelve al estatus que tenia.
   * Uno aceptado ya es un ingreso y no se toca (409 `ABONO_YA_ACEPTADO`).
   */
  async cancelarAbono(id: string, abonoId: string, usuario: UsuarioAutenticado): Promise<TurnoDto> {
    await this.prisma.$transaction(async (tx) => {
      const turno = await PdvService.bloquearCortado(tx, id);
      PdvService.exigirPropio(turno, usuario);

      const abono = turno.abonos.find((a) => a.id === abonoId);
      if (!abono) throw new NotFoundException('Abono no encontrado');
      if (abono.aceptadoEn !== null) {
        throw PdvService.conflicto(
          'ABONO_YA_ACEPTADO',
          'Finanzas ya aceptó ese abono: ya no se puede cancelar.',
        );
      }

      await tx.turnoAbono.delete({ where: { id: abonoId } });
      await tx.turnoPdv.update({
        where: { id },
        data: {
          estadoCorte: estadoTrasAceptar({
            ...PdvService.enCuenta(turno),
            abonos: turno.abonos.filter((a) => a.id !== abonoId),
          }),
        },
      });
    });
    return this.dtoDe(id);
  }

  // ----------------------------------------------------------------
  // Finanzas -> Cortes: los cortes de caja
  // ----------------------------------------------------------------

  /** Los cortes de caja de una pestana, de todas las tiendas, con sus conteos. */
  async cortesParaFinanzas(filtro: FiltroCortes, limite: number): Promise<ListadoCortesDeCajaDto> {
    const [turnos, ...cuentas] = await Promise.all([
      this.prisma.turnoPdv.findMany({
        where: WHERE_CORTES_DE_CAJA[filtro],
        orderBy: { cerradoEn: 'desc' },
        take: limite,
        include: INCLUIR_TURNO,
      }),
      ...Object.values(FiltroCortes).map((f) =>
        this.prisma.turnoPdv.count({ where: WHERE_CORTES_DE_CAJA[f] }),
      ),
    ]);
    const conteos = Object.fromEntries(
      Object.values(FiltroCortes).map((f, i) => [f, cuentas[i]]),
    ) as Record<FiltroCortes, number>;

    return { turnos: turnos.map((t) => PdvService.aDto(t)), conteos };
  }

  /** Un corte de caja abierto en Finanzas, con los pedidos de los que sale cada cifra. */
  async corteParaFinanzas(id: string): Promise<TurnoConPedidosDto> {
    const turno = await this.prisma.turnoPdv.findUnique({ where: { id }, include: INCLUIR_TURNO });
    // Un turno abierto no es un corte: para Finanzas todavia no existe.
    if (!turno || turno.cerradoEn === null) throw new NotFoundException('Corte no encontrado');
    return this.conPedidos(turno);
  }

  /**
   * "Aceptar dinero": Finanzas conto lo que el cajero entrega y es lo que
   * dijo. No captura otra cifra: acepta la que esta escrita, y si no coincide
   * con lo que tiene en la mano, el cajero la corrige.
   *
   * Acepta el dinero que este pendiente: el del corte la primera vez —lo
   * declarado pasa a ser el dinero aceptado y de ahi sale el adeudo—, o el
   * abono que el cajero registro despues. Cada uno deja su renglon en
   * Ingresos, en la misma transaccion.
   *
   * En caja no hay mercancia que revisar, asi que aceptar el dinero es aceptar
   * el corte: queda CERRADO si cubre lo que dice el sistema y ACEPTADO, con
   * adeudo, si no. **Quien acepta no puede ser el cajero del turno**, salvo el
   * administrador (409 `RECIBE_EL_MISMO`).
   */
  async aceptarDinero(id: string, usuario: UsuarioAutenticado): Promise<TurnoDto> {
    await this.prisma.$transaction(async (tx) => {
      // Bloqueado: dos pulsaciones a la vez aceptarian el mismo dinero dos veces.
      const turno = await PdvService.bloquearCortado(tx, id);
      if (turno.cajeroId === usuario.sub && !PdvService.esAdmin(usuario)) {
        throw PdvService.conflicto(
          'RECIBE_EL_MISMO',
          'No puedes aceptar tu propio corte: tiene que revisarlo alguien más.',
        );
      }

      const ahora = new Date();
      let efectivoRecibido = turno.efectivoRecibido;
      let abonos = turno.abonos;
      let aceptado: Prisma.Decimal;

      if (turno.recibidoEn === null) {
        aceptado = turno.efectivoDeclarado ?? new Decimal(0);
        efectivoRecibido = aceptado;
        await this.ingresos.registrar(tx, {
          concepto: ConceptoIngreso.PDV,
          referencia: turno.folio,
          monto: aceptado,
          metodo: MetodoPago.EFECTIVO,
          registradoPorId: usuario.sub,
          turnoPdvId: id,
        });
      } else {
        const pendiente = abonoPendiente(turno.abonos);
        if (!pendiente) {
          throw PdvService.conflicto(
            'SIN_DINERO_POR_ACEPTAR',
            'Ese corte no tiene dinero por aceptar.',
          );
        }
        aceptado = pendiente.monto;
        await tx.turnoAbono.update({
          where: { id: pendiente.id },
          data: {
            aceptadoEn: ahora,
            aceptadoPorId: usuario.sub,
            aceptadoPorNombre: usuario.nombre,
          },
        });
        abonos = turno.abonos.map((a) => (a.id === pendiente.id ? { ...a, aceptadoEn: ahora } : a));
        await this.ingresos.registrar(tx, {
          concepto: ConceptoIngreso.PDV,
          referencia: turno.folio,
          monto: aceptado,
          metodo: MetodoPago.EFECTIVO,
          nota: pendiente.nota,
          registradoPorId: usuario.sub,
          turnoPdvId: id,
          turnoAbonoId: pendiente.id,
        });
      }

      const recibidoEn = turno.recibidoEn ?? ahora;
      await tx.turnoPdv.update({
        where: { id },
        data: {
          ...(turno.recibidoEn === null && {
            efectivoRecibido,
            recibidoEn,
            recibidoPorId: usuario.sub,
            recibidoPorNombre: usuario.nombre,
          }),
          estadoCorte: estadoTrasAceptar({
            ...PdvService.enCuenta(turno),
            montoRecibido: efectivoRecibido,
            entregaAceptadaEn: recibidoEn,
            abonos,
          }),
        },
      });

      this.logger.log(
        `Dinero del corte de caja ${turno.folio} aceptado por ${usuario.nombre}: ` +
          `$${aceptado.toFixed(2)} (${turno.recibidoEn === null ? 'corte' : 'abono'})`,
      );
    });
    return this.dtoDe(id);
  }

  // ----------------------------------------------------------------
  // Clientes
  // ----------------------------------------------------------------

  /**
   * El cliente de ese telefono, o `null`: no es un 404, es que hay que pedirle
   * su nombre. Busca en las dos tablas, como el perfil.
   */
  async buscarCliente(telefono: string): Promise<ClientePdvDto | null> {
    const candidatos = AuthService.variantesDeTelefono(telefono);
    const cliente = await this.prisma.cliente.findFirst({
      where: { telefono: { in: candidatos } },
      select: { ...CAMPOS_DIRECCION, saldoCashback: true, credito: true },
    });
    if (cliente) {
      return PdvService.aCliente(cliente, false, cliente.saldoCashback.toNumber(), cliente.credito);
    }

    const prospecto = await this.prisma.prospecto.findFirst({
      where: { telefono: { in: candidatos } },
      select: CAMPOS_DIRECCION,
    });
    return prospecto ? PdvService.aCliente(prospecto, true, 0) : null;
  }

  /**
   * Autocompletado del visor: quienes ya estan registrados y cuyo numero o
   * nombre contiene lo escrito. Con una letra es un nombre (sin distinguir
   * mayusculas); si no, son digitos del telefono. "Contiene" y no "empieza
   * por" porque el login pudo guardarlo con lada (`+52...`) y el cajero teclea
   * los 10 digitos, y porque del nombre se suele recordar el apellido.
   *
   * Los clientes van antes que los prospectos: es mas probable que quien esta
   * en el mostrador ya haya comprado.
   */
  async sugerirClientes(q: string): Promise<ClientePdvDto[]> {
    const texto = q.trim().replace(/\s+/g, ' ');
    const digitos = texto.replace(/\D/g, '');
    const esNombre = /\p{L}/u.test(texto);
    // Con uno o dos digitos casaria casi cualquier telefono.
    if (esNombre ? texto.length < 2 : digitos.length < 3) return [];

    const where = esNombre
      ? { nombre: { contains: texto, mode: 'insensitive' as const } }
      : { telefono: { contains: digitos } };
    const [clientes, prospectos] = await Promise.all([
      this.prisma.cliente.findMany({
        where,
        select: { ...CAMPOS_DIRECCION, saldoCashback: true, credito: true },
        orderBy: { ultimoPedido: { sort: 'desc', nulls: 'last' } },
        take: LIMITE_SUGERENCIAS,
      }),
      this.prisma.prospecto.findMany({
        where,
        select: CAMPOS_DIRECCION,
        orderBy: { creado: 'desc' },
        take: LIMITE_SUGERENCIAS,
      }),
    ]);
    return [
      ...clientes.map((c) => PdvService.aCliente(c, false, c.saldoCashback.toNumber(), c.credito)),
      ...prospectos.map((p) => PdvService.aCliente(p, true, 0)),
    ].slice(0, LIMITE_SUGERENCIAS);
  }

  /**
   * Da de alta a quien llega al mostrador sin registro. Entra como prospecto,
   * igual que quien se registra en la app: se vuelve cliente al confirmar su
   * primer pedido, que es lo que viene a hacer.
   */
  async registrarCliente(dto: RegistrarClienteDto): Promise<ClientePdvDto> {
    const existente = await this.buscarCliente(dto.telefono);
    if (existente) return existente;

    const prospecto = await this.prisma.prospecto.create({
      data: { telefono: AuthService.normalizarTelefono(dto.telefono), nombre: dto.nombre.trim() },
      select: CAMPOS_DIRECCION,
    });
    return PdvService.aCliente(prospecto, true, 0);
  }

  /**
   * El catalogo en el orden de ese cliente —el mismo que veria en la Tienda—
   * visto desde el anaquel de esa tienda.
   *
   * Salen todos los productos, pero el mostrador solo vende lo que la tienda
   * tiene: cada uno lleva `enTienda` y el que esta en cero viaja como agotado
   * aunque en bodega haya. Cada tienda tiene su inventario, y aqui manda ese:
   * tambien su interruptor (`disponibles` da cero lo deshabilitado) y no el
   * `agotado` del producto, que es el de bodega.
   */
  async catalogo(
    clienteId: string,
    tiendaId: string,
    usuario: UsuarioAutenticado,
    /** El pedido que se corrige: lo que llevo de la tienda vuelve a contar. */
    reemplaza?: string,
  ): Promise<CatalogoPdvDto> {
    const { liberadas } = await this.loQueLibera(reemplaza, clienteId, usuario);
    const [catalogo, disponibles, tienda] = await Promise.all([
      this.recomendaciones.catalogoPara(clienteId),
      this.tiendas.disponibles(tiendaId, undefined, liberadas),
      this.tiendas.exigir(tiendaId),
    ]);
    const sinInventario = tienda.permitirVentaSinInventario;
    // Vendiendo sin inventario solo sale agotado lo que la tienda deshabilito.
    const deshabilitados = sinInventario
      ? await this.tiendas.deshabilitados(
          tiendaId,
          catalogo.familias.flatMap((f) => f.productos.map((p) => p.id)),
        )
      : new Set<string>();
    return {
      ...catalogo,
      ventaSinInventario: sinInventario,
      // Se reordena despues de cambiar `agotado`: el orden de `catalogoPara`
      // mandaba al final lo agotado en bodega, y con eso lo ultimo que el
      // cliente compro aqui caia al fondo de su fila aunque la tienda lo tenga.
      familias: catalogo.familias.map((familia) => ({
        ...familia,
        productos: familia.productos
          .map((producto) => {
            const enTienda = disponibles.get(producto.id) ?? 0;
            const agotado = sinInventario ? deshabilitados.has(producto.id) : enTienda <= 0;
            return { ...producto, enTienda, agotado };
          })
          .sort(RecomendacionesService.compararProductos),
      })),
    };
  }

  ultimoPedido(clienteId: string, tiendaId: string): Promise<UltimoPedidoDto | null> {
    return this.pedidos.ultimoPedido(clienteId, tiendaId);
  }

  // ----------------------------------------------------------------
  // Pedidos del turno
  // ----------------------------------------------------------------

  async previsualizar(
    turnoId: string,
    dto: PrevisualizarPdvDto,
    usuario: UsuarioAutenticado,
  ): Promise<PrevisualizacionCarritoDto> {
    const turno = await this.exigirAbierto(turnoId, usuario);
    const { clienteId, reemplaza, ...carrito } = dto;
    const metodoEntrega = carrito.metodoEntrega ?? MetodoEntrega.TIENDA;
    // Corrigiendo: lo que el pedido equivocado devuelve cuenta ya como suyo.
    const libera = await this.loQueLibera(reemplaza, clienteId, usuario);
    const previa = await this.carrito.previsualizar(
      clienteId,
      { ...carrito, metodoEntrega },
      turno.tiendaId,
      libera.saldo,
    );

    // Lo que no hay en la tienda apaga «Confirmar pedido» con el motivo a la
    // vista, en vez de dejar que el cajero choque con el 409 al confirmar. Lo
    // que la tienda deshabilito ya viene marcado agotado y con su aviso: no se
    // repite aqui. Si la tienda vende sin inventario, lo que falta no apaga
    // nada: se avisa cuanto se quedaria debiendo.
    const agotados = new Set(previa.items.filter((i) => i.agotado).map((i) => i.productoId));
    const faltantes = await this.tiendas.faltantes(
      turno.tiendaId,
      carrito.items.filter((i) => !agotados.has(i.productoId)),
      libera.liberadas,
    );
    if (faltantes.length === 0) return previa;
    const tienda = await this.tiendas.exigir(turno.tiendaId);
    const bloquean = faltantesQueBloquean(faltantes, {
      permitida: tienda.permitirVentaSinInventario,
      metodoEntrega,
    });
    const seDeben = faltantes.filter((f) => !bloquean.includes(f));
    return {
      ...previa,
      puedePedir: previa.puedePedir && bloquean.length === 0,
      avisos: [
        ...previa.avisos,
        ...bloquean.map((f) => TiendasService.mensajeDeFaltante(f)),
        ...seDeben.map((f) => avisoDeFaltante(f)),
      ],
    };
  }

  /**
   * Lo que la tienda no alcanza a surtir: 409 `SIN_EXISTENCIA_EN_TIENDA` con
   * lo que bloquea (`faltantesQueBloquean`). Devuelve si se vende sin
   * inventario, que el checkout recuerda en el pedido.
   */
  private async revisarFaltantes(
    tiendaId: string,
    items: { productoId: string; cantidad: number }[],
    metodoEntrega: MetodoEntrega,
    liberadas: { productoId: string; cantidad: number }[] = [],
  ): Promise<{ sinInventario: boolean }> {
    const faltantes = await this.tiendas.faltantes(tiendaId, items, liberadas);
    if (faltantes.length === 0) return { sinInventario: false };
    const tienda = await this.tiendas.exigir(tiendaId);
    const bloquean = faltantesQueBloquean(faltantes, {
      permitida: tienda.permitirVentaSinInventario,
      metodoEntrega,
    });
    if (bloquean.length > 0) {
      throw PdvService.conflicto(
        'SIN_EXISTENCIA_EN_TIENDA',
        bloquean.map((f) => TiendasService.mensajeDeFaltante(f)).join(' '),
      );
    }
    return { sinInventario: true };
  }

  /**
   * "Confirmar pedido". Es el checkout de la app hecho por el cajero: mismos
   * precios, mismo cashback, misma billetera.
   *
   * A domicilio se entrega en la direccion del perfil del cliente (409
   * `SIN_DIRECCION` si no la tiene completa) y sigue el camino de siempre:
   * Operaciones lo prepara y Rutas lo lleva.
   *
   * Solo se confirma lo que la tienda del turno tiene (409
   * `SIN_EXISTENCIA_EN_TIENDA`), se lo lleve o se le mande: el punto de venta
   * vende desde su tienda. Y se cobra de contado: nace PAGADO, salvo al
   * cliente con credito que no paga en caja, que nace a credito y se le cobra
   * desde CXC.
   *
   * Con "Permitir vender sin inventario" la tienda vende para llevar aunque no
   * tenga todo, si el pedido queda pagado: lo que falte se le debe al cliente
   * desde que se entrega (`darPorEntregado`).
   */
  async crearPedido(
    turnoId: string,
    dto: CrearPedidoPdvDto,
    usuario: UsuarioAutenticado,
  ): Promise<PedidoDto> {
    const turno = await this.exigirAbierto(turnoId, usuario);
    const metodoEntrega = dto.metodoEntrega ?? MetodoEntrega.TIENDA;

    const { sinInventario } = await this.revisarFaltantes(turno.tiendaId, dto.items, metodoEntrega);

    return this.pedidos.crear(
      dto.clienteId,
      {
        items: dto.items,
        metodoPago: dto.metodoPago,
        pagoCon: dto.pagoCon,
        usarBilletera: dto.usarBilletera,
        metodoEntrega,
        direccion:
          metodoEntrega === MetodoEntrega.DOMICILIO
            ? await this.direccionDelPerfil(dto.clienteId)
            : undefined,
        requiereFactura: dto.requiereFactura,
      },
      { turnoId, tiendaId: turno.tiendaId, cajero: actorDe(usuario), sinInventario },
    );
  }

  /**
   * "Entregado": el cliente se lleva su pedido.
   *
   * En una transaccion, la mercancia sale del inventario de la tienda del
   * turno y el pedido salta a ENTREGADO —en mostrador no hay preparacion ni
   * ruta que recorrer—. Ya viene PAGADO desde que se confirmo; el
   * `marcarPagado` de abajo queda para los que se confirmaron antes de ese
   * cambio y siguen pendientes, y no toca a los demas. Uno al que Finanzas le
   * dio credito se entrega sin cobrar y pasa a cuenta por cobrar.
   *
   * Con `controlInventario` encendido no se entrega lo que la tienda no tiene
   * (409 `SIN_EXISTENCIA_EN_TIENDA`); apagado, el saldo baja hasta donde haya.
   * Lo vendido sin inventario sale entero aunque no haya, y queda
   * PENDIENTE_ENTREGA si algo se quedo debiendo.
   */
  async entregar(pedidoId: string, usuario: UsuarioAutenticado): Promise<PedidoDto> {
    const controlInventario = (await this.configuracion.obtener()).controlInventario;
    const quien = actorDe(usuario);

    await this.prisma.$transaction(async (tx) => {
      await FlujoPedidosService.bloquearFila(tx, pedidoId);
      const pedido = await tx.pedido.findUniqueOrThrow({
        where: { id: pedidoId },
        select: {
          folio: true,
          estado: true,
          estadoPago: true,
          metodoEntrega: true,
          cxcDesde: true,
          vendidoSinInventario: true,
          turno: true,
          items: { select: { productoId: true, cantidad: true } },
        },
      });

      if (!pedido.turno) {
        throw PdvService.conflicto(
          'NO_ES_DEL_PDV',
          `El pedido ${pedido.folio} no se capturó en el punto de venta.`,
        );
      }
      PdvService.exigirPropio(pedido.turno, usuario);
      PdvService.exigirSinCerrar(pedido.turno);
      if (pedido.metodoEntrega !== MetodoEntrega.TIENDA) {
        throw PdvService.conflicto(
          'SOLO_EN_TIENDA',
          'Los pedidos a domicilio los entrega Rutas, no el mostrador.',
        );
      }
      if (salioDelMostrador(pedido.estado)) {
        throw PdvService.conflicto('YA_ENTREGADO', `El pedido ${pedido.folio} ya se entregó.`);
      }
      if (pedido.estadoPago === EstadoPago.CANCELADO) {
        throw PdvService.conflicto('PEDIDO_CANCELADO', 'El pedido está cancelado.');
      }
      if (pedido.estadoPago === EstadoPago.RETENER) {
        throw PdvService.conflicto(
          'PAGO_RETENIDO',
          'Finanzas retuvo el pedido: debe liberarlo antes de entregarlo.',
        );
      }

      await this.darPorEntregado(tx, pedidoId, pedido, pedido.turno.tiendaId, quien, {
        controlInventario,
        nota: 'Entregado en el punto de venta',
      });
    });

    return this.pedidos.detalle(pedidoId);
  }

  /**
   * Lo que hace "Entregado" con la fila ya bloqueada y los candados ya
   * revisados: la mercancia sale de la tienda, el pedido salta a ENTREGADO y
   * queda cobrado, o en CXC si es a credito. Lo comparten la entrega y la
   * correccion de un pedido que ya se habia entregado.
   *
   * Vendido sin inventario sale entero del saldo aunque quede negativo; lo que
   * no habia en el anaquel se anota en `pedido_pendientes` y el pedido queda
   * PENDIENTE_ENTREGA en vez de ENTREGADO. Para la caja da lo mismo: se cobro
   * entero (`salioDelMostrador`).
   */
  private async darPorEntregado(
    tx: Prisma.TransactionClient,
    pedidoId: string,
    pedido: {
      estado: EstadoPedido;
      estadoPago: EstadoPago;
      cxcDesde: Date | null;
      vendidoSinInventario: boolean;
      items: { productoId: string; cantidad: number }[];
    },
    tiendaId: string,
    quien: ReturnType<typeof actorDe>,
    { controlInventario, nota }: { controlInventario: boolean; nota: string },
  ): Promise<void> {
    let seDeben = 0;
    if (pedido.vendidoSinInventario) {
      const pendientes = await this.tiendas.salirSinTope(tx, tiendaId, pedido.items);
      if (pendientes.length > 0) {
        const lineas = await tx.pedidoItem.findMany({
          where: { pedidoId },
          select: { productoId: true, nombre: true, unidad: true },
        });
        const porProducto = new Map(lineas.map((l) => [l.productoId, l]));
        await tx.pedidoPendiente.createMany({
          data: pendientes.map((p) => ({
            pedidoId,
            productoId: p.productoId,
            nombre: porProducto.get(p.productoId)?.nombre ?? '',
            unidad: porProducto.get(p.productoId)?.unidad ?? '',
            cantidad: p.cantidad,
            registradoPorId: quien.actorId,
            registradoPorNombre: quien.actorNombre,
          })),
        });
        seDeben = pendientes.reduce((suma, p) => suma + p.cantidad, 0);
      }
    } else {
      await this.tiendas.salir(tx, tiendaId, pedido.items, controlInventario);
    }

    await FlujoPedidosService.aplicar(
      tx,
      pedidoId,
      {
        de: pedido.estado,
        a: seDeben > 0 ? EstadoPedido.PENDIENTE_ENTREGA : EstadoPedido.ENTREGADO,
        seccion: 'pdv',
        exigeLiberado: true,
      },
      quien,
      seDeben > 0 ? `${nota}. Se le quedan debiendo ${seDeben} pieza(s).` : nota,
    );

    if (pedido.estadoPago === EstadoPago.CREDITO) {
      if (pedido.cxcDesde === null) {
        await FlujoPedidosService.entrarACxc(tx, pedidoId, new Date());
      }
    } else {
      await this.finanzas.marcarPagado(tx, pedidoId, quien, 'Cobrado en el punto de venta');
    }
  }

  // ----------------------------------------------------------------
  // Lo que se debe de ventas sin inventario
  // ----------------------------------------------------------------

  /**
   * Los pedidos del mostrador de esa tienda a los que se les debe algo, del
   * mas viejo al mas nuevo: el cliente regresa por lo suyo cualquier dia, asi
   * que no se limita al turno abierto.
   */
  async pendientesDeEntrega(tiendaId: string, usuario: UsuarioAutenticado): Promise<PedidoDto[]> {
    await this.tiendas.exigirPropia(usuario, tiendaId);
    return this.pedidos.buscar(
      {
        turno: { tiendaId },
        estado: EstadoPedido.PENDIENTE_ENTREGA,
        estadoPago: { not: EstadoPago.CANCELADO },
      },
      { creadoEn: 'asc' },
      LIMITE_PEDIDOS,
    );
  }

  /**
   * "Entregar pendiente": la tienda le da al cliente todo lo que le debia y el
   * pedido pasa a ENTREGADO (y con eso ya se puede facturar).
   *
   * No vuelve a descontar inventario: esas piezas salieron del saldo al
   * venderse. Solo se revisa que ya esten en el anaquel (`exigirParaPendientes`,
   * con `controlInventario`). Queda anotado quien y cuando, en cada producto y
   * en la bitacora.
   *
   * Lo entrega quien trabaja en esa tienda, haya o no turno abierto: no mueve
   * dinero, y el cliente regresa cuando llega la mercancia.
   */
  async entregarPendientes(pedidoId: string, usuario: UsuarioAutenticado): Promise<PedidoDto> {
    const controlInventario = (await this.configuracion.obtener()).controlInventario;
    const quien = actorDe(usuario);

    await this.prisma.$transaction(async (tx) => {
      await FlujoPedidosService.bloquearFila(tx, pedidoId);
      const pedido = await tx.pedido.findUniqueOrThrow({
        where: { id: pedidoId },
        select: {
          folio: true,
          estado: true,
          estadoPago: true,
          turno: { select: { tiendaId: true } },
          pendientes: {
            where: { entregadoEn: null },
            select: { productoId: true, nombre: true, unidad: true, cantidad: true },
          },
        },
      });
      if (!pedido.turno) {
        throw PdvService.conflicto(
          'NO_ES_DEL_PDV',
          `El pedido ${pedido.folio} no se capturó en el punto de venta.`,
        );
      }
      await this.tiendas.exigirPropia(usuario, pedido.turno.tiendaId);
      if (pedido.estadoPago === EstadoPago.CANCELADO) {
        throw PdvService.conflicto('PEDIDO_CANCELADO', 'El pedido está cancelado.');
      }
      if (pedido.estado !== EstadoPedido.PENDIENTE_ENTREGA || pedido.pendientes.length === 0) {
        throw PdvService.conflicto(
          'SIN_PENDIENTES',
          `El pedido ${pedido.folio} no tiene nada pendiente de entrega.`,
        );
      }

      await this.tiendas.exigirParaPendientes(
        tx,
        pedido.turno.tiendaId,
        pedido.pendientes,
        controlInventario,
      );

      await tx.pedidoPendiente.updateMany({
        where: { pedidoId, entregadoEn: null },
        data: { entregadoEn: new Date(), entregadoPorNombre: quien.actorNombre },
      });
      await FlujoPedidosService.aplicar(
        tx,
        pedidoId,
        {
          de: EstadoPedido.PENDIENTE_ENTREGA,
          a: EstadoPedido.ENTREGADO,
          seccion: 'pdv',
          exigeLiberado: false,
        },
        quien,
        'Se entregó lo pendiente: ' +
          pedido.pendientes.map((p) => `${p.cantidad} ${p.unidad} de ${p.nombre}`).join(', '),
      );
    });

    return this.pedidos.detalle(pedidoId);
  }

  // ----------------------------------------------------------------
  // Corregir un pedido del turno
  // ----------------------------------------------------------------

  /**
   * Lo que la caja necesita para abrir un pedido del turno en modo
   * correccion: su cliente —con el monedero que le quedara al cancelarlo—, lo
   * que llevaba y como se pago. 409 si ya no se puede corregir.
   */
  async datosDeCorreccion(
    pedidoId: string,
    usuario: UsuarioAutenticado,
  ): Promise<CorreccionPdvDto> {
    const pedido = await PdvService.exigirCorregible(this.prisma, pedidoId, usuario);
    // Quien tiene un pedido ya es cliente: el primero lo convirtio.
    const cliente = await this.prisma.cliente.findUnique({
      where: { id: pedido.clienteId },
      select: { ...CAMPOS_DIRECCION, saldoCashback: true, credito: true },
    });
    if (!cliente) throw new NotFoundException('Cliente no encontrado');
    const saldo = saldoTrasCancelar(cliente.saldoCashback, pedido);
    return {
      pedido: {
        id: pedido.id,
        folio: pedido.folio,
        entregado: salioDelMostrador(pedido.estado),
      },
      cliente: PdvService.aCliente(cliente, false, saldo.toNumber(), cliente.credito),
      items: pedido.items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad })),
      metodoEntrega: pedido.metodoEntrega,
      metodoPago: pedido.metodoPago,
      usarBilletera: pedido.pagadoConBilletera.toNumber(),
      requiereFactura: pedido.requiereFactura,
    };
  }

  /**
   * "Guardar correccion": cancela el pedido equivocado y captura el bueno en
   * el mismo turno, en una sola transaccion (`correccion.ts`).
   *
   * El bueno pasa por el checkout de siempre (`PedidosService.crear`) y por
   * los mismos candados de la tienda que "Confirmar pedido", contando como
   * disponible lo que el equivocado tenia. Si el equivocado ya se habia
   * entregado, su mercancia vuelve al anaquel y el bueno se da por entregado
   * en la misma transaccion: el cliente ya se fue con ella.
   *
   * La fila del turno se bloquea primero: el corte de caja espera a que la
   * correccion termine, o la correccion se encuentra el turno ya cortado (409
   * `TURNO_CERRADO`) y no toca nada.
   */
  async corregirPedido(
    pedidoId: string,
    dto: CrearPedidoPdvDto,
    usuario: UsuarioAutenticado,
  ): Promise<PedidoDto> {
    const controlInventario = (await this.configuracion.obtener()).controlInventario;
    const quien = actorDe(usuario);
    const metodoEntrega = dto.metodoEntrega ?? MetodoEntrega.TIENDA;

    // Antes de abrir la transaccion, para responder con el motivo claro.
    const previo = await PdvService.exigirCorregible(this.prisma, pedidoId, usuario);
    const { sinInventario } = await this.revisarFaltantes(
      previo.turno.tiendaId,
      dto.items,
      metodoEntrega,
      PdvService.liberadas(previo),
    );
    const direccion =
      metodoEntrega === MetodoEntrega.DOMICILIO
        ? await this.direccionDelPerfil(dto.clienteId)
        : undefined;

    const nuevoId = await this.prisma.$transaction(
      async (tx) => {
        await PdvService.bloquearAbierto(tx, previo.turnoId, usuario);
        await FlujoPedidosService.bloquearFila(tx, pedidoId);
        // Releido con todo bloqueado: entre medias pudo entregarse o facturarse.
        const anterior = await PdvService.exigirCorregible(tx, pedidoId, usuario);
        const yaEntregado = salioDelMostrador(anterior.estado);

        // Lo que el cliente se llevo regresa al anaquel; lo no entregado solo
        // deja de estar prometido al cancelarse. A domicilio salio de bodega,
        // y eso lo devuelve la cancelacion. Lo que se debia tambien regresa
        // entero: salio entero del saldo al entregarse.
        if (yaEntregado && anterior.metodoEntrega === MetodoEntrega.TIENDA) {
          await this.tiendas.entrar(tx, anterior.turno.tiendaId, anterior.items);
        }

        await this.finanzas.cancelarEnTransaccion(
          tx,
          pedidoId,
          quien,
          'Corregido en el punto de venta.',
        );

        const nuevo = await this.pedidos.crear(
          dto.clienteId,
          {
            items: dto.items,
            metodoPago: dto.metodoPago,
            pagoCon: dto.pagoCon,
            usarBilletera: dto.usarBilletera,
            metodoEntrega,
            direccion,
            // El corregido lleva lo que diga la caja ahora: el check se puede cambiar.
            requiereFactura: dto.requiereFactura,
          },
          {
            turnoId: anterior.turnoId,
            tiendaId: previo.turno.tiendaId,
            cajero: quien,
            nota: `Corrige el pedido ${anterior.folio}.`,
            sinInventario,
          },
          tx,
        );

        // El cancelado dice quien lo sustituye: Finanzas sigue el rastro desde los dos.
        await registrarEnBitacora(
          tx,
          pedidoId,
          {
            eje: EjeBitacora.PAGO,
            estadoAnterior: EstadoPago.CANCELADO,
            estadoNuevo: EstadoPago.CANCELADO,
            nota: `Lo sustituye el pedido ${nuevo.folio}.`,
          },
          quien,
        );

        if (yaEntregado && metodoEntrega === MetodoEntrega.TIENDA) {
          const recien = await tx.pedido.findUniqueOrThrow({
            where: { id: nuevo.id },
            select: {
              estado: true,
              estadoPago: true,
              cxcDesde: true,
              vendidoSinInventario: true,
              items: { select: { productoId: true, cantidad: true } },
            },
          });
          await this.darPorEntregado(tx, nuevo.id, recien, anterior.turno.tiendaId, quien, {
            controlInventario,
            nota: `Entregado en el punto de venta (corrige el pedido ${anterior.folio})`,
          });
        }

        this.logger.log(
          `Pedido ${anterior.folio} corregido por ${usuario.nombre}: lo sustituye ${nuevo.folio}`,
        );
        return nuevo.id;
      },
      // Cancelar, volver a capturar y entregar en una sola: mas que el
      // checkout solo.
      { timeout: 20_000 },
    );

    return this.pedidos.detalle(nuevoId);
  }

  /**
   * "Cancelar" un pedido del turno: la mitad de la correccion sin capturar el
   * bueno. Mismos candados (`exigirCorregible`: turno abierto, del mostrador,
   * sin factura ni abonos, a domicilio sin empezar) y mismos efectos:
   *
   * - Lo que el cliente ya se llevo regresa al anaquel de la tienda; lo que no
   *   se habia entregado solo deja de estar prometido.
   * - `cancelarEnTransaccion` devuelve lo demas: lo apartado en bodega si iba a
   *   domicilio, el monedero que uso, el cashback que gano y su gasto.
   * - El dinero deja de contar en el corte de caja: el corte ignora los
   *   cancelados (`corte-de-caja.ts`).
   *
   * Con el turno bloqueado primero, como al corregir: el corte espera o la
   * cancelacion se encuentra el turno ya cortado (409 `TURNO_CERRADO`).
   */
  async cancelarPedido(
    pedidoId: string,
    nota: string | undefined,
    usuario: UsuarioAutenticado,
  ): Promise<PedidoDto> {
    const quien = actorDe(usuario);
    // Antes de abrir la transaccion, para responder con el motivo claro.
    const previo = await PdvService.exigirCorregible(this.prisma, pedidoId, usuario);

    await this.prisma.$transaction(async (tx) => {
      await PdvService.bloquearAbierto(tx, previo.turnoId, usuario);
      await FlujoPedidosService.bloquearFila(tx, pedidoId);
      // Releido con todo bloqueado: entre medias pudo entregarse o facturarse.
      const pedido = await PdvService.exigirCorregible(tx, pedidoId, usuario);

      if (salioDelMostrador(pedido.estado) && pedido.metodoEntrega === MetodoEntrega.TIENDA) {
        await this.tiendas.entrar(tx, pedido.turno.tiendaId, pedido.items);
      }
      await this.finanzas.cancelarEnTransaccion(
        tx,
        pedidoId,
        quien,
        nota?.trim() || 'Cancelado en el punto de venta.',
      );
      this.logger.log(`Pedido ${pedido.folio} cancelado en el PDV por ${usuario.nombre}`);
    });

    return this.pedidos.detalle(pedidoId);
  }

  /**
   * El pedido con lo que hace falta para corregirlo, ya comprobado: es del
   * mostrador de un turno de quien pregunta, el turno sigue abierto y nada lo
   * bloquea (`bloqueoDeCorreccion`).
   */
  private static async exigirCorregible(
    db: Prisma.TransactionClient,
    pedidoId: string,
    usuario: UsuarioAutenticado,
  ) {
    const pedido = await db.pedido.findUnique({
      where: { id: pedidoId },
      select: {
        id: true,
        folio: true,
        clienteId: true,
        turnoId: true,
        tiendaId: true,
        estado: true,
        estadoPago: true,
        metodoEntrega: true,
        metodoPago: true,
        requiereFactura: true,
        facturaId: true,
        pagadoConBilletera: true,
        cashbackGenerado: true,
        cashbackAcreditadoEn: true,
        turno: true,
        items: { select: { productoId: true, cantidad: true } },
        _count: { select: { pagos: true } },
      },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');

    const { turno, turnoId } = pedido;
    if (!turno || !turnoId) {
      throw PdvService.conflicto(
        'NO_ES_DEL_PDV',
        `El pedido ${pedido.folio} no se capturó en el punto de venta.`,
      );
    }
    PdvService.exigirPropio(turno, usuario);
    PdvService.exigirSinCerrar(turno);

    const bloqueo = bloqueoDeCorreccion({
      estado: pedido.estado,
      estadoPago: pedido.estadoPago,
      metodoEntrega: pedido.metodoEntrega,
      deLaApp: pedido.tiendaId !== null,
      facturado: pedido.facturaId !== null,
      abonos: pedido._count.pagos,
    });
    if (bloqueo) throw PdvService.conflicto(bloqueo.codigo, bloqueo.mensaje);

    return { ...pedido, turno, turnoId };
  }

  /** Lo que el pedido que se corrige devuelve a la tienda al cancelarse. */
  private static liberadas(pedido: {
    metodoEntrega: MetodoEntrega;
    items: { productoId: string; cantidad: number }[];
  }): { productoId: string; cantidad: number }[] {
    return pedido.metodoEntrega === MetodoEntrega.TIENDA ? pedido.items : [];
  }

  /** Lo que el pedido que se corrige devuelve a la tienda y al monedero, si `reemplaza` viene. */
  private async loQueLibera(
    reemplaza: string | undefined,
    clienteId: string,
    usuario: UsuarioAutenticado,
  ): Promise<{ liberadas: { productoId: string; cantidad: number }[]; saldo?: Prisma.Decimal }> {
    if (!reemplaza) return { liberadas: [] };
    const pedido = await PdvService.exigirCorregible(this.prisma, reemplaza, usuario);
    // El monedero solo cambia si el corregido sigue siendo para el mismo cliente.
    if (pedido.clienteId !== clienteId) return { liberadas: PdvService.liberadas(pedido) };
    const cliente = await this.prisma.cliente.findUnique({
      where: { id: clienteId },
      select: { saldoCashback: true },
    });
    return {
      liberadas: PdvService.liberadas(pedido),
      saldo: saldoTrasCancelar(cliente?.saldoCashback ?? new Decimal(0), pedido),
    };
  }

  // ----------------------------------------------------------------
  // Operaciones de la tienda: los pedidos de la app que se recogen aqui
  // ----------------------------------------------------------------

  /**
   * Lo que la tienda tiene por surtir: los pedidos de la app que el cliente
   * eligio recoger en ella, del mas antiguo al mas nuevo. Cada uno con su
   * `paso` ya resuelto, como en Operaciones.
   *
   * Los capturados en su mostrador no salen aqui: esos no se preparan, se
   * entregan desde la caja o desde el corte. Los de aqui entran al corte de
   * caja al entregarse (`avanzarEnTienda`).
   */
  async porSurtir(tiendaId: string): Promise<PedidoEnPantallaDto[]> {
    await this.tiendas.exigir(tiendaId);
    const pedidos = await this.pedidos.buscar(
      {
        tiendaId,
        estadoPago: { not: EstadoPago.CANCELADO },
        estado: { in: [...ESTADOS_POR_SURTIR] },
      },
      { creadoEn: 'asc' },
      LIMITE_PEDIDOS,
    );
    return pedidos.map((p) => FlujoPedidosService.enPantalla(p));
  }

  /**
   * Cuantos pedidos tiene cada tienda sin terminar de preparar: `tiendaId` ->
   * pedidos. Es el aviso de la pestana Operaciones del PDV. La tienda que no
   * aparece no tiene ninguno.
   *
   * Cuenta hasta «En preparacion»: el preparado que espera a su cliente ya no
   * es trabajo pendiente del anaquel. Tampoco el que Finanzas retuvo: mientras
   * no lo libere la tienda no puede moverlo, y avisarle seria pedirle algo que
   * no esta en su mano.
   */
  async pendientesDePreparar(): Promise<Record<string, number>> {
    const grupos = await this.prisma.pedido.groupBy({
      by: ['tiendaId'],
      where: {
        tiendaId: { not: null },
        estadoPago: { notIn: [EstadoPago.CANCELADO, EstadoPago.RETENER] },
        estado: { in: [EstadoPedido.CONFIRMADO, EstadoPedido.EN_PREPARACION] },
      },
      _count: { _all: true },
    });
    return Object.fromEntries(
      grupos.flatMap((g) => (g.tiendaId ? [[g.tiendaId, g._count._all]] : [])),
    );
  }

  /**
   * Da el siguiente paso de un pedido que se recoge en esa tienda: los mismos
   * de Operaciones, con sus mismos candados de pago (`flujo.ts`), pero los da
   * quien atiende el PDV.
   *
   * Entregar es el momento en que la mercancia sale del inventario de la
   * tienda —no del de bodega, que nunca la aparto—: 409
   * `SIN_EXISTENCIA_EN_TIENDA` con `controlInventario` encendido si no la
   * tiene.
   *
   * Y es tambien el momento en que el pedido entra a la caja: queda atado al
   * turno abierto de quien lo entrega y, si estaba pendiente de pago, se da
   * por cobrado ahi mismo, igual que el de mostrador. Asi sale en su corte de
   * caja con su dinero y su mercancia. Por eso no se entrega sin turno (409
   * `SIN_TURNO`): ese efectivo no tendria corte en el que rendirse. El
   * entregado a credito pasa a CXC y no suma a la caja.
   *
   * Con `cobro` el cliente paga ahi mismo con ese metodo: el pendiente se
   * cobra con el en vez del que eligio en la app, y el de credito se salda
   * entero —no llega a CXC— y su dinero entra a la caja como cualquier cobro.
   */
  async avanzarEnTienda(
    tiendaId: string,
    pedidoId: string,
    destino: EstadoPedido,
    usuario: UsuarioAutenticado,
    nota?: string,
    cobro?: MetodoPago,
  ): Promise<PedidoEnPantallaDto> {
    const controlInventario = (await this.configuracion.obtener()).controlInventario;
    const quien = actorDe(usuario);

    await this.prisma.$transaction(async (tx) => {
      const pedido = await FlujoPedidosService.bloquear(tx, pedidoId);
      if (pedido.tiendaId !== tiendaId) {
        throw new NotFoundException(`El pedido ${pedido.folio} no se recoge en esta tienda.`);
      }
      const transicion = FlujoPedidosService.exigirAvance(pedido, destino);
      const entrega = transicion.a === EstadoPedido.ENTREGADO;

      if (cobro && !entrega) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'COBRO_SOLO_AL_ENTREGAR',
          message: 'El pago se registra al entregar el pedido.',
        });
      }
      if (cobro && pedido.estadoPago === EstadoPago.PAGADO) {
        throw PdvService.conflicto('YA_PAGADO', `El pedido ${pedido.folio} ya está pagado.`);
      }

      let turnoId: string | null = null;
      if (entrega) {
        turnoId = await PdvService.turnoParaEntregar(tx, tiendaId, usuario);
        const lineas = await tx.pedidoItem.findMany({
          where: { pedidoId },
          select: { productoId: true, cantidad: true },
        });
        await this.tiendas.salir(tx, tiendaId, lineas, controlInventario);
      }

      await FlujoPedidosService.aplicar(tx, pedidoId, transicion, quien, nota);

      if (entrega) {
        // El metodo con el que pago es el que cuenta el corte de caja.
        await tx.pedido.update({
          where: { id: pedidoId },
          data: { turnoId, ...(cobro && { metodoPago: cobro }) },
        });
        // Solo el pendiente, o el de credito que pago aqui: el pagado ya lo
        // esta, y el de credito que no pago va a CXC sin tocar la caja.
        if (cobro || pedido.estadoPago === EstadoPago.PAGO_PENDIENTE) {
          await this.finanzas.marcarPagado(
            tx,
            pedidoId,
            quien,
            cobro
              ? `Pagado al recogerlo en la tienda (${cobro === MetodoPago.EFECTIVO ? 'efectivo' : 'transferencia'})`
              : 'Cobrado al recogerlo en la tienda',
          );
        }
        await FlujoPedidosService.abrirCxc(tx, pedidoId);
      }
    });
    return FlujoPedidosService.enPantalla(await this.pedidos.detalle(pedidoId));
  }

  // ----------------------------------------------------------------

  private async dtoDe(id: string): Promise<TurnoDto> {
    const turno = await this.prisma.turnoPdv.findUniqueOrThrow({
      where: { id },
      include: INCLUIR_TURNO,
    });
    return PdvService.aDto(turno);
  }

  private async conPedidos(turno: TurnoCompleto): Promise<TurnoConPedidosDto> {
    const pedidos = await this.pedidos.buscar(
      { turnoId: turno.id },
      { creadoEn: 'desc' },
      LIMITE_PEDIDOS,
    );
    // Salen de los mismos pedidos que viajan: la tabla y sus sumas no divergen.
    const conProductos = pedidos.map((p) => ({
      estado: p.estado,
      estadoPago: p.pago.estado,
      metodoEntrega: p.metodoEntrega,
      items: p.items,
    }));
    return {
      ...PdvService.aDto(turno),
      pedidos,
      productosEntregados: productosEntregados(conProductos).map((p) => ({
        ...p,
        importe: p.importe.toNumber(),
      })),
      productosVendidos: productosVendidos(conProductos).map((p) => ({
        ...p,
        importe: p.importe.toNumber(),
      })),
      corregibles:
        turno.cerradoEn === null
          ? pedidos
              .filter(
                (p) =>
                  bloqueoDeCorreccion({
                    estado: p.estado,
                    estadoPago: p.pago.estado,
                    metodoEntrega: p.metodoEntrega,
                    deLaApp: p.tienda !== null,
                    facturado: p.factura !== null,
                    abonos: p.pago.abonos.length,
                  }) === null,
              )
              .map((p) => p.id)
          : [],
    };
  }

  private async exigirAbierto(turnoId: string, usuario: UsuarioAutenticado): Promise<TurnoPdv> {
    const turno = await this.prisma.turnoPdv.findUnique({ where: { id: turnoId } });
    if (!turno) throw new NotFoundException('Turno no encontrado');
    PdvService.exigirPropio(turno, usuario);
    PdvService.exigirSinCerrar(turno);
    return turno;
  }

  /** Bloquea la fila del turno hasta el final de la transaccion y exige que siga abierto. */
  private static async bloquearAbierto(
    tx: Prisma.TransactionClient,
    id: string,
    usuario: UsuarioAutenticado,
  ): Promise<{ pedidos: PedidoDelTurno[] }> {
    const filas = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM turnos_pdv WHERE id = ${id} FOR UPDATE
    `;
    if (filas.length === 0) throw new NotFoundException('Turno no encontrado');

    const turno = await tx.turnoPdv.findUniqueOrThrow({ where: { id }, include: INCLUIR_TURNO });
    PdvService.exigirPropio(turno, usuario);
    PdvService.exigirSinCerrar(turno);
    return turno;
  }

  /**
   * El turno abierto de quien entrega en esa tienda, bloqueado hasta el final
   * de la transaccion: el corte de caja espera a que la entrega termine, o la
   * entrega se encuentra el turno ya cerrado y no entra en el.
   */
  private static async turnoParaEntregar(
    tx: Prisma.TransactionClient,
    tiendaId: string,
    usuario: UsuarioAutenticado,
  ): Promise<string> {
    const filas = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM turnos_pdv
      WHERE "tiendaId" = ${tiendaId} AND "cajeroId" = ${usuario.sub} AND "cerradoEn" IS NULL
      FOR UPDATE
    `;
    if (filas.length === 0) {
      throw PdvService.conflicto(
        'SIN_TURNO',
        'Crea tu turno en Punto de Venta antes de entregar: el pedido entra a tu corte de caja.',
      );
    }
    return filas[0].id;
  }

  /** Bloquea la fila de un turno que ya tiene su corte: lo que sigue es su dinero. */
  private static async bloquearCortado(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<TurnoCompleto> {
    const filas = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM turnos_pdv WHERE id = ${id} FOR UPDATE
    `;
    if (filas.length === 0) throw new NotFoundException('Turno no encontrado');

    const turno = await tx.turnoPdv.findUniqueOrThrow({ where: { id }, include: INCLUIR_TURNO });
    if (turno.cerradoEn === null) {
      throw PdvService.conflicto(
        'TURNO_SIN_CORTE',
        `El turno ${turno.folio} todavía no tiene su corte de caja.`,
      );
    }
    return turno;
  }

  /**
   * El turno dicho como lo entienden las cuentas del corte de ruta
   * (`estado-del-corte`), para que el adeudo y el estatus salgan de la misma
   * regla. En caja no hay mercancia que revisar: aceptar el dinero es aceptar
   * el corte, asi que la "entrega aceptada" es la fecha en que se recibio.
   */
  private static enCuenta(
    turno: Pick<TurnoCompleto, 'efectivoCalculado' | 'efectivoRecibido' | 'recibidoEn' | 'abonos'>,
  ): CorteEnCuenta {
    return {
      montoCalculado: turno.efectivoCalculado ?? new Decimal(0),
      montoRecibido: turno.efectivoRecibido,
      entregaAceptadaEn: turno.recibidoEn,
      abonos: turno.abonos,
    };
  }

  /** La caja es de quien la abrio. El administrador puede verla y cerrarla. */
  private static exigirPropio(
    turno: Pick<TurnoPdv, 'cajeroId'>,
    usuario: UsuarioAutenticado,
  ): void {
    if (turno.cajeroId !== usuario.sub && !PdvService.esAdmin(usuario)) {
      throw new ForbiddenException('Ese turno es de otro cajero.');
    }
  }

  private static exigirSinCerrar(turno: Pick<TurnoPdv, 'cerradoEn' | 'folio'>): void {
    if (turno.cerradoEn !== null) {
      throw PdvService.conflicto(
        'TURNO_CERRADO',
        `El turno ${turno.folio} ya tiene su corte de caja.`,
      );
    }
  }

  private static esAdmin(usuario: UsuarioAutenticado): boolean {
    return usuario.rol === RolUsuario.ADMINISTRADOR;
  }

  private static conflicto(code: string, message: string): ConflictException {
    return new ConflictException({ statusCode: 409, code, message });
  }

  /**
   * La direccion del perfil, con la forma que espera el checkout. El pedido
   * guarda su copia, asi que editar el perfil despues no la cambia.
   */
  private async direccionDelPerfil(clienteId: string): Promise<DireccionEntregaDto> {
    const perfil =
      (await this.prisma.cliente.findUnique({
        where: { id: clienteId },
        select: CAMPOS_DIRECCION,
      })) ??
      (await this.prisma.prospecto.findUnique({
        where: { id: clienteId },
        select: CAMPOS_DIRECCION,
      }));
    if (!perfil) throw new NotFoundException('Cliente no encontrado');

    const { calle, colonia, cp, ciudad } = perfil;
    if (!calle?.trim() || !colonia?.trim() || !cp?.trim() || !ciudad?.trim()) {
      throw PdvService.conflicto(
        'SIN_DIRECCION',
        `${perfil.nombre} no tiene una dirección completa en su perfil: no se le puede enviar a domicilio.`,
      );
    }
    return {
      quienRecibe: perfil.quienRecibe?.trim() || perfil.nombre,
      telefono: perfil.telefono.replace(/\D/g, '').slice(-10),
      calle,
      colonia,
      cp,
      ciudad,
      estado: perfil.estado,
      referencias: perfil.referencias,
      lat: perfil.lat,
      lng: perfil.lng,
    };
  }

  private static aCliente(
    perfil: PerfilConDireccion,
    esNuevo: boolean,
    saldoBilletera: number,
    credito = false,
  ): ClientePdvDto {
    const { calle, colonia, cp, ciudad } = perfil;
    const completa = [calle, colonia, cp, ciudad].every((campo) => campo?.trim());
    return {
      id: perfil.id,
      nombre: perfil.nombre,
      telefono: perfil.telefono,
      esNuevo,
      saldoBilletera,
      direccion: completa ? `${calle}, ${colonia}, CP ${cp}, ${ciudad}` : null,
      credito,
    };
  }

  /** Folio servido por una secuencia de Postgres, como los demas. */
  private static async siguienteFolio(tx: Prisma.TransactionClient): Promise<string> {
    const filas = await tx.$queryRaw<{ nextval: bigint }[]>`SELECT nextval('turnos_pdv_folio_seq')`;
    return `TUR${String(filas[0].nextval).padStart(6, '0')}`;
  }

  private static aDto(turno: TurnoCompleto): TurnoDto {
    const totales = totalesDelTurno(turno.pedidos);
    return {
      id: turno.id,
      folio: turno.folio,
      tienda: turno.tienda,
      cajero: turno.cajeroNombre,
      abiertoEn: turno.abiertoEn.toISOString(),
      cerradoEn: turno.cerradoEn?.toISOString() ?? null,
      totales: {
        pedidos: totales.pedidos,
        cobrados: totales.cobrados,
        porEntregar: totales.porEntregar,
        aDomicilio: totales.aDomicilio,
        cancelados: totales.cancelados,
        ventas: totales.ventas.toNumber(),
        // En un turno cerrado manda lo que se congelo en el corte.
        efectivo: (turno.efectivoCalculado ?? totales.efectivo).toNumber(),
        transferencia: totales.transferencia.toNumber(),
        billetera: totales.billetera.toNumber(),
        aCredito: totales.aCredito,
        credito: totales.credito.toNumber(),
        vendidos: totales.vendidos,
        totalVendido: totales.totalVendido.toNumber(),
      },
      efectivoDeclarado: turno.efectivoDeclarado?.toNumber() ?? null,
      diferencia:
        turno.efectivoDeclarado && turno.efectivoCalculado
          ? turno.efectivoDeclarado.sub(turno.efectivoCalculado).toNumber()
          : null,
      notas: turno.notas,
      corte: PdvService.corteDe(turno),
    };
  }

  private static corteDe(turno: TurnoCompleto): CorteDeTurnoDto | null {
    if (turno.estadoCorte === null) return null;
    const porAceptar =
      turno.recibidoEn === null ? turno.efectivoDeclarado : abonoPendiente(turno.abonos)?.monto;
    return {
      estado: turno.estadoCorte,
      efectivoRecibido: turno.efectivoRecibido?.toNumber() ?? null,
      recibidoEn: turno.recibidoEn?.toISOString() ?? null,
      recibidoPorNombre: turno.recibidoPorNombre,
      saldoPendiente: adeudoDelCorte(PdvService.enCuenta(turno)).toNumber(),
      dineroPorAceptar: porAceptar?.toNumber() ?? null,
      abonos: turno.abonos.map((a) => ({
        id: a.id,
        monto: a.monto.toNumber(),
        registradoPorNombre: a.registradoPorNombre,
        nota: a.nota,
        creadoEn: a.creadoEn.toISOString(),
        aceptadoEn: a.aceptadoEn?.toISOString() ?? null,
      })),
    };
  }
}
