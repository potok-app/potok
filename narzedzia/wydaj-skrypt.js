/* wydaj-skrypt.js – wydaje nową wersję skryptu Google jednym poleceniem
   (uruchamia go „Wydaj skrypt Google.bat” na laptopie).

   Po co: wcześniej po każdej zmianie skryptu trzeba było wkleić cały kod na
   script.google.com i ręcznie zrobić „Nową wersję” wdrożenia. Teraz robi to
   clasp – oficjalne narzędzie Google do Apps Script.

   Co robi (polecenie „wydaj”):
     1. czyta ustawienia (identyfikator skryptu i wdrożenia) z wydawanie/ustawienia.json,
     2. sprawdza kod: testy skryptu (testy/test-skryptu.js) i znacznik WSTAW_KLUCZ,
     3. sprawdza, czy clasp jest zalogowany,
     4. ściąga obecny kod z Google do kopii (wydawanie/kopie-z-google/<data-czas>/),
     5. upewnia się, że klucz główny jest we Właściwościach skryptu (KLUCZ_GLOWNY),
        bo wysyłany kod ma w miejscu klucza tylko znacznik WSTAW_KLUCZ,
     6. zapamiętuje numer wersji, na którą wskazuje wdrożenie (do cofnięcia),
     7. wysyła kod i przestawia ISTNIEJĄCE wdrożenie na nową wersję
        (adres /exec zostaje ten sam – urządzenia nie tracą połączenia),
     8. pyta działający skrypt o wersję i porównuje z Kod.gs.
   Polecenie „cofnij”: przestawia wdrożenie z powrotem na wersję sprzed
   ostatniego wydania (zapisaną w wydawanie/historia.txt).

   Co zostaje TYLKO na laptopie (folder wydawanie/ jest w .gitignore):
     - ustawienia.json (identyfikatory skryptu i wdrożenia),
     - kopie kodu z Google (mogą zawierać Twój klucz),
     - historia wydań.
   Token clasp leży w %USERPROFILE%\.clasprc.json (zapisuje go „clasp login”).
   NIE wkładamy go do GitHub Actions: daje dostęp do wszystkich skryptów
   konta, a repozytorium jest publiczne.

   Użycie: node narzedzia/wydaj-skrypt.js [wydaj|cofnij]
   Zmienne tylko dla testów (testy/test-wydawania.js): POTOK_CLASP, POTOK_ADRES_EXEC,
   POTOK_WYDAWANIE, POTOK_MANIFEST, POTOK_TAK. */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const readline = require('readline');

const KATALOG = path.resolve(__dirname, '..');
const WYDAWANIE = process.env.POTOK_WYDAWANIE || path.join(KATALOG, 'wydawanie');
const USTAWIENIA = path.join(WYDAWANIE, 'ustawienia.json');
const HISTORIA = path.join(WYDAWANIE, 'historia.txt');
const KOD = path.join(KATALOG, 'skrypt-google', 'Kod.gs');
const MANIFEST = process.env.POTOK_MANIFEST || path.join(KATALOG, 'skrypt-google', 'appsscript.json');
// Stała wersja clasp (3.x). Nowszą wpisz tu po sprawdzeniu, że polecenia się nie zmieniły.
const CLASP = process.env.POTOK_CLASP || 'npx --yes @google/clasp@3.4.1';
const ZNACZNIK = 'WSTAW_' + 'KLUCZ';
const LIMIT_CLASP_MS = 4 * 60 * 1000;   // pojedyncze polecenie clasp trwa zwykle kilka sekund

const start = Date.now();
let krokNr = 0, krokow = 8;
function krok(opis) {
  krokNr++;
  const s = Math.round((Date.now() - start) / 1000);
  console.log(`\n[${krokNr}/${krokow}] ${opis}   (minęło ${s} s)`);
}
class Stop extends Error {}
const stop = (tekst) => { throw new Stop(tekst); };
const teraz = () => new Date().toLocaleString('sv-SE').replace('T', ' ');   // 2026-12-19 16:05:09

