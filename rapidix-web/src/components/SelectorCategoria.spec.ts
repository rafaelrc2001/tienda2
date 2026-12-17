import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import SelectorCategoria from './SelectorCategoria.vue'

const OPCIONES = ['Abarrotes', 'Alimentos Preparados', 'Lácteos']

function montar(inicial = '') {
  const w = mount(SelectorCategoria, {
    props: {
      opciones: OPCIONES,
      modelValue: inicial,
      'onUpdate:modelValue': (v: string) => void w.setProps({ modelValue: v }),
    },
  })
  const textos = () => w.findAll('li').map((li) => li.text())
  return { w, textos, campo: w.get('input') }
}

describe('SelectorCategoria', () => {
  it('al tocarlo enseña todas, aunque ya haya una elegida', async () => {
    const { textos, campo } = montar('Abarrotes')
    expect(textos()).toEqual([])
    await campo.trigger('click')
    expect(textos()).toEqual(OPCIONES)
  })

  it('escribir filtra sin importar acentos y elegir cierra la lista', async () => {
    const { w, textos, campo } = montar()
    await campo.setValue('lacteos')
    expect(textos()).toEqual(['Lácteos'])
    await w.get('li').trigger('click')
    expect(w.props('modelValue')).toBe('Lácteos')
    expect(textos()).toEqual([])
  })

  it('deja estrenar una categoría', async () => {
    const { w, textos, campo } = montar()
    await campo.setValue('Mascotas')
    expect(textos()[0]).toContain('categoría nueva')
    await campo.trigger('keydown', { key: 'Enter' })
    expect(w.props('modelValue')).toBe('Mascotas')
  })
})
