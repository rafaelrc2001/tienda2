<script setup lang="ts">
/**
 * Lo que el asociado pide desde «Mi cuenta» (spec 05, 9.2 y 13): que le paguen
 * lo que tiene a favor y que le validen un depósito. Cuánto puede pedir lo dice
 * la API; aquí solo se explica.
 */
import { computed, onMounted, ref } from 'vue'
import { descargarArchivo, ErrorApi, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { dinero, fechaNumerica } from '@/utils/formato'
import { uuid } from '@/utils/uuid'
import type { Liquidacion, SolicitudesAsociado } from '@/api/tipos'
import { conSigno, ESTADOS_FONDEO, ESTADOS_LIQUIDACION } from './cuenta'

const emit = defineEmits<{ cambio: [] }>()

const ui = useUiStore()
const datos = ref<SolicitudesAsociado | null>(null)
const guardando = ref(false)

async function cargar(): Promise<void> {
  try {
    datos.value = await http.get<SolicitudesAsociado>('/asociado/solicitudes')
  } catch (error) {
    ui.errorDeApi(error)
  }
}
onMounted(cargar)

/** Por qué no es todo el saldo. Si es todo, no hay nada que explicar. */
const partes = computed(() => {
  const r = datos.value?.retiro
  if (!r || r.saldo <= 0) return []
  const resta = [
    { texto: 'Depósitos que no has usado', monto: -r.fondeo },
    { texto: 'Apartado por pedidos aceptados', monto: -r.comprometido },
    { texto: 'Ya solicitado', monto: -r.solicitado },
  ].filter((p) => p.monto !== 0)
  return resta.length > 0 ? [{ texto: 'La plataforma te debe', monto: r.saldo }, ...resta] : []
})

/** La clave nace con el formulario: si la red falla y se reintenta, no se duplica. */
const pago = ref<{ monto: number | ''; clave: string } | null>(null)
const deposito = ref<{
  productoId: string
  monto: number | ''
  referencia: string
  clave: string
} | null>(null)

function pedirPago(): void {
  pago.value = { monto: datos.value?.retiro.disponible ?? '', clave: uuid() }
}

function avisarDeposito(): void {
  const cuales = datos.value?.fondeables ?? []
  deposito.value = {
    // Con uno solo no hay nada que elegir.
    productoId: cuales.length === 1 ? cuales[0].productoId : '',
    monto: '',
    referencia: '',
    clave: uuid(),
  }
}

async function enviar(ruta: string, cuerpo: object | null, aviso: string): Promise<void> {
  if (!cuerpo) return
  guardando.value = true
  try {
    datos.value = await http.post<SolicitudesAsociado>(`/asociado/solicitudes/${ruta}`, cuerpo)
    pago.value = null
    deposito.value = null
    ui.exito(aviso)
    emit('cambio')
  } catch (error) {
    ui.errorDeApi(error)
    // Cambió lo que puede pedir: que vea la cifra de ahora.
    if (error instanceof ErrorApi && error.codigo === 'SIN_DISPONIBLE') await cargar()
  } finally {
    guardando.value = false
  }
}

async function verComprobante(l: Liquidacion): Promise<void> {
  try {
    await descargarArchivo(`/asociado/solicitudes/pagos/${l.id}/comprobante`, l.folio)
  } catch (error) {
    ui.errorDeApi(error)
  }
}
</script>

<template>
  <div v-if="datos" class="solicitudes">
    <section>
      <h2 class="titulo">Solicitar pago</h2>
      <p class="puedes">
        Puedes solicitar <strong>{{ dinero(datos.retiro.disponible) }}</strong>
      </p>
      <div v-if="partes.length > 0" class="tabla-envoltorio">
        <table class="tabla corta">
          <tbody>
            <tr v-for="p in partes" :key="p.texto">
              <td>{{ p.texto }}</td>
              <td class="num">{{ conSigno(p.monto) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <template v-if="datos.retiro.disponible > 0">
        <p v-if="!datos.beneficiario" class="nota falta">
          Para solicitarlo, primero escribe en «Pagos» a nombre de quién se paga.
        </p>
        <button
          v-else-if="!pago"
          type="button"
          class="btn-primary ancho"
          :disabled="deposito !== null"
          @click="pedirPago"
        >
          Solicitar pago
        </button>
        <form
          v-else
          class="zona-captura forma"
          @submit.prevent="enviar('pagos', pago, 'Pago solicitado')"
        >
          <p class="nota">Se paga a nombre de {{ datos.beneficiario }}.</p>
          <label class="form-label" for="so-monto">Importe</label>
          <input
            id="so-monto"
            v-model.number="pago.monto"
            class="form-input"
            type="number"
            inputmode="decimal"
            min="0.01"
            :max="datos.retiro.disponible"
            step="0.01"
            required
          />
          <div class="modal-actions">
            <button type="button" class="btn-cancel" @click="pago = null">Cancelar</button>
            <button type="submit" class="btn-primary" :disabled="guardando">
              {{ guardando ? 'Enviando…' : 'Solicitar' }}
            </button>
          </div>
        </form>
      </template>

      <div v-if="datos.liquidaciones.length > 0" class="tabla-envoltorio lista">
        <table class="tabla ancha">
          <thead>
            <tr>
              <th>Solicitud</th>
              <th class="num">Importe</th>
              <th>Estado</th>
              <th>Comprobante</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="l in datos.liquidaciones" :key="l.id">
              <td>
                <span class="folio">{{ l.folio }}</span>
                <span class="sub">{{ fechaNumerica(l.creadoEn) }}</span>
              </td>
              <td class="num">
                <strong>{{ dinero(l.monto) }}</strong>
              </td>
              <td class="estado">
                <span class="mini-tag">{{ ESTADOS_LIQUIDACION[l.estado] }}</span>
                <span v-if="l.motivo" class="sub">{{ l.motivo }}</span>
                <span v-if="l.pagadaEn" class="sub">{{ fechaNumerica(l.pagadaEn) }}</span>
                <span v-if="l.referencia" class="sub">Ref. {{ l.referencia }}</span>
              </td>
              <td>
                <button
                  v-if="l.tieneComprobante"
                  type="button"
                  class="enlace"
                  @click="verComprobante(l)"
                >
                  Descargar
                </button>
                <template v-else>—</template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="datos.fondeables.length > 0 || datos.fondeos.length > 0">
      <h2 class="titulo">Depósitos</h2>
      <template v-if="datos.fondeables.length > 0">
        <button
          v-if="!deposito"
          type="button"
          class="btn-secondary ancho"
          :disabled="pago !== null"
          @click="avisarDeposito"
        >
          Avisar de un depósito
        </button>
        <form
          v-else
          class="zona-captura forma"
          @submit.prevent="enviar('fondeos', deposito, 'Depósito enviado a validar')"
        >
          <p class="nota">Se suma a tu cuenta cuando la plataforma confirme que llegó.</p>
          <label class="form-label" for="so-producto">Para qué es el depósito</label>
          <select id="so-producto" v-model="deposito.productoId" class="form-input" required>
            <option value="" disabled>Elige</option>
            <option v-for="p in datos.fondeables" :key="p.productoId" :value="p.productoId">
              {{ p.nombre }}{{ p.bonificacion > 0 ? ` · bonifica ${p.bonificacion}%` : '' }}
            </option>
          </select>
          <label class="form-label" for="so-deposito">Importe depositado</label>
          <input
            id="so-deposito"
            v-model.number="deposito.monto"
            class="form-input"
            type="number"
            inputmode="decimal"
            min="0.01"
            max="1000000"
            step="0.01"
            required
          />
          <label class="form-label" for="so-referencia">Referencia del depósito</label>
          <input
            id="so-referencia"
            v-model="deposito.referencia"
            class="form-input"
            minlength="4"
            maxlength="80"
            autocomplete="off"
            autocapitalize="characters"
            required
          />
          <div class="modal-actions">
            <button type="button" class="btn-cancel" @click="deposito = null">Cancelar</button>
            <button type="submit" class="btn-primary" :disabled="guardando">
              {{ guardando ? 'Enviando…' : 'Enviar' }}
            </button>
          </div>
        </form>
      </template>

      <div v-if="datos.fondeos.length > 0" class="tabla-envoltorio lista">
        <table class="tabla ancha">
          <thead>
            <tr>
              <th>Depósito</th>
              <th class="num">Importe</th>
              <th>Estado</th>
              <th>Para</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="f in datos.fondeos" :key="f.id">
              <td>
                <span class="folio">{{ f.referencia }}</span>
                <span class="sub">{{ fechaNumerica(f.creadoEn) }}</span>
              </td>
              <td class="num">
                <strong>{{ dinero(f.monto) }}</strong>
              </td>
              <td class="estado">
                <span class="mini-tag">{{ ESTADOS_FONDEO[f.estado] }}</span>
                <span v-if="f.motivo" class="sub">{{ f.motivo }}</span>
              </td>
              <td>{{ f.producto }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<style scoped src="./seccion.css"></style>
<style scoped>
.solicitudes {
  margin: 16px 0 20px;
}

.puedes {
  margin: 0 0 8px;
  font-size: 13px;
}

.falta {
  margin: 8px 0 0;
}

.forma,
.lista {
  margin-top: 10px;
}

.tabla.corta {
  min-width: 0;
}

.tabla.ancha {
  min-width: 460px;
}

.estado {
  max-width: 200px;
  white-space: normal;
}
</style>
