import { camposAlimento, esCategoriaAlimentos } from './alimentos';

describe('alimentos preparados', () => {
  it('reconoce la categoria sin importar mayusculas ni espacios', () => {
    expect(esCategoriaAlimentos('  alimentos   PREPARADOS ')).toBe(true);
    expect(esCategoriaAlimentos('Alimentos')).toBe(false);
  });

  it('exige el subgrupo en un platillo y la descripcion es opcional', () => {
    expect(camposAlimento('Alimentos Preparados', { descripcion: 'Arroz' })).toEqual({
      motivo: expect.stringContaining('subgrupo') as string,
    });
    expect(
      camposAlimento('Alimentos Preparados', { descripcion: '  ', subgrupo: 'LUNCH' }),
    ).toEqual({ descripcion: null, subgrupo: 'LUNCH' });
  });

  it('vacia los dos campos en cualquier otra categoria', () => {
    expect(camposAlimento('Carnes', { descripcion: 'Arroz', subgrupo: 'COMIDA' })).toEqual({
      descripcion: null,
      subgrupo: null,
    });
  });
});
