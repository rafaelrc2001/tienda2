import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  ActorBitacora,
  Cliente,
  EjeBitacora,
  EstadoCupon,
  EstadoFactura,
  EstadoPago,
  EstadoPedido,
  MetodoEntrega,
  MetodoPago,
  ModoTimbrado,
  Pedido,
  Prisma,
  Prospecto,
  Tienda,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ConfiguracionService } from '../configuracion/configuracion.service';
import { CuponesService } from '../cupones/cupones.service';
import { CashbackService } from '../cashback/cashback.service';
import { importeDeLinea, precioUnitario } from '../catalogo/precios';
import { CarritoService } from './carrito.service';
import { InventarioService } from '../inventario/inventario.service';
import { controlaInventario, esCategoriaAlimentos } from '../catalogo/alimentos';
import { TiendasService } from '../tiendas/tiendas.service';
import { EN_VENTA } from '../catalogo/filtros';
import { destinoDe, MotorAsignacionService } from '../asociados/motor-asignacion.service';
import { CrearPedidoDto, DireccionEntregaDto } from './dto/carrito.dto';
import { ActorDeBitacora, registrarEnBitacora } from './bitacora';
import { pagadoDelPedido, saldoDelPedido } from './cxc';
import { bloqueoDeCancelacion } from './flujo-pago';
import { bloqueoDeFacturacion, formaDePago, serieFolioFactura } from '../facturacion/comprobante';

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;

/**
 * Lo que se lee de un pedido para pintarlo. Los pagos van siempre: el detalle
 * ensena los abonos y el saldo en todas las pantallas, no solo en CXC.
 */
const INCLUIR_PEDIDO = {
  items: true,
  cupon: true,
  pagos: {
    orderBy: { creadoEn: 'asc' },
    select: { id: true, monto: true, metodo: true, enPuerta: true, creadoEn: true },
  },
  tienda: { select: { id: true, nombre: true, direccion: true } },
  // Para el canal y `deTienda`: el pedido de mostrador no lleva `tiendaId`, su
  // tienda es la del turno en el que se capturo.
  turno: { select: { tienda: { select: { id: true, nombre: true } } } },
  pedidoAlimentos: { select: { folio: true } },
  factura: {
    select: {
      estado: true,
      uuid: true,
      modo: true,
      timbradaEn: true,
      serie: true,
      folio: true,
      rfc: true,
    },
  },
  // Lo que se le debe al cliente de lo vendido sin inventario.
  pendientes: {
    where: { entregadoEn: null },
    orderBy: { nombre: 'asc' },
    select: { productoId: true, nombre: true, unidad: true, cantidad: true },
  },
} satisfies Prisma.PedidoInclude;

/** El canal de lo que no paso por ninguna tienda. */
const CANAL_APP = 'App';
const CANAL_RUTA = 'Ruta';
const CANAL_ALIMENTOS = 'Alimentos';
const CANAL_ASOCIADO = 'Asociado';

export interface PedidoDto {
  id: string;
  folio: string;
  clienteId: string;
  clienteNombre?: string;
  /**
   * El telefono con el que se registro el cliente. Solo viaja en las pantallas
   * del personal: el PDV le manda ahi el comprobante al entregar.
   */
  clienteTelefono?: string;
  subtotal: number;
  envio: number;
  recargoFuera: number;
  descuento: number;
  total: number;
  cashbackGenerado: number;
  /** false mientras el pago no quede PAGADO: el cashback aun no esta en la billetera. */
  cashbackAcreditado: boolean;
  estado: EstadoPedido;
  /**
   * Si el cliente (o la tienda donde se recoge) puede cancelarlo todavia
   * (`bloqueoDeCancelacion`). Lo decide la API para que el boton no lleve
   * copia de la regla.
   */
  cancelable: boolean;
  /**
   * Si el cliente puede pedir ya su factura: pagado y todavia sin
   * CFDI (`bloqueoDeFacturacion`). Lo decide la API, como `cancelable`.
   */
  facturable: boolean;
  /**
   * c_FormaPago con la que «Facturar» llega elegida: la del metodo del pedido
   * (efectivo 01, transferencia 03). Lo pagado con monedero sale como
   * descuento, sin forma de pago propia. El cliente la puede cambiar por otra
   * del catalogo del SAT.
   */
  formaPagoFactura: string;
  /** El cliente marco "Requiero factura" en el carrito. */
  requiereFactura: boolean;
  /** Su CFDI, si ya se timbro. Una reserva a medio timbrar no cuenta. */
  factura: {
    uuid: string;
    modo: ModoTimbrado;
    timbradaEn: string;
    /** `A1127`: serie y folio del CFDI, no el numero de pedido. */
    serieFolio: string;
    /** RFC del receptor: con el folio nombra los archivos (`F33-XAXX010101000.pdf`). */
    rfc: string;
  } | null;
  pago: {
    metodo: MetodoPago;
    estado: EstadoPago;
    billetera: number;
    /** Lo que se cobra en efectivo o por transferencia. */
    aPagar: number;
    pagoCon: number | null;
    cambio: number | null;
    /** Transferencia: lo que el cliente pone como concepto. Es el folio. */
    referencia: string;
    /**
     * Es una cuenta por cobrar con saldo: se entrego a credito y aun debe. Se
     * cobra desde CXC, no marcandolo Pagado.
     */
    enCxc: boolean;
    /**
     * Lo que ya se le abono: en la puerta al entregarlo a credito, o despues
     * desde CXC. Vacio si no se le ha abonado nada.
     */
    abonos: {
      id: string;
      monto: number;
      metodo: MetodoPago;
      /** Lo recibio el repartidor al entregar. */
      enPuerta: boolean;
      creadoEn: string;
    }[];
    /** La suma de los abonos. */
    abonado: number;
    /**
     * Lo que falta por pagar: el total menos la billetera y los abonos. Cero
     * si ya esta pagado, reembolsado o cancelado: ahi no se debe nada.
     */
    saldo: number;
  };
  metodoEntrega: MetodoEntrega;
  /**
   * La tienda donde se recoge, si es un pedido de la app para recoger. `null`
   * a domicilio, en los de mostrador y en los que surte bodega.
   */
  tienda: { id: string; nombre: string; direccion: string } | null;
  /**
   * Por donde entro la venta, ya con su nombre en pantalla: el de la tienda
   * que lo capturo en su mostrador o donde se recoge; "Ruta" si nacio de un
   * faltante del camion; "Asociado" si lo surte uno; "App" en los demas, que
   * surte bodega.
   */
  canal: string;
  /**
   * La tienda que surte y entrega el pedido: la de su mostrador o la donde se
   * recoge. `null` si lo surte bodega. Es de su inventario de donde sale, y
   * Operaciones no lo mueve: lo mueve esa tienda desde su PDV.
   */
  deTienda: { id: string; nombre: string } | null;
  /** Lo surte y entrega un asociado: se sigue desde el Centro de Asociados. */
  surteAsociado: boolean;
  /** Snapshot de la direccion del pedido; `null` si se recoge en tienda. */
  direccion: Record<string, unknown> | null;
  /**
   * Un dia de un pedido de Alimentos Preparados: el folio corto de su orden
   * ("A-2" en WhatsApp), el dia (`2026-12-22`) y el rango de entrega. `null`
   * en los demas pedidos.
   */
  alimentos: { folio: number; fecha: string; horario: string } | null;
  cupon: { code: string; titulo: string } | null;
  items: {
    /** El renglon (`PedidoItem.id`): Finanzas le cambia el precio por aqui. */
    id: string;
    productoId: string;
    nombre: string;
    categoria: string;
    unidad: string;
    precioUnitario: number;
    /** El precio con que se vendio, si Finanzas le puso otro; `null` si no. */
    precioOriginal: number | null;
    cantidad: number;
    importe: number;
    /** "Instrucciones especiales" de un platillo de Alimentos; `null` si no hay. */
    instrucciones: string | null;
  }[];
  /**
   * Se confirmo en el mostrador sin que la tienda tuviera todo ("Permitir
   * vender sin inventario").
   */
  vendidoSinInventario: boolean;
  /**
   * Lo que la tienda le quedo debiendo al entregarlo: se cobro pero no habia.
   * Vacio si no se debe nada; en un cancelado tampoco se debe.
   */
  pendientes: { productoId: string; nombre: string; unidad: string; cantidad: number }[];
  creadoEn: string;
}

