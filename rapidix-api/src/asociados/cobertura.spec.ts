import { Cobertura, cubre, dentroDePoligono, distanciaKm } from './cobertura';

const CENTRO = { lat: 17.9869, lng: -92.9303 };
const vacia: Cobertura = { radio: null, colonias: [], poligonos: [] };
/** Una "L": el hueco de arriba a la derecha queda fuera. */
const ELE = [
  { lat: 0, lng: 0 },
  { lat: 0, lng: 2 },
  { lat: 1, lng: 2 },
  { lat: 1, lng: 1 },
  { lat: 2, lng: 1 },
  { lat: 2, lng: 0 },
];

describe('cobertura del asociado', () => {
  it('mide la distancia: un grado de latitud son unos 111 km', () => {
    expect(distanciaKm({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111.19, 1);
  });

  it('el radio cubre lo de cerca y no lo de lejos', () => {
    const c = { ...vacia, radio: { centro: CENTRO, km: 5 } };
    expect(cubre(c, { punto: { lat: CENTRO.lat + 0.04, lng: CENTRO.lng } })).toBe(true);
    expect(cubre(c, { punto: { lat: CENTRO.lat + 0.05, lng: CENTRO.lng } })).toBe(false);
  });

  it('un poligono concavo no cubre su hueco', () => {
    expect(dentroDePoligono({ lat: 0.5, lng: 1.5 }, ELE)).toBe(true);
    expect(dentroDePoligono({ lat: 1.5, lng: 0.5 }, ELE)).toBe(true);
    expect(dentroDePoligono({ lat: 1.5, lng: 1.5 }, ELE)).toBe(false);
  });

  it('la colonia casa sin acentos ni "Col.", y el CP distingue dos Centros', () => {
    const c = { ...vacia, colonias: [{ nombre: 'Tamulté', cp: '86150' }] };
    expect(cubre(c, { punto: null, colonia: 'col. TAMULTE', cp: '86150' })).toBe(true);
    expect(cubre(c, { punto: null, colonia: 'Tamulté' })).toBe(true);
    expect(cubre(c, { punto: null, colonia: 'Tamulté', cp: '64000' })).toBe(false);
  });

  it('sin cobertura no cubre nada', () => {
    expect(cubre(vacia, { punto: CENTRO, colonia: 'Centro' })).toBe(false);
  });
});
