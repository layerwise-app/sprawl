/// <reference types="vite/client" />
import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRouteWithContext
} from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';
import type * as React from 'react';
import { DefaultCatchBoundary } from '~/components/DefaultCatchBoundary';
import { NotFound } from '~/components/NotFound';
import { config } from '~/config';
import { site } from '~/lib/site';
import { seo } from '~/utils/seo';
import '~/styles/app.css';

const { colors, fonts } = config;
/** Colors and fonts from src/config.ts, for the interface. */
const tokens = `:root{${Object.entries({
  '--enamel': colors.enamel,
  '--gloss': colors.gloss,
  '--aluminum': colors.aluminum,
  '--aluminum-light': colors.aluminumLight,
  '--aluminum-dark': colors.aluminumDark,
  '--line': colors.line,
  '--quiet': colors.quiet,
  '--ink-black': colors.ink.black,
  '--ink-blue': colors.ink.blue,
  '--ink-red': colors.ink.red,
  '--ink-green': colors.ink.green,
  '--font-body': fonts.interface,
  '--font-display': fonts.interface
})
  .map(([key, value]) => `${key}:${value}`)
  .join(';')}}`;

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
}>()({
  // Site-wide defaults; each page's `seo()` overrides tags with the same name.
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, interactive-widget=resizes-visual' },
      { name: 'theme-color', content: config.colors.aluminum },
      ...(site.googleSiteVerification
        ? [
            {
              name: 'google-site-verification',
              content: site.googleSiteVerification
            }
          ]
        : []),
      ...seo({ title: site.name, description: site.description }).meta
    ],
    links: [
      { rel: 'icon', href: '/favicon.ico', sizes: '32x32' },
      { rel: 'icon', href: '/logo.svg', type: 'image/svg+xml' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      { rel: 'manifest', href: '/site.webmanifest' }
    ],
    styles: [{ children: tokens }]
  }),
  errorComponent: (props) => (
    <RootDocument>
      <DefaultCatchBoundary {...props} />
    </RootDocument>
  ),
  notFoundComponent: () => <NotFound />,
  component: RootComponent
});

function RootComponent() {
  return (
    <RootDocument>
      <Outlet />
    </RootDocument>
  );
}

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang='en'>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