/**
 * El ultimo pedido, listo para repetirlo (HU-04).
 *
 * Lleva las cantidades de aquel pedido pero **los precios de hoy**: es una
 * propuesta de compra, no un recibo. Repetir un pedido de hace tres meses a los
 * precios de hace tres meses seria ensenar un total que la caja no va a
 * respetar. Para eso esta `Mis Pedidos`, que si es el historico.
 */
export interface UltimoPedidoDto {
  folio: string;
  creadoEn: string;
  /** Snapshot de la direccion a la que se entrego aquel pedido. */
  direccion: Record<string, unknown> | null;
  items: {
    productoId: string;
    nombre: string;
    unidad: string;
    cantidad: number;
    /** Lo que cuesta hoy. */
    precioUnitario: number;
    importe: number;
    /** Lo que costo entonces. Sirve para avisar de que el precio cambio. */
    precioAnterior: number;
    /** Sigue existiendo y no esta agotado. */
    disponible: boolean;
  }[];
  /** Suma de lo disponible, a precio de hoy. */
  subtotal: number;
  avisos: string[];
}

/** Lo que hace falta para confirmar: el cuerpo del checkout sin su casilla de terminos. */
export type DatosDelPedido = Omit<CrearPedidoDto, 'aceptaTerminos'>;

/** Un pedido que no hace el cliente desde la app, sino un cajero en el punto de venta. */
export interface VentaEnMostrador {
  turnoId: string;
  /** La tienda del turno: lo que ella deshabilito no se vende en su mostrador. */
  tiendaId: string;
  /** Quien lo capturo: firma la bitacora en lugar del cliente. */
  cajero: ActorDeBitacora;
  /** Va en el primer renglon de su bitacora: p. ej. a que pedido corrige. */
  nota?: string;
  /**
   * La tienda no tiene todo y lo vende igual ("Permitir vender sin
   * inventario"): solo si queda pagado (409 `SIN_EXISTENCIA_EN_TIENDA` a
   * credito), y el pedido lo recuerda en `vendidoSinInventario`.
   */
  sinInventario?: boolean;
}

/**
 * Un dia de un pedido de Alimentos Preparados (`PedidosAlimentosService`). Es un
 * pedido normal a domicilio con tres diferencias: no cobra envio, la direccion
 * llega armada desde la pantalla de Alimentos (un punto en el mapa, no el
 * formulario del checkout) y no toca el carrito ni la direccion del perfil.
 */
export interface DiaDeAlimentos {
  /** La cabecera (`PedidoAlimentos`) que junta los dias de la misma orden. */
  grupoId: string;
  fecha: Date;
  horarioInicio: number;
  horario: string;
  direccion: Prisma.InputJsonObject;
  /** Las "Instrucciones especiales" de cada platillo, por `productoId`. */
  instrucciones: Map<string, string | null>;
}

@Injectable()
export class PedidosService {
  private readonly logger = new Logger(PedidosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly carrito: CarritoService,
    private readonly configuracion: ConfiguracionService,
    private readonly cupones: CuponesService,
    private readonly cashback: CashbackService,
    private readonly inventario: InventarioService,
    private readonly tiendas: TiendasService,
    private readonly asignacion: MotorAsignacionService,
  ) {}

