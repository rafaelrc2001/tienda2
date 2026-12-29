import { http } from './http'
import type {
  ItemMenu,
  ModoAcceso,
  RespuestaSolicitarCodigo,
  RespuestaToken,
  RespuestaVerificarCodigo,
  RolPersonal,
  RolToken,
  SugerenciaCliente,
  UsuarioAutenticado,
} from './tipos'

/**
 * Endpoints de sesión.
 *
 * Los tres de login pasan `sinCierreDeSesion`: un 401 ahí significa
 * credenciales incorrectas, no una sesión caducada, y no debe disparar el
 * cierre global.
 */
export const apiAuth = {
  /** Si esta API deja entrar sin credenciales. Lo consulta el login al abrirse. */
  modo: (): Promise<ModoAcceso> => http.get('/auth/modo', { sinCierreDeSesion: true }),

  /** Acceso directo por rol. Solo responde con `AUTH_DEMO_LOGIN` encendido. */
  entrarDirecto: (rol: RolToken): Promise<RespuestaToken> =>
    http.post('/auth/demo/entrar', { rol }, { sinCierreDeSesion: true }),

  solicitarCodigo: (telefono: string): Promise<RespuestaSolicitarCodigo> =>
    http.post('/auth/cliente/solicitar-codigo', { telefono }, { sinCierreDeSesion: true }),

  verificarCodigo: (datos: {
    telefono: string
    codigo: string
    nombre?: string
    fuenteCodigo?: string
  }): Promise<RespuestaVerificarCodigo> =>
    http.post('/auth/cliente/verificar-codigo', datos, { sinCierreDeSesion: true }),

  /** Acceso del asociado: su WhatsApp y un código, igual que el cliente. */
  solicitarCodigoAsociado: (telefono: string): Promise<RespuestaSolicitarCodigo> =>
    http.post('/auth/asociado/solicitar-codigo', { telefono }, { sinCierreDeSesion: true }),

  verificarCodigoAsociado: (telefono: string, codigo: string): Promise<RespuestaToken> =>
    http.post('/auth/asociado/verificar-codigo', { telefono, codigo }, { sinCierreDeSesion: true }),

  /**
   * Login de cliente sin código, provisional: por el nombre escrito o por el
   * `id` de la sugerencia que se tocó.
   */
  entrarPorNombre: (
    quien: { nombre: string } | { id: string },
  ): Promise<RespuestaVerificarCodigo> =>
    http.post('/auth/cliente/entrar-por-nombre', quien, { sinCierreDeSesion: true }),

  /** Clientes cuyo nombre o teléfono contiene lo escrito, para el desplegable. */
  sugerencias: (q: string): Promise<SugerenciaCliente[]> =>
    http.get(`/auth/cliente/sugerencias?${new URLSearchParams({ q })}`, {
      sinCierreDeSesion: true,
    }),

  /**
   * `rol` es la tarjeta por la que se entró: si la cuenta es de otro rol la
   * API responde 403 `ROL_DISTINTO`.
   */
  loginStaff: (usuario: string, password: string, rol?: RolPersonal): Promise<RespuestaToken> =>
    http.post('/auth/staff/login', { usuario, password, rol }, { sinCierreDeSesion: true }),

  yo: (): Promise<UsuarioAutenticado> => http.get('/auth/yo'),

  menu: (): Promise<ItemMenu[]> => http.get('/admin/menu'),
}
