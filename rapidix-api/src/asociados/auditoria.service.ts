import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ROL_ASOCIADO } from '../auth/jwt-payload';
import { zonaDelNegocio } from '../ingresos/rango-de-fechas';
import { PrismaService } from '../prisma/prisma.service';
import { accionesDe, literal } from './auditoria';
import { FiltroAuditoriaDto } from './dto/asociados.dto';
import { enExcel } from './excel';
import { fechaLegible, rangoDelReporte } from './reportes';

export interface EventoAuditoriaDto {
  id: string;
  accion: string;
  detalle: string | null;
  actor: string;
  rol: string;
  creadoEn: string;
}

export interface EventoCentroDto extends EventoAuditoriaDto {
  /** Null: es del centro y no de un asociado. */
  asociado: string | null;
}

export interface PaginaAuditoriaDto {
  desde: string;
  hasta: string;
  eventos: EventoCentroDto[];
  /** Va en `antesDe` para pedir los siguientes; null si ya no hay. */
  siguiente: number | null;
}

const CON_ASOCIADO = {
  asociado: { select: { nombreProveedor: true, nombreCompleto: true, telefono: true } },
} satisfies Prisma.AuditoriaAsociadoInclude;
type Fila = Prisma.AuditoriaAsociadoGetPayload<{ include: typeof CON_ASOCIADO }>;

const POR_PAGINA = 50;
/** Un `.xlsx` mas largo no se lee: se acorta el periodo. */
const EN_EXCEL = 20_000;

/** Quien cambio que y cuando, en todo el centro (spec 05, 16). Solo lee. */
@Injectable()
export class AuditoriaAsociadosService {
  constructor(private readonly prisma: PrismaService) {}

  /** Lo ultimo de un asociado, para su ficha. */
  async deAsociado(asociadoId: string): Promise<EventoAuditoriaDto[]> {
    const filas = await this.prisma.auditoriaAsociado.findMany({
      where: { asociadoId },
      include: CON_ASOCIADO,
      orderBy: { numero: 'desc' },
      take: 100,
    });
    return filas.map((f) => {
      const { asociado: _asociado, ...evento } = AuditoriaAsociadosService.aDto(f);
      return evento;
    });
  }

  async pagina(filtro: FiltroAuditoriaDto): Promise<PaginaAuditoriaDto> {
    const { desde, hasta, where } = AuditoriaAsociadosService.donde(filtro);
    const filas = await this.prisma.auditoriaAsociado.findMany({
      where: { ...where, numero: { lt: filtro.antesDe } },
      include: CON_ASOCIADO,
      orderBy: { numero: 'desc' },
      take: POR_PAGINA + 1,
    });
    const pagina = filas.slice(0, POR_PAGINA);
    return {
      desde,
      hasta,
      eventos: pagina.map((f) => AuditoriaAsociadosService.aDto(f)),
      siguiente: filas.length > POR_PAGINA ? pagina[POR_PAGINA - 1].numero : null,
    };
  }

  async excel(filtro: FiltroAuditoriaDto): Promise<Buffer> {
    const { desde, hasta, where } = AuditoriaAsociadosService.donde(filtro);
    const filas = await this.prisma.auditoriaAsociado.findMany({
      where,
      include: CON_ASOCIADO,
      orderBy: { numero: 'desc' },
      take: EN_EXCEL + 1,
    });
    const hora = new Intl.DateTimeFormat('es-MX', {
      timeZone: zonaDelNegocio(),
      dateStyle: 'short',
      timeStyle: 'medium',
    });
    const de = [`Del ${fechaLegible(desde)} al ${fechaLegible(hasta)}`];
    if (filas.length > EN_EXCEL) {
      de.push(`Solo los ${EN_EXCEL} cambios más recientes: elige un periodo más corto.`);
    }
    return enExcel('Auditoría', de, {
      columnas: ['Número', 'Fecha', 'Asociado', 'Cambio', 'Quién', 'Rol'].map((titulo) => ({
        titulo,
        formato: titulo === 'Número' ? ('numero' as const) : ('texto' as const),
      })),
      filas: filas.slice(0, EN_EXCEL).map((f) => {
        const e = AuditoriaAsociadosService.aDto(f);
        return [
          f.numero,
          hora.format(f.creadoEn),
          e.asociado ?? 'Centro de Asociados',
          e.detalle ?? e.accion,
          e.actor,
          e.rol,
        ];
      }),
      total: null,
    });
  }

  private static donde(filtro: FiltroAuditoriaDto): {
    desde: string;
    hasta: string;
    where: Prisma.AuditoriaAsociadoWhereInput;
  } {
    const { desde, hasta, inicio, fin } = rangoDelReporte(filtro.desde, filtro.hasta);
    const contiene = {
      contains: filtro.buscar && literal(filtro.buscar),
      mode: 'insensitive' as const,
    };
    return {
      desde,
      hasta,
      where: {
        creadoEn: { gte: inicio, lt: fin },
        asociadoId: filtro.asociadoId,
        ...(filtro.quien && {
          actorRol: filtro.quien === 'asociado' ? ROL_ASOCIADO : { not: ROL_ASOCIADO },
        }),
        AND: [
          filtro.grupo ? accionesDe(filtro.grupo) : {},
          filtro.buscar ? { OR: [{ detalle: contiene }, { actorNombre: contiene }] } : {},
        ],
      },
    };
  }

  private static aDto(f: Fila): EventoCentroDto {
    const a = f.asociado;
    return {
      id: f.id,
      accion: f.accion,
      detalle: f.detalle,
      actor: f.actorNombre,
      rol: f.actorRol,
      creadoEn: f.creadoEn.toISOString(),
      asociado: a && (a.nombreProveedor ?? a.nombreCompleto ?? a.telefono),
    };
  }
}