  /**
   * Confirma el pedido (Word 4.3).
   *
   * Todo ocurre dentro de una transaccion: si algo falla, no queda un pedido
   * a medias con el cupon ya quemado. Los pasos, en orden:
   *
   *  1. Resolver el carrito contra la base (precios reales, nada del cliente).
   *  2. Calcular envio y total.
   *  3. Bloquear la fila del cupon y revalidarlo.
   *  4. Convertir al prospecto en cliente, si es su primera compra.
   *  5. Crear el pedido y sus lineas.
   *  6. Marcar el cupon como USED.
   *  7. Cancelar el WELCOME sobrante.
   *  8. Descontar lo vendido de la bodega, si el control de inventario esta
   *     encendido.
   *  9. Actualizar los contadores del cliente.
   * 10. Emitir el cupon de segunda compra si corresponde.
   * 11. Recalcular el nivel y abrir la bitacora del pedido.
   * 12. Acreditar el cashback, solo si ya nace pagado.
   *
   * Con `mostrador` el pedido lo captura un cajero en el punto de venta, y
   * cambian tres cosas: queda atado a su turno, lo firma
   * el cajero y —si se lleva en mostrador— no aparta nada en bodega: esa
   * mercancia sale del inventario de la tienda al entregarse. Y nace
   * PAGADO, vaya a donde vaya: el punto de venta cobra de contado.
   *
   * El pedido de la app que se recoge en tienda queda atado a la que eligio el
   * cliente (409 `TIENDA_REQUERIDA`, `TIENDA_NO_DISPONIBLE`). Tampoco aparta
   * en bodega: lo surte esa tienda de su inventario, asi que solo se confirma
   * lo que tiene (409 `SIN_EXISTENCIA_EN_TIENDA`).
   *
   * A domicilio surte primero la bodega. Si no le alcanza y el producto se
   * puede asignar, el pedido entero se ofrece a los asociados de la zona y no
   * aparta en bodega (409 `SIN_ASOCIADO_EN_ZONA` si nadie puede).
   *
   * Con `enCurso` corre dentro de esa transaccion en vez de abrir la suya: la
   * correccion de un pedido del PDV cancela el equivocado y crea el bueno en
   * una sola, para que nunca quede uno sin el otro. Tambien Alimentos crea los
   * dias de una orden en una sola (`alimentos`): o se apartan todos o ninguno.
   */
  async crear(
    duenioId: string,
    dto: DatosDelPedido,
    mostrador?: VentaEnMostrador,
    enCurso?: Prisma.TransactionClient,
    alimentos?: DiaDeAlimentos,
  ): Promise<PedidoDto> {
    // `duenioId` puede ser un cliente o un prospecto: este es el pedido que lo
    // convierte. Todavia no se toca nada, solo se comprueba que existe en
    // alguna de las dos tablas. Dentro de una transaccion en curso se lee con
    // ella: el segundo dia de Alimentos ya tiene que ver al prospecto que el
    // primero convirtio en cliente.
    const lector = enCurso ?? this.prisma;
    const cliente = await lector.cliente.findUnique({ where: { id: duenioId } });
    const prospecto = cliente
      ? null
      : await lector.prospecto.findUnique({ where: { id: duenioId } });

    const quien = cliente ?? prospecto;
    if (!quien) throw new NotFoundException('Cliente no encontrado');
    if (!quien.nombre?.trim()) {
      throw new ConflictException('Completa tu nombre en Mi Perfil antes de pedir.');
    }

    // El horario no se mira aqui: fuera de horario el pedido se acepta igual y
    // queda para la siguiente apertura (el carrito ya se lo aviso al cliente).
    const config = await this.configuracion.obtener();

    const metodoEntrega = dto.metodoEntrega ?? MetodoEntrega.DOMICILIO;
    // En mostrador la tienda es la del turno, y su faltante ya lo reviso el PDV.
    const tiendaDeRecogida =
      mostrador === undefined && metodoEntrega === MetodoEntrega.TIENDA
        ? await this.exigirTiendaDeRecogida(dto)
        : null;

    // El % se fija con el nivel que tenia al pedir, antes de que este pedido le
    // sume gasto: es el mismo que vio en la previsualizacion. Un prospecto cae
    // en el nivel de entrada.
    const porcentajeCashback = await this.cashback.porcentajePara(duenioId);

    const confirmar = async (tx: Prisma.TransactionClient): Promise<PedidoDto> => {
      const surtido =
        mostrador === undefined && metodoEntrega === MetodoEntrega.DOMICILIO
          ? await this.asignacion.decidir(
              dto.items,
              destinoDe(alimentos ? { ...alimentos.direccion } : { ...dto.direccion }),
              controlaInventario(config.controlInventario, alimentos !== undefined),
              tx,
            )
          : ({ por: 'BODEGA' } as const);
      if (surtido.por === 'NADIE') {
        throw new ConflictException({
          statusCode: 409,
          code: surtido.codigo,
          message: surtido.mensaje,
        });
      }
      const surteAsociado = surtido.por === 'ASOCIADOS';

      // Saliendo de una tienda, lo agotado lo dice su interruptor y no el de bodega.
      const carrito = await this.carrito.resolver(
        dto.items,
        mostrador?.tiendaId ?? tiendaDeRecogida?.id,
        surteAsociado,
      );
      // Los platillos se piden desde su pantalla, con dia y horario: por el
      // carrito de la Tienda no (un carrito armado antes de ocultarlos aun
      // puede traerlos). El mostrador del PDV no pasa por aqui.
      if (mostrador === undefined && alimentos === undefined) {
        const platillos = carrito.lineas.filter((l) => esCategoriaAlimentos(l.categoria));
        if (platillos.length > 0) {
          throw new BadRequestException({
            statusCode: 400,
            code: 'PLATILLO_EN_TIENDA',
            message:
              `${platillos.map((l) => l.nombre).join(', ')} se pide desde Alimentos ` +
              'Preparados: quítalo del carrito.',
          });
        }
      }
      const subtotal = carrito.subtotal;

      let descuento = new Decimal(0);
      let cuponId: string | null = null;

      if (dto.codigoCupon) {
        // Con el id del token, no con el del cliente que se creara luego: el
        // cupon de bienvenida todavia cuelga del prospecto en este punto.
        const validacion = await this.carrito.exigirCuponValido(duenioId, dto.codigoCupon, carrito);

        // Se bloquea la fila del cupon hasta el final de la transaccion. Sin
        // esto, dos pedidos simultaneos del mismo cliente podrian canjear el
        // mismo cupon dos veces.
        const bloqueado = await tx.$queryRaw<{ id: string; status: EstadoCupon }[]>`
          SELECT id, status FROM cupones_emitidos WHERE id = ${validacion.cuponId} FOR UPDATE
        `;
        if (bloqueado[0]?.status !== EstadoCupon.ACTIVE) {
          throw new ConflictException('Ese cupón acaba de usarse en otro pedido.');
        }

        cuponId = validacion.cuponId;
        descuento = new Decimal(validacion.descuento);
      }

      // Se bloquea el saldo hasta el final de la transaccion, por la misma
      // razon que el cupon: dos pedidos simultaneos no pueden gastar el mismo
      // peso. Un prospecto no tiene fila y su saldo es cero.
      const usarBilletera = new Decimal(dto.usarBilletera ?? 0);
      let saldo = new Decimal(0);
      if (cliente) {
        const filas = await tx.$queryRaw<{ saldoCashback: Decimal }[]>`
          SELECT "saldoCashback" FROM clientes WHERE id = ${cliente.id} FOR UPDATE
        `;
        saldo = new Decimal(filas[0]?.saldoCashback ?? 0);
      }

      // Mismo calculo que devuelve POST /carrito/previsualizar. La billetera se
      // valida contra el total ya con el cupon, y aqui si se lanza: el cliente
      // tiene que ver el total real antes de confirmar.
      const sinBilletera = CarritoService.calcularCarrito(
        carrito,
        config,
        porcentajeCashback,
        descuento,
        new Decimal(0),
        metodoEntrega,
        alimentos !== undefined,
      );
      const billetera = CarritoService.validarBilletera(usarBilletera, saldo, sinBilletera.total);
      if (billetera.error) {
        throw new ConflictException({
          statusCode: 409,
          code: billetera.error.codigo,
          message: billetera.error.mensaje,
        });
      }

      const desglose = CarritoService.calcularCarrito(
        carrito,
        config,
        porcentajeCashback,
        descuento,
        billetera.monto,
        metodoEntrega,
        alimentos !== undefined,
      );
      const { envio, recargoFuera, total, aPagar } = desglose;

      const pago = CarritoService.evaluarPago(dto.metodoPago, dto.pagoCon, aPagar);
      if (pago.error) {
        throw new BadRequestException({
          statusCode: 400,
          code: pago.error.codigo,
          message: pago.error.mensaje,
        });
      }

      // Cubierto entero con la billetera no hay nada que cobrar. Si no, nace en
      // PAGO_PENDIENTE sea cual sea el metodo: Finanzas decide si lo libera
      // para entregar (efectivo) o lo marca pagado (transferencia validada).
      //
      // El punto de venta es de contado: el cajero recibe ahi mismo lo que la
      // billetera no cubrio, se lo lleve el cliente o se le mande a domicilio.
      // El saldo queda en cero y por eso nace pagado. En efectivo tiene que
      // decir con cuanto paga: sin ese monto no hay constancia de que cubrio
      // el total (que alcance ya lo reviso `evaluarPago`).
      //
      // Un cliente con credito se salta las dos cosas: su pedido nace ya
      // autorizado para entregarse sin cobrar, como si Finanzas lo hubiera
      // pasado a CREDITO, y se le cobra desde CXC. Un prospecto todavia no
      // puede tenerlo. En el mostrador pagar le queda opcional: si dice con
      // cuanto paga, o paga por transferencia, es una venta de contado como
      // cualquiera; si no, ya se sabe que es a credito.
      const enEfectivo = dto.metodoPago === MetodoPago.EFECTIVO && aPagar.greaterThan(0);
      const deContado = mostrador !== undefined;
      const pagaEnCaja =
        deContado && (dto.metodoPago === MetodoPago.TRANSFERENCIA || dto.pagoCon !== undefined);
      const aCredito = aPagar.greaterThan(0) && cliente?.credito === true && !pagaEnCaja;
      if (deContado && enEfectivo && !aCredito && dto.pagoCon === undefined) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'PAGO_CON_REQUERIDO',
          message: 'Escribe con cuánto paga: en el punto de venta el pedido se cobra completo.',
        });
      }
      const estadoPago = aCredito
        ? EstadoPago.CREDITO
        : !aPagar.greaterThan(0) || deContado
          ? EstadoPago.PAGADO
          : EstadoPago.PAGO_PENDIENTE;
      // Lo que se queda debiendo se cobra ahora: fiado y ademas debiendo
      // mercancia no. A credito se bloquea como si la tienda no lo vendiera.
      if (mostrador?.sinInventario && estadoPago !== EstadoPago.PAGADO) {
        throw new ConflictException({
          statusCode: 409,
          code: 'SIN_EXISTENCIA_EN_TIENDA',
          message:
            'La tienda no tiene todo lo que se pide: sin inventario solo se vende si el ' +
            'pedido queda pagado, no a crédito.',
        });
      }
      // Lo que se lleva en mostrador y lo que se recoge en una tienda elegida
      // sale del inventario de esa tienda, no de bodega.
      const saleDeLaTienda =
        metodoEntrega === MetodoEntrega.TIENDA &&
        (mostrador !== undefined || tiendaDeRecogida !== null);

      const folio = await PedidosService.siguienteFolio(tx);
      const ahora = new Date();

      // Aqui es donde un prospecto se vuelve cliente: al confirmar, no al
      // registrarse. Dentro de la transaccion, para que no quede un cliente
      // creado si el pedido acaba fallando.
      const comprador = prospecto ? await this.convertir(tx, prospecto) : cliente!;
      const clienteId = comprador.id;

      const pedido = await tx.pedido.create({
        data: {
          folio,
          clienteId,
          subtotal,
          envio,
          recargoFuera,
          descuento,
          total,
          // Sin metodo solo se llega aqui con el pedido cubierto por la
          // billetera (`evaluarPago` rechaza lo demas): no hay nada que cobrar
          // y la columna, que no admite nulo, se queda con su valor de siempre.
          metodoPago: dto.metodoPago ?? MetodoPago.EFECTIVO,
          estadoPago,
          pagadoConBilletera: billetera.monto,
          // Opcional: sin el, el pedido nace sin monto ni cambio avisados.
          pagoCon: enEfectivo && dto.pagoCon !== undefined ? new Decimal(dto.pagoCon) : null,
          cambio: enEfectivo ? pago.cambio : null,
          pagoValidadoEn: estadoPago === EstadoPago.PAGADO ? new Date() : null,
          requiereFactura: dto.requiereFactura ?? false,
          metodoEntrega,
          // Se congela aqui y no al acreditarse: es el que vio el cliente al
          // confirmar, aunque su nivel cambie antes de que se le pague.
          cashbackGenerado: desglose.cashbackBilletera,
          porcentajeCashback,
          estado: EstadoPedido.CONFIRMADO,
          vendidoSinInventario: mostrador?.sinInventario === true,
          turnoId: mostrador?.turnoId ?? null,
          tiendaId: tiendaDeRecogida?.id ?? null,
          surteAsociado,
          direccion:
            alimentos?.direccion ?? PedidosService.copiaDireccion(metodoEntrega, dto.direccion),
          ...(alimentos && {
            pedidoAlimentosId: alimentos.grupoId,
            fechaEntrega: alimentos.fecha,
            horarioInicio: alimentos.horarioInicio,
            horarioEntrega: alimentos.horario,
          }),
          items: {
            create: carrito.lineas.map((l) => ({
              productoId: l.productoId,
              nombre: l.nombre,
              categoria: l.categoria,
              unidad: l.unidad,
              precioUnitario: l.precioUnitario,
              cantidad: l.cantidad,
              tasaIva: l.tasaIva,
              instrucciones: alimentos?.instrucciones.get(l.productoId) ?? null,
            })),
          },
        },
      });

      if (cuponId) {
        await tx.cuponEmitido.update({
          where: { id: cuponId },
          data: {
            status: EstadoCupon.USED,
            usedAt: ahora,
            usedPedidoId: pedido.id,
            discountApplied: descuento,
          },
        });
      }

      // El saldo sale de la billetera con su renglon, igual que entra el
      // cashback: el estado de cuenta se explica solo. Va antes de acreditar el
      // cashback de este pedido, que por tanto no se puede gastar en el mismo.
      if (billetera.monto.greaterThan(0)) {
        await tx.movimientoCashback.create({
          data: {
            clienteId,
            pedidoId: pedido.id,
            monto: billetera.monto.negated(),
            concepto: `Pago del pedido ${folio}`,
          },
        });
        await tx.cliente.update({
          where: { id: clienteId },
          data: { saldoCashback: { decrement: billetera.monto } },
        });
      }

      // Word 5, regla 4: el cupon de Bienvenida solo vale para la primera
      // compra. Si sigue activo despues de comprar, ya no corresponde.
      const cancelados = await tx.cuponEmitido.updateMany({
        where: { clienteId, sourceCode: 'WELCOME', status: EstadoCupon.ACTIVE },
        data: { status: EstadoCupon.CANCELLED },
      });
      if (cancelados.count > 0) {
        this.logger.log(`WELCOME cancelado para ${clienteId} tras su primera compra`);
      }

      // Lo vendido sale de la bodega dentro de esta misma transaccion: si el
      // pedido no se guarda, el saldo no se movio. Si a algun renglon no le
      // alcanza, revienta aqui con su 409 y el pedido entero no ocurre —mejor
      // que aceptarlo y descubrir en el almacen que no habia.
      //
      // Cuando el control esta apagado no se toca nada: al estrenar el modulo
      // todos los productos estan en cero y bloquear las ventas por un saldo
      // que nadie ha capturado seria cerrar la tienda.
      //
      // Lo que se lleva en el mostrador del punto de venta o se recoge en una
      // tienda tampoco pasa por aqui: no sale de bodega sino del inventario de
      // la tienda, y eso lo descuenta la entrega.
      //
      // Alimentos Preparados aparta siempre, con el control encendido o no: un
      // platillo sin existencia no se vende, y la guardia de `registrarVenta`
      // impide que el saldo quede en negativo (ver `controlaInventario`).
      if (
        controlaInventario(config.controlInventario, alimentos !== undefined) &&
        !saleDeLaTienda &&
        !surteAsociado
      ) {
        await this.inventario.registrarVenta(
          tx,
          pedido.id,
          folio,
          carrito.lineas.map((l) => ({ productoId: l.productoId, cantidad: l.cantidad })),
        );
      }

      const clienteActualizado = await tx.cliente.update({
        where: { id: clienteId },
        data: {
          pedidos: { increment: 1 },
          totalGastado: { increment: total },
          ultimoPedido: ahora,
          ...(comprador.primerPedido === null && { primerPedido: ahora }),
          // El carrito guardado ya se convirtio en este pedido. Borrarlo aqui
          // —y no fiarse de que el navegador mande el vacio— evita que quien
          // entre manana desde otro telefono se encuentre repetido lo que ya
          // compro. Lo comprado en mostrador no viene de ese carrito: el que
          // tuviera a medias en la app se le respeta. Lo de Alimentos tampoco,
          // y su punto en el mapa no es la direccion de su perfil.
          ...(!mostrador &&
            !alimentos && {
              carrito: Prisma.DbNull,
              carritoEn: null,
              // La direccion de este pedido ya quedo copiada en el y en el
              // perfil: el siguiente checkout vuelve a partir del perfil.
              borradorEntrega: Prisma.DbNull,
              ...PedidosService.direccionParaPerfil(metodoEntrega, dto.direccion),
            }),
        },
      });

      // Word 5, regla 5: se emite justo cuando el conteo pasa a ser 1.
      await this.cupones.maybeIssueSecondPurchase(clienteActualizado, tx);

      // Cierre de esa misma regla: el cupon de Segunda Compra solo vale para
      // ese segundo pedido. Si el cliente lo hace sin aplicarlo, deja de
      // corresponder, igual que WELCOME tras la primera compra; si lo aplico,
      // ya quedo en USED y este filtro no lo toca.
      if (clienteActualizado.pedidos >= 2) {
        const retirados = await tx.cuponEmitido.updateMany({
          where: { clienteId, sourceCode: 'SECOND_PURCHASE', status: EstadoCupon.ACTIVE },
          data: { status: EstadoCupon.CANCELLED },
        });
        if (retirados.count > 0) {
          this.logger.log(`SECOND_PURCHASE cancelado para ${clienteId} tras su segunda compra`);
        }
      }

      await this.cashback.recalcularNivel(tx, clienteId, clienteActualizado.totalGastado);

      // Nace con sus dos renglones: quien lo creo y cuando, en cada eje.
      const creador: ActorDeBitacora = mostrador?.cajero ?? {
        actor: ActorBitacora.CLIENTE,
        actorId: clienteId,
        actorNombre: comprador.nombre,
      };
      await registrarEnBitacora(
        tx,
        pedido.id,
        {
          eje: EjeBitacora.PEDIDO,
          estadoAnterior: null,
          estadoNuevo: EstadoPedido.CONFIRMADO,
          nota: mostrador?.nota,
        },
        creador,
      );
      await registrarEnBitacora(
        tx,
        pedido.id,
        { eje: EjeBitacora.PAGO, estadoAnterior: null, estadoNuevo: estadoPago },
        creador,
      );

      // El cashback queda congelado en el pedido y entra a la billetera cuando
      // se paga. Cubierto con la billetera ya nace pagado: se acredita ahora.
      if (estadoPago === EstadoPago.PAGADO) {
        await this.cashback.acreditarPedido(tx, pedido.id);
      }

      if (surteAsociado) await this.asignacion.abrirDePedido(tx, pedido.id);

      return this.aDto(
        await tx.pedido.findUniqueOrThrow({
          where: { id: pedido.id },
          include: INCLUIR_PEDIDO,
        }),
      );
    };

    return enCurso ? confirmar(enCurso) : this.prisma.$transaction(confirmar);
  }

  /**
   * La tienda donde se recoge un pedido de la app, ya comprobado que tiene lo
   * que se pide. `null` si el negocio no tiene tiendas activas: ese pedido lo
   * surte bodega y sigue por Operaciones, como antes de que hubiera tiendas.
   *
   * Va fuera de la transaccion, igual que el faltante del punto de venta: en
   * la tienda no hay apartado, y lo que de verdad impide entregar lo que no
   * hay es el `WHERE` de `TiendasService.salir`.
   */
  private async exigirTiendaDeRecogida(dto: DatosDelPedido): Promise<Tienda | null> {
    const recogida = await this.tiendas.resolverRecogida(dto.tiendaId);
    if (recogida.error) {
      throw new ConflictException({
        statusCode: 409,
        code: recogida.error.codigo,
        message: recogida.error.mensaje,
      });
    }
    if (!recogida.tienda) return null;

    const faltantes = await this.tiendas.faltantes(recogida.tienda.id, dto.items);
    if (faltantes.length > 0) {
      throw new ConflictException({
        statusCode: 409,
        code: 'SIN_EXISTENCIA_EN_TIENDA',
        message: faltantes.map((f) => TiendasService.mensajeDeFaltante(f)).join(' '),
      });
    }
    return recogida.tienda;
  }

  /**
   * Convierte un prospecto en cliente. Es el unico sitio donde nace un cliente
   * que no venia ya de la base: se es cliente al comprar, no al registrarse.
   *
   * Tres pasos, todos dentro de la transaccion del pedido:
   *
   *  1. Se crea el `Cliente` con lo que el prospecto ya habia escrito, incluida
   *     la direccion y la fuente de adquisicion: la atribucion es del registro,
   *     no de la compra. **Con el mismo id**, que es lo que hace que el token
   *     que el navegador ya tiene siga valiendo despues de comprar: `sub` no
   *     cambia y nadie tiene que volver a entrar.
   *  2. Sus cupones cambian de dueno. El de bienvenida pasa a `clienteId` justo
   *     a tiempo de gastarse en este mismo pedido.
   *  3. Se borra la fila de `prospectos`, para que un telefono nunca este en
   *     las dos tablas.
   */
  private async convertir(tx: Prisma.TransactionClient, prospecto: Prospecto): Promise<Cliente> {
    const cliente = await tx.cliente.create({
      data: {
        id: prospecto.id,
        nombre: prospecto.nombre,
        telefono: prospecto.telefono,
        email: prospecto.email,
        fechaNacimiento: prospecto.fechaNacimiento,
        quienRecibe: prospecto.quienRecibe,
        tiendaId: prospecto.tiendaId,
        calle: prospecto.calle,
        colonia: prospecto.colonia,
        cp: prospecto.cp,
        ciudad: prospecto.ciudad,
        estado: prospecto.estado,
        referencias: prospecto.referencias,
        lat: prospecto.lat,
        lng: prospecto.lng,
        notificaciones: prospecto.notificaciones,
        fuenteCodigo: prospecto.fuenteCodigo,
        // El carrito guardado viaja con lo demas. En este pedido concreto se
        // vaciara enseguida, pero la copia se hace igual: si manana la
        // conversion deja de coincidir con "acaba de comprar", el carrito no se
        // pierde por haberlo dado por supuesto aqui.
        carrito: prospecto.carrito ?? Prisma.DbNull,
        carritoEn: prospecto.carritoEn,
        borradorEntrega: prospecto.borradorEntrega ?? Prisma.DbNull,
        // Los que le capturo el punto de venta al facturar: su primera factura
        // desde la app sale ya llena.
        rfc: prospecto.rfc,
        razonSocial: prospecto.razonSocial,
        regimenFiscal: prospecto.regimenFiscal,
        usoCfdi: prospecto.usoCfdi,
        cpFiscal: prospecto.cpFiscal,
        emailFacturacion: prospecto.emailFacturacion,
      },
    });

    await tx.cuponEmitido.updateMany({
      where: { prospectoId: prospecto.id },
      data: { clienteId: cliente.id, prospectoId: null },
    });

    await tx.prospecto.delete({ where: { id: prospecto.id } });

    this.logger.log(`Prospecto ${prospecto.id} convertido en cliente ${cliente.id}`);
    return cliente;
  }

  /**
   * La direccion que se congela en el pedido (HU-11).
   *
   * Es una copia de lo que mando el checkout, nunca una lectura del perfil: el
   * cliente pudo editarla solo para este pedido, y logistica —y el orden de
   * rutas por `lat`/`lng`— tiene que seguir viendola igual aunque el perfil
   * cambie despues. Recoger en tienda no lleva direccion: se guarda `{}`.
   */
  private static copiaDireccion(
    metodoEntrega: MetodoEntrega,
    direccion: DireccionEntregaDto | undefined,
  ): Prisma.InputJsonObject {
    if (metodoEntrega !== MetodoEntrega.DOMICILIO || !direccion) return {};
    const texto = (valor: string | null | undefined): string | null => valor?.trim() || null;
    return {
      quienRecibe: direccion.quienRecibe.trim(),
      telefono: direccion.telefono,
      calle: direccion.calle.trim(),
      colonia: direccion.colonia.trim(),
      cp: direccion.cp,
      ciudad: direccion.ciudad.trim(),
      estado: texto(direccion.estado),
      referencias: texto(direccion.referencias),
      lat: direccion.lat ?? null,
      lng: direccion.lng ?? null,
    };
  }

  /**
   * La direccion de cada pedido a domicilio pasa a ser la del perfil.
   *
   * El checkout parte de la del perfil; si el cliente la cambia para comprar,
   * esa es donde vive ahora y es la que tiene que ver en Mi Perfil y en el
   * siguiente pedido. Por eso se pisa aunque ya hubiera una guardada. El
   * telefono no se copia: el del perfil es el de login.
   */
  private static direccionParaPerfil(
    metodoEntrega: MetodoEntrega,
    direccion: DireccionEntregaDto | undefined,
  ): Prisma.ClienteUpdateInput {
    if (metodoEntrega !== MetodoEntrega.DOMICILIO || !direccion) return {};
    const texto = (valor: string | null | undefined): string | null => valor?.trim() || null;
    return {
      quienRecibe: direccion.quienRecibe.trim(),
      calle: direccion.calle.trim(),
      colonia: direccion.colonia.trim(),
      cp: direccion.cp,
      ciudad: direccion.ciudad.trim(),
      estado: texto(direccion.estado),
      referencias: texto(direccion.referencias),
      lat: direccion.lat ?? null,
      lng: direccion.lng ?? null,
    };
  }

  /**
   * Folio legible y sin colisiones, servido por una secuencia de Postgres. Va sin guion
   * porque es la referencia de la transferencia y algunos bancos no aceptan guiones.
   * Publico porque el pedido por faltante de Rutas saca su folio de la misma secuencia.
   */
  static async siguienteFolio(tx: Prisma.TransactionClient): Promise<string> {
    const filas = await tx.$queryRaw<{ nextval: bigint }[]>`SELECT nextval('pedidos_folio_seq')`;
    return `ORD${String(filas[0].nextval).padStart(6, '0')}`;
  }

  // ----------------------------------------------------------------
  // Consulta
  // ----------------------------------------------------------------

  async misPedidos(clienteId: string): Promise<PedidoDto[]> {
    const pedidos = await this.prisma.pedido.findMany({
      where: { clienteId },
      orderBy: { creadoEn: 'desc' },
      include: INCLUIR_PEDIDO,
    });
    return pedidos.map((p) => this.aDto(p));
  }

  /**
   * El ultimo pedido del cliente, valorado a precio de hoy (HU-04).
   *
   * `null` cuando todavia no ha comprado —o cuando quien pregunta es un
   * prospecto, que por definicion no tiene pedidos—: la Tienda simplemente no
   * pinta el bloque de repetir compra.
   *
   * Los cancelados no cuentan: proponer repetir un pedido que se cancelo es
   * proponer justo lo que no llego a pasar.
   *
   * Con `tiendaId` (mostrador del PDV, o recoger en una tienda activa) lo
   * agotado es lo que esa tienda no tiene o deshabilito, como en su catalogo:
   * el `agotado` del producto es el de bodega y avisaria de mas.
   */
  async ultimoPedido(clienteId: string, tiendaId?: string): Promise<UltimoPedidoDto | null> {
    const pedido = await this.prisma.pedido.findFirst({
      where: { clienteId, estadoPago: { not: EstadoPago.CANCELADO } },
      orderBy: { creadoEn: 'desc' },
      // Lo que no acepto en la puerta (renglon en cero) no se propone repetir.
      include: { items: { where: { cantidad: { gt: 0 } } } },
    });
    if (!pedido) return null;

    const productos = await this.prisma.producto.findMany({
      where: { id: { in: pedido.items.map((i) => i.productoId) }, ...EN_VENTA },
      select: {
        id: true,
        nombre: true,
        unidad: true,
        precioVenta: true,
        piso2: true,
        precio2: true,
        piso3: true,
        precio3: true,
        agotado: true,
        aptInventario: true,
      },
    });
    const porId = new Map(productos.map((p) => [p.id, p]));
    const tienda = await this.tiendas.activa(tiendaId);
    const enTienda = tienda
      ? await this.tiendas.disponibles(
          tienda.id,
          pedido.items.map((i) => i.productoId),
        )
      : null;
    // Sin tienda, la misma regla del carrito: lo que un asociado puede surtir no
    // esta agotado.
    const agotados = enTienda ? null : await this.carrito.agotadosDe(productos, null, true);
    const agotado = (p: { id: string }): boolean =>
      agotados ? agotados.has(p.id) : (enTienda?.get(p.id) ?? 0) <= 0;

    const avisos: string[] = [];
    let subtotal = new Decimal(0);

    const items = pedido.items.map((item) => {
      const producto = porId.get(item.productoId);
      // El nombre y la unidad se toman del snapshot del pedido cuando el
      // producto ya no existe: el cliente tiene que poder leer que era lo que
      // no se le puede volver a servir.
      const disponible = producto !== undefined && !agotado(producto);
      // A precio escalonado de hoy y con la cantidad de entonces: es lo que
      // cobraria el carrito si lo repite tal cual.
      const precioHoy = producto ? precioUnitario(producto, item.cantidad) : item.precioUnitario;

      if (!producto) {
        avisos.push(`${item.nombre} ya no está en el catálogo.`);
      } else if (!disponible) {
        avisos.push(
          tienda
            ? `${producto.nombre} está agotado en esta tienda.`
            : `${producto.nombre} está agotado ahora mismo.`,
        );
      }

      const importe = importeDeLinea(precioHoy, item.cantidad);
      if (disponible) subtotal = subtotal.add(importe);

      return {
        productoId: item.productoId,
        nombre: producto?.nombre ?? item.nombre,
        unidad: producto?.unidad ?? item.unidad,
        cantidad: item.cantidad,
        precioUnitario: precioHoy.toNumber(),
        importe: importe.toNumber(),
        precioAnterior: item.precioUnitario.toNumber(),
        disponible,
      };
    });

    return {
      folio: pedido.folio,
      creadoEn: pedido.creadoEn.toISOString(),
      direccion: PedidosService.direccionLeida(pedido.direccion),
      items,
      subtotal: subtotal.toNumber(),
      avisos,
    };
  }

  /** Un pedido con el nombre del cliente, como lo ve el personal. */
  async detalle(id: string): Promise<PedidoDto> {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id },
      include: { ...INCLUIR_PEDIDO, cliente: { select: { nombre: true, telefono: true } } },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    return {
      ...this.aDto(pedido),
      clienteNombre: pedido.cliente.nombre,
      clienteTelefono: pedido.cliente.telefono,
    };
  }

  /** Recogido en tienda se guarda `{}`: para quien lo lee es "sin direccion". */
  private static direccionLeida(direccion: Prisma.JsonValue): Record<string, unknown> | null {
    return direccion && typeof direccion === 'object' && Object.keys(direccion).length > 0
      ? (direccion as Record<string, unknown>)
      : null;
  }

  /**
   * Pedidos con el nombre del cliente, para las pantallas del personal. Cada
   * seccion pone su filtro y su orden; el formato es el mismo para todas.
   */
  async buscar(
    where: Prisma.PedidoWhereInput,
    orderBy: Prisma.PedidoOrderByWithRelationInput,
    limite: number,
  ): Promise<PedidoDto[]> {
    const pedidos = await this.prisma.pedido.findMany({
      where,
      orderBy,
      take: limite,
      include: { ...INCLUIR_PEDIDO, cliente: { select: { nombre: true, telefono: true } } },
    });
    return pedidos.map((p) => ({
      ...this.aDto(p),
      clienteNombre: p.cliente.nombre,
      clienteTelefono: p.cliente.telefono,
    }));
  }

  /** Historial completo para Administracion. */
  async todos(limite = 100): Promise<PedidoDto[]> {
    const pedidos = await this.prisma.pedido.findMany({
      orderBy: { creadoEn: 'desc' },
      take: limite,
      include: { ...INCLUIR_PEDIDO, cliente: { select: { nombre: true, telefono: true } } },
    });
    return pedidos.map((p) => ({
      ...this.aDto(p),
      clienteNombre: p.cliente.nombre,
      clienteTelefono: p.cliente.telefono,
    }));
  }

  private aDto(
    pedido: Pedido & {
      items: {
        id: string;
        productoId: string;
        nombre: string;
        categoria: string;
        unidad: string;
        precioUnitario: Decimal;
        precioOriginal: Decimal | null;
        cantidad: number;
        instrucciones: string | null;
      }[];
      cupon?: { code: string; title: string } | null;
      pedidoAlimentos?: { folio: number } | null;
      pagos: {
        id: string;
        monto: Decimal;
        metodo: MetodoPago;
        enPuerta: boolean;
        creadoEn: Date;
      }[];
      tienda: { id: string; nombre: string; direccion: string } | null;
      turno: { tienda: { id: string; nombre: string } } | null;
      factura?: {
        estado: EstadoFactura;
        uuid: string | null;
        modo: ModoTimbrado;
        timbradaEn: Date | null;
        serie: string | null;
        folio: string | null;
        rfc: string;
      } | null;
      pendientes?: { productoId: string; nombre: string; unidad: string; cantidad: number }[];
    },
  ): PedidoDto {
    const timbrada = pedido.factura?.estado === EstadoFactura.TIMBRADA ? pedido.factura : null;
    // Pagado, reembolsado o cancelado no debe nada, haya o no pagos escritos:
    // el efectivo cobrado en la puerta, por ejemplo, no deja renglon de pago.
    const debe =
      pedido.estadoPago !== EstadoPago.PAGADO &&
      pedido.estadoPago !== EstadoPago.REEMBOLSADO &&
      pedido.estadoPago !== EstadoPago.CANCELADO;
    return {
      id: pedido.id,
      folio: pedido.folio,
      clienteId: pedido.clienteId,
      subtotal: pedido.subtotal.toNumber(),
      envio: pedido.envio.toNumber(),
      recargoFuera: pedido.recargoFuera.toNumber(),
      descuento: pedido.descuento.toNumber(),
      total: pedido.total.toNumber(),
      cashbackGenerado: pedido.cashbackGenerado.toNumber(),
      cashbackAcreditado: pedido.cashbackAcreditadoEn !== null,
      estado: pedido.estado,
      cancelable: bloqueoDeCancelacion(pedido) === null,
      // Una reserva TIMBRANDO tampoco se ofrece: hay un timbre en camino.
      facturable: !pedido.factura && bloqueoDeFacturacion(pedido) === null,
      formaPagoFactura: formaDePago(pedido),
      requiereFactura: pedido.requiereFactura,
      factura:
        timbrada?.uuid && timbrada.timbradaEn
          ? {
              uuid: timbrada.uuid,
              modo: timbrada.modo,
              timbradaEn: timbrada.timbradaEn.toISOString(),
              serieFolio: serieFolioFactura({ ...timbrada, uuid: timbrada.uuid }),
              rfc: timbrada.rfc,
            }
          : null,
      pago: {
        metodo: pedido.metodoPago,
        estado: pedido.estadoPago,
        billetera: pedido.pagadoConBilletera.toNumber(),
        aPagar: pedido.total.sub(pedido.pagadoConBilletera).toNumber(),
        pagoCon: pedido.pagoCon?.toNumber() ?? null,
        cambio: pedido.cambio?.toNumber() ?? null,
        referencia: pedido.folio,
        // En CREDITO una cuenta por cobrar siempre debe: el pago que la deja
        // en cero la pasa a PAGADO en la misma transaccion.
        enCxc: pedido.cxcDesde !== null && pedido.estadoPago === EstadoPago.CREDITO,
        abonos: pedido.pagos.map((pago) => ({
          id: pago.id,
          monto: pago.monto.toNumber(),
          metodo: pago.metodo,
          enPuerta: pago.enPuerta,
          creadoEn: pago.creadoEn.toISOString(),
        })),
        abonado: pagadoDelPedido(pedido).toNumber(),
        saldo: debe ? saldoDelPedido(pedido).toNumber() : 0,
      },
      metodoEntrega: pedido.metodoEntrega,
      tienda: pedido.tienda,
      canal:
        pedido.turno?.tienda.nombre ??
        pedido.tienda?.nombre ??
        (pedido.surteAsociado
          ? CANAL_ASOCIADO
          : pedido.porFaltante
            ? CANAL_RUTA
            : pedido.pedidoAlimentosId
              ? CANAL_ALIMENTOS
              : CANAL_APP),
      surteAsociado: pedido.surteAsociado,
      deTienda:
        pedido.turno?.tienda ??
        (pedido.tienda ? { id: pedido.tienda.id, nombre: pedido.tienda.nombre } : null),
      direccion: PedidosService.direccionLeida(pedido.direccion),
      alimentos:
        pedido.pedidoAlimentos && pedido.fechaEntrega
          ? {
              folio: pedido.pedidoAlimentos.folio,
              fecha: pedido.fechaEntrega.toISOString().slice(0, 10),
              horario: pedido.horarioEntrega ?? '',
            }
          : null,
      cupon: pedido.cupon ? { code: pedido.cupon.code, titulo: pedido.cupon.title } : null,
      // El renglon que el cliente no acepto en la puerta queda en cero: el
      // pedido es lo que se entrego y ese producto ya no forma parte de el.
      items: pedido.items
        .filter((i) => i.cantidad > 0)
        .map((i) => ({
          id: i.id,
          productoId: i.productoId,
          nombre: i.nombre,
          categoria: i.categoria,
          unidad: i.unidad,
          precioUnitario: i.precioUnitario.toNumber(),
          precioOriginal: i.precioOriginal?.toNumber() ?? null,
          cantidad: i.cantidad,
          importe: importeDeLinea(i.precioUnitario, i.cantidad).toNumber(),
          instrucciones: i.instrucciones,
        })),
      vendidoSinInventario: pedido.vendidoSinInventario,
      pendientes:
        pedido.estadoPago === EstadoPago.CANCELADO
          ? []
          : (pedido.pendientes ?? []).map((p) => ({
              productoId: p.productoId,
              nombre: p.nombre,
              unidad: p.unidad,
              cantidad: p.cantidad,
            })),
      creadoEn: pedido.creadoEn.toISOString(),
    };
  }
}
