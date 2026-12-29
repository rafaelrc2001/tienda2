import { BadRequestException, Injectable } from '@nestjs/common';
import { EstadoAsociado, EstadoFondeo, EstadoLiquidacion, Prisma } from '@prisma/client';
import { RangoDeFechas, zonaDelNegocio } from '../ingresos/rango-de-fechas';
import { PrismaService } from '../prisma/prisma.service';
import {
  Comparado,
  Concepto,
  problemaDeImporte,
  problemaDeOperacion,
  Renglon,
  resumir,
} from './conciliacion';
import { saldoComprometido, usoDelLimite } from './cuenta';
import { FiltroConciliacionDto, FiltroReporteDto } from './dto/asociados.dto';
import { enExcel } from './excel';
import { InventarioAsociadosService } from './inventario-asociados.service';
import { MotorFinancieroService } from './motor-financiero.service';
import {
  Agrupar,
  AGRUPACIONES,
  CuentaEnReporte,
  Existencia,
  fechaLegible,
  FilaDePedidos,
  GrupoDeReporte,
  rangoDelReporte,
  Reporte,
  Tabla,
  tablaDeBanco,
  tablaDeDeuda,
  tablaDeDinero,
  tablaDeInventario,
  tablaDePedidos,
  TITULO_DE,
  vaPorMes,
} from './reportes';
import { revisarCuentas } from './revision-cuentas';

type Tx = Prisma.TransactionClient;

export interface ReporteDto extends Tabla {
  /** Null en lo que es de este momento y no de un periodo. */
  desde: string | null;
  hasta: string | null;
}

export interface DiferenciaDto {
  concepto: Concepto;
  asociado: string;
  referencia: string;
  problema: string;
  esperado: number;
  enLibro: number;
}

export interface ConciliacionDto {
  desde: string;
  hasta: string;
  renglones: (Omit<Renglon, 'esperado' | 'enLibro'> & { esperado: number; enLibro: number })[];
  diferencias: DiferenciaDto[];
  banco: Tabla;
}

const TITULOS: Record<Reporte, string> = {
  [Reporte.DINERO]: 'Dinero',
  [Reporte.PEDIDOS]: 'Pedidos',
  [Reporte.INVENTARIO]: 'Inventario',
  [Reporte.DEUDA]: 'Deuda y exposición',
};

const NOMBRE = { id: true, nombreProveedor: true, nombreCompleto: true, telefono: true };
const nombreDe = (a: {
  nombreProveedor: string | null;
  nombreCompleto: string | null;
  telefono: string;
}): string => a.nombreProveedor ?? a.nombreCompleto ?? a.telefono;

const NOMBRE_SQL = Prisma.sql`COALESCE(a."nombreProveedor", a."nombreCompleto", a."telefono")`;

const POR_TANDA = 500;
/** Las que caben en pantalla; `renglones` dice cuantas son en total. */
const DIFERENCIAS_VISIBLES = 200;

/**
 * Reportes y conciliaciones (spec 05, 14.3 y 14.4). Solo lee: lo que no cuadra
 * se corrige desde la cuenta del asociado, con su movimiento.
 */
