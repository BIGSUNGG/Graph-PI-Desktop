import fs from 'node:fs';
let html = fs.readFileSync('dist/index.html', 'utf8');
const js = html.match(/<script type="module"[^>]*src="\.\/(assets\/[^"]+\.js)"[^>]*><\/script>/);
const css = html.match(/<link rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+\.css)"[^>]*>/);
if (!js) throw new Error('script not found');
if (css) html = html.replace(css[0], () => '<style>' + fs.readFileSync('dist/' + css[1], 'utf8') + '</style>');
// 인라인 module 스크립트는 defer 가 없어 head 에 두면 #root 보다 먼저 실행된다. body 끝으로 옮긴다.
html = html.replace(js[0], '');
html = html.replace('</body>', () => '<script type="module">' + fs.readFileSync('dist/' + js[1], 'utf8').split('</script').join('<\/script') + '</script>\n</body>');
fs.writeFileSync('dist/single.html', html);
console.log('css inlined', !!css, 'external left:', /(<script[^>]+src=)|(<link[^>]+href=)/.test(html));
