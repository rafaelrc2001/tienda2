import { Injectable, NotFoundException } from '@nestjs/common';
import {
  EstadoCuentaAsociado,
  EstadoFondeo,
  EstadoLiquidacion,
  EstadoMovimientoBilletera,
  EstadoOrden,
  EtiquetaMovimiento,
  Prisma,
  TipoMovimientoBilletera,
} from '@prisma/client';
import { auditar } from './auditoria';
import { PrismaService } from '../prisma/prisma.service';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import {
  desglosar,
  GrupoMovimientos,
  limitesDelPeriodo,
  PeriodoCuenta,
  totalizar,
  creditoDisponible,
  saldoComprometido,
  usoDelLimite,
} from './cuenta';
import { AjusteDto, DepositoDto, FiltroMovimientosDto } from './dto/asociados.dto';
import { Asentado, LibroAsociadosService } from './libro-asociados.service';
import { bonificacionDe, fondeableDe, MotorFinancieroService } from './motor-financiero.service';
import { revisarCuentas } from './revision-cuentas';
import { SIN_CERRAR } from './ordenes';

type Tx = Prisma.TransactionClient;

const POR_PAGINA = 30;

/** El modelo en que el asociado vende lo suyo y paga comision (9.1). */
const VENTA_PROPIA = 'VENTA_PROPIA';

export interface CategoriaCuentaDto {
  /** Null: lo que no es de ninguna categoria, como un ajuste general. */
  clave: string | null;
  nombre: string;
  ganancias: number;
  cargos: number;
  abonos: number;
  /** Solo donde el asociado vende lo suyo: lo que le cobro la plataforma. */
  comision: number | null;
  operaciones: number;
  pendientes: number;
  completadas: number;
}

export interface CuentaDto {
  /** Positivo: la plataforma le debe. Negativo: el le debe. */
  saldo: number;
  limiteDeuda: number;
  /** Lo que ya comprometieron sus pedidos aceptados (12.4). */
  reservado: number;
  /** Pagos que solicito y siguen sin hacerse (13). */
  porLiquidar: number;
  /** Cuanto mas puede comprometer sin pasar de su limite. */
  disponible: number;
  /** Cuenta lo reservado: llega a 100 cuando ya no cabe nada mas. */
  usoLimite: number;
  estado: EstadoCuentaAsociado;
  gananciaAcumulada: number;
  periodo: {
    ganancias: number;
    depositado: number;
    bonificaciones: number;
    gananciasOperacion: number;
    otrosAbonos: number;
    cargos: number;
    liquidaciones: number;
  };
  categorias: CategoriaCuentaDto[];
}

export interface CuentaPanelDto extends CuentaDto {
  /** Lo guardado en la cuenta es lo que suman el libro y sus reservas. */
  cuadra: boolean;
  /** Para que se le puede recibir un deposito, y cuanto se bonifica (%). */
  fondeables: { productoId: string; nombre: string; bonificacion: number }[];
}

export interface MovimientoDto {
  id: string;
  numero: number;
  fecha: string;
  tipo: TipoMovimientoBilletera;
  etiqueta: EtiquetaMovimiento;
  estado: EstadoMovimientoBilletera;
  concepto: string;
  monto: number;
  saldoAnterior: number;
  saldoNuevo: number;
  categoria: string | null;
  producto: string | null;
  folio: string | null;
  referencia: string | null;
  /** Numero del movimiento que corrige, o del que lo corrigio. */
  corrigeA: number | null;
  corregidoPor: number | null;
}

export interface MovimientoPanelDto extends MovimientoDto {
  autor: string;
}

export interface PaginaMovimientos<T> {
  movimientos: T[];
  /** Para pedir los siguientes; null si ya no hay. */
  siguiente: number | null;
}

const CON_DETALLE = {
  plataforma: { select: { nombre: true } },
  producto: { select: { nombre: true } },
  pedido: { select: { folio: true } },
  orden: { select: { folio: true } },
  movimientoOrigen: { select: { numero: true } },
  reversion: { select: { numero: true } },
} satisfies Prisma.MovimientoBilleteraInclude;

