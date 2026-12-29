import { RolUsuario } from '@prisma/client';
import { IsIn } from 'class-validator';
import { ROL_ASOCIADO, ROL_CLIENTE, RolToken } from '../jwt-payload';

/** Los cinco modos de acceso del Word 2.4. */
type RolDirecto = Exclude<RolToken, typeof ROL_ASOCIADO>;
const ROLES: readonly RolDirecto[] = [ROL_CLIENTE, ...Object.values(RolUsuario)];

export class EntrarDirectoDto {
  @IsIn(ROLES, { message: 'Ese modo de acceso no existe' })
  rol: RolDirecto;
}
