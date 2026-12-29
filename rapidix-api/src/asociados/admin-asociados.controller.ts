import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiereSeccion } from '../auth/seccion.decorator';
import { UsuarioActual } from '../auth/usuario-actual.decorator';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { AdminAsociadosService } from './admin-asociados.service';
import {
  ExistenciaDelAsociadoDto,
  InventarioAsociadosService,
} from './inventario-asociados.service';
import { AuditoriaAsociadosService, EventoAuditoriaDto } from './auditoria.service';
import { AsociadosService, PerfilAsociadoDto } from './asociados.service';
import {
  ActualizarZonaDto,
  AltaAsociadoDto,
  CambiarEstadoDto,
  CoberturaDto,
  DatosAsociadoDto,
  ExistenciaDto,
  PagosAsociadoDto,
  ReglasAsociadosDto,
  ResolverDto,
  UbicacionAsociadoDto,
  ZonaDto,
} from './dto/asociados.dto';

/** Centro de Asociados -> asociados, zonas y reglas (spec 05, 14.1). */
@ApiTags('Administración · Centro de Asociados')
@ApiBearerAuth()
@Controller('admin/asociados')
@RequiereSeccion('asociados')
export class AdminAsociadosController {
  constructor(
    private readonly admin: AdminAsociadosService,
    private readonly asociados: AsociadosService,
    private readonly inventario: InventarioAsociadosService,
    private readonly historial: AuditoriaAsociadosService,
  ) {}

  /** Inventario general: lo publicable de todos los asociados, por producto. */
  @Get('inventario')
  inventarioGeneral() {
    return this.inventario.general();
  }

  @Get('registros/:id/inventario')
  existencias(@Param('id') id: string): Promise<ExistenciaDelAsociadoDto[]> {
    return this.inventario.deAsociado(id);
  }

  @Put('registros/:id/inventario/:productoId')
  fijarExistencia(
    @Param('id') id: string,
    @Param('productoId') productoId: string,
    @Body() dto: ExistenciaDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<ExistenciaDelAsociadoDto[]> {
    return this.inventario.fijar(id, productoId, dto, yo);
  }

  @Get('registros')
  listar() {
    return this.admin.listar();
  }

  /** 409 `ASOCIADO_DUPLICADO` si el WhatsApp ya esta registrado. */
  @Post('registros')
  crear(
    @Body() dto: AltaAsociadoDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.admin.crear(dto, yo);
  }

  @Get('registros/:id')
  detalle(@Param('id') id: string): Promise<PerfilAsociadoDto> {
    return this.asociados.perfil(id);
  }

  @Get('registros/:id/auditoria')
  auditoria(@Param('id') id: string): Promise<EventoAuditoriaDto[]> {
    return this.historial.deAsociado(id);
  }

  @Put('registros/:id/datos')
  datos(
    @Param('id') id: string,
    @Body() dto: DatosAsociadoDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.asociados.guardarDatos(id, dto, yo);
  }

  @Put('registros/:id/pagos')
  pagos(
    @Param('id') id: string,
    @Body() dto: PagosAsociadoDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.asociados.guardarPagos(id, dto, yo);
  }

  @Put('registros/:id/cobertura')
  definirCobertura(
    @Param('id') id: string,
    @Body() dto: CoberturaDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.asociados.guardarCobertura(id, dto, yo);
  }

  @Put('registros/:id/ubicacion')
  ubicacion(
    @Param('id') id: string,
    @Body() dto: UbicacionAsociadoDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.asociados.guardarUbicacion(id, dto, yo);
  }

  @Post('registros/:id/estado')
  @HttpCode(HttpStatus.OK)
  estado(
    @Param('id') id: string,
    @Body() dto: CambiarEstadoDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.admin.cambiarEstado(id, dto, yo);
  }

  @Patch('registros/:id/productos/:productoId')
  producto(
    @Param('id') id: string,
    @Param('productoId') productoId: string,
    @Body() dto: ResolverDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.admin.resolverProducto(id, productoId, dto, yo);
  }

  @Patch('registros/:id/categorias/:clave')
  categoria(
    @Param('id') id: string,
    @Param('clave') clave: string,
    @Body() dto: ResolverDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.admin.resolverCategoria(id, clave, dto, yo);
  }

  @Patch('registros/:id/coberturas/:coberturaId')
  cobertura(
    @Param('id') id: string,
    @Param('coberturaId') coberturaId: string,
    @Body() dto: ResolverDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.admin.resolverCobertura(id, coberturaId, dto, yo);
  }

  @Get('productos/:id/asociados')
  queOfrecen(@Param('id') id: string) {
    return this.admin.queOfrecen(id);
  }

  @Get('zonas')
  zonas() {
    return this.admin.zonas();
  }

  @Post('zonas')
  crearZona(@Body() dto: ZonaDto, @UsuarioActual() yo: UsuarioAutenticado) {
    return this.admin.crearZona(dto, yo);
  }

  @Patch('zonas/:id')
  activarZona(
    @Param('id') id: string,
    @Body() dto: ActualizarZonaDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ) {
    return this.admin.activarZona(id, dto.activa, yo);
  }

  @Get('reglas')
  reglas(): Promise<ReglasAsociadosDto> {
    return this.admin.reglas();
  }

  @Put('reglas')
  guardarReglas(
    @Body() dto: ReglasAsociadosDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<ReglasAsociadosDto> {
    return this.admin.guardarReglas(dto, yo);
  }
}
