import { createFileRoute } from '@tanstack/react-router';
import { BoardScreen } from '~/components/board/BoardScreen';
import { openBoard } from '~/board/library';
import { config } from '~/config';
import { shareSearch } from '~/lib/back-to-share';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/b/$id')({
  validateSearch: shareSearch,
  head: () => seo({ title: `Your board on ${config.name}`, noindex: true }),
  component: Own
});

function Own() {
  const { id } = Route.useParams();
  return <BoardScreen name={id} heading='Your board' open={(userId) => openBoard(id, userId)} />;
}