@Injectable()
export class ReportesAsociadosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventario: InventarioAsociadosService,
    private readonly motor: MotorFinancieroService,
  ) {}

  // ----------------------------------------------------------------
  // Reportes
  // ----------------------------------------------------------------

  async reporte(filtro: FiltroReporteDto): Promise<ReporteDto> {
    const permitidas = AGRUPACIONES[filtro.reporte];
    const agrupar = filtro.agrupar ?? permitidas[0];
    if (!permitidas.includes(agrupar)) {
      throw new BadRequestException('Ese reporte no se puede ver así.');
    }
    if (filtro.reporte === Reporte.INVENTARIO || filtro.reporte === Reporte.DEUDA) {
      const tabla =
        filtro.reporte === Reporte.DEUDA
          ? await this.deuda(filtro)
          : await this.existencias(agrupar, filtro);
      return { ...tabla, desde: null, hasta: null };
    }
    const rango = rangoDelReporte(filtro.desde, filtro.hasta);
    const tabla =
      filtro.reporte === Reporte.DINERO
        ? await this.dinero(agrupar, filtro, rango)
        : await this.pedidos(agrupar, filtro, rango);
    return { ...tabla, desde: rango.desde, hasta: rango.hasta };
  }

  async reporteEnExcel(filtro: FiltroReporteDto): Promise<Buffer> {
    const r = await this.reporte(filtro);
    const de = [
      r.desde && r.hasta
        ? `Del ${fechaLegible(r.desde)} al ${fechaLegible(r.hasta)}`
        : 'Al momento de descargarlo',
    ];
    if (filtro.asociadoId) {
      const a = await this.prisma.asociado.findUnique({
        where: { id: filtro.asociadoId },
        select: NOMBRE,
      });
      de.push(`${TITULO_DE[Agrupar.ASOCIADO]}: ${a ? nombreDe(a) : '—'}`);
    }
    if (filtro.categoria && filtro.reporte !== Reporte.DEUDA) {
      const c = await this.prisma.categoriaPlataforma.findUnique({
        where: { clave: filtro.categoria },
      });
      de.push(`${TITULO_DE[Agrupar.CATEGORIA]}: ${c?.nombre ?? '—'}`);
    }
    return enExcel(TITULOS[filtro.reporte], de, r);
  }

  /** Cada reversion se resta de lo que corrige, en la fecha en que se hizo. */
  private async dinero(
    agrupar: Agrupar,
    filtro: FiltroReporteDto,
    rango: RangoDeFechas,
  ): Promise<Tabla> {
    const dimension = {
      [Agrupar.ASOCIADO]: Prisma.sql`m."asociadoId" AS "clave", ${NOMBRE_SQL} AS "nombre"`,
      [Agrupar.CATEGORIA]: Prisma.sql`m."plataformaClave" AS "clave", c."nombre" AS "nombre"`,
      [Agrupar.PRODUCTO]: Prisma.sql`m."productoId" AS "clave", p."nombre" AS "nombre"`,
      [Agrupar.PERIODO]: this.porFecha(Prisma.sql`m."fecha"`, rango),
      [Agrupar.TIPO]: Prisma.sql`NULL AS "clave", NULL AS "nombre"`,
    }[agrupar];
    const grupos = await this.prisma.$queryRaw<GrupoDeReporte[]>`
      SELECT "clave", "nombre", "tipo", "etiqueta",
             COUNT(*)::int AS "cuantos", SUM("monto") AS "monto"
      FROM (
        SELECT ${dimension},
               COALESCE(o."tipo", m."tipo") AS "tipo",
               COALESCE(o."etiqueta", m."etiqueta") AS "etiqueta",
               CASE WHEN o."id" IS NULL THEN m."monto" ELSE -m."monto" END AS "monto"
        FROM "movimientos_billetera" m
        JOIN "asociados" a ON a."id" = m."asociadoId"
        LEFT JOIN "movimientos_billetera" o ON o."id" = m."movimientoOrigenId"
        LEFT JOIN "categorias_plataforma" c ON c."clave" = m."plataformaClave"
        LEFT JOIN "productos" p ON p."id" = m."productoId"
        WHERE m."estado" = 'CONFIRMADO' AND m."fecha" >= ${rango.inicio} AND m."fecha" < ${rango.fin}
          ${filtro.asociadoId ? Prisma.sql`AND m."asociadoId" = ${filtro.asociadoId}` : Prisma.empty}
          ${filtro.categoria ? Prisma.sql`AND m."plataformaClave" = ${filtro.categoria}` : Prisma.empty}
      ) sueltos
      GROUP BY 1, 2, 3, 4`;
    return tablaDeDinero(agrupar, grupos);
  }

  /**
   * Completados y cancelados. La cancelacion no guarda su hora aparte: una orden
   * cancelada ya no cambia, asi que es la de su ultimo cambio.
   */
  private async pedidos(
    agrupar: Agrupar,
    filtro: FiltroReporteDto,
    rango: RangoDeFechas,
  ): Promise<Tabla> {
    const cuando = Prisma.sql`COALESCE(o."completadaEn", o."actualizadoEn")`;
    const dimension = {
      [Agrupar.ASOCIADO]: Prisma.sql`o."asociadoId" AS "clave", ${NOMBRE_SQL} AS "nombre"`,
      [Agrupar.CATEGORIA]: Prisma.sql`o."plataformaClave" AS "clave", c."nombre" AS "nombre"`,
      [Agrupar.PRODUCTO]: Prisma.sql`l."productoId" AS "clave", p."nombre" AS "nombre"`,
      [Agrupar.PERIODO]: this.porFecha(cuando, rango),
      [Agrupar.TIPO]: Prisma.empty,
    }[agrupar];
    const filas = await this.prisma.$queryRaw<(FilaDePedidos & { esTotal: number })[]>`
      SELECT "clave", "nombre", GROUPING("clave") AS "esTotal",
             COUNT(DISTINCT "id") FILTER (WHERE "estado" = 'COMPLETADA')::int AS "completados",
             COUNT(DISTINCT "id") FILTER (WHERE "estado" = 'CANCELADA')::int AS "cancelados",
             COALESCE(SUM("importe") FILTER (WHERE "estado" = 'COMPLETADA'), 0) AS "importe"
      FROM (
        SELECT ${dimension}, o."id", o."estado",
               ROUND(l."precioUnitario" * l."cantidad", 2) AS "importe"
        FROM "ordenes_asociados" o
        JOIN "ordenes_asociados_lineas" l ON l."ordenId" = o."id"
        JOIN "productos" p ON p."id" = l."productoId"
        JOIN "categorias_plataforma" c ON c."clave" = o."plataformaClave"
        LEFT JOIN "asociados" a ON a."id" = o."asociadoId"
        WHERE o."estado" IN ('COMPLETADA', 'CANCELADA')
          AND ${cuando} >= ${rango.inicio} AND ${cuando} < ${rango.fin}
          ${filtro.asociadoId ? Prisma.sql`AND o."asociadoId" = ${filtro.asociadoId}` : Prisma.empty}
          ${filtro.categoria ? Prisma.sql`AND o."plataformaClave" = ${filtro.categoria}` : Prisma.empty}
      ) sueltos
      GROUP BY GROUPING SETS (("clave", "nombre"), ())`;
    const total = filas.find((f) => f.esTotal === 1)!;
    return tablaDePedidos(
      agrupar,
      filas.filter((f) => f !== total),
      total,
    );
  }

  /** El mismo inventario general de la pestana «Inventario» (6). */
  private async existencias(agrupar: Agrupar, filtro: FiltroReporteDto): Promise<Tabla> {
    const general = await this.inventario.general();
    return tablaDeInventario(
      agrupar,
      general
        .filter((p) => !filtro.categoria || p.categoriaClave === filtro.categoria)
        .flatMap((p) =>
          p.asociados
            .filter((a) => !filtro.asociadoId || a.id === filtro.asociadoId)
            .map(({ id, nombre, total, reservado }): Existencia => {
              const de = {
                [Agrupar.ASOCIADO]: { clave: id, nombre },
                [Agrupar.CATEGORIA]: { clave: p.categoriaClave, nombre: p.categoria },
              };
              const quien = agrupar === Agrupar.ASOCIADO || agrupar === Agrupar.CATEGORIA;
              return {
                ...(quien ? de[agrupar] : { clave: p.productoId, nombre: p.nombre }),
                total,
                reservado,
              };
            }),
        ),
    );
  }

  /** Quien opera hoy, y quien ya no pero sigue con saldo. */
  private async deuda(filtro: FiltroReporteDto): Promise<Tabla> {
    const cuentas = await this.prisma.cuentaAsociado.findMany({
      where: {
        asociadoId: filtro.asociadoId,
        OR: [
          { asociado: { estado: { in: [EstadoAsociado.ACTIVO, EstadoAsociado.SUSPENDIDO] } } },
          { saldoActual: { not: 0 } },
        ],
      },
      include: { asociado: { select: NOMBRE } },
    });
    return tablaDeDeuda(
      cuentas.map((c): CuentaEnReporte => ({
        ...c,
        nombre: nombreDe(c.asociado),
        uso: usoDelLimite(saldoComprometido(c), c.limiteDeuda),
      })),
    );
  }

  private porFecha(columna: Prisma.Sql, rango: RangoDeFechas): Prisma.Sql {
    const forma = vaPorMes(rango) ? 'YYYY-MM' : 'YYYY-MM-DD';
    // Las fechas se guardan en UTC y sin zona; el dia es el del negocio.
    return Prisma.sql`
      to_char(${columna} AT TIME ZONE 'UTC' AT TIME ZONE ${zonaDelNegocio()}, ${forma}) AS "clave",
      NULL AS "nombre"`;
  }

  // ----------------------------------------------------------------
  // Conciliacion
  // ----------------------------------------------------------------

  /**
   * Depositos, operaciones y liquidaciones del periodo, cada uno contra sus
   * movimientos; y todas las cuentas contra su libro, a hoy.
   */
  async conciliar(filtro: FiltroConciliacionDto): Promise<ConciliacionDto> {
    const rango = rangoDelReporte(filtro.desde, filtro.hasta);
    // De un mismo instante: lo que se este moviendo no sale como diferencia.
    return this.prisma.$transaction(
      async (tx) => {
        const comparados = [
          ...(await this.depositos(tx, rango)),
          ...(await this.operaciones(tx, rango)),
          ...(await this.liquidaciones(tx, rango)),
          ...(await revisarCuentas(tx)),
        ];
        const malos = comparados.flatMap(({ problema, ...c }) =>
          problema === null ? [] : [{ ...c, problema }],
        );
        const visibles = malos.slice(0, DIFERENCIAS_VISIBLES);
        const nombres = new Map(
          (
            await tx.asociado.findMany({
              where: { id: { in: visibles.map((d) => d.asociadoId) } },
              select: NOMBRE,
            })
          ).map((a) => [a.id, nombreDe(a)]),
        );
        return {
          desde: rango.desde,
          hasta: rango.hasta,
          renglones: resumir(comparados).map((r) => ({
            ...r,
            esperado: r.esperado.toNumber(),
            enLibro: r.enLibro.toNumber(),
          })),
          diferencias: visibles.map(({ asociadoId, ...d }) => ({
            ...d,
            asociado: nombres.get(asociadoId) ?? '—',
            esperado: d.esperado.toNumber(),
            enLibro: d.enLibro.toNumber(),
          })),
          banco: await this.banco(tx, rango),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 },
    );
  }

  async bancoEnExcel(filtro: FiltroConciliacionDto): Promise<Buffer> {
    const rango = rangoDelReporte(filtro.desde, filtro.hasta);
    return enExcel(
      'Depósitos y pagos',
      [`Del ${fechaLegible(rango.desde)} al ${fechaLegible(rango.hasta)}`],
      await this.banco(this.prisma, rango),
    );
  }

  /** Lo revertido no llego al banco o regreso: no se busca. */
  private async banco(tx: Tx, { inicio, fin }: RangoDeFechas): Promise<Tabla> {
    const movimientos = await tx.movimientoBilletera.findMany({
      where: {
        etiqueta: { in: ['FONDEO', 'LIQUIDACION'] },
        movimientoOrigenId: null,
        reversion: null,
        fecha: { gte: inicio, lt: fin },
      },
      include: { asociado: { select: NOMBRE } },
      orderBy: { numero: 'asc' },
    });
    return tablaDeBanco(movimientos.map((m) => ({ ...m, asociado: nombreDe(m.asociado) })));
  }

  /**
   * Un deposito validado tiene su abono y uno corregido no tiene nada, tampoco
   * su bonificacion. Se busca por los dos lados: tambien el abono sin deposito.
   */
  private async depositos(tx: Tx, { inicio, fin }: RangoDeFechas): Promise<Comparado[]> {
    const filas = await tx.$queryRaw<
      {
        asociadoId: string;
        referencia: string | null;
        validado: boolean;
        monto: Prisma.Decimal | null;
        enLibro: Prisma.Decimal;
        bono: Prisma.Decimal;
      }[]
    >`
      WITH libro AS (
        SELECT split_part(m."claveIdempotencia", ':', 2) AS "clave", m."asociadoId", m."referencia",
               m."etiqueta", m."fecha",
               CASE WHEN r."id" IS NULL THEN m."monto" ELSE 0 END AS "vivo"
        FROM "movimientos_billetera" m
        LEFT JOIN "movimientos_billetera" r ON r."movimientoOrigenId" = m."id"
        WHERE m."movimientoOrigenId" IS NULL AND m."claveIdempotencia" LIKE 'deposito:%'
      )
      SELECT COALESCE(f."asociadoId", d."asociadoId") AS "asociadoId",
             COALESCE(f."referencia", d."referencia") AS "referencia",
             COALESCE(f."estado" = ${EstadoFondeo.VALIDADO}::"EstadoFondeo", false) AS "validado",
             f."monto",
             COALESCE(d."vivo", 0) AS "enLibro",
             COALESCE(b."vivo", 0) AS "bono"
      FROM "fondeos" f
      FULL JOIN (SELECT * FROM libro WHERE "etiqueta" = 'FONDEO') d
        ON d."clave" = f."clave" AND d."asociadoId" = f."asociadoId"
      LEFT JOIN (SELECT * FROM libro WHERE "etiqueta" = 'BONIFICACION') b
        ON b."clave" = COALESCE(f."clave", d."clave")
      WHERE (f."resueltoEn" >= ${inicio} AND f."resueltoEn" < ${fin})
         OR (d."fecha" >= ${inicio} AND d."fecha" < ${fin})
      ORDER BY COALESCE(d."fecha", f."resueltoEn")`;
    return filas.map((f) => {
      const esperado = f.validado && f.monto ? f.monto : new Prisma.Decimal(0);
      const huerfana = esperado.isZero() && f.enLibro.isZero() && !f.bono.isZero();
      return {
        concepto: 'depositos',
        asociadoId: f.asociadoId,
        referencia: f.referencia ?? '—',
        esperado,
        enLibro: f.enLibro,
        problema: huerfana
          ? 'Quedó la bonificación de un depósito que no cuenta'
          : problemaDeImporte(esperado, f.enLibro),
      };
    });
  }

  /** Los pagos restan: van en negativo por los dos lados. */
  private async liquidaciones(tx: Tx, { inicio, fin }: RangoDeFechas): Promise<Comparado[]> {
    const filas = await tx.$queryRaw<
      {
        asociadoId: string;
        folio: string | null;
        pagada: boolean;
        monto: Prisma.Decimal | null;
        enLibro: Prisma.Decimal;
      }[]
    >`
      SELECT COALESCE(l."asociadoId", m."asociadoId") AS "asociadoId",
             COALESCE(l."folio", m."referencia") AS "folio",
             COALESCE(l."estado" = ${EstadoLiquidacion.PAGADA}::"EstadoLiquidacion", false) AS "pagada",
             l."monto",
             CASE WHEN r."id" IS NULL THEN COALESCE(m."monto", 0) ELSE 0 END AS "enLibro"
      FROM "liquidaciones" l
      FULL JOIN (
        SELECT * FROM "movimientos_billetera"
        WHERE "etiqueta" = 'LIQUIDACION' AND "movimientoOrigenId" IS NULL
      ) m ON m."claveIdempotencia" = 'liquidacion:' || l."id" AND m."asociadoId" = l."asociadoId"
      LEFT JOIN "movimientos_billetera" r ON r."movimientoOrigenId" = m."id"
      WHERE (l."pagadaEn" >= ${inicio} AND l."pagadaEn" < ${fin})
         OR (m."fecha" >= ${inicio} AND m."fecha" < ${fin})
      ORDER BY COALESCE(m."fecha", l."pagadaEn")`;
    return filas.map((f) => {
      const esperado = f.pagada && f.monto ? f.monto : new Prisma.Decimal(0);
      return {
        concepto: 'liquidaciones',
        asociadoId: f.asociadoId,
        referencia: f.folio ?? '—',
        esperado: esperado.negated(),
        enLibro: f.enLibro.negated(),
        problema: problemaDeImporte(esperado, f.enLibro),
      };
    });
  }

  private async operaciones(tx: Tx, { inicio, fin }: RangoDeFechas): Promise<Comparado[]> {
    const dentro = { gte: inicio, lt: fin };
    const comparados: Comparado[] = [];
    let desde: string | undefined;
    for (;;) {
      const tanda = await this.motor.paraConciliar(
        tx,
        { OR: [{ completadaEn: dentro }, { movimientos: { some: { fecha: dentro } } }] },
        POR_TANDA,
        desde,
      );
      for (const o of tanda) {
        const neto = (m: Map<string, Prisma.Decimal>): Prisma.Decimal =>
          [...m.values()].reduce((s, x) => s.plus(x), new Prisma.Decimal(0));
        comparados.push({
          concepto: 'operaciones',
          asociadoId: o.asociadoId,
          referencia: o.folio,
          esperado: neto(o.esperados),
          enLibro: neto(o.enLibro),
          problema: problemaDeOperacion(o.esperados, o.enLibro),
        });
      }
      if (tanda.length < POR_TANDA) return comparados;
      desde = tanda[tanda.length - 1].id;
    }
  }
}
