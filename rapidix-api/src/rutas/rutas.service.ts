import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  ConfiguracionNegocio,
  EjeBitacora,
  EstadoPago,
  EntregaRuta,
  EstadoPedido,
  MetodoEntrega,
  MetodoPago,
  MotivoDevolucion,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { actorDe, registrarEnBitacora } from '../pedidos/bitacora';
import { FlujoPedidosService, PedidoEnPantallaDto } from '../pedidos/flujo-pedidos.service';
import { NOMBRE_ESTADO_PEDIDO, PedidoEnFlujo } from '../pedidos/flujo';
import { PedidoDto, PedidosService } from '../pedidos/pedidos.service';
import { InventarioService } from '../inventario/inventario.service';
import { ConfiguracionService } from '../configuracion/configuracion.service';
import { importeDeLinea, ListasDePrecio, precioUnitario } from '../catalogo/precios';
import { controlaInventario } from '../catalogo/alimentos';
import { CashbackService } from '../cashback/cashback.service';
import {
  EntregarPedidoDto,
  NoEntregadoDto,
  PrevisualizarEntregaDto,
  RenglonEntregadoDto,
} from './dto/entregar-pedido.dto';
import {
  ajusteDeEntrega,
  CargaLiquidable,
  cuentaDeLaEntrega,
  traeEfectivo,
} from './dinero-del-corte';

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;

/** Como se lee cada motivo en la bitacora. El catalogo cerrado vive en el enum. */
const NOMBRE_MOTIVO: Readonly<Record<MotivoDevolucion, string>> = {
  [MotivoDevolucion.NO_LO_QUISO]: 'no lo quiso',
  [MotivoDevolucion.DANADO]: 'llegó dañado',
  [MotivoDevolucion.SIN_QUIEN_RECIBA]: 'no había quien recibiera',
  [MotivoDevolucion.PRECIO_EQUIVOCADO]: 'precio equivocado',
};

/** La jornada del repartidor tal como la ve su pantalla. */
export interface JornadaDto {
  id: string;
  iniciadaEn: string;
  /** Solo en jornadas finalizadas enteras, de antes de finalizar por entrega. */
  finalizadaEn: string | null;
  /** Renglones que siguen en el camion. Cero no significa que ya pueda liquidar. */
  piezasEnCamion: number;
}

/**
 * Un renglon del camion, como lo ve la pantalla de Rutas.
 *
 * Es lo que se cuenta delante del cliente, y no coincide con el renglon del
 * pedido: un mismo item puede haber salido varias veces, asi que aqui esta el
 * historial de intentos y el pedido solo dice lo que se compro.
 */
export interface RenglonDeCargaDto {
  /** El id que hay que mandar al entregar. */
  pedidoItemId: string;
  productoId: string;
  nombre: string;
  unidad: string;
  cantidadCargada: number;
  cantidadEntregada: number;
  cantidadDevuelta: number;
  precioUnitario: number;
  /** Re-cotizado al volumen que acepto el cliente; `null` si manda el de arriba. */
  precioEntregado: number | null;
  motivoDevolucion: MotivoDevolucion | null;
  /** `false` cuando el corte ya lo descargo: es un intento anterior. */
  enCamion: boolean;
}

/**
 * La evidencia de la entrega que cerro el pedido.
 *
 * Solo el id de la foto y no la imagen: la pantalla la pide aparte, cuando
 * alguien abre el detalle, en vez de arrastrarla en cada consulta del tablero.
 */
export interface EvidenciaEntregaDto {
  fotoId: string | null;
  lat: number | null;
  lng: number | null;
  creadoEn: string;
  /** Quien lo entrego. */
  repartidorNombre: string;
}

/** El pedido con lo que de el va —o fue— en el camion. */
export type PedidoEnRutaDto = PedidoEnPantallaDto & {
  carga: RenglonDeCargaDto[];
  /** `null` mientras no se haya entregado. */
  evidencia: EvidenciaEntregaDto | null;
  /** La entrega en la que va o fue; `null` en bodega. */
  entrega: { id: string; numero: number; nombre: string | null } | null;
};

/** Una entrega (viaje) del repartidor, con lo que lleva contado en vivo. */
export interface EntregaRutaDto {
  id: string;
  /** Folio de reparto (`REP000123`): lo que la identifica fuera de su jornada. */
  folio: string;
  numero: number;
  nombre: string | null;
  creadoEn: string;
  pedidos: number;
  /** Arriba del camion, sin salir todavia. */
  recolectados: number;
  enRuta: number;
  entregados: number;
  /** `null` hasta que se pulsa "Iniciar entrega" dentro de ella. */
  iniciadaEn: string | null;
  /** "Finalizar entrega": ya no sale nada mas en ella hasta reanudarla. */
  finalizadaEn: string | null;
  /** Ya tiene su corte: se consulta, no se mueve. */
  cortada: boolean;
  /**
   * Finanzas rechazo su devolucion y la liquidacion se deshizo: el motivo y
   * cuando. `null` si nunca paso o si ya se volvio a liquidar.
   */
  rechazoDevolucion: { motivo: string; en: string } | null;
}

/** La pantalla de una entrega: sus pedidos y lo que se le puede agregar. */
export interface DetalleEntregaRutaDto {
  jornada: JornadaDto | null;
  entrega: EntregaRutaDto;
  /** `false` si ya se corto (ella o su jornada): se consulta, no se carga. */
  abierta: boolean;
  pedidos: PedidoEnRutaDto[];
  /** Lo que espera en bodega, para subirlo a esta entrega. */
  disponibles: PedidoEnRutaDto[];
}

/** Como acabo el intento de entrega. Es lo que la pantalla le resume al repartidor. */
export interface ResumenEntregaDto {
  piezasEntregadas: number;
  /** Lo que el cliente no acepto. Sigue en el camion hasta el corte. */
  piezasDevueltas: number;
  /**
   * Lo que vale lo que quedo en casa del cliente, ya con los precios
   * re-cotizados. Son solo los productos: el total del pedido suma ademas el
   * envio y resta el cupon.
   */
  importeEntregado: number;
  parcial: boolean;
}

/**
 * La cuenta de la hoja de entrega mientras el repartidor cuenta.
 *
 * La pantalla no suma: manda lo aceptado y el pago, y pinta esto. Los importes
 * salen de las mismas funciones que usa el corte.
 */
export interface PrevisualizacionEntregaDto {
  renglones: {
    pedidoItemId: string;
    cantidadEntregada: number;
    /** El unitario que toca por lo aceptado: el del pedido o el re-cotizado. */
    precio: number;
    importe: number;
  }[];
  /** Lo que vale lo aceptado. */
  productos: number;
  envio: number;
  recargoFuera: number;
  descuento: number;
  /** Lo que el cliente ya pago con su saldo al confirmar. */
  billetera: number;
  /** Si el repartidor cobra en la puerta. */
  cobraEnEfectivo: boolean;
  /** El efectivo a cobrar: el mismo que pedira el corte. */
  aCobrar: number;
  /** `null` mientras el pago recibido no cubra el cobro. */
  cambio: number | null;
  cubre: boolean;
  /**
   * Lo que el pedido a credito queda debiendo: el tope del abono opcional en
   * la puerta. `null` si no es a credito.
   */
  saldoCredito: number | null;
}

/** El pedido tras el intento, y como acabo. */
export interface ResultadoEntregaDto {
  pedido: PedidoEnRutaDto;
  entrega: ResumenEntregaDto;
}

/** Un renglon del camion emparejado con lo que el cliente acepto. */
interface RenglonResuelto {
  carga: CargaEnCamion;
  cantidadEntregada: number;
  motivoDevolucion: MotivoDevolucion | null;
}

/** Lo que hace falta saber de una fila de `CargaRepartidor` para cerrarla. */
interface CargaEnCamion {
  id: string;
  pedidoItemId: string;
  productoId: string;
  cantidadCargada: number;
  precioUnitario: Decimal;
  /** Finanzas le puso precio a mano (`PedidoItem.precioOriginal`): no se re-cotiza. */
  precioFijo: boolean;
}

/** Las pestanas de Rutas. */
export enum FiltroRutas {
  /** Lo que hay en bodega esperando camion. Es de todos hasta que alguien lo toma. */
  DISPONIBLES = 'disponibles',
  /** Lo que lleva encima quien pregunta. */
  EN_CAMION = 'en-camion',
  /** Lo que ya entrego y todavia no ha liquidado: es lo que entrara a su corte. */
  ENTREGADOS = 'entregados',
}

/**
 * La pantalla entera en una sola respuesta: la jornada manda sobre lo que el
 * repartidor puede pulsar, asi que pedirla aparte obligaria a dos viajes en
 * cada refresco de un telefono que trabaja en la calle.
 */
