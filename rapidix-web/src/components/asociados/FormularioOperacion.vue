<script setup lang="ts">
/**
 * Pedir una recarga o el pago de un recibo (spec 05, 7.5).
 *
 * Se cobra al confirmar y va a un número que se escribe a mano: por eso antes se
 * enseña lo escrito. La clave nace al revisar: si la red falla y se reintenta es
 * la misma operación, y si se corrige algo ya es otra.
 */
import { computed, ref } from 'vue'
import { dinero } from '@/utils/formato'
import { uuid } from '@/utils/uuid'
import type { OperacionDisponible, SolicitudOperacion } from '@/api/tipos'

const props = defineProps<{ producto: OperacionDisponible; ocupado: boolean }>()
const emit = defineEmits<{ cerrar: []; enviar: [solicitud: SolicitudOperacion] }>()

const importe = ref<number | ''>('')
const cuenta = ref('')
/** Lleno mientras se confirma. */
const clave = ref<string | null>(null)
const aCobrar = computed(() => props.producto.precio ?? Number(importe.value))

function confirmar(): void {
  if (!clave.value) return
  emit('enviar', {
    productoId: props.producto.productoId,
    ...(props.producto.precio === null && { importe: Number(importe.value) }),
    cuenta: cuenta.value,
    clave: clave.value,
  })
}
</script>

<template>
  <form v-if="!clave" class="zona-captura" @submit.prevent="clave = uuid()">
    <p class="cual">{{ producto.nombre }}</p>
    <p class="disponible">Puedes usar {{ dinero(producto.disponible) }}</p>
    <label class="form-label" for="op-cuenta">Número o referencia del recibo</label>
    <input
      id="op-cuenta"
      v-model="cuenta"
      class="form-input"
      minlength="4"
      maxlength="60"
      autocomplete="off"
      autocapitalize="characters"
      required
    />
    <template v-if="producto.precio === null">
      <label class="form-label" for="op-importe">Importe</label>
      <input
        id="op-importe"
        v-model.number="importe"
        class="form-input"
        type="number"
        inputmode="decimal"
        min="0.01"
        max="100000"
        step="0.01"
        required
      />
    </template>
    <div class="modal-actions">
      <button type="button" class="btn-cancel" @click="emit('cerrar')">Cancelar</button>
      <button type="submit" class="btn-primary">Revisar</button>
    </div>
  </form>

  <form v-else class="zona-captura" @submit.prevent="confirmar">
    <p class="cual">Revisa antes de confirmar</p>
    <div class="tabla-envoltorio">
      <table class="tabla ficha">
        <tbody>
          <tr>
            <th>Producto</th>
            <td>{{ producto.nombre }}</td>
          </tr>
          <tr>
            <th>Número</th>
            <td>
              <strong>{{ cuenta }}</strong>
            </td>
          </tr>
          <tr>
            <th>Importe</th>
            <td>
              <strong>{{ dinero(aCobrar) }}</strong>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="modal-actions">
      <button type="button" class="btn-cancel" :disabled="ocupado" @click="clave = null">
        Corregir
      </button>
      <button type="submit" class="btn-primary" :disabled="ocupado">
        {{ ocupado ? 'Enviando…' : 'Confirmar' }}
      </button>
    </div>
  </form>
</template>

<style scoped>
.cual {
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 13px;
  color: var(--ink);
  margin: 0 0 4px;
}

.disponible {
  font-size: 12px;
  color: var(--muted);
  margin: 0 0 10px;
}

.ficha th {
  width: 32%;
  padding: 10px 12px;
  text-align: left;
}

.ficha td {
  white-space: normal;
  overflow-wrap: anywhere;
}

.modal-actions {
  margin-top: 10px;
}
</style>
