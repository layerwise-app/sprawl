import { createFileRoute } from '@tanstack/react-router';
import { BoardScreen } from '~/components/board/BoardScreen';
import { Wall } from '~/components/board/Wall';
import { welcome } from '~/board/content';
import { freshContent, openContent } from '~/board/library';
import { config } from '~/config';
import { shareSearch } from '~/lib/back-to-share';
import { site, siteUrl } from '~/lib/site';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/')({
  validateSearch: shareSearch,
  head: () =>
    seo({
      title: `${config.name}: a whiteboard that can tidy itself`,
      description: site.description,
      path: '/',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: site.name,
        description: site.description,
        applicationCategory: 'DesignApplication',
        operatingSystem: 'Any',
        url: siteUrl('/')
      }
    }),
  component: Home
});

const first = () => welcome(window.innerWidth < 600);

function Home() {
  return (
    <BoardScreen
      name='first'
      heading={`${config.name}. ${config.tagline}`}
      open={(userId) => openContent('first', first(), userId)}
      startOver={() => freshContent('first', first())}
      wall={<Wall />}
    />
  );
}
