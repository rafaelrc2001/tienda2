import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Tienda } from '@prisma/client';
import { ExistenciaTiendaDto, TiendasService } from './tiendas.service';
import { TransferenciaDto, TransferenciasService } from './transferencias.service';
import { BuscarTransferenciasDto, CrearTransferenciaDesdeTiendaDto } from './dto/transferencia.dto';
import { HabilitarEnTiendaDto } from './dto/tienda.dto';
import { RequiereSeccion } from '../auth/seccion.decorator';
import { UsuarioActual } from '../auth/usuario-actual.decorator';
import { UsuarioAutenticado } from '../auth/jwt-payload';

/**
 * PDV -> Inventario: el lado de la tienda. Ve lo que le mandan, lo acepta
 * ("recolectar"), consulta lo que tiene y manda mercancia a otra tienda o de
 * regreso a bodega.
 */
@ApiTags('PDV')
@ApiBearerAuth()
@Controller('admin/pdv')
@RequiereSeccion('pdv')
export class PdvController {
  constructor(
    private readonly tiendas: TiendasService,
    private readonly transferencias: TransferenciasService,
  ) {}

  /**
   * Las tiendas en las que puede trabajar quien entra. Un cajero (rol PDV)
   * con tienda asignada solo ve la suya; el resto, todas las activas.
   */
  @Get('tiendas')
  listarTiendas(@UsuarioActual() usuario: UsuarioAutenticado): Promise<Tienda[]> {
    return this.tiendas.activasPara(usuario);
  }

  @Get('tiendas/:id/inventario')
  inventario(@Param('id') id: string): Promise<ExistenciaTiendaDto[]> {
    return this.tiendas.inventario(id);
  }

  /**
   * Enciende o pone agotado un producto solo en esta tienda. No toca el
   * interruptor de Productos, que es el de bodega.
   */
  @Patch('tiendas/:id/inventario/:productoId')
  cambiarHabilitado(
    @Param('id') id: string,
    @Param('productoId') productoId: string,
    @Body() dto: HabilitarEnTiendaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<ExistenciaTiendaDto> {
    return this.tiendas.cambiarHabilitado(id, productoId, dto.habilitado, usuario);
  }

  /**
   * A donde puede mandar mercancia esta tienda: las demas tiendas activas.
   * Bodega no viene en la lista: es el destino sin tienda. No se limita a
   * `activasPara`: el cajero solo trabaja en la suya, pero manda a cualquiera.
   */
  @Get('tiendas/:id/destinos')
  async destinos(@Param('id') id: string): Promise<Tienda[]> {
    return (await this.tiendas.activas()).filter((t) => t.id !== id);
  }

  /** La tienda manda mercancia: 409 `SIN_EXISTENCIA_EN_TIENDA` si no le alcanza. */
  @Post('tiendas/:id/transferencias')
  @HttpCode(HttpStatus.CREATED)
  transferir(
    @Param('id') id: string,
    @Body() dto: CrearTransferenciaDesdeTiendaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TransferenciaDto> {
    return this.transferencias.crearDesdeTienda(id, dto, usuario);
  }

  @Get('transferencias')
  listarTransferencias(@Query() filtros: BuscarTransferenciasDto): Promise<TransferenciaDto[]> {
    return this.transferencias.listar(filtros);
  }

  /** 409 `TRANSFERENCIA_RESUELTA` si ya se acepto o se cancelo. */
  @Post('transferencias/:id/aceptar')
  @HttpCode(HttpStatus.OK)
  aceptar(
    @Param('id') id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TransferenciaDto> {
    return this.transferencias.aceptar(id, usuario, 'tienda');
  }

  /** Solo la tienda que la mando, y solo mientras el destino no la acepte. */
  @Post('transferencias/:id/cancelar')
  @HttpCode(HttpStatus.OK)
  cancelar(
    @Param('id') id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TransferenciaDto> {
    return this.transferencias.cancelar(id, usuario, 'tienda');
  }
}
