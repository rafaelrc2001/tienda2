import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CuentaAsociado,
  EstadoAsociado,
  EstadoFondeo,
  EstadoLiquidacion,
  EtiquetaMovimiento,
  Prisma,
  TipoMovimientoBilletera,
} from '@prisma/client';
import { auditar } from './auditoria';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { PrismaService } from '../prisma/prisma.service';
import { retirable } from './cuenta';
import { DepositoDto, SolicitudPagoDto } from './dto/asociados.dto';
import { LibroAsociadosService } from './libro-asociados.service';
import { bonificacionDe, fondeableDe, MotorFinancieroService } from './motor-financiero.service';
import { revisarCuentas } from './revision-cuentas';
import { LIQUIDACION_VIVA, pasoValido, tipoDeComprobante } from './tesoreria';

type Tx = Prisma.TransactionClient;

export interface FondeoDto {
  id: string;
  producto: string;
  monto: number;
  referencia: string;
  estado: EstadoFondeo;
  motivo: string | null;
  creadoEn: string;
  resueltoEn: string | null;
}

export interface LiquidacionDto {
  id: string;
  folio: string;
  monto: number;
  estado: EstadoLiquidacion;
  beneficiario: string;
  tarjetaEnmascarada: string | null;
  /** De la transferencia, ya pagada. */
  referencia: string | null;
  motivo: string | null;
  tieneComprobante: boolean;
  creadoEn: string;
  autorizadaEn: string | null;
  pagadaEn: string | null;
}

/** Por que no todo el saldo se puede retirar (13). */
export interface RetiroDto {
  saldo: number;
  /** Lo que deposito y no ha usado: es para operar. */
  fondeo: number;
  /** Lo que van a restar los pedidos que ya acepto. */
  comprometido: number;
  /** Lo que ya pidio y sigue sin pagarse. */
  solicitado: number;
  disponible: number;
}

export interface SolicitudesAsociadoDto {
  retiro: RetiroDto;
  beneficiario: string | null;
  fondeables: { productoId: string; nombre: string; bonificacion: number }[];
  fondeos: FondeoDto[];
  liquidaciones: LiquidacionDto[];
}

type ConQuien<T> = T & {
  asociado: { id: string; nombre: string; telefono: string };
  /** Quien la resolvio, por su nombre. */
  resolvio: string | null;
};
export type FondeoPanelDto = ConQuien<FondeoDto>;
export type LiquidacionPanelDto = ConQuien<LiquidacionDto>;

export interface BandejaDto {
  fondeos: FondeoPanelDto[];
  liquidaciones: LiquidacionPanelDto[];
  /** Sin resolver, se esten viendo o no. */
  pendientes: { fondeos: number; liquidaciones: number };
}

const CON_PRODUCTO = { producto: { select: { nombre: true } } } satisfies Prisma.FondeoInclude;
const QUIEN = {
  asociado: { select: { id: true, nombreProveedor: true, nombreCompleto: true, telefono: true } },
};
const CON_ARCHIVO = {
  comprobante: { select: { creadoEn: true } },
} satisfies Prisma.LiquidacionInclude;

const POR_LISTA = 100;

function conflicto(code: string, message: string): ConflictException {
  return new ConflictException({ statusCode: 409, code, message });
}

/**
 * Fondeos y liquidaciones (spec 05, 9.2 y 13): lo que el asociado pide y la
 * plataforma resuelve. Nada de esto mueve el saldo hasta que se valida el
 * deposito o se confirma el pago; entonces lo escribe el libro.
 *
 * Bloqueos: la solicitud y despues la cuenta.
 */