/** Uruchamia clasp w folderze z .clasp.json. Zwraca wypisany tekst. */
function clasp(argumenty, folder) {
  // Na Windows npx to plik .cmd – potrzebna powłoka. Argumenty są nasze
  // (bez cudzysłowów i znaków specjalnych), więc proste cytowanie wystarczy.
  const polecenie = CLASP + ' ' + argumenty.map(a => /^[\w@.:\/=-]+$/.test(a) ? a : `"${a}"`).join(' ');
  const r = spawnSync(polecenie, { cwd: folder, shell: true, encoding: 'utf8',
    stdio: ['inherit', 'pipe', 'inherit'], timeout: LIMIT_CLASP_MS });
  if (r.error && r.error.code === 'ETIMEDOUT') stop(`clasp nie odpowiedział w ${LIMIT_CLASP_MS / 60000} min (${argumenty[0]}). Sprawdź internet i spróbuj jeszcze raz.`);
  if (r.status !== 0) stop(`clasp ${argumenty[0]} zakończył się błędem (kod ${r.status}).\n${(r.stdout || '').trim()}`);
  return r.stdout || '';
}
/** clasp z --json – wynik jako obiekt. */
function claspJson(argumenty, folder) {
  const tekst = clasp([...argumenty, '--json'], folder);
  const a = tekst.search(/[\[{]/), b = Math.max(tekst.lastIndexOf('}'), tekst.lastIndexOf(']'));
  try { return JSON.parse(tekst.slice(a, b + 1)); }
  catch { stop(`Nie rozumiem odpowiedzi clasp ${argumenty[0]}:\n${tekst}`); }
}

/** Folder roboczy z .clasp.json (scriptExtensions .gs – plik w Google to Kod.gs, nie Kod.js). */
function folderClasp(nazwa, scriptId) {
  const f = path.join(WYDAWANIE, nazwa);
  fs.mkdirSync(f, { recursive: true });
  fs.writeFileSync(path.join(f, '.clasp.json'), JSON.stringify({ scriptId, rootDir: '.', scriptExtensions: ['.gs'] }, null, 2));
  return f;
}

function czytajUstawienia() {
  if (!fs.existsSync(USTAWIENIA)) {
    fs.mkdirSync(WYDAWANIE, { recursive: true });
    fs.writeFileSync(USTAWIENIA, JSON.stringify({ scriptId: 'WKLEJ_IDENTYFIKATOR_SKRYPTU', deploymentId: 'WKLEJ_IDENTYFIKATOR_WDROZENIA' }, null, 2));
    stop(`Brak ustawień. Utworzyłem plik:\n  ${USTAWIENIA}\nWpisz w nim identyfikator skryptu i wdrożenia (skąd je wziąć: POSTEP.md, „Wydawanie skryptu Google – kroki jednorazowe”).`);
  }
  const u = JSON.parse(fs.readFileSync(USTAWIENIA, 'utf8'));
  if (!/^[\w-]{20,}$/.test(u.scriptId || '')) stop(`W ${USTAWIENIA} brakuje poprawnego scriptId (Ustawienia projektu → Identyfikatory → Identyfikator skryptu).`);
  if (!/^AKfy[\w-]{20,}$/.test(u.deploymentId || '')) stop(`W ${USTAWIENIA} brakuje poprawnego deploymentId (Wdróż → Zarządzaj wdrożeniami → Identyfikator wdrożenia, zaczyna się od AKfy).`);
  return u;
}
const adresExec = u => process.env.POTOK_ADRES_EXEC || `https://script.google.com/macros/s/${u.deploymentId}/exec`;

/** Wersja działającego skryptu: otwarcie adresu /exec (doGet) – bez klucza. */
async function wersjaNaZywo(u) {
  const r = await fetch(adresExec(u), { redirect: 'follow', signal: AbortSignal.timeout(30000) });
  const tekst = await r.text();
  try { return Number(JSON.parse(tekst).wersja) || 0; }
  catch { stop(`Adres /exec nie odpowiada jak skrypt Potoku (HTTP ${r.status}). Sprawdź deploymentId w ustawieniach.`); }
}

/** Numer wersji, na którą wskazuje nasze wdrożenie. */
function wersjaWdrozenia(u, folder) {
  const lista = claspJson(['list-deployments'], folder);
  const w = (Array.isArray(lista) ? lista : []).find(d => d.deploymentId === u.deploymentId);
  if (!w) stop('Nie ma takiego wdrożenia w projekcie skryptu – sprawdź deploymentId i scriptId w ustawieniach.');
  if (!w.versionNumber) stop('To wdrożenie wskazuje na „HEAD” (wdrożenie testowe). Wpisz identyfikator wdrożenia aplikacji internetowej.');
  return Number(w.versionNumber);
}

async function pytaj(tekst) {
  if (process.env.POTOK_TAK === '1') return true;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const odp = await new Promise(r => rl.question(tekst + ' [t/N] ', r));
  rl.close();
  return /^t/i.test(odp.trim());
}

const wersjaKodu = kod => Number((kod.match(/const WERSJA_SKRYPTU = (\d+);/) || [])[1]) || 0;

/** Po wydaniu wersja na żywo potrzebuje chwili – kilka prób co 5 s. */
async function sprawdzNaZywo(u, oczekiwana) {
  let w = 0;
  for (let proba = 1; proba <= 6; proba++) {
    w = await wersjaNaZywo(u);
    if (w === oczekiwana) return w;
    console.log(`  działa jeszcze wersja ${w}, czekam 5 s (próba ${proba}/6)…`);
    await new Promise(r => setTimeout(r, 5000));
  }
  return w;
}

async function wydaj() {
  krok('Ustawienia');
  const u = czytajUstawienia();
  console.log('  ustawienia: ' + USTAWIENIA);

  krok('Sprawdzam kod skryptu (testy/test-skryptu.js)');
  const kod = fs.readFileSync(KOD, 'utf8');
  if (!kod.includes(`const KLUCZ = '${ZNACZNIK}';`)) stop('W skrypt-google/Kod.gs nie ma znacznika WSTAW_KLUCZ – w repozytorium nie może być prawdziwego klucza.');
  const nowa = wersjaKodu(kod);
  const t = spawnSync(process.execPath, [path.join(KATALOG, 'testy', 'test-skryptu.js')], { cwd: KATALOG, encoding: 'utf8', timeout: 120000 });
  if (t.status !== 0) stop('Testy skryptu nie przechodzą – nic nie wysyłam.\n' + (t.stdout || '') + (t.stderr || ''));
  console.log(`  testy OK, w Kod.gs jest wersja ${nowa}`);

  krok('Sprawdzam logowanie clasp');
  const folderKopii = folderClasp(path.join('kopie-z-google', teraz().replace(/[: ]/g, '-')), u.scriptId);
  const kto = claspJson(['show-authorized-user'], folderKopii);
  if (!kto.loggedIn) stop('clasp nie jest zalogowany. Uruchom raz w tym folderze: npx @google/clasp@3.4.1 login');
  console.log('  zalogowany jako: ' + (kto.email || 'nieznane konto'));

  krok('Ściągam obecny kod z Google do kopii');
  clasp(['pull'], folderKopii);
  const pliki = fs.readdirSync(folderKopii).filter(n => n !== '.clasp.json').sort();
  console.log(`  kopia: ${folderKopii}\n  pliki w Google: ${pliki.join(', ')}`);
  console.log('  (kopia może zawierać Twój klucz – zostaje tylko na tym komputerze, poza repozytorium)');
  const inne = pliki.filter(n => n !== 'appsscript.json' && !/\.gs$/.test(n));
  const gs = pliki.filter(n => /\.gs$/.test(n));
  if (inne.length || gs.length !== 1) stop(`W projekcie Google są inne pliki niż jeden .gs i appsscript.json (${pliki.join(', ')}). Wysłanie by je usunęło – sprawdź ręcznie.`);
  if (!pliki.includes('appsscript.json')) stop('W kopii z Google nie ma appsscript.json – przerywam.');
  const manifestGoogle = fs.readFileSync(path.join(folderKopii, 'appsscript.json'), 'utf8');
  if (!fs.existsSync(MANIFEST)) {
    // Pierwsze wydanie: manifest bierzemy z istniejącego projektu (uprawnienia, dostęp „Każdy”).
    fs.writeFileSync(MANIFEST, manifestGoogle);
    console.log('  appsscript.json skopiowany z Google do skrypt-google/ (pierwsze wydanie) – przekaż go Claude’owi do repozytorium.');
  } else if (JSON.stringify(JSON.parse(manifestGoogle)) !== JSON.stringify(JSON.parse(fs.readFileSync(MANIFEST, 'utf8')))) {
    console.log('  UWAGA: appsscript.json w Google różni się od skrypt-google/appsscript.json:');
    console.log('  Google:  ' + JSON.stringify(JSON.parse(manifestGoogle)));
    console.log('  u Ciebie: ' + JSON.stringify(JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))));
    if (!await pytaj('  Wysłać wersję z repozytorium (zastąpi tę z Google)?')) stop('Przerwane – nic nie wysłano.');
  }
  const kodGoogle = fs.readFileSync(path.join(folderKopii, gs[0]), 'utf8');
  console.log(`  w Google jest teraz kod wersji ${wersjaKodu(kodGoogle)} (${kodGoogle.includes(`'${ZNACZNIK}'`) ? 'klucz tylko we Właściwościach' : 'klucz wpisany w kodzie'})`);

  krok('Sprawdzam klucz główny we Właściwościach skryptu');
  // Zapytanie z celowo złym kluczem: skrypt (od wersji 11) przy każdym zapytaniu
  // wywołuje kluczGlowny(), która przepisuje klucz z kodu do Właściwości
  // (KLUCZ_GLOWNY), jeśli jeszcze go tam nie ma. Dzięki temu wysłanie kodu
  // z samym znacznikiem WSTAW_KLUCZ nie odłączy urządzeń.
  const r = await fetch(adresExec(u), { method: 'POST', redirect: 'follow', signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ klucz: 'sprawdzenie-przed-wydaniem', akcja: 'wersja' }) });
  let odp = {};
  try { odp = JSON.parse(await r.text()); } catch { /* niżej */ }
  if (odp.blad !== 'zły klucz') stop('Działający skrypt nie odpowiedział zgodnie z oczekiwaniem („zły klucz”) – przerywam, nic nie wysłano.');
  const przed = await wersjaNaZywo(u);
  if (przed < 11) stop(`Działa skrypt w wersji ${przed} – starszy niż 11 nie trzyma klucza we Właściwościach. Zaktualizuj go raz ręcznie (Pliki → Google Drive).`);
  console.log(`  OK – działa wersja ${przed}, klucz główny jest we Właściwościach`);

  krok('Zapamiętuję obecną wersję wdrożenia (do cofnięcia)');
  const robocze = folderClasp('robocze', u.scriptId);
  const wdrozeniePrzed = wersjaWdrozenia(u, robocze);
  console.log(`  wdrożenie wskazuje na wersję projektu nr ${wdrozeniePrzed} (skrypt v${przed})`);
  if (!await pytaj(`\nWydać skrypt v${nowa} (teraz działa v${przed})?`)) stop('Przerwane – nic nie wysłano.');

  krok(`Wysyłam kod i przestawiam istniejące wdrożenie (adres /exec bez zmian)`);
  for (const n of fs.readdirSync(robocze)) if (n !== '.clasp.json') fs.unlinkSync(path.join(robocze, n));
  fs.copyFileSync(KOD, path.join(robocze, 'Kod.gs'));
  fs.copyFileSync(MANIFEST, path.join(robocze, 'appsscript.json'));
  clasp(['push', '--force'], robocze);
  const opis = `Potok skrypt v${nowa} ${teraz().slice(0, 10)}`;
  const wynik = claspJson(['update-deployment', u.deploymentId, '-d', opis], robocze);
  const wdrozeniePo = Number(wynik.versionNumber) || wersjaWdrozenia(u, robocze);
  fs.appendFileSync(HISTORIA, `${teraz()} | wydano skrypt v${nowa} (było v${przed}) | wdrożenie: wersja ${wdrozeniePo}, było ${wdrozeniePrzed}\n`);
  console.log(`  wdrożenie wskazuje teraz na wersję projektu nr ${wdrozeniePo}`);

  krok('Pytam działający skrypt o wersję');
  const po = await sprawdzNaZywo(u, nowa);
  if (po !== nowa) stop(`Działa wersja ${po}, a miała być ${nowa}. Spróbuj za minutę otworzyć adres /exec; jeśli dalej źle – „Cofnij skrypt Google.bat”.`);
  console.log(`\nGOTOWE: działa skrypt v${po}. Adres /exec bez zmian.\nCofnięcie: „Cofnij skrypt Google.bat” (wróci do wersji projektu nr ${wdrozeniePrzed}).`);
}