export interface TableroRutasDto {
  /** `null` hasta que crea su primera entrega del dia (que abre la jornada). */
  jornada: JornadaDto | null;
  /** Las entregas de la jornada viva. */
  entregas: EntregaRutaDto[];
  pedidos: PedidoEnRutaDto[];
  conteos: Record<FiltroRutas, number>;
}

/**
 * Lo que espera en bodega. No se filtra por repartidor: un pedido esta libre
 * hasta que alguien lo recolecta, y quien lo recolecta se lo queda.
 */
const DISPONIBLES: Prisma.PedidoWhereInput = {
  estado: EstadoPedido.LISTO_PARA_ENTREGA,
  metodoEntrega: MetodoEntrega.DOMICILIO,
  repartidorId: null,
  // El de un asociado lo entrega el mismo.
  surteAsociado: false,
  estadoPago: { not: EstadoPago.CANCELADO },
};

/**
 * Administracion -> Rutas: la jornada del repartidor y lo que sube al camion.
 *
 * El paso fisico lo escribe `FlujoPedidosService.aplicar()`, igual que en
 * Operaciones; lo que vive aqui son los efectos que solo tiene Rutas —abrir la
 * jornada, apuntar quien se lleva el pedido y que renglones van en el camion—.
 */
@Injectable()
export class RutasService {
  private readonly logger = new Logger(RutasService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pedidos: PedidosService,
    private readonly inventario: InventarioService,
    private readonly configuracion: ConfiguracionService,
    private readonly cashback: CashbackService,
  ) {}

  // ----------------------------------------------------------------
  // Pantalla
  // ----------------------------------------------------------------

  async tablero(
    usuario: UsuarioAutenticado,
    filtro: FiltroRutas,
    limite: number,
  ): Promise<TableroRutasDto> {
    const donde = RutasService.filtros(usuario.sub);

    const [jornada, pedidos, ...cuentas] = await Promise.all([
      this.jornada(usuario.sub),
      this.pedidos.buscar(
        donde[filtro],
        // Lo pendiente, del mas antiguo al mas nuevo: es el orden en que se
        // reparte. Lo entregado al reves, que es el orden en que se revisa.
        { creadoEn: filtro === FiltroRutas.ENTREGADOS ? 'desc' : 'asc' },
        limite,
      ),
      ...Object.values(FiltroRutas).map((f) => this.prisma.pedido.count({ where: donde[f] })),
    ]);
    const conteos = Object.fromEntries(
      Object.values(FiltroRutas).map((f, i) => [f, cuentas[i]]),
    ) as Record<FiltroRutas, number>;

    return {
      jornada,
      entregas: await this.entregasDeLaJornada(jornada?.id ?? null),
      pedidos: await this.conCarga(pedidos),
      conteos,
    };
  }

  /** Las tres pestanas. Dos son de quien pregunta; los disponibles son de nadie. */
  private static filtros(repartidorId: string): Record<FiltroRutas, Prisma.PedidoWhereInput> {
    return {
      [FiltroRutas.DISPONIBLES]: DISPONIBLES,
      // Sin lo de una entrega ya liquidada: eso sigue arriba hasta que
      // Finanzas acepte la devolucion, pero ya no es suyo para moverlo.
      [FiltroRutas.EN_CAMION]: {
        repartidorId,
        estado: { in: [EstadoPedido.RECOLECTADO, EstadoPedido.EN_RUTA] },
        OR: [{ entregaRutaId: null }, { entregaRuta: { corteId: null } }],
      },
      // Sin liquidar: lo ya cortado pertenece a la jornada de aquel dia y se
      // consulta en su corte, no aqui.
      [FiltroRutas.ENTREGADOS]: {
        repartidorId,
        estado: EstadoPedido.ENTREGADO,
        liquidado: false,
      },
    };
  }

  // ----------------------------------------------------------------
  // Jornada
  // ----------------------------------------------------------------

  /** La jornada sin liquidar del repartidor, este abierta o ya finalizada. */
  async jornada(repartidorId: string): Promise<JornadaDto | null> {
    const sesion = await this.prisma.sesionEntrega.findFirst({
      where: { repartidorId, corteId: null },
    });
    return sesion ? this.aJornadaDto(sesion) : null;
  }

  /**
   * "Inicio de entregas".
   *
   * Reabre la jornada que ya estaba finalizada en vez de crear otra: mientras
   * no haya corte es el mismo dia y el mismo camion, y una segunda jornada
   * partiria en dos lo que tiene que liquidarse junto. Lo que no se puede es
   * abrir una teniendo otra viva; eso es doble pulsacion, no un dia nuevo.
   */
  async abrirJornada(usuario: UsuarioAutenticado): Promise<JornadaDto> {
    const viva = await this.prisma.sesionEntrega.findFirst({
      where: { repartidorId: usuario.sub, corteId: null },
    });

    if (viva?.finalizadaEn === null) {
      throw new ConflictException({
        statusCode: 409,
        code: 'JORNADA_ABIERTA',
        message: 'Ya tienes una jornada de entregas abierta.',
      });
    }

    if (viva) {
      const reabierta = await this.prisma.sesionEntrega.update({
        where: { id: viva.id },
        data: { finalizadaEn: null },
      });
      this.logger.log(`Jornada ${reabierta.id} reabierta por ${usuario.nombre}`);
      return this.aJornadaDto(reabierta);
    }

    try {
      const nueva = await this.prisma.sesionEntrega.create({
        data: { repartidorId: usuario.sub },
      });
      this.logger.log(`Jornada ${nueva.id} iniciada por ${usuario.nombre}`);
      return this.aJornadaDto(nueva);
    } catch (fallo) {
      // El indice parcial `sesiones_entrega_una_viva` es lo que de verdad
      // impide dos jornadas: la comprobacion de arriba solo da el mensaje
      // bueno, y entre ella y esto cabe una segunda pulsacion.
      if (fallo instanceof Prisma.PrismaClientKnownRequestError && fallo.code === 'P2002') {
        throw new ConflictException({
          statusCode: 409,
          code: 'JORNADA_ABIERTA',
          message: 'Ya tienes una jornada de entregas abierta.',
        });
      }
      throw fallo;
    }
  }

  /**
   * La jornada sin liquidar, o el 409 que dice que falta pulsar algo.
   *
   * Con `activa` se exige ademas que no este finalizada. Finalizar ya es cosa
   * de cada entrega; esto queda por las jornadas que se finalizaron enteras
   * antes de que existieran, y que se reanudan con "Reanudar entrega".
   */
  private async exigirJornada(
    tx: Prisma.TransactionClient,
    repartidorId: string,
    opciones: { activa: boolean },
  ): Promise<{ id: string; iniciadaEn: Date; finalizadaEn: Date | null }> {
    const jornada = await tx.sesionEntrega.findFirst({
      where: { repartidorId, corteId: null },
    });
    if (!jornada) {
      throw new ConflictException({
        statusCode: 409,
        code: 'SIN_JORNADA',
        message: 'Crea una entrega en Rutas antes de cargar el camión.',
      });
    }
    if (opciones.activa && jornada.finalizadaEn) {
      throw new ConflictException({
        statusCode: 409,
        code: 'JORNADA_FINALIZADA',
        message: 'Tu jornada está finalizada. Pulsa «Reanudar entrega» para seguir.',
      });
    }
    return jornada;
  }

  /**
   * La jornada viva del repartidor para colgarle una entrega: la abre si no
   * tiene y la reabre si estaba finalizada. Rutas ya no tiene boton de "Inicio
   * de entregas": la primera entrega del dia es la que arranca la jornada, y el
   * corte de la ultima la cierra.
   *
   * Dos pulsaciones a la vez chocan con el indice `sesiones_entrega_una_viva`
   * (P2002), que `crearEntrega` ya traduce a un 409.
   */
  private static async asegurarJornada(
    tx: Prisma.TransactionClient,
    repartidorId: string,
  ): Promise<{ id: string }> {
    const viva = await tx.sesionEntrega.findFirst({
      where: { repartidorId, corteId: null },
    });
    if (!viva) return tx.sesionEntrega.create({ data: { repartidorId } });
    if (viva.finalizadaEn) {
      return tx.sesionEntrega.update({ where: { id: viva.id }, data: { finalizadaEn: null } });
    }
    return viva;
  }

  private async aJornadaDto(sesion: {
    id: string;
    iniciadaEn: Date;
    finalizadaEn: Date | null;
  }): Promise<JornadaDto> {
    // Lo que queda arriba es lo cargado menos lo que se quedo el cliente: una
    // entrega parcial deja el renglon abierto hasta el corte, y sumar solo
    // `cantidadCargada` contaria mercancia que ya no va en el camion.
    const filas = await this.prisma.$queryRaw<{ piezas: number }[]>`
      SELECT COALESCE(SUM("cantidadCargada" - "cantidadEntregada"), 0)::int AS piezas
      FROM carga_repartidor
      WHERE "sesionId" = ${sesion.id} AND "cerradoEn" IS NULL
    `;
    return {
      id: sesion.id,
      iniciadaEn: sesion.iniciadaEn.toISOString(),
      finalizadaEn: sesion.finalizadaEn?.toISOString() ?? null,
      piezasEnCamion: filas[0]?.piezas ?? 0,
    };
  }

