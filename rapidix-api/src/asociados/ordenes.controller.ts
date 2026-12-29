import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ROL_ASOCIADO, UsuarioAutenticado } from '../auth/jwt-payload';
import { PermiteAsociado } from '../auth/permite-asociado.decorator';
import { Roles } from '../auth/roles.decorator';
import { RequiereSeccion } from '../auth/seccion.decorator';
import { UsuarioActual } from '../auth/usuario-actual.decorator';
import {
  AsignarOrdenDto,
  DisponibilidadDto,
  MotivoOrdenDto,
  OperacionDto,
  OrdenManualDto,
  ReversionDto,
  ValidarOrdenDto,
} from './dto/asociados.dto';
import {
  FiltroOrdenes,
  OrdenDetalleDto,
  OrdenesAsociadosService,
  PanelOperacionesDto,
} from './ordenes-asociados.service';

/** Panel de operaciones del asociado (spec 05, 7). Cada accion devuelve el panel. */
@ApiTags('Centro de Asociados')
@ApiBearerAuth()
@Controller('asociado/ordenes')
@PermiteAsociado()
@Roles(ROL_ASOCIADO)
export class OrdenesAsociadoController {
  constructor(private readonly ordenes: OrdenesAsociadosService) {}

  @Get()
  panel(@UsuarioActual() yo: UsuarioAutenticado): Promise<PanelOperacionesDto> {
    return this.ordenes.panel(yo.sub);
  }

  @Put('disponibilidad')
  disponibilidad(
    @Body() dto: DisponibilidadDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PanelOperacionesDto> {
    return this.ordenes.guardarDisponibilidad(yo.sub, dto, yo);
  }

  /** Recarga o pago de servicio. 409 `SALDO_INSUFICIENTE` u `OPERACION_DUPLICADA`. */
  @Post('operaciones')
  @HttpCode(HttpStatus.OK)
  operar(
    @Body() dto: OperacionDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PanelOperacionesDto> {
    return this.ordenes.operar(dto, yo);
  }

  /** 409 `ORDEN_NO_DISPONIBLE` si otro la tomo antes; `NO_ELEGIBLE` si ya no puede. */
  @Post(':id/aceptar')
  @HttpCode(HttpStatus.OK)
  aceptar(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PanelOperacionesDto> {
    return this.ordenes.aceptar(id, yo);
  }

  @Post(':id/rechazar')
  @HttpCode(HttpStatus.OK)
  rechazar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MotivoOrdenDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PanelOperacionesDto> {
    return this.ordenes.rechazar(id, dto.motivo, yo);
  }

  @Post(':id/iniciar')
  @HttpCode(HttpStatus.OK)
  iniciar(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PanelOperacionesDto> {
    return this.ordenes.iniciar(id, yo);
  }

  /** 409 `PAGO_NO_CUBIERTO` si la transferencia no se ha confirmado. */
  @Post(':id/completar')
  @HttpCode(HttpStatus.OK)
  completar(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PanelOperacionesDto> {
    return this.ordenes.completar(id, yo);
  }

  @Post(':id/devolver')
  @HttpCode(HttpStatus.OK)
  devolver(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MotivoOrdenDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<PanelOperacionesDto> {
    return this.ordenes.devolver(id, dto.motivo, yo);
  }
}

/** Centro de Asociados -> Pedidos: supervision y captura (spec 05, 7 y 14). */
@ApiTags('Administración · Centro de Asociados')
@ApiBearerAuth()
@Controller('admin/asociados/ordenes')
@RequiereSeccion('asociados')
export class AdminOrdenesController {
  constructor(private readonly ordenes: OrdenesAsociadosService) {}

  @Get()
  listar(
    @Query('filtro', new ParseEnumPipe(FiltroOrdenes, { optional: true }))
    filtro: FiltroOrdenes = FiltroOrdenes.POR_ATENDER,
  ) {
    return this.ordenes.listar(filtro);
  }

  /** Antes que `:id`, o se leeria como una orden. */
  @Get('productos')
  productos() {
    return this.ordenes.productosManuales();
  }

  @Post()
  crear(
    @Body() dto: OrdenManualDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.ordenes.crear(dto, yo);
  }

  @Get(':id')
  detalle(@Param('id', ParseUUIDPipe) id: string): Promise<OrdenDetalleDto> {
    return this.ordenes.detalle(id);
  }

  @Post(':id/reofrecer')
  @HttpCode(HttpStatus.OK)
  reofrecer(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.ordenes.reofrecer(id, yo);
  }

  @Post(':id/asignar')
  @HttpCode(HttpStatus.OK)
  asignar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AsignarOrdenDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.ordenes.asignar(id, dto.asociadoId, yo);
  }

  @Post(':id/retirar')
  @HttpCode(HttpStatus.OK)
  retirar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MotivoOrdenDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.ordenes.retirar(id, dto.motivo, yo);
  }

  @Post(':id/bodega')
  @HttpCode(HttpStatus.OK)
  bodega(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.ordenes.mandarABodega(id, yo);
  }

  /** El trabajo esta bien, o la recarga ya se hizo: se le abona. */
  @Post(':id/validar')
  @HttpCode(HttpStatus.OK)
  validar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ValidarOrdenDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.ordenes.validar(id, dto.referencia, yo);
  }

  /** El tramite vuelve a corregirse; la recarga se cancela y se le devuelve. */
  @Post(':id/no-validar')
  @HttpCode(HttpStatus.OK)
  noValidar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReversionDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.ordenes.noValidar(id, dto.motivo, yo);
  }

  @Post(':id/cancelar')
  @HttpCode(HttpStatus.OK)
  cancelar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MotivoOrdenDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.ordenes.cancelar(id, dto.motivo, yo);
  }
}
