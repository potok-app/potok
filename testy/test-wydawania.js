/* test-wydawania.js – sprawdza narzedzia/wydaj-skrypt.js bez Google:
   clasp udaje testy/udawany-clasp.js, a adres /exec – mały serwer w tym teście.
   Pilnuje najważniejszego: istniejące wdrożenie (ten sam adres), kopia kodu
   z Google przed wysłaniem, sprawdzenie klucza przed wysłaniem, cofnięcie.
   Użycie: node testy/test-wydawania.js */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { execFile } = require('child_process');

const KATALOG = path.resolve(__dirname, '..');
const kodRepo = fs.readFileSync(path.join(KATALOG, 'skrypt-google', 'Kod.gs'), 'utf8');
const WERSJA = Number(kodRepo.match(/const WERSJA_SKRYPTU = (\d+);/)[1]);
const ID = 'AKfyTESTOWEWDROZENIE1234567890';
const MANIFEST = '{"timeZone":"Europe/Warsaw","webapp":{"executeAs":"USER_DEPLOYING","access":"ANYONE_ANONYMOUS"}}';
const wersjaKodu = k => Number((k.match(/const WERSJA_SKRYPTU = (\d+);/) || [])[1]);

function nowyStan(katalog, zmiany = {}) {
  const stary = kodRepo.replace(`WERSJA_SKRYPTU = ${WERSJA};`, `WERSJA_SKRYPTU = ${WERSJA - 1};`)
    .replace("const KLUCZ = 'WSTAW_KLUCZ';", "const KLUCZ = 'prawdziwy-klucz-z-google';");
  const stan = { kodGoogle: stary, manifest: MANIFEST, wersje: { 20: stary }, wdrozenie: 20, wywolania: [], ...zmiany };
  fs.writeFileSync(path.join(katalog, 'stan.json'), JSON.stringify(stan));
}
const czytajStan = k => JSON.parse(fs.readFileSync(path.join(k, 'stan.json'), 'utf8'));

/** Udawany adres /exec: GET – wersja wdrożonego kodu, POST – odpowiedź skryptu. */
function serwer(katalog, odpowiedzPost) {
  const s = http.createServer((req, res) => {
    let cialo = '';
    req.on('data', c => { cialo += c; });
    req.on('end', () => {
      const stan = czytajStan(katalog);
      if (req.method === 'POST') { stan.posty = (stan.posty || []).concat(cialo); fs.writeFileSync(path.join(katalog, 'stan.json'), JSON.stringify(stan)); }
      res.end(JSON.stringify(req.method === 'GET'
        ? { potok: 'skrypt działa', wersja: wersjaKodu(stan.wersje[stan.wdrozenie]) }
        : odpowiedzPost));
    });
  });
  return new Promise(r => s.listen(0, '127.0.0.1', () => r(s)));
}

function uruchom(katalog, s, polecenie) {
  const env = { ...process.env, POTOK_TAK: '1', POTOK_WYDAWANIE: path.join(katalog, 'wydawanie'),
    POTOK_MANIFEST: path.join(katalog, 'appsscript.json'),
    POTOK_CLASP: `"${process.execPath}" "${path.join(__dirname, 'udawany-clasp.js')}"`,
    UDAWANY_CLASP_STAN: path.join(katalog, 'stan.json'),
    POTOK_ADRES_EXEC: `http://127.0.0.1:${s.address().port}/exec` };
  return new Promise(r => execFile(process.execPath, [path.join(KATALOG, 'narzedzia', 'wydaj-skrypt.js'), polecenie], { env, timeout: 120000 },
    (blad, stdout, stderr) => r({ kod: blad ? blad.code : 0, tekst: stdout + stderr })));
}
const ustawienia = k => {
  fs.mkdirSync(path.join(k, 'wydawanie'), { recursive: true });
  fs.writeFileSync(path.join(k, 'wydawanie', 'ustawienia.json'), JSON.stringify({ scriptId: 'SKRYPT_TESTOWY_1234567890', deploymentId: ID }));
};
const nowyKatalog = () => fs.mkdtempSync(path.join(os.tmpdir(), 'potok-wydawanie-'));