  // ----------------------------------------------------------------
  // Camion
  // ----------------------------------------------------------------

  /**
   * "Recolectado": el pedido sube al camion de quien pulsa, dentro de una de
   * sus entregas.
   *
   * Seis efectos en la misma transaccion, ademas del paso:
   *
   *  1. El pedido se queda con su repartidor. El primero que lo toma es el
   *     dueno; los demas ya no lo ven disponible.
   *  2. Queda en la entrega que se eligio. Es una sola columna, asi que no
   *     puede ir en dos entregas a la vez.
   *  3. Cada renglon del pedido abre su fila de `CargaRepartidor` con el precio
   *     congelado, que es lo que luego se compara con lo que el cliente acepte.
   *  4. Sus piezas suman al saldo en ruta de cada producto (`subirARuta`).
   *  5. Con el control de inventario encendido, salen del fisico
   *     (`registrarSalidaARuta`): desde aqui estan en el camion, no en el
   *     estante. Si el fisico no alcanza, la recoleccion entera se rechaza.
   *  6. El paso y su renglon de bitacora, por el camino de siempre.
   */
  async recolectar(
    id: string,
    entregaId: string,
    usuario: UsuarioAutenticado,
    nota?: string,
  ): Promise<PedidoEnRutaDto> {
    const controlInventario = (await this.configuracion.obtener()).controlInventario;

    await this.prisma.$transaction(async (tx) => {
      // Dentro de la transaccion: entre la comprobacion y la escritura cabe un
      // corte que deje la jornada liquidada, y la carga colgaria de una jornada
      // ya cerrada.
      const jornada = await this.exigirJornada(tx, usuario.sub, { activa: true });
      const entrega = await RutasService.exigirEntregaPropia(tx, entregaId, usuario.sub);
      if (entrega.sesionId !== jornada.id) {
        throw new ConflictException({
          statusCode: 409,
          code: 'ENTREGA_DE_OTRA_JORNADA',
          message: 'Esa entrega es de una jornada que ya se cortó. Crea una nueva.',
        });
      }
      // Se carga antes de iniciar: el inicio es la salida, no la carga.
      RutasService.exigirEntregaViva(entrega, { paraCargar: true });

      const pedido = await this.bloquearParaRutas(tx, id);
      // Antes que el flujo: "va en otra entrega" explica mejor que "no se puede
      // pasar de Recolectado a Recolectado".
      if (pedido.entregaRutaId !== null && pedido.entregaRutaId !== entregaId) {
        throw new ConflictException({
          statusCode: 409,
          code: 'EN_OTRA_ENTREGA',
          message: 'Ese pedido ya va en otra entrega.',
        });
      }
      const transicion = FlujoPedidosService.exigirAvance(pedido, EstadoPedido.RECOLECTADO);
      FlujoPedidosService.exigirSeccion(usuario, transicion);
      RutasService.exigirPropio(pedido, usuario);

      try {
        await tx.cargaRepartidor.createMany({
          data: pedido.items.map((item) => ({
            sesionId: jornada.id,
            repartidorId: usuario.sub,
            entregaRutaId: entrega.id,
            pedidoId: pedido.id,
            pedidoItemId: item.id,
            productoId: item.productoId,
            cantidadCargada: item.cantidad,
            precioUnitario: item.precioUnitario,
          })),
        });
      } catch (fallo) {
        // `carga_repartidor_item_en_camion`: el renglon ya salio y no ha
        // regresado. Pasa si el pedido se recolecto desde otro telefono.
        if (fallo instanceof Prisma.PrismaClientKnownRequestError && fallo.code === 'P2002') {
          throw new ConflictException({
            statusCode: 409,
            code: 'ITEM_EN_CAMION',
            message: 'Ese pedido ya va en un camión. Actualiza la pantalla.',
          });
        }
        throw fallo;
      }
      await this.inventario.subirARuta(tx, pedido.items);
      if (controlaInventario(controlInventario, pedido.pedidoAlimentosId !== null)) {
        await this.inventario.registrarSalidaARuta(tx, id, pedido.folio, pedido.items, {
          usuarioId: usuario.sub,
          usuarioNombre: usuario.nombre,
        });
      }

      await FlujoPedidosService.aplicar(
        tx,
        id,
        transicion,
        actorDe(usuario),
        RutasService.nota(`Subió a la entrega ${entrega.folio}.`, nota),
      );
      await tx.pedido.update({
        where: { id },
        data: { repartidorId: usuario.sub, entregaRutaId: entrega.id },
      });

      this.logger.log(
        `Pedido ${pedido.folio} recolectado por ${usuario.nombre} en la entrega ` +
          `${entrega.folio}: ${pedido.items.length} renglón(es) al camión`,
      );
    });

    return this.pedidoConCarga(id);
  }

  /**
   * Baja el pedido del camion antes de salir: vuelve a bodega y queda libre
   * para otra entrega. Solo con la entrega sin iniciar: iniciada, ya salio.
   *
   * Solo en RECOLECTADO: ya en ruta la mercancia esta en la calle, y lo que no
   * se entregue regresa por el corte, que es quien la cuenta. Las filas de
   * carga se **borran** en vez de cerrarse: cerrarlas las contaria como
   * devueltas y el corte reingresaria al inventario algo que nunca salio.
   *
   * Deshace tambien los dos saldos que movio recolectar: las piezas dejan de
   * contar en ruta (`bajarDeRuta`) y, con el control de inventario encendido,
   * vuelven al fisico (`registrarRegresoDeRuta`).
   *
   * Es un retroceso del eje fisico, como el del corte, y por eso no pasa por
   * `TRANSICIONES`: no es un paso adelante sino deshacer la carga.
   */
  async quitarDeEntrega(id: string, usuario: UsuarioAutenticado): Promise<PedidoEnRutaDto> {
    const controlInventario = (await this.configuracion.obtener()).controlInventario;

    await this.prisma.$transaction(async (tx) => {
      await this.exigirJornada(tx, usuario.sub, { activa: true });
      const pedido = await this.bloquearParaRutas(tx, id);
      RutasService.exigirPropio(pedido, usuario);
      await RutasService.exigirSuEntregaViva(tx, pedido.entregaRutaId, { paraCargar: true });
      // Iniciada la entrega el camion ya salio con su carga: bajar un pedido
      // por error lo devolveria a bodega sin que haya vuelto. Lo que no se
      // entregue regresa por el corte.
      if (pedido.entregaRutaId !== null) {
        const entrega = await tx.entregaRuta.findUniqueOrThrow({
          where: { id: pedido.entregaRutaId },
          select: { iniciadaEn: true },
        });
        if (entrega.iniciadaEn !== null) {
          throw new ConflictException({
            statusCode: 409,
            code: 'ENTREGA_INICIADA',
            message:
              'La entrega ya se inició: sus pedidos ya no se quitan. Si no se entrega, márcalo «No entregado».',
          });
        }
      }

      if (pedido.estado !== EstadoPedido.RECOLECTADO) {
        throw new ConflictException({
          statusCode: 409,
          code: 'YA_SALIO',
          message:
            pedido.estado === EstadoPedido.EN_RUTA
              ? 'Ese pedido ya salió a ruta: si no se entrega, regresa en el corte.'
              : `Solo se quita un pedido que está en "Recolectado", y ese está en "${NOMBRE_ESTADO_PEDIDO[pedido.estado]}".`,
        });
      }

      // Lo que baja del saldo en ruta se lee de las filas antes de borrarlas:
      // es lo que de verdad subio, no lo que hoy diga el pedido.
      const cargas = await tx.cargaRepartidor.findMany({
        where: { pedidoId: id, cerradoEn: null },
        select: { productoId: true, cantidadCargada: true },
      });
      const bajan = cargas.map((c) => ({ productoId: c.productoId, cantidad: c.cantidadCargada }));
      await this.inventario.bajarDeRuta(tx, bajan);
      // Y vuelve al estante lo que recolectar saco del fisico. El apartado no
      // se toca: el pedido sigue siendo de su cliente.
      if (controlaInventario(controlInventario, pedido.pedidoAlimentosId !== null)) {
        await this.inventario.registrarRegresoDeRuta(tx, id, pedido.folio, bajan, {
          usuarioId: usuario.sub,
          usuarioNombre: usuario.nombre,
        });
      }
      await tx.cargaRepartidor.deleteMany({ where: { pedidoId: id, cerradoEn: null } });
      await tx.pedido.update({
        where: { id },
        data: {
          estado: EstadoPedido.LISTO_PARA_ENTREGA,
          repartidorId: null,
          entregaRutaId: null,
        },
      });
      await registrarEnBitacora(
        tx,
        id,
        {
          eje: EjeBitacora.PEDIDO,
          estadoAnterior: EstadoPedido.RECOLECTADO,
          estadoNuevo: EstadoPedido.LISTO_PARA_ENTREGA,
          nota: 'Se bajó del camión antes de salir: vuelve a bodega.',
        },
        actorDe(usuario),
      );

      this.logger.log(`Pedido ${pedido.folio} bajado del camión por ${usuario.nombre}`);
    });

    return this.pedidoConCarga(id);
  }

