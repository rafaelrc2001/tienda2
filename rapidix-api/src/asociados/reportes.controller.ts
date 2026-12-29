import { Controller, Get, Header, Query, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiereSeccion } from '../auth/seccion.decorator';
import { AuditoriaAsociadosService, PaginaAuditoriaDto } from './auditoria.service';
import { FiltroAuditoriaDto, FiltroConciliacionDto, FiltroReporteDto } from './dto/asociados.dto';
import {
  ConciliacionDto,
  ReporteDto,
  ReportesAsociadosService,
} from './reportes-asociados.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Reportes, conciliaciones y auditoria (spec 05, 14.3, 14.4 y 16). */
@ApiTags('Administración · Centro de Asociados')
@ApiBearerAuth()
@Controller('admin/asociados')
@RequiereSeccion('asociados')
export class AdminReportesAsociadosController {
  constructor(
    private readonly reportes: ReportesAsociadosService,
    private readonly historial: AuditoriaAsociadosService,
  ) {}

  @Get('auditoria')
  auditoria(@Query() filtro: FiltroAuditoriaDto): Promise<PaginaAuditoriaDto> {
    return this.historial.pagina(filtro);
  }

  @Get('auditoria/excel')
  @Header('Content-Type', XLSX)
  @Header('Content-Disposition', 'attachment; filename="auditoria-asociados.xlsx"')
  async auditoriaEnExcel(@Query() filtro: FiltroAuditoriaDto): Promise<StreamableFile> {
    return new StreamableFile(await this.historial.excel(filtro));
  }

  @Get('reportes')
  reporte(@Query() filtro: FiltroReporteDto): Promise<ReporteDto> {
    return this.reportes.reporte(filtro);
  }

  @Get('reportes/excel')
  @Header('Content-Type', XLSX)
  @Header('Content-Disposition', 'attachment; filename="reporte-asociados.xlsx"')
  async reporteEnExcel(@Query() filtro: FiltroReporteDto): Promise<StreamableFile> {
    return new StreamableFile(await this.reportes.reporteEnExcel(filtro));
  }

  @Get('conciliacion')
  conciliacion(@Query() filtro: FiltroConciliacionDto): Promise<ConciliacionDto> {
    return this.reportes.conciliar(filtro);
  }

  /** Los depositos y pagos del periodo, para cotejarlos con el banco. */
  @Get('conciliacion/excel')
  @Header('Content-Type', XLSX)
  @Header('Content-Disposition', 'attachment; filename="depositos-y-pagos.xlsx"')
  async bancoEnExcel(@Query() filtro: FiltroConciliacionDto): Promise<StreamableFile> {
    return new StreamableFile(await this.reportes.bancoEnExcel(filtro));
  }
}
