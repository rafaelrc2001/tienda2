import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiereSeccion } from '../auth/seccion.decorator';
import { SoloPersonal } from '../auth/solo-personal.decorator';
import { UsuarioActual } from '../auth/usuario-actual.decorator';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { RegistrarPagoDto } from '../pedidos/dto/registrar-pago.dto';
import { CorteDto } from './cortes.service';
import { AsignarPedidoCxcDto, CerrarRutaCxcDto, CrearRutaCxcDto } from './dto/ruta-cxc.dto';
import {
  DetalleRutaCxcDto,
  FiltroRutasCxc,
  RutaCxcDto,
  RutasCxcService,
} from './rutas-cxc.service';

/**
 * Administracion -> Rutas -> Rutas CXC: rutas de cobranza. Misma seccion que
 * las entregas: las ve quien ve Rutas.
 */
@ApiTags('Administración · Rutas')
@ApiBearerAuth()
@Controller('admin/rutas/cxc')
@RequiereSeccion('rutas')
@SoloPersonal()
export class RutasCxcController {
  constructor(private readonly rutasCxc: RutasCxcService) {}

  /** Las rutas abiertas o cerradas, de la mas nueva a la mas vieja. */
  @Get()
  listar(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Query(
      'filtro',
      new DefaultValuePipe(FiltroRutasCxc.ABIERTAS),
      new ParseEnumPipe(FiltroRutasCxc),
    )
    filtro: FiltroRutasCxc,
    @Query('limite', new ParseIntPipe({ optional: true })) limite?: number,
  ): Promise<{ rutas: RutaCxcDto[] }> {
    return this.rutasCxc.listar(usuario, filtro, Math.min(limite ?? 50, 200));
  }

  /** De quien se elige el responsable: el personal de Ruta activo. */
  @Get('personal')
  personal(): Promise<{ id: string; nombre: string }[]> {
    return this.rutasCxc.personal();
  }

  /** "Crear Ruta CXC". 409 `RESPONSABLE_NO_VALIDO` si no es del personal de Ruta activo. */
  @Post()
  crear(
    @Body() dto: CrearRutaCxcDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<RutaCxcDto> {
    return this.rutasCxc.crear(usuario, dto);
  }

  /** La ruta con sus pedidos, lo cobrado y las cuentas que se le pueden asignar. */
  @Get(':id')
  detalle(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DetalleRutaCxcDto> {
    return this.rutasCxc.detalle(id, usuario);
  }

  /**
   * Asigna una cuenta con saldo. 409 `EN_OTRA_RUTA_CXC` si ya esta en una
   * ruta viva, `NO_ES_CXC` si ya no debe y `RUTA_CERRADA`.
   */
  @Post(':id/pedidos')
  @HttpCode(HttpStatus.OK)
  async asignar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AsignarPedidoCxcDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DetalleRutaCxcDto> {
    await this.rutasCxc.asignar(id, dto.pedidoId, usuario);
    return this.rutasCxc.detalle(id, usuario);
  }

  /** La quita de la ruta viva: vuelve a estar disponible. */
  @Delete(':id/pedidos/:pedidoId')
  async quitar(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('pedidoId', ParseUUIDPipe) pedidoId: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DetalleRutaCxcDto> {
    await this.rutasCxc.quitar(id, pedidoId, usuario);
    return this.rutasCxc.detalle(id, usuario);
  }

  /**
   * El cobrador registra un abono, parcial o hasta saldar. 409
   * `PAGO_EXCEDE_SALDO` si pasa del saldo de ahora, `NO_ES_CXC` si ya no debe
   * (p. ej. se pagó en tienda), `NO_ESTA_EN_RUTA` y `RUTA_CERRADA`. Cero o
   * negativo: 400 del DTO.
   */
  @Post(':id/pedidos/:pedidoId/abonos')
  @HttpCode(HttpStatus.OK)
  abonar(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('pedidoId', ParseUUIDPipe) pedidoId: string,
    @Body() dto: RegistrarPagoDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DetalleRutaCxcDto> {
    return this.rutasCxc.abonar(id, pedidoId, dto, usuario);
  }

  /**
   * "Cerrar ruta": suelta lo no cobrado para otra ruta y nace el corte, que
   * Finanzas acepta en Cortes como el de un reparto.
   */
  @Post(':id/cerrar')
  cerrar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CerrarRutaCxcDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<CorteDto> {
    return this.rutasCxc.cerrar(id, dto, usuario);
  }
}
