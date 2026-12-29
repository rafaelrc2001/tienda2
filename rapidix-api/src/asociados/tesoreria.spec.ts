import { EstadoLiquidacion, Prisma } from '@prisma/client';
import { retirable } from './cuenta';
import { pasoValido, tipoDeComprobante } from './tesoreria';

describe('pasos de una liquidacion', () => {
  it('sin autorizacion no se paga', () => {
    expect(pasoValido('SOLICITADA', 'PAGADA')).toBe(false);
    expect(pasoValido('EN_REVISION', 'EN_PROCESO')).toBe(false);
    expect(pasoValido('APROBADA', 'PAGADA')).toBe(true);
  });

  it('pagada y rechazada son el final', () => {
    for (const a of Object.values(EstadoLiquidacion)) {
      expect(pasoValido('PAGADA', a)).toBe(false);
      expect(pasoValido('RECHAZADA', a)).toBe(false);
    }
  });
});

describe('retirable (13)', () => {
  const D = (n: number) => new Prisma.Decimal(n);
  const de = (saldo: number, fondeo: number, reservado = 0, porLiquidar = 0) =>
    retirable(
      {
        saldoActual: D(saldo),
        limiteDeuda: D(5000),
        reservado: D(reservado),
        porLiquidar: D(porLiquidar),
      },
      D(fondeo),
    ).toNumber();

  it('ni los depositos, ni lo comprometido, ni lo ya pedido', () => {
    expect(de(1030, 1000)).toBe(30);
    expect(de(500, 0, 200, 100)).toBe(200);
  });

  it('el limite de deuda no se retira', () => {
    expect(de(0, 0)).toBe(0);
    expect(de(780, 1000)).toBe(0);
  });
});

it('reconoce el archivo por su contenido', () => {
  expect(tipoDeComprobante(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
  expect(tipoDeComprobante(Buffer.from('%PDF-1.7'))).toBe('application/pdf');
  expect(tipoDeComprobante(Buffer.from('<html>'))).toBeNull();
  expect(tipoDeComprobante(Buffer.alloc(0))).toBeNull();
});
