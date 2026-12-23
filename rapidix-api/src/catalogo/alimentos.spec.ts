import {
  camposAlimento,
  controlaInventario,
  esCategoriaAlimentos,
  faltantesDeAlimentos,
  mensajeSinExistencia,
} from './alimentos';

const VACIOS = { tiempoPreparacion: null, proveedorWhatsapp: null };

describe('existencia de alimentos', () => {
  const pechuga = (cantidad: number) => ({ productoId: 'p', nombre: 'Pechuga', cantidad });

  it('Alimentos controla inventario aunque el interruptor este apagado', () => {
    expect(controlaInventario(false, true)).toBe(true);
    expect(controlaInventario(false, false)).toBe(false);
    expect(controlaInventario(true, false)).toBe(true);
  });

  it('en cero no se puede pedir', () => {
    expect(faltantesDeAlimentos([pechuga(1)], new Map([['p', 0]]))).toEqual([
      { productoId: 'p', nombre: 'Pechuga', pedidas: 1, quedan: 0 },
    ]);
  });

  it('sin saldo registrado cuenta como cero', () => {
    expect(faltantesDeAlimentos([pechuga(1)], new Map())).toHaveLength(1);
  });

  it('suma lo de todos los dias contra el mismo saldo', () => {
    // 2 el lunes y 2 el martes con 3 en existencia: el martes no alcanza.
    expect(faltantesDeAlimentos([pechuga(2), pechuga(2)], new Map([['p', 3]]))).toEqual([
      { productoId: 'p', nombre: 'Pechuga', pedidas: 4, quedan: 3 },
    ]);
    expect(faltantesDeAlimentos([pechuga(2), pechuga(1)], new Map([['p', 3]]))).toEqual([]);
  });

  it('un saldo negativo heredado se trata como cero', () => {
    expect(faltantesDeAlimentos([pechuga(1)], new Map([['p', -2]]))[0]?.quedan).toBe(0);
  });

  it('el mensaje dice cuanto queda de cada uno', () => {
    expect(
      mensajeSinExistencia([
        { nombre: 'Pechuga', quedan: 0 },
        { nombre: 'Agua', quedan: 2 },
      ]),
    ).toBe('No hay suficientes platillos: Pechuga (agotado), Agua (quedan 2).');
  });
});

describe('alimentos preparados', () => {
  it('reconoce la categoria sin importar mayusculas ni espacios', () => {
    expect(esCategoriaAlimentos('  alimentos   PREPARADOS ')).toBe(true);
    expect(esCategoriaAlimentos('Alimentos')).toBe(false);
  });

  it('exige el subgrupo en un platillo y lo demas es opcional', () => {
    expect(camposAlimento('Alimentos Preparados', { descripcion: 'Arroz' })).toEqual({
      motivo: expect.stringContaining('subgrupo') as string,
    });
    expect(
      camposAlimento('Alimentos Preparados', { descripcion: '  ', subgrupo: 'LUNCH' }),
    ).toEqual({ descripcion: null, subgrupo: 'LUNCH', ...VACIOS });
  });

  it('guarda el tiempo de preparacion y el WhatsApp con lada', () => {
    expect(
      camposAlimento('Alimentos Preparados', {
        subgrupo: 'COMIDA',
        tiempoPreparacion: 45,
        proveedorWhatsapp: '921 145 5847',
      }),
    ).toMatchObject({ tiempoPreparacion: 45, proveedorWhatsapp: '529211455847' });
    expect(
      camposAlimento('Alimentos Preparados', {
        subgrupo: 'COMIDA',
        tiempoPreparacion: 0,
        proveedorWhatsapp: '+52 921 145 5847',
      }),
    ).toMatchObject({ tiempoPreparacion: null, proveedorWhatsapp: '529211455847' });
  });

  it('rechaza un WhatsApp que no es marcable', () => {
    expect(
      camposAlimento('Alimentos Preparados', { subgrupo: 'COMIDA', proveedorWhatsapp: '12345' }),
    ).toEqual({ motivo: expect.stringContaining('WhatsApp') as string });
  });

  it('vacia los campos en cualquier otra categoria', () => {
    expect(
      camposAlimento('Carnes', {
        descripcion: 'Arroz',
        subgrupo: 'COMIDA',
        tiempoPreparacion: 30,
        proveedorWhatsapp: '9211455847',
      }),
    ).toEqual({ descripcion: null, subgrupo: null, ...VACIOS });
  });
});
