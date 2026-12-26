import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { App } from '~/board/app';
import {
  addBranch,
  indent,
  outdent,
  outlineText,
  removeLine,
  rowsOf,
  shiftOrder,
  type Row
} from '~/board/outline';

/** Changes with the board, but never more than once a frame. */
export function useRevision(app: App) {
  const [revision, setRevision] = useState(app.doc.revision);
  useEffect(() => {
    let frame = 0;
    const stop = app.doc.subscribe(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setRevision(app.doc.revision));
    });
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  }, [app]);
  return revision;
}

const editable = (row: Row) =>
  row.unit.item.kind === 'note' && Boolean(row.unit.item.text || (row.unit.item.shape ?? 'none') === 'none');
const labelFor = (row: Row) => {
  const { kind } = row.unit.item;
  return kind === 'photo' ? 'Photo' : kind === 'ink' ? 'Drawing' : kind === 'frame' ? 'Frame' : null;
};

export function Outline({ app, onClose }: { app: App; onClose: () => void }) {
  const state = useSyncExternalStore(app.subscribe, app.snapshot, app.snapshot);
  useRevision(app);
  const rows = rowsOf(app.view.structure());
  const fields = useRef(new Map<string, HTMLTextAreaElement>());
  const next = useRef<{ id: string; at: 'start' | 'end' } | null>(null);
  const canEdit = app.doc.canEdit;

  useLayoutEffect(() => {
    const target = next.current;
    if (!target) return;
    const field = fields.current.get(target.id);
    if (!field) return;
    next.current = null;
    field.focus();
    const at = target.at === 'end' ? field.value.length : 0;
    field.setSelectionRange(at, at);
  });
  const focus = (id: string | undefined, at: 'start' | 'end' = 'end') => {
    if (!id) return;
    next.current = { id, at };
    // Moves on even when nothing on the board changed.
    const field = fields.current.get(id);
    if (field && document.activeElement !== field) {
      field.focus();
      field.setSelectionRange(at === 'end' ? field.value.length : 0, at === 'end' ? field.value.length : 0);
      next.current = null;
    }
  };

  const keys = (e: React.KeyboardEvent<HTMLTextAreaElement>, row: Row, i: number) => {
    if (e.nativeEvent.isComposing) return;
    const field = e.currentTarget;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === 'Escape') {
      stop();
      app.canvas.focus();
      return;
    }
    if (e.key === 'ArrowUp' && e.altKey && e.shiftKey) {
      stop();
      shiftOrder(app.doc, row.id, -1);
      return focus(row.id);
    }
    if (e.key === 'ArrowDown' && e.altKey && e.shiftKey) {
      stop();
      shiftOrder(app.doc, row.id, 1);
      return focus(row.id);
    }
    if (e.key === 'ArrowUp' && field.selectionStart === 0) {
      stop();
      return focus(rows.slice(0, i).reverse().find((r) => fields.current.has(r.id))?.id);
    }
    if (e.key === 'ArrowDown' && field.selectionEnd === field.value.length) {
      stop();
      return focus(rows.slice(i + 1).find((r) => fields.current.has(r.id))?.id);
    }
    if (!canEdit) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      stop();
      const at = field.selectionStart;
      if (!field.value.trim() && row.depth > 0) {
        outdent(app.doc, row.id);
        return focus(row.id);
      }
      if (editable(row) && at < field.value.length && at > 0) {
        const rest = field.value.slice(at).trimStart();
        app.type(row.id, field.value.slice(0, at).trimEnd());
        return focus(addBranch(app.doc, row.parent, row.index + 1, rest), 'start');
      }
      if (at === 0 && field.value) return focus(addBranch(app.doc, row.parent, row.index));
      return focus(addBranch(app.doc, row.parent, row.index + 1));
    }
    if (e.key === 'Tab') {
      stop();
      const moved = e.shiftKey ? outdent(app.doc, row.id) : indent(app.doc, row.id);
      if (!moved) app.say(e.shiftKey ? 'Already at the top level' : 'There’s no line above to go under');
      return focus(row.id);
    }
    if (e.key === 'Backspace' && !field.value && editable(row)) {
      stop();
      const before = rows.slice(0, i).reverse().find((r) => fields.current.has(r.id));
      removeLine(app.doc, row.id);
      if (before) focus(before.id);
    }
  };

  const mark = (row: Row) => `var(--ink-${row.unit.item.ink})`;
  return (
    <aside className='outline' aria-label='Outline'>
      <header>
        <h2>Outline</h2>
        <div>
          <button
            type='button'
            className='word'
            disabled={!rows.length}
            onClick={() => {
              void navigator.clipboard
                .writeText(outlineText(app.view.structure()))
                .then(() => app.say('Outline copied'), () => app.problem('The outline couldn’t be copied. Export it from the menu instead.'));
            }}
          >
            Copy
          </button>
          <button type='button' className='word' onClick={onClose}>
            Close
          </button>
        </div>
      </header>
      <ul className='outline-list' role='tree' aria-label='Everything on the board'>
        {rows.map((row, i) => {
          const { item } = row.unit;
          const label = labelFor(row);
          const still = item.kind === 'magnet' || item.kind === 'arrow' || (item.kind === 'note' && !editable(row));
          const chosen = state.selection.has(row.id);
          return (
            <li
              key={row.id}
              role='treeitem'
              aria-level={row.depth + 1}
              aria-posinset={row.index + 1}
              aria-selected={chosen}
              className={`outline-row${chosen ? ' is-chosen' : ''}${row.depth ? '' : ' is-top'}${item.struck ? ' is-struck' : ''}`}
              style={{ '--depth': Math.min(row.depth, 9), '--mark': mark(row) } as React.CSSProperties}
            >
              {still ? (
                <span className='still'>{row.text}</span>
              ) : (
                <>
                  {label && <span className='kind'>{label}</span>}
                  <textarea
                    ref={(field) => {
                      if (field) fields.current.set(row.id, field);
                      else fields.current.delete(row.id);
                    }}
                    rows={1}
                    value={item.text}
                    readOnly={!canEdit}
                    placeholder={label ? `Describe this ${label.toLowerCase()}` : ''}
                    aria-label={`${label ?? 'Line'} ${row.index + 1}, level ${row.depth + 1}${item.struck ? ', crossed out' : ''}`}
                    onChange={(e) => app.type(row.id, e.target.value)}
                    onKeyDown={(e) => keys(e, row, i)}
                    onFocus={() => {
                      if (app.state.editing) app.stopEditing();
                      app.update({ selection: new Set([row.id]), tool: 'select' });
                      app.reveal(row.id);
                    }}
                  />
                </>
              )}
            </li>
          );
        })}
        {!rows.length && (
          <li role='none' style={{ padding: '14px 12px' }}>
            {canEdit ? (
              <button type='button' className='word lined' onClick={() => focus(addBranch(app.doc, '', 0))}>
                Write the first line
              </button>
            ) : (
              'There’s nothing on this board yet.'
            )}
          </li>
        )}
      </ul>
      {canEdit && (
        <footer>
          <kbd>Enter</kbd> adds a line. <kbd>Tab</kbd> and <kbd>Shift Tab</kbd> move it in and out.{' '}
          <kbd>Escape</kbd> goes to the board.
        </footer>
      )}
    </aside>
  );
}
