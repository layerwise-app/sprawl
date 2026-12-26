import { createFileRoute } from '@tanstack/react-router';
import { BoardScreen } from '~/components/board/BoardScreen';
import { openLink } from '~/board/library';
import { config } from '~/config';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/s/$token')({
  head: () => {
    const tags = seo({ title: `A shared board on ${config.name}`, noindex: true });
    // The address is the key to the board; never pass it on to other sites.
    return { ...tags, meta: [...tags.meta, { name: 'referrer', content: 'no-referrer' }] };
  },
  component: Shared
});

function Shared() {
  const { token } = Route.useParams();
  return <BoardScreen name={token} heading='A shared board' open={() => openLink(token)} />;
}
