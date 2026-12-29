import { Transform, Type } from 'class-transformer';
import {
  EstadoAsociado,
  EstadoAutorizacion,
  EtiquetaMovimiento,
  TipoMovimientoBilletera,
} from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { GrupoAuditoria } from '../auditoria';
import { PeriodoCuenta } from '../cuenta';
import { Agrupar, Reporte } from '../reportes';

const recortar = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;

const FORMATO_TELEFONO = /^[+\d][\d\s\-()]{9,19}$/;
const TELEFONO_INVALIDO = { message: 'Escribe tu número de WhatsApp a 10 dígitos' };

export class SolicitarCodigoAsociadoDto {
  @IsString()
  @Matches(FORMATO_TELEFONO, TELEFONO_INVALIDO)
  telefono: string;
}

export class VerificarCodigoAsociadoDto extends SolicitarCodigoAsociadoDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: 'El código debe tener 6 dígitos' })
  codigo: string;
}

/** Datos generales (spec 05, 3.1). */
export class DatosAsociadoDto {
  @Transform(recortar)
  @IsString()
  @MinLength(3, { message: 'Escribe el nombre completo' })
  @MaxLength(120)
  nombreCompleto: string;

  @Transform(recortar)
  @IsString()
  @MinLength(2, { message: 'Escribe el nombre comercial o de proveedor' })
  @MaxLength(120)
  nombreProveedor: string;

  /** Opcional; vacio = quitarlo. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsOptional()
  @IsEmail({}, { message: 'El correo no tiene un formato válido' })
  @MaxLength(120)
  correo?: string;
}

/**
 * A quien se le paga (spec 05, 3.2). La tarjeta no se recibe: sin un proveedor
 * que la convierta en token, guardarla seria tener el numero en claro.
 */
export class PagosAsociadoDto {
  @Transform(recortar)
  @IsString()
  @MinLength(3, { message: 'Escribe el nombre del beneficiario' })
  @MaxLength(120)
  beneficiario: string;
}

/** Alta desde el panel: el asociado termina lo demas al entrar con su WhatsApp. */
export class AltaAsociadoDto extends DatosAsociadoDto {
  @IsString()
  @Matches(FORMATO_TELEFONO, { message: 'Escribe el WhatsApp a 10 dígitos' })
  telefono: string;
}

export class PuntoDto {
  @Type(() => Number)
  @IsLatitude({ message: 'La latitud no es válida' })
  lat: number;

  @Type(() => Number)
  @IsLongitude({ message: 'La longitud no es válida' })
  lng: number;
}

export class UbicacionAsociadoDto extends PuntoDto {
  @Transform(recortar)
  @IsString()
  @MinLength(5, { message: 'Escribe la dirección' })
  @MaxLength(250)
  direccion: string;

  @Transform(recortar)
  @IsOptional()
  @IsString()
  @MaxLength(250)
  referencia?: string;
}

export class PoligonoDto {
  @IsArray()
  @ArrayMinSize(3, { message: 'Un área necesita al menos 3 puntos' })
  @ArrayMaxSize(60, { message: 'Un área admite máximo 60 puntos' })
  @ValidateNested({ each: true })
  @Type(() => PuntoDto)
  puntos: PuntoDto[];
}

export class ColoniaDto {
  @Transform(recortar)
  @IsString()
  @MinLength(2, { message: 'Escribe el nombre de la colonia' })
  @MaxLength(80)
  nombre: string;

  @IsOptional()
  @Matches(/^\d{5}$/, { message: 'El código postal son 5 dígitos' })
  cp?: string;
}

/** La cobertura completa: se manda entera y reemplaza a la anterior. */
export class CoberturaDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El radio es un número de kilómetros' })
  @Min(0.5, { message: 'El radio mínimo es de 0.5 km' })
  @Max(100, { message: 'El radio máximo es de 100 km' })
  radioKm?: number;

  @IsArray()
  @ArrayMaxSize(100, { message: 'Puedes elegir máximo 100 colonias' })
  @ValidateNested({ each: true })
  @Type(() => ColoniaDto)
  colonias: ColoniaDto[];

  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  zonaIds: string[];

  @IsArray()
  @ArrayMaxSize(10, { message: 'Puedes dibujar máximo 10 áreas' })
  @ValidateNested({ each: true })
  @Type(() => PoligonoDto)
  poligonos: PoligonoDto[];
}

export class SeleccionDto {
  @IsBoolean()
  activo: boolean;
}

export class ExistenciaDto {
  @IsInt({ message: 'Escribe las unidades en números enteros' })
  @Min(0, { message: 'La existencia no puede ser negativa' })
  @Max(1000000, { message: 'La existencia es demasiado grande' })
  cantidad: number;

  /**
   * La que tenia a la vista al escribir. Si una entrega la movio mientras
   * tanto, guardar encima devolveria piezas que ya salieron.
   */
  @IsInt()
  anterior: number;
}

