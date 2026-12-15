// Copies the cashier web app (../haji-pos) into www/ and adapts it for the Android app:
// loads Capacitor's runtime and registers the native plugins it uses.
const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, '..', '..', 'haji-pos');
const OUT = path.join(__dirname, '..', 'www');
fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(SRC, OUT, { recursive: true, filter: (p) => !/(^|\/)(sw\.js|manifest\.webmanifest)$/.test(p) });
fs.copyFileSync(path.join(__dirname, '..', 'node_modules/@capacitor/core/dist/capacitor.js'), path.join(OUT, 'js/capacitor.js'));
fs.writeFileSync(path.join(OUT, 'js/native-init.js'),
  "// Android app: expose the native plugins\n" +
  "['BluetoothLe', 'ClassicPrinter', 'Filesystem', 'Share'].forEach(function (n) { try { window.Capacitor.registerPlugin(n); } catch (e) {} });\n");
let html = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
html = html
  .replace('<link rel="manifest" href="manifest.webmanifest">\n', '')
  // older Android WebViews inject Capacitor's bridge as an inline script
  .replace("script-src 'self';", "script-src 'self' 'unsafe-inline';")
  .replace("connect-src 'self';", "connect-src 'self' https://localhost;")
  .replace('<script type="module" src="js/app.js"></script>',
    '<script src="js/capacitor.js"></script>\n<script src="js/native-init.js"></script>\n<script type="module" src="js/app.js"></script>');
fs.writeFileSync(path.join(OUT, 'index.html'), html);
console.log('web app copied to www/');
