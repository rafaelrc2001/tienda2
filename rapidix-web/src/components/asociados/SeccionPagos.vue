<script setup lang="ts">
/**
 * Datos para recibir pagos (spec 05, 3.2).
 *
 * El número de tarjeta no se pide todavía: hace falta un proveedor de pagos que
 * lo convierta en token, y guardarlo en claro es justo lo que el documento prohíbe.
 */
import { ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import type { PerfilAsociado } from '@/api/tipos'

const props = defineProps<{ perfil: PerfilAsociado; ruta: string; bloqueado: boolean }>()
const emit = defineEmits<{ cambio: [perfil: PerfilAsociado] }>()

const ui = useUiStore()
const beneficiario = ref(props.perfil.beneficiario ?? '')
const guardando = ref(false)

async function guardar(): Promise<void> {
  guardando.value = true
  try {
    const perfil = await http.put<PerfilAsociado>(`${props.ruta}/pagos`, {
      beneficiario: beneficiario.value,
    })
    emit('cambio', perfil)
    ui.exito('Datos de pago guardados')
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    guardando.value = false
  }
}
</script>

<template>
  <section>
    <h2 class="titulo">Datos para recibir pagos</h2>
    <form @submit.prevent="guardar">
      <fieldset class="zona-captura" :disabled="bloqueado">
        <label class="form-label" for="sp-beneficiario">Nombre del beneficiario</label>
        <input
          id="sp-beneficiario"
          v-model="beneficiario"
          class="form-input"
          maxlength="120"
          autocomplete="off"
        />
        <label class="form-label" for="sp-tarjeta">Número de tarjeta</label>
        <input
          id="sp-tarjeta"
          class="form-input"
          disabled
          :value="perfil.tarjetaEnmascarada ?? 'Aún no disponible'"
        />
        <p v-if="!perfil.tarjetaEnmascarada" class="nota">
          Se podrá registrar cuando esté activo el servicio de pagos que la protege. No la mandes
          por mensaje.
        </p>
      </fieldset>
      <button type="submit" class="btn-primary ancho" :disabled="bloqueado || guardando">
        Guardar
      </button>
    </form>
  </section>
</template>

<style scoped src="./seccion.css"></style>
