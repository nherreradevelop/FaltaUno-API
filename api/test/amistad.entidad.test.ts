import { Amistad } from '../src/modulos/amigos/amistad.entidad';

const FECHA = new Date('2026-12-19T12:00:00.000Z');
const pendiente = new Amistad('s-1', 'ana', 'bruno', 'pendiente', FECHA, null);
const aceptada = new Amistad('s-1', 'ana', 'bruno', 'aceptada', FECHA, FECHA);

describe('CU06 – Amistad (entidad)', () => {
  it('A1 y A2: solo el destinatario puede responder, y solo mientras está pendiente', () => {
    expect(pendiente.puedeResponder('bruno')).toBe(true);
    expect(pendiente.puedeResponder('ana')).toBe(false);
    expect(aceptada.puedeResponder('bruno')).toBe(false);
  });

  it('A4: solo quien la envió puede cancelarla, y solo mientras está pendiente', () => {
    expect(pendiente.puedeCancelar('ana')).toBe(true);
    expect(pendiente.puedeCancelar('bruno')).toBe(false);
    expect(aceptada.puedeCancelar('ana')).toBe(false);
  });

  it('RN3 / CU04 v2: aceptada, los dos ven "amigos"; pendiente, cada uno ve su lado de la solicitud', () => {
    expect(aceptada.relacionPara('ana')).toBe('amigos');
    expect(aceptada.relacionPara('bruno')).toBe('amigos');
    expect(pendiente.relacionPara('ana')).toBe('solicitudEnviada');
    expect(pendiente.relacionPara('bruno')).toBe('solicitudRecibida');
  });
});
