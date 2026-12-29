<script setup lang="ts">
/**
 * Centro de Asociados → «Pagos» (spec 05, 13 y 14.3): los depósitos que avisan
 * los asociados y los pagos que solicitan. Abre en lo que espera respuesta.
 *
 * El sistema no transfiere: la transferencia se hace en el banco y aquí se
 * confirma con su referencia. Qué paso sigue lo decide la API; los botones solo
 * ofrecen los que acepta.
 */
import { onMounted, ref, watch } from 'vue'
import { descargarArchivo, http, subirArchivo } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { dinero, fechaNumerica } from '@/utils/formato'
import { reducirImagen } from '@/utils/reducirImagen'
import SkeletonList from '@/components/SkeletonList.vue'
import { ESTADOS_FONDEO, ESTADOS_LIQUIDACION } from '@/components/asociados/cuenta'
import type { BandejaPagos, LiquidacionEnPanel } from '@/api/tipos'

const RUTA = '/admin/asociados/solicitudes'
const TAMANO_MAXIMO = 5 * 1024 * 1024

const ui = useUiStore()
const ver = ref<'pendientes' | 'resueltas'>('pendientes')
const bandeja = ref<BandejaPagos | null>(null)
const fallo = ref(false)
const ocupado = ref(false)
/** El depósito o la solicitud que se está atendiendo. */
const abierta = ref<string | null>(null)
/** Lo que se está escribiendo en ella: por qué no, o la referencia del pago. */
const paso = ref<'rechazar' | 'pagar' | null>(null)
const texto = ref('')

async function cargar(): Promise<void> {
  const pedido = ver.value
  fallo.value = false
  try {
    const r = await http.get<BandejaPagos>(RUTA, { query: { ver: pedido } })
    // Cambió de filtro mientras llegaba: manda el último.
    if (pedido === ver.value) bandeja.value = r
  } catch (error) {
    fallo.value = true
    ui.errorDeApi(error)
  }
}
onMounted(cargar)
watch(ver, () => {
  abierta.value = null
  bandeja.value = null
  void cargar()
})

function abrir(id: string): void {
  abierta.value = abierta.value === id ? null : id
  escribir(null)
}

function escribir(cual: 'rechazar' | 'pagar' | null): void {
  paso.value = cual
  texto.value = ''
}

async function hacer(tarea: () => Promise<unknown>, aviso: string, cierra = false): Promise<void> {
  ocupado.value = true
  try {
    await tarea()
    ui.exito(aviso)
    escribir(null)
    if (cierra) abierta.value = null
  } catch (error) {
    ui.errorDeApi(error)
  }
  // También si falló: lo normal es que otra persona la haya atendido.
  await cargar()
  ocupado.value = false
}

const enviar = (camino: string, aviso: string, cuerpo?: object, cierra = false): Promise<void> =>
  hacer(() => http.post(`${RUTA}/${camino}`, cuerpo), aviso, cierra)

async function adjuntar(l: LiquidacionEnPanel, evento: Event): Promise<void> {
  const entrada = evento.target as HTMLInputElement
  const original = entrada.files?.[0]
  entrada.value = ''
  if (!original) return
  const archivo = original.type.startsWith('image/') ? await reducirImagen(original) : original
  if (archivo.size > TAMANO_MAXIMO) {
    ui.error('El comprobante no puede pesar más de 5 MB.')
    return
  }
  await hacer(
    () => subirArchivo(`${RUTA}/pagos/${l.id}/comprobante`, 'archivo', archivo),
    'Comprobante guardado',
  )
}

async function descargar(l: LiquidacionEnPanel): Promise<void> {
  try {
    await descargarArchivo(`${RUTA}/pagos/${l.id}/comprobante`, l.folio)
  } catch (error) {
    ui.errorDeApi(error)
  }
}

const conDinero = (l: LiquidacionEnPanel): boolean =>
  ['APROBADA', 'EN_PROCESO', 'PAGADA'].includes(l.estado)
</script>

