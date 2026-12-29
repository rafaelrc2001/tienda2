import { faltantesDeAlta, puedePasarA } from './estados';

const completo = {
  nombreCompleto: 'Ana López',
  nombreProveedor: 'Cocina Ana',
  direccion: 'Calle 1',
  tieneUbicacion: true,
  beneficiario: 'Ana López',
  tieneCobertura: true,
  productos: 1,
};

describe('estados del asociado', () => {
  it('solo se autoriza lo que ya mando el asociado', () => {
    expect(puedePasarA('PENDIENTE', 'ACTIVO')).toBe(true);
    expect(puedePasarA('BORRADOR', 'ACTIVO')).toBe(false);
    expect(puedePasarA('RECHAZADO', 'ACTIVO')).toBe(false);
  });

  it('se suspende un activo y se reactiva un suspendido', () => {
    expect(puedePasarA('ACTIVO', 'SUSPENDIDO')).toBe(true);
    expect(puedePasarA('SUSPENDIDO', 'ACTIVO')).toBe(true);
    expect(puedePasarA('PENDIENTE', 'SUSPENDIDO')).toBe(false);
  });

  it('el alta completa no deja faltantes y cada hueco se nombra', () => {
    expect(faltantesDeAlta(completo)).toEqual([]);
    expect(faltantesDeAlta({ ...completo, productos: 0, tieneCobertura: false })).toEqual([
      'Tu zona de cobertura',
      'Al menos un producto',
    ]);
  });
});
