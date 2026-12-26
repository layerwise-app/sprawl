import { useEffect, useRef } from 'react';
import { build, type BoardContent } from '~/board/content';
import { Doc } from '~/board/doc';
import { View } from '~/board/view';

/** A small picture of a board, painted from its file so it is never old. */
export function Preview({ content }: { content: BoardContent }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    let view: View | null = null;
    // Paint only when it comes near the window.
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting || view) return;
        view = new View(canvas, new Doc('preview', build(content)));
        view.photoAddress = async (src) => src.replace('.webp', '-480.webp');
        const all = view.contentBounds();
        if (all) view.setCamera(view.fit(all, 14, 2, { top: 0, bottom: 0 }));
      },
      { rootMargin: '300px' }
    );
    seen.observe(canvas);
    const size = new ResizeObserver(() => {
      if (!view) return;
      view.resize();
      const all = view.contentBounds();
      if (all) view.setCamera(view.fit(all, 14, 2, { top: 0, bottom: 0 }));
    });
    size.observe(canvas);
    return () => {
      seen.disconnect();
      size.disconnect();
      view?.destroy();
    };
  }, [content]);
  return <canvas ref={ref} className='preview' aria-hidden='true' />;
}
