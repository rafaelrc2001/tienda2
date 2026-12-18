import { camposAlimento, esCategoriaAlimentos } from './alimentos';

const VACIOS = { tiempoPreparacion: null, proveedorWhatsapp: null };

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