@Injectable()
export class TesoreriaAsociadosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly libro: LibroAsociadosService,
    private readonly motor: MotorFinancieroService,
  ) {}

  // ----------------------------------------------------------------
  // El asociado
  // ----------------------------------------------------------------

  async delAsociado(asociadoId: string): Promise<SolicitudesAsociadoDto> {
    return this.prisma.$transaction(
      async (tx) => {
        const asociado = await tx.asociado.findUnique({
          where: { id: asociadoId },
          include: { cuenta: true },
        });
        if (!asociado?.cuenta) throw new NotFoundException('Asociado no encontrado');
        const { cuenta } = asociado;
        const fondeo = await this.fondeoSinUsar(tx, asociadoId);
        const recientes = {
          where: { asociadoId },
          orderBy: { creadoEn: 'desc' as const },
          take: POR_LISTA,
        };
        const productos = await tx.producto.findMany({
          where: fondeableDe(asociadoId),
          orderBy: { nombre: 'asc' },
        });
        const fondeos = await tx.fondeo.findMany({ ...recientes, include: CON_PRODUCTO });
        const liquidaciones = await tx.liquidacion.findMany({ ...recientes, include: CON_ARCHIVO });
        return {
          retiro: {
            saldo: cuenta.saldoActual.toNumber(),
            fondeo: fondeo.toNumber(),
            comprometido: cuenta.reservado.toNumber(),
            solicitado: cuenta.porLiquidar.toNumber(),
            disponible: retirable(cuenta, fondeo).toNumber(),
          },
          beneficiario: asociado.beneficiario,
          fondeables: productos.map((p) => ({
            productoId: p.id,
            nombre: p.nombre,
            bonificacion: bonificacionDe(p)?.toNumber() ?? 0,
          })),
          fondeos: fondeos.map((f) => TesoreriaAsociadosService.fondeo(f)),
          liquidaciones: liquidaciones.map((l) => TesoreriaAsociadosService.liquidacion(l)),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /** Avisa que deposito. No se le acredita nada hasta que se valide (9.2). */
  async solicitarFondeo(
    actor: UsuarioAutenticado,
    dto: DepositoDto,
  ): Promise<SolicitudesAsociadoDto> {
    await this.prisma.$transaction(async (tx) => {
      await this.exigirOperando(tx, actor.sub);
      await this.libro.bloquear(tx, actor.sub);
      const previo = await tx.fondeo.findUnique({ where: { clave: dto.clave } });
      if (previo) {
        if (previo.asociadoId === actor.sub) return;
        throw conflicto('DEPOSITO_DUPLICADO', 'Esa solicitud ya se registró.');
      }
      const producto = await tx.producto.findFirst({
        where: { id: dto.productoId, ...fondeableDe(actor.sub) },
        select: { nombre: true },
      });
      if (!producto) throw new NotFoundException('Ese producto no recibe depósitos tuyos.');
      const repetido = await tx.fondeo.count({
        where: {
          asociadoId: actor.sub,
          referencia: dto.referencia,
          estado: { in: [EstadoFondeo.SOLICITADO, EstadoFondeo.VALIDADO] },
        },
      });
      if (repetido) {
        throw conflicto('DEPOSITO_DUPLICADO', 'Ya avisaste de un depósito con esa referencia.');
      }
      await tx.fondeo.create({
        data: {
          asociadoId: actor.sub,
          productoId: dto.productoId,
          monto: dto.monto,
          referencia: dto.referencia,
          clave: dto.clave,
        },
      });
      await this.auditar(
        tx,
        actor.sub,
        actor,
        'FONDEO_SOLICITADO',
        `Avisó de un depósito de $${dto.monto.toFixed(2)} para ${producto.nombre} (ref. ${dto.referencia})`,
      );
    });
    return this.delAsociado(actor.sub);
  }

  /**
   * Pide que le paguen, o 409 `SIN_DISPONIBLE`. Lo pedido se aparta en ese
   * momento, con la cuenta bloqueada: ni se pide dos veces ni se gasta mientras.
   */
  async solicitarPago(
    actor: UsuarioAutenticado,
    dto: SolicitudPagoDto,
  ): Promise<SolicitudesAsociadoDto> {
    await this.prisma.$transaction(async (tx) => {
      const asociado = await this.exigirOperando(tx, actor.sub);
      const cuenta = await this.libro.bloquear(tx, actor.sub);
      const previa = await tx.liquidacion.findUnique({ where: { clave: dto.clave } });
      if (previa) {
        if (previa.asociadoId === actor.sub) return;
        throw conflicto('SOLICITUD_DUPLICADA', 'Esa solicitud ya se registró.');
      }
      if (!asociado.beneficiario) {
        throw conflicto(
          'SIN_BENEFICIARIO',
          'Primero escribe en «Pagos» a nombre de quién se paga.',
        );
      }
      const monto = new Prisma.Decimal(dto.monto);
      const disponible = retirable(cuenta, await this.fondeoSinUsar(tx, actor.sub));
      if (monto.greaterThan(disponible)) {
        throw conflicto(
          'SIN_DISPONIBLE',
          `Puedes solicitar hasta $${disponible.toFixed(2)} en este momento.`,
        );
      }
      const [{ nextval }] = await tx.$queryRaw<
        { nextval: bigint }[]
      >`SELECT nextval('liquidaciones_folio_seq')`;
      const folio = `LQ${String(nextval).padStart(6, '0')}`;
      await tx.liquidacion.create({
        data: {
          folio,
          asociadoId: actor.sub,
          monto,
          // Copiados: cambiar sus datos despues no cambia a quien se autorizo.
          beneficiario: asociado.beneficiario,
          tarjetaEnmascarada: asociado.tarjetaEnmascarada,
          clave: dto.clave,
        },
      });
      await this.libro.apartarPago(tx, cuenta, monto);
      await this.auditar(
        tx,
        actor.sub,
        actor,
        'PAGO_SOLICITADO',
        `Solicitó ${folio} por $${monto.toFixed(2)}`,
      );
    });
    return this.delAsociado(actor.sub);
  }

  // ----------------------------------------------------------------
  // El panel
  // ----------------------------------------------------------------

  async bandeja(resueltas: boolean): Promise<BandejaDto> {
    const deFondeo = resueltas
      ? { not: EstadoFondeo.SOLICITADO }
      : { equals: EstadoFondeo.SOLICITADO };
    const dePago = resueltas ? { notIn: LIQUIDACION_VIVA } : { in: LIQUIDACION_VIVA };
    // Lo que espera, primero lo mas viejo; lo resuelto, lo mas reciente.
    const orden = { creadoEn: resueltas ? ('desc' as const) : ('asc' as const) };
    const [fondeos, liquidaciones, f, l] = await Promise.all([
      this.prisma.fondeo.findMany({
        where: { estado: deFondeo },
        include: { ...CON_PRODUCTO, ...QUIEN },
        orderBy: orden,
        take: POR_LISTA,
      }),
      this.prisma.liquidacion.findMany({
        where: { estado: dePago },
        include: { ...CON_ARCHIVO, ...QUIEN },
        orderBy: orden,
        take: POR_LISTA,
      }),
      this.prisma.fondeo.count({ where: { estado: EstadoFondeo.SOLICITADO } }),
      this.prisma.liquidacion.count({ where: { estado: { in: LIQUIDACION_VIVA } } }),
    ]);
    return {
      fondeos: fondeos.map((x) => ({
        ...TesoreriaAsociadosService.fondeo(x),
        asociado: TesoreriaAsociadosService.quien(x.asociado),
        resolvio: x.resueltoPorNombre,
      })),
      liquidaciones: liquidaciones.map((x) => ({
        ...TesoreriaAsociadosService.liquidacion(x),
        asociado: TesoreriaAsociadosService.quien(x.asociado),
        resolvio: x.pagadaPorNombre ?? x.autorizadaPorNombre,
      })),
      pendientes: { fondeos: f, liquidaciones: l },
    };
  }

  /** El dinero ya se vio en el banco: se acredita con su bonificacion. */
  async validarFondeo(id: string, actor: UsuarioAutenticado): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const f = await this.exigirFondeo(tx, id);
      const { total } = await this.motor.depositar(tx, {
        asociadoId: f.asociadoId,
        productoId: f.productoId,
        importe: f.monto,
        referencia: f.referencia,
        clave: f.clave,
        autor: { id: actor.sub, nombre: actor.nombre },
      });
      await this.resolverFondeo(tx, id, EstadoFondeo.VALIDADO, actor);
      await this.auditar(
        tx,
        f.asociadoId,
        actor,
        'DEPOSITO',
        `Depósito validado de $${f.monto.toFixed(2)} (ref. ${f.referencia}); se le abonaron $${total.toFixed(2)}`,
      );
    });
  }

  async rechazarFondeo(id: string, motivo: string, actor: UsuarioAutenticado): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const f = await this.exigirFondeo(tx, id);
      await this.resolverFondeo(tx, id, EstadoFondeo.RECHAZADO, actor, motivo);
      await this.auditar(
        tx,
        f.asociadoId,
        actor,
        'FONDEO_RECHAZADO',
        `Depósito de $${f.monto.toFixed(2)} (ref. ${f.referencia}) no validado: ${motivo}`,
      );
    });
  }

  /** Los pasos que no mueven dinero: en revision, aprobada y en proceso de pago. */
  async avanzar(
    id: string,
    a: 'EN_REVISION' | 'APROBADA' | 'EN_PROCESO',
    actor: UsuarioAutenticado,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const l = await this.exigirPaso(tx, id, a);
      if (a !== EstadoLiquidacion.EN_REVISION) await this.exigirSaldo(tx, l.asociadoId);
      await tx.liquidacion.update({
        where: { id },
        data: {
          estado: a,
          ...(a === EstadoLiquidacion.APROBADA && {
            autorizadaPorNombre: actor.nombre,
            autorizadaEn: new Date(),
          }),
        },
      });
      const paso = { EN_REVISION: 'en revisión', APROBADA: 'aprobada', EN_PROCESO: 'en proceso' };
      await this.auditar(tx, l.asociadoId, actor, `PAGO_${a}`, `${l.folio}: ${paso[a]}`);
    });
  }

  /**
   * La transferencia ya se hizo: se carga en su cuenta. No se vuelve a mirar el
   * saldo, porque el dinero ya salio y el libro tiene que decirlo.
   */
  async pagar(id: string, referencia: string, actor: UsuarioAutenticado): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const l = await this.exigirPaso(tx, id, EstadoLiquidacion.PAGADA);
      const ahora = new Date();
      await tx.liquidacion.update({
        where: { id },
        data: {
          estado: EstadoLiquidacion.PAGADA,
          referencia,
          pagadaPorNombre: actor.nombre,
          pagadaEn: ahora,
        },
      });
      const cuenta = await this.libro.bloquear(tx, l.asociadoId);
      await this.libro.apartarPago(tx, cuenta, l.monto.negated());
      await this.libro.registrar(tx, {
        asociadoId: l.asociadoId,
        tipo: TipoMovimientoBilletera.CARGO,
        etiqueta: EtiquetaMovimiento.LIQUIDACION,
        concepto: `Pago ${l.folio} a ${l.beneficiario}`,
        monto: l.monto,
        clave: `liquidacion:${l.id}`,
        referencia,
        liquidadoEn: ahora,
        autor: { id: actor.sub, nombre: actor.nombre },
      });
      await this.auditar(
        tx,
        l.asociadoId,
        actor,
        'PAGO_PAGADA',
        `${l.folio}: pagado $${l.monto.toFixed(2)} (ref. ${referencia})`,
      );
    });
  }

  /** Tambien si el banco devolvio la transferencia antes de confirmarla. */
  async rechazar(id: string, motivo: string, actor: UsuarioAutenticado): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const l = await this.exigirPaso(tx, id, EstadoLiquidacion.RECHAZADA);
      await tx.liquidacion.update({
        where: { id },
        data: { estado: EstadoLiquidacion.RECHAZADA, motivo, autorizadaPorNombre: actor.nombre },
      });
      const cuenta = await this.libro.bloquear(tx, l.asociadoId);
      await this.libro.apartarPago(tx, cuenta, l.monto.negated());
      await this.auditar(tx, l.asociadoId, actor, 'PAGO_RECHAZADA', `${l.folio}: ${motivo}`);
    });
  }

  // ----------------------------------------------------------------
  // Comprobante
  // ----------------------------------------------------------------

  /** Se puede cambiar hasta que se paga; despues solo agregar el que falte. */
  async adjuntar(id: string, archivo: Buffer, actor: UsuarioAutenticado): Promise<void> {
    const contentType = tipoDeComprobante(archivo);
    if (!contentType) throw new BadRequestException('Sube una imagen JPG, PNG o WebP, o un PDF.');
    await this.prisma.$transaction(async (tx) => {
      const l = await this.bloquearLiquidacion(tx, id);
      const conDinero: EstadoLiquidacion[] = [
        EstadoLiquidacion.APROBADA,
        EstadoLiquidacion.EN_PROCESO,
        EstadoLiquidacion.PAGADA,
      ];
      if (!conDinero.includes(l.estado)) {
        throw conflicto('SOLICITUD_CAMBIO', 'El comprobante va en una solicitud aprobada.');
      }
      const previo = await tx.comprobanteLiquidacion.count({ where: { liquidacionId: id } });
      if (previo && l.estado === EstadoLiquidacion.PAGADA) {
        throw conflicto('YA_TIENE_COMPROBANTE', 'Ese pago ya tiene su comprobante.');
      }
      const datos = new Uint8Array(archivo);
      await tx.comprobanteLiquidacion.upsert({
        where: { liquidacionId: id },
        create: { liquidacionId: id, contentType, datos },
        update: { contentType, datos, creadoEn: new Date() },
      });
      await this.auditar(tx, l.asociadoId, actor, 'PAGO_COMPROBANTE', `${l.folio}: comprobante`);
    });
  }

  /** `asociadoId`: solo si es suyo. De otro es como si no existiera. */
  async comprobante(
    id: string,
    asociadoId?: string,
  ): Promise<{ contentType: string; datos: Buffer }> {
    const c = await this.prisma.comprobanteLiquidacion.findFirst({
      where: { liquidacionId: id, liquidacion: { asociadoId } },
    });
    if (!c) throw new NotFoundException('Ese pago no tiene comprobante');
    return { contentType: c.contentType, datos: Buffer.from(c.datos) };
  }

  // ----------------------------------------------------------------
  // Internos
  // ----------------------------------------------------------------

  /**
   * Lo depositado que sigue sin gastarse. Las recargas y los recibos consumen
   * primero los depositos, en el orden en que pasaron: de ahi el minimo corrido,
   * que evita que un gasto pagado con ganancias se coma un deposito posterior.
   * Lo revertido no cuenta por ninguno de los dos lados.
   */
  private async fondeoSinUsar(tx: Tx, asociadoId: string): Promise<Prisma.Decimal> {
    const [{ sin }] = await tx.$queryRaw<{ sin: Prisma.Decimal }[]>`
      SELECT COALESCE(SUM(v), 0) - LEAST(0, COALESCE(MIN(acumulado), 0)) AS "sin"
      FROM (
        SELECT v, SUM(v) OVER (ORDER BY numero) AS acumulado
        FROM (
          SELECT m."numero",
            CASE WHEN m."etiqueta" = 'FONDEO' THEN m."monto" ELSE -m."monto" END AS v
          FROM "movimientos_billetera" m
          LEFT JOIN "ordenes_asociados" o ON o."id" = m."ordenId"
          WHERE m."asociadoId" = ${asociadoId}
            AND (
              m."etiqueta" IN ('FONDEO', 'COSTO_SERVICIO')
              OR (m."etiqueta" = 'COMISION' AND o."claveOperacion" IS NOT NULL)
            )
            AND NOT EXISTS (
              SELECT 1 FROM "movimientos_billetera" r WHERE r."movimientoOrigenId" = m."id"
            )
        ) vivos
      ) corrido`;
    return new Prisma.Decimal(sin);
  }

  /**
   * Un ajuste o una correccion pudieron dejarlo sin con que pagar lo pedido. Y de
   * una cuenta que no cuadra no sale dinero hasta que se revise (16).
   */
  private async exigirSaldo(tx: Tx, asociadoId: string): Promise<void> {
    const cuenta: CuentaAsociado = await this.libro.bloquear(tx, asociadoId);
    const [{ problema }] = await revisarCuentas(tx, asociadoId);
    if (problema !== null) {
      throw conflicto('CUENTA_DESCUADRADA', `Su cuenta no cuadra: ${problema}. Revísala antes.`);
    }
    const fondeo = await this.fondeoSinUsar(tx, asociadoId);
    if (cuenta.saldoActual.minus(fondeo).lessThan(cuenta.porLiquidar)) {
      throw conflicto(
        'SALDO_CAMBIO',
        'Su cuenta cambió y ya no cubre lo que tiene solicitado. Recházala para que la pida de nuevo.',
      );
    }
  }

  /** Suspendido tambien: puede tener dinero que se le debe. */
  private async exigirOperando(tx: Tx, id: string) {
    const asociado = await tx.asociado.findUnique({ where: { id } });
    const operando: EstadoAsociado[] = [EstadoAsociado.ACTIVO, EstadoAsociado.SUSPENDIDO];
    if (!asociado || !operando.includes(asociado.estado)) {
      throw conflicto('NO_ELEGIBLE', 'Tu cuenta no está activa.');
    }
    return asociado;
  }

  private async exigirFondeo(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "fondeos" WHERE "id" = ${id} FOR UPDATE`;
    const f = await tx.fondeo.findUnique({ where: { id } });
    if (!f) throw new NotFoundException('Depósito no encontrado');
    if (f.estado !== EstadoFondeo.SOLICITADO) {
      throw conflicto('SOLICITUD_CAMBIO', 'Ese depósito ya se resolvió.');
    }
    return f;
  }

  private async resolverFondeo(
    tx: Tx,
    id: string,
    estado: EstadoFondeo,
    actor: UsuarioAutenticado,
    motivo?: string,
  ): Promise<void> {
    await tx.fondeo.update({
      where: { id },
      data: { estado, motivo, resueltoPorNombre: actor.nombre, resueltoEn: new Date() },
    });
  }

  private async bloquearLiquidacion(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "liquidaciones" WHERE "id" = ${id} FOR UPDATE`;
    const l = await tx.liquidacion.findUnique({ where: { id } });
    if (!l) throw new NotFoundException('Solicitud no encontrada');
    return l;
  }

  private async exigirPaso(tx: Tx, id: string, a: EstadoLiquidacion) {
    const l = await this.bloquearLiquidacion(tx, id);
    if (!pasoValido(l.estado, a)) {
      throw conflicto('SOLICITUD_CAMBIO', 'La solicitud cambió mientras tanto. Vuelve a abrirla.');
    }
    return l;
  }

  private async auditar(
    tx: Tx,
    asociadoId: string,
    actor: UsuarioAutenticado,
    accion: string,
    detalle: string,
  ): Promise<void> {
    await auditar(tx, actor, { asociadoId, accion, detalle });
  }

  private static quien(a: {
    id: string;
    nombreProveedor: string | null;
    nombreCompleto: string | null;
    telefono: string;
  }): { id: string; nombre: string; telefono: string } {
    return {
      id: a.id,
      nombre: a.nombreProveedor ?? a.nombreCompleto ?? a.telefono,
      telefono: a.telefono,
    };
  }

  private static fondeo(f: Prisma.FondeoGetPayload<{ include: typeof CON_PRODUCTO }>): FondeoDto {
    return {
      id: f.id,
      producto: f.producto.nombre,
      monto: f.monto.toNumber(),
      referencia: f.referencia,
      estado: f.estado,
      motivo: f.motivo,
      creadoEn: f.creadoEn.toISOString(),
      resueltoEn: f.resueltoEn?.toISOString() ?? null,
    };
  }

  private static liquidacion(
    l: Prisma.LiquidacionGetPayload<{ include: typeof CON_ARCHIVO }>,
  ): LiquidacionDto {
    return {
      id: l.id,
      folio: l.folio,
      monto: l.monto.toNumber(),
      estado: l.estado,
      beneficiario: l.beneficiario,
      tarjetaEnmascarada: l.tarjetaEnmascarada,
      referencia: l.referencia,
      motivo: l.motivo,
      tieneComprobante: l.comprobante !== null,
      creadoEn: l.creadoEn.toISOString(),
      autorizadaEn: l.autorizadaEn?.toISOString() ?? null,
      pagadaEn: l.pagadaEn?.toISOString() ?? null,
    };
  }
}
