import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseFilePipeBuilder,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ROL_ASOCIADO, UsuarioAutenticado } from '../auth/jwt-payload';
import { PermiteAsociado } from '../auth/permite-asociado.decorator';
import { Roles } from '../auth/roles.decorator';
import { RequiereSeccion } from '../auth/seccion.decorator';
import { UsuarioActual } from '../auth/usuario-actual.decorator';
import {
  DepositoDto,
  FiltroBandejaDto,
  PagoHechoDto,
  ReversionDto,
  SolicitudPagoDto,
} from './dto/asociados.dto';
import {
  BandejaDto,
  SolicitudesAsociadoDto,
  TesoreriaAsociadosService,
} from './tesoreria-asociados.service';

const TOPE_BYTES = 5 * 1024 * 1024;

function comoArchivo({ contentType, datos }: { contentType: string; datos: Buffer }) {
  return new StreamableFile(datos, { type: contentType, disposition: 'attachment' });
}

/** Los depositos y pagos que pide el asociado (spec 05, 2.B y 13). */
@ApiTags('Centro de Asociados')
@ApiBearerAuth()
@Controller('asociado/solicitudes')
@PermiteAsociado()
@Roles(ROL_ASOCIADO)
export class SolicitudesAsociadoController {
  constructor(private readonly tesoreria: TesoreriaAsociadosService) {}

  @Get()
  mias(@UsuarioActual() yo: UsuarioAutenticado): Promise<SolicitudesAsociadoDto> {
    return this.tesoreria.delAsociado(yo.sub);
  }

  @Post('fondeos')
  @HttpCode(HttpStatus.OK)
  fondeo(
    @Body() dto: DepositoDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<SolicitudesAsociadoDto> {
    return this.tesoreria.solicitarFondeo(yo, dto);
  }

  /** 409 `SIN_DISPONIBLE` si pide mas de lo que puede retirar. */
  @Post('pagos')
  @HttpCode(HttpStatus.OK)
  pago(
    @Body() dto: SolicitudPagoDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<SolicitudesAsociadoDto> {
    return this.tesoreria.solicitarPago(yo, dto);
  }

  @Get('pagos/:id/comprobante')
  async comprobante(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<StreamableFile> {
    return comoArchivo(await this.tesoreria.comprobante(id, yo.sub));
  }
}

/** Validar depositos y autorizar pagos (spec 05, 13 y 14.3). */
@ApiTags('Administración · Centro de Asociados')
@ApiBearerAuth()
@Controller('admin/asociados/solicitudes')
@RequiereSeccion('asociados')
export class AdminSolicitudesController {
  constructor(private readonly tesoreria: TesoreriaAsociadosService) {}

  @Get()
  bandeja(@Query() filtro: FiltroBandejaDto): Promise<BandejaDto> {
    return this.tesoreria.bandeja(filtro.ver === 'resueltas');
  }

  /** 409 `DEPOSITO_DUPLICADO` si esa referencia ya se acredito a alguien. */
  @Post('fondeos/:id/validar')
  @HttpCode(HttpStatus.NO_CONTENT)
  validarFondeo(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<void> {
    return this.tesoreria.validarFondeo(id, yo);
  }

  @Post('fondeos/:id/rechazar')
  @HttpCode(HttpStatus.NO_CONTENT)
  rechazarFondeo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReversionDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<void> {
    return this.tesoreria.rechazarFondeo(id, dto.motivo, yo);
  }

  @Post('pagos/:id/revisar')
  @HttpCode(HttpStatus.NO_CONTENT)
  revisar(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<void> {
    return this.tesoreria.avanzar(id, 'EN_REVISION', yo);
  }

  @Post('pagos/:id/aprobar')
  @HttpCode(HttpStatus.NO_CONTENT)
  aprobar(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<void> {
    return this.tesoreria.avanzar(id, 'APROBADA', yo);
  }

  @Post('pagos/:id/procesar')
  @HttpCode(HttpStatus.NO_CONTENT)
  procesar(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<void> {
    return this.tesoreria.avanzar(id, 'EN_PROCESO', yo);
  }

  @Post('pagos/:id/pagar')
  @HttpCode(HttpStatus.NO_CONTENT)
  pagar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PagoHechoDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<void> {
    return this.tesoreria.pagar(id, dto.referencia, yo);
  }

  @Post('pagos/:id/rechazar')
  @HttpCode(HttpStatus.NO_CONTENT)
  rechazar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReversionDto,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<void> {
    return this.tesoreria.rechazar(id, dto.motivo, yo);
  }

  @Post('pagos/:id/comprobante')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: TOPE_BYTES } }))
  adjuntar(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(
      new ParseFilePipeBuilder()
        .addMaxSizeValidator({ maxSize: TOPE_BYTES, message: 'El archivo supera los 5 MB' })
        .build({ errorHttpStatusCode: HttpStatus.BAD_REQUEST, fileIsRequired: true }),
    )
    archivo: Express.Multer.File,
    @UsuarioActual() yo: UsuarioAutenticado,
  ): Promise<void> {
    return this.tesoreria.adjuntar(id, archivo.buffer, yo);
  }

  @Get('pagos/:id/comprobante')
  async comprobante(@Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    return comoArchivo(await this.tesoreria.comprobante(id));
  }
}
