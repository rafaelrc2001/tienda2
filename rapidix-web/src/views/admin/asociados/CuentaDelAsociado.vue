<script setup lang="ts">
/**
 * Administración financiera de un asociado (spec 05, 14.3): su límite de deuda
 * y los ajustes justificados, encima de la misma cuenta que ve él.
 */
import { ref } from 'vue'
import { ErrorApi, http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import { uuid } from '@/utils/uuid'
import SeccionCuenta from '@/components/asociados/SeccionCuenta.vue'
import type { CuentaAsociado } from '@/api/tipos'

const props = defineProps<{ ruta: string }>()
const emit = defineEmits<{ cambio: [] }>()

const ui = useUiStore()
const cuenta = ref<CuentaAsociado | null>(null)
const seccion = ref<InstanceType<typeof SeccionCuenta> | null>(null)
const guardando = ref(false)

const limite = ref<number | ''>('')
function alLeer(nueva: CuentaAsociado): void {
  // Cambiar de periodo no debe tirar lo que se está escribiendo.
  if (!cuenta.value || limite.value === cuenta.value.limiteDeuda) limite.value = nueva.limiteDeuda
  cuenta.value = nueva
}

async function enviar(hacer: () => Promise<unknown>, aviso: string): Promise<boolean> {
  guardando.value = true
  try {
    await hacer()
    ui.exito(aviso)
    emit('cambio')
    await seccion.value?.cargar()
    return true
  } catch (fallo) {
    ui.errorDeApi(fallo)
    // Ya entró con otros datos: lo que se escriba ahora es otro movimiento.
    const abierto = ajuste.value ?? deposito.value
    if (fallo instanceof ErrorApi && fallo.codigo === 'MOVIMIENTO_DISTINTO' && abierto) {
      abierto.clave = uuid()
      await seccion.value?.cargar()
    }
    return false
  } finally {
    guardando.value = false
  }
}

const guardarLimite = (): Promise<boolean> =>
  enviar(
    () => http.put(`${props.ruta}/cuenta/limite`, { limite: limite.value }),
    'Límite de deuda guardado',
  )

interface Ajuste {
  tipo: 'ABONO' | 'CARGO'
  monto: number | ''
  categoria: string
  referencia: string
  justificacion: string
  /** Nace con el formulario: si la red falla y se reintenta, no se duplica. */
  clave: string
}
const ajuste = ref<Ajuste | null>(null)

function abrirAjuste(): void {
  ajuste.value = {
    tipo: 'ABONO',
    monto: '',
    categoria: '',
    referencia: '',
    justificacion: '',
    clave: uuid(),
  }
}

interface Deposito {
  productoId: string
  monto: number | ''
  referencia: string
  clave: string
}
const deposito = ref<Deposito | null>(null)

function abrirDeposito(): void {
  deposito.value = {
    // Con uno solo no hay nada que elegir.
    productoId: cuenta.value?.fondeables?.length === 1 ? cuenta.value.fondeables[0].productoId : '',
    monto: '',
    referencia: '',
    clave: uuid(),
  }
}

async function guardarDeposito(): Promise<void> {
  const hecho = await enviar(
    () => http.post(`${props.ruta}/cuenta/depositos`, deposito.value ?? undefined),
    'Depósito registrado',
  )
  if (hecho) deposito.value = null
}

async function guardarAjuste(): Promise<void> {
  if (!ajuste.value) return
  const { categoria, referencia, ...datos } = ajuste.value
  const hecho = await enviar(
    () =>
      http.post(`${props.ruta}/cuenta/ajustes`, {
        ...datos,
        ...(categoria && { categoria }),
        ...(referencia && { referencia }),
      }),
    'Ajuste registrado',
  )
  if (hecho) ajuste.value = null
}
</script>

<template>
  <div>
    <template v-if="cuenta">
      <form class="zona-captura bloque" @submit.prevent="guardarLimite">
        <label class="form-label" for="ca-limite">Límite de deuda</label>
        <div class="renglon">
          <input
            id="ca-limite"
            v-model.number="limite"
            class="form-input"
            type="number"
            inputmode="decimal"
            min="0"
            step="0.01"
          />
          <button
            v-if="limite !== '' && limite !== cuenta.limiteDeuda"
            type="submit"
            class="btn-primary"
            :disabled="guardando"
          >
            Guardar
          </button>
        </div>
      </form>

      <div v-if="!ajuste && !deposito" class="botones">
        <button
          v-if="cuenta.fondeables?.length"
          type="button"
          class="btn-secondary"
          @click="abrirDeposito"
        >
          Registrar un depósito
        </button>
        <button type="button" class="btn-secondary" @click="abrirAjuste">
          Registrar un ajuste
        </button>
      </div>
      <form v-else-if="deposito" class="zona-captura" @submit.prevent="guardarDeposito">
        <label class="form-label" for="de-producto">Para qué es el depósito</label>
        <select id="de-producto" v-model="deposito.productoId" class="form-input" required>
          <option value="" disabled>Elige</option>
          <option v-for="p in cuenta.fondeables" :key="p.productoId" :value="p.productoId">
            {{ p.nombre }}{{ p.bonificacion > 0 ? ` · bonifica ${p.bonificacion}%` : '' }}
          </option>
        </select>
        <label class="form-label" for="de-monto">Importe recibido</label>
        <input
          id="de-monto"
          v-model.number="deposito.monto"
          class="form-input"
          type="number"
          inputmode="decimal"
          min="0.01"
          max="1000000"
          step="0.01"
          required
        />
        <label class="form-label" for="de-referencia">Referencia del depósito</label>
        <input
          id="de-referencia"
          v-model="deposito.referencia"
          class="form-input"
          minlength="4"
          maxlength="80"
          autocomplete="off"
          required
        />
        <div class="modal-actions">
          <button type="button" class="btn-cancel" @click="deposito = null">Cancelar</button>
          <button type="submit" class="btn-primary" :disabled="guardando">Registrar</button>
        </div>
      </form>
      <form v-else-if="ajuste" class="zona-captura" @submit.prevent="guardarAjuste">
        <label class="form-label" for="ca-tipo">Tipo de ajuste</label>
        <select id="ca-tipo" v-model="ajuste.tipo" class="form-input">
          <option value="ABONO">Abono: a favor del asociado</option>
          <option value="CARGO">Cargo: en contra del asociado</option>
        </select>
        <label class="form-label" for="ca-monto">Importe</label>
        <input
          id="ca-monto"
          v-model.number="ajuste.monto"
          class="form-input"
          type="number"
          inputmode="decimal"
          min="0.01"
          step="0.01"
          required
        />
        <label class="form-label" for="ca-justificacion">
          Justificación (la va a leer el asociado)
        </label>
        <input
          id="ca-justificacion"
          v-model="ajuste.justificacion"
          class="form-input"
          minlength="5"
          maxlength="200"
          autocomplete="off"
          required
        />
        <label class="form-label" for="ca-categoria">Categoría (opcional)</label>
        <select id="ca-categoria" v-model="ajuste.categoria" class="form-input">
          <option value="">Ninguna</option>
          <option
            v-for="c in cuenta.categorias.filter((x) => x.clave)"
            :key="c.clave ?? ''"
            :value="c.clave"
          >
            {{ c.nombre }}
          </option>
        </select>
        <label class="form-label" for="ca-referencia">Referencia (opcional)</label>
        <input
          id="ca-referencia"
          v-model="ajuste.referencia"
          class="form-input"
          maxlength="80"
          autocomplete="off"
        />
        <div class="modal-actions">
          <button type="button" class="btn-cancel" @click="ajuste = null">Cancelar</button>
          <button type="submit" class="btn-primary" :disabled="guardando">Registrar</button>
        </div>
      </form>
    </template>

    <SeccionCuenta
      ref="seccion"
      class="cuenta"
      :ruta="ruta"
      panel
      @cuenta="alLeer"
      @cambio="emit('cambio')"
    />
  </div>
</template>

<style scoped>
.bloque {
  margin-bottom: 10px;
}

.renglon {
  display: flex;
  gap: 8px;
}

.renglon .form-input {
  flex: 1;
  min-width: 0;
  margin: 0;
}

.renglon .btn-primary {
  flex-shrink: 0;
  width: auto;
}

.botones {
  display: grid;
  gap: 8px;
}

.cuenta {
  margin-top: 14px;
}
</style>
