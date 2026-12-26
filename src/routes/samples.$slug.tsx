import { createFileRoute, notFound } from '@tanstack/react-router';
import { BoardScreen } from '~/components/board/BoardScreen';
import { Wall } from '~/components/board/Wall';
import { samples } from '~/board/content';
import { freshContent, openContent } from '~/board/library';
import { config } from '~/config';
import { shareSearch } from '~/lib/back-to-share';
import { seo } from '~/utils/seo';

const find = (slug: string) =>
  config.parts.samples ? samples.find((s) => s.slug === slug) : undefined;

export const Route = createFileRoute('/samples/$slug')({
  validateSearch: shareSearch,
  beforeLoad: ({ params }) => {
    if (!find(params.slug)) throw notFound();
  },
  head: ({ params }) => {
    const board = find(params.slug);
    return seo({
      title: board ? `${board.title}, a sample board on ${config.name}` : config.name,
      description: board?.about,
      path: `/samples/${params.slug}`
    });
  },
  component: Sample
});

function Sample() {
  const { slug } = Route.useParams();
  const board = find(slug)!;
  const id = `sample-${slug}`;
  return (
    <BoardScreen
      name={id}
      heading={`${board.title}. ${board.about}`}
      open={(userId) => openContent(id, board, userId)}
      startOver={() => freshContent(id, board)}
      wall={<Wall current={slug} />}
    />
  );
}