  // ----------------------------------------------------------------
  // Entregas
  // ----------------------------------------------------------------

  /**
   * Folio de reparto, servido por una secuencia de Postgres igual que el de los
   * pedidos: legible, sin colisiones y sin guion.
   */
  private static async siguienteFolio(tx: Prisma.TransactionClient): Promise<string> {
    const filas = await tx.$queryRaw<
      { nextval: bigint }[]
    >`SELECT nextval('entregas_ruta_folio_seq')`;
    return `REP${String(filas[0].nextval).padStart(6, '0')}`;
  }

  /**
   * "Crear entrega": un viaje nuevo dentro de la jornada, con el siguiente
   * numero. Nace sin iniciar: se arranca con "Iniciar entrega" dentro de ella.
   * El indice unico (sesion, numero) cubre la doble pulsacion: la segunda
   * choca y se le pide repetir.
   */
  async crearEntrega(usuario: UsuarioAutenticado, nombre?: string): Promise<EntregaRutaDto> {
    try {
      const creada = await this.prisma.$transaction(async (tx) => {
        const jornada = await RutasService.asegurarJornada(tx, usuario.sub);
        const ultima = await tx.entregaRuta.aggregate({
          where: { sesionId: jornada.id },
          _max: { numero: true },
        });
        return tx.entregaRuta.create({
          data: {
            folio: await RutasService.siguienteFolio(tx),
            sesionId: jornada.id,
            repartidorId: usuario.sub,
            numero: (ultima._max.numero ?? 0) + 1,
            nombre: nombre?.trim() || null,
          },
        });
      });
      this.logger.log(`Entrega ${creada.folio} creada por ${usuario.nombre}`);
      return (await this.resumenesDeEntregas([creada]))[0];
    } catch (fallo) {
      if (fallo instanceof Prisma.PrismaClientKnownRequestError && fallo.code === 'P2002') {
        throw new ConflictException({
          statusCode: 409,
          code: 'ENTREGA_DUPLICADA',
          message: 'Se crearon dos entregas a la vez. Actualiza la pantalla e inténtalo otra vez.',
        });
      }
      throw fallo;
    }
  }

  /**
   * Una entrega con sus pedidos y, para irle agregando, lo que espera en
   * bodega. En un solo viaje: es la pantalla desde la que se carga el camion.
   */
  async detalleEntrega(id: string, usuario: UsuarioAutenticado): Promise<DetalleEntregaRutaDto> {
    const entrega = await RutasService.exigirEntregaPropia(this.prisma, id, usuario.sub);
    const [jornada, suyos, disponibles] = await Promise.all([
      this.jornada(usuario.sub),
      this.pedidos.buscar({ entregaRutaId: id }, { creadoEn: 'asc' }, 200),
      this.pedidos.buscar(DISPONIBLES, { creadoEn: 'asc' }, 200),
    ]);
    const [resumen] = await this.resumenesDeEntregas([entrega]);
    return {
      jornada,
      entrega: resumen,
      // Una entrega ya cortada, o de una jornada ya cortada, se consulta pero
      // no se carga.
      abierta: jornada !== null && entrega.sesionId === jornada.id && entrega.corteId === null,
      pedidos: await this.conCarga(suyos),
      disponibles: await this.conCarga(disponibles),
    };
  }

  /**
   * "Iniciar entrega", dentro de ella: cada viaje arranca por su lado, cuando
   * el repartidor ya lo cargo y sale, y no al crearlo. Cargar no lo pide; salir
   * a ruta y entregar si. Pulsarlo dos veces deja la misma hora de inicio.
   */
  async iniciarEntrega(id: string, usuario: UsuarioAutenticado): Promise<EntregaRutaDto> {
    const entrega = await RutasService.exigirEntregaPropia(this.prisma, id, usuario.sub);
    RutasService.exigirSinCorte(entrega);
    if (entrega.iniciadaEn) return (await this.resumenesDeEntregas([entrega]))[0];

    const iniciada = await this.prisma.entregaRuta.update({
      where: { id },
      data: { iniciadaEn: new Date() },
    });
    this.logger.log(`Entrega ${iniciada.folio} iniciada por ${usuario.nombre}`);
    return (await this.resumenesDeEntregas([iniciada]))[0];
  }

  /**
   * "Finalizar entrega": ya no sale nada mas en ella, pero sigue viva hasta su
   * corte. No exige que todo este entregado a proposito: lo que no se entrego
   * regresa a bodega al cortarla, y esa es justo la razon de cerrar.
   *
   * Pulsarlo dos veces no es un error: deja la misma entrega finalizada.
   */
  async finalizarEntrega(id: string, usuario: UsuarioAutenticado): Promise<EntregaRutaDto> {
    const entrega = await RutasService.exigirEntregaPropia(this.prisma, id, usuario.sub);
    RutasService.exigirSinCorte(entrega);
    if (entrega.finalizadaEn) return (await this.resumenesDeEntregas([entrega]))[0];
    // Una sin iniciar no salio nunca: no hay nada que finalizar, solo su corte.
    if (!entrega.iniciadaEn) {
      throw new ConflictException({
        statusCode: 409,
        code: 'ENTREGA_SIN_INICIAR',
        message: 'Esa entrega no se ha iniciado: no hay nada que finalizar.',
      });
    }

    const finalizada = await this.prisma.entregaRuta.update({
      where: { id },
      data: { finalizadaEn: new Date() },
    });
    this.logger.log(`Entrega ${finalizada.folio} finalizada por ${usuario.nombre}`);
    return (await this.resumenesDeEntregas([finalizada]))[0];
  }

  /**
   * La vuelve a abrir mientras no tenga corte: es la misma entrega. Reabre
   * tambien su jornada si quedo finalizada entera (de antes de que finalizar
   * fuera cosa de cada entrega): ya no hay otro boton que la reanude.
   */
  async reanudarEntrega(id: string, usuario: UsuarioAutenticado): Promise<EntregaRutaDto> {
    const entrega = await RutasService.exigirEntregaPropia(this.prisma, id, usuario.sub);
    RutasService.exigirSinCorte(entrega);
    await this.prisma.sesionEntrega.updateMany({
      where: { id: entrega.sesionId, corteId: null, finalizadaEn: { not: null } },
      data: { finalizadaEn: null },
    });
    if (!entrega.finalizadaEn) return (await this.resumenesDeEntregas([entrega]))[0];

    const reanudada = await this.prisma.entregaRuta.update({
      where: { id },
      data: { finalizadaEn: null },
    });
    this.logger.log(`Entrega ${reanudada.folio} reanudada por ${usuario.nombre}`);
    return (await this.resumenesDeEntregas([reanudada]))[0];
  }

  /** Las entregas de la jornada viva, de la primera a la ultima. */
  private async entregasDeLaJornada(jornadaId: string | null): Promise<EntregaRutaDto[]> {
    if (!jornadaId) return [];
    const entregas = await this.prisma.entregaRuta.findMany({
      where: { sesionId: jornadaId },
      orderBy: { numero: 'asc' },
    });
    return this.resumenesDeEntregas(entregas);
  }

  /** Cuantos pedidos lleva cada entrega y en que va cada uno, contados en vivo. */
  private async resumenesDeEntregas(entregas: EntregaRuta[]): Promise<EntregaRutaDto[]> {
    if (entregas.length === 0) return [];
    const cuentas = await this.prisma.pedido.groupBy({
      by: ['entregaRutaId', 'estado'],
      where: { entregaRutaId: { in: entregas.map((e) => e.id) } },
      _count: { _all: true },
    });
    return entregas.map((e) => {
      const deEsta = cuentas.filter((c) => c.entregaRutaId === e.id);
      const cuantos = (estado: EstadoPedido): number =>
        deEsta.find((c) => c.estado === estado)?._count._all ?? 0;
      return {
        id: e.id,
        folio: e.folio,
        numero: e.numero,
        nombre: e.nombre,
        creadoEn: e.creadoEn.toISOString(),
        pedidos: deEsta.reduce((suma, c) => suma + c._count._all, 0),
        recolectados: cuantos(EstadoPedido.RECOLECTADO),
        enRuta: cuantos(EstadoPedido.EN_RUTA),
        entregados: cuantos(EstadoPedido.ENTREGADO),
        iniciadaEn: e.iniciadaEn?.toISOString() ?? null,
        finalizadaEn: e.finalizadaEn?.toISOString() ?? null,
        cortada: e.corteId !== null,
        rechazoDevolucion:
          e.rechazoDevolucion && e.rechazoDevolucionEn
            ? { motivo: e.rechazoDevolucion, en: e.rechazoDevolucionEn.toISOString() }
            : null,
      };
    });
  }

