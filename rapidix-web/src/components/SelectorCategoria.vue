<script setup lang="ts">
/**
 * Campo de categoría: se elige de la lista o se escribe una nueva.
 *
 * No es un `<datalist>`: el navegador solo enseña lo que coincide con el texto
 * del campo, así que con una categoría ya puesta tocarlo no abría nada, y en
 * Safari de iPhone es todavía más irregular.
 */
import { computed, ref } from 'vue'
import { normalizar } from '@/utils/busqueda'

const props = defineProps<{
  opciones: string[]
  id?: string
  placeholder?: string
  invalido?: boolean
}>()

const categoria = defineModel<string>({ required: true })

const entrada = ref<HTMLInputElement | null>(null)
const abierta = ref(false)
/** Solo lo que se escribe filtra: al abrir se ve la lista entera, aunque haya una elegida. */
const filtrando = ref(false)
const activa = ref(-1)

const visibles = computed(() => {
  const termino = normalizar(categoria.value.trim())
  if (!filtrando.value || !termino) return props.opciones
  return props.opciones.filter((o) => normalizar(o).includes(termino))
})

function abrir(): void {
  if (abierta.value) return
  filtrando.value = false
  activa.value = -1
  abierta.value = true
}

function cerrar(): void {
  abierta.value = false
}

/** La flecha: abre y deja el cursor en el campo, o cierra. */
function alternar(): void {
  if (abierta.value) {
    cerrar()
    return
  }
  entrada.value?.focus()
  abrir()
}

function alEscribir(): void {
  abierta.value = true
  filtrando.value = true
  activa.value = -1
}

function elegir(opcion: string): void {
  categoria.value = opcion
  cerrar()
}

function alTeclear(evento: KeyboardEvent): void {
  if (evento.key === 'ArrowDown') {
    evento.preventDefault()
    abrir()
    activa.value = Math.min(activa.value + 1, visibles.value.length - 1)
  } else if (evento.key === 'ArrowUp') {
    evento.preventDefault()
    activa.value = Math.max(activa.value - 1, 0)
  } else if (evento.key === 'Enter') {
    // Sin opción marcada se queda lo escrito: así se estrena una categoría.
    evento.preventDefault()
    const opcion = visibles.value[activa.value]
    if (abierta.value && opcion) elegir(opcion)
    else cerrar()
  } else if (evento.key === 'Escape' && abierta.value) {
    evento.stopPropagation()
    cerrar()
  }
}
</script>

<template>
  <div class="selector-categoria">
    <input
      :id="id"
      ref="entrada"
      v-model="categoria"
      class="form-input"
      :class="{ 'is-invalid': invalido }"
      autocomplete="off"
      role="combobox"
      :aria-expanded="abierta"
      :placeholder="placeholder"
      @focus="abrir"
      @click="abrir"
      @input="alEscribir"
      @blur="cerrar"
      @keydown="alTeclear"
    />
    <!-- mousedown y no click: el blur del campo cerraría la lista antes. -->
    <button
      type="button"
      class="flecha"
      tabindex="-1"
      :aria-label="abierta ? 'Cerrar las categorías' : 'Ver las categorías'"
      @mousedown.prevent="alternar"
    >
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5L6 8l3.5-3.5" /></svg>
    </button>

    <ul v-if="abierta" class="opciones" role="listbox" @mousedown.prevent>
      <li
        v-for="(opcion, i) in visibles"
        :key="opcion"
        role="option"
        :aria-selected="opcion === categoria"
        :class="{ activa: i === activa, elegida: opcion === categoria }"
        @click="elegir(opcion)"
        @mouseenter="activa = i"
      >
        {{ opcion }}
      </li>
      <li v-if="visibles.length === 0" class="aviso">
        {{
          categoria.trim()
            ? `«${categoria.trim()}» se dará de alta como categoría nueva.`
            : 'Todavía no hay categorías: escribe una nueva.'
        }}
      </li>
    </ul>
  </div>
</template>

<style scoped>
.selector-categoria {
  position: relative;
  margin-bottom: 10px;
}

.selector-categoria .form-input {
  margin-bottom: 0;
  padding-right: 44px;
}

.flecha {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  background: none;
  border: none;
  color: var(--ink);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.flecha svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* Como la lista de SelectorClaveSat. */
.opciones {
  position: absolute;
  z-index: 5;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  max-height: 240px;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  margin: 0;
  padding: 4px;
  list-style: none;
  background: var(--white);
  border: 1.5px solid var(--line);
  border-radius: 11px;
  box-shadow: var(--shadow);
}

.opciones li {
  padding: 11px 10px;
  border-radius: 8px;
  font-size: 13px;
  color: var(--ink);
  cursor: pointer;
}

.opciones li.activa {
  background: var(--cream);
}

.opciones li.elegida {
  font-weight: 700;
  color: var(--terracotta-dark);
}

.opciones li.aviso {
  color: var(--muted);
  cursor: default;
}
</style>
