<script setup lang="ts">
/**
 * Centro de Asociados → «Categorías».
 *
 * Los tres interruptores son el punto de partida de un producto nuevo: cambiar
 * uno aquí no toca los productos que ya existen, que deciden lo suyo.
 */
import { ref } from 'vue'
import { http } from '@/api/http'
import { useUiStore } from '@/stores/ui'
import type { CategoriaPlataforma } from '@/api/tipos'

defineProps<{ categorias: CategoriaPlataforma[] }>()
const emit = defineEmits<{ actualizadas: [categorias: CategoriaPlataforma[]] }>()

const ui = useUiStore()
const nombre = ref('')
const guardando = ref(false)

const REGLAS = [
  { campo: 'requiereInventario', titulo: 'Inventario' },
  { campo: 'permiteAsignacion', titulo: 'Asignación' },
  { campo: 'requiereFondeo', titulo: 'Saldo operativo' },
  { campo: 'activa', titulo: 'Activa' },
] as const

async function crear(): Promise<void> {
  if (nombre.value.trim().length < 2) {
    ui.error('Escribe el nombre de la categoría.')
    return
  }
  guardando.value = true
  try {
    const lista = await http.post<CategoriaPlataforma[]>('/admin/asociados/categorias', {
      nombre: nombre.value.trim(),
    })
    emit('actualizadas', lista)
    nombre.value = ''
    ui.exito('Categoría creada')
  } catch (fallo) {
    ui.errorDeApi(fallo)
  } finally {
    guardando.value = false
  }
}

async function cambiar(
  categoria: CategoriaPlataforma,
  campo: (typeof REGLAS)[number]['campo'],
  casilla: HTMLInputElement,
): Promise<void> {
  guardando.value = true
  try {
    const lista = await http.patch<CategoriaPlataforma[]>(
      `/admin/asociados/categorias/${categoria.clave}`,
      { [campo]: casilla.checked },
    )
    emit('actualizadas', lista)
  } catch (fallo) {
    // Vue no repinta la casilla si el dato no cambió: se regresa a mano.
    casilla.checked = categoria[campo]
    ui.errorDeApi(fallo)
  } finally {
    guardando.value = false
  }
}
</script>

<template>
  <div>
    <form class="zona-captura alta" @submit.prevent="crear">
      <div class="campo">
        <label class="form-label" for="ca-nombre">Nueva categoría</label>
        <input
          id="ca-nombre"
          v-model="nombre"
          class="form-input"
          maxlength="60"
          autocomplete="off"
          placeholder="Ej. Servicios del hogar"
        />
      </div>
      <button type="submit" class="btn-primary" :disabled="guardando">Agregar</button>
    </form>

    <p class="nota">Las casillas son las reglas con las que nace un producto nuevo.</p>

    <div class="tabla-envoltorio">
      <table class="tabla">
        <thead>
          <tr>
            <th>Categoría</th>
            <th class="num">Productos</th>
            <th v-for="r in REGLAS" :key="r.campo">{{ r.titulo }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="c in categorias" :key="c.clave">
            <td>
              <span class="folio">{{ c.nombre }}</span>
            </td>
            <td class="num">{{ c.totalProductos }}</td>
            <td v-for="r in REGLAS" :key="r.campo">
              <label class="switch">
                <input
                  type="checkbox"
                  :checked="c[r.campo]"
                  :disabled="guardando"
                  :aria-label="`${r.titulo}: ${c.nombre}`"
                  @change="cambiar(c, r.campo, $event.target as HTMLInputElement)"
                />
                <span class="slider-switch" />
              </label>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.alta {
  display: flex;
  align-items: flex-end;
  gap: 10px;
}

.campo {
  flex: 1;
  min-width: 0;
}

.nota {
  font-size: 11.5px;
  color: var(--muted);
  margin: 12px 0 8px;
}

.tabla {
  min-width: 620px;
}

/* En `.toggle-row` lo estira el flex; suelto en una celda no toma su ancho. */
.switch {
  display: inline-block;
}
</style>
