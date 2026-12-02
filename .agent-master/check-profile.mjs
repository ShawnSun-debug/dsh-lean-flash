import { readFileSync } from 'node:fs';

const manifestPath = 'C:/Users/charl/.dsh/profiles/desktop/package.json';
const packageDir = 'C:/Users/charl/.dsh/profiles/desktop/node_modules/dsh-lean-router';

const buf = readFileSync(manifestPath);
const bom = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
const manifest = JSON.parse(buf.toString('utf8'));
const installed = JSON.parse(readFileSync(packageDir + '/package.json', 'utf8'));
const bands = readFileSync(packageDir + '/lib/bands.js', 'utf8');

console.log('manifest BOM:', bom);
console.log('manifest version:', manifest.dependencies['dsh-lean-router']);
console.log('installed version:', installed.version);
console.log('opener removed:', !/We need/.test(bands) && !/I'm doing/.test(bands));