(async () => {
  // 1. Bez ustawień: zatrzymanie i szablon do wypełnienia, nic nie wywołane.
  {
    const k = nowyKatalog(); nowyStan(k);
    const s = await serwer(k, { blad: 'zły klucz' });
    const r = await uruchom(k, s, 'wydaj');
    s.close();
    assert.notStrictEqual(r.kod, 0, r.tekst);
    assert(/Brak ustawień/.test(r.tekst), r.tekst);
    assert(fs.existsSync(path.join(k, 'wydawanie', 'ustawienia.json')));
    assert.deepStrictEqual(czytajStan(k).wywolania, []);
  }

  // 2. Pełne wydanie, potem cofnięcie.
  {
    const k = nowyKatalog(); nowyStan(k); ustawienia(k);
    const s = await serwer(k, { blad: 'zły klucz' });
    const r = await uruchom(k, s, 'wydaj');
    assert.strictEqual(r.kod, 0, r.tekst);
    let stan = czytajStan(k);
    // Kod z repozytorium (ze znacznikiem, bez klucza) wysłany, to samo wdrożenie przestawione.
    assert.strictEqual(stan.kodGoogle, kodRepo);
    assert.strictEqual(stan.wdrozenie, 21);
    assert(stan.wywolania.some(w => w.startsWith(`update-deployment ${ID} -d`)), stan.wywolania.join('\n'));
    assert(!stan.wywolania.some(w => /^(create-deployment|deploy)\b/.test(w)), 'nie wolno tworzyć nowego wdrożenia (zmieniłby się adres)');
    // Kolejność: kopia z Google i sprawdzenie klucza PRZED wysłaniem.
    const nr = p => stan.wywolania.findIndex(w => w.startsWith(p));
    assert(nr('pull') >= 0 && nr('pull') < nr('push'), 'najpierw kopia z Google, potem wysłanie');
    assert.strictEqual(JSON.parse(stan.posty[0]).klucz, 'sprawdzenie-przed-wydaniem');
    // Kopia z Google zapisana, manifest wzięty z Google (pierwsze wydanie).
    const kopie = fs.readdirSync(path.join(k, 'wydawanie', 'kopie-z-google'));
    assert.strictEqual(kopie.length, 1);
    assert(fs.readFileSync(path.join(k, 'wydawanie', 'kopie-z-google', kopie[0], 'Kod.gs'), 'utf8').includes('prawdziwy-klucz-z-google'));
    assert.strictEqual(fs.readFileSync(path.join(k, 'appsscript.json'), 'utf8'), MANIFEST);
    assert.strictEqual(stan.manifest, MANIFEST);
    const historia = fs.readFileSync(path.join(k, 'wydawanie', 'historia.txt'), 'utf8');
    assert(new RegExp(`wydano skrypt v${WERSJA} \\(było v${WERSJA - 1}\\) \\| wdrożenie: wersja 21, było 20`).test(historia), historia);
    assert(new RegExp(`GOTOWE: działa skrypt v${WERSJA}`).test(r.tekst), r.tekst);

    const c = await uruchom(k, s, 'cofnij');
    s.close();
    assert.strictEqual(c.kod, 0, c.tekst);
    stan = czytajStan(k);
    assert.strictEqual(stan.wdrozenie, 20);
    assert(stan.wywolania.some(w => w.startsWith(`update-deployment ${ID} -V 20`)), stan.wywolania.join('\n'));
    assert(new RegExp(`działa skrypt v${WERSJA - 1}`).test(c.tekst), c.tekst);
  }

  // 3. Działający skrypt nie odpowiada „zły klucz” – nic nie wysłane.
  {
    const k = nowyKatalog(); nowyStan(k); ustawienia(k);
    const s = await serwer(k, { cos: 'innego' });
    const r = await uruchom(k, s, 'wydaj');
    s.close();
    assert.notStrictEqual(r.kod, 0, r.tekst);
    const stan = czytajStan(k);
    assert(!stan.wywolania.some(w => /^(push|update-deployment)/.test(w)), stan.wywolania.join('\n'));
    assert.strictEqual(stan.wdrozenie, 20);
  }

  // 4. W projekcie Google jest dodatkowy plik – wysłanie by go usunęło, więc stop.
  {
    const k = nowyKatalog(); nowyStan(k, { innePliki: ['Inny.gs'] }); ustawienia(k);
    const s = await serwer(k, { blad: 'zły klucz' });
    const r = await uruchom(k, s, 'wydaj');
    s.close();
    assert.notStrictEqual(r.kod, 0, r.tekst);
    assert(/inne pliki/.test(r.tekst), r.tekst);
    assert(!czytajStan(k).wywolania.some(w => /^push/.test(w)));
  }

  // 5. Cofnięcie bez żadnego wydania w historii – stop, nic nie zmienione.
  {
    const k = nowyKatalog(); nowyStan(k); ustawienia(k);
    const s = await serwer(k, { blad: 'zły klucz' });
    const r = await uruchom(k, s, 'cofnij');
    s.close();
    assert.notStrictEqual(r.kod, 0, r.tekst);
    assert.deepStrictEqual(czytajStan(k).wywolania, []);
  }
  console.log('Wydawanie skryptu Google: OK (5 przypadków)');
})().catch(e => { console.error(e); process.exit(1); });
