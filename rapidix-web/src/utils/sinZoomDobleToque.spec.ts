import { describe, expect, it, vi } from 'vitest'
import { esDobleToqueACancelar, instalarSinZoomDobleToque } from './sinZoomDobleToque'

describe('esDobleToqueACancelar', () => {
  it('cancela el segundo toque rápido de un dedo', () => {
    expect(esDobleToqueACancelar(1000, 1200, 1, false)).toBe(true)
  })

  it('el primer toque y uno lento pasan normal', () => {
    expect(esDobleToqueACancelar(null, 1000, 1, false)).toBe(false)
    expect(esDobleToqueACancelar(1000, 1400, 1, false)).toBe(false)
  })

  it('no toca el pellizco ni los campos, el mapa o la firma', () => {
    expect(esDobleToqueACancelar(1000, 1100, 2, false)).toBe(false)
    expect(esDobleToqueACancelar(1000, 1100, 1, true)).toBe(false)
  })
})

describe('instalarSinZoomDobleToque', () => {
  /** Un `touchend` de un dedo con su `timeStamp`, como lo manda Safari. */
  function levantar(destino: Element, tiempo: number): Event {
    const evento = new Event('touchend', { bubbles: true, cancelable: true })
    Object.defineProperties(evento, {
      timeStamp: { value: tiempo },
      touches: { value: [] },
      changedTouches: { value: [{ clientX: 5, clientY: 5 }] },
    })
    destino.dispatchEvent(evento)
    return evento
  }

  it('el segundo toque no hace zoom pero el botón recibe su clic', () => {
    instalarSinZoomDobleToque()
    const boton = document.createElement('button')
    const signo = document.createElement('span')
    boton.append(signo)
    document.body.append(boton)
    const clic = vi.fn()
    boton.addEventListener('click', clic)

    expect(levantar(signo, 10_000).defaultPrevented).toBe(false)
    expect(levantar(signo, 10_200).defaultPrevented).toBe(true)
    expect(clic).toHaveBeenCalledTimes(1)
  })

  it('en un campo de texto el doble toque se deja pasar', () => {
    instalarSinZoomDobleToque()
    const campo = document.createElement('input')
    document.body.append(campo)
    levantar(campo, 20_000)
    expect(levantar(campo, 20_100).defaultPrevented).toBe(false)
  })
})