/** La cuenta corriente vista por el asociado y por el panel (spec 05, 11 y 14.3). */
@Injectable()
export class CuentaAsociadosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly libro: LibroAsociadosService,
    private readonly motor: MotorFinancieroService,
  ) {}

  // ----------------------------------------------------------------
  // Lectura
  // ----------------------------------------------------------------

  cuenta(asociadoId: string, periodo: PeriodoCuenta): Promise<CuentaDto> {
    return this.enFoto((tx) => this.leer(tx, asociadoId, periodo));
  }

  cuentaPanel(asociadoId: string, periodo: PeriodoCuenta): Promise<CuentaPanelDto> {
    return this.enFoto(async (tx) => {
      const cuenta = await this.leer(tx, asociadoId, periodo);
      const [revision] = await revisarCuentas(tx, asociadoId);
      const productos = await tx.producto.findMany({
        where: fondeableDe(asociadoId),
        orderBy: { nombre: 'asc' },
      });
      return {
        ...cuenta,
        cuadra: revision.problema === null,
        fondeables: productos.map((p) => ({
          productoId: p.id,
          nombre: p.nombre,
          bonificacion: bonificacionDe(p)?.toNumber() ?? 0,
        })),
      };
    });
  }

  async movimientos(
    asociadoId: string,
    filtro: FiltroMovimientosDto,
  ): Promise<PaginaMovimientos<MovimientoDto>> {
    const { movimientos, siguiente } = await this.movimientosPanel(asociadoId, filtro);
    // Al asociado no se le dice que persona del panel lo hizo.
    return { siguiente, movimientos: movimientos.map(({ autor: _autor, ...m }) => m) };
  }

  async movimientosPanel(
    asociadoId: string,
    filtro: FiltroMovimientosDto,
  ): Promise<PaginaMovimientos<MovimientoPanelDto>> {
    const { inicio, fin } = limitesDelPeriodo(filtro.periodo);
    const filas = await this.prisma.movimientoBilletera.findMany({
      where: {
        asociadoId,
        fecha: { gte: inicio, lt: fin },
        numero: { lt: filtro.antesDe },
        tipo: filtro.tipo,
        etiqueta: filtro.etiqueta,
        plataformaClave: filtro.categoria,
      },
      include: CON_DETALLE,
      orderBy: { numero: 'desc' },
      take: POR_PAGINA + 1,
    });
    const pagina = filas.slice(0, POR_PAGINA);
    return {
      siguiente: filas.length > POR_PAGINA ? pagina[POR_PAGINA - 1].numero : null,
      movimientos: pagina.map((m) => ({
        id: m.id,
        numero: m.numero,
        fecha: m.fecha.toISOString(),
        tipo: m.tipo,
        etiqueta: m.etiqueta,
        estado: m.estado,
        concepto: m.concepto,
        monto: m.monto.toNumber(),
        saldoAnterior: m.saldoAnterior.toNumber(),
        saldoNuevo: m.saldoNuevo.toNumber(),
        categoria: m.plataforma?.nombre ?? null,
        producto: m.producto?.nombre ?? null,
        folio: m.pedido?.folio ?? m.orden?.folio ?? null,
        referencia: m.referencia,
        corrigeA: m.movimientoOrigen?.numero ?? null,
        corregidoPor: m.reversion?.numero ?? null,
        autor: m.actorNombre,
      })),
    };
  }

  // ----------------------------------------------------------------
  // Panel: limite, ajustes y reversiones (14.3)
  // ----------------------------------------------------------------

  async fijarLimite(asociadoId: string, limite: number, actor: UsuarioAutenticado): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const nuevo = new Prisma.Decimal(limite);
      const antes = await this.libro.fijarLimite(tx, asociadoId, nuevo);
      if (antes.equals(nuevo)) return;
      await this.auditar(
        tx,
        asociadoId,
        'LIMITE_DEUDA',
        `Límite de deuda: $${antes.toFixed(2)} → $${nuevo.toFixed(2)}`,
        actor,
      );
    });
  }

  async ajustar(asociadoId: string, dto: AjusteDto, actor: UsuarioAutenticado): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if (dto.categoria) {
        const existe = await tx.categoriaPlataforma.count({ where: { clave: dto.categoria } });
        if (!existe) throw new NotFoundException('Esa categoría no existe.');
      }
      const asentado = await this.libro.registrar(tx, {
        asociadoId,
        tipo: dto.tipo,
        etiqueta: EtiquetaMovimiento.AJUSTE,
        concepto: dto.justificacion,
        monto: new Prisma.Decimal(dto.monto),
        clave: `ajuste:${dto.clave}`,
        autor: { id: actor.sub, nombre: actor.nombre },
        plataformaClave: dto.categoria,
        referencia: dto.referencia || null,
      });
      await this.auditarMovimiento(tx, asentado, 'AJUSTE', actor);
    });
  }

  /** El administrador ya vio el dinero en el banco: se le acredita (9.2). */
  async depositar(asociadoId: string, dto: DepositoDto, actor: UsuarioAutenticado): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { nuevo, total } = await this.motor.depositar(tx, {
        asociadoId,
        productoId: dto.productoId,
        importe: new Prisma.Decimal(dto.monto),
        referencia: dto.referencia,
        clave: dto.clave,
        autor: { id: actor.sub, nombre: actor.nombre },
      });
      if (!nuevo) return;
      await tx.fondeo.create({
        data: {
          asociadoId,
          productoId: dto.productoId,
          monto: dto.monto,
          referencia: dto.referencia,
          clave: dto.clave,
          estado: EstadoFondeo.VALIDADO,
          resueltoPorNombre: actor.nombre,
          resueltoEn: new Date(),
        },
      });
      const detalle =
        `Depósito validado de $${dto.monto.toFixed(2)} (ref. ${dto.referencia}); ` +
        `se le abonaron $${total.toFixed(2)}`;
      await this.auditar(tx, asociadoId, 'DEPOSITO', detalle, actor);
    });
  }

  /**
   * Revertir un deposito se lleva tambien su bonificacion: ya no la gano. Y el
   * pago que devolvio el banco deja su solicitud rechazada, para pedirla otra vez.
   */
  async revertir(
    asociadoId: string,
    movimientoId: string,
    motivo: string,
    actor: UsuarioAutenticado,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const autor = { id: actor.sub, nombre: actor.nombre };
      const asentado = await this.libro.revertir(tx, asociadoId, movimientoId, motivo, autor);
      await this.auditarMovimiento(tx, asentado, 'REVERSION', actor);
      const { claveIdempotencia: clave } = await tx.movimientoBilletera.findUniqueOrThrow({
        where: { id: movimientoId },
      });
      if (!asentado.nuevo) return;
      if (clave.startsWith('liquidacion:')) {
        await tx.liquidacion.update({
          where: { id: clave.slice('liquidacion:'.length) },
          data: { estado: EstadoLiquidacion.RECHAZADA, motivo },
        });
        return;
      }
      if (!/^deposito:.*:deposito$/.test(clave)) return;
      await tx.fondeo.updateMany({
        where: { clave: clave.split(':')[1] },
        data: { estado: EstadoFondeo.REVERTIDO, motivo },
      });
      const bono = await tx.movimientoBilletera.findUnique({
        where: { claveIdempotencia: clave.replace(/deposito$/, 'bonificacion') },
      });
      if (!bono) return;
      const otro = await this.libro.revertir(tx, asociadoId, bono.id, motivo, autor);
      await this.auditarMovimiento(tx, otro, 'REVERSION', actor);
    });
  }

  // ----------------------------------------------------------------
  // Internos
  // ----------------------------------------------------------------

  /** Varias lecturas de un mismo instante: el saldo y su desglose no discrepan. */
  private enFoto<T>(leer: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(leer, {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  private async leer(tx: Tx, asociadoId: string, periodo: PeriodoCuenta): Promise<CuentaDto> {
    const cuenta = await tx.cuentaAsociado.findUnique({ where: { asociadoId } });
    if (!cuenta) throw new NotFoundException('Asociado no encontrado');
    const limites = limitesDelPeriodo(periodo);
    const grupos = await this.agrupar(tx, asociadoId, limites);
    const desglose = desglosar(grupos);

    return {
      saldo: cuenta.saldoActual.toNumber(),
      limiteDeuda: cuenta.limiteDeuda.toNumber(),
      reservado: cuenta.reservado.toNumber(),
      porLiquidar: cuenta.porLiquidar.toNumber(),
      disponible: Prisma.Decimal.max(creditoDisponible(cuenta), 0).toNumber(),
      usoLimite: usoDelLimite(saldoComprometido(cuenta), cuenta.limiteDeuda),
      estado: cuenta.estadoCuenta,
      gananciaAcumulada: cuenta.gananciaAcumulada.toNumber(),
      periodo: {
        ganancias: desglose.ganancias.plus(desglose.bonificaciones).toNumber(),
        depositado: desglose.depositado.toNumber(),
        bonificaciones: desglose.bonificaciones.toNumber(),
        gananciasOperacion: desglose.ganancias.toNumber(),
        otrosAbonos: desglose.otrosAbonos.toNumber(),
        cargos: desglose.cargos.toNumber(),
        liquidaciones: desglose.liquidaciones.toNumber(),
      },
      categorias: await this.porCategoria(tx, asociadoId, grupos, limites),
    };
  }

  /** Lo que movio cada categoria (11.2): donde participa y donde tuvo algo. */
  private async porCategoria(
    tx: Tx,
    asociadoId: string,
    grupos: GrupoMovimientos[],
    { inicio, fin }: { inicio?: Date; fin?: Date },
  ): Promise<CategoriaCuentaDto[]> {
    const contar = (where: Prisma.OrdenAsociadoWhereInput) =>
      tx.ordenAsociado.groupBy({
        by: ['plataformaClave'],
        where: { asociadoId, ...where },
        _count: { _all: true },
      });
    const plataformas = await tx.categoriaPlataforma.findMany({
      orderBy: [{ orden: 'asc' }, { nombre: 'asc' }],
      include: { asociados: { where: { asociadoId, activo: true }, select: { activo: true } } },
    });
    // Lo pendiente es lo de ahora, sin importar el periodo.
    const pendientes = await contar({ estado: { in: SIN_CERRAR } });
    const completadas = await contar({
      estado: EstadoOrden.COMPLETADA,
      completadaEn: { gte: inicio, lt: fin },
    });
    const cuantas = (filas: typeof pendientes, clave: string | null): number =>
      filas.find((f) => f.plataformaClave === clave)?._count._all ?? 0;

    const renglon = (
      clave: string | null,
      nombre: string,
      cobraComision: boolean,
    ): CategoriaCuentaDto => {
      const t = totalizar(grupos.filter((g) => g.categoria === clave));
      const abiertas = cuantas(pendientes, clave);
      const cerradas = cuantas(completadas, clave);
      return {
        clave,
        nombre,
        ganancias: t.ganancias.toNumber(),
        cargos: t.cargos.toNumber(),
        abonos: t.abonos.toNumber(),
        comision: cobraComision ? t.comisiones.toNumber() : null,
        operaciones: abiertas + cerradas,
        pendientes: abiertas,
        completadas: cerradas,
      };
    };
    const conAlgo = (c: CategoriaCuentaDto): boolean =>
      c.operaciones > 0 || grupos.some((g) => g.categoria === c.clave);

    const filas = plataformas.flatMap((p) => {
      const fila = renglon(p.clave, p.nombre, p.modeloPorDefecto === VENTA_PROPIA);
      return p.asociados.length > 0 || conAlgo(fila) ? [fila] : [];
    });
    const general = renglon(null, 'Sin categoría', false);
    return conAlgo(general) ? [...filas, general] : filas;
  }

  /**
   * El libro sumado por categoria, tipo y etiqueta. Cada reversion se resta del
   * grupo de su original, en la fecha en que se hizo.
   */
  private async agrupar(
    tx: Tx,
    asociadoId: string,
    { inicio, fin }: { inicio?: Date; fin?: Date },
  ): Promise<GrupoMovimientos[]> {
    return tx.$queryRaw<GrupoMovimientos[]>`
      SELECT m."plataformaClave" AS "categoria",
             COALESCE(o."tipo", m."tipo") AS "tipo",
             COALESCE(o."etiqueta", m."etiqueta") AS "etiqueta",
             SUM(CASE WHEN o."id" IS NULL THEN m."monto" ELSE -m."monto" END) AS "monto"
      FROM "movimientos_billetera" m
      LEFT JOIN "movimientos_billetera" o ON o."id" = m."movimientoOrigenId"
      WHERE m."asociadoId" = ${asociadoId} AND m."estado" = 'CONFIRMADO'
        ${inicio ? Prisma.sql`AND m."fecha" >= ${inicio}` : Prisma.empty}
        ${fin ? Prisma.sql`AND m."fecha" < ${fin}` : Prisma.empty}
      GROUP BY 1, 2, 3`;
  }

  /** Un reintento no movio nada: tampoco deja otro renglon. */
  private async auditarMovimiento(
    tx: Tx,
    { movimiento: m, nuevo }: Asentado,
    accion: string,
    actor: UsuarioAutenticado,
  ): Promise<void> {
    if (!nuevo) return;
    const tipo = m.tipo === TipoMovimientoBilletera.CARGO ? 'Cargo' : 'Abono';
    const detalle = `${tipo} de $${m.monto.toFixed(2)} (mov. ${m.numero}): ${m.concepto}`;
    await this.auditar(tx, m.asociadoId, accion, detalle, actor);
  }

  private async auditar(
    tx: Tx,
    asociadoId: string,
    accion: string,
    detalle: string,
    actor: UsuarioAutenticado,
  ): Promise<void> {
    await auditar(tx, actor, { asociadoId, accion, detalle });
  }
}
