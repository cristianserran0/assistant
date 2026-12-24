/* The first screen, as HTML: for a page to hold while the app loads, so the
   assistant is there with the page and nothing moves when it takes over.

     firstScreen(config, { close: true, pick: true })

   Called when the page is built, or on a server. The components are the
   app's own, drawn once with no chat in them. `can` says which of the
   optional controls the page will offer (host.ts), as their buttons show
   already. In the page, waiting.js looks after it until mount() takes over. */
import { renderToStaticMarkup } from 'react-dom/server';
import { Assistant } from './Assistant';
import { configure, type Config } from './config';
import { setHost } from './host';

export function firstScreen(site?: Partial<Config>, can: { close?: boolean; pick?: boolean } = {}): string {
  configure(site);
  setHost({ close: can.close ? () => {} : undefined, pick: can.pick ? () => {} : undefined });
  return renderToStaticMarkup(<Assistant />);
}
