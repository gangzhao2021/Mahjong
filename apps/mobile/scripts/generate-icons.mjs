// Original Five of Dots artwork. All coordinates are relative to the tile centre.
// Render every platform from the same paths without a system font dependency.
import { readFileSync, writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import { PNG } from 'pngjs';

const palette = {
  face: ['#fffef2', '#fff6d9', '#efdbac'],
  bevel: ['#fffdf1', '#e7bf78', '#b97b39'],
  base: ['#57b999', '#128064', '#083f35'],
  gold: ['#fff4bd', '#edb65b', '#ae6826'],
  pine: ['#094c40', '#087763', '#149278'],
  blue: ['#132f54', '#175584', '#2887a6'],
  red: ['#9b2021', '#d53627', '#f4613a'],
};
const gradients = Object.entries(palette).map(([id, [top, mid, bottom]]) =>
  `<linearGradient id="${id}" x1="20%" x2="65%" y1="0%" y2="100%">
    <stop stop-color="${top}"/><stop offset=".6" stop-color="${mid}"/><stop offset="1" stop-color="${bottom}"/>
  </linearGradient>`).join('');
const background = `<rect x="-512" y="-512" width="1024" height="1024" fill="url(#felt)"/>
  <g fill="none" stroke="#c3e7c4" opacity=".105">
    ${[427, 435, 490, 569, 578].map(r => `<circle r="${r}" stroke-width="3"/>`).join('')}
  </g>`;
const pips = [[-132, -172, 'blue'], [132, -172, 'pine'], [-132, 172, 'pine'], [132, 172, 'blue'], [0, 0, 'red']];
function dot([x, y, color], small) {
  const center = color === 'red';
  const flower = Array.from({ length: 5 }, (_, i) =>
    `<path transform="rotate(${72 * i})" d="M0 -9 C-31 -23 -20 -50 0 -43 C20 -50 31 -23 0 -9" fill="#fff3ca"/>`).join('');
  return `<g transform="translate(${x} ${y}) scale(${center ? 1.21 : 1})">
    <circle cy="3" r="87" fill="#fffefa"/>
    <circle r="86" fill="url(#gold)"/>
    <circle r="79" fill="url(#${color})"/>
    ${small ? '' : '<circle r="61" stroke="#fff8d7" stroke-width="5" fill="none"/>'}
    ${center && !small ? flower : '<circle r="32" fill="#fff6de"/>'}
    ${small ? '' : '<circle r="11" fill="url(#gold)"/>'}
  </g>`;
}
function tile(mono, small) {
  const face = '<rect x="-270" y="-337" width="540" height="674" rx="86"';
  if (mono) {
    return `<g mask="url(#cutouts)">${face} fill="white"/></g>`;
  }
  return `<rect x="-268" y="-300" width="540" height="710" rx="95" fill="#031e19" opacity=".44"/>
    <rect x="-270" y="-316" width="540" height="706" rx="90" fill="url(#base)" stroke="#062f26" stroke-width="7"/>
    <rect x="-270" y="-332" width="540" height="681" rx="88" fill="url(#bevel)"/>
    ${face} fill="url(#face)" stroke="#ffffec" stroke-width="7"/>
    <rect x="-249" y="-316" width="498" height="632" rx="69" fill="none" stroke="#ce9e53" stroke-width="4"/>
    ${pips.map(p => dot(p, small)).join('')}`;
}

function render(name, size, scale, { felt = false, mono = false, opaque = false } = {}) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-512 -512 1024 1024" width="${size}" height="${size}">
    <defs>${gradients}
      <radialGradient id="felt" cx="36%" cy="23%" r="84%">
        <stop stop-color="#348967"/><stop offset=".63" stop-color="#115541"/><stop offset="1" stop-color="#092f28"/>
      </radialGradient>
      <mask id="cutouts" maskUnits="userSpaceOnUse" x="-300" y="-350" width="600" height="700">
        <rect x="-300" y="-350" width="600" height="700" fill="white"/>
        ${pips.map(([x,y]) => `<circle cx="${x}" cy="${y}" r="79" fill="black"/>`).join('')}
      </mask>
    </defs>
    ${felt ? background : ''}
    ${scale ? `<g transform="scale(${scale}) rotate(-10) translate(0 ${mono ? 0 : -26})">${tile(mono, size < 64)}</g>` : ''}
  </svg>`;
  const rendered = new Resvg(svg).render();
  const data = Buffer.from(rendered.pixels);
  for (let i = 0; i < data.length; i += 4) {
    if (opaque && data[i + 3] !== 255) throw new Error('Unexpected transparency in ' + name);
    if (!opaque && data[i + 3]) {
      const distance = Math.hypot(i / 4 % size - size / 2, Math.floor(i / 4 / size) - size / 2);
      if (name.startsWith('android') && distance > size * 33 / 108) throw new Error('Adaptive icon exceeds safe zone');
      // Resvg outputs premultiplied RGBA. PNG stores straight alpha.
      for (let c = i; c < i + 3; c++) data[c] = Math.min(255, Math.round(data[c] * 255 / data[i + 3]));
    }
  }
  const png = PNG.sync.write({ width: size, height: size, data }, { colorType: opaque ? 2 : 6 });
  const dest = new URL('../assets/' + name + '.png', import.meta.url);
  if (process.argv.includes('--check')) {
    const previous = PNG.sync.read(readFileSync(dest));
    if (previous.width !== size || previous.height !== size || !previous.data.equals(data)) throw new Error('Regenerate ' + name);
  } else writeFileSync(dest, png);
}

render('icon', 1024, 1.05, { felt: true, opaque: true });
render('favicon', 48, 1.12, { felt: true, opaque: true });
render('android-icon-background', 1024, 0, { felt: true, opaque: true });
render('android-icon-foreground', 1024, 0.70);
render('android-icon-monochrome', 1024, 0.72, { mono: true });
render('splash-icon', 1024, 0.91);
