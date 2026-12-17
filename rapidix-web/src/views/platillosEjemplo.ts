/**
 * Platillos de ejemplo de Alimentos Preparados.
 *
 * Todavía no salen de la API: son datos de relleno para armar la pantalla. Los
 * campos son los que tendrá el producto de Configuración cuando su grupo sea
 * «Alimentos Preparados» (nombre, descripción, precio, imagen y subgrupo), así
 * que conectarlos después es cambiar este arreglo por la respuesta de la API.
 */
import imagenRelleno from '@/assets/servicios/alimentos/relleno.svg'

export type Subgrupo = 'comida' | 'desayunos' | 'lunch' | 'snacks' | 'bebidas'

export interface Platillo {
  id: string
  nombre: string
  descripcion: string
  precio: number
  imagen: string
  subgrupo: Subgrupo
}

export const PLATILLOS_EJEMPLO: Platillo[] = [
  // Comida
  {
    id: 'bistec-frijoles',
    nombre: 'Bistec rojo con frijoles',
    descripcion: 'Arroz, frijoles y ensalada',
    precio: 95,
    imagen: imagenRelleno,
    subgrupo: 'comida',
  },
  {
    id: 'enchiladas-verdes',
    nombre: 'Enchiladas verdes',
    descripcion: 'Pollo, salsa verde y queso',
    precio: 85,
    imagen: imagenRelleno,
    subgrupo: 'comida',
  },
  {
    id: 'pollo-mole',
    nombre: 'Pollo en mole',
    descripcion: 'Arroz rojo y tortillas',
    precio: 98,
    imagen: imagenRelleno,
    subgrupo: 'comida',
  },
  {
    id: 'milanesa',
    nombre: 'Milanesa de res',
    descripcion: 'Papas, ensalada y frijoles',
    precio: 105,
    imagen: imagenRelleno,
    subgrupo: 'comida',
  },
  // Desayunos
  {
    id: 'chilaquiles',
    nombre: 'Chilaquiles rojos',
    descripcion: 'Crema, queso y huevo estrellado',
    precio: 75,
    imagen: imagenRelleno,
    subgrupo: 'desayunos',
  },
  {
    id: 'huevos-mexicana',
    nombre: 'Huevos a la mexicana',
    descripcion: 'Frijoles y tortillas',
    precio: 65,
    imagen: imagenRelleno,
    subgrupo: 'desayunos',
  },
  {
    id: 'hot-cakes',
    nombre: 'Hot cakes',
    descripcion: 'Mantequilla y miel de maple',
    precio: 60,
    imagen: imagenRelleno,
    subgrupo: 'desayunos',
  },
  {
    id: 'molletes',
    nombre: 'Molletes',
    descripcion: 'Frijoles, queso y pico de gallo',
    precio: 55,
    imagen: imagenRelleno,
    subgrupo: 'desayunos',
  },
  // Lunch
  {
    id: 'sincronizadas',
    nombre: 'Sincronizadas de jamón y queso',
    descripcion: 'Queso, jamón y salsa',
    precio: 65,
    imagen: imagenRelleno,
    subgrupo: 'lunch',
  },
  {
    id: 'ensalada-fresca',
    nombre: 'Ensalada fresca',
    descripcion: 'Lechuga, jitomate, aguacate y queso',
    precio: 70,
    imagen: imagenRelleno,
    subgrupo: 'lunch',
  },
  {
    id: 'sandwich-pavo',
    nombre: 'Sándwich de pavo',
    descripcion: 'Pan integral, pavo y verduras',
    precio: 60,
    imagen: imagenRelleno,
    subgrupo: 'lunch',
  },
  {
    id: 'wrap-pollo',
    nombre: 'Wrap de pollo',
    descripcion: 'Pollo a la plancha y aderezo',
    precio: 68,
    imagen: imagenRelleno,
    subgrupo: 'lunch',
  },
  // Snacks
  {
    id: 'fruta-picada',
    nombre: 'Fruta picada',
    descripcion: 'Con chile, limón y sal',
    precio: 40,
    imagen: imagenRelleno,
    subgrupo: 'snacks',
  },
  {
    id: 'esquites',
    nombre: 'Esquites',
    descripcion: 'Mayonesa, queso y chile',
    precio: 35,
    imagen: imagenRelleno,
    subgrupo: 'snacks',
  },
  {
    id: 'yogurt-granola',
    nombre: 'Yogurt con granola',
    descripcion: 'Fruta de temporada y miel',
    precio: 45,
    imagen: imagenRelleno,
    subgrupo: 'snacks',
  },
  // Bebidas
  {
    id: 'agua-jamaica',
    nombre: 'Agua de jamaica',
    descripcion: 'Vaso de 500 ml',
    precio: 25,
    imagen: imagenRelleno,
    subgrupo: 'bebidas',
  },
  {
    id: 'agua-horchata',
    nombre: 'Agua de horchata',
    descripcion: 'Vaso de 500 ml',
    precio: 25,
    imagen: imagenRelleno,
    subgrupo: 'bebidas',
  },
  {
    id: 'jugo-naranja',
    nombre: 'Jugo de naranja',
    descripcion: 'Natural, 500 ml',
    precio: 35,
    imagen: imagenRelleno,
    subgrupo: 'bebidas',
  },
  {
    id: 'cafe-olla',
    nombre: 'Café de olla',
    descripcion: 'Canela y piloncillo',
    precio: 30,
    imagen: imagenRelleno,
    subgrupo: 'bebidas',
  },
]
