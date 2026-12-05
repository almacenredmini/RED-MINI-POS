import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PRINT } from './printSettings';
import { printHtml, sampleTicket } from './ticket';

describe('ticket', () => {
  it('usa el ancho de papel elegido y los textos propios', () => {
    const t58 = sampleTicket('Oroño', 'Oroño 123', { ...DEFAULT_PRINT, header: 'Tel 341 555\n\n@redmini', footer: 'Volvé pronto' });
    expect(t58).toContain('size: 58mm auto');
    expect(t58).toContain('width: 48mm');
    expect(t58).toContain('<div class="c">Tel 341 555</div><div class="c">@redmini</div>');
    expect(t58).toContain('Volvé pronto');
    expect(t58).toContain('Oroño 123');
    expect(sampleTicket('Oroño', null, { ...DEFAULT_PRINT, paper: 80 })).toContain('width: 72mm');
  });

  it('escapa el texto para que no rompa el ticket', () => {
    expect(sampleTicket('<b>', null, { ...DEFAULT_PRINT, title: 'A & B' })).toContain('A &#38; B');
  });
});

describe('imprimir en el celular', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('abre el ticket en su propia pestaña e imprime ahí (para guardarlo como PDF)', () => {
    vi.useFakeTimers();
    const written: string[] = [];
    const buttons = new Map<string, () => void>();
    const tab = {
      document: { open: vi.fn(), write: (h: string) => written.push(h), close: vi.fn(), getElementById: (id: string) => ({ addEventListener: (_: string, fn: () => void) => buttons.set(id, fn) }) },
      focus: vi.fn(),
      print: vi.fn(),
      close: vi.fn(),
      closed: false,
      location: { replace: vi.fn() },
    };
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)' }));
    vi.stubGlobal('window', { open: () => tab, closed: false });
    vi.stubGlobal('location', { href: 'app#/mayorista' });
    printHtml('<html><head></head><body><p>ticket</p></body></html>');
    expect(written[0]).toContain('<p>ticket</p>');
    expect(written[0]).toContain('Volver a la app');
    expect(written[0]).toContain('@media print { .tab-bar { display: none');
    vi.advanceTimersByTime(500);
    expect(tab.print).toHaveBeenCalledOnce();
    buttons.get('tab-print')!();
    expect(tab.print).toHaveBeenCalledTimes(2);
    // Con la app instalada en el iPhone la pestaña no siempre se deja cerrar: vuelve a la app ahí mismo.
    buttons.get('tab-back')!();
    expect(tab.close).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(400);
    expect(tab.location.replace).toHaveBeenCalledWith('app#/mayorista');
  });
});
