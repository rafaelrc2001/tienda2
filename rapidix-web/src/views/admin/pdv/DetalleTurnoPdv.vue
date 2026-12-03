<script setup lang="ts">
/**
 * PDV → Corte de caja → un turno: lo que pasó en él, como lo ve Finanzas en
 * su corte de caja, pero solo para leer.
 *
 * No hay «Aceptar dinero» ni ningún otro botón: aceptar el efectivo es de
 * Finanzas, y la API tampoco lo permite desde el punto de venta. Por eso
 * `IngresosDelTurno` va sin nada en su hueco de acciones.
 *
 * Tres desplegables que nacen cerrados: los pedidos, lo vendido por producto
 * y los ingresos. Cuáles quedan abiertos se recuerda mientras se navega
 * (`seccionesDelTurno.ts`).
 */
import { onMounted, ref } from 'vue'
import { ErrorApi, http } from '@/api/http'
import SkeletonList from '@/components/SkeletonList.vue'
import EncabezadoTurno from '@/components/corte-caja/EncabezadoTurno.vue'
import IngresosDelTurno from '@/components/corte-caja/IngresosDelTurno.vue'
import TablaPedidosDelTurno from '@/components/corte-caja/TablaPedidosDelTurno.vue'
import { alternarSeccion, seccionesAbiertas, type SeccionDelTurno } from './seccionesDelTurno'
import type { TurnoPdvConPedidos } from '@/api/tipos'

const props = defineProps<{ turnoId: string }>()
defineEmits<{ volver: [] }>()

const turno = ref<TurnoPdvConPedidos | null>(null)
const cargando = ref(true)
const error = ref('')

async function cargar(): Promise<void> {
  cargando.value = true
  error.value = ''
  try {
    turno.value = await http.get<TurnoPdvConPedidos>(`/admin/pdv/turnos/${props.turnoId}`)
  } catch (fallo) {
    error.value = fallo instanceof ErrorApi ? fallo.message : 'No pudimos cargar el turno.'
  } finally {
    cargando.value = false
  }
}

onMounted(cargar)

function abierta(seccion: SeccionDelTurno): boolean {
  return seccionesAbiertas.has(seccion)
}
</script>

<template>
  <div class="detalle-turno">
    <button type="button" class="volver" @click="$emit('volver')">← Turnos</button>

    <SkeletonList v-if="cargando" :cantidad="3" />

    <p v-else-if="error" class="form-error">
      {{ error }}
      <button type="button" class="enlace" @click="cargar">Reintentar</button>
    </p>

    <template v-else-if="turno">
      <EncabezadoTurno :turno="turno" />

      <!-- Las tres secciones en una sola tarjeta, separadas por una línea. -->
      <div class="tarjeta">
        <section class="seccion">
          <h4>
            <button
              type="button"
              class="titulo-plegable"
              :aria-expanded="abierta('pedidos')"
              @click="alternarSeccion('pedidos')"
            >
              <span class="chevron" :class="{ abierto: abierta('pedidos') }">
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path
                    d="M4 6l4 4 4-4"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </span>
              Pedidos del turno ({{ turno.pedidos.length }})
            </button>
          </h4>
          <template v-if="abierta('pedidos')">
            <TablaPedidosDelTurno
              v-if="turno.pedidos.length > 0"
              :pedidos="turno.pedidos"
              compacta
            />
            <p v-else class="empty-block">Este turno no tuvo pedidos.</p>
          </template>
        </section>

        <section class="seccion">
          <h4>
            <button
              type="button"
              class="titulo-plegable"
              :aria-expanded="abierta('productos')"
              @click="alternarSeccion('productos')"
            >
              <span class="chevron" :class="{ abierto: abierta('productos') }">
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path
                    d="M4 6l4 4 4-4"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </span>
              Productos vendidos
            </button>
          </h4>
          <!-- Del más vendido al menos vendido: el orden lo da la API. -->
          <template v-if="abierta('productos')">
            <table v-if="turno.productosVendidos.length > 0" class="tabla-lineas">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th class="num">Piezas</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="producto in turno.productosVendidos" :key="producto.productoId">
                  <td>{{ producto.nombre }}</td>
                  <td class="num fuerte">
                    {{ producto.cantidad }} <span class="unidad">{{ producto.unidad }}</span>
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-else class="empty-block">En este turno no se vendió ningún producto.</p>
          </template>
        </section>

        <section class="seccion">
          <h4>
            <button
              type="button"
              class="titulo-plegable"
              :aria-expanded="abierta('ingresos')"
              @click="alternarSeccion('ingresos')"
            >
              <span class="chevron" :class="{ abierto: abierta('ingresos') }">
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path
                    d="M4 6l4 4 4-4"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </span>
              Ingresos del turno
            </button>
          </h4>
          <IngresosDelTurno v-if="abierta('ingresos')" :turno="turno" :con-titulo="false" />
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.volver {
  display: inline-block;
  padding: 0 0 8px;
  border: none;
  background: none;
  color: var(--terracotta-dark);
  font-family: var(--font-heading);
  font-weight: 700;
  font-size: 12.5px;
  cursor: pointer;
}

.tarjeta {
  margin-top: 10px;
  background: var(--white);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow);
  padding: 0 12px;
}

.seccion {
  padding: 10px 0;
}

/* Línea divisoria sutil entre secciones, no cajas separadas. */
.seccion + .seccion {
  border-top: 1px solid var(--line);
}

.seccion h4 {
  margin: 0;
  font-family: var(--font-heading);
  font-weight: 800;
  font-size: 12.5px;
  color: var(--ink);
}

/* Todo el renglón del título se toca; con la sección abierta, aire debajo. */
.titulo-plegable {
  width: 100%;
}

.seccion h4 + * {
  margin-top: 8px;
}

.tabla-lineas td.fuerte {
  font-family: var(--font-heading);
  font-weight: 800;
}

.unidad {
  font-weight: 400;
  color: var(--muted);
}
</style>