  /** La entrega, si es de quien pregunta. De otro repartidor, ni se ve. */
  private static async exigirEntregaPropia(
    tx: Prisma.TransactionClient,
    id: string,
    repartidorId: string,
  ): Promise<EntregaRuta> {
    const entrega = await tx.entregaRuta.findFirst({ where: { id, repartidorId } });
    if (!entrega) throw new NotFoundException('Entrega no encontrada');
    return entrega;
  }

  private static exigirSinCorte(entrega: { corteId: string | null }): void {
    if (entrega.corteId === null) return;
    throw new ConflictException({
      statusCode: 409,
      code: 'ENTREGA_CORTADA',
      message: 'Esa entrega ya tiene su corte: solo se consulta.',
    });
  }

  /**
   * Nada se mueve en una entrega finalizada o cortada: lo que salga despues de
   * finalizarla quedaria fuera del corte que ya se iba a hacer.
   *
   * Sin iniciar solo se **carga**: el repartidor sube y baja pedidos del camion
   * y, ya cargado, pulsa "Iniciar entrega" para salir. Por eso `paraCargar`
   * (recolectar y quitar) no pide inicio; salir a ruta y entregar si. Quitar,
   * ademas, solo se permite sin iniciar (lo comprueba `quitarDeEntrega`).
   */
  private static exigirEntregaViva(
    entrega: {
      corteId: string | null;
      iniciadaEn: Date | null;
      finalizadaEn: Date | null;
    },
    { paraCargar = false }: { paraCargar?: boolean } = {},
  ): void {
    RutasService.exigirSinCorte(entrega);
    if (entrega.iniciadaEn === null && !paraCargar) {
      throw new ConflictException({
        statusCode: 409,
        code: 'ENTREGA_SIN_INICIAR',
        message: 'Pulsa «Iniciar entrega» antes de salir a ruta.',
      });
    }
    if (entrega.finalizadaEn === null) return;
    throw new ConflictException({
      statusCode: 409,
      code: 'ENTREGA_FINALIZADA',
      message: 'Finalizaste esa entrega: reanúdala o haz su corte.',
    });
  }

  /** La de un pedido que ya va en camion. Sin entrega (de antes de que existieran), pasa. */
  private static async exigirSuEntregaViva(
    tx: Prisma.TransactionClient,
    entregaRutaId: string | null,
    opciones?: { paraCargar?: boolean },
  ): Promise<void> {
    if (entregaRutaId === null) return;
    const entrega = await tx.entregaRuta.findUniqueOrThrow({ where: { id: entregaRutaId } });
    RutasService.exigirEntregaViva(entrega, opciones);
  }

  /**
   * "Entregado": el cliente se queda con la mercancia y el pedido se cierra.
   *
   * Lo que viaja es lo que **acepto** de cada renglon, que es lo que el
   * repartidor cuenta delante de el. Efectos, todos en la misma transaccion:
   *
   *  1. Cada renglon guarda lo aceptado, su motivo y —si sobro algo— el precio
   *     re-cotizado al volumen que de verdad se lleva.
   *  2. La evidencia (`EntregaPedido`) apunta a las imagenes ya subidas.
   *  3. El paso a ENTREGADO con su renglon de bitacora.
   *  4. Si fue parcial, el pedido queda como se entrego (`dejarComoSeEntrego`):
   *     sus renglones, su total y el cashback que gana.
   *  5. Lo aceptado deja de contar en el saldo en ruta (`bajarDeRuta`).
   *
   * **El fisico no se mueve aqui**: salio del estante al recolectar. Se sigue
   * llamando a `registrarEntrega` solo por el pedido que subio al camion antes
   * de que existiera la salida a ruta: ese no tiene movimiento RUTA y saca su
   * fisico en este momento, como antes. Para los demas no encuentra nada que
   * sacar.
   *
   * Lo que **no** pasa aqui es la vuelta de lo rechazado: sigue en el camion
   * hasta el corte, y es el corte quien la descarga (`cantidadDevuelta`,
   * `cerradoEn`), la devuelve al fisico y la libera para venta.
   */
  async entregar(
    id: string,
    dto: EntregarPedidoDto,
    usuario: UsuarioAutenticado,
  ): Promise<ResultadoEntregaDto> {
    let resumen: ResumenEntregaDto;
    const config = await this.configuracion.obtener();
    const controlInventario = config.controlInventario;

    await this.prisma.$transaction(async (tx) => {
      await this.exigirJornada(tx, usuario.sub, { activa: true });

      const pedido = await this.bloquearParaRutas(tx, id);
      const transicion = FlujoPedidosService.exigirAvance(pedido, EstadoPedido.ENTREGADO);
      FlujoPedidosService.exigirSeccion(usuario, transicion);
      RutasService.exigirPropio(pedido, usuario);
      await RutasService.exigirSuEntregaViva(tx, pedido.entregaRutaId);

      const cargas = await this.cargasDelCamion(tx, id);
      const renglones = RutasService.emparejar(cargas, dto.items);
      await RutasService.exigirImagenes(tx, dto);
      const listasPorProducto = await RutasService.listasDePrecio(tx, cargas);

      let entregadas = 0;
      let devueltas = 0;
      const liquidables: (CargaEnCamion & CargaLiquidable)[] = [];

      for (const { carga, cantidadEntregada, motivoDevolucion } of renglones) {
        const precioEntregado = RutasService.recotizar(
          carga,
          cantidadEntregada,
          listasPorProducto.get(carga.productoId),
        );

        await tx.cargaRepartidor.update({
          where: { id: carga.id },
          data: { cantidadEntregada, motivoDevolucion, precioEntregado },
        });

        entregadas += cantidadEntregada;
        devueltas += carga.cantidadCargada - cantidadEntregada;
        liquidables.push({ ...carga, cantidadEntregada, precioEntregado });
      }

      if (entregadas === 0) {
        throw new ConflictException({
          statusCode: 409,
          code: 'NADA_ENTREGADO',
          message: 'Si el cliente no aceptó nada, márcalo como "No entregado".',
        });
      }

      const pagoRecibido = dto.pagoRecibido === undefined ? null : new Decimal(dto.pagoRecibido);
      const cuenta = cuentaDeLaEntrega(pedido, liquidables, pagoRecibido);
      const importe = cuenta.productos;
      // Solo si lo manda: la pantalla lo pide siempre que haya efectivo, pero
      // un cliente viejo que no lo conoce no debe quedarse sin poder entregar.
      if (pagoRecibido !== null && !cuenta.cubre) {
        throw new BadRequestException(
          cuenta.saldoCredito !== null
            ? {
                statusCode: 400,
                code: 'ABONO_EXCEDE_SALDO',
                message: `El abono pasa de lo que debe el pedido: $${cuenta.saldoCredito.toFixed(2)}.`,
              }
            : {
                statusCode: 400,
                code: 'PAGO_INSUFICIENTE',
                message: `El pago recibido no cubre los $${cuenta.aCobrar.toFixed(2)} a cobrar.`,
              },
        );
      }

      await this.dejarComoSeEntrego(tx, id, liquidables, config);

      // A credito no se cobra, pero el cliente puede abonar. Es un pago mas
      // del pedido, sin ingreso propio: el dinero lo trae el repartidor y
      // entra al libro con su corte.
      const abono =
        cuenta.saldoCredito !== null && pagoRecibido !== null && pagoRecibido.greaterThan(0)
          ? pagoRecibido
          : null;
      if (abono) {
        await tx.pagoPedido.create({
          data: {
            pedidoId: id,
            monto: abono,
            metodo: MetodoPago.EFECTIVO,
            enPuerta: true,
            nota: 'Abono al entregar.',
            registradoPorId: usuario.sub,
          },
        });
      }

      // Lo aceptado ya no va en el camion. Lo rechazado sigue en ruta hasta
      // que el corte lo descargue.
      await this.inventario.bajarDeRuta(
        tx,
        renglones.map((r) => ({ productoId: r.carga.productoId, cantidad: r.cantidadEntregada })),
      );

      // Solo saca algo de un pedido recolectado antes de la salida a ruta.
      if (controlInventario) {
        await this.inventario.registrarEntrega(
          tx,
          id,
          pedido.folio,
          renglones.map((r) => ({ productoId: r.carga.productoId, cantidad: r.cantidadEntregada })),
          { usuarioId: usuario.sub, usuarioNombre: usuario.nombre },
        );
      }

      await tx.entregaPedido.create({
        data: {
          pedidoId: id,
          repartidorId: usuario.sub,
          fotoId: dto.fotoId ?? null,
          firmaId: dto.firmaId ?? null,
          lat: dto.lat ?? null,
          lng: dto.lng ?? null,
        },
      });

      await FlujoPedidosService.aplicar(
        tx,
        id,
        transicion,
        actorDe(usuario),
        RutasService.nota(
          [
            devueltas > 0 ? `Entrega parcial: ${devueltas} pieza(s) no aceptadas.` : null,
            // Queda en la bitacora para que Finanzas, al recibir el corte,
            // pueda cotejar el cambio que salio de la bolsa del repartidor.
            pagoRecibido !== null && cuenta.cambio !== null && !cuenta.aCobrar.isZero()
              ? `Recibió $${pagoRecibido.toFixed(2)}, cambio $${cuenta.cambio.toFixed(2)}.`
              : null,
            abono ? `Abonó $${abono.toFixed(2)} en la puerta.` : null,
          ]
            .filter(Boolean)
            .join(' ') || null,
          dto.nota,
        ),
      );

      // A credito, desde que el cliente lo recibe ya debe: entra a CXC con la
      // fecha de entrega, de la que corren sus dias de credito. Con el total ya
      // ajustado a lo que acepto y descontado lo que abono en la puerta.
      await FlujoPedidosService.abrirCxc(tx, id);

      resumen = {
        piezasEntregadas: entregadas,
        piezasDevueltas: devueltas,
        importeEntregado: importe.toNumber(),
        parcial: devueltas > 0,
      };
      this.logger.log(
        `Pedido ${pedido.folio} entregado por ${usuario.nombre}: ` +
          `${entregadas} pieza(s), $${importe.toString()}` +
          (devueltas > 0 ? `, ${devueltas} devuelta(s)` : ''),
      );
    });

    return {
      pedido: await this.pedidoConCarga(id),
      entrega: resumen!,
    };
  }

