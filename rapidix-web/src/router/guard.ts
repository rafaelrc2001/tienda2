import type { Seccion } from '@/api/tipos'

/**
 * Decisión del guard del router, aislada del router y de los stores.
 *
 * Se saca aquí para poder probarla sin montar la aplicación: es la regla que
 * decide qué ve cada rol y no puede romperse en silencio.
 */

/** Lo que el guard necesita saber de la ruta a la que se va. */
export interface DestinoGuard {
  fullPath: string
  nombre?: string
  publica?: boolean
  seccion?: Seccion
  soloCliente?: boolean
  soloAsociado?: boolean
}

/** Lo que el guard necesita saber de la sesión. */
export interface SesionGuard {
  autenticado: boolean
  esCliente: boolean
  esAsociado?: boolean
  /** Secciones del menú que devolvió `GET /admin/menu`. */
  secciones: readonly Seccion[]
}

export type DecisionGuard =
  | { tipo: 'permitir' }
  | { tipo: 'redirigir'; a: string; query?: Record<string, string>; motivo?: string }

/** Inicio de cada rol: el cliente a la app, el asociado a su centro, el personal al panel. */
export const inicioDe = (esCliente: boolean, esAsociado = false): string =>
  esCliente ? '/' : esAsociado ? '/asociado' : '/admin'

/**
 * Resuelve si se puede entrar a `destino`.
 *
 * **No lleva copia de `PERMISOS_POR_ROL`**: consulta `sesion.secciones`, que
 * viene del menú que devolvió la API.
 */
export function decidir(destino: DestinoGuard, sesion: SesionGuard): DecisionGuard {
  const inicio = inicioDe(sesion.esCliente, sesion.esAsociado)

  // El Centro de Asociados es solo suyo, y él no tiene nada que hacer fuera:
  // la API le responde 403 en todo lo demás. Sin sesión, `/asociado` cae al login.
  if (sesion.autenticado && !!destino.soloAsociado !== !!sesion.esAsociado) {
    const abierta = destino.publica && !destino.soloCliente && destino.nombre !== 'login'
    if (!abierta) return { tipo: 'redirigir', a: inicio }
  }

  /**
   * Las pantallas de la app de cliente no las ve el personal del negocio.
   *
   * Se comprueba antes que `publica` a propósito: la Tienda se puede mirar sin
   * sesión, pero quien entra como Operaciones no debería acabar armando un
   * carrito que su token no puede confirmar. Sin sesión no aplica —el visitante
   * todavía no es de nadie—, y por eso se exige `autenticado`.
   */
  if (destino.soloCliente && sesion.autenticado && !sesion.esCliente) {
    return { tipo: 'redirigir', a: '/admin' }
  }

  if (destino.publica) {
    // Con sesión abierta el login no tiene sentido: se va a su inicio.
    if (destino.nombre === 'login' && sesion.autenticado) {
      return { tipo: 'redirigir', a: inicio }
    }
    return { tipo: 'permitir' }
  }

  if (!sesion.autenticado) {
    return { tipo: 'redirigir', a: '/login', query: { destino: destino.fullPath } }
  }

  if (destino.seccion && !sesion.secciones.includes(destino.seccion)) {
    return {
      tipo: 'redirigir',
      a: '/admin',
      motivo: 'Tu rol no tiene acceso a esta sección.',
    }
  }

  return { tipo: 'permitir' }
}