export class CambiarEstadoDto {
  @IsIn([EstadoAsociado.ACTIVO, EstadoAsociado.SUSPENDIDO, EstadoAsociado.RECHAZADO], {
    message: 'Ese estado no se puede poner a mano',
  })
  estado: EstadoAsociado;

  /** Obligatorio al suspender o devolver: lo lee el asociado. */
  @Transform(recortar)
  @IsOptional()
  @IsString()
  @MaxLength(300)
  motivo?: string;
}

export class ResolverDto {
  @IsIn([EstadoAutorizacion.AUTORIZADO, EstadoAutorizacion.RECHAZADO], {
    message: 'Autoriza o rechaza',
  })
  estado: EstadoAutorizacion;

  @Transform(recortar)
  @IsOptional()
  @IsString()
  @MaxLength(300)
  motivo?: string;
}

export class ZonaDto extends PoligonoDto {
  @Transform(recortar)
  @IsString()
  @MinLength(2, { message: 'Ponle nombre a la zona' })
  @MaxLength(80)
  nombre: string;
}

export class ActualizarZonaDto {
  @IsBoolean()
  activa: boolean;
}

export class ReglasAsociadosDto {
  @IsBoolean()
  autorizarProductos: boolean;

  @IsBoolean()
  autorizarCobertura: boolean;

  @Type(() => Number)
  @IsInt({ message: 'Escribe los minutos en números enteros' })
  @Min(1, { message: 'El plazo mínimo es de 1 minuto' })
  @Max(10080, { message: 'El plazo máximo es de 7 días (10080 minutos)' })
  minutosAceptar: number;
}

/** Disponibilidad y capacidad de atencion (spec 05, 7.4). */
export class DisponibilidadDto {
  @IsBoolean()
  disponible: boolean;

  /** Pedidos a la vez. Sin el, sin tope. */
  @IsOptional()
  @IsInt({ message: 'Escribe cuántos pedidos en números enteros' })
  @Min(1, { message: 'El tope mínimo es 1 pedido' })
  @Max(500)
  maxOrdenes?: number | null;
}

export class MotivoOrdenDto {
  @Transform(recortar)
  @IsOptional()
  @IsString()
  @MaxLength(300)
  motivo?: string;
}

export class AsignarOrdenDto {
  @IsUUID('4', { message: 'Elige un asociado' })
  asociadoId: string;
}

/** Una orden capturada desde el panel: envios y tramites que llegan por WhatsApp. */
export class OrdenManualDto {
  @IsString()
  @MinLength(1, { message: 'Elige el producto' })
  productoId: string;

  @Type(() => Number)
  @IsInt({ message: 'La cantidad es un número entero' })
  @Min(1, { message: 'La cantidad debe ser al menos 1' })
  @Max(1000)
  cantidad: number;

  /** Lo que se le cobra al cliente por unidad: base de una ganancia por porcentaje. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El precio no es válido' })
  @Min(0, { message: 'El precio no puede ser negativo' })
  @Max(1000000)
  precio: number;

  /** El asociado le cobra al cliente, y ese dinero es de la plataforma (9.5). */
  @IsOptional()
  @IsBoolean()
  cobraAsociado?: boolean;

  @Transform(recortar)
  @IsString()
  @MinLength(2, { message: 'Escribe el nombre del cliente' })
  @MaxLength(120)
  contactoNombre: string;

  @IsString()
  @Matches(/^\d{10}$/, { message: 'El teléfono debe tener 10 dígitos' })
  contactoTelefono: string;

  @Transform(recortar)
  @IsString()
  @MinLength(5, { message: 'Escribe la dirección' })
  @MaxLength(300)
  direccion: string;

  @Transform(recortar)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  colonia?: string;

  @IsOptional()
  @Matches(/^\d{5}$/, { message: 'El código postal son 5 dígitos' })
  cp?: string;

  @IsOptional()
  @IsLatitude({ message: 'La ubicación no es válida' })
  lat?: number;

  @IsOptional()
  @IsLongitude({ message: 'La ubicación no es válida' })
  lng?: number;

  @Transform(recortar)
  @IsOptional()
  @IsString()
  @MaxLength(300)
  referencias?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  instrucciones?: string;

  @Transform(recortar)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  tiempoEstimado?: string;
}

// ------------------------------------------------------------------
// Cuenta corriente
// ------------------------------------------------------------------

export class FiltroCuentaDto {
  @IsOptional()
  @IsEnum(PeriodoCuenta, { message: 'Ese periodo no existe' })
  periodo: PeriodoCuenta = PeriodoCuenta.MES;
}

export class FiltroMovimientosDto extends FiltroCuentaDto {
  @IsOptional()
  @IsEnum(TipoMovimientoBilletera)
  tipo?: TipoMovimientoBilletera;

  @IsOptional()
  @IsEnum(EtiquetaMovimiento)
  etiqueta?: EtiquetaMovimiento;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  categoria?: string;

  /** El `siguiente` de la pagina anterior. */
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  antesDe?: number;
}

export class LimiteDeudaDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Escribe el límite en pesos' })
  @Min(0, { message: 'El límite no puede ser negativo' })
  @Max(1000000)
  limite: number;
}