  /**
   * El pedido pasa a ser lo que se entrego: si pidio 10 y acepto 5, el pedido
   * dice 5, al precio que toca por 5, y su total baja en lo que no se llevo.
   * Lo que se cargo y lo que se rechazo sigue contado en los renglones del
   * camion, que es donde vive la historia del intento.
   *
   * Con el total cambian las cuentas que colgaban de el, en la misma
   * transaccion:
   *  - el cashback se recalcula con el % congelado al comprar, sobre lo que se
   *    quedo; si ya estaba acreditado se retira la diferencia (nunca mas del
   *    saldo, como al cancelar);
   *  - la billetera que ya no hace falta vuelve al cliente;
   *  - `totalGastado` baja lo mismo que el total y el nivel se recalcula.
   *
   * Una entrega completa no toca nada.
   */
  private async dejarComoSeEntrego(
    tx: Prisma.TransactionClient,
    pedidoId: string,
    liquidables: (CargaEnCamion & CargaLiquidable)[],
    config: Pick<ConfiguracionNegocio, 'montoMinimoCashback' | 'multiplicadorCashback'>,
  ): Promise<void> {
    const cambiados = liquidables.filter(
      (c) => c.cantidadEntregada !== c.cantidadCargada || c.precioEntregado !== null,
    );
    if (cambiados.length === 0) return;

    for (const c of cambiados) {
      await tx.pedidoItem.update({
        where: { id: c.pedidoItemId },
        data: {
          cantidad: c.cantidadEntregada,
          precioUnitario: c.precioEntregado ?? c.precioUnitario,
        },
      });
    }

    const pedido = await tx.pedido.findUniqueOrThrow({
      where: { id: pedidoId },
      select: {
        folio: true,
        clienteId: true,
        subtotal: true,
        total: true,
        pagadoConBilletera: true,
        pagoCon: true,
        porcentajeCashback: true,
        cashbackGenerado: true,
        cashbackAcreditadoEn: true,
        items: {
          select: {
            precioUnitario: true,
            cantidad: true,
            producto: { select: { aplicaCashback: true } },
          },
        },
      },
    });

    const ajuste = ajusteDeEntrega(pedido, liquidables);
    const base = pedido.items
      .filter((i) => i.producto.aplicaCashback)
      .reduce((suma, i) => suma.add(importeDeLinea(i.precioUnitario, i.cantidad)), new Decimal(0));
    // Nunca sube: la re-cotizacion podria dar un unitario mayor, pero el
    // cliente no gana premio por llevarse menos.
    const cashback = Decimal.min(
      pedido.cashbackGenerado,
      CashbackService.aBilletera(
        CashbackService.calcular(base, pedido.porcentajeCashback, config.montoMinimoCashback),
        config.multiplicadorCashback,
      ),
    );
    const aPagar = ajuste.total.sub(ajuste.pagadoConBilletera);

    await tx.pedido.update({
      where: { id: pedidoId },
      data: {
        subtotal: Decimal.max(0, pedido.subtotal.sub(ajuste.noEntregado)),
        total: ajuste.total,
        pagadoConBilletera: ajuste.pagadoConBilletera,
        // El cambio que se aviso al comprar era sobre el total de entonces.
        cambio: pedido.pagoCon ? Decimal.max(0, pedido.pagoCon.sub(aPagar)) : null,
        cashbackGenerado: cashback,
      },
    });

    // El saldo se bloquea antes de tocarlo, igual que en el checkout.
    const filas = await tx.$queryRaw<{ saldoCashback: Prisma.Decimal }[]>`
      SELECT "saldoCashback" FROM clientes WHERE id = ${pedido.clienteId} FOR UPDATE
    `;
    let saldo = new Decimal(filas[0]?.saldoCashback ?? 0);

    if (ajuste.billeteraDevuelta.greaterThan(0)) {
      await tx.movimientoCashback.create({
        data: {
          clienteId: pedido.clienteId,
          pedidoId,
          monto: ajuste.billeteraDevuelta,
          concepto: `Devolución de Monedero electrónico: el pedido ${pedido.folio} se entregó incompleto`,
        },
      });
      saldo = saldo.add(ajuste.billeteraDevuelta);
    }

    const sobra = pedido.cashbackGenerado.sub(cashback);
    if (pedido.cashbackAcreditadoEn && sobra.greaterThan(0)) {
      const retirable = Decimal.min(sobra, Decimal.max(saldo, 0));
      if (retirable.greaterThan(0)) {
        await tx.movimientoCashback.create({
          data: {
            clienteId: pedido.clienteId,
            pedidoId,
            monto: retirable.negated(),
            concepto: `Monedero electrónico ajustado: el pedido ${pedido.folio} se entregó incompleto`,
          },
        });
        saldo = saldo.sub(retirable);
      }
    }

    const cliente = await tx.cliente.update({
      where: { id: pedido.clienteId },
      data: {
        saldoCashback: saldo,
        totalGastado: { decrement: pedido.total.sub(ajuste.total) },
      },
    });
    await this.cashback.recalcularNivel(tx, pedido.clienteId, cliente.totalGastado);
  }

  /**
   * La cuenta de la hoja de entrega, sin cerrar nada.
   *
   * Hace la misma re-cotizacion que `entregar` y la misma cuenta que el corte,
   * asi que lo que la hoja pide cobrar es lo que despues se liquida. No exige
   * jornada activa: solo lee, y el candado de verdad esta al confirmar.
   */
  async previsualizarEntrega(
    id: string,
    dto: PrevisualizarEntregaDto,
    usuario: UsuarioAutenticado,
  ): Promise<PrevisualizacionEntregaDto> {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id },
      select: {
        estado: true,
        repartidorId: true,
        metodoPago: true,
        estadoPago: true,
        total: true,
        envio: true,
        recargoFuera: true,
        descuento: true,
        pagadoConBilletera: true,
      },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    RutasService.exigirPropio(pedido, usuario);

    const cargas = await this.cargasDelCamion(this.prisma, id);
    const listasPorProducto = await RutasService.listasDePrecio(this.prisma, cargas);
    const aceptado = new Map(dto.items.map((i) => [i.pedidoItemId, i.cantidadEntregada]));

