import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
  CuentaAsociadosService,
  CuentaDto,
  CuentaPanelDto,
  MovimientoDto,
  MovimientoPanelDto,
  PaginaMovimientos,
} from './cuenta-asociados.service';
import {
  AjusteDto,
  DepositoDto,
  FiltroCuentaDto,
  FiltroMovimientosDto,
  LimiteDeudaDto,
  ReversionDto,
} from './dto/asociados.dto';

/** «Mi cuenta» (spec 05, 11). Solo lectura, siempre la del token. */
@ApiTags('Centro de Asociados')
@ApiBearerAuth()
@Controller('asociado/cuenta')
@PermiteAsociado()
@Roles(ROL_ASOCIADO)
export class CuentaAsociadoController {
  constructor(private readonly cuentas: CuentaAsociadosService) {}

  @Get()
  cuenta(
    @UsuarioActual() yo: UsuarioAutenticado,
    @Query() filtro: FiltroCuentaDto,
  ): Promise<CuentaDto> {
    return this.cuentas.cuenta(yo.sub, filtro.periodo);
  }

  @Get('movimientos')
  movimientos(
    @UsuarioActual() yo: UsuarioAutenticado,
    @Query() filtro: FiltroMovimientosDto,
  ): Promise<PaginaMovimientos<MovimientoDto>> {
    return this.cuentas.movimientos(yo.sub, filtro);
  }
}

/** Administracion financiera de un asociado (spec 05, 14.3). */
@ApiTags('Administración · Centro de Asociados')
@ApiBearerAuth()
@Controller('admin/asociados/registros/:id/cuenta')
@RequiereSeccion('asociados')
export class AdminCuentaAsociadoController {
  constructor(private readonly cuentas: CuentaAsociadosService) {}

  @Get()
  cuenta(@Param('id') id: string, @Query() filtro: FiltroCuentaDto): Promise<CuentaPanelDto> {
    return this.cuentas.cuentaPanel(id, filtro.periodo);
  }

  @Get('movimientos')
  movimientos(
    @Param('id') id: string,
    @Query() filtro: FiltroMovimientosDto,
  ): Promise<PaginaMovimientos<MovimientoPanelDto>> {
    return this.cuentas.movimientosPanel(id, filtro);
  }

  @Put('limite')
  @HttpCode(HttpStatus.NO_CONTENT)
  limite(
    @Param('id') id: string,
    @Body() dto: LimiteDeudaDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<void> {
    return this.cuentas.fijarLimite(id, dto.limite, yo);
  }

  /** Repetirlo con la misma `clave` no lo duplica; con otros datos, 409. */
  @Post('ajustes')
  @HttpCode(HttpStatus.NO_CONTENT)
  ajustar(
    @Param('id') id: string,
    @Body() dto: AjusteDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<void> {
    return this.cuentas.ajustar(id, dto, yo);
  }

  /** 409 `DEPOSITO_DUPLICADO` si esa referencia ya se acredito. */
  @Post('depositos')
  @HttpCode(HttpStatus.NO_CONTENT)
  depositar(
    @Param('id') id: string,
    @Body() dto: DepositoDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<void> {
    return this.cuentas.depositar(id, dto, yo);
  }

  @Post('movimientos/:movimientoId/revertir')
  @HttpCode(HttpStatus.NO_CONTENT)
  revertir(
    @Param('id') id: string,
    @Param('movimientoId', ParseUUIDPipe) movimientoId: string,
    @Body() dto: ReversionDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<void> {
    return this.cuentas.revertir(id, movimientoId, dto.motivo, yo);
  }
}
