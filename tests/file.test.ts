import { describe, expect, it } from 'vitest';
import { config } from '~/config';
import { cleanItem } from '~/board/clean';
import { toPdf, toSvg } from '~/board/export';
import { FileProblem, readFile, writeFile } from '~/board/file';
import { docOf, mess, note } from './helpers';

const nasty = [
  '<script>alert(1)</script>',
  '"><img src=x onerror=alert(1)>',
  '</title></desc><script>alert(1)</script>',
  "javascript:alert('x')",
  ']]><svg onload=alert(1)>',
  '\u0000\u0008<scr\u0000ipt>'
];

describe('files', () => {
  it('opens what it saved', () => {
    const items = docOf(mess(0.4)).live();
    const file = readFile(writeFile({ title: 'Mine', items, photos: {} }));
    expect(file.title).toBe('Mine');
    expect(JSON.parse(JSON.stringify(file.items))).toEqual(JSON.parse(JSON.stringify(items.map(cleanItem))));
  });
  it('explains a broken file and never throws anything else', () => {
    const good = writeFile({ title: 'x', items: mess(0.2), photos: {} });
    const broken = ['', '{', 'null', '[]', '42', '{"format":"other"}', '{"format":"sprawl-board","version":9,"items":[]}', '{"format":"sprawl-board","version":1}', '{"format":"sprawl-board","version":1,"items":[1,null,{"id":"x"}]}', good.slice(0, good.length / 2)];
    for (const text of broken) expect(() => readFile(text), text.slice(0, 40)).toThrow(FileProblem);
    for (let i = 0; i < 300; i++) {
      const at = Math.floor((i / 300) * good.length);
      try {
        for (const item of readFile(good.slice(0, at) + '9' + good.slice(at + 2)).items) expect(cleanItem(item)).not.toBeNull();
      } catch (error) {
        expect(error).toBeInstanceOf(FileProblem);
      }
    }
  });
  it('drops hostile parts and keeps the rest', () => {
    const file = readFile(
      JSON.stringify({
        format: 'sprawl-board',
        version: 1,
        title: 7,
        items: [
          { id: 'ok', kind: 'note', text: 'fine', x: 1e99, ink: 'purple', evil: 1 },
          { id: 'p', kind: 'photo', src: 'https://evil.example/track.png' },
          { id: 'i', kind: 'ink', pts: ['a', 1, 2, 3] }
        ],
        photos: { '/photos/a.webp': 'data:text/html,<script>' }
      })
    );
    expect(file.items.length).toBe(1);
    expect(file.items[0]).toMatchObject({ id: 'ok', ink: 'black', text: 'fine' });
    expect(file.photos).toEqual({});
  });
});

describe('exports', () => {
  it('SVG never carries a script, a handler, or an outside address', () => {
    const items = nasty.map((text, i) => note(`n${i}`, 0, i * 90, text));
    items.push({ ...note('f', 0, 900, ''), kind: 'frame', w: 300, h: 200, text: nasty[1]! });
    items.push({ ...note('p', 400, 0, ''), kind: 'photo', src: 'local:abcdefgh', w: 90, h: 90, text: nasty[2]! });
    items.push({ ...note('m', 500, 0, ''), kind: 'magnet', w: 30, h: 30, stop: '<script>' as unknown as number });
    for (const photo of ['javascript:alert(1)', 'https://evil.example/x.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,AA"onload="x']) {
      const svg = toSvg(nasty[0]!, items, { 'local:abcdefgh': photo });
      expect(svg).not.toMatch(/<script|<img|<svg[^>]*onload/i);
      const tags = svg.match(/<[^>]+>/g)!;
      for (const tag of tags) expect(tag).not.toMatch(/\son\w+=|javascript:|href="(?!data:image\/(webp|jpeg|png);)/i);
      expect(new Set(tags.map((t) => /^<\/?([a-z]+)/i.exec(t)?.[1]))).toEqual(new Set(['svg', 'title', 'desc', 'rect', 'g', 'path', 'circle', 'text', ...(svg.includes('<image') ? ['image'] : [])]));
      // oxlint-disable-next-line no-control-regex
      expect(svg).not.toMatch(/[\u0000-\u0008]/);
    }
  });
  it('PDF is well formed', () => {
    const pdf = toPdf('Test (1)', mess(0.6), { '/photos/blue-water.webp': { bytes: new Uint8Array([255, 216, 255, 217]), w: 1, h: 1 } });
    const text = Array.from(pdf, (b) => String.fromCharCode(b)).join('');
    const xref = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(text.slice(o, o + 8)).toContain(`${i + 1} 0 obj`));
    expect(text).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe('ink colors', () => {
  it('stay readable on the board, even at the ink’s own strength', () => {
    const lum = (rgb: number[]) => {
      const [r, g, b] = rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const back = parse(config.colors.enamel);
    for (const hex of [...Object.values(config.colors.ink), config.colors.quiet]) {
      const seen = parse(hex).map((c, i) => c * 0.88 + back[i]! * 0.12);
      expect((lum(back) + 0.05) / (lum(seen) + 0.05), hex).toBeGreaterThan(4.5);
    }
  });
});
