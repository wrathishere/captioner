// Copy bundled fonts and the libass (WebAssembly) preview engine out of node_modules.
import { cpSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fonts = {
  montserrat: ['400Regular', '700Bold', '900Black'],
  poppins: ['400Regular', '700Bold'],
  inter: ['400Regular', '700Bold'],
  anton: ['400Regular'],
  'bebas-neue': ['400Regular'],
  bangers: ['400Regular'],
  'noto-sans': ['400Regular', '700Bold'],
  'noto-sans-devanagari': ['400Regular', '700Bold'],
};
const out = join(root, 'vendor', 'fonts');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [name, weights] of Object.entries(fonts)) {
  for (const weight of weights) {
    const folder = join(root, 'node_modules', '@expo-google-fonts', name, weight);
    for (const file of readdirSync(folder).filter((f) => f.endsWith('.ttf'))) cpSync(join(folder, file), join(out, file));
  }
}
cpSync(join(root, 'node_modules', 'jassub', 'dist'), join(root, 'public', 'jassub'), { recursive: true });
