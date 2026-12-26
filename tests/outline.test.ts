import { describe, expect, it } from 'vitest';
import type { Doc } from '~/board/doc';
import { random } from '~/board/geometry';
import { addBranch, followBoard, indent, moveBranch, outdent, outlineText, parseList, plantList, removeLine, rowsOf, shiftOrder, type Branch } from '~/board/outline';
import { structure } from '~/board/structure';
import { docOf, note } from './helpers';

type Node = { id: string; text: string; kids: Node[] };
const read = (doc: Doc) => rowsOf(structure(doc.live())).map((r) => `${r.depth} ${r.text}`);
const flat = (list: Node[], depth = 0): string[] => list.flatMap((n) => [`${depth} ${n.text}`, ...flat(n.kids, depth + 1)]);
function find(list: Node[], id: string, parent: Node | null = null): { list: Node[]; i: number; parent: Node | null } | null {
  for (let i = 0; i < list.length; i++) {
    if (list[i]!.id === id) return { list, i, parent };
    const deep = find(list[i]!.kids, id, list[i]!);
    if (deep) return deep;
  }
  return null;
}
const has = (node: Node, id: string): boolean => node.id === id || node.kids.some((k) => has(k, id));

describe('1 thought, 2 shapes', () => {
  it('board and outline stay equal after 500 random changes', () => {
    for (const seed of [0.11, 0.52, 0.93]) {
      const rnd = random(seed);
      const doc = docOf([note('root', 0, 0, 'root', { parent: '', ord: 0 })]);
      const model: Node[] = [{ id: 'root', text: 'root', kids: [] }];
      const ids = () => rowsOf(structure(doc.live())).map((r) => r.id);
      const any = () => ids()[Math.floor(rnd() * ids().length)]!;
      for (let step = 0; step < 500; step++) {
        const r = rnd();
        const id = any();
        const at = find(model, id)!;
        if (r < 0.34 || model.length < 1 || ids().length < 4) {
          const parent = rnd() < 0.8 ? id : '';
          const list = parent ? at.list[at.i]!.kids : model;
          const index = Math.floor(rnd() * (list.length + 1));
          const text = `t${step}`;
          const made = addBranch(doc, parent, index, text);
          list.splice(index, 0, { id: made, text, kids: [] });
        } else if (r < 0.46) {
          const before = at.list[at.i - 1];
          expect(indent(doc, id)).toBe(Boolean(before));
          if (before) before.kids.push(at.list.splice(at.i, 1)[0]!);
        } else if (r < 0.56) {
          expect(outdent(doc, id)).toBe(Boolean(at.parent));
          if (at.parent) {
            const up = find(model, at.parent.id)!;
            up.list.splice(up.i + 1, 0, at.list.splice(at.i, 1)[0]!);
          }
        } else if (r < 0.64) {
          const by = rnd() < 0.5 ? -1 : 1;
          const ok = at.i + by >= 0 && at.i + by < at.list.length;
          expect(shiftOrder(doc, id, by)).toBe(ok);
          if (ok) at.list.splice(at.i + by, 0, at.list.splice(at.i, 1)[0]!);
        } else if (r < 0.74) {
          doc.set(id, { text: `r${step}` });
          at.list[at.i]!.text = `r${step}`;
        } else if (r < 0.8) {
          const [node] = at.list.splice(at.i, 1, ...at.list[at.i]!.kids);
          expect(node!.id).toBe(id);
          removeLine(doc, id);
        } else if (r < 0.9) {
          // Drop 1 branch on another thing on the board.
          const to = any();
          const node = at.list[at.i]!;
          if (has(node, to)) expect(moveBranch(doc, id, to, 0)).toBe(false);
          else {
            const up = find(model, to)!;
            const target = up.list[up.i]!;
            at.list.splice(at.i, 1);
            const index = target.kids.length;
            target.kids.push(node);
            expect(moveBranch(doc, id, to, index)).toBe(true);
          }
        } else {
          // Drag a branch above or below its neighbors on the board.
          if (!at.parent) continue;
          const others = at.list.filter((_, i) => i !== at.i);
          if (!others.length) continue;
          const top = rnd() < 0.5;
          const ys = others.map((n) => doc.get(n.id)!);
          const y = top ? Math.min(...ys.map((i) => i.y)) - 300 : Math.max(...ys.map((i) => i.y + i.h)) + 300;
          const parent = doc.get(at.parent.id)!;
          if (others.some((n) => doc.get(n.id)!.x < parent.x)) continue;
          doc.set(id, { x: ys[0]!.x, y });
          followBoard(doc, [id]);
          const [node] = at.list.splice(at.i, 1);
          if (top) at.list.unshift(node!);
          else at.list.push(node!);
        }
        expect(read(doc), `seed ${seed}, step ${step}`).toEqual(flat(model));
      }
    }
  });

  it('reads an indented list and writes the same one', () => {
    const text = '- Move\n\t- Truck\n\t\t- Rent it\n\t- School\n- Later';
    const doc = docOf([]);
    plantList(doc, parseList(text)!, { x: 0, y: 0 });
    expect(outlineText(structure(doc.live()))).toBe(text);
  });
  it('knows what is and is not a list', () => {
    expect(parseList('1 line')).toBeNull();
    expect(parseList('Dear Ana,\nthanks for the boxes.')).toBeNull();
    expect(parseList('A\n  B\n  C')).toEqual<Branch[]>([{ text: 'A', children: [{ text: 'B', children: [] }, { text: 'C', children: [] }] }]);
    expect(parseList('* a\n* b')!.length).toBe(2);
  });
  it('makes each outline change 1 undo step', () => {
    const doc = docOf([note('root', 0, 0, 'root', { parent: '', ord: 0 })]);
    const a = addBranch(doc, 'root', 0, 'a');
    addBranch(doc, 'root', 1, 'b');
    const before = read(doc);
    indent(doc, rowsOf(structure(doc.live()))[2]!.id);
    expect(read(doc)).toEqual(['0 root', '1 a', '2 b']);
    doc.undo();
    expect(read(doc)).toEqual(before);
    doc.redo();
    expect(read(doc)).toEqual(['0 root', '1 a', '2 b']);
    doc.undo();
    doc.undo();
    expect(read(doc)).toEqual(['0 root', '1 a']);
    expect(doc.get(a)!.gone).toBeFalsy();
  });
});
