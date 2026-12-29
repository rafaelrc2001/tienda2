import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { esDobleToqueACancelar, instalarSinZoomDobleToque } from './sinZoomDobleToque'

describe('esDobleToqueACancelar', () => {
  const en = (tiempo: number, x = 0, y = 0) => ({ tiempo, x, y })

  it('cancela el segundo toque rápido de un dedo', () => {
    expect(esDobleToqueACancelar(en(1000), en(1200), 1, false)).toBe(true)
  })

  it('el primer toque, uno lento y uno en otro lado pasan normal', () => {
    expect(esDobleToqueACancelar(null, en(1000), 1, false)).toBe(false)
    expect(esDobleToqueACancelar(en(1000), en(1400), 1, false)).toBe(false)
    expect(esDobleToqueACancelar(en(1000), en(1200, 80), 1, false)).toBe(false)
  })

  it('no toca el pellizco ni los campos, el mapa o la firma', () => {
    expect(esDobleToqueACancelar(en(1000), en(1100), 2, false)).toBe(false)
    expect(esDobleToqueACancelar(en(1000), en(1100), 1, true)).toBe(false)
  })
})

describe('instalarSinZoomDobleToque', () => {
  beforeAll(() => instalarSinZoomDobleToque())
  afterEach(() => document.body.replaceChildren())

  let reloj = 10_000
  const lanzar = (destino: Element, tipo: string, touches: object[], changed: object[]): Event => {
    const evento = new Event(tipo, { bubbles: true, cancelable: true })
    Object.defineProperties(evento, {
      timeStamp: { value: reloj },
      touches: { value: touches },
      changedTouches: { value: changed },
    })
    destino.dispatchEvent(evento)
    return evento
  }
  /** Un dedo que baja y sube `espera` ms después del anterior; `hastaY` lo desliza. */
  function tocar(destino: Element, espera = 200, hastaY = 5): Event {
    reloj += espera
    const abajo = { clientX: 5, clientY: 5 }
    lanzar(destino, 'touchstart', [abajo], [abajo])
    return lanzar(destino, 'touchend', [], [{ clientX: 5, clientY: hastaY }])
  }
  function botonConClic(): { boton: HTMLButtonElement; clic: ReturnType<typeof vi.fn> } {
    const boton = document.createElement('button')
    document.body.append(boton)
    const clic = vi.fn()
    boton.addEventListener('click', clic)
    return { boton, clic }
  }

  it('el segundo toque no hace zoom pero el botón recibe su clic', () => {
    const { boton, clic } = botonConClic()
    const signo = document.createElement('span')
    boton.append(signo)

    expect(tocar(signo, 1000).defaultPrevented).toBe(false)
    expect(tocar(signo).defaultPrevented).toBe(true)
    expect(clic).toHaveBeenCalledTimes(1)
  })

  it('deslizar dos veces seguidas no le da clic a nada', () => {
    const { boton, clic } = botonConClic()
    tocar(boton, 1000, 60)
    expect(tocar(boton, 200, 60).defaultPrevented).toBe(false)
    // Ni un toque justo después de deslizar cuenta como el segundo.
    expect(tocar(boton).defaultPrevented).toBe(false)
    // Y deslizar justo después de un toque, tampoco.
    expect(tocar(boton, 200, 60).defaultPrevented).toBe(false)
    expect(clic).not.toHaveBeenCalled()
  })

  it('al botón que se apagó con el primer toque no le llega el segundo', () => {
    const { boton } = botonConClic()
    // jsdom sí filtra el clic de un botón apagado: se escucha que ni salga.
    const lanzado = vi.spyOn(boton, 'dispatchEvent')
    tocar(boton, 1000)
    boton.disabled = true
    expect(tocar(boton).defaultPrevented).toBe(true)
    expect(lanzado.mock.calls.filter(([e]) => e.type === 'click')).toHaveLength(0)
  })

  it('en un campo de texto el doble toque se deja pasar', () => {
    const campo = document.createElement('input')
    document.body.append(campo)
    tocar(campo, 1000)
    expect(tocar(campo).defaultPrevented).toBe(false)
  })
})