<template>
  <div>
    <div class="zona-captura filtro">
      <label class="form-label" for="pa-ver">Mostrar</label>
      <select id="pa-ver" v-model="ver" class="form-input">
        <option value="pendientes">Por atender</option>
        <option value="resueltas">Resueltos</option>
      </select>
    </div>

    <template v-if="bandeja">
      <section>
        <h2 class="titulo">Solicitudes de pago ({{ bandeja.liquidaciones.length }})</h2>
        <div v-if="bandeja.liquidaciones.length > 0" class="tabla-envoltorio">
          <table class="tabla">
            <thead>
              <tr>
                <th>Solicitud</th>
                <th>Asociado</th>
                <th class="num">Importe</th>
                <th>Estado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <template v-for="l in bandeja.liquidaciones" :key="l.id">
                <tr>
                  <td>
                    <span class="folio">{{ l.folio }}</span>
                    <span class="sub">{{ fechaNumerica(l.creadoEn) }}</span>
                  </td>
                  <td class="quien">
                    {{ l.asociado.nombre }}
                    <span class="sub">{{ l.asociado.telefono }}</span>
                  </td>
                  <td class="num">
                    <strong>{{ dinero(l.monto) }}</strong>
                  </td>
                  <td>
                    <span class="mini-tag">{{ ESTADOS_LIQUIDACION[l.estado] }}</span>
                  </td>
                  <td>
                    <button type="button" class="enlace" @click="abrir(l.id)">
                      {{ abierta === l.id ? 'Cerrar' : ver === 'pendientes' ? 'Atender' : 'Ver' }}
                    </button>
                  </td>
                </tr>
                <tr v-if="abierta === l.id">
                  <td colspan="5">
                    <div class="zona-captura atender">
                      <table class="tabla tabla-lineas">
                        <tbody>
                          <tr>
                            <th>Pagar a</th>
                            <td>{{ l.beneficiario }}</td>
                          </tr>
                          <tr v-if="l.tarjetaEnmascarada">
                            <th>Tarjeta</th>
                            <td>{{ l.tarjetaEnmascarada }}</td>
                          </tr>
                          <tr v-if="l.autorizadaEn">
                            <th>Autorizada</th>
                            <td>{{ fechaNumerica(l.autorizadaEn) }}</td>
                          </tr>
                          <tr v-if="l.pagadaEn">
                            <th>Pagada</th>
                            <td>{{ fechaNumerica(l.pagadaEn) }}</td>
                          </tr>
                          <tr v-if="l.referencia">
                            <th>Referencia</th>
                            <td>{{ l.referencia }}</td>
                          </tr>
                          <tr v-if="l.motivo">
                            <th>Motivo</th>
                            <td>{{ l.motivo }}</td>
                          </tr>
                          <tr v-if="l.resolvio">
                            <th>Atendió</th>
                            <td>{{ l.resolvio }}</td>
                          </tr>
                          <tr v-if="l.tieneComprobante">
                            <th>Comprobante</th>
                            <td>
                              <button type="button" class="enlace" @click="descargar(l)">
                                Descargar
                              </button>
                            </td>
                          </tr>
                        </tbody>
                      </table>

                      <form
                        v-if="paso === 'pagar'"
                        @submit.prevent="
                          enviar(
                            `pagos/${l.id}/pagar`,
                            'Pago confirmado',
                            { referencia: texto },
                            true,
                          )
                        "
                      >
                        <label class="form-label" for="pa-referencia">
                          Referencia de la transferencia que ya hiciste
                        </label>
                        <input
                          id="pa-referencia"
                          v-model="texto"
                          class="form-input"
                          minlength="4"
                          maxlength="80"
                          autocomplete="off"
                          required
                        />
                        <div class="modal-actions">
                          <button type="button" class="btn-cancel" @click="escribir(null)">
                            Cancelar
                          </button>
                          <button type="submit" class="btn-primary" :disabled="ocupado">
                            Confirmar pago
                          </button>
                        </div>
                      </form>
                      <form
                        v-else-if="paso === 'rechazar'"
                        @submit.prevent="
                          enviar(
                            `pagos/${l.id}/rechazar`,
                            'Solicitud rechazada',
                            { motivo: texto },
                            true,
                          )
                        "
                      >
                        <label class="form-label" for="pa-motivo">
                          ¿Por qué se rechaza? Lo va a leer el asociado.
                        </label>
                        <input
                          id="pa-motivo"
                          v-model="texto"
                          class="form-input"
                          maxlength="200"
                          autocomplete="off"
                          required
                        />
                        <div class="modal-actions">
                          <button type="button" class="btn-cancel" @click="escribir(null)">
                            Cancelar
                          </button>
                          <button type="submit" class="btn-primary" :disabled="ocupado">
                            Rechazar
                          </button>
                        </div>
                      </form>
                      <div v-else class="botones">
                        <button
                          v-if="l.estado === 'SOLICITADA' || l.estado === 'EN_REVISION'"
                          type="button"
                          class="btn-primary"
                          :disabled="ocupado"
                          @click="enviar(`pagos/${l.id}/aprobar`, 'Pago autorizado')"
                        >
                          Autorizar
                        </button>
                        <button
                          v-if="l.estado === 'SOLICITADA'"
                          type="button"
                          class="btn-secondary"
                          :disabled="ocupado"
                          @click="enviar(`pagos/${l.id}/revisar`, 'Quedó en revisión')"
                        >
                          Dejar en revisión
                        </button>
                        <button
                          v-if="l.estado === 'APROBADA' || l.estado === 'EN_PROCESO'"
                          type="button"
                          class="btn-primary"
                          :disabled="ocupado"
                          @click="escribir('pagar')"
                        >
                          Ya se transfirió
                        </button>
                        <button
                          v-if="l.estado === 'APROBADA'"
                          type="button"
                          class="btn-secondary"
                          :disabled="ocupado"
                          @click="enviar(`pagos/${l.id}/procesar`, 'Quedó en proceso de pago')"
                        >
                          Dejar en proceso de pago
                        </button>
                        <label
                          v-if="conDinero(l) && !(l.estado === 'PAGADA' && l.tieneComprobante)"
                          class="btn-secondary subir"
                          :class="{ apagado: ocupado }"
                        >
                          {{ l.tieneComprobante ? 'Cambiar comprobante' : 'Adjuntar comprobante' }}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,application/pdf"
                            :disabled="ocupado"
                            @change="adjuntar(l, $event)"
                          />
                        </label>
                        <button
                          v-if="l.estado !== 'PAGADA' && l.estado !== 'RECHAZADA'"
                          type="button"
                          class="btn-cancel"
                          :disabled="ocupado"
                          @click="escribir('rechazar')"
                        >
                          Rechazar
                        </button>
                      </div>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
        <p v-else class="empty-block">No hay solicitudes de pago aquí.</p>
      </section>

      <section>
        <h2 class="titulo">
          {{ ver === 'pendientes' ? 'Depósitos por validar' : 'Depósitos' }}
          ({{ bandeja.fondeos.length }})
        </h2>
        <div v-if="bandeja.fondeos.length > 0" class="tabla-envoltorio">
          <table class="tabla">
            <thead>
              <tr>
                <th>Referencia</th>
                <th>Asociado</th>
                <th class="num">Importe</th>
                <th>{{ ver === 'pendientes' ? 'Para' : 'Estado' }}</th>
                <th v-if="ver === 'pendientes'" />
              </tr>
            </thead>
            <tbody>
              <template v-for="f in bandeja.fondeos" :key="f.id">
                <tr>
                  <td>
                    <span class="folio">{{ f.referencia }}</span>
                    <span class="sub">{{ fechaNumerica(f.creadoEn) }}</span>
                  </td>
                  <td class="quien">
                    {{ f.asociado.nombre }}
                    <span class="sub">{{ f.asociado.telefono }}</span>
                  </td>
                  <td class="num">
                    <strong>{{ dinero(f.monto) }}</strong>
                  </td>
                  <td class="quien">
                    <template v-if="ver === 'pendientes'">{{ f.producto }}</template>
                    <template v-else>
                      <span class="mini-tag">{{ ESTADOS_FONDEO[f.estado] }}</span>
                      <span class="sub">{{ f.producto }}</span>
                      <span v-if="f.motivo" class="sub">{{ f.motivo }}</span>
                      <span v-if="f.resolvio" class="sub">{{ f.resolvio }}</span>
                    </template>
                  </td>
                  <td v-if="ver === 'pendientes'">
                    <button type="button" class="enlace" @click="abrir(f.id)">
                      {{ abierta === f.id ? 'Cerrar' : 'Atender' }}
                    </button>
                  </td>
                </tr>
                <tr v-if="abierta === f.id">
                  <td colspan="5">
                    <div class="zona-captura atender">
                      <form
                        v-if="paso === 'rechazar'"
                        @submit.prevent="
                          enviar(
                            `fondeos/${f.id}/rechazar`,
                            'Depósito rechazado',
                            { motivo: texto },
                            true,
                          )
                        "
                      >
                        <label class="form-label" for="pa-motivo-dep">
                          ¿Por qué se rechaza? Lo va a leer el asociado.
                        </label>
                        <input
                          id="pa-motivo-dep"
                          v-model="texto"
                          class="form-input"
                          maxlength="200"
                          autocomplete="off"
                          required
                        />
                        <div class="modal-actions">
                          <button type="button" class="btn-cancel" @click="escribir(null)">
                            Cancelar
                          </button>
                          <button type="submit" class="btn-primary" :disabled="ocupado">
                            Rechazar
                          </button>
                        </div>
                      </form>
                      <template v-else>
                        <p class="nota">
                          Valídalo solo si ya viste en el banco {{ dinero(f.monto) }} con la
                          referencia {{ f.referencia }}. Se suma a su cuenta en ese momento.
                        </p>
                        <div class="botones">
                          <button
                            type="button"
                            class="btn-primary"
                            :disabled="ocupado"
                            @click="
                              enviar(
                                `fondeos/${f.id}/validar`,
                                'Depósito validado',
                                undefined,
                                true,
                              )
                            "
                          >
                            Validar depósito
                          </button>
                          <button
                            type="button"
                            class="btn-cancel"
                            :disabled="ocupado"
                            @click="escribir('rechazar')"
                          >
                            Rechazar
                          </button>
                        </div>
                      </template>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
        <p v-else class="empty-block">No hay depósitos aquí.</p>
      </section>
    </template>
    <button v-else-if="fallo" type="button" class="btn-secondary ancho" @click="cargar">
      Reintentar
    </button>
    <SkeletonList v-else :cantidad="4" />
  </div>
</template>

<style scoped src="../../../components/asociados/seccion.css"></style>
<style scoped>
.filtro {
  margin-bottom: 14px;
}

.tabla {
  min-width: 560px;
}

.tabla-lineas {
  min-width: 0;
  margin-bottom: 10px;
}

.tabla-lineas th {
  width: 36%;
  text-align: left;
}

.tabla-lineas tr:last-child th {
  border-bottom: 0;
}

.tabla-lineas td {
  white-space: normal;
  overflow-wrap: anywhere;
}

.quien {
  max-width: 180px;
  white-space: normal;
}

/* La fila es más ancha que la pantalla: lo que se atiende se queda a la vista. */
.atender {
  position: sticky;
  left: 10px;
  max-width: min(320px, calc(100vw - 58px));
  white-space: normal;
}

.botones {
  display: grid;
  gap: 8px;
}

.subir {
  display: block;
  position: relative;
  text-align: center;
  cursor: pointer;
}

.subir.apagado {
  opacity: 0.5;
}

/* Oculto pero alcanzable: con `display: none` no se llega con el teclado. */
.subir input {
  position: absolute;
  inset: 0;
  width: 100%;
  opacity: 0;
  cursor: pointer;
}
</style>
