/**
 * Las cuentas a las que se transfiere y cuál toca según «Requiero factura».
 *
 * Lo comparten el carrito de la Tienda y la caja del PDV para que la regla sea
 * una sola: con factura, la cuenta principal; sin ella, la secundaria. Las dos
 * se eligen en Administrador → Configuración → Banco y `GET /configuracion`
 * ya manda resuelta la de sin factura (la principal si la secundaria no tiene
 * tarjeta ni CLABE).
 */
import { ref } from 'vue'
import { http } from '@/api/http'
import type { Bancarios, BancariosPublicos } from '@/api/tipos'

export function usarCuentasTransferencia() {
  const bancarios = ref<BancariosPublicos | null>(null)
  const cargando = ref(false)

  /**
   * Se piden una vez, la primera vez que hacen falta. Si fallan, `bancarios`
   * queda en `null` y la pantalla lo dice; la siguiente llamada reintenta.
   */
  async function cargar(): Promise<void> {
    if (bancarios.value || cargando.value) return
    cargando.value = true
    try {
      const c = await http.get<BancariosPublicos>('/configuracion')
      bancarios.value = {
        datosBancarios: c.datosBancarios,
        // Una API anterior a la cuenta secundaria no la manda: se usa la principal.
        datosBancariosSinFactura: c.datosBancariosSinFactura ?? c.datosBancarios,
      }
    } catch {
      bancarios.value = null
    } finally {
      cargando.value = false
    }
  }

  /**
   * La cuenta a la que se transfiere: la principal si pidió factura, la
   * secundaria si no. `null` si no hay datos o no sirven: el número de cuenta
   * no se muestra, así que sin tarjeta ni CLABE no hay cómo pagar.
   */
  function cuentaPara(requiereFactura: boolean): Bancarios | null {
    if (!bancarios.value) return null
    const cuenta = requiereFactura
      ? bancarios.value.datosBancarios
      : bancarios.value.datosBancariosSinFactura
    return cuenta.clabe || cuenta.numeroTarjeta ? cuenta : null
  }

  return { bancarios, cargando, cargar, cuentaPara }
}
