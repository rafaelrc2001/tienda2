<script setup lang="ts">
/**
 * Acceso al Centro de Asociados: WhatsApp y un código de 6 dígitos.
 *
 * Un número nuevo abre su registro, así que no hay pantalla de alta aparte.
 * Con `AUTH_OTP_BYPASS` la API manda el código y se entra de largo.
 */
import { ref } from 'vue'
import { apiAuth } from '@/api/auth'
import { ErrorApi } from '@/api/http'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'

const emit = defineEmits<{ volver: []; listo: [] }>()

const auth = useAuthStore()
const ui = useUiStore()
const paso = ref<'telefono' | 'codigo'>('telefono')
const telefono = ref('')
const codigo = ref('')
const enviando = ref(false)
const error = ref('')

async function intentar(hacer: () => Promise<void>): Promise<void> {
  enviando.value = true
  error.value = ''
  try {
    await hacer()
  } catch (fallo) {
    error.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos completar la operación.'
  } finally {
    enviando.value = false
  }
}

const pedirCodigo = (): Promise<void> =>
  intentar(async () => {
    const r = await apiAuth.solicitarCodigoAsociado(telefono.value.trim())
    if (r.codigoAutomatico) {
      await auth.entrarComoAsociado(telefono.value.trim(), r.codigoAutomatico)
      emit('listo')
      return
    }
    ui.info(`Te enviamos un código. Vence en ${r.expiraEnMinutos} minutos.`)
    codigo.value = ''
    paso.value = 'codigo'
  })

const verificar = (): Promise<void> =>
  intentar(async () => {
    await auth.entrarComoAsociado(telefono.value.trim(), codigo.value.trim())
    emit('listo')
  })
</script>

<template>
  <form v-if="paso === 'telefono'" @submit.prevent="pedirCodigo">
    <button type="button" class="volver" @click="emit('volver')">← Elegir otro modo</button>
    <p class="titulo">Centro de Asociados</p>
    <p class="nota">Entra con tu WhatsApp. Si es tu primera vez, aquí empieza tu registro.</p>

    <label class="form-label" for="la-telefono">Número de WhatsApp</label>
    <input
      id="la-telefono"
      v-model="telefono"
      class="form-input"
      :class="{ 'is-invalid': error }"
      type="tel"
      autocomplete="tel"
      placeholder="Ej. 9211234567"
    />
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <button type="submit" class="btn-primary ancho" :disabled="enviando">
      {{ enviando ? 'Enviando…' : 'Continuar' }}
    </button>
  </form>

  <form v-else @submit.prevent="verificar">
    <button type="button" class="volver" @click="paso = 'telefono'">← Cambiar número</button>
    <p class="titulo">Escribe tu código</p>
    <p class="nota">Te mandamos un código de 6 dígitos a {{ telefono }}.</p>

    <label class="form-label" for="la-codigo">Código de verificación</label>
    <input
      id="la-codigo"
      v-model="codigo"
      class="form-input"
      :class="{ 'is-invalid': error }"
      inputmode="numeric"
      autocomplete="one-time-code"
      maxlength="6"
      placeholder="000000"
    />
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <button type="submit" class="btn-primary ancho" :disabled="enviando">
      {{ enviando ? 'Verificando…' : 'Entrar' }}
    </button>
    <button type="button" class="volver reenviar" :disabled="enviando" @click="pedirCodigo">
      No me llegó, enviar otro código
    </button>
  </form>
</template>

<style scoped>
.volver {
  display: block;
  background: none;
  border: none;
  padding: 0;
  margin-bottom: 16px;
  color: var(--terracotta-dark);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  cursor: pointer;
}

.reenviar {
  width: 100%;
  margin: 0;
  padding: 14px 4px 0;
}

.titulo {
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 16px;
  margin: 0 0 6px;
}

.nota {
  font-size: 12.5px;
  color: var(--muted);
  margin: 0 0 18px;
}

.ancho {
  width: 100%;
  margin-top: 6px;
}
</style>