/** Ajuste manual (14.3): nunca sin decir por que. */
export class AjusteDto {
  @IsEnum(TipoMovimientoBilletera, { message: 'Elige si es a favor o en contra' })
  tipo: TipoMovimientoBilletera;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Escribe el importe en pesos' })
  @Min(0.01, { message: 'El importe debe ser mayor a cero' })
  @Max(1000000)
  monto: number;

  /** La lee tambien el asociado: es el concepto del movimiento. */
  @Transform(recortar)
  @IsString()
  @MinLength(5, { message: 'Escribe la justificación' })
  @MaxLength(200)
  justificacion: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  categoria?: string;

  @Transform(recortar)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  referencia?: string;

  /** La genera el formulario al abrirse: un reintento no duplica el ajuste. */
  @IsUUID('4')
  clave: string;
}

/**
 * Un deposito: el que avisa el asociado o el que el administrador ya valido
 * contra el banco (9.2).
 */
export class DepositoDto {
  @IsString()
  @MinLength(1, { message: 'Elige para qué es el depósito' })
  productoId: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Escribe el importe en pesos' })
  @Min(0.01, { message: 'El importe debe ser mayor a cero' })
  @Max(1000000)
  monto: number;

  /** Siempre en mayusculas y sin espacios dobles: asi se reconoce la repetida. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toUpperCase() : value,
  )
  @IsString()
  @MinLength(4, { message: 'Escribe la referencia del depósito' })
  @MaxLength(80)
  referencia: string;

  @IsUUID('4')
  clave: string;
}

/** El asociado pide que le paguen (13). */
export class SolicitudPagoDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Escribe el importe en pesos' })
  @Min(0.01, { message: 'El importe debe ser mayor a cero' })
  @Max(1000000)
  monto: number;

  /** La genera el formulario al abrirse: un doble toque no lo pide dos veces. */
  @IsUUID('4')
  clave: string;
}

export class PagoHechoDto {
  @Transform(recortar)
  @IsString()
  @MinLength(4, { message: 'Escribe la referencia de la transferencia' })
  @MaxLength(80)
  referencia: string;
}

export class FiltroBandejaDto {
  @IsOptional()
  @IsIn(['pendientes', 'resueltas'])
  ver?: 'pendientes' | 'resueltas';
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;

/** Dias del negocio, los dos incluidos. Sin ellos, lo que va del mes. */
export class FiltroConciliacionDto {
  @IsOptional()
  @Matches(DIA, { message: 'La fecha inicial va como AAAA-MM-DD' })
  desde?: string;

  @IsOptional()
  @Matches(DIA, { message: 'La fecha final va como AAAA-MM-DD' })
  hasta?: string;
}

/** Los reportes de 14.4: cual, como se agrupa y de quien. */
export class FiltroReporteDto extends FiltroConciliacionDto {
  @IsEnum(Reporte, { message: 'Ese reporte no existe' })
  reporte: Reporte;

  @IsOptional()
  @IsEnum(Agrupar, { message: 'Ese reporte no se puede ver así' })
  agrupar?: Agrupar;

  @IsOptional()
  @IsUUID()
  asociadoId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  categoria?: string;
}

/** Quien cambio que (16). */
export class FiltroAuditoriaDto extends FiltroConciliacionDto {
  @IsOptional()
  @IsUUID()
  asociadoId?: string;

  @IsOptional()
  @IsEnum(GrupoAuditoria, { message: 'Ese tipo de cambio no existe' })
  grupo?: GrupoAuditoria;

  @IsOptional()
  @IsIn(['asociado', 'panel'])
  quien?: 'asociado' | 'panel';

  /** En lo que cambio o en quien lo hizo: un folio, una referencia, un nombre. */
  @Transform(recortar)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  buscar?: string;

  /** El `siguiente` de la pagina anterior. */
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  antesDe?: number;
}

/** Una recarga o el pago de un recibo, pedidos por el asociado (7.5). */
export class OperacionDto {
  @IsString()
  @MinLength(1, { message: 'Elige el producto' })
  productoId: string;

  /** Se ignora si el producto tiene precio fijo. */
  @Type(() => Number)
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Escribe el importe en pesos' })
  @Min(0.01, { message: 'El importe debe ser mayor a cero' })
  @Max(100000)
  importe?: number;

  @Transform(recortar)
  @IsString()
  @MinLength(4, { message: 'Escribe el número o la referencia del recibo' })
  @MaxLength(60)
  cuenta: string;

  /** La genera el formulario al abrirse: un doble toque no recarga dos veces. */
  @IsUUID('4')
  clave: string;
}

export class ValidarOrdenDto {
  /** Folio del proveedor. Obligatorio en una recarga o un pago de servicio. */
  @Transform(recortar)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  referencia?: string;
}

export class ReversionDto {
  @Transform(recortar)
  @IsString()
  @MinLength(5, { message: 'Escribe el motivo' })
  @MaxLength(200)
  motivo: string;
}
