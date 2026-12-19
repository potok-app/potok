/* udawany-clasp.js – udaje clasp (narzędzie Google) dla testy/test-wydawania.js.
   Stan „projektu w Google” trzyma w pliku JSON (zmienna UDAWANY_CLASP_STAN):
   { kodGoogle, manifest, innePliki, wersje: {nrWersjiProjektu: kod}, wdrozenie, wywolania }. */
const fs = require('fs');
const path = require('path');
const PLIK = process.env.UDAWANY_CLASP_STAN;
const stan = JSON.parse(fs.readFileSync(PLIK, 'utf8'));
const arg = process.argv.slice(2);
const opcja = n => { const i = arg.indexOf(n); return i >= 0 ? arg[i + 1] : undefined; };
stan.wywolania.push(arg.join(' '));
const zapisz = () => fs.writeFileSync(PLIK, JSON.stringify(stan, null, 1));
const ID = 'AKfyTESTOWEWDROZENIE1234567890';

switch (arg[0]) {
  case 'show-authorized-user':
    console.log(JSON.stringify({ loggedIn: stan.zalogowany !== false, email: 'ktos@example.com' }));
    break;
  case 'pull':
    fs.writeFileSync(path.join(process.cwd(), 'Kod.gs'), stan.kodGoogle);
    fs.writeFileSync(path.join(process.cwd(), 'appsscript.json'), stan.manifest);
    for (const n of stan.innePliki || []) fs.writeFileSync(path.join(process.cwd(), n), '//');
    console.log('Pulled 2 files.');
    break;
  case 'list-deployments':
    console.log('Fetching deployments...\n' + JSON.stringify([{ deploymentId: 'AKfyHEAD', versionNumber: undefined }, { deploymentId: ID, versionNumber: stan.wdrozenie, description: 'x' }]));
    break;
  case 'push':
    stan.kodGoogle = fs.readFileSync(path.join(process.cwd(), 'Kod.gs'), 'utf8');
    stan.manifest = fs.readFileSync(path.join(process.cwd(), 'appsscript.json'), 'utf8');
    console.log('Pushed 2 files.');
    break;
  case 'update-deployment': {
    if (arg[1] !== ID) { console.error('zły deploymentId'); process.exit(1); }
    let v = Number(opcja('-V'));
    if (!v) { v = Math.max(...Object.keys(stan.wersje).map(Number)) + 1; stan.wersje[v] = stan.kodGoogle; }
    stan.wdrozenie = v;
    console.log(JSON.stringify({ deploymentId: ID, versionNumber: v, description: opcja('-d') }));
    break;
  }
  default:
    console.error('nieznane polecenie ' + arg[0]); process.exit(1);
}
zapisz();
