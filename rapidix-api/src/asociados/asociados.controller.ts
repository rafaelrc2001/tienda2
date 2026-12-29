import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RespuestaSolicitarCodigo, TokenResponse } from '../auth/auth.service';
import { ROL_ASOCIADO, UsuarioAutenticado } from '../auth/jwt-payload';
import { PermiteAsociado } from '../auth/permite-asociado.decorator';
import { Public } from '../auth/public.decorator';
import { Roles } from '../auth/roles.decorator';
import { UsuarioActual } from '../auth/usuario-actual.decorator';
import {
  ExistenciaDelAsociadoDto,
  InventarioAsociadosService,
} from './inventario-asociados.service';
import { AsociadosService, CategoriaOfertaDto, PerfilAsociadoDto } from './asociados.service';
import {
  CoberturaDto,
  DatosAsociadoDto,
  ExistenciaDto,
  PagosAsociadoDto,
  SeleccionDto,
  SolicitarCodigoAsociadoDto,
  UbicacionAsociadoDto,
  VerificarCodigoAsociadoDto,
} from './dto/asociados.dto';

/** Acceso del asociado: su WhatsApp y un codigo, como el cliente. */
@ApiTags('Autenticación')
@Controller('auth/asociado')
export class AuthAsociadoController {
  constructor(private readonly asociados: AsociadosService) {}

  @Public()
  @Post('solicitar-codigo')
  @HttpCode(HttpStatus.OK)
  solicitar(@Body() dto: SolicitarCodigoAsociadoDto): Promise<RespuestaSolicitarCodigo> {
    return this.asociados.solicitarCodigo(dto.telefono);
  }

  @Public()
  @Post('verificar-codigo')
  @HttpCode(HttpStatus.OK)
  verificar(
    @Body() dto: VerificarCodigoAsociadoDto,
  ): Promise<TokenResponse & { esNuevo: boolean }> {
    return this.asociados.verificarCodigo(dto);
  }
}

/** Panel del asociado (spec 05, 2.B). Siempre sobre el `sub` del token. */
@ApiTags('Centro de Asociados')
@ApiBearerAuth()
@Controller('asociado')
@PermiteAsociado()
@Roles(ROL_ASOCIADO)
export class AsociadoController {
  constructor(
    private readonly asociados: AsociadosService,
    private readonly inventario: InventarioAsociadosService,
  ) {}

  @Get('inventario')
  existencias(@UsuarioActual() yo: UsuarioAutenticado): Promise<ExistenciaDelAsociadoDto[]> {
    return this.inventario.deAsociado(yo.sub);
  }

  /** 409 `EXISTENCIA_CAMBIO` si se movio mientras se escribia. */
  @Put('inventario/:productoId')
  fijarExistencia(
    @Param('productoId') productoId: string,
    @Body() dto: ExistenciaDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<ExistenciaDelAsociadoDto[]> {
    return this.inventario.fijar(yo.sub, productoId, dto, yo);
  }

  @Get('perfil')
  perfil(@UsuarioActual() yo: UsuarioAutenticado): Promise<PerfilAsociadoDto> {
    return this.asociados.perfil(yo.sub);
  }

  @Get('oferta')
  oferta(@UsuarioActual() yo: UsuarioAutenticado): Promise<CategoriaOfertaDto[]> {
    return this.asociados.oferta(yo.sub);
  }

  @Get('zonas')
  zonas() {
    return this.asociados.zonasActivas();
  }

  @Put('datos')
  datos(
    @Body() dto: DatosAsociadoDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.asociados.guardarDatos(yo.sub, dto, yo);
  }

  @Put('pagos')
  pagos(
    @Body() dto: PagosAsociadoDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.asociados.guardarPagos(yo.sub, dto, yo);
  }

  @Put('ubicacion')
  ubicacion(
    @Body() dto: UbicacionAsociadoDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.asociados.guardarUbicacion(yo.sub, dto, yo);
  }

  @Put('cobertura')
  cobertura(
    @Body() dto: CoberturaDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.asociados.guardarCobertura(yo.sub, dto, yo);
  }

  @Put('categorias/:clave')
  categoria(
    @Param('clave') clave: string,
    @Body() dto: SeleccionDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.asociados.elegirCategoria(yo.sub, clave, dto.activo, yo);
  }

  @Put('productos/:id')
  producto(
    @Param('id') id: string,
    @Body() dto: SeleccionDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.asociados.elegirProducto(yo.sub, id, dto.activo, yo);
  }

  /** 400 `REGISTRO_INCOMPLETO` con lo que falta. */
  @Post('solicitud')
  @HttpCode(HttpStatus.OK)
  enviar(@UsuarioActual() yo: UsuarioAutenticado): Promise<PerfilAsociadoDto> {
    return this.asociados.enviar(yo.sub, yo);
  }
}
