/* The ready-made script (ready/assistant.js, made by scripts/ready.mjs): the
   app with React inside and its icons included, for a page with no build of
   its own. It puts one name on the page:

     const controls = Assistant.mount(element, config, host); */
import { icons } from 'csds/icons/icons';
import 'csds/behaviour/dropdown.js';   // the list of chats opens with the open one in view
import { mount as start, type Config, type Host } from '../app/main';

export function mount(element: HTMLElement, site: Partial<Config> = {}, page: Host = {}) {
  return start(element, { ...site, icons: { ...icons, ...site.icons } }, page);
}