async function cofnij() {
  krokow = 3;
  krok('Ustawienia i historia');
  const u = czytajUstawienia();
  const linie = fs.existsSync(HISTORIA) ? fs.readFileSync(HISTORIA, 'utf8').trim().split('\n').filter(Boolean) : [];
  const ostatnie = linie.reverse().find(l => /\| wydano /.test(l));
  const m = ostatnie && ostatnie.match(/było (\d+)\s*$/);
  if (!m) stop(`W ${HISTORIA} nie ma żadnego wydania – nie wiem, do czego wrócić.`);
  const cel = Number(m[1]);
  console.log('  ostatnie wydanie: ' + ostatnie);

  krok(`Przestawiam wdrożenie na wersję projektu nr ${cel}`);
  const robocze = folderClasp('robocze', u.scriptId);
  const teraz_ = wersjaWdrozenia(u, robocze);
  if (!await pytaj(`Wrócić z wersji projektu nr ${teraz_} do nr ${cel}?`)) stop('Przerwane – nic nie zmieniono.');
  claspJson(['update-deployment', u.deploymentId, '-V', String(cel), '-d', `Powrot do wersji ${cel}`], robocze);
  fs.appendFileSync(HISTORIA, `${teraz()} | cofnięto wdrożenie do wersji ${cel} (było ${teraz_})\n`);

  krok('Pytam działający skrypt o wersję');
  await new Promise(r => setTimeout(r, process.env.POTOK_TAK === '1' ? 0 : 3000));
  console.log(`\nGOTOWE: wdrożenie wskazuje na wersję projektu nr ${cel}; działa skrypt v${await wersjaNaZywo(u)}.`);
  console.log('Uwaga: kod w edytorze Google to nadal nowa wersja – następne „Wydaj” wyśle kod z repozytorium.');
}

const polecenie = process.argv[2] || 'wydaj';
(polecenie === 'cofnij' ? cofnij : wydaj)().catch(e => {
  if (e instanceof Stop) console.error('\nSTOP: ' + e.message);
  else console.error('\nNieoczekiwany błąd:', e);
  process.exitCode = 1;
});
