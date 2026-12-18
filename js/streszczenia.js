/* streszczenia.js – streszczenia AI przy wpisach (od wersji 4 skryptu Google; „Streść teraz” od wersji 5).

   Streszczenia robi sam skrypt Google co godzinę (harmonogram), bez udziału
   aplikacji: wpisy „Streścić” dostają streszczenie w stylu NotebookLM (2–3 akapity + kluczowe punkty),
   a „Streścić szczegółowo” – szczegółowe. Skrypt zapisuje je w folderze
   „Potok/Streszczenia” na Twoim Drive (jeden plik na wpis), a Potok.json
   zostaje nietknięty.

   Aplikacja tylko je odczytuje (akcja „streszczenia”) po każdej synchronizacji
   i pamięta na tym urządzeniu, żeby były widoczne także bez internetu.
   Pobiera tylko to, co zmieniło się od ostatniego razu. */

const Streszczenia = {
  // Własne drobne pomocniki (app.js ma podobne), żeby plik działał też w testach.
  esc: t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
  data: iso => new Date(iso).toLocaleString('pl-PL', { day: 'numeric', month: 'short', year: 'numeric' }),
  godzina: iso => new Date(iso).toLocaleString('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),

  kluczPamieci() { return Magazyn.klucz + '.streszczenia'; },

  /** { od, mapa: { idWpisu: streszczenie } } zapisane na tym urządzeniu. */
  pamiec() {
    try { return JSON.parse(localStorage.getItem(this.kluczPamieci()) || 'null') || { od: '', mapa: {} }; }
    catch { return { od: '', mapa: {} }; }
  },

  /** Streszczenie wpisu albo null. */
  dla(id) { return this.pamiec().mapa[id] || null; },

  /** Dokłada streszczenia (nowsze zastępują starsze) – używane też w testach. */
  zapamietaj(lista, od) {
    const p = this.pamiec();
    // Komputer służbowy nie trzyma streszczeń wpisów, których tu nie widać (🏠) –
    // na wypadek starszego skryptu Google, który jeszcze ich nie odfiltrowuje.
    const widoczne = Magazyn.urzadzenie() === 'sluzbowe' ? new Set(Magazyn.widoczne().map(w => w.id)) : null;
    for (const s of lista || []) if (s && s.id && (!widoczne || widoczne.has(s.id))) p.mapa[s.id] = s;
    if (od) p.od = od;
    localStorage.setItem(this.kluczPamieci(), JSON.stringify(p));
  },

  /** Czy skrypt Google jest starszy niż wersja 4 (nie robi streszczeń). */
  skryptStary() {
    const v = Synchronizacja.zapamietanaWersja();
    return v > 0 && v < 9;
  },

  /** Po synchronizacji: sprawdza wersję skryptu (raz na uruchomienie) i pobiera nowe streszczenia. */
  async pobierz() {
    if (this.trwa || !navigator.onLine || !Synchronizacja.skrypt()) return;
    this.trwa = true;
    const stary = this.skryptStary();
    try {
      // Wersję skryptu sprawdza synchronizacja (raz na uruchomienie).
      // Wersja 5 = „Streść teraz”, 6 = modele zapasowe, 7 = limit czasu, 8 = długie filmy do ręcznego; starsza → ramka.
      try { await Synchronizacja.wersjaSkryptu(); } catch { return; }   // brak sieci – spróbujemy później
      if (this.skryptStary()) return;
      const { streszczenia, teraz } = await Synchronizacja.doSkryptu({ akcja: 'streszczenia', od: this.pamiec().od || undefined });
      this.zapamietaj(streszczenia, teraz);
      if ((streszczenia || []).length) window.dispatchEvent(new Event('potok-odswiez'));
    } catch (e) {
      this.ostatniBlad = e.message;
    } finally {
      this.trwa = false;
      if (stary !== this.skryptStary() || this.ostatniBlad) window.dispatchEvent(new Event('potok-stan-synchronizacji'));
    }
  },

  /**
   * „Streść teraz”: skrypt Google robi streszczenie od razu (do ok. minuty)
   * i zwraca je. Zwraca streszczenie (z tekstem albo z polem „problem”/„doRecznego”).
   */
  async teraz(w, rodzaj, tekst) {
    let streszczenie;
    try {
      ({ streszczenie } = await Synchronizacja.doSkryptu({ akcja: 'streszczTeraz', id: w.id, url: w.url, tytul: w.tytul, rodzaj, ...(tekst ? { tekst } : {}) }));
    } catch (e) {
      // Skrypt nie odpowiedział (sieć, przekroczony czas) – zapisujemy to przy wpisie,
      // żeby wynik próby był widoczny także po zniknięciu komunikatu.
      streszczenie = { ...(this.dla(w.id) || { id: w.id }), problem: 'brak odpowiedzi skryptu Google: ' + e.message, zmieniono: new Date().toISOString() };
    }
    this.zapamietaj([streszczenie]);
    return streszczenie;
  },

  /** „Zapisz jako streszczenie”: gotowy tekst (np. z NotebookLM) trafia przy wpisie na Drive bez AI. */
  async zapiszGotowe(w, rodzaj, tekst) {
    const odp = await Synchronizacja.doSkryptu({ akcja: 'zapiszGotowe', id: w.id, rodzaj, tekst });
    if (odp.blad) throw new Error(odp.blad);
    this.zapamietaj([odp.streszczenie]);
    return odp.streszczenie;
  },

  /** Które streszczenie można zamówić dla wpisu (null = żadne). */
  doZamowienia(w) {
    if (this.skryptStary() || !Synchronizacja.skrypt() || !w.url || !/^https?:/i.test(w.url)) return null;
    const s = this.dla(w.id) || {};
    if (w.status === 'szczegolowo') return s.szczegolowe ? null : 'szczegolowe';
    if (['skrzynka', 'do_streszczenia'].includes(w.status)) return s.krotkie ? null : 'krotkie';
    return null;
  },

  /** Krótko do „Pliki”: ile gotowych, ile czeka, ile do ręcznego. */
  podsumowanie(wpisy) {
    if (this.skryptStary()) return 'Streszczenia: potrzebny skrypt Google w wersji 9 (ramka niżej).';
    const mapa = this.pamiec().mapa;
    const doZrobienia = wpisy.filter(w => (w.status === 'do_streszczenia' || w.status === 'szczegolowo') && w.url && /^https?:/i.test(w.url));
    const rodzaj = w => (w.status === 'szczegolowo' ? 'szczegolowe' : 'krotkie');
    const gotowe = doZrobienia.filter(w => mapa[w.id] && mapa[w.id][rodzaj(w)]).length;
    const reczne = doZrobienia.filter(w => mapa[w.id] && mapa[w.id].doRecznego && mapa[w.id].doRecznego[rodzaj(w)]).length;
    return `Streszczenia AI: gotowe ${gotowe} · do ręcznego ${reczne} · czekają ${doZrobienia.length - gotowe - reczne} (skrypt Google robi je co godzinę, a przyciskiem „Streść teraz” od razu).`
      + (this.ostatniBlad ? ` Ostatni problem: ${this.ostatniBlad}` : '');
  },

  /** Tekst AI → bezpieczny HTML: akapity, listy „- ” i **pogrubienia**. */
  naHtml(tekst) {
    return this.esc(tekst).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/^#{1,4}\s*(.+)$/gm, '<b>$1</b>').replace(/\n/g, '<br>');
  },

  /** Ramka ze streszczeniem przy wpisie (na liście i w przeglądzie). Pusty tekst, gdy nie ma czego pokazać. */
  html(w) {
    const s = this.dla(w.id);
    const czeka = !this.skryptStary() && Synchronizacja.skrypt() && w.url && /^https?:/i.test(w.url);
    const esc = this.esc;
    const opis = r => `${esc(r.model || 'AI')}, ${esc(this.data(r.data))}`;
    const czesci = [];
    // Zwinięte – rozwija się kliknięciem w nagłówek (długi tekst na telefonie zasłaniałby listę).
    if (s && s.krotkie) czesci.push(`<details class="streszczenie krotkie"><summary>Streszczenie <span>(${opis(s.krotkie)})</span></summary><p>${this.naHtml(s.krotkie.tekst)}</p></details>`);
    if (s && s.szczegolowe) czesci.push(`<details class="streszczenie szczegolowe"><summary>Szczegółowe streszczenie <span>(${opis(s.szczegolowe)})</span></summary><p>${this.naHtml(s.szczegolowe.tekst)}</p></details>`);
    const rodzaj = w.status === 'szczegolowo' ? 'szczegolowe' : w.status === 'do_streszczenia' ? 'krotkie' : null;
    if (rodzaj && !(s && s[rodzaj])) {
      if (s && s.doRecznego && s.doRecznego[rodzaj]) czesci.push(`<p class="streszczenie-stan">✋ Do ręcznego streszczenia: ${esc(s.doRecznego[rodzaj])}</p>`);
      else if (czeka) czesci.push(`<p class="streszczenie-stan">⏳ ${rodzaj === 'szczegolowe' ? 'Szczegółowe streszczenie' : 'Streszczenie'} w kolejce (automat co godzinę)${s && s.problem ? ` · ostatnia próba${s.zmieniono ? ' (' + esc(this.godzina(s.zmieniono)) + ')' : ''}: ${esc(s.problem)}` : ''}</p>`);
    }
    const zamow = this.doZamowienia(w);
    if (zamow) czesci.push(`<div class="streszcz-przyciski"><button class="streszcz-teraz" data-streszcz="${esc(w.id)}" data-rodzaj="${zamow}">✨ ${zamow === 'szczegolowe' ? 'Streść szczegółowo teraz' : 'Streść teraz'}</button>`
      // „Wklej tekst”: transkrypcja długiego filmu (np. z Pobieracza YT) albo tekst artykułu zza paywalla.
      + `<button class="streszcz-wklej" data-wklej="${esc(w.id)}" data-rodzaj="${zamow}">📋 Wklej tekst</button></div>`);
    return czesci.join('');
  },
};
