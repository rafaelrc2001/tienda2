import { accionesDe, describirCambios, GrupoAuditoria, literal } from './auditoria';

describe('describirCambios', () => {
  it('dice solo lo que cambio, con el antes y el despues', () => {
    expect(
      describirCambios([
        ['Beneficiario', 'Ana', 'Luis'],
        ['Correo', null, 'a@b.mx'],
        ['Activa', true, false],
        ['Orden', 3, 3],
      ]),
    ).toBe('Beneficiario: Ana → Luis · Correo: — → a@b.mx · Activa: Sí → No');
  });

  it('vacio y nulo son lo mismo, y sin cambios es null', () => {
    expect(describirCambios([['Correo', null, '']])).toBeNull();
    expect(describirCambios([['Precio', 0, null]])).toBe('Precio: 0 → —');
  });
});

it('los datos de pago son del registro, no del dinero', () => {
  expect(JSON.stringify(accionesDe(GrupoAuditoria.REGISTRO))).toContain('"PAGOS"');
  expect(JSON.stringify(accionesDe(GrupoAuditoria.DINERO))).not.toContain('"PAGOS"');
});

it('los comodines de LIKE se buscan como letras', () => {
  expect(literal('PAGO_')).toBe('PAGO\\_');
  expect(literal('50%')).toBe('50\\%');
});