    const renglones: PrevisualizacionEntregaDto['renglones'] = [];
    const liquidables: CargaLiquidable[] = [];
    for (const carga of cargas) {
      // A media captura: lo que falta cuenta como cero y lo que sobra, como el tope.
      const cantidadEntregada = Math.min(
        aceptado.get(carga.pedidoItemId) ?? 0,
        carga.cantidadCargada,
      );
      const precioEntregado = RutasService.recotizar(
        carga,
        cantidadEntregada,
        listasPorProducto.get(carga.productoId),
      );
      const liquidable = { ...carga, cantidadEntregada, precioEntregado };
      const precio = precioEntregado ?? carga.precioUnitario;
      liquidables.push(liquidable);
      renglones.push({
        pedidoItemId: carga.pedidoItemId,
        cantidadEntregada,
        precio: precio.toNumber(),
        importe: importeDeLinea(precio, cantidadEntregada).toNumber(),
      });
    }

    const pagoRecibido = dto.pagoRecibido === undefined ? null : new Decimal(dto.pagoRecibido);
    const cuenta = cuentaDeLaEntrega(pedido, liquidables, pagoRecibido);
    return {
      renglones,
      productos: cuenta.productos.toNumber(),
      envio: pedido.envio.toNumber(),
      recargoFuera: pedido.recargoFuera.toNumber(),
      descuento: pedido.descuento.toNumber(),
      billetera: pedido.pagadoConBilletera.toNumber(),
      cobraEnEfectivo: traeEfectivo(pedido),
      aCobrar: cuenta.aCobrar.toNumber(),
      cambio: cuenta.cambio?.toNumber() ?? null,
      cubre: cuenta.cubre,
      saldoCredito: cuenta.saldoCredito?.toNumber() ?? null,
    };
  }

  /**
   * "No entregado": el intento que no llego a entrega.
   *
   * El pedido **no cambia de estado**: sigue en el camion, y de ahi lo saca el
   * corte para devolverlo a bodega. Lo que queda es el motivo en cada renglon
   * —de ahi salen los reportes de devolucion— y el renglon de bitacora que
   * cuenta el intento. Intentarlo otra vez el mismo dia pisa el motivo
   * anterior; la bitacora conserva los dos.
   */
  async noEntregar(
    id: string,
    dto: NoEntregadoDto,
    usuario: UsuarioAutenticado,
  ): Promise<ResultadoEntregaDto> {
    let piezas = 0;

    await this.prisma.$transaction(async (tx) => {
      await this.exigirJornada(tx, usuario.sub, { activa: true });

      const pedido = await this.bloquearParaRutas(tx, id);
      RutasService.exigirPropio(pedido, usuario);
      await RutasService.exigirSuEntregaViva(tx, pedido.entregaRutaId);

      // No hay transicion que validar —el estado no se mueve— asi que el
      // candado se pone a mano: solo se puede no entregar lo que salio a ruta.
      if (pedido.estado !== EstadoPedido.EN_RUTA) {
        throw new ConflictException({
          statusCode: 409,
          code: 'NO_ESTA_EN_RUTA',
          message: `Solo se marca "No entregado" lo que va en ruta, y ese pedido está en "${NOMBRE_ESTADO_PEDIDO[pedido.estado]}".`,
        });
      }

      const cargas = await this.cargasDelCamion(tx, id);
      await tx.cargaRepartidor.updateMany({
        where: { id: { in: cargas.map((c) => c.id) } },
        data: { cantidadEntregada: 0, motivoDevolucion: dto.motivo, precioEntregado: null },
      });
      piezas = cargas.reduce((suma, c) => suma + c.cantidadCargada, 0);

      await registrarEnBitacora(
        tx,
        id,
        {
          eje: EjeBitacora.PEDIDO,
          estadoAnterior: pedido.estado,
          estadoNuevo: pedido.estado,
          nota: RutasService.nota(`No entregado: ${NOMBRE_MOTIVO[dto.motivo]}.`, dto.nota),
        },
        actorDe(usuario),
      );

      this.logger.log(
        `Pedido ${pedido.folio} no entregado (${dto.motivo}) por ${usuario.nombre}: ` +
          `${piezas} pieza(s) siguen en el camión`,
      );
    });

    return {
      pedido: await this.pedidoConCarga(id),
      entrega: {
        piezasEntregadas: 0,
        piezasDevueltas: piezas,
        importeEntregado: 0,
        parcial: false,
      },
    };
  }

  /** "En ruta": el camion sale. Lo unico que cambia es el estado. */
  async marcarEnRuta(
    id: string,
    usuario: UsuarioAutenticado,
    nota?: string,
  ): Promise<PedidoEnRutaDto> {
    await this.prisma.$transaction(async (tx) => {
      await this.exigirJornada(tx, usuario.sub, { activa: true });

      const pedido = await this.bloquearParaRutas(tx, id);
      const transicion = FlujoPedidosService.exigirAvance(pedido, EstadoPedido.EN_RUTA);
      FlujoPedidosService.exigirSeccion(usuario, transicion);
      RutasService.exigirPropio(pedido, usuario);
      await RutasService.exigirSuEntregaViva(tx, pedido.entregaRutaId);

      await FlujoPedidosService.aplicar(tx, id, transicion, actorDe(usuario), nota);
    });

    return this.pedidoConCarga(id);
  }

  // ----------------------------------------------------------------
  // El pedido con su carga
  // ----------------------------------------------------------------

  /**
   * Le pega a cada pedido lo que de el va en el camion.
   *
   * Va en la misma respuesta porque sin ella la pantalla no puede entregar: el
   * pedido dice lo que se compro, pero el id que hay que contar renglon por
   * renglon —y las cantidades que de verdad subieron— solo estan aqui.
   */
  private async conCarga(pedidos: PedidoDto[]): Promise<PedidoEnRutaDto[]> {
    if (pedidos.length === 0) return [];

    const ids = pedidos.map((p) => p.id);
    const [evidencias, conEntrega] = await Promise.all([
      this.evidencias(ids),
      // `PedidoDto` es el del cliente y no sabe de entregas: se leen aparte.
      this.prisma.pedido.findMany({
        where: { id: { in: ids }, entregaRutaId: { not: null } },
        select: { id: true, entregaRuta: { select: { id: true, numero: true, nombre: true } } },
      }),
    ]);
    const entregaDe = new Map(conEntrega.map((p) => [p.id, p.entregaRuta]));

    const cargas = await this.prisma.cargaRepartidor.findMany({
      where: { pedidoId: { in: ids } },
      select: {
        pedidoId: true,
        pedidoItemId: true,
        productoId: true,
        cantidadCargada: true,
        cantidadEntregada: true,
        cantidadDevuelta: true,
        precioUnitario: true,
        precioEntregado: true,
        motivoDevolucion: true,
        cerradoEn: true,
        pedidoItem: { select: { nombre: true, unidad: true } },
      },
      orderBy: { creadoEn: 'asc' },
    });

    const porPedido = new Map<string, RenglonDeCargaDto[]>();
    for (const c of cargas) {
      const renglones = porPedido.get(c.pedidoId) ?? [];
      renglones.push({
        pedidoItemId: c.pedidoItemId,
        productoId: c.productoId,
        nombre: c.pedidoItem.nombre,
        unidad: c.pedidoItem.unidad,
        cantidadCargada: c.cantidadCargada,
        cantidadEntregada: c.cantidadEntregada,
        cantidadDevuelta: c.cantidadDevuelta,
        precioUnitario: c.precioUnitario.toNumber(),
        precioEntregado: c.precioEntregado?.toNumber() ?? null,
        motivoDevolucion: c.motivoDevolucion,
        enCamion: c.cerradoEn === null,
      });
      porPedido.set(c.pedidoId, renglones);
    }

    return pedidos.map((pedido) => ({
      ...FlujoPedidosService.enPantalla(pedido),
      carga: porPedido.get(pedido.id) ?? [],
      evidencia: evidencias.get(pedido.id) ?? null,
      entrega: entregaDe.get(pedido.id) ?? null,
    }));
  }

  /**
   * La evidencia de la entrega de un pedido, o `null` si no se ha entregado.
   *
   * Aparte del tablero para que la consulten Operaciones y Finanzas —un
   * cliente que dice que no le llego— sin pasar por la pantalla del repartidor.
   */
  async evidencia(pedidoId: string): Promise<EvidenciaEntregaDto | null> {
    const existe = await this.prisma.pedido.count({ where: { id: pedidoId } });
    if (!existe) throw new NotFoundException('Pedido no encontrado');
    return (await this.evidencias([pedidoId])).get(pedidoId) ?? null;
  }

  private async evidencias(ids: string[]): Promise<Map<string, EvidenciaEntregaDto>> {
    const entregas = await this.prisma.entregaPedido.findMany({
      where: { pedidoId: { in: ids } },
      select: {
        pedidoId: true,
        fotoId: true,
        lat: true,
        lng: true,
        creadoEn: true,
        repartidor: { select: { nombre: true } },
      },
    });
    return new Map(
      entregas.map((e) => [
        e.pedidoId,
        {
          fotoId: e.fotoId,
          lat: e.lat?.toNumber() ?? null,
          lng: e.lng?.toNumber() ?? null,
          creadoEn: e.creadoEn.toISOString(),
          repartidorNombre: e.repartidor.nombre,
        },
      ]),
    );
  }

  /** El pedido que acaba de moverse, tal y como lo espera la pantalla. */
  private async pedidoConCarga(id: string): Promise<PedidoEnRutaDto> {
    const [pedido] = await this.conCarga([await this.pedidos.detalle(id)]);
    return pedido;
  }

  // ----------------------------------------------------------------
  // Cerrar una entrega
  // ----------------------------------------------------------------

  /** Los renglones del pedido que siguen arriba del camion. */
  private async cargasDelCamion(
    tx: Prisma.TransactionClient,
    pedidoId: string,
  ): Promise<CargaEnCamion[]> {
    const cargas = await tx.cargaRepartidor.findMany({
      where: { pedidoId, cerradoEn: null },
      select: {
        id: true,
        pedidoItemId: true,
        productoId: true,
        cantidadCargada: true,
        precioUnitario: true,
        pedidoItem: { select: { precioOriginal: true } },
      },
      orderBy: { creadoEn: 'asc' },
    });
    if (cargas.length === 0) {
      throw new ConflictException({
        statusCode: 409,
        code: 'SIN_CARGA',
        message: 'Ese pedido no va en tu camión. Actualiza la pantalla.',
      });
    }
    return cargas.map(({ pedidoItem, ...carga }) => ({
      ...carga,
      precioFijo: pedidoItem.precioOriginal !== null,
    }));
  }

  /**
   * Cruza lo que manda la pantalla con lo que hay en el camion.
   *
   * Se exigen **todos** los renglones y ninguno de mas: una entrega es el
   * recuento completo de lo que baja del camion, y dar por entregado en
   * silencio lo que no viene convertiria un olvido de la interfaz en mercancia
   * cobrada.
   */
  private static emparejar(
    cargas: CargaEnCamion[],
    items: RenglonEntregadoDto[],
  ): RenglonResuelto[] {
    const porItem = new Map(cargas.map((c) => [c.pedidoItemId, c]));
    const vistos = new Set<string>();
    const renglones: RenglonResuelto[] = [];

    for (const item of items) {
      const carga = porItem.get(item.pedidoItemId);
      if (!carga || vistos.has(item.pedidoItemId)) {
        throw new ConflictException({
          statusCode: 409,
          code: 'RENGLON_DESCONOCIDO',
          message: 'Ese renglón no va en tu camión. Actualiza la pantalla.',
        });
      }
      vistos.add(item.pedidoItemId);

      if (item.cantidadEntregada > carga.cantidadCargada) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'CANTIDAD_DE_MAS',
          message: `No puedes entregar más de las ${carga.cantidadCargada} pieza(s) que subiste.`,
        });
      }

      // El motivo acompana a lo que sobra, y solo a eso: un motivo en un
      // renglon completo seria un dato que despues nadie sabe leer.
      const falta = carga.cantidadCargada - item.cantidadEntregada;
      if (falta > 0 && !item.motivoDevolucion) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'FALTA_MOTIVO',
          message: 'Di por qué el cliente no aceptó todo el renglón.',
        });
      }
      if (falta === 0 && item.motivoDevolucion) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'MOTIVO_DE_MAS',
          message: 'Ese renglón se entregó completo: no lleva motivo de devolución.',
        });
      }

      renglones.push({
        carga,
        cantidadEntregada: item.cantidadEntregada,
        motivoDevolucion: item.motivoDevolucion ?? null,
      });
    }

    if (renglones.length !== cargas.length) {
      throw new ConflictException({
        statusCode: 409,
        code: 'RENGLONES_INCOMPLETOS',
        message: `Faltan renglones por contar: el camión lleva ${cargas.length} de este pedido.`,
      });
    }
    return renglones;
  }

  /**
   * El precio de lo que el cliente si acepto.
   *
   * `null` significa "manda el precio congelado del pedido", y es lo normal:
   * entrega completa, o el mismo escalon. Solo cambia cuando llevarse menos
   * piezas rompe el volumen con el que se cotizo —quien pide 10 al precio de
   * 10 y acepta 6 no compro 10—.
   *
   * Se re-cotiza con las listas **vigentes** del producto porque el pedido
   * guarda el unitario que se cobro, no las listas con que se calculo. Si el
   * negocio cambio de precios entre el pedido y la entrega, el escalon nuevo
   * es lo unico que hay; si el producto ya no existe, manda el congelado.
   *
   * El precio que Finanzas puso a mano tampoco se re-cotiza: es un precio
   * pactado con ese cliente por pieza, no un escalon de la lista.
   */
  private static recotizar(
    carga: CargaEnCamion,
    cantidadEntregada: number,
    listas: ListasDePrecio | undefined,
  ): Decimal | null {
    if (carga.precioFijo) return null;
    if (cantidadEntregada === carga.cantidadCargada || cantidadEntregada === 0) return null;
    if (!listas) return null;

    const recotizado = precioUnitario(listas, cantidadEntregada);
    return recotizado.equals(carga.precioUnitario) ? null : recotizado;
  }

  /**
   * Las listas de precio de hoy: el pedido guarda el unitario que se cobro, no
   * las listas con que se calculo, asi que re-cotizar solo puede hacerse con
   * las vigentes.
   */
  private static async listasDePrecio(
    tx: Prisma.TransactionClient,
    cargas: CargaEnCamion[],
  ): Promise<Map<string, ListasDePrecio>> {
    const productos = await tx.producto.findMany({
      where: { id: { in: cargas.map((c) => c.productoId) } },
      select: {
        id: true,
        precioVenta: true,
        piso2: true,
        precio2: true,
        piso3: true,
        precio3: true,
      },
    });
    return new Map(productos.map((p) => [p.id, p]));
  }

  /**
   * Las imagenes tienen que existir y estar en la carpeta de entregas. Sin
   * esto, `fotoId` seria un texto cualquiera y la evidencia apuntaria a nada.
   */
  private static async exigirImagenes(
    tx: Prisma.TransactionClient,
    dto: EntregarPedidoDto,
  ): Promise<void> {
    const ids = [...new Set([dto.fotoId, dto.firmaId].filter((id): id is string => Boolean(id)))];
    if (ids.length === 0) return;

    const encontradas = await tx.imagen.count({ where: { id: { in: ids }, carpeta: 'entregas' } });
    if (encontradas !== ids.length) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'IMAGEN_NO_ENCONTRADA',
        message: 'La foto o la firma no se subieron bien. Vuelve a intentarlo.',
      });
    }
  }

  /** Une lo que cuenta el sistema con lo que escribio el repartidor. */
  private static nota(automatica: string | null, escrita?: string): string | null {
    return [automatica, escrita?.trim() || null].filter(Boolean).join(' ') || null;
  }

  /**
   * Bloquea el pedido y lee de una vez lo que Rutas necesita: el flujo, de
   * quien es y que renglones tiene.
   */
  private async bloquearParaRutas(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<
    PedidoEnFlujo & {
      id: string;
      folio: string;
      repartidorId: string | null;
      entregaRutaId: string | null;
      metodoPago: MetodoPago;
      total: Prisma.Decimal;
      pagadoConBilletera: Prisma.Decimal;
      pedidoAlimentosId: string | null;
      items: { id: string; productoId: string; precioUnitario: Prisma.Decimal; cantidad: number }[];
    }
  > {
    await FlujoPedidosService.bloquearFila(tx, id);
    return tx.pedido.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        folio: true,
        estado: true,
        estadoPago: true,
        metodoEntrega: true,
        repartidorId: true,
        entregaRutaId: true,
        // Lo que decide cuanto efectivo se cobra en la puerta.
        metodoPago: true,
        total: true,
        pagadoConBilletera: true,
        // Alimentos mueve inventario aunque el control este apagado.
        pedidoAlimentosId: true,
        items: { select: { id: true, productoId: true, precioUnitario: true, cantidad: true } },
      },
    });
  }

  /**
   * Un pedido lo mueve quien lo lleva encima, y nadie mas.
   *
   * Vale tambien para el administrador, que tiene la seccion: el candado no es
   * de permisos sino de donde esta la mercancia. Marcar "En ruta" un camion en
   * el que no vas es afirmar algo que no te consta.
   */
  private static exigirPropio(
    pedido: { estado: EstadoPedido; repartidorId: string | null },
    usuario: UsuarioAutenticado,
  ): void {
    // Libre: el primero que lo recolecta se lo queda.
    if (pedido.repartidorId === null || pedido.repartidorId === usuario.sub) return;
    throw new ConflictException({
      statusCode: 409,
      code: 'PEDIDO_DE_OTRO',
      message: 'Ese pedido lo lleva otro repartidor.',
    });
  }
}
