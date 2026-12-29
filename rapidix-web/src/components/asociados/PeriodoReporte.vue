<script setup lang="ts">
/**
 * «Desde» y «Hasta». Son días del negocio: vacíos, la API contesta lo que va
 * del mes y dice cuáles fueron.
 */
const desde = defineModel<string>('desde', { required: true })
const hasta = defineModel<string>('hasta', { required: true })
const emit = defineEmits<{ cambio: [] }>()

/** Al revés no se manda: la otra punta se mueve al día que se acaba de elegir. */
function alCambiar(cual: 'desde' | 'hasta'): void {
  if (desde.value && hasta.value && desde.value > hasta.value) {
    if (cual === 'desde') hasta.value = desde.value
    else desde.value = hasta.value
  }
  emit('cambio')
}
</script>

<template>
  <div class="dos">
    <div>
      <label class="form-label" for="pr-desde">Desde</label>
      <input
        id="pr-desde"
        v-model="desde"
        class="form-input"
        type="date"
        @change="alCambiar('desde')"
      />
    </div>
    <div>
      <label class="form-label" for="pr-hasta">Hasta</label>
      <input
        id="pr-hasta"
        v-model="hasta"
        class="form-input"
        type="date"
        @change="alCambiar('hasta')"
      />
    </div>
  </div>
</template>

<style scoped>
.dos {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.dos > div {
  min-width: 0;
}

/* Safari de iPhone le da a la fecha un ancho propio que se sale de su columna. */
.dos .form-input {
  width: 100%;
  min-width: 0;
  appearance: none;
  -webkit-appearance: none;
}
</style>
