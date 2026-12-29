// Makes the hosted app from the same page as the Claude version (../phone/index.html).
// The results are committed, so this folder can be deployed on its own. Run `npm run build` after changing the page.
import {readFileSync, writeFileSync} from 'node:fs';
const at = p => new URL(p, import.meta.url);

export function build() {
  let page = readFileSync(at('../phone/index.html'), 'utf8');
  const swap = (from, to) => {
    if (page.split(from).length !== 2) throw new Error('build.mjs: expected this once in the page: ' + from);
    page = page.replace(from, () => to);
  };
  const block = page.match(/\/\* prompts:[\s\S]*?\*\/\n([\s\S]*?)\/\* end prompts \*\/\n/);
  const categories = block[1].match(/^const CATEGORIES = .*\n/m)[0];
  swap(block[0], categories + 'const PROMPTS = {};\n');
  swap(page.match(/<meta name="claude:search".*>\n/)[0],
`<meta name="theme-color" content="#c4432b">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Bookshelf">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icon-180.png"><link rel="icon" href="/icon-180.png">
<link rel="stylesheet" href="/app.css"><script src="/app.js"></script>
`);
  swap('<claude-share></claude-share>', '<div id="appmenu"></div>');
  swap("This page doesn't save what you write.", "What you write and your book list go to Claude for the answer. This app doesn't keep them.");
  return {
    'public/index.html': page,
    'src/prompts.js': '// Made by build.mjs from ../phone/index.html. Change it there.\n' + block[1].replace('const CATEGORIES', 'export const CATEGORIES').replace('const PROMPTS', 'export const PROMPTS'),
  };
}
if (process.argv[1] === at(import.meta.url).pathname) for (const [file, text] of Object.entries(build())) writeFileSync(at(file), text);
