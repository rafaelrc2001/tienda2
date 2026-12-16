<script setup lang="ts">
/**
 * La ciudad del cliente en la barra de las pantallas de servicio. De dónde
 * sale y en qué orden lo explica `stores/ubicacion.ts`.
 *
 * Es un botón: tocarlo pide el GPS y la actualiza. Si falla se avisa con un
 * toast y se deja la ciudad que ya hubiera; nunca se queda vacía la barra.
 */
import { computed, onMounted } from 'vue'
import { useUbicacionStore } from '@/stores/ubicacion'
import { useUiStore } from '@/stores/ui'

defineProps<{ pinNaranja?: boolean }>()

const ubicacion = useUbicacionStore()
const ui = useUiStore()

onMounted(() => {
  void ubicacion.cargar()
})

const etiqueta = computed(() => {
  if (ubicacion.texto) return ubicacion.texto
  return ubicacion.buscando ? 'Ubicando…' : 'Activar ubicación'
})

async function actualizar(): Promise<void> {
  await ubicacion.usarGps()
  if (ubicacion.error) ui.mostrar(ubicacion.error, 'error')
}
</script>

<template>
  <button
    type="button"
    class="ubicacion"
    :class="{ 'pin-naranja': pinNaranja, pendiente: !ubicacion.texto }"
    :disabled="ubicacion.buscando"
    :aria-label="ubicacion.texto ? `Ubicación: ${ubicacion.texto}. Toca para actualizar` : etiqueta"
    @click="actualizar"
  >
    <svg class="pin" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"
      />
    </svg>
    <span class="texto">{{ etiqueta }}</span>
  </button>
</template>

<style scoped>
.ubicacion {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
  max-width: 100%;
  padding: 0;
  background: none;
  border: none;
  font-family: var(--font-body);
  font-size: 12px;
  color: var(--muted);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.ubicacion:active:not(:disabled) {
  opacity: 0.6;
}

/* Mientras busca no se toca, pero tampoco se ve apagado: sigue diciendo dónde está. */
.ubicacion:disabled {
  cursor: progress;
}

/* Sin ciudad todavía, la invitación a activarla se marca como algo que tocar. */
.ubicacion.pendiente .texto {
  color: var(--terracotta-dark);
  font-weight: 600;
}

/* Nombres largos («San Pedro Garza García, NL») se cortan en vez de empujar el título. */
.texto {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pin {
  width: 13px;
  height: 13px;
  fill: var(--muted);
  flex-shrink: 0;
}

.pin-naranja .pin {
  fill: var(--orange);
}
</style>
