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
    const tab = { document: { open: vi.fn(), write: (h: string) => written.push(h), close: vi.fn() }, addEventListener: vi.fn(), focus: vi.fn(), print: vi.fn(), close: vi.fn() };
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)' }));
    vi.stubGlobal('window', { open: () => tab });
    printHtml('<p>ticket</p>');
    expect(written).toEqual(['<p>ticket</p>']);
    vi.advanceTimersByTime(500);
    expect(tab.print).toHaveBeenCalledOnce();
  });
});
